// Desafio do dia e missões diárias (Fase 2). O desafio e as missões são gerados no jogo a partir da data (iguais para
// todos); o servidor refaz o mesmo sorteio para conferir o que chega, guarda o resultado de cada conta e soma o Ouro de Runa.
//   GET  /api/desafio?day=AAAA-MM-DD   (Bearer opcional)  -> { day, tipo, players, winners, best, mine, rank }
//   POST /api/desafio  (Bearer) { day, won, moves }        -> o mesmo, já com a tentativa somada
//   GET  /api/missoes  (Bearer)                            -> { ouro, dias:{ AAAA-MM-DD:[missão] } } (últimos 14 dias)
//   POST /api/missoes  (Bearer) { claims:[{ day, id }] }   -> o mesmo, depois de gravar as missões cumpridas
// O dia segue o horário de Brasília. Aceitamos o dia de hoje e os 13 anteriores (quem jogou sem internet sincroniza depois).
// No dia de Problema o ranking é por tentativas (todo problema é mate em 2: os lances não diferenciam ninguém); nos outros, por lances.

// Ouro de Runa por missão (o mesmo valor do jogo: HOJE_MISSOES em coroa-de-cinzas.html); "todas" é o baú das três
export const MISSOES = {
  roque:10, cartas3:10, capturas8:10, partida:10,
  vitoria_ia:20, dama:20, promover:20, estrela:20, cartas8:20,
  desafio:30, mate_rapido:30, mestre:30, arcano_vitoria:30,
  todas:25,
};
// faixa de cada missão (1 fácil, 2 média, 3 difícil), igual ao campo n de HOJE_MISSOES no jogo.
// ATENÇÃO: a ORDEM das chaves tem de ser a mesma de HOJE_MISSOES em coroa-de-cinzas.html, porque o sorteio escolhe pela
// posição na lista. Missão nova ou mudança de ordem: mude nos dois lugares (test/fase2d.mjs compara os dois sorteios).
export const FAIXA = {
  roque:1, cartas3:1, capturas8:1, partida:1,
  vitoria_ia:2, dama:2, promover:2, estrela:2, cartas8:2,
  desafio:3, mate_rapido:3, mestre:3, arcano_vitoria:3,
};
// sorteio com semente (FNV-1a + mulberry32): cópia exata de hojeRng do jogo
function hojeRng(str){
  let h = 2166136261; for (let i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// as três missões do dia (fácil, média, difícil): a mesma conta de hojeMissoesDoDia no jogo
export function missoesDoDia(day){
  const rng = hojeRng('missoes:' + day), ids = Object.keys(FAIXA);
  return [1, 2, 3].map(n => { const l = ids.filter(id => FAIXA[id] === n); return l[Math.floor(rng() * l.length)]; });
}
// tipo do desafio do dia: a mesma conta de hojeDesafio no jogo (dia 0 = 16/12/2026, rotação de 5 tipos)
export const TIPOS = ['relampago', 'portador', 'sobrevivencia', 'regra', 'problema'];
export function tipoDoDia(day){
  const idx = Math.round((Date.parse(day + 'T00:00:00Z') - Date.UTC(2026, 11, 16)) / 864e5);
  return Number.isFinite(idx) ? TIPOS[((idx % 5) + 5) % 5] : null;
}
// menos lances do jogador do que isto numa vitória não sai jogando de verdade: o POST é recusado (decisão do dono, D4).
// Na Sobrevivência, um empate antes dos 20 lances também conta como sobreviver (D2), por isso o piso é baixo.
export const PISO = { relampago:3, portador:2, sobrevivencia:5, regra:3, problema:2 };

export const diaBR = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const JANELA = 14;
function diaValido(d, now = Date.now()){
  if (!DAY_RE.test(d || '')) return false;
  for (let i = 0; i < JANELA; i++) if (d === diaBR(now - i * 86400000)) return true;
  return false;
}

export async function desafio(db, uid, method, b, q){
  let day = String((method === 'POST' ? b.day : q.get('day')) || diaBR());
  if (!DAY_RE.test(day)) return { status:400, body:{ err:'Dia inválido.' } };
  const tipo = tipoDoDia(day), prob = tipo === 'problema';
  if (method === 'POST'){
    if (!uid) return { status:401, body:{ err:'Sessão inválida.' } };
    if (day !== diaBR() && day !== diaBR(Date.now() - 86400000)) return { status:400, body:{ err:'Esse desafio já fechou.' } };
    // vitória só com o número de lances do jogador entre o piso do tipo e 300; fora disso, nada é gravado
    const won = b.won ? 1 : 0, mv = b.moves;
    if (won && !(Number.isInteger(mv) && mv >= (PISO[tipo] || 1) && mv <= 300)) return { status:400, body:{ err:'Resultado inválido.' } };
    // no Problema as tentativas param de contar depois da primeira vitória (o ranking é por tentativas até acertar)
    await db.prepare(`INSERT INTO daily_challenge (user_id, day, won, moves, tries, updated) VALUES (?1, ?2, ?3, ?4, 1, ?5)
      ON CONFLICT(user_id, day) DO UPDATE SET tries = CASE WHEN ?6 = 1 AND daily_challenge.won = 1 THEN daily_challenge.tries ELSE daily_challenge.tries + 1 END,
        updated = excluded.updated,
        moves = CASE WHEN excluded.won = 1 AND excluded.moves IS NOT NULL AND (daily_challenge.won = 0 OR daily_challenge.moves IS NULL OR excluded.moves < daily_challenge.moves)
          THEN excluded.moves ELSE daily_challenge.moves END,
        won = MAX(daily_challenge.won, excluded.won)`).bind(uid, day, won, won ? mv : null, Date.now(), prob ? 1 : 0).run();
  }
  // contas de teste ficam fora (os mesmos filtros de /api/stats: prefixos exatos dos testes e robôs, com o espaço)
  const real = "users.deleted = 0 AND users.name NOT LIKE 'Smoke %' AND users.name NOT LIKE 'Robo %'";
  const col = prob ? 'tries' : 'moves';
  const tot = await db.prepare(`SELECT COUNT(*) AS players, SUM(dc.won) AS winners, MIN(CASE WHEN dc.won = 1 THEN dc.${col} END) AS best
    FROM daily_challenge dc JOIN users ON users.id = dc.user_id WHERE dc.day = ? AND ${real}`).bind(day).first();
  const out = { day, tipo, players:(tot && tot.players) || 0, winners:(tot && tot.winners) || 0, best:(tot && tot.best) || null, mine:null, rank:null };
  if (uid){
    const m = await db.prepare('SELECT won, moves, tries FROM daily_challenge WHERE user_id = ? AND day = ?').bind(uid, day).first();
    if (m){
      out.mine = { won:!!m.won, moves:m.moves, tries:m.tries };
      if (m.won && m[col]){
        const r = await db.prepare(`SELECT COUNT(*) AS n FROM daily_challenge dc JOIN users ON users.id = dc.user_id WHERE dc.day = ? AND dc.won = 1 AND dc.${col} < ? AND ${real}`).bind(day, m[col]).first();
        out.rank = (r ? r.n : 0) + 1;
      }
    }
  }
  return { status:200, body:out };
}

// confere uma lista de missões cumpridas: só as três do dia sorteado, 'desafio' só no dia com a vitória gravada no servidor,
// e o baú ('todas') só com as três já gravadas (no banco ou nesta mesma lista); no máximo 4 por dia.
// tem: Set 'dia|missão' do que já está gravado (é atualizado); venceu: Set dos dias com o desafio vencido.
// Devolve as aceitas, na ordem: primeiro as missões, depois os baús.
export function filtraMissoes(claims, tem, venceu, diaOk = () => true){
  const por = {}, doDia = new Map(), out = [];
  for (const k of tem){ const d = k.slice(0, 10); por[d] = (por[d] || 0) + 1; }
  const tres = d => { if (!doDia.has(d)) doDia.set(d, missoesDoDia(d)); return doDia.get(d); };
  const add = (day, id) => { tem.add(day + '|' + id); por[day] = (por[day] || 0) + 1; out.push({ day, id }); };
  const lista = claims.map(c => ({ day:String(c && c.day || ''), id:String(c && c.id || '') })).filter(c => DAY_RE.test(c.day) && diaOk(c.day));
  for (const { day, id } of lista){
    if (id === 'todas' || tem.has(day + '|' + id) || (por[day] || 0) >= 4 || !tres(day).includes(id)) continue;
    if (id === 'desafio' && !venceu.has(day)) continue;
    add(day, id);
  }
  for (const { day, id } of lista){
    if (id !== 'todas' || tem.has(day + '|todas') || (por[day] || 0) >= 4 || !tres(day).every(x => tem.has(day + '|' + x))) continue;
    add(day, id);
  }
  return out;
}

export async function missoes(db, uid, method, b){
  if (!uid) return { status:401, body:{ err:'Sessão inválida.' } };
  const now = Date.now(), desde = diaBR(now - (JANELA - 1) * 86400000);
  if (method === 'POST'){
    const claims = Array.isArray(b.claims) ? b.claims.slice(0, 4 * JANELA) : [];
    const [ja, ven] = await Promise.all([
      db.prepare('SELECT day, mission FROM daily_claims WHERE user_id = ? AND day >= ?').bind(uid, desde).all(),
      db.prepare('SELECT day FROM daily_challenge WHERE user_id = ? AND day >= ? AND won = 1').bind(uid, desde).all(),
    ]);
    const ok = filtraMissoes(claims, new Set(ja.results.map(r => r.day + '|' + r.mission)), new Set(ven.results.map(r => r.day)), d => diaValido(d, now));
    if (ok.length) await db.batch(ok.map(({ day, id }) => db.prepare('INSERT OR IGNORE INTO daily_claims (user_id, day, mission, reward, created) VALUES (?, ?, ?, ?, ?)').bind(uid, day, id, MISSOES[id], now)));
  }
  const sum = await db.prepare('SELECT COALESCE(SUM(reward), 0) AS ouro FROM daily_claims WHERE user_id = ?').bind(uid).first();
  const rows = (await db.prepare('SELECT day, mission FROM daily_claims WHERE user_id = ? AND day >= ? ORDER BY day, created').bind(uid, desde).all()).results;
  const dias = {}; for (const r of rows) (dias[r.day] = dias[r.day] || []).push(r.mission);
  return { status:200, body:{ ouro:(sum && sum.ouro) || 0, dias } };
}

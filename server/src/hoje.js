// Desafio do dia e missões diárias (Fase 2). O desafio e as missões são gerados no jogo a partir da data (iguais para
// todos); o servidor só guarda o resultado de cada conta e soma o Ouro de Runa das missões.
//   GET  /api/desafio?day=AAAA-MM-DD   (Bearer opcional)  -> { day, players, winners, best, mine, rank }
//   POST /api/desafio  (Bearer) { day, won, moves }        -> o mesmo, já com a tentativa somada
//   GET  /api/missoes  (Bearer)                            -> { ouro, dias:{ AAAA-MM-DD:[missão] } } (últimos 14 dias)
//   POST /api/missoes  (Bearer) { claims:[{ day, id }] }   -> o mesmo, depois de gravar as missões cumpridas
// O dia segue o horário de Brasília. Aceitamos o dia de hoje e os 13 anteriores (quem jogou sem internet sincroniza depois).

// Ouro de Runa por missão (o mesmo valor do jogo: HOJE_MISSOES em coroa-de-cinzas.html); "todas" é o baú das três
export const MISSOES = {
  roque:10, cartas3:10, capturas8:10, partida:10,
  vitoria_ia:20, dama:20, promover:20, estrela:20, cartas8:20,
  desafio:30, mate_rapido:30, mestre:30, arcano_vitoria:30,
  todas:25,
};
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
  if (method === 'POST'){
    if (!uid) return { status:401, body:{ err:'Sessão inválida.' } };
    if (day !== diaBR() && day !== diaBR(Date.now() - 86400000)) return { status:400, body:{ err:'Esse desafio já fechou.' } };
    const won = b.won ? 1 : 0, mv = Number.isInteger(b.moves) && b.moves >= 1 && b.moves <= 300 ? b.moves : null;
    await db.prepare(`INSERT INTO daily_challenge (user_id, day, won, moves, tries, updated) VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(user_id, day) DO UPDATE SET tries = daily_challenge.tries + 1, updated = excluded.updated,
        moves = CASE WHEN excluded.won = 1 AND excluded.moves IS NOT NULL AND (daily_challenge.won = 0 OR daily_challenge.moves IS NULL OR excluded.moves < daily_challenge.moves)
          THEN excluded.moves ELSE daily_challenge.moves END,
        won = MAX(daily_challenge.won, excluded.won)`).bind(uid, day, won, won ? mv : null, Date.now()).run();
  }
  // contas de teste ficam fora (os mesmos filtros de /api/stats)
  const real = "users.deleted = 0 AND users.name NOT LIKE 'Smoke%' AND users.name NOT LIKE 'Robo%' AND users.name NOT LIKE 'Teste%'";
  const tot = await db.prepare(`SELECT COUNT(*) AS players, SUM(dc.won) AS winners, MIN(CASE WHEN dc.won = 1 THEN dc.moves END) AS best
    FROM daily_challenge dc JOIN users ON users.id = dc.user_id WHERE dc.day = ? AND ${real}`).bind(day).first();
  const out = { day, players:(tot && tot.players) || 0, winners:(tot && tot.winners) || 0, best:(tot && tot.best) || null, mine:null, rank:null };
  if (uid){
    const m = await db.prepare('SELECT won, moves, tries FROM daily_challenge WHERE user_id = ? AND day = ?').bind(uid, day).first();
    if (m){
      out.mine = { won:!!m.won, moves:m.moves, tries:m.tries };
      if (m.won && m.moves){
        const r = await db.prepare(`SELECT COUNT(*) AS n FROM daily_challenge dc JOIN users ON users.id = dc.user_id WHERE dc.day = ? AND dc.won = 1 AND dc.moves < ? AND ${real}`).bind(day, m.moves).first();
        out.rank = (r ? r.n : 0) + 1;
      }
    }
  }
  return { status:200, body:out };
}

export async function missoes(db, uid, method, b){
  if (!uid) return { status:401, body:{ err:'Sessão inválida.' } };
  const now = Date.now();
  if (method === 'POST'){
    const claims = Array.isArray(b.claims) ? b.claims.slice(0, 4 * JANELA) : [];
    const ja = (await db.prepare('SELECT day, mission FROM daily_claims WHERE user_id = ? AND day >= ?').bind(uid, diaBR(now - (JANELA - 1) * 86400000)).all()).results;
    const tem = new Set(ja.map(r => r.day + '|' + r.mission)), por = {};
    for (const r of ja) por[r.day] = (por[r.day] || 0) + 1;
    const st = [];
    for (const c of claims){
      const day = String(c && c.day || ''), id = String(c && c.id || '');
      // até 4 por dia (as três missões e o baú) e só missões conhecidas; a que já está gravada não conta de novo
      if (!diaValido(day, now) || !Object.hasOwn(MISSOES, id) || tem.has(day + '|' + id) || (por[day] || 0) >= 4) continue;
      tem.add(day + '|' + id); por[day] = (por[day] || 0) + 1;
      st.push(db.prepare('INSERT OR IGNORE INTO daily_claims (user_id, day, mission, reward, created) VALUES (?, ?, ?, ?, ?)').bind(uid, day, id, MISSOES[id], now));
    }
    if (st.length) await db.batch(st);
  }
  const sum = await db.prepare('SELECT COALESCE(SUM(reward), 0) AS ouro FROM daily_claims WHERE user_id = ?').bind(uid).first();
  const rows = (await db.prepare('SELECT day, mission FROM daily_claims WHERE user_id = ? AND day >= ? ORDER BY day, created').bind(uid, diaBR(now - (JANELA - 1) * 86400000)).all()).results;
  const dias = {}; for (const r of rows) (dias[r.day] = dias[r.day] || []).push(r.mission);
  return { status:200, body:{ ouro:(sum && sum.ouro) || 0, dias } };
}

// API do Arcane Chess online (Cloudflare Worker). Fase 1: convidado, partida por link, relógio e reconexão.
//   GET  /api/health
//   POST /api/guest            { name? }                 -> { token, user }
//   GET  /api/me               (Bearer)                  -> { user, ratings }
//   POST /api/name             (Bearer) { name }         -> { token, user }
//   POST /api/rooms            (Bearer) { mode, tc, color, deck } -> { id, link, room }
//   GET  /api/rooms/:id                                  -> room
//   GET  /api/rooms/:id/ws     WebSocket; 1ª mensagem { t:'hello', token }
//   GET  /api/queue/:fila/:ritmo/ws   filas: ranked, casual (Xadrez Puro), arcano-ranked, arcano-casual (12+5; o hello leva o grimório)
//   GET  /api/profile/:uid            perfil público: notas e ligas, vitórias/derrotas/empates por modo, grimório mais usado, últimas 20
//   GET  /api/replay/:id              replay de partida terminada: semente, grimórios e ações (o motor refaz tudo, mãos inclusive)
//   POST /api/hit {k:'visit'|'ai_game'}   contador anônimo por dia
//   GET  /api/stats                      visitas, jogadores, partidas online e contra a IA (sem contas de teste)
//   GET  /api/leaderboard?mode=xadrez|arcano&limit=50  ranking: id, nome, nota, rd e partidas (só contas com partida ranqueada)
//   GET  /api/auth/providers                      provedores de login configurados
//   POST /api/auth/start   (Bearer do convidado) { provider, return } -> { url } (state + PKCE)
//   GET  /api/auth/:provedor/callback             volta do provedor -> página do jogo #login=<código>
//   POST /api/auth/exchange { code }              -> { token, user }
//   POST /api/me/birth     (Bearer) { birth:'AAAA-MM-DD' }
//   GET|POST /api/desafio   desafio do dia (resultado da conta, total do dia)        · veja src/hoje.js
//   GET|POST /api/missoes   missões cumpridas e saldo de Ouro de Runa                · veja src/hoje.js
//   GET  /api/season        temporada em curso (número, início, fim, dias) e o pódio da anterior · veja src/seasons.js
// Limite de uso por IP (bindings RL e RL_CRIA do wrangler.toml, quando existirem): POST de /api/guest e /api/rooms (RL_CRIA)
// e de /api/hit, /api/campanha, /api/missoes e /api/desafio (RL) respondem 429 depois do limite.
import { GameRoom, TC } from './room.js';
import { Matchmaker, QUEUES, QUEUE_RE } from './queue.js';
import { DECK_IDS, RULES, CATALOG } from './engine.js';
import { signToken, verifyToken, verifySession, bearer, randomId } from './auth.js';
import { cleanName, nomeBloqueado, nomePublico } from './names.js';
import { publicRating } from './ratings.js';
import { enabled as authProviders, startLogin, callback as authCallback, fakeAuthorize, exchangeLogin } from './oauth.js';
import { LEAGUES, GRANDMASTER, PROVISIONAL_RD } from './glicko2.js';
import { desafio, missoes } from './hoje.js';
import { ensureSeason, seasonAt, seasonWindow, seasonInfo, seasonFrom } from './seasons.js';
export { GameRoom, Matchmaker };

const VERSION = 'fase2-d';
function cors(req, env){
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || allowed.includes('*');
  return ok ? { 'Access-Control-Allow-Origin':origin, 'Access-Control-Allow-Headers':'Authorization, Content-Type', 'Access-Control-Allow-Methods':'GET, POST, OPTIONS', 'Access-Control-Max-Age':'86400', Vary:'Origin' } : { Vary:'Origin' };
}
const json = (req, env, o, status = 200) => new Response(JSON.stringify(o), { status, headers:{ 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', ...cors(req, env) } });
// corpo JSON: sempre um objeto (null, número, texto ou lista viram {}; todos os chamadores esperam objeto)
async function body(req){ try { const t = await req.text(); if (t.length > 4096) return {}; const v = JSON.parse(t || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e){ return {}; } }
async function auth(req, env){ return verifyToken(bearer(req), env.SESSION_SECRET); }
// cartas da campanha: só cartas do catálogo, pelo nome (o que o jogo envia) ou pelo id, gravadas sempre pelo nome.
// Assim cada conta tem no máximo uma linha por carta do catálogo e 8 Selos.
const NOME_CARTA = new Map(CATALOG.flatMap(c => { const n = String(c.nome).normalize('NFC'); return [[n, n], [c.id, n]]; }));
// limite de uso por IP e rota. Sem o binding (plano sem ratelimits, ou o bloco comentado no wrangler.toml) não limita;
// uma falha do limitador também não barra ninguém.
const LIMITADAS = new Set(['/api/guest', '/api/rooms', '/api/hit', '/api/campanha', '/api/missoes', '/api/desafio']);
async function limitado(req, env, p){
  const rl = p === '/api/guest' || p === '/api/rooms' ? env.RL_CRIA || env.RL : env.RL;
  if (!rl) return false;
  try { const { success } = await rl.limit({ key:(req.headers.get('CF-Connecting-IP') || '') + ':' + p }); return !success; }
  catch (e){ console.log('limite', e.message); return false; }
}

export default {
  async fetch(req, env){
    const url = new URL(req.url), p = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status:204, headers:cors(req, env) });
    if (!env.SESSION_SECRET) return json(req, env, { err:'Servidor sem SESSION_SECRET.' }, 500);
    try {
      if (p === '/api/health') return json(req, env, { ok:true, version:VERSION, now:Date.now() });
      if (req.method === 'POST' && LIMITADAS.has(p) && await limitado(req, env, p)) return json(req, env, { err:'Muitos pedidos. Espere um minuto.' }, 429);

      if (p === '/api/guest' && req.method === 'POST'){
        const b = await body(req);
        // nome bloqueado (reservado ou palavrão) vira o nome padrão, sem erro: o jogo reenvia o nome salvo e não pode quebrar
        const uid = 'g_' + randomId(12), name = nomePublico(b.name) || 'Convidado ' + (1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000));
        if (env.DB) await env.DB.prepare('INSERT INTO users (id, kind, name, created, last_seen) VALUES (?, ?, ?, ?, ?)').bind(uid, 'guest', name, Date.now(), Date.now()).run();
        const token = await signToken({ uid, name, kind:'guest' }, env.SESSION_SECRET);
        return json(req, env, { token, user:{ id:uid, name, kind:'guest' } });
      }

      if (p === '/api/me'){
        const u = await auth(req, env);
        if (!u) return json(req, env, { err:'Sessão inválida.' }, 401);
        let row = null;
        if (env.DB){
          row = await env.DB.prepare('SELECT id, kind, name, created, birth FROM users WHERE id = ? AND deleted = 0').bind(u.uid).first();
          if (!row) return json(req, env, { err:'Conta não encontrada.' }, 401);
          await env.DB.prepare('UPDATE users SET last_seen = ? WHERE id = ?').bind(Date.now(), u.uid).run();
        }
        const user = row ? { id:row.id, kind:row.kind, name:row.name, created:row.created, birth:!!row.birth } : { id:u.uid, name:u.name, kind:u.kind };
        if (row && env.DB) user.logins = (await env.DB.prepare('SELECT provider FROM identities WHERE user_id = ?').bind(row.id).all()).results.map(x => x.provider);
        const ratings = { xadrez:await publicRating(env.DB, user.id, user.kind, 'xadrez'), arcano:await publicRating(env.DB, user.id, user.kind, 'arcano') };
        return json(req, env, { user, ratings });
      }

      // trocar o nome público mantém o id (e a nota); devolve uma ficha nova com o nome
      if (p === '/api/name' && req.method === 'POST'){
        const u = await auth(req, env);
        if (!u) return json(req, env, { err:'Sessão inválida.' }, 401);
        const name = cleanName((await body(req)).name);
        if (!name) return json(req, env, { err:'Use de 3 a 20 letras ou números.' }, 400);
        if (nomeBloqueado(name)) return json(req, env, { err:'Escolha outro nome.' }, 400);
        if (env.DB) await env.DB.prepare('UPDATE users SET name = ? WHERE id = ? AND deleted = 0').bind(name, u.uid).run();
        const token = await signToken({ uid:u.uid, name, kind:u.kind }, env.SESSION_SECRET);
        return json(req, env, { token, user:{ id:u.uid, name, kind:u.kind } });
      }

      // login (Google, Discord; o falso só com DEV_AUTH=1)
      if (p === '/api/auth/providers') return json(req, env, { providers:authProviders(env) });
      if (p === '/api/auth/start' && req.method === 'POST'){
        if (!env.DB) return json(req, env, { err:'Servidor sem banco.' }, 500);
        const b = await body(req), u = await auth(req, env);
        const r = await startLogin(req, env, u && u.kind === 'guest' ? u : null, String(b.provider || ''), String(b.return || ''));
        return r.err ? json(req, env, { err:r.err }, r.status) : json(req, env, { url:r.url });
      }
      if (p === '/api/auth/fake/authorize') return fakeAuthorize(req, env);
      const cb = p.match(/^\/api\/auth\/(google|discord|fake)\/callback$/);
      if (cb){ if (cb[1] === 'fake' && env.DEV_AUTH !== '1') return json(req, env, { err:'Rota desconhecida.' }, 404); return authCallback(req, env, cb[1]); }
      if (p === '/api/auth/exchange' && req.method === 'POST'){
        const r = await exchangeLogin(env, (await body(req)).code);
        return r ? json(req, env, r) : json(req, env, { err:'Código de login inválido ou expirado.' }, 400);
      }
      // data de nascimento (pedida ao virar conta; não aparece para ninguém)
      if (p === '/api/me/birth' && req.method === 'POST'){
        const u = await auth(req, env);
        if (!u) return json(req, env, { err:'Sessão inválida.' }, 401);
        const b = String((await body(req)).birth || ''), m = b.match(/^(\d{4})-(\d{2})-(\d{2})$/), d = m && new Date(b + 'T00:00:00Z');
        const age = d && !isNaN(d) ? (Date.now() - d.getTime()) / (365.25 * 86400000) : -1;
        if (!d || isNaN(d) || d.toISOString().slice(0, 10) !== b || age < 3 || age > 120) return json(req, env, { err:'Data inválida.' }, 400);
        await env.DB.prepare('UPDATE users SET birth = ? WHERE id = ? AND deleted = 0').bind(b, u.uid).run();
        return json(req, env, { ok:true });
      }

      // Conquista dos Mundos: progresso da campanha da conta. GET devolve; POST soma o que veio ao que já está guardado
      // (estrelas por bits, cartas e Selos por união) e devolve o resultado. Nada que já foi ganho se perde.
      if (p === '/api/campanha'){
        // a gravação confere também que a conta existe e não foi fundida noutra (ficha velha de convidado não grava)
        const u = req.method === 'POST' ? await verifySession(bearer(req), env) : await auth(req, env);
        if (!u) return json(req, env, { err:'Sessão inválida.' }, 401);
        if (!env.DB) return json(req, env, { err:'Servidor sem banco.' }, 500);
        if (req.method === 'POST'){
          const b = await body(req), now = Date.now(), st = [];
          const fases = b && typeof b.fases === 'object' && b.fases ? b.fases : {};
          for (const [k, v] of Object.entries(fases).slice(0, 48)){
            if (!/^[1-8]-[1-6]$/.test(k)) continue;
            const bits = Array.isArray(v) ? (v[0] ? 1 : 0) | (v[1] ? 2 : 0) | (v[2] ? 4 : 0) : (Number.isInteger(v) ? v & 7 : 0);
            if (!bits) continue;
            st.push(env.DB.prepare('INSERT INTO campaign_progress (user_id, phase, stars, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, phase) DO UPDATE SET stars = campaign_progress.stars | excluded.stars, updated = excluded.updated')
              .bind(u.uid, k, bits, now));
          }
          const cartas = Array.isArray(b.cartas) ? b.cartas.slice(0, 60) : [], selos = Array.isArray(b.selos) ? b.selos.slice(0, 8) : [];
          for (const c of cartas){ const n = NOME_CARTA.get(String(c || '').normalize('NFC').slice(0, 40).trim()); if (n) st.push(env.DB.prepare('INSERT OR IGNORE INTO campaign_items (user_id, kind, item, created) VALUES (?, ?, ?, ?)').bind(u.uid, 'carta', n, now)); }
          for (const w of selos){ if (Number.isInteger(w) && w >= 1 && w <= 8) st.push(env.DB.prepare('INSERT OR IGNORE INTO campaign_items (user_id, kind, item, created) VALUES (?, ?, ?, ?)').bind(u.uid, 'selo', String(w), now)); }
          if (st.length) await env.DB.batch(st);
        }
        const rows = (await env.DB.prepare('SELECT phase, stars FROM campaign_progress WHERE user_id = ?').bind(u.uid).all()).results;
        const items = (await env.DB.prepare('SELECT kind, item FROM campaign_items WHERE user_id = ? ORDER BY created').bind(u.uid).all()).results;
        const out = { fases:{}, cartas:items.filter(i => i.kind === 'carta').map(i => i.item), selos:items.filter(i => i.kind === 'selo').map(i => +i.item) };
        for (const r of rows) out.fases[r.phase] = [r.stars & 1 ? 1 : 0, r.stars & 2 ? 1 : 0, r.stars & 4 ? 1 : 0];
        return json(req, env, out);
      }

      // desafio do dia e missões (Fase 2): o GET do desafio funciona sem sessão (só os totais do dia)
      if (p === '/api/desafio' || p === '/api/missoes'){
        if (!env.DB) return json(req, env, { err:'Servidor sem banco.' }, 500);
        const u = req.method === 'POST' ? await verifySession(bearer(req), env) : await auth(req, env), b = req.method === 'POST' ? await body(req) : {};
        const r = p === '/api/desafio' ? await desafio(env.DB, u && u.uid, req.method, b, url.searchParams) : await missoes(env.DB, u && u.uid, req.method, b);
        return json(req, env, r.body, r.status);
      }
      if (p === '/api/season'){
        if (env.DB) await ensureSeason(env.DB);
        return json(req, env, await seasonInfo(env.DB));
      }

      if (p === '/api/rooms' && req.method === 'POST'){
        const u = await auth(req, env);
        if (!u) return json(req, env, { err:'Entre como convidado primeiro.' }, 401);
        const b = await body(req), id = randomId(8);
        const stub = env.GAME.get(env.GAME.idFromName(id));
        const r = await stub.fetch('https://sala/init', { method:'POST', body:JSON.stringify({ id, uid:u.uid, name:u.name, mode:b.mode, tc:b.tc, color:b.color, deck:b.deck }) });
        const room = await r.json();
        if (!r.ok) return json(req, env, room, r.status);
        const base = env.PUBLIC_URL || 'https://arcanechess.pages.dev';
        return json(req, env, { id, link:`${base}/#sala=${id}`, room });
      }

      const m = p.match(/^\/api\/rooms\/([a-z0-9]{8})(\/ws)?$/);
      if (m){
        const stub = env.GAME.get(env.GAME.idFromName(m[1]));
        if (m[2]){
          if (req.headers.get('Upgrade') !== 'websocket') return json(req, env, { err:'Use WebSocket.' }, 426);
          return stub.fetch(req);
        }
        const r = await stub.fetch('https://sala/info');
        return json(req, env, await r.json(), r.status);
      }

      const q = p.match(new RegExp('^' + QUEUE_RE.source));
      if (q){
        if (!(QUEUES[q[1]] || []).includes(q[2])) return json(req, env, { err:'Fila desconhecida.' }, 404);
        if (req.headers.get('Upgrade') !== 'websocket') return json(req, env, { err:'Use WebSocket.' }, 426);
        return env.QUEUE.get(env.QUEUE.idFromName(q[1] + ':' + q[2])).fetch(req);
      }

      if (p === '/api/leaderboard'){
        // ranking por modo (?mode= ou ?pool=, xadrez|arcano; ?limit= 1–100, padrão 50): só contas com partida ranqueada (convidados fora);
        // a nota provisória entra marcada. O id leva ao perfil (/api/profile/:uid).
        const want = url.searchParams.get('mode') || url.searchParams.get('pool');
        const pool = want === 'arcano' ? 'arcano' : 'xadrez';
        const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get('limit'), 10) || 50));
        // temporada em curso: só quem jogou ranqueada nela (a nota é a de agora). ?season=n de uma que acabou: o ranking final guardado
        const cur = env.DB ? await ensureSeason(env.DB) : seasonAt().n, want_s = parseInt(url.searchParams.get('season'), 10);
        if (env.DB && want_s >= 1 && want_s < cur){
          const old = (await env.DB.prepare('SELECT sr.rank, sr.r, sr.rd, sr.games, users.id AS id, users.name AS name FROM season_results sr JOIN users ON users.id = sr.user_id WHERE sr.season = ? AND sr.pool = ? ORDER BY sr.rank LIMIT ?').bind(want_s, pool, limit).all()).results;
          return json(req, env, { mode:pool, pool, limit, season:{ ...seasonWindow(want_s), final:true }, top:old.map(x => ({ rank:x.rank, id:x.id, name:x.name, rating:Math.round(x.r), r:Math.round(x.r), rd:Math.round(x.rd), games:x.games, provisional:x.rd > PROVISIONAL_RD })) });
        }
        const sw = seasonWindow(cur);
        const rows = env.DB ? (await env.DB.prepare(`SELECT users.id AS id, users.name AS name, ratings.r AS r, ratings.rd AS rd, ratings.games AS games FROM ratings JOIN users ON users.id = ratings.user_id
          WHERE pool = ?1 AND ratings.games > 0 AND users.kind = 'account' AND users.deleted = 0
            AND EXISTS (SELECT 1 FROM games g WHERE g.ranked = 1 AND g.mode = ?1 AND g.ended >= ?2 AND (g.white = users.id OR g.black = users.id) AND g.result IN ('1-0', '0-1', '1/2-1/2'))
          ORDER BY r DESC LIMIT ?3`).bind(pool, seasonFrom(cur), limit).all()).results : [];
        return json(req, env, { mode:pool, pool, limit, season:{ ...sw, final:false, days_left:Math.max(0, Math.ceil((sw.end - Date.now()) / 86400000)) }, top:rows.map((x, i) => ({ rank:i + 1, id:x.id, name:x.name, rating:Math.round(x.r), r:Math.round(x.r), rd:Math.round(x.rd), games:x.games, provisional:x.rd > PROVISIONAL_RD })) });
      }

      // contador anônimo por dia (sem dado pessoal): visitas do site/jogo e partidas contra a IA de reserva da fila
      if (p === '/api/hit' && req.method === 'POST'){
        const k = (await body(req)).k;
        if (!['visit', 'ai_game'].includes(k)) return json(req, env, { err:'Chave desconhecida.' }, 400);
        const day = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);   // dia no horário de Brasília
        if (env.DB) await env.DB.prepare('INSERT INTO metrics (day, key, n) VALUES (?, ?, 1) ON CONFLICT(day, key) DO UPDATE SET n = n + 1').bind(day, k).run();
        return json(req, env, { ok:true });
      }

      if (p === '/api/stats'){
        if (!env.DB) return json(req, env, { ok:true, visits:0, visits_today:0, players:0, accounts:0, games:0, ai_games:0 });
        // contas de teste (test/smoke.mjs: 'Smoke A/B'; robôs: 'Robo …') ficam fora de todos os números. Prefixo exato, com o
        // espaço: 'Teste%' escondia jogadores reais como 'Testemunha' (os convidados de teste antigos já estão com deleted = 1)
        const real = "deleted = 0 AND name NOT LIKE 'Smoke %' AND name NOT LIKE 'Robo %'";
        const day = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
        const [g, u, m] = await Promise.all([
          env.DB.prepare(`SELECT COUNT(*) AS n FROM games WHERE result IN ('1-0', '0-1', '1/2-1/2') AND white IN (SELECT id FROM users WHERE ${real}) AND black IN (SELECT id FROM users WHERE ${real})`).first(),
          env.DB.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN kind = 'account' THEN 1 ELSE 0 END) AS accts FROM users WHERE ${real}`).first(),
          env.DB.prepare('SELECT key, SUM(n) AS n, SUM(CASE WHEN day = ? THEN n ELSE 0 END) AS today FROM metrics GROUP BY key').bind(day).all(),
        ]);
        const k = {}; for (const r of m.results) k[r.key] = r;
        return json(req, env, { ok:true, visits:k.visit?.n || 0, visits_today:k.visit?.today || 0, players:u?.n || 0, accounts:u?.accts || 0, games:g?.n || 0, ai_games:k.ai_game?.n || 0 });
      }

      if (p === '/api/config') return json(req, env, { tc:Object.keys(TC), queues:QUEUES, decks:DECK_IDS, rules:RULES, leagues:LEAGUES, grandmaster:GRANDMASTER, provisionalRd:PROVISIONAL_RD, season:seasonAt() });

      const pf = p.match(/^\/api\/profile\/([A-Za-z0-9_]{3,40})$/);
      if (pf){
        if (!env.DB) return json(req, env, { err:'Servidor sem banco.' }, 500);
        let u = await env.DB.prepare('SELECT id, kind, name, created, deleted, merged_into FROM users WHERE id = ?').bind(pf[1]).first();
        // convidado fundido numa conta: o perfil é o da conta
        if (u && u.deleted && u.merged_into) u = await env.DB.prepare('SELECT id, kind, name, created, deleted, merged_into FROM users WHERE id = ?').bind(u.merged_into).first();
        if (!u || u.deleted) return json(req, env, { err:'Jogador não encontrado.' }, 404);
        const id = u.id, done = "result IN ('1-0', '0-1', '1/2-1/2')";
        const [stats, deck, recent] = await Promise.all([
          env.DB.prepare(`SELECT mode, SUM(CASE WHEN (white = ?1 AND result = '1-0') OR (black = ?1 AND result = '0-1') THEN 1 ELSE 0 END) AS w,
            SUM(CASE WHEN (white = ?1 AND result = '0-1') OR (black = ?1 AND result = '1-0') THEN 1 ELSE 0 END) AS l,
            SUM(CASE WHEN result = '1/2-1/2' THEN 1 ELSE 0 END) AS d FROM games WHERE (white = ?1 OR black = ?1) AND ${done} GROUP BY mode`).bind(id).all(),
          env.DB.prepare(`SELECT deck, COUNT(*) AS n FROM (SELECT deck_w AS deck FROM games WHERE white = ?1 AND mode = 'arcano' AND ${done}
            UNION ALL SELECT deck_b AS deck FROM games WHERE black = ?1 AND mode = 'arcano' AND ${done}) WHERE deck IS NOT NULL GROUP BY deck ORDER BY n DESC, deck LIMIT 1`).bind(id).first(),
          env.DB.prepare(`SELECT g.id, g.mode, g.tc, g.ranked, g.white, g.black, COALESCE(g.w_name, uw.name) AS w_name, COALESCE(g.b_name, ub.name) AS b_name, g.result, g.reason, g.plies, g.ended,
            g.w_delta, g.b_delta, g.deck_w, g.deck_b, g.actions IS NOT NULL AS replay FROM games g LEFT JOIN users uw ON uw.id = g.white LEFT JOIN users ub ON ub.id = g.black
            WHERE g.white = ?1 OR g.black = ?1 ORDER BY g.ended DESC LIMIT 20`).bind(id).all(),
        ]);
        const by = {}; for (const m of ['xadrez', 'arcano']) by[m] = { w:0, l:0, d:0 };
        for (const r of stats.results) by[r.mode] = { w:r.w || 0, l:r.l || 0, d:r.d || 0 };
        const games = recent.results.map(g => {
          const color = g.white === id ? 'w' : 'b', score = g.result;
          const outcome = score === 'abortada' ? 'cancelada' : score === '1/2-1/2' ? 'empate' : (score === '1-0') === (color === 'w') ? 'vitoria' : 'derrota';
          return { id:g.id, mode:g.mode, tc:g.tc, ranked:!!g.ranked, color, outcome, score, reason:g.reason, plies:g.plies, ended:g.ended,
            opponent:{ id:color === 'w' ? g.black : g.white, name:color === 'w' ? g.b_name : g.w_name }, deck:color === 'w' ? g.deck_w : g.deck_b,
            delta:color === 'w' ? g.w_delta : g.b_delta, replay:!!g.replay && score !== 'abortada' };
        });
        return json(req, env, { user:{ id, name:u.name, kind:u.kind, since:u.created },
          ratings:{ xadrez:await publicRating(env.DB, id, u.kind, 'xadrez'), arcano:await publicRating(env.DB, id, u.kind, 'arcano') },
          stats:by, deck:deck ? { id:deck.deck, games:deck.n } : null, recent:games });
      }

      const rp = p.match(/^\/api\/replay\/([a-z0-9]{8})$/);
      if (rp){
        const g = env.DB ? await env.DB.prepare(`SELECT g.*, COALESCE(g.w_name, uw.name) AS wn, COALESCE(g.b_name, ub.name) AS bn FROM games g LEFT JOIN users uw ON uw.id = g.white LEFT JOIN users ub ON ub.id = g.black WHERE g.id = ?`).bind(rp[1]).first() : null;
        // só partidas terminadas estão no histórico; sem as ações (partidas antigas ou canceladas) não há replay
        if (!g || g.actions == null || g.result === 'abortada') return json(req, env, { err:'Replay indisponível.' }, 404);
        return json(req, env, { id:g.id, mode:g.mode, tc:g.tc, ranked:!!g.ranked, seed:g.seed, decks:g.mode === 'arcano' ? { w:g.deck_w, b:g.deck_b } : null,
          players:{ w:{ id:g.white, name:g.wn }, b:{ id:g.black, name:g.bn } }, result:g.result, reason:g.reason, plies:g.plies, ended:g.ended,
          moves:g.moves ? g.moves.split(' ') : [], actions:JSON.parse(g.actions), rules:g.rules, rulesNow:RULES, delta:{ w:g.w_delta, b:g.b_delta } });
      }
      if (p === '/api/tc') return json(req, env, { tc:Object.keys(TC) });
      return json(req, env, { err:'Rota desconhecida.' }, 404);
    } catch (e){
      console.log('erro', e.stack || e.message);
      return json(req, env, { err:'Erro no servidor.' }, 500);
    }
  },
  // gatilho diário (wrangler.toml, [triggers]): fecha a temporada que acabou mesmo sem ninguém jogando
  async scheduled(event, env, ctx){
    if (env.DB) ctx.waitUntil(ensureSeason(env.DB).catch(e => console.log('temporada', e.stack || e.message)));
  },
};

// Temporadas da ranqueada (Fase 2): 8 semanas cada, a primeira começando em 16/12/2026 à meia-noite de Brasília.
// No fim de uma temporada o servidor guarda o ranking final (season_results) e faz a redução parcial: cada nota anda
// metade do caminho de volta a 1500 e o desvio sobe para pelo menos 150 (a nota fica provisória por algumas partidas).
// O fechamento roda no gatilho diário (cron) e também antes de qualquer partida ranqueada ou consulta ao ranking, e é
// feito uma vez só: a linha "season" da tabela kv só avança se ainda estiver no número antigo.
export const SEASON_START = Date.UTC(2026, 11, 16, 3);   // 16/12/2026 00:00 em Brasília (UTC-3)
export const SEASON_DAYS = 56;
const SEASON_MS = SEASON_DAYS * 86400000;
export const SOFT_RESET = 0.5, SOFT_RD = 150;

export function seasonAt(now = Date.now()){
  const n = Math.max(1, Math.floor((now - SEASON_START) / SEASON_MS) + 1);
  const start = SEASON_START + (n - 1) * SEASON_MS;
  return { n, start, end:start + SEASON_MS };
}
export const seasonWindow = n => ({ n, start:SEASON_START + (n - 1) * SEASON_MS, end:SEASON_START + n * SEASON_MS });
// a partir de quando as partidas contam para o ranking de uma temporada: a 1ª inclui as ranqueadas de antes dela
// (não houve temporada anterior, e o ranking não fica vazio no lançamento)
export const seasonFrom = n => n === 1 ? 0 : seasonWindow(n).start;

// fecha as temporadas que já acabaram; devolve o número da temporada em curso
export async function ensureSeason(db, now = Date.now()){
  const cur = seasonAt(now).n;
  if (!db) return cur;
  const row = await db.prepare("SELECT v FROM kv WHERE k = 'season'").first();
  const v = row ? parseInt(row.v, 10) : NaN;
  let done = Number.isFinite(v) ? v : 1;
  if (!row) await db.prepare("INSERT OR IGNORE INTO kv (k, v) VALUES ('season', ?)").bind(String(cur)).run();
  while (row && done < cur){ await closeSeason(db, done, now); done++; }
  return cur;
}

async function closeSeason(db, s, now){
  // só um pedido fecha a temporada: o UPDATE condicional é a trava
  const claim = await db.prepare("UPDATE kv SET v = ? WHERE k = 'season' AND v = ?").bind(String(s + 1), String(s)).run();
  if (!claim.meta || !claim.meta.changes) return false;
  const w = seasonWindow(s), st = [];
  for (const pool of ['xadrez', 'arcano']){
    st.push(db.prepare(`INSERT OR IGNORE INTO season_results (season, pool, user_id, rank, r, rd, games, created)
      SELECT ?1, ?2, user_id, ROW_NUMBER() OVER (ORDER BY r DESC), r, rd, n, ?3 FROM (
        SELECT ratings.user_id AS user_id, ratings.r AS r, ratings.rd AS rd,
          (SELECT COUNT(*) FROM games g WHERE g.ranked = 1 AND g.mode = ?2 AND g.ended >= ?4 AND g.ended < ?5 AND (g.white = ratings.user_id OR g.black = ratings.user_id)
            AND g.result IN ('1-0', '0-1', '1/2-1/2')) AS n
        FROM ratings JOIN users ON users.id = ratings.user_id
        WHERE ratings.pool = ?2 AND users.kind = 'account' AND users.deleted = 0) WHERE n > 0`).bind(s, pool, now, seasonFrom(s), w.end));
  }
  st.push(db.prepare('UPDATE ratings SET r = 1500 + (r - 1500) * ?, rd = MAX(rd, ?), updated = ? WHERE games > 0').bind(SOFT_RESET, SOFT_RD, now));
  await db.batch(st);
  return true;
}

// resumo para o cliente: temporada em curso e o pódio da anterior
export async function seasonInfo(db, now = Date.now()){
  const cur = seasonAt(now), out = { n:cur.n, start:cur.start, end:cur.end, now, days_left:Math.max(0, Math.ceil((cur.end - now) / 86400000)), previous:null };
  if (db && cur.n > 1){
    const rows = (await db.prepare(`SELECT sr.pool, sr.rank, sr.r, sr.games, users.id AS id, users.name AS name FROM season_results sr JOIN users ON users.id = sr.user_id
      WHERE sr.season = ? AND sr.rank <= 3 ORDER BY sr.pool, sr.rank`).bind(cur.n - 1).all()).results;
    out.previous = { n:cur.n - 1, xadrez:[], arcano:[] };
    for (const x of rows) (out.previous[x.pool] || []).push({ rank:x.rank, id:x.id, name:x.name, rating:Math.round(x.r), games:x.games });
  }
  return out;
}

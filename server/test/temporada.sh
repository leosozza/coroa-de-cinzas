#!/bin/bash
# Fechamento de temporada no banco LOCAL (nunca use --remote aqui): cria duas contas com nota e uma partida ranqueada
# dentro da "temporada 0", volta o marcador da temporada para 0 e chama /api/season. Esperado: o ranking final da
# temporada 0 guardado (1º X, 2º Y) e as notas reduzidas metade do caminho até 1500 (1700 -> 1600, 1300 -> 1400).
# Uso (com o wrangler dev local rodando): bash test/temporada.sh [http://127.0.0.1:8787]
set -e
cd "$(dirname "$0")/.."
BASE=${1:-http://127.0.0.1:8787}
q(){ npx -y wrangler@4 d1 execute arcane-chess --local --json --command "$1" 2>/dev/null; }
INICIO=$(node -e "import('./src/seasons.js').then(m => console.log(m.SEASON_START))")
FIM0=$((INICIO - 10 * 86400000))
q "DELETE FROM season_results WHERE season = 0; DELETE FROM games WHERE id = 'tstseas0';
   INSERT OR REPLACE INTO users (id, kind, name, created, deleted) VALUES ('tst_x', 'account', 'Temporada X', 0, 0), ('tst_y', 'account', 'Temporada Y', 0, 0);
   INSERT OR REPLACE INTO ratings (user_id, pool, r, rd, vol, games, updated) VALUES ('tst_x', 'xadrez', 1700, 80, 0.06, 5, $FIM0), ('tst_y', 'xadrez', 1300, 90, 0.06, 5, $FIM0);
   INSERT INTO games (id, mode, tc, ranked, white, black, result, reason, plies, started, ended) VALUES ('tstseas0', 'xadrez', '10+0', 1, 'tst_x', 'tst_y', '1-0', 'mate', 40, $FIM0, $FIM0);
   INSERT INTO kv (k, v) VALUES ('season', '0') ON CONFLICT(k) DO UPDATE SET v = '0';" > /dev/null
curl -s "$BASE/api/season" > /dev/null
OUT=$(q "SELECT (SELECT v FROM kv WHERE k = 'season') AS marca,
  (SELECT group_concat(user_id || ':' || rank, ',') FROM season_results WHERE season = 0 AND pool = 'xadrez' AND user_id LIKE 'tst_%') AS podio,
  (SELECT group_concat(user_id || ':' || CAST(r AS INTEGER) || ':' || CAST(rd AS INTEGER), ',') FROM ratings WHERE user_id IN ('tst_x', 'tst_y') AND pool = 'xadrez') AS notas")
echo "$OUT" | node -e "
let s = ''; process.stdin.on('data', d => s += d).on('end', () => {
  const r = JSON.parse(s)[0].results[0]; let f = 0; const ok = (c, m) => { if (!c){ f++; console.log('FALHOU:', m); } };
  ok(r.marca === '1', 'marcador avançou para 1: ' + r.marca);
  const pos = id => { const it = (r.podio || '').split(',').find(x => x.startsWith(id + ':')); return it ? +it.split(':')[1] : NaN; };
  ok(pos('tst_x') >= 1 && pos('tst_y') > pos('tst_x'), 'pódio da temporada 0 (X à frente de Y): ' + r.podio);
  ok(/tst_x:1600:150/.test(r.notas) && /tst_y:1400:150/.test(r.notas), 'notas reduzidas e desvio 150: ' + r.notas);
  console.log(f ? f + ' falhas' : 'temporada: 3 ok'); process.exit(f ? 1 : 0);
});"
# uma segunda chamada não reduz de novo
curl -s "$BASE/api/season" > /dev/null
q "SELECT CAST(r AS INTEGER) AS r FROM ratings WHERE user_id = 'tst_x' AND pool = 'xadrez'" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s)[0].results[0].r; console.log(r === 1600 ? 'sem fechar duas vezes: ok' : 'FALHOU: fechou de novo, nota ' + r); process.exit(r === 1600 ? 0 : 1);})"
q "DELETE FROM games WHERE id = 'tstseas0'; DELETE FROM ratings WHERE user_id IN ('tst_x', 'tst_y'); DELETE FROM season_results WHERE user_id IN ('tst_x', 'tst_y'); DELETE FROM users WHERE id IN ('tst_x', 'tst_y');" > /dev/null

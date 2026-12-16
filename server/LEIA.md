# Servidor online do Arcane Chess

Worker (API) + Durable Object `GameRoom` (uma sala por partida) + D1. As regras vêm de `../engine/arcano-rules.js`, o mesmo motor embutido no jogo, sem cópia. Se o motor mudar, mude no HTML, regenere o módulo e rode `node tools/engine-sync-check.js`.

## Rodar local (sem conta, sem custo)
```
cd server
cp .dev.vars.example .dev.vars            # troque o valor; para os testes use também RECONNECT_MS=3000, FIRST_MOVE_MS=8000, DEV_TC=1
npx -y wrangler@4 d1 migrations apply arcane-chess --local
npx -y wrangler@4 dev --local --port 8787 --ip 127.0.0.1
node test/e2e.mjs                         # noutro terminal: 33 verificações (sala por link)
node test/queue.mjs                       # 23 verificações (filas, Glicko-2, ligas); .dev.vars com QUEUE_AI_MS=4000 e SHOW_MS=5000
node test/glicko2.test.mjs                # Glicko-2 contra o exemplo do artigo
```

## Criar na nuvem (dono da conta)
```
npx wrangler@4 d1 create arcane-chess                        # cole o database_id no wrangler.toml
npx wrangler@4 d1 migrations apply arcane-chess --remote
npx wrangler@4 secret put SESSION_SECRET                     # valor aleatório longo
npx wrangler@4 deploy
```
Durable Objects com SQLite e D1 cabem no plano gratuito. `DEV_TC`, `RECONNECT_MS`, `FIRST_MOVE_MS`, `QUEUE_AI_MS` e `SHOW_MS` não devem existir em produção (padrões: 60 s, 60 s, 8 s e 30 s; a espera da fila pela IA muda no `aiMs` de `src/queue.js`).

## Protocolo
- `POST /api/guest {name?}` → `{ token, user }`. A ficha vai no `Authorization: Bearer` e na 1ª mensagem do WebSocket.
- `POST /api/rooms {mode:'xadrez'|'arcano', tc:'10+0'|'3+2'|'5+3'|'12+5'|'livre', color:'w'|'b'|'random', deck?}` → `{ id, link }` (link `https://arcanechess.pages.dev/#sala=<id>`).
- `GET /api/rooms/:id` → estado público da sala. `GET /api/rooms/:id/ws` → WebSocket.
- Cliente → sala: `{t:'hello', token}`, `{t:'act', a:{type:'move', from, to, promotion?} | {type:'card', uid, picks} | {type:'end'}}`, `{t:'resign'}`, `{t:'draw', op:'offer'|'accept'|'decline'}`, `{t:'ping'}`.
- Sala → cliente: `welcome` (lugar: `w`, `b` ou `null` para espectador), `state` (vista do motor para aquele lugar, eventos filtrados, relógios, presença, oferta de empate), `error`, `pong`.
- Fila: `GET /api/queue/ranked|casual/<ritmo>/ws`, 1ª mensagem `{t:'hello', token}`. A fila manda `queued`, `waiting` (espera, tamanho, janela), `offer-ai` (nível 1–3), `match` (`room`, `color`, `ranked`, `opponent`) ou `replaced` (outra aba). Depois do `match`, o cliente entra na sala pelo WebSocket da sala.
- `GET /api/me` traz `ratings.xadrez` e `ratings.arcano` (`r`, `rd`, `games`, `provisional`, `league`, `leagueName`, `rank`). `GET /api/leaderboard?pool=xadrez`. `GET /api/config` (ritmos, filas, ligas).
- Fim de partida ranqueada: `result.rating = { w:{ before, after, delta, rd }, b:{…} }`.

## Cliente no jogo
- O endereço do servidor é a constante `ONLINE_API` em `coroa-de-cinzas.html` (procure por `ONLINE_API =`). Teste local: abra o jogo servido em `http://localhost:8767/...?api=http://127.0.0.1:8787` (o `?api=` só aceita localhost e 127.0.0.1).
- Para testar duas abas reais com recarga de página, use no `.dev.vars` `RECONNECT_MS=30000` e `FIRST_MOVE_MS=60000` (a página leva alguns segundos para carregar a cena); para `test/e2e.mjs` volte a 3000 e 8000.
- `POST /api/name {name}` troca o nome público sem perder a nota (devolve uma ficha nova).
- `GET /api/campanha` e `POST /api/campanha {fases:{'1-1':[venceu, portador, rápido]}, cartas:[nome], selos:[mundo]}`: progresso da Conquista dos Mundos da conta (`campaign_progress` e `campaign_items`, migração 0004). O POST só soma (estrelas em bits, cartas e Selos por união) e devolve o total; o convidado fundido numa conta leva o progresso. Teste: `node test/campanha.mjs` (13 verificações, `DEV_AUTH=1`).

## Login (Google e Discord)
- Fluxo: `POST /api/auth/start {provider, return}` (com a ficha do convidado) → URL do provedor com `state` e PKCE S256 → `GET /api/auth/<provedor>/callback` → página do jogo com `#login=<código de uso único>` → `POST /api/auth/exchange {code}` → `{ token, user }`. `GET /api/auth/providers` diz quais botões mostrar. `POST /api/me/birth {birth}`.
- Ids públicos: `GOOGLE_CLIENT_ID` e `DISCORD_CLIENT_ID` em `[vars]` do `wrangler.toml` (vazios escondem o botão). Segredos só com `npx wrangler@4 secret put GOOGLE_CLIENT_SECRET` e `npx wrangler@4 secret put DISCORD_CLIENT_SECRET`.
- Teste local: `DEV_AUTH=1` no `.dev.vars` liga o provedor falso (`/api/auth/fake/…`, com página de login e conferência real do PKCE); `node test/auth.mjs` (23 verificações). Nunca usar `DEV_AUTH` em produção.
- Migração nova: `migrations/0002_oauth.sql` (`oauth_states`, `login_codes`, `users.merged_into`). Na nuvem: `npx wrangler@4 d1 migrations apply arcane-chess --remote`.

## No ar (06/11/2026)

- API: https://arcane-chess-api.leonardo-zogbi.workers.dev (o `ONLINE_API` do jogo aponta para ela).
- D1 `arcane-chess` criado e com as migrações 0001 e 0002 aplicadas; `SESSION_SECRET` gravado como segredo (gerado na máquina, nunca impresso).
- Teste rápido contra o servidor publicado: `node test/smoke.mjs https://arcane-chess-api.leonardo-zogbi.workers.dev`
  (10 verificações: health, CORS, sala por link com mate, mão escondida no Arcano, pareamento na fila casual).
- Em produção nunca criar `DEV_AUTH`, `DEV_TC`, `RECONNECT_MS`, `FIRST_MOVE_MS`, `QUEUE_AI_MS` ou `SHOW_MS`.
- Login Google/Discord continua escondido até os apps serem registrados (ids em `wrangler.toml`, segredos por `wrangler secret put`).

## Fase 2 (a): Arcano ranqueado, perfil e replays
- Filas novas: `GET /api/queue/arcano-ranked/12+5/ws` e `/api/queue/arcano-casual/12+5/ws`; o hello leva o grimório: `{t:'hello', token, deck:'tempestade'|'cinzas'|'arcano'}`. `GET /api/config` lista `decks` e o carimbo `rules`.
- `GET /api/profile/:uid` → `{ user, ratings:{xadrez, arcano}, stats:{xadrez:{w,l,d}, arcano:{w,l,d}}, deck:{id, games}, recent:[até 20] }`.
- `GET /api/replay/:id` → `{ mode, seed, decks, actions, moves, players, result, reason, rules, rulesNow, delta }` (só partidas terminadas). Para reproduzir: `ARC.create({seed, decks, oracle:'previsto'})` (ou `{seed, pure:true}`) e `ARC.apply` em cada ação.
- Migração nova: `migrations/0003_replays.sql` (colunas em `games`: seed, deck_w, deck_b, actions, rules, w_name, b_name, w_delta, b_delta; índice por data). Aplicar antes do deploy: `npx wrangler@4 d1 migrations apply arcane-chess --remote` (sem ela, o código novo não consegue gravar as partidas).
- Testes: `node test/fase2.mjs` (local). O `test/smoke.mjs` agora confere o replay e o perfil da partida por link e pareia dois na fila casual do Arcano; rode depois da migração 0003 e do deploy.

## Fase 2 (c): desafio do dia, missões e temporadas
- `GET /api/desafio?day=AAAA-MM-DD` (sessão opcional) → `{ day, tipo, players, winners, best, mine:{won, moves, tries}, rank }`. `POST /api/desafio {day, won, moves}` (com sessão) guarda a melhor tentativa; só hoje ou ontem (horário de Brasília). Vitória exige `moves` inteiro entre o piso do tipo do dia (`PISO` em `src/hoje.js`: Relâmpago 3, Portador 2, Sobrevivência 5, Regra 3, Problema 2) e 300; fora disso, 400 e nada gravado. No dia de Problema a classificação e o `best` são por tentativas até acertar (depois de acertar, as tentativas param de contar).
- `GET /api/missoes` e `POST /api/missoes {claims:[{day, id}]}` (com sessão) → `{ ouro, dias:{dia:[ids]} }`: só soma, no máximo 4 por dia, 14 dias para trás, ids de `MISSOES` em `src/hoje.js` (os valores repetem os do jogo). Só valem as três missões sorteadas do dia (`missoesDoDia`, o mesmo sorteio de `hojeMissoesDoDia` do jogo: a ordem das chaves de `FAIXA` tem de ser a de `HOJE_MISSOES`), o baú `todas` só com as três, e `desafio` só com a vitória do dia já gravada em `daily_challenge` (o jogo manda o resultado antes e reenvia a missão recusada). A mesma regra (`filtraMissoes`) vale na fusão de convidado com conta.
- `GET /api/season` → `{ n, start, end, now, days_left, previous:{n, xadrez:[top3], arcano:[top3]} }`. `GET /api/leaderboard` traz `season` e lista só quem jogou ranqueada na temporada; `?season=n` de uma que acabou devolve o ranking final guardado. `GET /api/config` traz `season`.
- Fechamento da temporada (`src/seasons.js`): gatilho diário `crons = ["5 3 * * *"]` no `wrangler.toml` e também antes de cada ranqueada e de cada consulta; a linha `season` da tabela `kv` é a trava (fecha uma vez só).
- Migração `migrations/0006_fase2c.sql` (só cria tabelas: `daily_challenge`, `daily_claims`, `season_results`, `kv`). O convidado fundido numa conta leva desafio e missões (`mergeGuest` em `src/oauth.js`).
- Testes locais: `node test/fase2c.mjs` (29 verificações, `DEV_AUTH=1`) e `bash test/temporada.sh` (fecha uma temporada no banco **local**: pódio, redução das notas e trava).

## Lote 11: endurecimento (corpo nulo, missões, desafio, salas, nomes, nota)
- Corpo JSON que não é objeto (`null`, lista, texto) vira `{}` em todas as rotas e a mensagem `null` no WebSocket da sala recebe `Mensagem inválida.` (antes: 500 e exceção). Cartas da campanha só do catálogo (`data/cartas.json`, nome ou id).
- Sala por link que ninguém ocupa some depois de `ROOM_WAIT_MS` (padrão 24 h; nos testes, `--var ROOM_WAIT_MS:6000`): quem esperava recebe o código 4004 e `GET /api/rooms/:id` passa a 404. Estranhos não tomam o lugar do criador da sala.
- Nomes: `src/names.js` (lista curta e comentada para o dono revisar). Nome bloqueado vira `Convidado NNNN` em `/api/guest` e no login, e `/api/name` responde 400 `Escolha outro nome.`.
- Ranqueada contra fábrica de nota (decisão D5): a partir da 3ª ranqueada com nota do mesmo par em 24 h, e na desistência ou abandono com menos de 20 meios-lances, a partida fica no histórico como não ranqueada e o fim traz `result.unrated` (`repetida` ou `curta`) no lugar de `result.rating`. Na fusão de convidado com uma conta que já tem ranqueadas, fica a nota da conta e as partidas somam.
- Limite de uso por IP (`limitado` em `src/index.js`, 429 `Muitos pedidos. Espere um minuto.`): só age com os bindings `RL`/`RL_CRIA`, que estão **comentados** no `wrangler.toml` até o dono confirmar com a Cloudflare que o binding de Rate Limiting é do plano gratuito e sem custo. Localmente o binding funciona (wrangler 4.36 ou mais novo).
- Testes: `GAME_ORIGIN=http://localhost:8767 ROOM_WAIT_MS=6000 node test/fase2d.mjs http://127.0.0.1:8787 [URL de um wrangler dev com os bindings RL ligados]` (o wrangler dev com `--var ROOM_WAIT_MS:6000`). O `fase2c.mjs` e o `fase2.mjs` foram ajustados ao piso de lances e à trava de 20 meios-lances.

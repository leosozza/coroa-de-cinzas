// Fase 2 (c): desafio do dia, missões (Ouro de Runa) e temporada. Uso: wrangler dev local rodando (.dev.vars com DEV_AUTH=1):
//   node test/fase2c.mjs [http://127.0.0.1:8787]
// O fechamento de temporada é testado à parte (test/temporada.sh), porque precisa mexer no banco local.
const BASE = process.argv[2] || 'http://127.0.0.1:8787', GAME = 'http://localhost:8767/index.html?api=' + BASE;
const RUN = Date.now().toString(36);
let fails = 0, passes = 0; const ok = (c, m) => { if (c) passes++; else { fails++; console.log('FALHOU:', m); } };
async function api(path, o = {}){
  const r = await fetch(BASE + path, { method:o.body ? 'POST' : 'GET', headers:{ 'content-type':'application/json', ...(o.token ? { Authorization:'Bearer ' + o.token } : {}) }, body:o.body ? JSON.stringify(o.body) : undefined });
  let j = null; try { j = await r.json(); } catch (e){}
  return { status:r.status, j };
}
const guest = async name => (await api('/api/guest', { body:{ name } })).j;
async function login(token, sub, name){
  const st = await api('/api/auth/start', { token, body:{ provider:'fake', return:GAME } });
  const a = await fetch(new URL(st.j.url) + '&' + new URLSearchParams({ sub, name }), { redirect:'manual' });
  const c = await fetch(new URL(a.headers.get('location')), { redirect:'manual' });
  const code = ((c.headers.get('location') || '').match(/#login=([^&]+)$/) || [])[1];
  return (await api('/api/auth/exchange', { body:{ code } })).j;
}
const diaBR = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const hoje = diaBR(), ontem = diaBR(Date.now() - 86400000), velho = diaBR(Date.now() - 3 * 86400000), antigo = diaBR(Date.now() - 20 * 86400000);

// ---- desafio do dia ----
let r = await api('/api/desafio');
ok(r.status === 200 && r.j.day === hoje && r.j.mine === null, 'GET sem sessão devolve os totais de hoje: ' + JSON.stringify(r.j));
const base = r.j;
ok((await api('/api/desafio', { body:{ day:hoje, won:true, moves:10 } })).status === 401, 'POST sem sessão: 401');
const A = await guest('Guardiao A ' + RUN), B = await guest('Guardiao B ' + RUN);
r = await api('/api/desafio', { token:A.token, body:{ day:hoje, won:false } });
ok(r.status === 200 && r.j.mine && r.j.mine.won === false && r.j.mine.tries === 1, 'derrota registrada: ' + JSON.stringify(r.j.mine));
r = await api('/api/desafio', { token:A.token, body:{ day:hoje, won:true, moves:20 } });
ok(r.j.mine.won && r.j.mine.moves === 20 && r.j.mine.tries === 2, 'vitória em 20: ' + JSON.stringify(r.j.mine));
ok(r.j.winners === base.winners + 1 && r.j.players === base.players + 1, 'totais: +1 jogador e +1 vencedor: ' + JSON.stringify(r.j));
r = await api('/api/desafio', { token:A.token, body:{ day:hoje, won:true, moves:25 } });
ok(r.j.mine.moves === 20 && r.j.mine.tries === 3, 'vitória pior não troca a melhor: ' + JSON.stringify(r.j.mine));
r = await api('/api/desafio', { token:A.token, body:{ day:hoje, won:false } });
ok(r.j.mine.won && r.j.mine.moves === 20, 'derrota depois da vitória não apaga a vitória');
r = await api('/api/desafio', { token:A.token, body:{ day:hoje, won:true, moves:3 } });
ok(r.j.mine.moves === 3, 'vitória melhor troca: ' + JSON.stringify(r.j.mine));
r = await api('/api/desafio', { token:A.token, body:{ day:hoje, won:true, moves:999 } });
ok(r.j.mine.moves === 3, 'lances absurdos não valem');
ok((await api('/api/desafio', { token:A.token, body:{ day:velho, won:true, moves:5 } })).status === 400, 'desafio de 3 dias atrás já fechou');
ok((await api('/api/desafio', { token:A.token, body:{ day:'2026-13-45', won:true, moves:5 } })).status === 400, 'dia inválido: 400');
r = await api('/api/desafio', { token:A.token, body:{ day:ontem, won:true, moves:30 } });
ok(r.status === 200 && r.j.day === ontem && r.j.mine.moves === 30, 'o de ontem ainda aceita');
r = await api('/api/desafio', { token:B.token, body:{ day:hoje, won:true, moves:4 } });
ok(r.j.mine.moves === 4 && r.j.rank >= 2, 'B fez 4 lances e fica atrás de A (3): rank ' + r.j.rank);
r = await api('/api/desafio?day=' + hoje, { token:A.token });
ok(r.j.mine.moves === 3 && r.j.rank >= 1 && r.j.best <= 3, 'GET com sessão traz a minha tentativa e o melhor do dia: ' + JSON.stringify(r.j));

// ---- missões ----
ok((await api('/api/missoes')).status === 401, 'missões sem sessão: 401');
r = await api('/api/missoes', { token:A.token });
ok(r.status === 200 && r.j.ouro === 0, 'saldo começa em 0');
r = await api('/api/missoes', { token:A.token, body:{ claims:[{ day:hoje, id:'roque' }, { day:hoje, id:'nao-existe' }, { day:antigo, id:'dama' }, { day:hoje, id:'__proto__' }, { day:hoje, id:'toString' }] } });
ok(r.j.ouro === 10, 'só a missão válida de um dia válido conta: ' + JSON.stringify(r.j));
r = await api('/api/missoes', { token:A.token, body:{ claims:[{ day:hoje, id:'roque' }, { day:hoje, id:'vitoria_ia' }, { day:hoje, id:'desafio' }, { day:hoje, id:'todas' }, { day:hoje, id:'dama' }] } });
ok(r.j.ouro === 10 + 20 + 30 + 25, 'a repetida não conta de novo e o 5º do dia é recusado: ' + r.j.ouro);
ok(JSON.stringify((r.j.dias[hoje] || []).slice().sort()) === JSON.stringify(['desafio', 'roque', 'todas', 'vitoria_ia']), 'missões de hoje: ' + JSON.stringify(r.j.dias));
r = await api('/api/missoes', { token:A.token, body:{ claims:[{ day:ontem, id:'mestre' }] } });
ok(r.j.ouro === 85 + 30 && r.j.dias[ontem].length === 1, 'missão de ontem soma: ' + r.j.ouro);
r = await api('/api/missoes', { token:B.token });
ok(r.j.ouro === 0, 'o saldo de A não aparece para B');

// ---- convidado fundido numa conta leva desafio e missões ----
const C = await guest('Guardiao C ' + RUN);
const accC = await login(C.token, 'sub-f2c-' + RUN, 'Conta ' + RUN);
ok(accC && accC.token, 'C virou conta');
await api('/api/missoes', { token:accC.token, body:{ claims:[{ day:hoje, id:'roque' }, { day:hoje, id:'partida' }] } });
await api('/api/desafio', { token:accC.token, body:{ day:hoje, won:true, moves:9 } });
const accA = await login(A.token, 'sub-f2c-' + RUN, 'Conta ' + RUN);
ok(accA && accA.user && accA.user.id === accC.user.id, 'A entrou na conta de C');
r = await api('/api/missoes', { token:accA.token });
ok(r.j.ouro === 10 + 10 + 20 + 30 + 25 + 30, 'o saldo junta sem repetir o roque: ' + r.j.ouro);
r = await api('/api/desafio?day=' + hoje, { token:accA.token });
ok(r.j.mine && r.j.mine.moves === 3 && r.j.mine.tries >= 6, 'fica a melhor tentativa (3) e as tentativas somam: ' + JSON.stringify(r.j.mine));

// ---- temporada ----
r = await api('/api/season');
ok(r.status === 200 && r.j.n >= 1 && r.j.end - r.j.start === 56 * 86400000 && r.j.days_left >= 0 && r.j.days_left <= 57, 'temporada em curso: ' + JSON.stringify(r.j));
r = await api('/api/leaderboard?mode=arcano');
ok(r.status === 200 && r.j.season && r.j.season.n >= 1 && r.j.season.final === false, 'ranking traz a temporada: ' + JSON.stringify(r.j.season));
r = await api('/api/config');
ok(r.j.season && r.j.season.n >= 1, 'config traz a temporada');
r = await api('/api/health');
ok(r.j.version === 'fase2-c', 'versão fase2-c');

console.log(`${passes} ok, ${fails} falhas`);
process.exit(fails ? 1 : 0);

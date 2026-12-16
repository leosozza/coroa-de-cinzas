// Lote 11: checagens baratas do servidor. Corpo 'null' sem 500 (API e WebSocket), missões só do dia (o mesmo sorteio do
// jogo), 'desafio' só com a vitória gravada, piso de lances do desafio e Problema classificado por tentativas, cartas da
// campanha só do catálogo, sala por link que expira, assento do criador, filtro de nomes, filtro de contas de teste,
// travas da ranqueada contra fábrica de nota (D5) e limite de uso (se o binding existir).
// Uso (wrangler dev local com o .dev.vars de teste, DEV_AUTH=1, e --var ROOM_WAIT_MS:6000):
//   GAME_ORIGIN=http://localhost:8767 ROOM_WAIT_MS=6000 node test/fase2d.mjs [http://127.0.0.1:8787] [URL de um servidor com o limite ligado]
// GAME_ORIGIN tem de estar em ALLOWED_ORIGINS (é a volta do login de teste). Sem o 2º endereço, o limite de uso só é
// conferido se o servidor principal tiver os bindings RL/RL_CRIA (senão aparece como "não testado").
import { readFileSync } from 'fs';
import { missoesDoDia, filtraMissoes, tipoDoDia, PISO, MISSOES, FAIXA } from '../src/hoje.js';
import { nomeBloqueado, cleanName } from '../src/names.js';
import catalog from '../../data/cartas.json' with { type:'json' };

const BASE = process.argv[2] || 'http://127.0.0.1:8787', RL_BASE = process.argv[3] || null, WSB = BASE.replace(/^http/, 'ws');
const GAME = (process.env.GAME_ORIGIN || 'http://localhost:8767') + '/index.html?api=' + BASE;
const ROOM_WAIT = +process.env.ROOM_WAIT_MS || 6000;
const RUN = Date.now().toString(36).slice(-6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0, passes = 0, skips = [], STEP = '';
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('FALHOU [' + STEP + ']:', m); } };
async function api(path, o = {}, base = BASE){
  const r = await fetch(base + path, { method:o.body !== undefined || o.raw !== undefined ? 'POST' : 'GET', headers:{ 'content-type':'application/json', ...(o.token ? { Authorization:'Bearer ' + o.token } : {}) },
    body:o.raw !== undefined ? o.raw : o.body !== undefined ? JSON.stringify(o.body) : undefined });
  let j = null; try { j = await r.json(); } catch (e){}
  return { status:r.status, j };
}
const guest = async name => (await api('/api/guest', { body:{ name } })).j;
async function login(token, sub, name){
  const st = await api('/api/auth/start', { token, body:{ provider:'fake', return:GAME } });
  if (!st.j || !st.j.url) throw new Error('login de teste recusado (GAME_ORIGIN fora de ALLOWED_ORIGINS?): ' + JSON.stringify(st.j));
  const a = await fetch(new URL(st.j.url) + '&' + new URLSearchParams({ sub, name }), { redirect:'manual' });
  const c = await fetch(new URL(a.headers.get('location')), { redirect:'manual' });
  const code = ((c.headers.get('location') || '').match(/#login=([^&]+)$/) || [])[1];
  return (await api('/api/auth/exchange', { body:{ code } })).j;
}
function sock(path, token, extra = {}, sendHello = true){
  const ws = new WebSocket(WSB + path), msgs = [], W = [];
  const c = { ws, msgs, last:null, seat:undefined, closed:null, raw:t => ws.send(t), send:o => ws.send(JSON.stringify(o)), close:() => { try { ws.close(); } catch (e){} },
    move:(from, to) => c.send({ t:'act', a:{ type:'move', from, to } }),
    wait:(f, ms = 15000) => new Promise((res, rej) => {
      const g = m => { try { return f(m); } catch (e){ return false; } };
      const h = msgs.find(g); if (h) return res(h);
      const w = { g, res }; W.push(w);
      setTimeout(() => { const i = W.indexOf(w); if (i >= 0){ W.splice(i, 1); rej(new Error(`tempo esgotado [${STEP}]: ${String(f).slice(0, 90)} · últimas ${JSON.stringify(msgs.slice(-2).map(m => ({ t:m.t, n:m.n, err:m.err, status:m.status })))}`)); } }, ms);
    }) };
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); msgs.push(m); if (m.t === 'state') c.last = m; if (m.t === 'welcome') c.seat = m.you.seat; for (const w of W.slice()) if (w.g(m)){ W.splice(W.indexOf(w), 1); w.res(m); } });
  c.opened = new Promise(r => ws.addEventListener('open', () => { if (sendHello) c.send({ t:'hello', token, ...extra }); r(); }));
  c.closedP = new Promise(r => ws.addEventListener('close', e => { c.closed = e.code; r(e.code); }));
  return c;
}
const st = f => m => m.t === 'state' && m.state && f(m);
const diaBR = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const hoje = diaBR(), ontem = diaBR(Date.now() - 86400000);
const meRating = async (tok, pool = 'xadrez') => (await api('/api/me', { token:tok })).j.ratings[pool];

// uma ranqueada de Xadrez Puro pela fila entre A e B. tipo: 'mate' (mate do louco: as Pretas vencem), 'empate' (2 lances e
// empate por acordo), 'curta' (2 lances e as Brancas desistem), 'longa' (20 meios-lances e as Brancas desistem)
const LONGA = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'd2d3', 'd7d6', 'b1c3', 'g8f6', 'c1e3', 'c8e6', 'a2a3', 'a7a6', 'h2h3', 'h7h6', 'd1d2', 'd8d7', 'a3a4', 'a6a5'];
async function ranqueada(A, B, tipo){
  const qa = sock('/api/queue/ranked/10+0/ws', A.token); await qa.wait(m => m.t === 'queued');
  const qb = sock('/api/queue/ranked/10+0/ws', B.token);
  const ma = await qa.wait(m => m.t === 'match', 30000); await qb.wait(m => m.t === 'match', 30000);
  qa.close(); qb.close();
  const [W, Bk] = ma.color === 'w' ? [A, B] : [B, A];
  const rw = sock(`/api/rooms/${ma.room}/ws`, W.token), rb = sock(`/api/rooms/${ma.room}/ws`, Bk.token);
  await rw.wait(st(m => m.status === 'playing')); await rb.wait(st(m => m.status === 'playing'));
  const seq = tipo === 'mate' ? ['f2f3', 'e7e5', 'g2g4', 'd8h4'] : tipo === 'longa' ? LONGA : ['e2e4', 'e7e5'];
  for (let i = 0; i < seq.length; i++){ (i % 2 ? rb : rw).move(seq[i].slice(0, 2), seq[i].slice(2)); await rw.wait(st(m => m.state.hist.length === i + 1)); }
  if (tipo === 'empate'){ rw.send({ t:'draw', op:'offer' }); await rb.wait(st(m => m.drawOffer === 'w')); rb.send({ t:'draw', op:'accept' }); }
  if (tipo === 'curta' || tipo === 'longa') rw.send({ t:'resign' });
  const over = await rw.wait(st(m => m.status === 'over'));
  rw.close(); rb.close();
  return { over, room:ma.room, W, B:Bk };
}

async function main(){
  // ---------------------------------------------------------------- seg-10: corpo 'null'
  STEP = 'seg-10';
  const N0 = await guest('Nulo ' + RUN);
  for (const path of ['/api/hit', '/api/name', '/api/campanha', '/api/rooms', '/api/missoes', '/api/desafio', '/api/guest', '/api/auth/start', '/api/auth/exchange', '/api/me/birth']){
    for (const raw of ['null', '[1]', '"x"', '7']){
      const r = await api(path, { token:N0.token, raw });
      ok(r.status !== 500 && r.status < 500, `POST ${path} com corpo ${raw}: ${r.status} ${JSON.stringify(r.j)}`);
    }
  }
  // sala: 'null' antes e depois do hello recebe "Mensagem inválida." e o socket continua vivo
  const rn = (await api('/api/rooms', { token:N0.token, body:{ mode:'xadrez', tc:'10+0', color:'w' } })).j;
  const sn = sock(`/api/rooms/${rn.id}/ws`, N0.token, {}, false); await sn.opened;
  sn.raw('null'); ok((await sn.wait(m => m.t === 'error')).err === 'Mensagem inválida.', "sala: 'null' antes do hello");
  sn.send({ t:'hello', token:N0.token }); await sn.wait(m => m.t === 'welcome');
  sn.raw('null'); await sn.wait(m => m.t === 'error' && m.err === 'Mensagem inválida.' && sn.msgs.filter(x => x.err === 'Mensagem inválida.').length === 2);
  sn.send({ t:'ping' }); ok(!!(await sn.wait(m => m.t === 'pong')), "sala: socket vivo depois do 'null'");
  sn.close();
  // fila: 'null' é ignorado e o hello seguinte funciona
  const qn = sock('/api/queue/casual/5+3/ws', N0.token, {}, false); await qn.opened;
  qn.raw('null'); qn.raw('[1]'); qn.send({ t:'hello', token:N0.token });
  ok((await qn.wait(m => m.t === 'queued')).queue === 'casual', "fila: 'null' ignorado e o hello seguinte entra na fila");
  qn.close();

  // ---------------------------------------------------------------- seg-01: missões
  STEP = 'seg-01';
  // o sorteio do servidor é o mesmo do jogo (código extraído de coroa-de-cinzas.html), em 400 dias
  const html = readFileSync(new URL('../../coroa-de-cinzas.html', import.meta.url), 'utf8');
  const grab = re => { const m = html.match(re); if (!m) throw new Error('não achei no jogo: ' + re); return m[0]; };
  const jogo = new Function([grab(/function hojeRng\(str\)\{[\s\S]*?\n\}/), grab(/const HOJE_MISSOES = \{[\s\S]*?\n\};/), grab(/function hojeMissoesDoDia\([\s\S]*?\n\}/),
    grab(/const HOJE_EPOCA = [^\n]*/), grab(/const hojeIdx = [^\n]*/), grab(/const HOJE_TIPOS = \[[\s\S]*?\];/)].join('\n') +
    '\nreturn { mis:hojeMissoesDoDia, tipo:d => HOJE_TIPOS[((hojeIdx(d) % 5) + 5) % 5].id, faixa:Object.fromEntries(Object.entries(HOJE_MISSOES).map(([k, v]) => [k, v.n])), ouro:Object.fromEntries(Object.entries(HOJE_MISSOES).map(([k, v]) => [k, v.ouro])) };')();
  let iguais = 0, tiposIguais = 0; const DIAS = 400;
  for (let i = -200; i < DIAS - 200; i++){
    const d = diaBR(Date.now() + i * 86400000);
    if (JSON.stringify(jogo.mis(d)) === JSON.stringify(missoesDoDia(d))) iguais++;
    if (jogo.tipo(d) === tipoDoDia(d)) tiposIguais++;
  }
  ok(iguais === DIAS, `missões do dia iguais às do jogo em ${iguais}/${DIAS} dias`);
  ok(tiposIguais === DIAS, `tipo do desafio igual ao do jogo em ${tiposIguais}/${DIAS} dias`);
  ok(JSON.stringify(jogo.faixa) === JSON.stringify(FAIXA), 'faixas (e a ordem das chaves) iguais às do jogo');
  ok(Object.entries(jogo.ouro).every(([k, v]) => MISSOES[k] === v), 'Ouro de Runa por missão igual ao do jogo');
  // as regras, direto na função (também usada na fusão de contas)
  const janela = Array.from({ length:14 }, (_, i) => diaBR(Date.now() - i * 86400000));
  const comDesafio = Array.from({ length:60 }, (_, i) => diaBR(Date.now() - i * 86400000)).find(d => missoesDoDia(d).includes('desafio'));
  ok(filtraMissoes([{ day:comDesafio, id:'desafio' }], new Set(), new Set()).length === 0, "filtraMissoes: 'desafio' sem vitória gravada é recusado (" + comDesafio + ')');
  ok(filtraMissoes([{ day:comDesafio, id:'desafio' }], new Set(), new Set([comDesafio])).length === 1, "filtraMissoes: 'desafio' com a vitória gravada é aceito");
  const [a1, a2, a3] = missoesDoDia(hoje);
  ok(filtraMissoes([{ day:hoje, id:'todas' }], new Set([hoje + '|' + a1, hoje + '|' + a2]), new Set([hoje])).length === 0, 'filtraMissoes: baú sem as três é recusado');
  ok(filtraMissoes([{ day:hoje, id:'todas' }, { day:hoje, id:a3 }], new Set([hoje + '|' + a1, hoje + '|' + a2]), new Set([hoje])).map(x => x.id).join() === a3 + ',todas', 'filtraMissoes: baú vale com a terceira no mesmo envio');
  ok(filtraMissoes([{ day:hoje, id:a1 }], new Set(['x|1', hoje + '|a', hoje + '|b', hoje + '|c', hoje + '|d']), new Set()).length === 0, 'filtraMissoes: no máximo 4 por dia');
  // ataque: um convidado manda 56 missões inventadas (4 por dia em 14 dias, as que pagam mais) e depois todas as missões
  const G = await guest('Ouro ' + RUN);
  const claims56 = janela.flatMap(d => ['desafio', 'mate_rapido', 'mestre', 'arcano_vitoria'].map(id => ({ day:d, id })));
  let r = await api('/api/missoes', { token:G.token, body:{ claims:claims56 } });
  const esperado56 = janela.reduce((s, d) => s + (['mate_rapido', 'mestre', 'arcano_vitoria'].includes(missoesDoDia(d)[2]) ? 30 : 0), 0);
  ok(r.status === 200 && r.j.ouro === esperado56, `56 missões inventadas: ouro ${r.j && r.j.ouro} (esperado ${esperado56}, era 1680 antes do lote 11)`);
  for (const d of janela) await api('/api/missoes', { token:G.token, body:{ claims:[...Object.keys(MISSOES).map(id => ({ day:d, id }))] } });
  r = await api('/api/missoes', { token:G.token });
  let soDoDia = true, porDia = true, total = 0;
  for (const [d, ids] of Object.entries(r.j.dias)){
    const tres = missoesDoDia(d);
    if (!ids.every(id => tres.includes(id) || id === 'todas')) soDoDia = false;
    const ouro = ids.reduce((s, id) => s + MISSOES[id], 0); total += ouro;
    if (ouro > 85 || ids.includes('desafio')) porDia = false;
  }
  ok(soDoDia, 'só ficam gravadas as missões sorteadas do dia: ' + JSON.stringify(r.j.dias));
  ok(porDia && r.j.ouro === total && r.j.ouro <= 85 * 14, `no máximo 85 de ouro por dia e nenhum 'desafio' sem vitória: ouro ${r.j.ouro}`);
  // 'desafio' pela API: recusado sem vitória; se hoje ou ontem tiver a missão 'desafio', aceito depois da vitória gravada
  const dd = [hoje, ontem].find(d => missoesDoDia(d).includes('desafio'));
  if (dd){
    const D = await guest('Desafio ' + RUN);
    r = await api('/api/missoes', { token:D.token, body:{ claims:[{ day:dd, id:'desafio' }] } });
    ok(!(r.j.dias[dd] || []).includes('desafio'), "'desafio' sem vitória gravada é recusado");
    await api('/api/desafio', { token:D.token, body:{ day:dd, won:true, moves:Math.max(PISO[tipoDoDia(dd)], 10) } });
    r = await api('/api/missoes', { token:D.token, body:{ claims:[{ day:dd, id:'desafio' }] } });
    ok((r.j.dias[dd] || []).includes('desafio') && r.j.ouro === 30, "'desafio' reenviado depois da vitória entra: " + JSON.stringify(r.j));
  } else {
    r = await api('/api/missoes', { token:G.token, body:{ claims:[{ day:comDesafio, id:'desafio' }] } });
    ok(!(r.j.dias[comDesafio] || []).includes('desafio'), "'desafio' sem vitória gravada é recusado (" + comDesafio + ')');
    skips.push("'desafio' aceito pela API depois da vitória: nem hoje nem ontem têm a missão 'desafio' (coberto por filtraMissoes)");
  }

  // ---------------------------------------------------------------- seg-02 e jogo-08: desafio do dia
  STEP = 'seg-02';
  for (const d of [hoje, ontem]){
    const tp = tipoDoDia(d), P = await guest('Piso ' + RUN);
    r = await api('/api/desafio', { token:P.token, body:{ day:d, won:true, moves:PISO[tp] - 1 } });
    ok(r.status === 400, `${d} (${tp}): vitória com ${PISO[tp] - 1} lances recusada: ${r.status}`);
    r = await api('/api/desafio', { token:P.token, body:{ day:d, won:true } });
    ok(r.status === 400, `${d} (${tp}): vitória sem lances recusada`);
    r = await api('/api/desafio?day=' + d, { token:P.token });
    ok(r.j.mine === null && r.j.tipo === tp, `${d}: nada gravado e o tipo vem na resposta: ` + JSON.stringify(r.j));
    r = await api('/api/desafio', { token:P.token, body:{ day:d, won:true, moves:PISO[tp] } });
    ok(r.status === 200 && r.j.mine.won && r.j.mine.moves === PISO[tp], `${d} (${tp}): vitória com ${PISO[tp]} lances aceita`);
  }
  const dp = [hoje, ontem].find(d => tipoDoDia(d) === 'problema');
  if (dp){
    const P1 = await guest('Prob A ' + RUN), P2 = await guest('Prob B ' + RUN), P3 = await guest('Prob C ' + RUN);
    r = await api('/api/desafio', { token:P1.token, body:{ day:dp, won:true, moves:1 } });
    ok(r.status === 400, 'Problema: vitória em 1 lance recusada');
    await api('/api/desafio', { token:P1.token, body:{ day:dp, won:true, moves:9 } });
    await api('/api/desafio', { token:P2.token, body:{ day:dp, won:false } });
    await api('/api/desafio', { token:P2.token, body:{ day:dp, won:true, moves:2 } });
    for (let i = 0; i < 2; i++) await api('/api/desafio', { token:P3.token, body:{ day:dp, won:false } });
    await api('/api/desafio', { token:P3.token, body:{ day:dp, won:true, moves:2 } });
    // depois de acertar, jogar de novo não piora a posição (as tentativas param de contar)
    await api('/api/desafio', { token:P1.token, body:{ day:dp, won:false } });
    const g1 = (await api('/api/desafio?day=' + dp, { token:P1.token })).j, g2 = (await api('/api/desafio?day=' + dp, { token:P2.token })).j, g3 = (await api('/api/desafio?day=' + dp, { token:P3.token })).j;
    ok(g1.mine.tries === 1 && g2.mine.tries === 2 && g3.mine.tries === 3, 'tentativas até acertar: ' + [g1.mine.tries, g2.mine.tries, g3.mine.tries]);
    ok(g1.rank === 1 && g2.rank > g1.rank && g3.rank > g2.rank, `Problema classificado por tentativas (não por lances): ${g1.rank}, ${g2.rank}, ${g3.rank}`);
    ok(g1.best === 1 && g1.tipo === 'problema', 'melhor do dia = 1 tentativa: ' + JSON.stringify(g1));
  } else skips.push('Problema por tentativas: nem hoje nem ontem são dia de Problema');

  // ---------------------------------------------------------------- seg-05: cartas da campanha
  STEP = 'seg-05';
  const C = await guest('Cartas ' + RUN);
  r = await api('/api/campanha', { token:C.token, body:{ cartas:Array.from({ length:60 }, (_, i) => 'Carta Falsa ' + i), selos:[0, 9, 1.5, '2'] } });
  ok(r.status === 200 && r.j.cartas.length === 0 && r.j.selos.length === 0, '60 nomes falsos e Selos inválidos não gravam nada: ' + JSON.stringify(r.j));
  r = await api('/api/campanha', { token:C.token, body:{ cartas:['Olho do Bispo', 'pegaso', 'olho-bispo'], selos:[3] } });
  ok(JSON.stringify(r.j.cartas.slice().sort()) === JSON.stringify(['Ascensão do Pegaso', 'Olho do Bispo']) && JSON.stringify(r.j.selos) === '[3]', 'nome e id reais aceitos (o id vira o nome): ' + JSON.stringify(r.j));
  // todos os nomes do catálogo do jogo (o que o jogo manda) existem no catálogo do servidor
  const jogoCat = JSON.parse(grab(/const ARC_CATALOG = (\[[^\n]*\]);/).replace(/^const ARC_CATALOG = /, '').replace(/;$/, ''));
  const C2 = await guest('Cartas B ' + RUN);
  r = await api('/api/campanha', { token:C2.token, body:{ cartas:jogoCat.map(c => c.nome) } });
  ok(r.j.cartas.length === jogoCat.length && jogoCat.length === catalog.cartas.length, `todas as ${jogoCat.length} cartas do jogo são aceitas: ${r.j.cartas.length}`);

  // ---------------------------------------------------------------- seg-11: assento do criador
  STEP = 'seg-11';
  const K = await guest('Criador ' + RUN), E1 = await guest('Estranho A ' + RUN), E2 = await guest('Estranho B ' + RUN);
  const rk = (await api('/api/rooms', { token:K.token, body:{ mode:'xadrez', tc:'10+0', color:'w' } })).j;
  const e1 = sock(`/api/rooms/${rk.id}/ws`, E1.token); await e1.wait(m => m.t === 'welcome');
  const e2 = sock(`/api/rooms/${rk.id}/ws`, E2.token); await e2.wait(m => m.t === 'welcome');
  ok(e1.seat === 'b' && e2.seat === null, `estranhos: o 1º fica com o lugar do rival, o 2º assiste (${e1.seat}, ${e2.seat})`);
  const kc = sock(`/api/rooms/${rk.id}/ws`, K.token); await kc.wait(m => m.t === 'welcome');
  ok(kc.seat === 'w', 'o criador ainda tem o lugar dele: ' + kc.seat);
  ok(!!(await kc.wait(st(m => m.status === 'playing'))), 'a partida começa com o criador e o 1º estranho');
  e1.close(); e2.close(); kc.close();

  // ---------------------------------------------------------------- seg-07: sala por link que expira
  STEP = 'seg-07';
  const X = await guest('Sala ' + RUN);
  const r1 = (await api('/api/rooms', { token:X.token, body:{ mode:'xadrez', tc:'10+0', color:'w' } })).j;
  const r2 = (await api('/api/rooms', { token:X.token, body:{ mode:'xadrez', tc:'10+0', color:'w' } })).j;
  ok((await api('/api/rooms/' + r1.id)).j.status === 'waiting', 'sala nova esperando');
  const x2 = sock(`/api/rooms/${r2.id}/ws`, X.token); await x2.wait(m => m.t === 'welcome');   // o criador espera o amigo, que não vem
  let gone = false; const t0 = Date.now();
  while (Date.now() - t0 < ROOM_WAIT + 15000){ await sleep(1000); if ((await api('/api/rooms/' + r1.id)).status === 404){ gone = true; break; } }
  ok(gone, `sala não ocupada some depois de ROOM_WAIT_MS (${ROOM_WAIT} ms): ${gone ? Date.now() - t0 + ' ms' : 'não sumiu'}`);
  await Promise.race([x2.closedP, sleep(8000)]);
  ok(x2.closed === 4004 && (await api('/api/rooms/' + r2.id)).status === 404, 'o criador que esperava recebe 4004 (sala expirada) e a sala some: ' + x2.closed);
  const pfx = (await api('/api/profile/' + X.user.id)).j;
  ok(pfx.recent.length === 0, 'sala expirada não grava partida cancelada no perfil: ' + JSON.stringify(pfx.recent.map(g => g.outcome)));

  // ---------------------------------------------------------------- seg-08: nomes
  STEP = 'seg-08';
  for (const n of ['Puta Merda', 'Admin', 'A d m 1 n', 'ADM1N', 'Arcane Chess', 'Suporte Oficial', 'P.u.t.a', 'caralh0']){
    const g = await guest(n);
    ok(/^Convidado \d{4}$/.test(g.user.name), `guest '${n}' vira ${g.user.name}`);
    r = await api('/api/name', { token:g.token, body:{ name:n } });
    ok(r.status === 400 && r.j.err === 'Escolha outro nome.', `/api/name '${n}': ${r.status} ${JSON.stringify(r.j)}`);
  }
  const limpos = ['Computador', 'Deputado', 'Enviado', 'Testemunha', 'Ana Arcana', 'Pica-Pau', 'Convidado 1234', 'Guardiao A x9', 'Jogador Teste', 'Cuca', 'Bruno', 'Maria Clara'];
  const falso = limpos.filter(n => nomeBloqueado(cleanName(n)));
  ok(!falso.length, 'nomes comuns passam: ' + (falso.join(', ') || 'todos'));
  r = await api('/api/name', { token:N0.token, body:{ name:'Nome Novo ' + RUN } });
  ok(r.status === 200 && r.j.user.name === 'Nome Novo ' + RUN, 'troca de nome normal continua valendo');
  // filtro das contas de teste: 'Testemunha' conta; 'Smoke …' não
  const s0 = (await api('/api/stats')).j, d0 = (await api('/api/desafio?day=' + hoje)).j;
  const T = await guest('Testemunha ' + RUN);
  ok(T.user.name === 'Testemunha ' + RUN, 'nome Testemunha aceito');
  const s1 = (await api('/api/stats')).j;
  ok(s1.players === s0.players + 1, `'Testemunha' aparece nos totais (${s0.players} -> ${s1.players})`);
  await api('/api/desafio', { token:T.token, body:{ day:hoje, won:false } });
  ok((await api('/api/desafio?day=' + hoje)).j.players === d0.players + 1, "'Testemunha' conta nos totais do desafio");
  await guest('Smoke Z ' + RUN);
  ok((await api('/api/stats')).j.players === s1.players, "'Smoke …' continua fora dos totais");

  // ---------------------------------------------------------------- seg-06 (D5): travas da ranqueada
  STEP = 'seg-06';
  // (1) a 3ª ranqueada do mesmo par em 24 h não muda a nota
  const PA = await guest('Par A ' + RUN), PB = await guest('Par B ' + RUN);
  let g = await ranqueada(PA, PB, 'mate');
  ok(g.over.result.rating && !g.over.result.unrated, '1ª ranqueada do par com nota');
  g = await ranqueada(PA, PB, 'empate');
  ok(g.over.result.rating && g.over.result.score === '1/2-1/2', '2ª ranqueada do par (empate por acordo) com nota');
  const antesA = await meRating(PA.token), antesB = await meRating(PB.token);
  g = await ranqueada(PA, PB, 'mate');
  ok(!g.over.result.rating && g.over.result.unrated === 'repetida', '3ª ranqueada do par em 24 h sem nota: ' + JSON.stringify(g.over.result));
  const depoisA = await meRating(PA.token), depoisB = await meRating(PB.token);
  ok(depoisA.r === antesA.r && depoisA.games === 2 && depoisB.r === antesB.r && depoisB.games === 2, `notas intactas: ${JSON.stringify([antesA.r, depoisA.r, depoisA.games, antesB.r, depoisB.r, depoisB.games])}`);
  const pa = (await api('/api/profile/' + PA.user.id)).j.recent.find(x => x.id === g.room);
  ok(pa && !pa.ranked && pa.delta == null && (pa.outcome === 'vitoria' || pa.outcome === 'derrota'), 'a 3ª fica no histórico como não ranqueada: ' + JSON.stringify(pa));
  // (2) desistência com menos de 20 meios-lances não muda a nota; com 20, muda
  const RA = await guest('Curta A ' + RUN), RB = await guest('Curta B ' + RUN);
  g = await ranqueada(RA, RB, 'curta');
  ok(!g.over.result.rating && g.over.result.unrated === 'curta' && g.over.result.reason === 'desistencia', 'desistência no 2º meio-lance sem nota: ' + JSON.stringify(g.over.result));
  ok((await meRating(RA.token)).games === 0 && (await meRating(RB.token)).games === 0, 'ninguém ganhou partida ranqueada');
  g = await ranqueada(RA, RB, 'longa');
  ok(g.over.result.rating && g.over.result.reason === 'desistencia' && g.over.state.hist.length === 20, 'desistência depois de 20 meios-lances muda a nota: ' + JSON.stringify(g.over.result.rating));
  // (3) convidado fundido numa conta que já tem ranqueadas: fica a nota da conta, as partidas somam
  const sub = 'sub-f2d-' + RUN;
  const M1 = await guest('Fusao A ' + RUN), M2 = await guest('Fusao B ' + RUN);
  g = await ranqueada(M1, M2, 'mate');
  const acc = await login(g.B.token, sub, 'Conta ' + RUN);   // o vencedor (Pretas) vira conta, com 1 partida
  const contaAntes = await meRating(acc.token);
  ok(acc.user.id === g.B.user.id && contaAntes.games === 1 && contaAntes.r > 1600, 'conta com 1 ranqueada: ' + JSON.stringify(contaAntes));
  const M3 = await guest('Fusao C ' + RUN), M4 = await guest('Fusao D ' + RUN);
  await ranqueada(M3, M4, 'mate'); await ranqueada(M3, M4, 'empate');
  const convidado = await meRating(M3.token);
  ok(convidado.games === 2 && convidado.r !== contaAntes.r, 'convidado com 2 ranqueadas e outra nota: ' + JSON.stringify(convidado));
  const fund = await login(M3.token, sub, 'Conta ' + RUN);
  ok(fund && fund.user.id === acc.user.id, 'convidado fundido na conta');
  const contaDepois = await meRating(fund.token);
  ok(contaDepois.r === contaAntes.r && contaDepois.games === 3, `fica a nota da conta (${contaAntes.r}) e as partidas somam: ${JSON.stringify(contaDepois)}`);
  const hist = (await api('/api/profile/' + acc.user.id)).j.recent;
  ok(hist.length >= 3, 'as partidas do convidado entram no histórico da conta: ' + hist.length);

  // ---------------------------------------------------------------- seg-03: limite de uso (por último: gasta a cota do IP)
  STEP = 'seg-03';
  for (const [nome, base] of [['principal', BASE], ...(RL_BASE ? [['com limite', RL_BASE]] : [])]){
    const sts = [];
    for (let i = 0; i < 40; i++) sts.push((await api('/api/guest', { body:{ name:'Limite ' + i } }, base)).status);
    const first = sts.indexOf(429);
    if (first < 0){
      if (base === RL_BASE) ok(false, 'servidor com limite: 40 convidados seguidos sem nenhum 429: ' + sts.join(','));
      else skips.push(`limite de uso (${nome}): nenhum 429 em 40 POST /api/guest (binding RL_CRIA ausente)`);
      continue;
    }
    ok(first >= 10 && sts.slice(0, first).every(s => s === 200) && sts.slice(first).every(s => s === 429), `${nome}: 429 depois do limite (o 1º no pedido ${first + 1}): ${sts.join(',')}`);
    const h = await api('/api/hit', { body:{ k:'visit' } }, base);
    ok(h.status === 200, `${nome}: outra rota tem a própria cota (/api/hit ${h.status})`);
  }

  console.log(JSON.stringify({ passes, fails, skips }));
  process.exit(fails ? 1 : 0);
}
main().catch(e => { console.log('ERRO [' + STEP + ']', e.stack || e.message); process.exit(1); });

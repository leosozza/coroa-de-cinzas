// Falha (código 1) se a IA do Arcano (níveis 2 e 3) entregar o mate em 1 de corredor.
// node tools/ia-arcano-check.mjs
// Posição: as Negras jogam; ...Txa2 ganha um Peão, mas deixa Te1-e8#. A IA tem de ver a resposta e não jogar a8a2,
// no xadrez puro e no Arcano com cartas na mão (se ela jogar carta antes, a carta é aplicada e o lance é conferido depois).
import { readFileSync } from 'fs';
import arcanoRules from '../engine/arcano-rules.js';

const cat = JSON.parse(readFileSync(new URL('../data/cartas.json', import.meta.url), 'utf8')).cartas;
const ARC = arcanoRules(cat);
const FEN = 'r5k1/5ppp/8/1N6/8/7B/P4PPP/4R1K1 b - - 0 1', RUIM = 'a8a2', TENTATIVAS = 4;
let falhas = 0;
for (const pure of [true, false]){
  for (const nivel of [2, 3]){
    const vistos = {};
    for (let t = 0; t < TENTATIVAS; t++){
      let s = ARC.create({ seed:7 + t, fen:FEN, pure, decks:{ w:'tempestade', b:'cinzas' } });
      let lance = null;
      for (let passo = 0; passo < 8 && !lance; passo++){
        const r = ARC.choose(s, 'b', nivel);
        if (!r.action) break;
        if (r.action.type === 'move'){ lance = r.action.from + r.action.to; break; }
        const x = ARC.apply(s, r.action);
        if (!x.ok) break;
        s = x.state;
      }
      const k = lance || 'nenhum';
      vistos[k] = (vistos[k] || 0) + 1;
      if (k === RUIM || k === 'nenhum') falhas++;
    }
    console.log(`${pure ? 'puro  ' : 'arcano'} nível ${nivel}: ${JSON.stringify(vistos)}`);
  }
}
if (falhas){ console.error(`IA DO ARCANO ENTREGOU O MATE EM 1 (${RUIM}) ou não achou lance em ${falhas} tentativa(s)`); process.exit(1); }
console.log('IA do Arcano vê o mate em 1 de corredor');

// Nomes públicos (convidado, troca de nome e login): a limpeza dos caracteres e o filtro de nomes reservados e palavrões.
// O nome aparece para o rival online, no perfil, no ranking e no pódio da temporada (que o site mostra para todos).

// nome público: letras, números, espaço, ponto, hífen e sublinhado; 3 a 20 caracteres
export function cleanName(n){
  const s = String(n || '').normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return s.length >= 3 ? s : null;
}

// ---- listas para o dono revisar (curtas e conservadoras; escritas já normalizadas: minúsculas, sem acento, sem espaço) ----
// Nomes reservados: bloqueiam em qualquer parte do nome ("contém"). Atenção: 'admin' também pega "Badminton" e
// 'sistema' pega "Sistemático"; tire ou troque o que incomodar.
const RESERVADOS = ['admin', 'administrador', 'moderador', 'suporte', 'oficial', 'arcane', 'arcanechess', 'sistema'];
// Palavrões longos, sem sentido inocente: bloqueiam em qualquer parte do nome ("contém").
const PALAVROES_CONTEM = ['caralho', 'buceta', 'arrombad', 'filhodaputa', 'filhadaputa', 'merda', 'fodase', 'punheta', 'piroca', 'xoxota', 'boquete', 'paunocu', 'hitler'];
// Palavrões curtos que aparecem dentro de palavras comuns (computador, deputado, enviado): só bloqueiam como palavra
// inteira ou como o nome todo ('P u t a' vira 'puta'). Ficaram de fora, de propósito: 'pica' (Pica-Pau), 'puto' (criança
// em Portugal) e 'rola'.
const PALAVROES_PALAVRA = ['puta', 'porra', 'foda', 'foder', 'cu', 'cuzao', 'viado', 'bosta', 'fdp', 'vtnc', 'nazi', 'nazista'];

// leetspeak comum: 0→o 1→i 3→e 4→a 5→s 7→t @→a
const LEET = { 0:'o', 1:'i', 3:'e', 4:'a', 5:'s', 7:'t', '@':'a' };
const normaliza = n => String(n || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[013457@]/g, c => LEET[c]);
// true quando o nome (limpo ou não) é reservado ou ofensivo
export function nomeBloqueado(n){
  const base = normaliza(n), palavras = base.split(/[^a-z0-9]+/).filter(Boolean), junto = palavras.join('');
  if (!junto) return false;
  if (RESERVADOS.some(r => junto.includes(r)) || PALAVROES_CONTEM.some(p => junto.includes(p))) return true;
  return PALAVROES_PALAVRA.some(p => junto === p || palavras.includes(p));
}
// nome limpo e permitido, ou null (quem chama decide: nome padrão ou erro)
export const nomePublico = n => { const s = cleanName(n); return s && !nomeBloqueado(s) ? s : null; };

# Arcane Chess — plano do modo online e comercial (aprovado em 05/11/2026)

Doc original: https://claude.ai/artifact/3paPjdZHueCGXtBjXxABHL. O usuário aprovou tudo ("segue a sugestão"). Este arquivo é a cópia para quem não lê o doc.

## Decisões aprovadas

| # | Tema | Decisão |
|---|---|---|
| 1 | Servidor | Cloudflare: Pages (cliente, já em arcanechess.pages.dev), Worker (API), Durable Objects (uma sala por partida, uma fila por modo), D1 (dados), R2 (replays) |
| 2 | Login | Google e Discord no beta, mais o modo convidado, que vira conta sem perder o progresso. Apple só com app iOS |
| 3 | Beta | Partida por link + fila ranqueada de Xadrez Puro. O Arcano ranqueado só depois de balancear as cartas |
| 4 | Cartas | Cartas que mexem no jogo só se ganham jogando ou fabricando (Pó Arcano). O dinheiro compra só cosméticos e o Passe |
| 5 | Gacha | Nada aleatório por dinheiro. Pacotes e baús só com moeda grátis, com as chances à mostra |
| 6 | Pagamentos | Stripe (cartão e Pix) no site; Mercado Pago como alternativa |
| 7 | Oráculo contra humanos | Mostra o melhor lance que o motor prevê para o rival (contra a IA continua garantido) |
| 8 | Ligas | Aprendiz (<1200), Alquimista (1200–1499), Mestre Arcano (1500–1799), Inquisidor da Aurora (1800+), Grão-Mestre Arcano (top 500) |
| 9 | Celular | Site instalável (PWA) primeiro; lojas depois |

## Regras que afetam o código desde já

- O servidor é a autoridade: valida lances e cartas, guarda mãos e grimórios escondidos e sorteia. Por isso o motor de regras (xadrez + Arcano) deve ser um módulo JS puro, sem DOM nem THREE, com estado serializável em JSON e RNG com semente injetável.
- Duas notas Glicko-2 por jogador (Xadrez Puro e Arcano), começando em 1500. Temporadas de 8–10 semanas com redução parcial no fim.
- Filas: amistosa por link, casual, ranqueada Xadrez Puro (10 min ou 3+2), ranqueada Arcano (12 min + 5 s), Aprendiz/treino contra IA. Sem rival em ~30 s, a fila oferece a IA no nível da nota.
- Queda de conexão: 60 s para voltar, depois derrota.
- Moedas: Ouro de Runa (grátis; o nome evita confundir com a Essência das partidas do Arcano), Pó Arcano (crafting), Gemas de Mana (paga, só cosméticos e Passe).
- Maestria das peças destrava só visuais e sons, nunca poder.
- Cadastro pede data de nascimento; compras de menores precisam de consentimento; botão para apagar conta e dados (LGPD).

## Roteiro

0. Arcano offline (em andamento): motor, 42 cartas, IA com cartas, balanceamento IA x IA. Passa quando nenhuma carta ou deck vencer mais de 55% e o motor rodar sem gráficos.
1. Beta online: convidado + Google/Discord, partida por link, filas casual e ranqueada de Xadrez Puro, Glicko-2, ligas, reconexão, IA de reserva. Passa com 50–100 testadores por uma semana sem erros de servidor e com menos de 2% de quedas.
2. Engajamento: Grimório e decks, ranqueada Arcano, perfil com estatísticas, histórico e replays, temporadas, missões diárias, desafio do dia.
3. Monetização: Gemas, loja de cosméticos, Passe Arcano, maestria, pacotes por Ouro, Stripe com Pix, termos e privacidade. Passa só com parecer jurídico sobre compras e menores (Lei 15.211/2025, ECA Digital) e pagamento testado no modo de teste do Stripe.
4. Depois: apps nas lojas, torneios, clãs, espectador online.

## Fase 1 — decisões de implementação (06/11/2026, aprovadas de antemão pelo usuário)

Ordem de entrega: (a) convidado + partida por link + relógio + reconexão; (b) Glicko-2, ligas, filas casual e ranqueada de Xadrez Puro, IA de reserva; (c) Google e Discord com o convidado virando conta; (d) cliente online no jogo.

| # | Tema | Decisão |
|---|---|---|
| F1 | Motor no servidor | O servidor usa `engine/arcano-rules.js` sem cópia. O Xadrez Puro é o mesmo motor com `create({ pure:true })`: sem cartas, essência, espólio nem runas, e o turno fecha sozinho depois do lance. Conferido contra o chess.js (200 partidas, 60.900 lances, 0 divergências) |
| F2 | Sessão | Ficha assinada com HMAC-SHA256 (`SESSION_SECRET` só como segredo do Worker), válida por 90 dias. O convidado ganha um id `g_…` e um nome (3 a 20 caracteres, só letras, números, espaço, ponto, hífen e sublinhado; sem nome vira "Convidado 1234") |
| F3 | WebSocket | A ficha vai na 1ª mensagem (`hello`), nunca na URL |
| F4 | Sala por link | Id de 8 caracteres sem letras ambíguas. O criador escolhe a cor (ou sorteio) e, no Arcano, o grimório; o rival recebe outro grimório. Quem chega depois dos dois lugares assiste. Link: `arcanechess.pages.dev/#sala=<id>` |
| F5 | Ritmos | Xadrez Puro 10+0 (padrão), 3+2 e 5+3; Arcano 12+5 (padrão); amistosa também "livre" (sem relógio). O relógio do Arcano corre na fase de lance e na de cartas de quem age; o incremento entra quando a vez passa |
| F6 | Primeiro lance | O relógio só começa no 1º lance. Se as Brancas não lançarem em 60 s, a partida é cancelada sem resultado. Desistir antes do 1º lance também só cancela |
| F7 | Tempo esgotado | Perde quem zerou. No Xadrez Puro vira empate se o vencedor não tiver material para dar mate (só Rei ou uma peça menor), como no xadrez |
| F8 | Reconexão | Ao cair, o jogador tem 60 s para voltar ao mesmo lugar (outra aba conta). Se os dois caírem, perde quem caiu primeiro; se os prazos vencerem juntos, empate |
| F9 | Informação escondida | Cada jogador recebe `viewFor` do motor. Os eventos também são filtrados: compras e queimas do rival, qual armadilha foi armada e onde, e a previsão do Oráculo chegam mascaradas. O espectador não vê mão nem armadilha de ninguém |
| F10 | Registro | Toda partida terminada (ou cancelada) vai para a tabela `games` do D1 com resultado, motivo, número de lances e o SAN (replay básico) |
| F11 | IA de reserva | Roda no aparelho do jogador (o mesmo motor e a mesma IA do jogo offline) e não vale nota. Assim não gasta CPU do Worker, que tem limite curto por requisição |
| F12 | Origem | O Worker só aceita chamadas de `arcanechess.pages.dev` e do servidor local de teste (CORS) |
| F13 | Glicko-2 | Cada partida ranqueada é um período. Antes dela o desvio cresce com os dias parados (σ por dia), entre 45 e 350; τ = 0,5. Nota provisória (mostrada com "?") enquanto o desvio passar de 110. Conferido contra o exemplo do artigo de Glickman (1464,05 / 151,52 / 0,06) |
| F14 | Ligas | Pela nota: Aprendiz < 1200, Alquimista 1200–1499, Mestre Arcano 1500–1799, Inquisidor da Aurora 1800+. Grão-Mestre Arcano: os 500 primeiros entre contas com nota firme. O convidado joga a ranqueada e leva a nota quando virar conta, mas não entra no ranking nem no topo |
| F15 | Filas | Ranqueada de Xadrez Puro 10+0 e 3+2; casual 10+0, 3+2 e 5+3 (a casual também pareia pela nota, mas não mexe nela). Janela de nota: 150 pontos, +25 por segundo de espera; na ranqueada até 500, na casual sem limite depois de 20 s. Cores sorteadas. A mesma pessoa em duas abas: fica a mais nova |
| F16 | IA de reserva | Aos 30 s sem rival a fila oferece a IA pelo nível da nota (Recruta < 1300, Veterano < 1700, Mestre acima) e continua procurando; aceitar sai da fila e joga no aparelho, sem nota |
| F17 | Sala da fila | Os dois têm 30 s para entrar; se um não aparece, a sala é cancelada sem nota. Na ranqueada contam mate, tempo, abandono, desistência e empates; partida cancelada não conta |
| F18 | Arcano ranqueado | Ativo desde a Fase 2 (a), depois do balanceamento da Fase E: filas `arcano-ranked` e `arcano-casual`, 12+5, com a nota do Arcano separada (Glicko-2, começa em 1500) |
| F19 | Endereço do servidor | Uma constante no jogo: `ONLINE_API` (hoje `https://arcane-chess-api.leonardo-zogbi.workers.dev`). Para teste local vale `?api=http://127.0.0.1:8787`, aceito só para localhost/127.0.0.1 |
| F20 | Sem servidor | O menu "Jogar online" mostra "Servidor indisponível" com "Tentar de novo"; nada mais muda. No Artifact a CSP bloqueia a conexão e cai no mesmo aviso. Os outros modos não tocam na rede |
| F21 | Autoridade no cliente | O lance (e a carta, e o fim do turno) só anda na tela quando o servidor confirma; a vez do rival entra pelo mesmo caminho da IA, com as mesmas animações. Qualquer diferença (reconexão, mensagem perdida) reconstrói a cena a partir do estado do servidor |
| F22 | Link e reconexão | Link `<página>#sala=<código>`; o código também pode ser colado (maiúsculas ou minúsculas). Ao cair, o jogo reconecta sozinho (1, 2, 4… até 15 s) e a barra mostra "Reconectando"; recarregar a página com o link volta à partida |
| F23 | Durante a partida | Barra online com os dois jogadores, presença (caiu, volta em 0:45), prazo do 1º lance, oferecer/aceitar empate e desistir com confirmação. "Nova partida" abre o menu online sem sair (Voltar à partida retoma); começar outro modo encerra a conexão (e o servidor conta abandono depois de 60 s). Sem desfazer e sem salvar a partida online no aparelho |
| F24 | Fila e IA | A fila mostra espera, tamanho e janela; aos 30 s aparece "Jogar contra a IA (nível), sem nota", que abre o Modo Padrão no aparelho. O nome pode ser trocado no menu sem perder a nota (`POST /api/name`) |
| F25 | Login | Google (escopos `openid profile`) e Discord (`identify`), código de autorização com `state` de uso único (10 min) e PKCE S256; a troca do código acontece no Worker com o segredo. Não pedimos e-mail: guardamos só o identificador do provedor (LGPD: o mínimo) |
| F26 | Volta ao jogo | O provedor volta ao Worker, que manda o navegador para a página do jogo com `#login=<código>` de uso único (2 min); o jogo troca esse código pela ficha em `POST /api/auth/exchange`. A ficha nunca passa por URL. A página de volta precisa estar numa origem de `ALLOWED_ORIGINS` (sem redirecionamento aberto) |
| F27 | Convidado vira conta | Primeiro login: o próprio convidado vira conta (mesmo id, mesma nota e histórico); o nome padrão "Convidado 1234" dá lugar ao nome do provedor, e um nome escolhido é mantido. Login de um convidado numa conta que já existe: ele é fundido nela — em cada modo fica a nota com mais partidas (empate: a de menor desvio), as partidas somam, o histórico passa para a conta e a ficha antiga deixa de valer |
| F28 | Data de nascimento | Pedida no menu depois do primeiro login (campo de data; não aparece para ninguém); aceita idades de 3 a 120 anos. Necessária para as regras de compra de menores da fase 3 |
| F29 | Sair | "Sair da conta" esquece a ficha neste aparelho e volta a convidado novo; a conta e a nota ficam no servidor |

## Fase 2 (a) — decisões de implementação (06/11/2026)

| # | Tema | Decisão |
|---|---|---|
| F30 | Filas do Arcano | `arcano-ranked` e `arcano-casual`, só 12+5. O grimório vai no `hello` da fila e é conferido contra os grimórios do motor (sem ele, ou inválido, a fila recusa). O espelho é permitido (os dois podem escolher o mesmo). A nota e a janela de pareamento usam a nota do Arcano; a IA de reserva joga o Arcano no aparelho com o grimório escolhido |
| F31 | Replay | Cada sala guarda a lista das ações aceitas (lance, carta, fim de turno). No fim, o D1 recebe semente, grimórios, ações, nomes da época e a variação de nota (migração 0003). O motor refaz a partida inteira a partir disso, com as mãos e as armadilhas; por isso o replay só existe para partidas terminadas e não para canceladas. Cabe no D1 (uma partida longa do Arcano dá poucos KB); R2 fica para depois |
| F32 | Regras do replay | Cada partida grava um carimbo das regras (versão do estado do motor + id, custo e tipo das cartas). Se o carimbo mudou desde a gravação, ou se alguma ação não vale mais no motor atual, o replay avisa e para no ponto em que diverge |
| F33 | Perfil | Público por id (`GET /api/profile/:uid`): nome, notas e ligas dos dois modos, vitórias/derrotas/empates por modo (casual e ranqueada contam; canceladas não), grimório mais usado no Arcano e as últimas 20 partidas com rival, motivo, variação de nota e replay. Nada de data de nascimento nem de provedor de login. Convidado fundido mostra o perfil da conta |
| F34 | Tela de replay | No menu online, aba Perfil: cada partida tem "Replay". A barra mostra os jogadores, o passo e o lance, e os botões Início, Voltar, Avançar, Fim, Reproduzir/Pausar e Sair. Avançar anima pelo mesmo caminho das partidas; Voltar, Início e Fim reconstroem a cena. No replay as cartas só se mostram (não dá para jogar nem encerrar o turno) |
| F35 | Histórico antigo | Partidas gravadas antes da migração 0003 aparecem no perfil, mas sem replay (não têm as ações) |

## Fase 2 (c) — decisões de implementação (15/12/2026, aprovadas de antemão pelo usuário)

Com isto a Fase 2 está completa: Grimório próprio, ranqueada Arcano, perfil, histórico e replays (2 a), progresso da campanha na conta (2 b), temporadas, missões diárias e desafio do dia (2 c).

| # | Tema | Decisão |
|---|---|---|
| F36 | Desafio do dia | Um por dia (vira à meia-noite de Brasília), o mesmo para todos: sai da data, sem servidor. O tipo gira em 5 (Relâmpago: mate em até 25 lances no Arcano; Caça ao Selo: capturar a peça maior que guarda o Selo e dar mate; Sobrevivência: sem a Dama, aguentar 20 lances; A regra do mundo: nível Mestre com a carta da regra; Problema: os mates prontos dos mundos 2 a 8). O rival é um mundo da Conquista dos Mundos (2 a 8), o jogador é a Aurora de Brancas com um grimório pronto sorteado pela data. Usa as regras de fase da campanha. Vale a melhor tentativa; a sequência conta dias seguidos com o desafio vencido |
| F37 | Desafio no servidor | `daily_challenge` guarda por conta e dia: venceu, menos lances, tentativas. Aceita só o dia de hoje e o de ontem. `GET /api/desafio` dá os totais do dia (quantos tentaram, venceram, o melhor e a posição); contas de teste ficam fora. Sem sessão, só os totais (o resultado cria a sessão de convidado) |
| F38 | Missões diárias | Três por dia (fácil, média, difícil), iguais para todos, sorteadas pela data entre 13. Valem Ouro de Runa (10, 20 ou 30) e as três juntas abrem o baú do dia (+25). Contam nas partidas contra a IA (Padrão, Arcano, campanha e desafio) e online; não contam no Modo Espectador, a dois, no Aprendiz nem no replay. Problema de mate não conta como vitória |
| F39 | Ouro de Runa | Fica no navegador e, com sessão, na conta: `daily_claims` só soma (no máximo 4 por dia, ids conhecidos, 14 dias para trás). Ainda não se gasta: a loja de visuais é da Fase 3 |
| F40 | Temporadas | 8 semanas, a primeira de 16/12/2026 a 09/02/2027. O ranking mostra quem jogou ranqueada na temporada (a 1ª inclui as ranqueadas de antes dela, para não começar vazia). No fim, o servidor guarda o ranking final (`season_results`, consultável por `?season=n`) e cada nota anda metade do caminho de volta a 1500, com desvio de pelo menos 150 (a nota fica provisória por algumas partidas). O fechamento roda no gatilho diário (cron 03:05 UTC) e antes de cada ranqueada ou consulta, uma vez só |
| F41 | Grimório próprio | Até 3 grimórios de 20 cartas, no máximo 2 de cada, entre as 36 cartas jogáveis. Ficam no aparelho e valem no Modo Arcano a dois, contra a IA e no Espectador. A ranqueada e as filas online continuam com os três grimórios prontos, para o equilíbrio ser igual para todos (grimório próprio online fica para quando o servidor validar listas) |


## Melhorias da auditoria — decisões de implementação (16/12/2026, aprovadas de antemão pelo usuário)

Uma auditoria do jogo inteiro (6 áreas, cada achado conferido por um segundo agente) gerou 12 lotes de correções. As decisões de desenho que ela deixou em aberto foram tomadas pelo recomendado:

| # | Tema | Decisão |
|---|---|---|
| F42 | Sobrevivência | Empate (afogamento, repetição, material) durante a Sobrevivência conta como sobreviver: o objetivo é não perder |
| F43 | Pisos das missões | Lances mínimos para a partida valer missão: Relâmpago 3, Portador 2, Sobrevivência 5, Regra 3, Problema 2. Missões contra a IA continuam pagando Ouro de Runa, e convidados também ganham |
| F44 | Anti-farm da ranqueada | A 3ª ranqueada ou mais do mesmo par em 24 h não mexe na nota; desistência antes de 20 meios-lances também não; a fusão do convidado mantém a nota da conta |
| F45 | Nomes | Lista curta e conservadora de nomes bloqueados no servidor (ofensas e golpes óbvios); o resto passa |
| F46 | Limite de pedidos | O limitador de pedidos do Worker fica desligado até confirmar que é gratuito no plano atual; o código já trata o 429 |
| F47 | Dicas do Arcano | Só em texto (sem voz nova), três na primeira partida: essência, custo das cartas e runas do centro. A mão inicial não muda |
| F48 | Mão no desktop | A mão de cartas continua abaixo do tabuleiro, só mais compacta |
| F49 | Nomes visíveis | O modo sem cartas se chama Xadrez Puro em todo texto do jogo (as legendas de falas gravadas ficam como foram gravadas); os subtítulos em inglês da marca ficam; nota ainda provisória mostra "Provisória" no lugar da liga |
| F50 | Selo da campanha | Vencer o chefão (fase 6) conquista o Selo do mundo; capturar o Portador na fase 6 vale a estrela extra, como nas outras fases |
| F51 | Coleção | As cartas ganhas na campanha aparecem numa Coleção no mapa, só como vitrine: o Grimório próprio não exige tê-las |
| F52 | Regra do mundo | Continua sendo cartas no grimório do rival, com teto de cópias (Recruta 2, Armadilha 4, outras 4), sem efeito novo no motor. O Mundo 1 continua sem cartas |

Ficam para o dono: aplicativos OAuth do Google e do Discord (sem eles a produção não tem login e o ranking fica vazio), domínio próprio com WAF, banco de problemas de mate próprio (40 ou mais), conquistas e prêmio pela sequência, um nível abaixo do Recruta, e regravar a fala da lição 7 do Aprendiz que ainda diz "Easy".

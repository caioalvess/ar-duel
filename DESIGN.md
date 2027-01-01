# PXL DUEL: linguagem visual

Este arquivo é o contrato. Tela nova respeita o que está aqui, ou muda o que
está aqui, de propósito.

**A regra inteira:** a câmera é de quem está jogando, e ninguém mexe nela. O que
é do jogo (arma, monstro, portal, tiro, sangue) tem as próprias cores, vivas, com
uma linha escura em volta. O que se lê e se aperta é azul, papel e laranja, e
laranja é o que se aperta.

Duas versões deste arquivo foram reprovadas antes desta. A primeira usava o DOOM
como desculpa para tela escura. A segunda pintava a câmera e o jogo inteiro de
azul: o que ele tinha gostado era o estilo dos menus e dos painéis, não a sala
azul. DOOM é a identidade, não é a paleta.

## As cores da interface

Vivem em dois lugares e têm de dizer a mesma coisa: `client/src/ink.js` (`INK`) e
o `:root` de `client/styles.css`.

| nome | valor | para quê |
| --- | --- | --- |
| azul | `#2417c9` | painel, botão de apoio, medidor de vida e de munição |
| escuro | `#120a63` | texto sobre papel e sobre laranja, linha da mira |
| laranja | `#ff4a26` | o que se aperta, e a mira quando há alguém nela |
| papel | `#f4f2ff` | contorno, face dos botões claros, a mira |
| gasto | `#cfcbf5` | a parte vazia de um medidor |
| sangue | `#c8102e` | só a cortina de quando você cai, com `#8c0a2c` onde é grosso e `#e8415c` onde a luz pega |
| noite | `#1b1033` | o que sobra em volta da câmera, e a linha em volta da arte |

| par | contraste | precisa de |
| --- | --- | --- |
| escuro no laranja (botão) | 5,0 | 4,5 |
| papel no azul (painel) | 9,3 | 4,5 |
| papel no sangue | 5,3 | 4,5 |
| papel na linha escura (mira) | 15,2 | 3 |
| laranja no papel (nome do jogo e da arma, mira no alvo) | 3,03 | 3, é grande |
| azul no laranja (número do fim) | 3,07 | 3, é grande |

O laranja era `#ff4f2b` e dava 2,96 no papel. Se ele mudar de novo, conferir as
duas últimas linhas: uma sobe quando a outra desce, e a folga é essa.

## A câmera

Na partida ela é um `<video>` e mais nada. Não pode ter filtro, tinta, véu,
vinheta, luz de portal, clarão de tiro nem marca em cima de quem ela achou. O que
o jogo desenha fica na frente dela e tem borda.

Dá para conferir: `bancada-visual/_mira_camera.js` tira a mesma imagem com e sem
as camadas do jogo, e fora do que está desenhado os pontos têm de ser idênticos.

Quem diz que há alguém para acertar é a mira. Clara com linha escura quando não
há; laranja, mais fechada e com um ponto no meio quando há.

## A arte do jogo

É a do Freedoom, pixel por pixel, nas cores em que foi pintada. Foi pintada para
um corredor escuro, então cada figura é vestida ao carregar (`PRINT`, em
`client/src/ink.js`):

| | brilho | cor | linha em volta |
| --- | --- | --- | --- |
| monstro | 1,15 | 1,1 | noite |
| arma | 1,1 | 1,1 | noite |
| arma com o próprio tiro nela | 1,26 | 1,1 | noite |
| fogo | 1,15 | 1 | `#ffd38d` |
| plasma | 1,15 | 1 | `#c3e6ff` |
| sangue | 1,1 | 1,1 | nenhuma, seria mais linha que sangue |

A linha é o que faz um monstro marrom existir na frente de um sofá marrom. O que
queima leva linha clara. Sombra no chão é a única coisa meio transparente: no
piso de verdade, uma opaca vira um buraco.

O portal vai do creme na borda até o roxo escuro no meio, que é de onde sai o
próximo (`RAMP`, em `client/src/portal.js`). Existe em dois lugares, no chip
gráfico e no menu, e as duas receitas têm de mudar juntas.

## A sala dos menus

Antes de alguém apertar Jogar não existe câmera. O que está atrás dos menus é uma
foto de sala ao entardecer, reduzida a 26 cores e em pontos quadrados
(`client/src/room.js`), com a luz do portal quando há um. Ela nunca aparece numa
partida.

## As peças

Um canto só para tudo: dois degraus de quatro pixels (`--cut`). Sem desfoque, sem
transparência em painel, sem degradê que não seja pontilhado, e sem sombra que
não seja uma segunda folha de tinta.

| peça | classe | regra |
| --- | --- | --- |
| etiqueta | `.plate` | azul com letra papel. Informa, não se aperta |
| tecla | `.key` | papel com linha azul. Traz o próprio contorno, porque fica sobre parede clara |
| ação principal | `.go` | laranja. Uma por tela |
| ação de apoio | `.second`, `.small` | papel ou azul |
| folha | `.sheet` | papel com a segunda folha azul atrás |
| classificação | `.ranking` | a sua linha invertida |

Letra: Handjet. Peso 900 em número e em caixa alta, 500 a 700 em tudo que tem
minúscula, e nome em lista em 500. O zero vem de um segundo arquivo, porque o da
Handjet é cortado e parece um oito. Português com acento, sempre. Instrução em
caixa alta, nunca.

O botão principal conta o que está esperando, uma frase de cada vez: `Abrindo…`,
`Quase pronto…` e, se passar de três segundos, `Só na 1ª vez…`. Deitado cabem 16
letras nele, e nenhuma frase mexe no formulário em volta.

## O que aparece em cada modo

| | Invasão | Duelo |
| --- | --- | --- |
| antes | `Solo` ou `Cooperativo`. Solo entra, de pistola; cooperativo é a sala do duelo, sem escolher arma | sala com o código QR, quem está dentro, nome e arma |
| logo antes de começar | solo, nada; em dupla, `Fique à esquerda de Bia` e `Portal aqui`, e a contagem | sozinho, a arma na mão e `Esperando alguém`; depois quem é quem: `Aponte para Pai`, e a contagem |
| no alto, à esquerda | `Onda 3`, e embaixo o nome e a vida de quem está com você | os três primeiros, e você sempre |
| no alto, no meio | vida: o número e dez marcas | igual |
| na tecla de recarregar | tiros que restam | igual |
| embaixo, do outro lado | o soco, laranja com alguém ao alcance | igual |
| no centro | a mira, e mais nada; arma nova, o nome dela em cima por 2 s | igual, sem arma nova |
| quando cai | solo, fim: até que onda chegou; em dupla, uma placa: `Você volta se Bia limpar a onda` | o sangue desce com os segundos que faltam e quem derrubou; acabou, toca na tela e volta |
| fim | número da onda, e em dupla quantos cada um derrubou | sua posição e a lista de todos |

São de 2 a 8 pessoas no duelo. Toda tela dele é desenhada com oito nomes antes de
ser aprovada com dois.

**Solo ou Cooperativo** é a tela de início outra vez, com os mesmos dois alvos no mesmo
lugar: um soldado de costas para o portal, ou dois. Quem já sabe atirar no modo já sabe usar.

**Marcar o portal** é uma frase em cima, a mira no meio e um botão. O portal já aparece
onde a mira está, então o que se confirma é o que se vê. Deitado, o botão fica à direita,
onde os outros já ficam, para não cobrir a dica.

**Quem espera, espera brincando.** Enquanto não há para quem apontar, a arma está na
mão e tudo nela funciona, sem valer nada. O que falta é uma linha pequena ao lado da
seta de voltar (`Esperando alguém`, `Falta Bia entrar`, `Faltam 3 pessoas`), com três
pontos que andam, e `Começar já` embaixo dela quando já há dois. Chegou alguém, a arma
desce e o nome aparece no mesmo canto.

**Quem é quem** é a única tela com a câmera ligada e sem arma. Uma coisa de cada vez:
o nome em cima, o anel no meio e uma frase embaixo dele, que é só o que está
faltando (`Mire no corpo`, `Afaste até ver os pés`, `Segure aí`). O anel é o relógio e
enche de laranja. Quem já fez a sua parte vê uma folha embaixo, com quem falta e
nada sobre quem não falta: escrever `gravado` oito vezes não dizia nada, e a folha
não cabia deitado. A contagem é um número só, no lugar da mira. `Alguém de fora?` e
`Gravar de novo` são de apoio e ficam embaixo; na pausa, só o primeiro.

A cortina de sangue é o relógio: ela desce num passo constante, então o quanto
ainda dá para ver da sala é o quanto falta. O que desce é uma figura inteira, a
cachoeira de sangue do DOOM ainda escorrendo e o rosto caído do soldado, e na volta
tudo derrete junto. O rosto só aparece até onde o sangue já chegou.

Caído, o placar continua à vista e o que não responde some: arma, tecla de recarga
e mira. Quando dá para voltar, o número vira uma placa laranja com `Toque para
voltar`. Quem responde é a tela inteira; a placa é quem avisa. Laranja em cima de
sangue são dois vermelhos, por isso ela tem a segunda folha de tinta embaixo.

## Lugar das coisas

- **Em cima se lê, embaixo se aperta, no meio se joga.** Vida e tiros já ficaram em
  dois arcos em volta da mira, com a razão de que o olho já está ali. Quem você
  está mirando também: eram 180 px numa tela de 390, em cima do monstro.
- A cruz é o centro de tudo: 42% da altura deitado, o meio em pé. O cano da arma
  fica na linha dela.
- O centro só recebe o que impede de atirar, e só enquanto impede: na recarga a cruz
  vira um anel do mesmo tamanho dela, que fecha em 16 passos.
- Os tiros ficam na tecla que recarrega. A seta em volta do número é o pente: esvazia
  a cada tiro e dá a volta na recarga. Com um quarto do pente a tecla fica laranja,
  que é a cor do que se aperta.
- A mira da espingarda tem quatro marcas, como a outra: os colchetes são os braços
  dos lados e ficam onde cai metade do chumbo.
- **Nada fica em cima da arma.** Nem botão, nem aviso, em nenhuma tela. Em pé, o
  que há para dizer fica acima dela.
- **A tela de início muda com o celular.** Deitado, os dois modos ficam um de cada
  lado da arma. Em pé não há arma, nem mira, nem aviso de mirar: os modos ficam um
  embaixo do outro e cada um virado para um lado, figura de um lado e nome do
  outro. Placa e figura do mesmo modo se encostam; os dois modos, nunca. Lado a
  lado em 390 px sobravam 6 px entre eles.
- Em pé, tudo no início sai de uma medida só, `--art`, a largura da figura.
- **"Jogue em tela cheia" é pequeno de propósito:** não é um terceiro modo. Em pé fica
  embaixo dos dois, deitado embaixo do aviso de mirar, e some quando a tela já é
  inteira.
- O tutorial dele são três desenhos e uma frase em cada. Nos desenhos vale a regra
  do jogo: só é laranja o que a pessoa vai apertar. Atrás, o menu com um ponto sim
  e outro não apagado. Cabe inteiro, sem rolar, em 844×280.
- As oito armas cabem numa olhada, sem rolar: quatro colunas em pé, uma fila deitado.
  O ponto do desenho é o mesmo em todas, então a maior é maior mesmo, e em volta de
  cada uma sobra pelo menos a espessura da borda do botão.
- O tiro é a tela inteira. Sem giroscópio a tela é o que gira você, e aí existe
  um botão `Fogo`.
- Cada aviso tem um canto: placar à esquerda, quem caiu à direita, conexão
  abaixo do placar, dica no meio, embaixo da vida. Em pé só cabe uma pilha, e ela
  fica no alto. Dica tem uma linha só: até 38 letras.
- Tudo respeita `--left`, `--right`, `--top` e `--bottom`, que já trazem o recorte
  da câmera. Altura nunca é `100%`: vem de `view.js`.

Telas em que tem de caber: 844×326 (o iPhone deitado, no Safari), 844×280 (com
as barras abertas), 844×390 e 390×844 (pelo ícone da tela de início), 390×699,
667×270, 375×553 e 1180×820. A de início, a sala e a de voltar, em pé, também em
320×454 (iPhone pequeno com o zoom de tela ligado), 360×640, 430×739, 430×932 e
820×1106. Nome de jogador tem até 14 letras e cabe numa linha em todas.

## Movimento e luz

- Movimento em degraus, como sprite: `steps()`, nunca curva suave.
- Dano é uma moldura laranja que engrossa e escorre. Nunca a tela inteira
  piscando: a metralhadora leva a mais de três por segundo.
- O clarão clareia a arma em um degrau só, menos de 0,1 de luminância, e a sala
  em nada. Mesma razão.
- Monstro atingido não pisca. Quem diz que acertou é o sangue, o X na mira e a
  cara de dor.
- **Sangue cai e some.** Ele é da sala, não da tela: sai de onde o tiro pegou, cai
  até o chão e fica no lugar quando o celular vira. Nada dele fica parado no ar.
- **Escolher o modo é um tiro só, igual nos dois.** Mesma placa que salta, mesmo
  clarão, mesmo tempo (480 ms) e sempre o som da pistola, com qualquer arma guardada. O que for
  pesado (abrir a sala, ligar o leitor) espera a tela nova aparecer.
- A cachoeira da cortina anda um quadradinho a cada 70 ms. A do DOOM pula 32 de uma
  vez, quatro vezes por segundo: numa parede no fim do corredor é bonito, na tela
  inteira e em vermelho é um pisca-pisca.
- Bola de fogo que estoura em você ocupa no máximo um quinto da tela, porque elas
  vêm de duas e três em rajada. Já cobriu tudo, por meio segundo.
- **Arma nova se anuncia como na escolha**: o nome em laranja, grande, por dois segundos,
  acima da mira e nunca em cima dela. Ninguém toca em nada para receber.
- O soco entra pela direita com a tela vazia: a arma sai inteira antes, e só volta quando o
  braço já saiu. Quase todas são seguradas com as duas mãos, e um punho do lado de qualquer
  pedaço delas é uma terceira.
- Quem atira fica longe, e o que ele atira se vê vindo. Monstro grande em cima da
  mira é só o demônio, que veio morder.
- Nada é repintado para ficar igual. Peça nova que mora na tela da arma passa pelo
  `Sheet`; camada que esvazia some.
- **Escolher uma arma é dar um tiro com ela**, com o que sai do cano à vista. A
  explosão fica entre o cano e o que está em cima dele, atrás dos botões e nunca na
  frente.
- Clarão de arma que não para de atirar é apertado até caber embaixo da mira. O da
  BFG, que é um tiro a cada quatro segundos, queima inteiro.
- Com "reduzir movimento" ligado, a tela de início inteira fica parada (portal, monstros e soldados) e as
  animações da página somem.

## Acesso

- Foco visível em tudo que se aperta: a peça inverte para o escuro. Num canto
  recortado, um anel retangular em volta lê como erro.
- Botão só com figura tem `aria-label`; aviso que muda sozinho tem `role=status`.
- Alvo de toque de 44 px para cima.
- O menu deixa ampliar com os dedos. Só a partida trava o gesto.

## Armadilhas já pagas

- **Medidor perto da mira é medidor em cima do alvo.** Numa tela de computador os
  dois cabem. Num celular, não.
- **Botão claro em parede clara some.** Por isso `.key` tem linha própria.
- **Texto sobre a câmera nunca depende de sombra.** Ou está numa peça, ou tem
  contorno de papel desenhado.
- **Mira laranja o tempo todo não diz nada.** Funcionava com a sala azul. Numa
  sala de verdade ela só fica laranja quando há alguém.
- **Trocar de arma no meio do tiro** deixava metade de uma e metade da outra. A
  antiga fica na mão até a nova estar inteira.
- **Uma leitura ruim não é conexão lenta.** O aviso espera cinco segundos.
- **Som de arma tem canal próprio.** Levantar a arma na tela seguinte cortava o tiro
  que tinha aberto ela. Hoje quem levanta só cala o que fica em laço.
- **Papel com borda azul em cima da câmera não é `border`:** o recorte dos cantos come
  a borda e o canto fica sem linha. É uma peça azul com outra de papel dentro.
- **Acima do peso 700 o pingo do i encosta na haste.** Caio virava Calo, e em letra
  de 56 px na tela de quem ele derrubou.
- **O último quadro de uma morte tem que ter fim.** O da caveira voadora é um anel
  de sangue, e ficou seis segundos parado a um metro do chão.
- **O que está guardado num canvas some** quando o iPhone passa um tempo em outro
  app, sem erro nenhum. Quem guarda um desenho diz a `keep()`, em
  `client/src/ink.js`, como refazer.
- **"10 m" e "1,8 m" levam espaço que não quebra**, senão a unidade cai sozinha na
  linha de baixo.

# AR Duel

Laser tag pela câmera do celular. Duas ou mais pessoas no mesmo lugar físico,
andando com os próprios pés, apontando o celular uma para a outra e atirando.
Quem abre o link entra na mesma partida, sem sala, sem código, sem login, e
sem nada para imprimir, vestir ou configurar.

## Como jogar

```
npm install
npm run dev
```

O terminal mostra um QR code e um link HTTPS. Cada um abre no celular, aperta
entrar, aponta na pessoa e atira.

O link precisa ser HTTPS: navegador de celular não libera câmera nem sensores
em HTTP. É para isso que serve o túnel.

| comando | para quê |
| --- | --- |
| `npm run dev` | servidor + túnel HTTPS público (o normal) |
| `npm run lan` | HTTPS na rede local com certificado próprio — menos latência, o celular avisa do certificado |
| `npm start` | HTTP puro, só serve para testar no PC |

## Como o jogo sabe que você acertou

Nenhum sensor de celular sabe onde uma pessoa está dentro de um cômodo. GPS
erra de 3 a 10 metros e não pega sob o teto; acelerômetro acumula deriva em
segundos. Então o jogo **não rastreia posição nenhuma**. A câmera procura um
corpo humano, e a pergunta que ele responde é só uma: *no instante do tiro,
tinha alguém sob a mira?*

A detecção é o **PoseLandmarker** do MediaPipe, dentro de um Web Worker. Ele
devolve 33 pontos do corpo, não um retângulo, e a área de acerto é montada a
partir deles: uma cápsula por membro, um círculo na cabeça.

### Por que pose e não um detector de caixa

Começou com EfficientDet-Lite0, que entrega um retângulo. Uma pessoa em pé
ocupa cerca de dois terços do próprio retângulo, então os cantos vazios — ao
lado da cabeça, entre os tornozelos, fora dos braços — contavam como acerto.
Dava para mirar visivelmente fora de alguém e pontuar.

A troca foi decidida por medição, em Chrome real, mesma máquina e mesma
entrada: `pose_landmarker_lite` roda em **4,0 ms** contra **13,7 ms** do
EfficientDet-Lite0 na GPU. Três vezes e meia mais rápido, arquivo menor
(5,5 MB contra 7,25 MB), e entrega a forma do corpo em vez de uma caixa. A
precisão saiu mais barata do que a imprecisão que substituiu.

Medido com uma pose sintética de pessoa em pé: cabeça, ombro, peito, cotovelo,
quadril, joelho e canela acertam, com a zona correta; ao lado da cabeça, entre
as pernas, fora do braço e os quatro cantos recusam.

### A tolerancia tinha que escalar com o alvo

Medido contra 276 fotos do COCO com mascara desenhada por humano, rasterizando
a hitbox pixel a pixel: a precisao (quanto da area que aceita tiro esta mesmo
sobre a pessoa) caia de 0,79 a 3 m para **0,48 a 10 m**. Metade do que aceitava
tiro nao era gente.

A causa nao era a geometria das capsulas — varrer os raios rendia no maximo
0,011. Era o pad: um numero fixo de pixels de tela. Doze pixels em volta de
alguem de 450 px sao invisiveis; os mesmos doze em volta de alguem de 90 px
engolem a pessoa. Agora o pad tem teto de 5% da altura do alvo, com piso de
6 px porque tremor de mao e um angulo constante. A precisao fica em ~0,79 em
qualquer distancia, e a area de acerto a 10 m caiu 54%.

A cabeca levava o mesmo problema em dobro, por ser a zona de 4x: era um
circulo dimensionado pela altura da cabeca, portanto 50% largo demais, testado
antes de tudo e sem limite inferior — ombro e base do pescoco voltavam como
headshot. Virou elipse, com metade da tolerancia e corte na linha do pescoco.
A fracao da zona que e mesmo cabeca subiu de 0,44 para 0,98.

### Quatro coisas que estavam erradas antes disso

Cada uma produzia o mesmo sintoma por um caminho diferente. Todas foram
medidas, não supostas.

**O quadro era recortado num quadrado central.** Num celular em pé a câmera dá
1080x1920, então o recorte guardava só y=420..1500 — 44% da altura jogada fora.
Quem estivesse perto perdia cabeça e pés. Agora o quadro inteiro vai,
letterboxado à mão, porque o MediaPipe **estica** em vez de preencher com
barras (confirmado na fonte dele).

**A tolerância de mira era 44% na horizontal e zero na vertical.** O erro de
pontaria é igual em todas as direções, então essa era a pior divisão possível:
perdoava dois graus de lado, onde não há informação nenhuma, e nada na
vertical, que é o eixo que decide cabeça, tronco ou perna. Hoje é um ângulo
constante, igual nos dois eixos.

**O modelo quantizado desliga a GPU.** O delegate WebGL não roda grafo int8 —
entregue o modelo quantizado e ele volta para a CPU em silêncio. Só float16
chega à GPU.

**A leitura nunca era corrigida pela rotação do celular.** Este foi o maior.
A caixa vem de um quadro de até 260 ms atrás, em pixels da tela *daquele
instante*, e o celular continuou girando desde então. A 60°/s isso desloca a
janela de acerto 53 px, com a tolerância inteira valendo 12 px: a janela não
encolhe, ela **anda para o lado**. É literalmente "a área é enorme" (acende no
vazio ao lado da pessoa) e "o tiro não pega" (a janela está 53 px fora) pelo
mesmo mecanismo.

A mira agora é reprojetada por `f·tan(Δângulo)` antes do teste, com os sinais
verificados contra o three.js projetando um ponto fixo antes e depois de uma
rotação conhecida. Medido: girando a 60°/s ou mais o tiro errava sempre, agora
acerta; parado, a correção é exatamente zero e o caminho é idêntico ao antigo.

### O gatilho

Três coisas faziam um tiro legítimo sumir sem explicação:

- **Uma falha de detecção matava o gatilho.** Detecção é probabilística e o
  corpo some por um quadro de vez em quando. Zerar a mira nesse quadro deixa o
  gatilho morto em momentos aleatórios, indistinguível de um jogo quebrado. A
  última mira boa agora vale por mais 220 ms.
- **Toque rápido não disparava.** O botão era lido uma vez por quadro; um toque
  que começava e terminava entre dois quadros não existia. Agora é travado no
  evento e consumido pelo loop: um toque, um tiro.
- **O servidor descartava em silêncio.** Adversário caído, acabou de voltar,
  recarregando — tudo era nada acontecendo. Cada caso agora diz o motivo.

### A mira

Fica vermelha enquanto houver alguem sob ela, e nao pisca. Isso custou tres
coisas:

- **Coyote de 220 ms.** O corpo some por uma leitura de vez em quando; manter
  a ultima mira boa por um instante cobre isso.
- **Suavizacao One Euro nas caixas.** O detector re-estima a caixa do zero a
  cada quadro, entao uma pessoa parada ainda balanca alguns pixels. Um
  passa-baixa simples resolveria e atrasaria quem anda, que e pior. O One Euro
  solta o filtro conforme a velocidade: medido, 53% menos tremor parado com 7 px
  (39 ms) de atraso em alguem atravessando a 180 px/s.
- **Histerese.** Uma vez travada, a mira precisa de 80% mais folga para
  destravar do que precisou para travar. E o que elimina o strobe de quem
  segura a mira exatamente na borda do corpo.

Medido com a caixa tremendo 16 px e 15% das leituras falhando: zero piscadas
com a mira no corpo, e 0,14 por segundo cravada na borda exata.

### Debug em tela

Ligado por padrão (`?debug=0` desliga). Em volta de cada pessoa detectada:
linha sólida é a caixa do detector, tracejada é a região que realmente conta
como acerto, e as duas linhas horizontais marcam onde acaba cabeça e tronco.
A caixa que o jogo escolheu fica amarela com a zona escrita. Tudo desenhado a
partir das mesmas constantes que o teste de acerto usa — overlay que discorda
do teste é a origem de metade dos bugs desta lista.

O painel mostra motor, taxa, idade da leitura contra o limite, e quantos corpos
foram descartados por tamanho ou por estarem cortados pela borda.

### Tiro através da parede

Uma trava, e só uma: se a câmera girou mais de 30 graus desde a leitura que
está valendo, a leitura é descartada. Isso fecha o caso real — ver a pessoa,
girar para trás de uma parede e atirar dentro da janela em que a leitura ainda
valia. Medido: até 29 graus o tiro vale, a partir de 35 não vale mais.

Trinta graus é deliberadamente folgado. Uma versão anterior usava sete, junto
com exigência de confiança, tamanho mínimo maior e persistência entre quadros,
e o conjunto **quebrou a detecção** num aparelho mais lento: a mira piscava e
o jogador não conseguia acertar nada. Tudo isso foi revertido. A lição ficou
anotada no topo da seção `vision` do config — não resolva problema de mira
apertando o detector.

O que a trava não cobre: se a câmera vê uma pessoa de verdade, o jogo acerta.
TV ligada com gente, pôster grande ou espelho são pessoas legítimas para o
modelo.

Quem leva o dano é decidido no servidor. Com um oponente vivo não há o que
decidir. Com mais de um, a câmera sabe que há *uma pessoa* ali mas não *qual*,
e o desempate usa a bússola: quem estiver virado de volta para o atirador é
quem provavelmente está na frente dele. Com duas pessoas isso é exato; num
grupo grande pode errar de alvo.

### Custo

O primeiro acesso baixa cerca de **7 MB** comprimidos (runtime de visão e
modelo), e depois fica em cache. O servidor comprime com gzip ao servir; sem
isso seriam 18 MB.

A análise custou 47 ms por quadro nesta máquina, a 21 Hz. Isso roda num worker,
então o jogo fica a 60 fps e o gatilho não espera: quando você aperta, a
leitura mais recente já está pronta. Uma leitura mais velha que 260 ms não vale
como tiro — se você girar muito rápido e atirar no mesmo instante, o jogo
prefere não acertar a acertar errado.

## O que é do jogo e o que é do mundo

O jogo divide o trabalho com a sala em que vocês estão, e só simula o que a
sala não resolve sozinha.

O seu celular toca **o seu tiro**, o impacto quando você acerta e o baque
quando você leva. Nunca o tiro do adversário: vocês estão no mesmo cômodo, e o
alto-falante dele já leva aquele som até você, pelo ar, da direção certa.
Reproduzir de novo no seu aparelho dobraria o som e o faria chegar do lugar
errado.

Pela mesma lógica não existe mapa, nem radar, nem posição na rede: achar a
pessoa é com os seus olhos e ouvidos. O jogo cuida de vida, munição, dano e
placar, que são as coisas que a realidade não tem como acompanhar.

## Morte e volta

Não existe ponto de respawn: as pessoas estão de pé numa sala de verdade. Quem
morre vê a tela esmaecer e um botão **VOLTAR**, que revive ali mesmo. O botão
fica travado por 1,2 s só para a morte registrar. São 2 s de invulnerabilidade
ao voltar, para ninguém morrer no mesmo segundo.

Acerto confirmado dá o marcador de mira e **sangue**, que agora é o do DOOM e
não mais o meu.

Houve um respingo aqui antes: um sistema de partículas que eu inventei, com
velocidades, fades e rampa de cor. Saiu junto com o tracer e as cápsulas, e
bem. O `MT_BLOOD` é três figuras e seis linhas:

    th = P_SpawnMobj(x, y, z, MT_BLOOD);
    th->momz = FRACUNIT*2;
    th->tics -= P_Random()&3;
    if (damage <= 12 && damage >= 9)  P_SetMobjState(th, S_BLOOD2);
    else if (damage < 9)              P_SetMobjState(th, S_BLOOD3);

**O dano escolhe em qual quadro começa**, e os estados correm C → B → A a oito
tics cada. Tiro forte mostra os três ao longo de 24 tics; raspão mostra só o
último por oito. Volume de sangue não é parâmetro em lugar nenhum — ele cai
fora de onde você entra na cadeia. E as balas deste jogo rolam 5, 10 ou 15,
que põe um valor em cada faixa: a mesma divisão que o original tem, porque é a
mesma tabela de dano.

Um borrifo por projétil, e é por isso que o servidor passou a informar quantos
acertaram e não só a soma: espingarda que pega com sete chumbos tem que
parecer sete. O quadro de cada um é sorteado no cliente, na tabela da arma —
dividir a soma por sete dava sete borrifos idênticos, que é a única coisa que
uma espingarda nunca parece. Não é o cliente decidindo nada que importe: o
dano já foi decidido e aplicado pelo servidor, e isso escolhe só qual das três
figuras desenhar.

A peça que faz a queda funcionar é o chão. A gravidade do DOOM é uns 3,7g e o
sangue despenca mesmo — mas ele **pousa** (`if (mo->z <= mo->floorz)`) e fica
ali o resto do quadro. Sem chão ele caía 2513 px em dois terços de segundo e
saía da tela antes do segundo quadro. Os pés do alvo são o chão.

O rosto do marine também saiu do painel, e esse dói mais: é a coisa mais
reconhecível da barra de status do DOOM, com cinco níveis de dano, uma careta
quando levava tiro e um sorriso mau quando dava. Mas esta tela é quase toda
câmera ao vivo, e o rosto era uma segunda cópia de um número que já estava
ali. Sobraram os dígitos vermelhos, que é o que se lê.

O jogo sai alto no alto-falante, sem fone. Isso vem de saturação suave (`tanh`)
antes da saída, não de um compressor: o `DynamicsCompressorNode` do WebAudio
não tem ganho de compensação, então só abaixa — medido, rendeu 0,1 dB. A
saturação rende de 7 a 10 dB em todos os efeitos com o pico ainda em 1.0.

## Controles

- girar o celular: mira
- arrastar na tela: mira também, e é o fallback se o sensor não liberar
- botão vermelho: atira (segurando, atira em rajada)
- botão de seta, canto de baixo do lado oposto ao gatilho: recarrega
- botão de alvo, acima do gatilho: mira. Aproxima com o zoom da câmera, fecha
  a mira e tira a arma da frente. É alternância, não segurar
- botão das setas horizontais: troca a arma de mão, para canhoto. A preferência
  fica salva e os controles de tiro atravessam junto
- botão VOLTAR: aparece ao morrer, revive você onde está

No PC também roda, para depurar: clique captura o mouse, clique atira, R
recarrega, Shift mira.

## Arquitetura

```
shared/      config e protocolo, usados pelos dois lados sem duplicar número
server/      HTTP estático + WebSocket na mesma porta; vida, munição e placar
client/      ESM nativo, sem bundler — salvou, recarregou, pronto
  detector.worker.js   detecção de pessoa, fora do thread de render
  people.js            recorta o quadro e conversa com o worker
  hitbox.js            caixa da pessoa -> zona atingida
  doom-weapon.js       arma em sprite: estados e clarões
  doom-text.js         texto nas letras do WAD
  menu.js              título, nome, arma
tools/       dev.mjs sobe servidor + túnel + QR
```

**Quem decide o acerto é o servidor.** O celular do atirador só informa que
havia alguém na mira e em que parte; o servidor confere cadência, munição,
alvo vivo e invulnerabilidade de respawn antes de tirar vida de alguém.

**Sem posições na rede.** Não há snapshot de posição, interpolação nem
compensação de lag — a câmera já sabe onde todo mundo está. O que trafega é
vida, munição, placar e os acertos.

### Desempenho

- A detecção roda num **Web Worker**, e é um worker clássico de propósito: o
  MediaPipe carrega o WebAssembly com `importScripts`, que não existe dentro de
  um module worker e falha lá com "ModuleFactory not set".
- O quadro vai como `ImageBitmap` transferível, que é um handle de GPU e não
  uma cópia de pixels. O loop de render nunca espera pela detecção.
- Só um recorte quadrado do meio do quadro vai ao modelo. Recortar em vez de
  espremer um quadro 16:9 mantém as pessoas na proporção certa, e o meio é
  onde está a mira.
- A câmera é um `<video>` atrás de um canvas transparente. Jogar o vídeo numa
  textura do three.js custaria um upload por frame.
- Os sensores não fazem conta no evento: guardam o ângulo cru, e o quaternion é
  remontado uma vez por frame com o valor mais fresco.

## Onde mexer

| arquivo | o que ajustar |
| --- | --- |
| `shared/config.js` | dano, cadência, pente, vida, respawn, e a seção `vision` |
| `vision.minHeightPx` | altura mínima na tela para um corpo valer como alvo |
| `vision.aimPad` | folga lateral da mira, em fração da largura do corpo |
| `vision.maxAgeMs` | quão velha uma leitura pode estar e ainda valer um tiro |
| `client/src/hitbox.js` | onde ficam cabeça, tronco e pernas dentro da caixa |
| `shared/config.js` → `weapons` | os tics, o pente e o chumbo de cada arma, direto do `info.c` |
| `client/src/doom-weapon.js` | `DOOM_WEAPONS`: quadros, clarões, sons e cues por arma |
| `tools/wad-extract.py` | tira sprite do WAD **com os offsets**, que é o que faz tudo encaixar |
| `tools/wad-menu.py` | tira a fonte, o slider e o flat de fundo |
| `tools/wad-sfx.py` | converte som do WAD (formato DMX) pra WAV, sem os cliques |
| `client/src/doom-text.js` | desenha texto com os glifos do WAD, sem perder a semântica |
| `client/src/menu.js` | os três passos e as cartas de arma |
| `client/src/audio.js` | sons, todos sintetizados, e o volume |

Ver o que a câmera está enxergando: `?debug=1` na URL desenha uma caixa em
volta de cada pessoa detectada. Fica desligado no jogo porque a mira já muda
de cor quando há alguém sob ela, e a caixa só atrapalharia a visão da pessoa
em quem você está mirando.

Trocar a arma na hora: `?gun=blaster-j` na URL. O kit tem 18 modelos em
`assets-src/kenney-blaster/Models/GLB format/`.

Ajustar a arma sem recarregar, pelo console:

```js
game.weapon.tune({ screenX: 0.5, screenY: -0.6, heightFrac: 0.5 })
```

Se a imagem inteira tremer (e não só a arma), é o sensor do aparelho:

```js
game.look.smoothing = 0.35   // 0 = cru, responde na hora
```

## Seis armas, e a escolha fica salva

A lista vive em `DOOM_WEAPONS`, em `client/src/doom-weapon.js`, e a tela
inicial se monta a partir dela: radio de verdade por baixo, chip desenhado por
cima, e a escolha vai pro `localStorage`. `?gun=NOME` na URL ganha da escolha
salva, senão um link que nomeia arma carrega calado o que o celular escolheu
da última vez.

| chave | arma | tipo |
| --- | --- | --- |
| `pistol` | pistola | hitscan |
| `shotgun` | espingarda | hitscan, 7 chumbos |
| `ssg` | espingarda dupla | hitscan, 20 chumbos |
| `chaingun` | metralhadora | hitscan |
| `plasma` | rifle de plasma | hitscan |
| `chainsaw` | motosserra | corpo a corpo |

O DOOM tem nove. As três que faltam são o soco, o lança-foguetes e a BFG9000.
O soco é a motosserra fraca. As outras duas são definidas por **dano em área**
— o foguete explode num raio, a BFG dispara quarenta traçados invisíveis em
tudo à frente — e para isso o servidor precisaria saber onde cada jogador está
em relação aos outros. Hoje ele só sabe "A atirou em B". Sem esse modelo um
foguete vira uma espingarda dupla mais lenta, que é perder a arma inteira.

Cada entrada carrega a tabela de estados da arma — os quadros de tiro com
seus tics, os quadros de clarão, o som do tiro e os sons de meio de sequência.
Os sprites das seis são carregados de uma vez na entrada da partida.

### Auditoria do plasma e da motosserra

As duas entraram com defeito visual, e cada uma expôs uma regra minha que
estava pela metade.

**O plasma pulava meia arma a cada tiro.** O `PLSGB0` do Freedoom tem o
`leftoffset` 65 unidades fora do `PLSGA0`, e a razão de os sprites do DOOM
alinharem é justamente cada quadro carregar o mesmo pivô. Empilhar os dois na
mesma origem mostra a arma desenhada no mesmo lugar dentro de ambos — então é
o número que está errado, não o desenho. Corrigido em `OFFSET_FIXES`, no
código e não no JSON extraído, porque o JSON é gerado e a correção sumiria na
próxima leitura do WAD.

**A motosserra cobria 94% da largura** e era cortada nas duas bordas. O DOOM
mapeia 320 na largura da tela; aqui tem zoom de 1,7, que é certo pra uma arma
estreita num celular alto e errado pra uma larga. Entrou um teto de largura.

E aí veio o terceiro, que só apareceu porque eu passei a medir direito:

**A espingarda vazava pela esquerda.** O deslocamento que eu tinha escrito só
empurrava pra esquerda, porque a motosserra foi quem o motivou e ela sobra na
direita. O pump da espingarda desliza os quadros 80 unidades pro outro lado, e
correção de um sentido só não enxerga isso. Agora é com sinal, e nunca
conserta uma borda empurrando a outra pra fora.

Junto, o teto de largura passou a medir **o alcance da animação inteira** e
não o quadro mais largo. São coisas diferentes: os quadros da espingarda têm
menos de 120 unidades cada, mas o pump os espalha por 145 entre si.

Verificado quadro a quadro, nas seis armas e nas duas orientações: tudo cabe.

### A arma descolava do rodapé ao atirar mirando

Sobrou um defeito da ampliação que a medição anterior não pegava: o plasma
piscava pra cima e voltava a cada tiro, e a 86 ms por tiro isso é tremor.

Cada quadro carrega os próprios offsets, então eles não terminam todos no
mesmo lugar: o quadro de tiro do plasma para **12 unidades antes** do de
repouso. Mirar fixa o quadro de repouso no rodapé da tela, e essas 12
unidades viravam 63 px de buraco embaixo da arma toda vez que ela disparava.

O levantamento agora é limitado pelo quadro que acaba **mais alto**, não pelo
de repouso. Assim o primeiro a faltar chão é quem manda, e todos os outros
terminam abaixo da borda em vez de acima. Os quadros continuam diferindo na
vertical, que é o recuo e tem que estar lá; some só o buraco embaixo.

### A mira ampliava mais do que cabia

O plasma saía cortado ao atirar com a mira levantada, e ao olhar não era só
ele: a mira escala a camada inteira em volta da âncora, e isso escala também
a **distância entre os quadros**. A espingarda, cujo pump já desliza 145
unidades, deslizava 290 mirando. Medido: espingarda 586 px fora pela
esquerda, dupla 504 pela direita, plasma 271.

Deslocar a arma pra caber seria o conserto errado — a âncora existe
justamente pra a mira cair na cruz, e empurrar de lado põe ela noutro lugar.
Então quem cede é o **zoom**, por arma, pelo tanto exato.

Medido a partir da âncora pra fora e não pelo vão todo, porque a âncora é o
que vai pro meio da tela e ela não é o meio da arma: a do plasma fica a 48
unidades da borda esquerda e a 78 da direita, então dimensionar pelo vão
deixava o lado comprido 98 px de fora. O lado maior é quem manda.

E só do quadro de repouso, não de todos. Medir todos era severo demais: o
pump da espingarda e a abertura da dupla jogam quadros pra longe por alguns
tics, e exigir que aqueles coubessem zerava a ampliação das duas. O que tem
que caber é a imagem que você segura mirando.

| arma | zoom da mira |
| --- | --- |
| pistola, espingarda, dupla | 2,00x |
| metralhadora | 1,78x |
| rifle de plasma | 1,21x |

O plasma amplia menos porque é largo, que é exatamente a resposta pra ele
ficar "mais pra frente da tela".

Dois erros meus no caminho, os dois da mesma família: escrevi `ADS_WIDTH_CAP`
sem declarar a constante (a busca do patch não casou e eu não reli o
arquivo), o que fazia `resize()` estourar a cada rotação de tela; e a
assertiva passou porque o nome aparecia nos usos. É a segunda vez. A regra
agora é reler o arquivo depois de escrever, não confiar na assertiva.

### Carrossel na escolha de arma

Primeiro foi um grid de seis, que virou três linhas e pôs rolagem no menu.
Depois um grid paginado, que ainda gastava a altura de duas linhas. Agora é
um carrossel: uma arma por vez, arrastada de lado, e **o que está no meio é o
que você leva**.

Isso dispensa o controle de seleção inteiro. Não tem tique pra marcar, não
tem realce pra procurar, não tem nada pra apertar antes de apertar jogar — o
centro é a escolha. Gasta a altura de uma carta, que importa porque vêm mais
passos antes da partida começar.

As vizinhas aparecem recuadas nas duas bordas, a 86% e meio apagadas: dá pra
ver pra onde você está arrastando, e o gesto se descobre sozinho sem precisar
de um aviso mandando arrastar.

Por baixo continuam os mesmos radios, escondidos. É o que dá seta do teclado
e leitor de tela de graça, e o carrossel só segue: mudar o radio centraliza a
carta, arrastar marca o radio.

Duas armadilhas no caminho. `offsetLeft` é medido contra o ancestral
**posicionado** mais próximo, e a pista não é posicionada — então ele
reportava distância de algum lugar lá em cima e a carta centralizada parava
68 px fora do centro; a conta agora sai da largura da carta e do índice. E um
arraste que termina em cima de uma carta também conta como clique nela, então
um movimento maior que seis pixels cancela o clique — senão você solta o dedo
e leva a arma que calhou de estar embaixo dele.

### O que as duas últimas obrigaram a generalizar

O plasma e a motosserra não couberam nas regras que serviam para quatro, e
cada uma quebrou uma suposição diferente:

**Dano não é uma fórmula só.** Uma bala é `5 * (rnd%3 + 1)`. A bola de plasma
é `5 * (rnd%8 + 1)`, cinco a quarenta. A motosserra é `2 * (rnd%10 + 1)`,
fraca por mordida e quase nove mordidas por segundo. A arma traz a própria
tabela e a bala virou só o padrão. O menu lia o padrão para todo mundo e
estampava dano 10 na carta do plasma, que são 23 — uma carta mentindo sobre a
única coisa que ela existe pra comparar.

**Clarão tem três regras, não duas.** A maioria encadeia os estados e toca
todos. `A_FireCGun` escolhe um pela posição da arma no laço, alternando.
`A_FirePlasma` escolhe um **no sorteio**, `flashstate + (P_Random()&1)`, a
cada tiro. E a luz que o clarão lança passou a ter cor: pólvora é âmbar,
plasma é azul, e âmbar em volta de um clarão azul lê como dois efeitos ao
mesmo tempo.

**Arma parada pode se mexer.** A motosserra é a única do DOOM que anima em
repouso — dois quadros, quatro tics cada, que é o motor girando. Estar parado
com ela é outra coisa que estar parado com uma espingarda, e isso é inteiro
essa animação.

**Nem toda arma tem pente, e nem toda arma tem mira.** A motosserra não gasta
nada, que é DOOM, e ampliar 2,4x um alvo que você precisa alcançar com o braço
seria pior que inútil. Os dois controles somem com ela na mão, em vez de ficar
ali sem fazer nada: botão inerte lê como botão quebrado, e um contador parado
em zero lê como sem munição.

**O meu zoom cortava uma arma.** O DOOM mapeia os 320 da vista na largura da
tela exatamente; aqui tem zoom de 1,7, então as bordas ficam de fora. Todas as
armas são desenhadas perto do meio e não se importam — menos a motosserra, que
o DOOM desenha colada na borda direita, segurada de lado. Metade dela caía
fora. O zoom é meu, então a correção é minha, e ela é **medida** e não digitada
por arma: desloca exatamente o que sobra, ou não desloca.

E dois erros meus que só olhar pegou: eu tinha trocado as tabelas da
motosserra (no `info.c` o repouso é C/D e o tiro é **A/B**, os únicos pares
distintos do arsenal), e escrevi o método do deslocamento com uma assertiva
que passava porque as *chamadas* continham o nome, enquanto a definição nunca
tinha sido escrita.

Houve uma versão disto com modelo 3D — Vector, 1911, P38 e M4A1 em GLB, com
`tint`, `boreFrac` e pose por arma. Está tudo apagado. Três pacotes de asset
diferentes quebraram na importação de três jeitos diferentes, e um sprite não
tem nenhuma dessas falhas porque é uma figura.

## Deitado tem que ser tão bom quanto em pé

Um conjunto de números não serve pros dois, e isso sobreviveu à troca pro
sprite. Antes era pose 3D medida em frações da meia-altura do frustum, que
muda 4,7x quando o celular vira. Agora é a escala do sprite, e o erro era o
mesmo: escalar pela largura é certo em pé e desastroso deitado, onde a tela é
duas vezes mais larga e três vezes mais baixa. A espingarda dupla enchia o
quadro e empurrava o próprio cano pra fora do topo.

A escala é `min((w/320) * 1,7, (h/200) * 1,2)`. A largura manda em pé, onde
ela sempre é o limite; a altura segura o deitado. Medido nas duas posições, a
arma fica entre 30% e 55% da altura da tela, contando o braço que desce pra
fora do quadro — a mesma fatia que ela ocupa no DOOM.

No HUD o problema deitado é o inverso: sobra largura e falta altura. A coluna
da esquerda que funciona em pé — munição, troca de mão e recarga empilhadas —
não cabe em 390 px, e mesmo empilhada deixa a tela inteira vazia no meio. Em
paisagem tudo vai pros cantos, a munição fica ao lado da recarga em vez de
acima, a troca de mão sobe pro alto, e os botões encolhem um degrau.

**E tinha um bug que travava o jogo:** com cinco armas na lista, o botão de
entrar saía da área visível da tela inicial em paisagem, e como o body não
rola ele ficava inalcançável. Deitada a tela inicial virou duas colunas.

## A identidade: DOOM 1993

A arma é um sprite 2D num canvas e o painel é o do DOOM. Os assets vêm do
[Freedoom](https://freedoom.github.io/), BSD 3 cláusulas — substituto feito do
zero para os arquivos do DOOM, então é o visual de 1993 sem nada da id
Software. `client/assets` inteiro tem 466 KB; antes eram 8,3 MB de modelos 3D.

### Os offsets são tudo, e eu os ignorei duas vezes

Primeiro usei os PNGs soltos do repositório do Freedoom. Eles estão cortados e
**não carregam offset**, e um sprite do DOOM sem offset é uma figura que não
sabe onde fica. Tudo que parecia errado — arma cortada na borda, clarão
flutuando acima do cano em vez de sair dele, quadros pulando durante a
animação — era um par de números faltando por sprite.

`tools/wad-extract.py` lê o WAD de verdade. Cada patch do DOOM guarda
`leftoffset` e `topoffset` no cabeçalho, marcando o ponto da arte que o motor
posiciona; é por isso que uma animação gira em torno do mesmo lugar na mão por
mais que os quadros mudem de tamanho. O `pisga0` solto tem 56x68; o do WAD tem
**82x92** com `left=-125, top=-97`.

O desenho agora é a fórmula do `R_DrawPSprite`:

```
x = sx - leftoffset
y = sy - topoffset
```

`sx` vale 1 em repouso e balança; `sy` começa em `WEAPONTOP` (32) e cresce até
`WEAPONBOTTOM` (128) quando a arma é guardada. O clarão é um segundo psprite
com `sx`/`sy` nos valores padrão, posicionado só pelos próprios offsets — por
isso ele cai na boca do cano sem ninguém colocar.

### DOOM não tem recarga

Arma no DOOM atira até a munição acabar. Eu tinha inventado uma sequência com
quadros sobrando, que têm tamanhos e âncoras diferentes — daí o pulo. O que o
DOOM tem é `A_Lower` e `A_Raise`, a troca de arma: o sprite fica num quadro só
e desliza pra fora por baixo, seis unidades por tic. É isso que a recarga usa.

### Sons por arma

Pistola `dspistol`. Espingarda `dsshotgn` mais `dssgcock`, o pump, que toca no
meio da sequência de tiro porque no DOOM bombear faz parte de atirar.
Espingarda dupla `dsdshtgn` mais três — `dsdbopn`, `dsdbload`, `dsdbcls` — nos
tics onde ficam `A_OpenShotgun2`, `A_LoadShotgun2` e `A_CloseShotgun2`.
Metralhadora usa o som da pistola, que é o que o DOOM dá pra ela. Pistola e
metralhadora não têm som de recarga no DOOM, então usam `dsswtchn`, o som de
trocar de arma — que é exatamente a animação usada.

O banco de sons é recarregado a cada troca de arma, em `loadWeaponSfx`. Os
nomes que o jogo pede (`shot`, `reload`) não mudam; o arquivo por trás deles
muda. Antes isso era montado uma vez na entrada da partida, o que estava certo
enquanto a arma era escolhida só na tela inicial.

### O que foi removido

Rastro de bala, cápsula ejetada e respingo de sangue eram invenção minha. O
DOOM não tem nenhum: uma arma hitscan em 1993 atirava, e algo estremecia ou
não. Tudo que está na tela agora vem dos sprites e dos sons.

### Escalar numa tela de celular

A tela do DOOM é 320x200. Escalar pela altura faz a espingarda ter 1074 px e
engolir a tela; escalar só pela largura deixa a arma proporcional e perdida no
fundo de um aparelho duas vezes mais alto. O desenho mapeia os 320x200 sobre a
tela real com a borda de baixo fixa na borda de baixo, mais um zoom que traz a
arma ao tamanho que ela tem quando você está na frente de um monitor.

Largura sozinha quebra deitado, e demorei a ver: um celular deitado é duas
vezes mais largo e três vezes mais baixo, então a mesma regra fazia a
espingarda dupla encher o quadro e empurrar o próprio cano pra fora do topo.
A escala agora é `min((w/320) * 1.7, (h/200) * 1.2)` — largura manda em pé,
onde ela sempre é o limite, e a altura segura o deitado. A arma fica em torno
de 30% da altura nas duas posições, que é a fatia que ela tem no DOOM.

E `image-rendering: pixelated` em tudo: sprite do DOOM ampliado com suavização
vira uma fotografia borrada de um sprite.

### A auditoria: o que estava errado na jogabilidade

Os sprites já vinham do WAD com os offsets certos, mas o que acontecia
*entre* os sprites ainda era meu, não do DOOM. A varredura achou cinco
coisas.

**Cadência inventada.** Havia um `fireIntervalMs` único pra todas as armas.
No DOOM não existe cooldown: a arma fica ocupada até a animação de tiro
acabar, então a tabela de estados *é* a cadência. `shared/config.js` agora
guarda os tics do `info.c` e os dois lados leem da mesma tabela:

| arma | tics | cadência | pente | chumbo | dispersão | dano por acerto |
| --- | --- | --- | --- | --- | --- | --- |
| pistola | 19 | 543 ms | 12 | 1 | ±5,6° | 5/10/15 |
| espingarda | 44 | 1257 ms | 8 | 7 | ±5,6° | 5/10/15 |
| espingarda dupla | 62 | 1771 ms | 2 | 20 | ±11,2° | 5/10/15 |
| metralhadora | 4 | 114 ms | 50 | 1 | ±5,6° | 5/10/15 |
| rifle de plasma | 3 | 86 ms | 30 | 1 | nenhuma | 5 a 40 |
| motosserra | 4 | 114 ms | — | 1 | nenhuma | 2 a 20 |

O plasma é a mais rápida do DOOM, 11,7 tiros por segundo contra os 8,75 da
metralhadora, e a bola de plasma não tem dispersão aleatória nenhuma, ao
contrário de toda bala do jogo. Nos números do DOOM isso dá 262 de dano por
segundo. O pente é a trava: trinta tiros e dois segundos parado recarregando.
Os números por tiro ficam exatos como no original — é isso que fidelidade
significa — e o ajuste é feito no pente, que o DOOM nunca teve e é meu.

Na prática o detector nivela mais que a tabela: a 11,7 tiros por segundo ele
não confirma alvo para todos, e tiro sem alvo confirmado o servidor descarta.

**Dano fixo.** Era 25 pra todo mundo. O DOOM sorteia `5 * (P_Random()%3 + 1)`
por projétil — 5, 10 ou 15 — e uma espingarda solta sete deles. O servidor
agora sorteia por chumbo e decide quantos acertam pelo ângulo que o alvo
ocupa a essa distância, o que devolve a curva do original: letal de perto,
fraca de longe.

| arma | 2 m | 5 m | 10 m |
| --- | --- | --- | --- |
| pistola | 10 | 10 | 10 |
| espingarda | 70 | 54 | 33 |
| espingarda dupla | 176 | 92 | 49 |
| metralhadora | 10 | 10 | 10 |

A dupla mata de um tiro a 2 m, como no DOOM. A pistola precisa de dez.

**Clarão da metralhadora tocando errado.** Toda arma toca a sequência inteira
de clarão, mas a metralhadora não: `A_FireCGun` escolhe **um** quadro pela
posição da arma no próprio laço de dois quadros (`flashstate + psp->state -
S_CHAIN1`), alternando A e B. Tocar os dois a cada tiro piscava duas vezes a
quase nove tiros por segundo. Era o pior dos "estranhos".

**Clarão da dupla era o da espingarda simples.** `SHTF` num cano duplo. A
dupla tem quadros próprios, `SHT2 I` e `J`.

**O clarão não acendia nada.** No DOOM ele chama `A_Light1`/`A_Light2`, que
levantam o `extralight` e clareiam o mundo renderizado inteiro; `A_Light0`
desfaz. É essa luz, não o sprite, que faz o tiro parecer fogo. Aqui o mundo é
a câmera, e lavar a tela inteira a nove vezes por segundo seria estrobo na
frequência que dispara convulsão — então a luz sai **do cano**: um halo
quente curto centrado no sprite do clarão, que some junto com ele.

### Vermelho de dano: nível, não piscada

O que eu tinha era um flash que disparava a cada hit, com trava de 450 ms pra
não virar estrobo. O DOOM não faz isso. Ele guarda um `damagecount`, soma o
dano recebido (teto 100) e tira um por tic; `ST_doPaletteStuff` lê a conta e
escolhe uma de oito paletas vermelhas. Então o vermelho é um **nível que
enche e escorre**, não um evento.

Trocado por isso, que é mais fiel e por acaso mata o estrobo de vez: levar
tiro rápido deixa a tela mais vermelha, não mais piscante. Cem de dano some
em 100 tics, pouco menos de três segundos.

## O bug que meus testes não podiam pegar

Durante um bom tempo **nenhum tiro funcionou**, e eu não vi.

`tryFire` usava uma variável `aim` que tinha sido declarada logo acima e foi
removida junto com o tracer e o sangue antigos — eles a usavam, a remoção a
levou, e sobrou um comentário exatamente no lugar do buraco. Toda vez que o
gatilho era apertado: a munição baixava e então `ReferenceError`. Sem
animação, sem som, sem tranco na mira, sem vibração, e **o tiro nunca chegava
ao servidor**.

O console ficava limpo nos meus testes porque meus testes nunca apertaram o
gatilho. Eu chamava `weapon.fire()` pra conferir a animação e `net.sendFire()`
pra conferir o dano — as duas pontas, nunca o caminho entre elas. Cada peça
passava e o conjunto estava morto.

A regra que ficou: **o teste tem que apertar o botão**. Testar as peças que o
botão chama não é testar o botão. Depois disso varri todos os controles pelo
caminho real, mais referência morta a elemento de DOM e a classe de CSS, que é
a mesma família de erro — código removido deixando chamada para trás.

## Mirar, e a conta que isso quebra

O DOOM não tem mira apurada: não tem alça, não tem zoom, não tem segundo modo
de tiro. Isso aqui é do jogo, e é construído em cima da única coisa que um
celular tem e um PC de 1993 não tinha — uma câmera que aproxima de verdade.

O botão fica acima do gatilho, no mesmo agrupamento, pra espelhar junto com
ele no modo canhoto sem regra própria. É **alternância e não segurar**:
segurar um segundo botão enquanto você segura o gatilho, num celular que você
também está usando pra andar, pede um terceiro polegar. Todo jogo de tiro de
celular que lança com segurar também lança a opção de virar alternância.

### A armadilha: zoom mexe na distância

Toda distância que este jogo relata vem do campo de visão. A altura de uma
pessoa em pixels só vira metros se você souber quão largo a lente enxerga:

    distancia = altura_da_pessoa_em_metros * distancia_focal / altura_em_pixels

Aproximar faz o corpo cobrir mais pixels sem ninguém ter andado. Sem corrigir,
levantar a mira reportaria todo mundo mais perto do que está — e o servidor
paga dano de espingarda por distância, então um tiro do outro lado da sala
viraria um tiro à queima-roupa.

A correção é exata: a ampliação multiplica a distância focal pelo mesmo fator
que o corpo cresceu, e a conta sai igual. Medido na bancada:

| | sem mirar | mirando 2,4x |
| --- | --- | --- |
| corpo na tela | 100 px | 240 px |
| distância focal | 658 | 1580 |
| **distância estimada** | **11,19 m** | **11,19 m** |

Sem a correção daria 4,66 m.

Também apareceu uma segunda, e essa só uma medição pegaria: o campo de visão
era limitado a no mínimo 55 graus antes de aplicar o zoom. A 2,4x a lente vê
uns 30 graus, então o limite reportava 55 e empurrava calado todo marcador 3D
pra longe do corpo em que ele deveria estar grudado. Limita sem zoom, amplia
depois, e **pela tangente** — 2x de zoom vê metade da largura, não metade dos
graus.

Daí vem a regra de ler o fator de volta da pista em vez de assumir: `zoom` é
um número que o aparelho define, uns reportam 1 a 8 e outros 100 a 800 pra
mesma lente, e `applyConstraints` resolve quando o pedido foi aceito, não
quando a lente terminou de andar. Normalizar pelo mínimo e repolhar durante o
movimento é o que mantém a conta honesta.

### O que mirar dá, e o que custa

Custa **visão de canto**, e isso não é número em arquivo nenhum: aproximar
estreita o campo de visão de verdade, num jogo onde o outro jogador está
fisicamente atrás de você metade do tempo. Por isso não tem máscara de luneta
escurecendo as bordas — o estreitamento já é real, fingir mais seria cobrar
duas vezes pelo mesmo.

Dá três coisas:

- **Cone mais fechado** (`spreadMul: 0.45`). Só as espingardas sentem, e isso
  está certo: bala única que a câmera concordou estar no alvo já acerta
  sempre, não sobra sorteio pra melhorar. A 8 m a espingarda vai de 39 pra 65
  de dano e a dupla de 62 pra 121.
- **Alvo maior**, que é o ganho de pontaria de verdade pra pistola e
  metralhadora.
- **Cabeça a distância.** `vision.zoneMinHeightPx` exige 120 px de altura pro
  corpo valer zona; abaixo disso o acerto conta como tronco sempre. Com 2,4x,
  um corpo de 60 px vira 150 e a cabeça passa a existir numa distância em que
  o detector antes se recusava a dizer onde era o quê.

### A arma também aproxima

Zoom de câmera sozinho aproxima o mundo e deixa a arma do mesmo tamanho, o
que lê como a cena ter mudado e você não. Faltava a outra metade: num jogo de
tiro, mirar é encostar a **cabeça** no ferrolho.

Uma arma do DOOM é desenhada do quadril e não tem alça nem massa de mira, então
não há o que ser fiel aqui. Mas aproximar a cabeça é coisa que um sprite 2D
sabe fazer honestamente: crescer, e levar o ponto que você olharia por cima na
direção da mira. Cada arma declara esse ponto em `adsAnchor`, lido de uma
folha de contato com grade de pixels em cima — topo do ferrolho na pistola,
topo do cano na espingarda, entre os dois canos na dupla, topo do feixe na
metralhadora.

O primeiro resultado estava errado de um jeito instrutivo: **a arma flutuava**.
Esses sprites são curtos — a espingarda tem 62 pixels de uma vista de 200 — e
levar o cano até a mira tira a arma inteira da borda de baixo, deixando ela
parada no meio do quadro. Viewmodel de verdade nunca faz isso porque tem coronha
e antebraço saindo pela borda; estes têm uns dedos de mão.

A regra que resolveu não tem número por arma: crescer em volta da âncora empurra
a borda de baixo do sprite mais pra fora da tela, e **essa sobra é exatamente o
quanto dá pra subir** sem descolar. Sobe o menor entre o que queria e o que
cabe. Sprite curto sobe pouco, sprite comprido sobe muito, nenhum flutua, e não
há o que reajustar quando a tela muda de forma. Medido a 2x:

| arma | sobe | queria | cabia | topo do cano |
| --- | --- | --- | --- | --- |
| pistola | 435 px | 448 | 435 | 59% da tela |
| metralhadora | 170 px | 539 | 170 | 80% |
| espingarda dupla | 182 px | 527 | 182 | 78% |

O balanço morre junto — arma balançando com a vista ampliada em cima de alguém
lê como mão tremendo, e a promessa da mira é firmeza.

Isso forçou uma arrumação que já estava pedindo: a mão canhota e a mira viraram
**uma transformação de canvas só**, aplicada em volta da arma, do clarão e da
luz. Antes cada sprite calculava a própria posição espelhada, e qualquer coisa
que a arma fizesse e o clarão não fizesse igual aparecia como o fogo
descolando do cano. Uma transformação não diverge de si mesma.

Câmera sem zoom: o botão continua mirando. A arma aproxima, a mira fecha, o
tiro firma — só o mundo não aproxima, e o HUD diz isso uma vez em vez de
deixar um botão que parece quebrado.

## Invasão: o DOOM entrando na sua sala

Dois modos agora. **Duelo** é o de sempre, dois celulares e uma pessoa de
verdade. **Invasão** é um jogador só, e os monstros do DOOM vêm andando até
você pela sala onde você está.

### O chão não é detecção de imagem, e é melhor assim

Não tem análise de pixel procurando plano nenhum. O que faz um monstro ficar
parado no tapete enquanto você gira é o **giroscópio**: a câmera 3D já copia
a orientação do aparelho a cada quadro e fica na altura dos olhos, então uma
coisa posta em (x, 0, z) está no plano do chão e continua lá, porque o chão é
onde a gravidade diz que é embaixo. O celular sabe onde é embaixo muito
melhor do que qualquer leitura de imagem saberia.

A única suposição é a altura que você segura o aparelho — 1,6 m. Mais baixo e
os monstros leem como um pouco mais longe; o chão em que pisam continua sendo
o real, porque essa parte vem do acelerômetro e não de um palpite.

Medido: com a câmera a 1,6 m e o alvo a 5 m, o chão projeta em 75% da altura
da tela, e os pés do sprite caem 16 px abaixo disso — que é exatamente o
transbordo que o sprite do DOOM tem por baixo da própria base.

### Superfícies: medidas, não adivinhadas

No primeiro teste em sala apareceu bicho em cima do sofá e da estante, e
pareceu detecção de superfície. **Não era.** Todos nasciam em y=0, num plano
só; uma coisa no chão a cinco metros cai no mesmo pedaço de tela que o sofá
ocupa, e o olho faz o resto.

A tentativa seguinte foi pior e vale ficar registrada: inventei prateleiras
invisíveis em alturas de móvel e direções aleatórias, raciocinando que se as
pessoas já viam monstros no sofá por acidente, um pouco de geometria falsa
ajudaria. Fez o contrário. Móvel inventado não coincide com móvel real, então
em vez de um bicho em cima do sofá você ganha um bicho pairando ao lado dele.
Ilusão que o olho constrói convence; ilusão contradita pelo que o olho vê é
só defeito.

O que existe de verdade na plataforma é **WebXR** com `hit-test`: roda o AR
do próprio aparelho e devolve planos achados na sala, além da matriz de
projeção real da câmera. A sonda em `client/probe.html` respondeu num iPhone
com iOS 18.7: **`navigator.xr` não existe.** Safari não tem WebXR, então
essa porta está fechada e não é escolha de implementação.

A mesma sonda achou duas outras coisas que valiam mais que a resposta
principal:

**O zoom da câmera reporta mínimo 0,5**, porque 0,5 é a ultrawide do iPhone
e a lente em que ele abre é 1,0. O código normalizava dividindo pelo mínimo,
então achava que a câmera já estava em 2× parada — o que dobrava toda
distância estimada e deixava a mira sem ampliação pra dar, porque achava que
já tinha gasto. A normalização passou a ser contra **a lente em que a câmera
abre**, que é por definição "sem zoom". O mínimo continua lá, só pra limitar
o que dá pra pedir.

**A lanterna existe** (`torch: true`), o que abre a porta pro clarão do tiro
acender a sala de verdade mais pra frente.

Enquanto isso, o que funciona em qualquer celular e **é medição de verdade**:
duas tocadas por superfície.

O chão já é certo: a câmera está a uma altura conhecida e a gravidade diz
onde é embaixo, então um raio da mira encontra y=0 a uma distância exata.
Toque na **base** do sofá, onde ele encosta no chão: isso dá a distância e a
direção. Toque na **borda de cima** da frente: a distância horizontal já é
conhecida, então onde o raio está àquela distância **é** a altura. Dois
raios, nada estimado.

Medido contra um alvo de 3,00 m e 45 cm: deu 3,000 m e 45,0 cm, erro zero. O
que sobra de erro no mundo real é a altura em que você segura o celular
(1,6 m suposto) e a deriva do giroscópio, não a conta.

### A lente também dá pra medir

O 65° que o jogo assumia é um palpite, e é **o número que decide o tamanho
de uma coisa virtual contra a sala real por trás dela**. Chute estreito
demais e os monstros saem pequenos; largo demais e viram gigantes. Nenhuma
API web informa o campo de visão de uma câmera, e a que informaria — WebXR —
não existe no iPhone.

Mas um celular que sabe para onde está apontado consegue medir a própria
lente. Ponha a mira num ponto fixo, gire até esse ponto chegar na borda da
tela, e **o ângulo varrido é metade da abertura**. O giroscópio dá o ângulo e
o olho dá a borda — a mesma divisão de trabalho que faz a medição de móveis
funcionar.

A varredura é horizontal porque as laterais são as bordas desobstruídas: a
arma cobre o rodapé e a barra de status o topo. O ângulo vertical sai dali
pela proporção da tela. Varreduras fora de 14 a 52 graus são recusadas — aí
o jogador passou do ponto ou quase não girou, e aceitar seria pior que o
palpite.

E a parte difícil de detecção de superfície — separar o sofá do chão atrás
dele — é feita por uma pessoa olhando a própria sala. Nenhum modelo que caiba
neste app ganha disso.

Marcar tem que valer: **45% de cada onda nasce em cima de uma superfície
marcada** de propósito. Espalhando por igual, o sofá que você apontou era
usado uma vez em seis e a medição parecia inútil.

O resto da física ficou: o bicho anda, acaba a borda e cai com gravidade de
verdade (1,40 m em 0,53 s, medido); cadáver cai do móvel quando você acerta;
a mira enxerga altura, então não dá pra acertar o bicho da estante apontando
pro chão vazio embaixo; e eles se empurram pra não empilhar.

### Tamanho: a perspectiva estava certa, a distância não

A reclamação de que uns nasciam no tamanho certo e outros muito pequenos não
era bug de escala. Medido com o mesmo zumbi: 380 px a 3 m, 228 a 5 m, 163 a
7 m, 114 a 10 m — inverso com a distância, exato.

O errado era o anel de nascimento, de seis a dez metros. Dez metros numa sala
de estar é do outro lado da parede: aquele chega como um pontinho e lê como
descolado do lugar, enquanto o vizinho a seis parece do tamanho certo. O anel
agora é de 4,2 a 6,5 m, que é escala de sala.

### Eles vêm de todo lado, e é esse o jogo

Cada onda nasce espalhada em volta do círculo inteiro, com um pouco de
bagunça. Em retrato o celular enxerga uma fatia estreita, então o que você
não está olhando está andando na sua direção — e é por isso que isso é um
jogo de sala e não um jogo de tela.

E é por isso também que basta **a rotação de frente** de cada sprite: um
monstro que vem te pegar nunca te mostra o lado. São 44 sprites no total em
vez dos 180 que as oito rotações custariam.

### O que é do DOOM e o que teve que ceder

Do `info.c`, intacto: as letras dos quadros, os tics, a vida, o dano. Zumbi 20
de vida e `3*(rnd%5+1)` de dano; imp 60 e `3*(rnd%8+1)`, com bola de fogo
quando não alcança e garra quando alcança; demônio 150, só dentes,
`4*(rnd%10+1)`.

Duas coisas cederam, e as duas pelo mesmo motivo — **no DOOM você corre a
8,75 m/s e aqui você está em pé numa sala**:

- **Velocidade a 38%.** O demônio em velocidade cheia atravessa seis metros
  em pouco mais de um segundo, o que não é luta, é susto sem resposta.
  Escalado em bloco pra as proporções sobreviverem: ele continua duas vezes e
  meia o zumbi, que é o que faz os dois lerem como bichos diferentes.
- **Frequência de ataque.** O DOOM deixa atacar sempre que o `A_Chase` te vê
  e o dado deixa, o que é justo lá porque você está desviando. Aqui dois
  zumbis da primeira onda tiraram cem pontos em menos de quatro segundos.

E um bug meu que vale escrito: dei `reach: 24` ao zumbi pensando nas unidades
de mapa do DOOM, mas a comparação é em metros — ele decidia que nove metros
já era perto o bastante e ficava parado atirando do outro lado da sala.

### Quem decide o dano

No duelo, o servidor, porque um dos dois celulares pode estar mentindo. Na
invasão, o cliente, porque não tem ninguém pra quem mentir. Mesma tabela de
armas, mesmo cone de dispersão contra a largura do bicho, mesmo sorteio de
dano — só a autoridade muda, e muda porque não há mais ninguém na sala.

## O menu, também do WAD

A tela inicial era um cartão escuro com chips: correta e sem nenhuma relação
com o jogo que vinha depois. Agora são três passos no menu do DOOM — título,
nome, arma — porque são três decisões e o DOOM nunca pôs duas na mesma tela. A
abertura é o nome do jogo e um item, nada mais; os créditos do Freedoom saíram
dela e por ora vivem só aqui, até ganharem um lugar na interface. A BSD de 3
cláusulas pede que o aviso acompanhe a distribuição, então ele precisa voltar
pra alguma tela.

O que tornou isso possível é que **o DOOM não tem arquivo de fonte**. Ele tem
sessenta e três figuras, `STCFN033` a `STCFN095`, que é ASCII 33 (`!`) a 95
(`_`), e uma rotina que percorre a string desenhando uma atrás da outra. Não
existe minúscula: é por isso que todo texto do DOOM é gritado. Não é escolha
de estilo que dá pra copiar ou ignorar, é o conjunto de caracteres.

`tools/wad-menu.py` tira tudo isso do WAD:

| lump | o que é | onde entra |
| --- | --- | --- |
| `STCFN033`-`STCFN095` | a fonte de console, 63 glifos | todo texto da interface |
| `M_THERML/M/R/O` | o slider do menu de opções | as métricas das armas |
| `GRNROCK` | o flat de fundo | a textura atrás de tudo |

A fonte vira **um atlas** com um JSON de retângulos, não 63 arquivos: um menu
desenha dezenas de glifos de uma vez e abrir 63 conexões pra pintar um título
é absurdo. O alfabeto inteiro são 2,5 KB.

### O cursor caveira não entrou

O menu do DOOM marca o item corrente com uma caveira animada, e ela chegou a
ser extraída e desenhada aqui. Saiu depois, e o motivo vale ficar escrito: um
cursor de menu responde "qual linha o Enter vai apertar", que é pergunta que
um teclado tem e um polegar não — no celular você aperta aquilo que toca. Era
decoração se passando por estado.

Com ela fora, três coisas foram junto: os 54 px de recuo que o botão reservava
à esquerda (sem isso o rótulo fica fora do centro que divide com o título), o
escurecimento dos itens não-correntes (existia pra destacar a linha marcada;
sem linha marcada um menu que abre apagado só parece desabilitado), e o estado
de cursor no JavaScript. O retorno de toque é `:active`, que é o que de fato
diz a um polegar que o toque pegou.

### Por que sprite e não canvas

Um menu desenhado em canvas é a *foto* de um menu: nada nele recebe foco, é
lido em voz alta ou alcançado por Tab. Aqui cada glifo é um `<i>` com um
deslocamento de fundo, a corrida de glifos é `aria-hidden`, e o texto de
verdade fica no elemento que o navegador realmente respeita. O campo de nome é
um `<input>` de verdade, invisível mas focado e digitado; as letras do DOOM ao
lado são o reflexo dele, com o sublinhado piscante que o original usa pra
nome de save. É o único jeito de ter a aparência sem perder teclado de celular,
colar e autocompletar.

Acento não existe na fonte, então `foldToDoom` decompõe e descarta as marcas:
`Ç` vira `C`, `MUNIÇÃO` vira `MUNICAO`. Perder o acento é muito melhor que a
palavra perder a letra. O texto explicativo que sobrou — a dica do campo de
nome, o status da entrada — fica em fonte de sistema com acento e minúscula:
gritar a instrução em maiúscula sem acento é pior que quebrar o personagem por
duas linhas.

### A escala é inteira, sempre

Escala fracionária põe a borda do glifo entre pixels do aparelho e o contorno
duro vira pasta, que é a única coisa que essa fonte não sobrevive. Então
`fitScale` devolve o maior inteiro que cabe: o título desce 5, 4, 3 conforme a
tela aperta, e cada degrau é nítido.

Duas armadilhas aqui, as duas achadas na bancada:

- **Medir o pai errado.** O pai de um item de menu é um `<li>` que encolhe em
  volta do texto que já está nele, então medir isso realimentava a escala
  anterior na seguinte e todo rótulo colapsava pro menor tamanho numa passada
  só. E passo escondido mede zero, o que fazia o mesmo com todo rótulo de um
  passo que o jogador ainda não tinha alcançado. A medida vem da largura do
  passo, publicada em `--step-max` e lida de volta pelo código.
- **Uma escala por carta.** Ajustar cada nome sozinho deixava PISTOLA com o
  dobro do tamanho de ESPINGARDA DUPLA ao lado, o que lê como defeito e não
  como quatro cartas do mesmo tipo. É a maior escala que o nome mais longo
  aguenta, aplicada nas quatro.

### As cartas de arma

Isso **não** é do DOOM. O DOOM nunca deixou escolher arma antes da fase, você
achava no chão. Mas aqui são quatro e você carrega uma a partida inteira, então
a escolha tem que ser feita em algum lugar e tem que mostrar entre o quê. As
cartas são montadas com as peças do próprio DOOM: o sprite da arma pronta, a
fonte de console, e o slider do menu de opções.

As métricas saem da mesma tabela com que o servidor atira, em forma fechada e
não por sorteio: o DOOM mira cada chumbo com `(P_Random() - P_Random())`
escalado pela dispersão, e a diferença de dois uniformes é um triângulo com
pico no zero, então a fração que cai dentro de ±h tem fórmula.

| arma | dano a 5 m | tiro/s | alcance | pente |
| --- | --- | --- | --- | --- |
| pistola | 10 | 1,8 | 100% | 12 |
| espingarda | 55 | 0,8 | 46% | 8 |
| espingarda dupla | 92 | 0,6 | 28% | 2 |
| metralhadora | 10 | 8,8 | 100% | 50 |

Alcance é quanto da mordida de perto sobra aos dez metros. Uma bala guarda
tudo; vinte chumbos guardam um quarto.

O slider precisou ser olhado pra funcionar: o thermo do DOOM é uma **moldura
vermelha em volta de um canal preto**, com um botão **verde** correndo dentro.
A primeira versão preencheu esse canal de vermelho, o que pôs vermelho sobre
vermelho e fez toda barra parecer cheia — quatro armas que não se parecem em
nada lendo como se estivessem no máximo. O preenchimento é o verde do próprio
botão agora, e o botão saiu: quatro dessas são lidas lado a lado e comparadas,
e comparar quatro comprimentos é muito mais rápido que comparar quatro
posições de botão.

### O que a auditoria pegou

O menu é tela nova, então passou inteiro pelas Web Interface Guidelines:

- **Zoom estava travado no documento** (`user-scalable=no`). Existia pra um
  pinça perdida não arrastar a mira, o que é problema real — mas travava
  também o menu, que agora é uma tela de letras de 7 pixels que alguém pode
  precisar aumentar pra conseguir ler. A superfície de jogo mantém
  `touch-action: none`, que é onde o problema estava; o menu volta a permitir.
- O campo de nome tinha `id` e não tinha `name`.
- `aria-modal="true"` num overlay de ajuda sem prender o Tab: o anúncio era
  mentira, dois toques e você estava no link atrás dele, lendo uma tela que
  não dá pra ver. (Essa ajuda saiu depois, junto com a cópia da abertura; a
  armadilha fica anotada porque ela volta no próximo diálogo que eu abrir.)
- Faltava `touch-action: manipulation` nos botões novos.
- `outline: none` no input: o anel some porque o input é invisível, mas o
  substituto estava num tom de borda, que forced-colors apaga. Virou outline
  de verdade no campo desenhado.
- Acentos caídos na cópia em fonte de sistema, que podia carregá-los.

Contraste medido no fim: 5,96:1 no texto corrido, 12,32:1 nos links.

### O que não foi usado dos três repositórios

**wad-gfx** é a ferramenta certa para o problema e eu a descartei na primeira
leitura, achando que os PNGs soltos bastavam. Não bastaram. O
`tools/wad-extract.py` faz o mesmo trabalho em Python, porque é mais curto que
instalar uma toolchain Rust para ler um formato de 1993.

**DHTP** continua fora: não tem licença no repositório e é upscale em alta
resolução, o oposto do que esta identidade pede.

### Medir a arma: só a malha, nunca o esqueleto

`Box3.setFromObject` caminha o grafo inteiro, e num modelo riggado esse grafo
é quase todo osso — Object3D vazio espalhado bem além da geometria. Na 1911
isso dava uma caixa de 22,4 x 14,1 x **20,7** para uma arma de 3,2 de
espessura, com o centro oito unidades fora do metal.

Tudo depois depende desses dois números, então a arma ficava torta e quase
não respondia aos próprios controles de posição: o que estava sendo
posicionado era a caixa do esqueleto, não a arma. O sintoma na tela foi a
pistola cortada pela borda por mais que se mexesse no `screenX`.

A medição agora percorre só as malhas e une as caixas da geometria de cada
uma. Vale para qualquer modelo animado que entre depois.

### zFrac de rifle é BAIXO, não alto

O instinto erra aqui. `zFrac` puxa a arma na direção do jogador, então uma
arma longa com o 0,60 da Vector desliza quase inteira para trás do olho e o
que sobra na tela é só o cano — foi exatamente assim que o M4 e a escopeta
foram parar com 80% fora do quadro. Rifle quer 0,26 a 0,30.

## A arma

É uma **KRISS Vector .45**, CC0, de Rajil Jose Macatangay, do gun pack do 3D
Model Haven. Veio pronta para primeira pessoa pelo
[mini-cry](https://github.com/vvanghelue/mini-cry), um FPS de navegador open
source que documenta a procedência de cada asset que embarca em
`public/models/fp/CREDITS.md` — a cópia está em `assets-src/mini-cry/`.

Antes era uma Walther P38 do Poly Haven: fotorreal, CC0, e mesmo assim errada.
Pistola de serviço de 1940 com cabo de madeira lê como peça de museu. O que faz
uma arma parecer moderna é polímero preto, trilho, mira holográfica e silhueta
de linhas retas, e a Vector tem as quatro. Ela continua no repo como
`?gun=pistol`, junto de `?gun=rifle_m4` e `?gun=shotgun`.

1,2 MB, 17.541 triângulos, 6 draw calls. Das 14 texturas, 538 KB no total, o
upstream já tinha redimensionado tudo: duas em 1024 e o resto em 512 ou 256.
Não há gordura fácil ali, o resto é geometria.

A cadência que o jogo já tinha, `fireIntervalMs: 135`, são 7,4 tiros por
segundo — cadência de submetralhadora, não de pistola. A arma nova encaixa no
número melhor do que a antiga encaixava.

### O controle que faltava: deslizar pelo próprio eixo

Uma arma longa com coronha não cabe no mesmo enquadramento de uma pistola. Posta
no lugar da P38 ela ficava com a coronha pendurada para fora, de lado, parecendo
uma asa em vez de algo apoiado no ombro.

`dist` não resolve, e vale saber por quê: ele é invariante de escala. `halfH`
é proporcional a `dist`, e o tamanho do modelo é proporcional a `halfH`, então
metade da distância é exatamente metade do tamanho e a imagem é idêntica.

`VIEW.zFrac` é o controle que faltava: desliza a arma pelo próprio comprimento,
em fração dele. Com 0,60 a coronha sai pela borda inferior direita, que é onde
ela estaria se houvesse um ombro.

### O que esta arma não faz

A P38 vinha com ferrolho, cão, gatilho e carregador em nós separados, e o jogo
animava os quatro. A Vector é uma malha só, dividida por material e não por
peça, então o ciclo de ferrolho e a queda do carregador não têm o que mover.
O código já degrada sozinho — as animações são guardadas por `if (this.slide)`
e `if (this.magazine)` — então o tiro mantém a mola de recuo e o clarão, e a
recarga mantém a inclinação. Perdeu-se movimento de peça; ganhou-se a arma
certa. Trocar isso por uma arma de museu que mexe o ferrolho não é um bom
negócio.

### O próximo passo que não está aqui

O mesmo repo traz `arms_military.glb`: os braços do avatar `Military_Male_03`
da Microsoft Rocketbox, MIT, com manga arregaçada, antebraço nu e luva tática,
2.216 triângulos. Está guardado em `assets-src/mini-cry/`.

Mão segurando a arma é a assinatura visual de um FPS moderno, mais até que a
arma. Mas o modelo chega em pose de descanso, com a mão aberta, e os dedos têm
três juntas cada: fechar isso em volta de uma Vector é posar esqueleto na mão e
iterar olhando, não é copiar um arquivo. Ficou de fora desta rodada por
honestidade de prazo, não por falta de valor.

### Por que a arma não parecia colada e agora parece dentro da cena

Três coisas, todas mais baratas que polígono:

**Ambiente para refletir.** `RoomEnvironment` é um punhado de caixas
emissivas que o `PMREMGenerator` pré-filtra uma vez na partida. Custa ~15 ms
no boot e nada por quadro, e é o que faz metal parecer metal. Um HDRI daria
o mesmo em megabytes.

**Tonemapping ACES.** Reflexo especular de metal passa muito de branco;
cortar em `#ffffff` é metade do motivo de um objeto 3D parecer adesivo em
cima de uma foto. Só a arma passa pelo renderer — o vídeo é um `<video>`
atrás do canvas.

**Escurecer a liga.** O aço nu do P38 é quase branco, e com luz de ambiente
ele vira cromado: contra uma parede cinza média a arma inteira ficava no
mesmo valor do fundo. Um tint de `0.45, 0.47, 0.51` multiplicando o mapa de
cor devolve aço pavonado. Medido lendo o buffer da GPU com `readPixels`
contra `#8d8f86`, com o loop congelado e o mesmo ambiente nos dois lados:
luminância média da arma caiu de 84,7 para 55,5, e o
contraste contra a parede subiu de **2,28:1 para 3,60:1**.

**A luz da sala de verdade.** `client/src/ambient.js` espreme o quadro que o
detector já desenhou num canvas de 1×1 e lê quatro bytes. Dá a cor e o
brilho médio do que a câmera está vendo, e `World.relight()` move a
exposição e a cor das luzes com isso. Sala escura, arma escura; lâmpada
amarela, ferrolho amarelado. Só a área da imagem é amostrada, nunca as
barras pretas do letterbox, senão quanto mais retrato o celular mais escura
a leitura ficaria.

Duas armadilhas que custaram medição para achar:

**`material.envMapIntensity` é código morto aqui.** Quando um material não
tem `envMap` próprio e a cena tem `environment`, o renderer sobrescreve esse
uniform com `scene.environmentIntensity` todo quadro —
`three.module.js:19019`, a condição está lá escrita. Ajustar no material não
faz absolutamente nada; quem manda é o `World.relight()`.

**A exposição não pode ser dirigida pelo mesmo `lum` que dirige o
ambiente.** Os dois se multiplicam: parede branca dava 1,41 × 1,23 e
corredor escuro 0,64 × 0,62, uma oscilação de 4,4× puxada por uma variável
só. O efeito visível era o brilho da arma perseguir o brilho da parede, ou
seja, ela terminava no mesmo valor do que estivesse atrás. A exposição é a
curva de transferência da câmera e o vídeo embaixo já traz a
auto-exposição do celular, então ela fica fixa em 1 e só o
`environmentIntensity` segue a sala. Vale os 86% da luz que a arma recebe,
medido zerando as outras luzes e lendo os pixels.

## Legibilidade do HUD sobre vídeo

A regra que manda no resto: **nada que carrega número depende de sombra.**
Sombra escura sob texto claro some em parede branca, e era exatamente ali
que o número da vida sumia. Tudo que precisa ser lido mora numa placa
`rgba(10, 10, 10, .78)`, que sobre fundo branco resolve para ~`#404040` e
segura branco em cerca de 8,9:1 em qualquer lugar da sala.

A mira é a exceção, porque uma placa no meio da tela taparia o alvo: ela é
desenhada duas vezes, um contorno preto largo embaixo e o traço claro em
cima, via `<use>` no mesmo `<defs>`. Contorno duro funciona onde blur não
funciona.

Direção visual: `clickhouse` (preto quase puro, uma voltagem elétrica
gasta com parcimônia) cruzado com `spacex` (chrome mínimo sobre imagem).

O que saiu da tela de combate:

- a linha `pose/GPU 25Hz 13ms 60fps`, que era a coisa mais proeminente da
  tela sendo a menos acionável. Agora só aparece quando algo está ruim: sem
  leitura da câmera, ping acima de 180 ms ou menos de 24 fps. Em `?debug=1`
  volta sempre
- o placar quando você está sozinho

O que mudou de lugar, e por quê:

- **recarga foi para o outro polegar.** Empilhada em cima do gatilho, ela
  obrigava a largar o gatilho no momento de pânico. O polegar esquerdo não
  tinha função nenhuma desde que o joystick saiu, porque você anda com os
  pés
- **munição foi para a coluna da esquerda**, junto da recarga. Do lado
  direito ela caía em cima do punho da pistola, que ocupa uns 40% de baixo à
  direita
- **trocar de mão subiu.** Estava exatamente onde um polegar esquerdo
  descansa, e espelha o layout inteiro sem confirmação
- **o arco de dano foi para a borda da tela.** Estava a 168 px do centro,
  ou seja, em cima da janela por onde você procura a pessoa. Virou um
  gradiente cônico com máscara: girar um retângulo do tamanho da viewport
  deixa os cantos sem cobertura e joga parte da faixa para fora da tela em
  ângulos fora dos eixos, e coordenada polar não tem esse problema

### Um bug de fotossensibilidade, não um acabamento

`fireIntervalMs` é 135, então sob fogo contínuo você toma até 7,4 tiros por
segundo — e o flash vermelho de tela cheia disparava em todos. Isso põe um
flash de vermelho saturado, campo inteiro, bem dentro da faixa de risco de
3 a 60 Hz, cujo pico de sensibilidade fica entre 15 e 20 Hz. A WCAG 2.3.1
limita a três por segundo e trata vermelho saturado como caso à parte.

Conserto: período refratário de 450 ms (no máximo dois por segundo),
gradiente começando em 62% do raio em vez de 42% para sair dos dez graus
centrais, alpha no teto de .55, e o vermelho dessaturado de `#ff2030` para
`#c62230`. O arco de direção continua disparando em todo tiro, porque ele
não pisca o campo inteiro — nenhuma informação se perde.

### O que foi recusado

**Vida em 4 pips em vez de barra.** A ideia é boa e a conta não fecha:
`damage` é 25 em 100 de vida, mas `legMultiplier` é 0.6, então tiro na perna
tira 15 e a vida não tem quatro estados. Barra contínua mais o número.

**Caixa adaptativa com `backdrop-filter: blur(6px) contrast(.7)
brightness(.35)`**, que ficaria invisível em cena escura. Dá contraste
equivalente e custa duas camadas de blur a mais num celular que já roda
detecção de pose a 25 Hz. A placa de alpha fixo já entrega 8,9:1.

**Marcar o corpo detectado em produção**, com quatro cantos na bounding box.
Seria o feedback mais útil da lista, e foi pedido duas vezes para tirar os
quadrados da tela. A mira ficando amarela no alvo faz o mesmo trabalho sem
desenhar nada em cima da pessoa.

**Anel de 12 segmentos de munição em volta do gatilho.** Bom desenho, mas
reescreve um controle que funciona, e a placa já resolve.

**Alimentar o environment map com a própria câmera**, refazendo o PMREM a
2 Hz a partir de um equirect de 64×32 tirado do frame. Tecnicamente funciona
e seria o cue mais forte de "a arma está nesta sala", porque o reflexo
passaria a ter a cor e a direção de luz reais do lugar. Fica de fora porque
é o único item da lista que pode custar quadros num celular, e celular é
exatamente o que não dá para testar daqui. Todo o resto é de graça.

## Créditos

Arma principal: KRISS Vector de **Rajil Jose Macatangay**, do gun pack do 3D
Model Haven ([arquivo](https://archive.org/details/gun_models.7z)), CC0.
Arma alternativa `?gun=pistol`:
[service_pistol](https://polyhaven.com/a/service_pistol) de **Mateusz Sadek**,
Poly Haven, CC0.
Arma alternativa `?gun=shotgun`: Mossberg 500 de **Rajil Jose Macatangay**,
3D Model Haven, CC0.
Arma alternativa `?gun=rifle_m4`:
["M4A1"](https://sketchfab.com/3d-models/m4a1-33107f38b23c45cc8103768c0e961cdf)
de **[TORI106](https://sketchfab.com/TORI106)**, licenciada
[CC-BY 4.0](http://creativecommons.org/licenses/by/4.0/) — esta exige
atribuição, as outras não.
Os GLBs vieram prontos para primeira pessoa do
[mini-cry](https://github.com/vvanghelue/mini-cry); `assets-src/mini-cry/CREDITS-upstream.md`
guarda a tabela de procedência original.
Detecção: [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe)
com PoseLandmarker lite, Apache 2.0.

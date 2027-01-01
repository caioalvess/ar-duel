# PXL DUEL

A sua sala vira o campo de batalha, pela câmera do celular. São dois modos:

- **Duelo**, de 2 a 8 pessoas no mesmo lugar, andando com os próprios pés e
  atirando umas nas outras.
- **Invasão**, sozinho ou em dupla, com hordas de monstros do DOOM saindo de um portal na sua
  parede. Começa de pistola, e as armas melhores vêm conforme você avança.

Sem login, sem instalar, e sem nada para imprimir, vestir ou configurar.

## Como jogar

```
npm install
npm run dev
```

O terminal mostra um QR code e um link HTTPS. A tela de início já é o jogo: você
escolhe o modo atirando nele. No duelo, e na invasão em dupla, aparece um código na
tela; os outros apontam a câmera para ele e caem na mesma sala.

O link precisa ser HTTPS: navegador de celular não libera câmera nem sensores
em HTTP. É para isso que serve o túnel. Pelo Wi-Fi, o certificado é o do
`local-ip.sh`, que vale para qualquer endereço de rede de casa e que o celular já
aceita. A chave dele é pública, então não serve para nada que tenha segredo.

O computador é o servidor: se ele suspender, e fechar a tampa suspende, o jogo cai
para todo mundo.

| comando | para quê |
| --- | --- |
| `npm run dev` | servidor + túnel HTTPS público (o normal) |
| `npm run lan` | HTTPS pelo Wi-Fi de casa, com QR no terminal. É o de menos atraso, e só abre para quem está no mesmo Wi-Fi |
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

### Quem está na mira, e se está jogando

A câmera sabe que há alguém na mira, não sabe quem. Adivinhar no meio da partida
demorava e errava: num duelo em família, alguns tiros em quem estava de fora
tiravam vida de quem jogava. Então o jogo pergunta antes, uma vez, e dali em diante
sabe.

**A gravação.** Todo mundo entra, e cada celular mostra um nome: `Aponte para Pai`.
Dois segundos com a pessoa na mira e ela está gravada. Com dois, um aponta para o
outro. Com mais gente é uma roda: cada celular grava uma pessoa só, todos ao mesmo
tempo, e o servidor passa adiante. Aí conta 3, 2, 1 e começa para todos juntos.

Quem chega primeiro espera de arma na mão (`early`, em `main.js`): atira, recarrega e
mira, e nada disso vai para o servidor. O leitor fica desligado até alguém entrar.

O que se grava é a pessoa inteira, e não a cor da roupa: cabelo, corpo, roupa e
sapato viram 512 números, por uma rede pequena que faz só isso (`who.tflite`, a
OSNet x0.25, meio megabyte). O rosto não é procurado, e nenhuma foto sai do aparelho.
Serve de costas também: a mesma pessoa de frente e de costas se parece 0,74, de
costas nas duas 0,79, e duas pessoas diferentes 0,47.

Junto vai a altura, medida pela inclinação do celular. Ela só fala contra: uma
criança com a roupa do pai não é o pai.

- **Quem sai e volta** continua gravado enquanto a sala existir.
- **Parecidos demais** o jogo avisa antes de começar, e diz quem.
- **Alguém de fora?** é um botão, na contagem e na pausa: aponta uma vez para quem
  está por ali e não joga, e essa pessoa deixa de contar.
- **Quem chega com a partida andando** entra direto, e é gravado na primeira vez que
  alguém mira nele.
- **Pular** deixa alguém sem gravação. Vale para essa pessoa o que valia antes, os
  sinais daqui de baixo.

Os sinais que já existiam continuam, e agora só desempatam (`client/src/who.js`):

- **o braço.** Quem joga segura o celular na frente do corpo (`armsOf`, em `body.js`).
- **o lado.** Cada celular diz ao servidor para onde aponta, e os outros comparam com
  o corpo que veem (`turned`, em `body.js`, erra uns 9 graus).
- **o lugar.** Ninguém está em dois lugares, e quem não joga continua não jogando
  quando some da câmera por um instante.
- **a cor da camisa e da calça**, só para quem não foi gravado.

**O que a primeira partida em família mostrou**, em 31/12/2026: de 238 tiros com
alguém na mira, 118 não contaram, e muitos eram bons. Três causas, três consertos:

- **Contra a luz** a pessoa vira sombra, e a rede não conhece sombra. Quando ela está
  escura assim, o recorte é clareado antes de ser lido (`develop`, no worker). Em
  fotos com o sol atrás, reconhecer a pessoa certa foi de 56% para 86%.
- **De perto** os pés saem da imagem, e a comparação continuava usando a última vez que
  a pessoa foi vista inteira, mesmo que tivesse sido um borrão. Agora vale sempre a
  mais recente, e uma olhada só não basta para dizer que não é ela.
- **De braço erguido e virada para onde o celular dela aponta**, a aparência sozinha não
  a põe mais para fora (`who.aiming`). Onze tiros daquela partida teriam contado.

O preço é pequeno com dois jogadores (alguém de fora que conta: de 9,1% para 9,4%) e
maior com cinco (de 21% para 31%), quase sempre com essa pessoa de celular na mão. O
`Alguém de fora?` resolve.

**Na dúvida, o tiro conta.** O servidor só confere se o jogador citado está na
partida e de pé.

Quem não joga também não é transparente. Com a mira em cima dessa pessoa, a bala
para nela: não pega no adversário que está atrás, nem naquele de quem a mira acabou
de sair (`strangerAt`, em `hitbox.js`).

Os números em `CONFIG.who` saíram de 173 pessoas filmadas, lidas pelo leitor do jogo, e
de duelos simulados bala por bala com elas (`_mira_chamada.js`):

| | sem gravar | gravado |
| --- | --- | --- |
| 2 jogadores: tiro certo que conta | 96% | 98% |
| 3 jogadores | 95% | 99% |
| 5 jogadores | 89% | 97% |
| tiro em alguém de fora que conta, no começo da partida | 30% | 11% |
| o mesmo, com essa pessoa gravada como de fora | | 1 a 2% |

O que ainda escapa: alguém de fora que ninguém gravou, de celular erguido ou vestido
parecido (é para isso o `Alguém de fora?`), tirar
ou pôr um casaco no meio, e sair do sol forte para o escuro. Dois jogadores sem
camisa e com o mesmo short não foram medidos, porque não há foto disso no conjunto;
o mais perto são pares de roupa igual, que a cor sozinha acerta em 60% e a rede em 94%.

A bússola responde pelo **alto do celular**. Em pé isso é para onde a câmera
olha; deitado é um quarto de volta para o lado, e é preciso somar o giro da tela
(`look.heading`). Sem isso, três pessoas na sala tinham três nortes. Ela também
pula, então quem gira é o giroscópio, e ela só puxa o rumo devagar (`_findNorth`).

### A mira

O DOOM de 1993 não tem mira. Os ports que acrescentam uma usam o "+" da
fonte do próprio jogo, `STCFN043`, e é ele aqui. Ela é desenhada no mesmo
canvas da arma, a partir do mesmo centro, então as duas não têm como
discordar sobre onde é o meio. Nas espingardas entram dois colchetes, onde cai
metade dos chumbos.

Clara com uma linha escura em volta quando não há ninguém sob ela. Com alguém ali
ela fica laranja, fecha um pouco e ganha um ponto no meio. É o único aviso que o
jogo dá: nada é desenhado em cima da pessoa, e nada muda no que a câmera mostra.
Esmaece quando a arma não pode atirar.

E não pisca. Isso custou três coisas:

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

Esta trava não olha quem é a pessoa. TV ligada com gente, pôster grande ou espelho
são gente para o modelo, e quem separa os jogadores do resto é o `who.js`.

### Custo

O primeiro acesso baixa cerca de **7,5 MB** comprimidos (runtime de visão e os dois
modelos), e depois fica em cache. O servidor comprime com gzip ao servir; sem
isso seriam 18 MB.

A análise roda num worker, então o gatilho não espera por ela: quando você
aperta, a leitura mais recente já está pronta. Uma leitura mais velha que 260 ms
não vale como tiro — se você girar muito rápido e atirar no mesmo instante, o
jogo prefere não acertar a acertar errado.

**Ler é o que esquenta o celular, e celular quente é celular lento.** Num duelo
de verdade, em 29/12/2026, um iPhone segurou 60 quadros por segundo durante uns
três minutos, caiu para 45 e chegou a 20. Por isso o leitor:

- tem um orçamento: uns 22% do tempo do aparelho (`vision.duty`; eram 30%, e o iPhone
  mais rápido lia 11 vezes por segundo sem ganhar nada). Leitura que
  demora mais é seguida de um descanso maior, então duas pessoas na sala ou um
  celular já quente não fazem ele trabalhar mais. Dá umas 8 leituras por
  segundo com alguém na imagem, e entre uma e outra quem carrega a mira é o giroscópio. No mesmo filme,
  com o atraso do iPhone, com 16 ou 11 por segundo a mira fica travada na pessoa a
  mesma fração do tempo;
- num duelo de dois, procura **uma** pessoa e não duas. Procurando duas e achando
  uma, ele varre o quadro inteiro de novo a cada leitura: 10,2 ms contra 5,2;
- com ninguém na imagem há 0,8 s, lê 7 vezes por segundo em vez de 15. É o que
  acontece na maior parte de um duelo: gente escondida e gente procurando;
- descansa quando não serve para nada: com você caído, com todos os adversários
  caídos, no menu e com a página escondida.

Medido num iPhone em 30/12/2026: 23 ms por leitura procurando uma pessoa e uns 40
procurando duas. A 12 leituras por segundo procurando duas eram uns 525 ms de cada
segundo. No teste com esses mesmos tempos, hoje são 250 com uma e 330 com duas.

**A primeira leitura não é como as outras.** Carregar o modelo leva um ou dois
segundos. Prepará-lo no chip gráfico, num iPhone que nunca tinha aberto o jogo,
levou dezoito, e isso só acontecia na primeira leitura, já dentro da partida:
dezoito segundos atirando em alguém que não dava para acertar. Agora o worker
ensaia na sala, antes de dizer que está pronto. Primeiro com uma pessoa
desenhada em treze traços, porque metade do modelo só trabalha quando há alguém,
e depois com ninguém. Quem apertar antes disso espera na porta, e não no meio do
duelo. Se o leitor não ligar, a porta diz.

**Procurar uma pessoa só tem uma armadilha: quem está no sofá.** O modelo segura
a primeira que acha e não larga, e aí o outro jogador podia passar do lado dela a
noite toda sem levar um tiro. Por isso, a cada segundo, ele olha uma vez com
aquela pessoa pintada de preto (`_glance` em `people.js`). Se aparecer mais
alguém, procura duas, e volta a procurar uma quando passam 8 segundos sem duas na
imagem. Nunca faz isso com a mira em cima ou perto de quem ele já tem, a não ser
que essa pessoa não esteja jogando, e meio segundo depois de um tiro no vazio ele espia de novo. No
teste com um curioso no canto e o adversário entrando, achou em 41 e 853 ms.

## Até onde o tiro vai

No duelo a arma alcança **8 metros**, e mirando alcança tantas vezes mais quanto o
zoom da câmera amplia: com 2,4x, uns 19. É regra do jogo (`vision.reachM`), igual
para todo mundo. Antes era o que o leitor conseguisse achar: firme até 7 metros,
sorte a 8. Quem atira em alguém além disso lê "Longe demais", e se a câmera tem
zoom, "Longe demais: aproxime a mira".

Para os 8 metros serem firmes, o leitor olha de dois jeitos (`_nearer` em
`people.js`). Ele recebe 320 pontos de lado seja do que for: do quadro inteiro, ou
só do quadrado do meio, onde tudo fica quase duas vezes maior e onde está a mira.
Sem ninguém na mira ele alterna, e segue a pessoa na imagem em que ela apareceu.
Não lê mais vezes por isso. Com alguém por perto fora da mira, olha o meio a cada
meio segundo com essa pessoa pintada de preto, porque ao lado de alguém perto o
modelo não acha quem está a 8 metros.

A distância sai da altura e dos ombros, e vale a menor das duas (`nearestOf` em
`hitbox.js`): quem se agacha ou fica atrás de um muro fica baixo, não longe. Ela
supõe uma lente comum, então de um celular para outro os 8 metros variam perto de
um metro.

Medido com cinco pessoas recortadas de foto na sala, no jogo inteiro:

| | trava | não trava |
| --- | --- | --- |
| sem mirar | 8 m, 5 de 5, em pé e deitado | 9,5 m, 1 de 5; 10 m, nenhuma |
| mirando, 2,4x | 19 m, 5 de 5 | 23 m, 2 de 5 |
| só da cintura para cima | 6 m, 5 de 5 | 7,5 m, 1 de 5 |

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
cai no duelo vê o próprio sangue descer pela tela, com o nome de quem derrubou e
os segundos que faltam. Ele desce num passo constante, então o quanto ainda dá
para ver da sala é o quanto falta (`client/src/curtain.js`, que é o `wipe_doMelt`
do DOOM levando sangue em vez da fase).

O que desce é uma figura, como no original: a textura `BFALL1`, que é a cachoeira
de sangue das fases do inferno, nas três tintas da interface, e o `STFDEAD0`, a
cara da barra de status no dia em que você morre. A figura é uma só, então o rosto
aparece conforme o sangue passa por ele e derrete junto quando você volta. As duas
saem do WAD com `python tools/wad-extract.py freedoom2.wad saida/ BFALL1 STFDEAD0`.

Quando chega embaixo, **a tela inteira é o botão**: tocou, voltou, ali mesmo, com
2 s de proteção. Quem não toca não volta, e o servidor recusa toque adiantado. O
tempo é `player.respawnMs` em `shared/config.js`, hoje 5 s.

Na invasão, sozinho, quem cai acabou, e a tela mostra até que onda chegou. Em dupla
quem cai volta com 50 de vida se o outro limpar a onda.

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
saía da tela antes do segundo quadro.

Ele já foi desenhado em coordenada de tela, com os pés do alvo como chão, e era
isso que o deixava parado no ar: o celular virava e o borrifo vinha junto, a mais
de cem pixels de quem tinha sangrado. Hoje cada gota é um ponto da sala, em
metros, solto onde o tiro pegou (`outThere`, em `main.js`: a mira mais a distância
de quem estava nela) e projetado de novo a cada quadro. O chão é o `y = 0` dela.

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
- tocar em qualquer lugar: atira. Segurando, atira em rajada
- botão da mira: aproxima com o zoom da câmera, traz a arma até a altura do olho
  e fecha o cone. É alternância, não segurar
- botão de seta: recarrega. Pente vazio recarrega sozinho. Com a dupla e a
  motosserra ele some, porque não há nada para recarregar à mão
- pausa, no alto à direita: continuar, trocar de mão (para canhoto, fica salvo) e
  sair. Na invasão os monstros param; no duelo não tem como parar os outros, e a
  tela avisa
- caiu no duelo: espera a contagem e toca na tela

Celular sem giroscópio mira arrastando o dedo, e ganha um botão `Fogo`.

No PC também roda, para depurar: clique captura o mouse, clique atira, R
recarrega, Shift mira.

## Arquitetura

```
shared/      config, protocolo e contas, usados pelos dois lados sem duplicar número
  bestiary.js          os monstros como dado: vida, passo, ataque, e o que cada um joga
  brains.js            o que cada monstro faz, sem desenhar nada
  flight.js            a conta de quem se joga em cima de você, e de quem é empurrado
  hordes.js            quem vem em cada onda, e com que arma você recebe
server/      HTTP estático + WebSocket na mesma porta
  hall.js              o que toda sala tem: lugares, nomes, quem caiu da rede
  room.js              o duelo: vida, munição e placar
  squad.js             a invasão em dupla: marcar o portal, ondas, quem cai e quem volta
  den.js               os monstros dela
client/      ESM nativo, sem bundler — salvou, recarregou, pronto
  detector.worker.js   detecção de pessoa, fora do thread de render
  people.js            recorta o quadro e conversa com o worker
  scan.js              a gravação de uma pessoa, antes da partida
  who.js               qual dos jogadores é quem está na mira, ou nenhum
  hitbox.js            caixa da pessoa -> zona atingida
  arsenal.js           as oito armas como dado: quadros, tics, sons, recarga
  doom-weapon.js       a arma na tela: máquina de estados e composição
  crosshair.js         a mira, no mesmo canvas da arma
  view.js              quanto da página está à mostra, e onde fica a mira
  bolts.js             o que sai voando: plasma, foguete e a bola da BFG, e como estoura
  flow.js              o que vem depois do que: início, arma, sala, gravação, partida, fim
  saved.js             o que o celular lembra: nome, arma e mão
  screens.js           essas telas
  cast.js              quem está na tela de início, e a luta dos três soldados
  fullscreen.js        o jogo sem as barras do navegador, onde dá
  hud.js               o que aparece durante a partida, por modo
  ink.js               as cores da interface, e como cada figura é vestida
  room.js              a sala ao entardecer que fica atrás dos menus
  portal.js            por onde os monstros entram
  monsters.js          os monstros na tela
  puppets.js           os mesmos, quando quem manda neles é o servidor
  curtain.js           o seu sangue, e a contagem para voltar
tools/       dev.mjs sobe servidor + túnel + QR
             check-arsenal.mjs confere arma, servidor, sprite e som
```

**Quem decide o acerto é o servidor.** O celular do atirador só informa que
havia alguém na mira e em que parte; o servidor confere cadência, munição,
alvo vivo e invulnerabilidade de respawn antes de tirar vida de alguém.

**Sem posições na rede, no duelo.** Não há snapshot de posição, interpolação nem
compensação de lag — a câmera já sabe onde todo mundo está. O que trafega é
vida, munição, placar e os acertos.

**Quem cai da rede volta com o placar.** Responder uma mensagem derruba a linha
de um iPhone em uns dez segundos, e sair do Wi-Fi também. O servidor dá a cada
celular uma chave só dele, que dura enquanto a aba existir, mesmo recarregando a
página. Quem abre a linha com ela em até dois minutos (`player.keepMs`) recebe o
placar que tinha, com vida cheia e a proteção de quem acabou de entrar. Sair pelo
botão é sair: aí o placar acaba.

A chave também tira da sala a versão antiga de quem voltou. O servidor leva até
dezesseis segundos para notar que uma linha morreu, e até lá a mesma pessoa
estava duas vezes na partida. Uma delas não era ninguém, e levava tiro que era da
outra.

Linha cortada nem sempre avisa: fora do Wi-Fi ela só fica muda. Com três segundos
sem o servidor falar a tela diz `Sem conexão`, e com oito o celular abre outra.

### Desempenho

O que o celular redesenha à toa também esquenta. Medido em 30/12/2026, antes e
depois, em milissegundos de trabalho por segundo de jogo:

| | antes | depois |
| --- | --- | --- |
| menu | 86 | 12 |
| invasão, entre uma onda e outra | 165 | 44 |
| invasão, lutando | 1855 | 1178 |
| duelo, fora o leitor | 108 | 52 |
| leitor, uma pessoa na imagem | 161 | 91 |
| leitor, ninguém na imagem | 94 | 47 |

Foi no PC: o leitor na placa de vídeo, e o resto desenhado pelo processador, onde o
tempo é quantos pontos foram mexidos. Vale a proporção e não o número, e quanto isso
esfria o iPhone só o iPhone diz. O que mudou:

- **A arma só é pintada quando muda.** Eram 60 vezes por segundo no mesmo lugar.
  `sheet.js` anota os traços do quadro e compara com os que já estão na tela, então
  ninguém precisa lembrar de avisar que algo mudou.
- **Camada vazia sai da tela.** A 3D no duelo e entre as ondas, a do sangue quando
  está seca. Juntar uma camada vazia com a câmera custa o mesmo que uma cheia.
- **A 3D vai a 30 por segundo com o celular parado e nada chegando em você**, que é
  o ritmo da câmera. Virou o celular ou a bola entrou nos últimos dois metros,
  volta a 60.
- **Celular quente fica nos 30.** Página nenhuma sabe a temperatura, mas sabe que os
  quadros atrasam: quatro segundos abaixo de 54 e vale até o fim da partida.
  Repassado nas partidas gravadas, só ligaria nas que engasgaram.
- **Em tela de três pontos por pixel, a 3D usa metade deles.** Dá exatamente dois
  por dois, então a borda continua borda. Ampliado lado a lado não se vê diferença.

- A detecção roda num **Web Worker**, e é um worker clássico de propósito: o
  MediaPipe carrega o WebAssembly com `importScripts`, que não existe dentro de
  um module worker e falha lá com "ModuleFactory not set".
- **O canvas do MediaPipe é entregue, nunca escolhido por ele.** Sem um, ele decide
  pelo nome do navegador: no iPhone só confia no Safari 17 em diante, e no Chrome, no
  Firefox e no app do Google procura um `document`, que não existe num worker. O
  leitor não ligava, e recarregar dava sempre no mesmo.
- O quadro vai como `ImageBitmap` transferível, que é um handle de GPU e não
  uma cópia de pixels. O loop de render nunca espera pela detecção.
- O quadro inteiro vai ao modelo, com faixas pretas completando o quadrado.
  Recortar o meio jogava fora 44% da altura com o celular em pé, e quem estava
  perto perdia a cabeça e os pés.
- A câmera em 1080p é só nitidez: o leitor recebe 320 pontos de lado de qualquer
  jeito. `?cam=720` pede a menor, para sentir no aparelho quanto ela esquenta.
- **Aberto pelo ícone, o iPhone entrega a página mais curta que a tela** pela altura do
  relógio: 797 de 844, e no que sobra embaixo pinta o fundo da página. Ali não dá para
  desenhar nada. Ele só libera o resto para uma página que peça `100vh` no `html` e no
  `body` já na abertura; `100%` e `dvh` não contam. O `view.js` vê a janela crescer e
  leva tudo junto. Quem descobriu foi [este relato](https://livingsparks10.github.io/ios-pwa-status-bar-gap/).
- Nos menus a câmera continua ligada de propósito. No iPhone, um minuto com ela
  desligada e o Safari pede permissão de novo. Mas vai devagar: 20 segundos sem
  servir para nada, no menu ou esperando alguém com o celular parado, e ela cai de 30
  para 10 imagens por segundo (`ease`, em `feed.js`). Qualquer uso traz de volta. Na
  partida de 31/12 um celular ficou cinco minutos assim antes do primeiro duelo.
- A câmera é um `<video>` atrás de um canvas transparente. Jogar o vídeo numa
  textura do three.js custaria um upload por frame.
- Os sensores não fazem conta no evento: guardam o ângulo cru, e o quaternion é
  remontado uma vez por frame com o valor mais fresco.

### Sair do Safari e voltar

O iPhone toma de volta a parte gráfica de uma página que ninguém está olhando, e
não avisa. Medido no aparelho, em 29/12/2026, depois de treze minutos em outro
app, voltaram três coisas quebradas:

- **O leitor de pessoas morria.** A imagem chegava vazia no worker, ele tropeçava
  nela e a mira não achava mais ninguém até recarregar a página. Agora imagem
  vazia é pulada, e quando a parte gráfica se perde o leitor começa de novo, com
  modelo e tudo. Dois segundos, com o aviso de sempre.
- **A câmera voltava em 144x192.** O iOS devolve a câmera sem as configurações.
  `feed.sharpen()` pede de novo quando a imagem encolhe para menos de um quarto.
- **Desenho guardado em canvas voltava apagado**, e aqui a arma, os monstros e os
  menus inteiros são isso. Cada um diz a `keep()` como se refaz, a partir de algo
  que não está num canvas.

Para provar sem o aparelho: `bancada-visual/_mira_volta.js` apaga tudo, derruba o
WebGL e encolhe a câmera de propósito, e compara a tela de antes com a de depois.

### Um duelo sem ter com quem

A bancada joga sozinha, com dois navegadores no chip gráfico de verdade, uma
pessoa filmada na câmera de cada um e o leitor de verdade olhando para ela:

| script, em `bancada-visual` | o que prova |
| --- | --- |
| `_mira_dois.js` | um duelo inteiro: entrar, travar a mira, derrubar, renascer, os dois atirando juntos |
| `_mira_queda.js linha` e `tela` | linha cortada, linha muda, página recarregada, menu e saída no meio |
| `_mira_leitor.js` | quanto o leitor trabalha, quando descansa e o que diz quando emudece |
| `_mira_trava.js` | se ler menos vezes custa alguma coisa à mira |
| `_mira_quem.js` | tiro de verdade em gente 3D: o adversário e gente de fora, com a bússola certa ou torta |
| `_mira_chama_tela.js` | a tela da gravação em todos os estados e tamanhos, com oito nomes |
| `_mira_chama_dois.js` | dois navegadores que se enxergam gravando um ao outro |
| `_mira_espera.js` e `_mira_espera_tela.js` | esperar de arma na mão: o que funciona, o que não vai para o servidor, e se cabe |
| `_mira_menu_vivo.js` | a tela de início se mexendo, em sete telas: o que muda, quanto custa, e os prints |
| `_mira_luta.js` | a luta dos soldados quadro a quadro, no motor do Safari, e parada com "reduzir movimento" |
| `_mira_escolha.js` e `_mira_escolha_wk.js` | a escolha de arma em nove telas, e no motor do Safari: se cabe sem rolar, folga em volta de cada figura |
| `_mira_previa.js` | o tiro de experiência na tela de escolha, quadro a quadro |
| `_mira_hordas.js novato`, `medio` ou `bom` | dezenas de invasões inteiras jogadas em segundos por alguém inventado: até que onda chega, quanto dura e quanta vida custa cada uma |
| `_mira_saque.js` | as 13 primeiras ondas: o kit médico, a troca de arma, a tela de fim e o recomeço |
| `_mira_dupla.js` | dois navegadores jogando a invasão juntos, do convite ao fim |
| `_mira_dupla_srv.mjs` | as regras da dupla no servidor: terceira pessoa, volta, pausa, desistência, lixo na linha |
| `_mira_dupla_rede.js 60 40` | a dupla num Wi-Fi ruim: tranco, soco, desvio, linha que cai |
| `_mira_dupla_armas.js` | se a arma sobe nos dois juntos, e o kit |
| `_mira_dupla_telas.js` e `_mira_party.js` | as telas da dupla e a de escolher, em todos os tamanhos, com o nome mais largo que existe |
| `_mira_dupla_sim.mjs medio,medio` | dezenas de invasões em dupla em segundos, para acertar a dificuldade |
| `_mira_soco_maos.js` e `_mira_soco_filme.js` | se sobra arma na tela com o punho nela, nas oito, parada, atirando, carregando e na mira; e o soco quadro a quadro |
| `_mira_empurra.js` e `_mira_soco_tela.js` | o soco na invasão com dedos de verdade, e a tecla dele em todas as telas, nas duas mãos e sem giroscópio |
| `_mira_soco_duelo.js` e `_mira_soco_srv.mjs` | o soco no duelo: na tela, e as regras direto no código do servidor |
| `_mira_pve_area.js` e `_mira_oito.js` | foguete e BFG nos monstros, e as oito armas com o botão de verdade |
| `_mira_duelo_area.js` e `_mira_dois_area.js` | foguete e BFG num duelo de três, e entre dois navegadores que se enxergam |
| `_mira_area.mjs` | as regras da explosão direto no código do servidor: quem leva, quanto e quando |
| `_mira_cantos.js` | pausar, esperar o duelo e chegar alguém, com a BFG carregando |
| `_mira_igual.js` | se as armas antigas continuam no mesmo lugar da versão que está no ar, quadro a quadro |
| `_mira_icone.js` | a janela que cresce depois de aberta pelo ícone, em seis telas, e se tudo chega embaixo |
| `_mira_economia.js` | a câmera que vai devagar, volta, e a que se recusa |
| `_mira_luz.js` e `_mira_chega.js` | reconhecer contra a luz, e quem vem de longe para perto |
| `_mira_chamada_srv.mjs` | quem grava quem, com gente chegando, saindo e caindo no meio |
| `_mira_chamada.js` | duelos simulados com gente de verdade gravada, e quem conta no tiro |
| `_mira_juiz.js` e `_mira_tres.js` | milhares de duelos simulados: quantas vezes o `who.js` acerta |
| `_mira_tiros.js` | bala por bala, num duelo com mais alguém na sala |
| `_mira_costas.js` | o pego de surpresa, de costas, sem nada aprendido ainda |
| `_mira_custo.js` | quanto custa saber quem é quem |
| `_mira_norte.js` | para onde cada celular diz que aponta, em pé e deitado |
| `_mira_alcance.js` e `_mira_longe.js` | até que distância a mira trava, e com alguém passando do lado |
| `_mira_porta.js` | a espera na porta: leitor lento, leitor que falha, desistir no meio |
| `_mira_servidor.mjs` | as regras, direto no código do servidor e com o relógio na mão |

## Onde mexer

| arquivo | o que ajustar |
| --- | --- |
| `shared/config.js` | dano, cadência, pente, vida, respawn, e a seção `vision` |
| `vision.reachM` | até onde o tiro vai no duelo, em metros, sem mirar |
| `vision.minHeightPx` | altura mínima na tela para um corpo valer como alvo |
| `vision.aimPadFrac` | folga da mira, em fração do lado curto da tela |
| `vision.maxAgeMs` | quão velha uma leitura pode estar e ainda valer um tiro |
| `client/src/hitbox.js` | onde ficam cabeça, tronco e pernas dentro da caixa |
| `shared/config.js`, `call` | quantas olhadas fazem uma gravação, a contagem e o quanto é parecido demais |
| `shared/config.js`, `who` | quanto pesa cada sinal de que a pessoa na mira está jogando |
| `shared/config.js` → `weapons` | os tics, o pente e o chumbo de cada arma, direto do `info.c` |
| `shared/hordes.js` | quem vem em cada onda, em que levas, em que onda chega cada arma, e quanto a mais vem em dupla (`EACH_MORE`) |
| `shared/config.js`, `squad` | quantos cabem na invasão junto, a que distância do portal e a que ângulo um do outro, e com quanta vida se volta |
| `shared/bestiary.js` | de onde cada monstro ataca (`hold`), quantos tiros por rajada (`shots`) e o descanso entre elas (`again`) |
| `shared/bestiary.js`, `KINDS` | velocidade, pontaria e dano do que eles jogam |
| `client/src/steps.js` | quanto vale o seu passo |
| `client/src/arsenal.js` | `DOOM_WEAPONS`: quadros, tics, clarões, sons, recarga e o eixo do cano. Depois de mexer, `npm run check` |
| `client/src/view.js` | o pedaço da página que está à mostra, a única medida de tela do jogo, e a altura da mira deitado (`EYE_WIDE`) |
| `client/src/doom-weapon.js` | tamanho da arma em pé (`UPRIGHT_ZOOM`), folga entre ela e a mira deitado (`HIP_GAP`) e mirando (`SIGHT_GAP`), balanço |
| `tools/wad-extract.py` | tira sprite do WAD **com os offsets**, que é o que faz tudo encaixar |
| `tools/wad-sfx.py` | converte som do WAD (formato DMX) pra WAV, sem os cliques |
| `client/src/ink.js` e o `:root` do `styles.css` | as cores. As regras estão no `DESIGN.md` |
| `client/src/flow.js` | a ordem das telas |
| `client/src/fullscreen.js` | o botão "Jogue em tela cheia" e qual primeiro passo o tutorial mostra em cada navegador |
| `tools/make-icon.py` | redesenha o ícone nos dois formatos |
| `client/src/audio.js` | sons, todos sintetizados, e o volume |

Ver o que a câmera está enxergando: `?debug=1` na URL desenha uma caixa em
volta de cada pessoa detectada. Fica desligado no jogo porque a mira já muda
de cor quando há alguém sob ela, e a caixa só atrapalharia a visão da pessoa
em quem você está mirando.

Trocar a arma na hora: `?gun=plasma` na URL, com qualquer chave da tabela
abaixo.

Se a imagem inteira tremer (e não só a arma), é o sensor do aparelho:

```js
game.look.smoothing = 0.35   // 0 = cru, responde na hora
```

## Oito armas, e a escolha fica salva

A lista vive em `DOOM_WEAPONS`, em `client/src/arsenal.js`, e a tela de escolha se
monta a partir dela, na ordem de `WEAPON_KEYS`, em `stats.js`. A escolha vai para o
`localStorage`. `?gun=NOME` na URL ganha da escolha salva, senão um link que nomeia
arma carrega calado o que o celular escolheu da última vez.

| chave | arma | tipo | dano |
| --- | --- | --- | --- |
| `pistol` | pistola | hitscan | 5 a 15 |
| `shotgun` | espingarda | hitscan, 7 chumbos | 5 a 15 cada |
| `ssg` | espingarda dupla | hitscan, 20 chumbos | 5 a 15 cada |
| `chaingun` | metralhadora | hitscan | 5 a 15 |
| `rocket` | lança-foguetes | projétil que explode | 20 a 160, mais 128 da explosão |
| `plasma` | rifle de plasma | projétil, dá para ver voando | 5 a 40 |
| `bfg` | BFG 9000 | carrega, solta uma bola e varre a frente | 100 a 800, e a varredura |
| `chainsaw` | motosserra | corpo a corpo | 2 a 20 |

O DOOM tem nove. A que falta é o soco, que aqui não é arma da lista: é uma tecla.

### O soco

`client/src/fist.js`, com a tabela em `FIST` (`arsenal.js`) e os números em
`CONFIG.punch`. A arma sai da tela, o braço vem da direita, bate e sai, e a arma volta: 22
tics, 630 ms, com o golpe no sétimo. É o `A_Punch` do DOOM, de 2 a 20.

- Uma coisa de cada vez: nunca há braço e arma juntos, ou seriam três mãos. Quanto a arma
  desce sai do quadro que ela está mostrando (`height`, em `doom-weapon.js`), porque o da mão
  na telha da espingarda tem o dobro da altura do dela parada. `_mira_soco_maos.js` mede.

- Quem está com o dedo no gatilho não precisa soltar: o tiro para e continua sozinho.
- A recarga segue por baixo do soco. Só a BFG carregando sai antes, para não perder o tiro.
- A tecla fica laranja quando tem alguém ao alcance.
- **Na invasão ele empurra.** Tudo que está a até 2,7 m e na sua frente leva o dano e voa
  uns 3 m para trás, de uma vez só.
- **No duelo é só dano**, até 1,8 m, em quem está na mira. Quem decide é o servidor
  (`onPunch`), com relógio próprio: o soco não atrasa o tiro seguinte nem o contrário.

### Dano em área: o foguete e a BFG

As duas ficaram de fora por meses porque são definidas por acertar quem **não** está
na mira, e o servidor só sabia "A atirou em B". O que mudou foi o jogo passar a saber
quem é quem na câmera (`who.js`). Agora o tiro leva uma lista curta: quem mais está
por perto, e a que distância. O celular diz onde cada um está; quanto custa e se vale,
quem decide é o servidor.

**Foguete.** `P_RadiusAttack(128)`: 128 no centro e um a menos por unidade do mapa, até
3,9 m. Quem é atingido em cheio cai sempre, como no DOOM. Quem está a um metro perde
95. Quem atira não se machuca, e isso não é DOOM: lá há espaço para se afastar, numa
sala não há.

**BFG.** O tiro sai 30 tics depois do toque (0,86 s), com o som subindo, e vai para onde
a mira estiver nessa hora. Dezesseis tics depois da bola chegar, `A_BFGSpray` traça
quarenta linhas em noventa graus a partir de quem atirou, e cada uma faz quinze dados
de oito no primeiro que encontrar. Um tiro por pente, 4,1 s de um ao outro.

- **O dano chega com o projétil.** O servidor espera o tempo de voo e só então tira a
  vida, senão alguém caía com o foguete ainda no meio da sala. Nesse meio tempo a
  pessoa pode ter saído, caído ou renascido, e ele confere tudo de novo na hora.
- **Só entra na lista quem o jogo tem certeza de quem é** (`who.sureOfThem`). Quem está
  na mira foi escolhido por uma pessoa que está vendo; os outros não, e um deles pode
  ser uma criança que entrou na sala.
- **Errar também explode.** Sem ninguém na mira ele vai até o chão, se a câmera aponta
  para baixo, ou até uma parede a 7 m. Nenhum celular sabe onde fica a parede.
- **As contas são de `shared/blast.js`**, porque o servidor faz com pessoas e o celular
  com monstros. Entre os monstros, quem está atrás de outro não leva a varredura.

Cada entrada carrega a tabela de estados da arma — os quadros de tiro com
seus tics, os quadros de clarão, o som do tiro e os sons de meio de sequência.
Só os sprites da arma na mão são carregados. Na invasão, os da próxima vêm durante a
onda anterior (`stock`), e a troca espera por eles: sem sinal, você segue com a que tem.

`npm run check` cruza as três pontas que têm de concordar: a animação que o
celular desenha, a cadência que o servidor aceita e os arquivos de sprite e
som. Nada em tempo de execução reclama quando elas divergem. Cadência errada
só parece esquisita, quadro faltando não desenha nada, som faltando é
silêncio, e os três já aconteceram aqui.

### O cano está na linha do meio

No DOOM a arma fica centralizada, e é isso que faz o tiro parecer sair dela.
Aqui não ficava, e cada arma errava de um jeito. Medido na tela, em pixels
entre o cano e a mira, num celular de 390x844:

| arma | antes, parada | antes, mirando | agora, parada | agora, mirando |
| --- | --- | --- | --- | --- |
| pistola | 1 | 10 | 1 | 2 |
| espingarda | 44 | 6 | 0 | 0 |
| espingarda dupla | 17 | 10 | 0 | 0 |
| metralhadora | 2 | 0 | 0 | 0 |
| rifle de plasma | 1 | 9 | 0 | 0 |
| motosserra | 38 | não mira | 2 | não mira |
| foguete e BFG | | | 0 | 0 |

A causa era uma correção minha. Para a animação inteira caber na tela, o
código deslizava a arma de lado até o quadro mais largo entrar, e quem pagava
era a pontaria. A regra se inverteu: o eixo do cano é fixo no centro e quem
cede é o quadro largo. `axis` em cada arma é onde o cano está no espaço de 320
do DOOM, medido no sprite. As armas de fogo do WAD apontam para x = 161, o foguete
para 160,5 e a BFG para 160;
a motosserra é a única desenhada fora do meio, e o eixo dela é a lâmina vista
de frente, nos quadros em que corta.

A bancada confere lendo os pixels do canvas: sete tamanhos de tela, as duas
mãos, com e sem mira. São 154 medidas e a pior fica a 0,8 pixel do DOOM do
centro.

O `PLSGB0` do Freedoom ainda precisa de correção própria. O `leftoffset` dele
está 65 unidades fora do `PLSGA0`, e empilhar os dois na mesma origem mostra a
arma no mesmo lugar dentro de ambos, então é o número que está errado e não o
desenho. Fica em `OFFSET_FIXES`, no código e não no JSON, porque o JSON é
gerado e a correção sumiria na próxima leitura do WAD.

### Escolher é ver

A tela de escolha já teve grade, grade paginada e carrossel de cartas. Agora a
arma está na sua mão, no lugar e no tamanho em que vai ficar na partida, e a
escolha são oito figuras. Tocou numa, ela sobe e dá um tiro: o que se quer saber de
uma arma é como ela é, como soa e o que faz. O foguete voa e explode, a BFG carrega e
solta, no meio do espaço livre entre o cano e o que está em cima dele.

Em pé são quatro colunas de duas, e cada arma de baixo é a irmã maior da de cima.
Deitado é uma fila só, ao lado do botão de voltar. Nada rola. Cada coluna tem a largura
do que mora nela, porque um lança-foguetes tem três vezes a largura de uma pistola, e
`fitGuns`, em `screens.js`, acha o maior ponto que serve para todas ao mesmo tempo.

Do lado ficam três números, tirados da mesma tabela que o servidor usa: dano,
tiros por segundo e quanto da força sobra a 10 m. Onde há coisa melhor a dizer, o
terceiro muda: o alcance da motosserra, os metros da explosão, e "todos à sua frente".

### O que o plasma e a motosserra obrigaram a generalizar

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
cada tiro. E a linha em volta do clarão tem cor: pólvora é âmbar, plasma é
azul claro, e âmbar em volta de um clarão azul lê como dois efeitos ao mesmo
tempo.

**Arma parada pode se mexer.** A motosserra é a única do DOOM que anima em
repouso — dois quadros, quatro tics cada, que é o motor girando. Estar parado
com ela é outra coisa que estar parado com uma espingarda, e isso é inteiro
essa animação.

**Nem toda arma tem pente, e nem toda arma tem mira.** A motosserra não gasta
nada, que é DOOM, e ampliar 2,4x um alvo que você precisa alcançar com o braço
seria pior que inútil. Os dois controles somem com ela na mão, em vez de ficar
ali sem fazer nada: botão inerte lê como botão quebrado, e um contador parado
em zero lê como sem munição.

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

Um conjunto de números não serve pros dois. Escalar pela largura é certo em pé
e desastroso deitado, onde a tela é duas vezes mais larga e três vezes mais
baixa: a espingarda dupla enchia o quadro e empurrava o próprio cano pra fora
do topo.

Deitado a tela tem quase a forma da do DOOM, e a segunda versão copiou a
composição dele ao pé da letra: 168 linhas de altura, com a arma cortada onde
a barra de status a cortava. Só que aqui não existe barra. Virar o celular
sumia com até um terço de cada arma, justo a parte da mão, e ainda encolhia
todas em um quarto. Lia como a arma ter sido puxada para trás.

A regra virou uma só: **deitado é o mesmo desenho de em pé, até a última
linha**. Virar o celular nunca muda o quanto da arma aparece. A primeira versão
dela parava na linha 200, onde a tela do DOOM acaba, e continuava errada: os
dois antebraços da pistola estão nas dez linhas de baixo.

Faltava o tamanho. A bancada testava com 390 e 340 pixels de altura, e o iPhone
de verdade deixa **280**: deitado, o Safari fica com 110 dos 390 para as barras
dele. Nessa tela toda arma encolhia, e a pistola ficava com metade do tamanho
que tem em pé. Duas coisas devolveram o que faltava:

- **A mira saiu do meio da tela.** Quem limita a arma é a cruz, porque a arma
  não pode ficar em cima dela. No DOOM a cruz também não ficaria no meio: a
  vista tem 168 linhas de uma tela de 200, e o meio dela é a linha 84, a 42% da
  altura. Deitado agora é igual, e o que sobrou embaixo é da arma.
- **"Do tamanho que tem em pé" deixou de ser medido pela altura.** A conta usava
  os 280 pixels como se fossem a largura do celular.

| arma | linhas, em pé e deitado | no Safari era | no Safari | em tela cheia |
| --- | --- | --- | --- | --- |
| pistola | 81 | 53% | 64% | 82% |
| espingarda | 61 | 70% | 85% | 100% |
| espingarda dupla | 50 | 78% | 103% | 100% |
| metralhadora | 51 | 78% | 101% | 100% |
| rifle de plasma | 64 | 67% | 81% | 100% |
| motosserra | 98 | 49% | 55% | 73% |
| lança-foguetes | 64 | | 81% | 100% |
| BFG 9000 | 68 | | 76% | 98% |

As porcentagens são da bancada, contra o tamanho da mesma arma em pé no mesmo
modo. Tela cheia é o jogo aberto pelo ícone da Tela de Início, sem as barras do
navegador, e é como ele fica melhor deitado: 390 pontos de altura contra 280.

### Tela cheia

O botão "Jogue em tela cheia", no início, faz o que cada aparelho permite:

| onde abriu | o que o botão faz |
| --- | --- |
| Android | pede tela cheia na hora |
| Safari 26 do iPhone | abre o tutorial, começando pelos três pontos |
| Safari 27 | igual, começando pelas três linhas ao lado do endereço |
| Safari 18 e antes, e Chrome do iPhone | igual, começando pela seta de compartilhar |
| pelo ícone, ou dentro de outro app | o botão não aparece |

No iPhone a página não pode pedir: `requestFullscreen` só existe no iPad, e
conferido no Safari 26.5, `fullscreenEnabled` é falso. O ícone também só a pessoa pode
criar, não há como abrir essa tela por um botão. Os passos e os desenhos dos botões
vieram do Manual do Usuário do iPhone, da Apple. A versão que vale é a do `Version/`,
porque a do iOS que o Safari declara ficou parada na 18.

O ícone guarda o endereço de onde foi criado. Se o jogo mudar de endereço, tem de
ser criado de novo, e nome e arma recomeçam: ele não divide memória com o Safari.

Mudar a cruz de lugar só funciona se a sala for junto, porque o tiro sai pelo
meio da lente. Por isso `client/src/view.js` tem dois retângulos: `view` é o que
está à mostra, e nele vivem a arma e o HUD; `stage` é onde vivem a câmera, os
monstros e o sangue, e o meio dele é sempre a cruz. Deitado ele é mais alto que
a tela, e o que sobra sai por cima.

No DOOM o clarão mais alto para exatamente na altura da mira, e aqui também: o
que não cabe entre o cano e a cruz encolhe. O coice da pistola é segurado pela
mesma razão, e só no que passaria dela.

Em pé não existe original para copiar, e a conta está em "Escalar numa tela de
celular".

### Quanto mede a tela

Num iPhone a pergunta pode ter mais de uma resposta:

- `height: 100%` numa camada fixa é a página, que pode continuar por baixo das
  barras do navegador;
- `window.innerHeight` é o que as barras deixam à mostra;
- e no aviso de que o celular girou qualquer um dos dois pode ainda ser o
  errado. O certo chega centenas de milissegundos depois, e nada avisa
  ([WebKit 170595](https://bugs.webkit.org/show_bug.cgi?id=170595),
  [267545](https://bugs.webkit.org/show_bug.cgi?id=267545)).

Então existe uma medida só, em `client/src/view.js`, refeita dez vezes por
segundo, e toda camada recebe o retângulo dela em pixels. **Nenhum outro arquivo
lê `innerWidth` ou `innerHeight`.**

Isso é proteção, e não foi o que deixou a arma pequena. Eu achei que fosse e
cheguei a escrever isso aqui: o aparelho, quando foi perguntado, respondeu 280
nas três. Teoria sobre celular vem depois dos números dele.

### E o HUD

Deitado sobra largura e falta altura, e em pé é o contrário. A regra que serve para
os dois: em cima se lê, embaixo se aperta, no meio se joga. A vida fica na borda de
cima, onde nem o dedo nem a arma tapam. Os tiros ficam na própria tecla de
recarregar, com a seta em volta esvaziando, e na recarga a cruz vira um anel que
fecha. Vida e tiros já estiveram em volta da mira e tapavam quem se estava mirando.
Em pé só cabe uma pilha de avisos, no alto. As telas em que tudo tem de caber estão
no `DESIGN.md`.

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

Arma no DOOM atira até a munição acabar, e o WAD não tem desenho nenhum de
pente sendo trocado. A única exceção é a espingarda dupla, que abre, recebe
dois cartuchos e fecha dentro da própria sequência de tiro. Por isso ela não
tem recarga separada aqui: o contador vai a zero no disparo e volta a dois no
quadro em que os cartuchos entram.

Para as outras a primeira versão usou `A_Lower` e `A_Raise`, a troca de arma.
Funcionava como código e lia errado: o rifle de plasma deixava a tela vazia
por mais de um segundo, o que parece que a arma sumiu.

Agora a arma só abaixa, continua à vista, e leva um tranco em cada batida do
som: pente sai, pente entra, trava. As batidas foram medidas na forma de onda
(`dsswtchn` bate em 60 e 420 ms, `dswpnup` em 20), e o movimento cai a menos
de 20 ms delas. A espingarda termina bombeando o primeiro cartucho, que é a
única parte disso que o DOOM desenhou. Nenhum quadro é emprestado de outra
ação.

E ela termina no instante em que a arma pode atirar. Antes corria no próprio
ritmo e parava, então o plasma ficava em posição, parecendo pronto, um segundo
inteiro antes de o gatilho responder.

### Sons por arma

Cada estado que tem som no `info.c` toca no tic em que entra. A dupla usa
quatro: `dsdshtgn` no disparo e `dsdbopn`, `dsdbload`, `dsdbcls` ao abrir,
carregar e fechar. A metralhadora usa o som da pistola, que é o que o DOOM dá
pra ela.

A espingarda não tem som separado de bombear. `dsshotgn` já traz os dois
estalos gravados, aos 0,56 e 0,72 s, exatamente onde o quadro do pump está na
tela; tocar `dssgcock` por cima bombeava a arma duas vezes. Ele ficou só para
a recarga.

A motosserra tem quatro, um por coisa que ela faz: `dssawup` ao ligar,
`dssawidl` enquanto você só segura, `dssawful` cortando ar e `dssawhit`
cortando alguém. Os dois últimos estavam trocados.

Um som novo corta o anterior da mesma arma, como em `S_StartSound`. A exceção
é o plasma: cada bola no DOOM é um objeto com o próprio som, então eles se
sobrepõem.

### O que foi removido

Rastro de bala, cápsula ejetada e respingo de sangue eram invenção minha. O
DOOM não tem nenhum: uma arma hitscan em 1993 atirava, e algo estremecia ou
não. Tudo que está na tela agora vem dos sprites e dos sons.

### Escalar numa tela de celular

O pixel do DOOM não é quadrado. O jogo desenhava 320x200 e o monitor de 1993
esticava isso para 4:3, então cada pixel saía 1,2 vez mais alto que largo, e
toda a arte foi feita para ser vista assim. Em pixel quadrado todo sprite fica
achatado num sexto. Era boa parte do motivo de as armas parecerem atarracadas
aqui e certas em qualquer vídeo do original. Vale para arma, monstro, sangue e
para as figuras das cartas do menu.

Em pé, a largura sozinha deixa a arma perdida no rodapé de uma tela quatro
vezes mais alta que aquela para a qual ela foi desenhada. O que faz a
composição original funcionar é a **distância entre a boca do cano e o meio da
tela**, então é ela que se restaura: a massa da pistola fica a 71% da altura,
contra 67% no DOOM.

E nada é suavizado: sprite do DOOM ampliado com filtro vira uma fotografia
borrada de um sprite.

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
| pistola | 14 | 400 ms | 12 | 1 | ±5,6° | 5/10/15 |
| espingarda | 37 | 1057 ms | 8 | 7 | ±5,6° | 5/10/15 |
| espingarda dupla | 51 | 1457 ms | 2 | 20 | ±11,2° e ±7,1° na vertical | 5/10/15 |
| metralhadora | 4 | 114 ms | 50 | 1 | ±5,6° | 5/10/15 |
| rifle de plasma | 3 | 86 ms | 30 | 1 | nenhuma | 5 a 40 |
| motosserra | 4 | 114 ms | — | 1 | nenhuma | 2 a 20 |

Três dessas estavam lentas, e o erro era somar a tabela inteira. `A_ReFire`
roda quando o estado dele **começa**: com o gatilho preso a arma volta ao topo
da tabela ali mesmo, e os tics daquele estado nunca passam. Contá-los punha a
pistola em 19 tics em vez de 14, a espingarda em 44 em vez de 37 e a dupla em
62 em vez de 51.

O tiro sai no instante do toque. O DOOM espera antes de disparar, quatro tics
na pistola e três nas espingardas, e somado ao atraso de uma tela de toque
isso lê como gatilho preguiçoso. A espera foi mantida, só que no fim do ciclo:
com o dedo preso o ritmo é o do DOOM tic a tic. O próximo tiro é contado de
quando ele **venceu** e não de quando um quadro percebeu, senão uma tela lenta
viraria uma arma lenta.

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
frequência que dispara convulsão, além de mexer no que a câmera vê. Então quem
acende é só a arma: o mesmo quadro, um degrau mais claro, enquanto o fogo dura.

### Dano: nível, não piscada

O que eu tinha era um flash que disparava a cada hit, com trava de 450 ms pra
não virar estrobo. O DOOM não faz isso. Ele guarda um `damagecount`, soma o
dano recebido (teto 100) e tira um por tic; `ST_doPaletteStuff` lê a conta e
escolhe uma de oito paletas. Então o dano é um **nível que enche e escorre**, não
um evento.

Aqui os oito níveis são a largura de uma moldura laranja na borda da tela. Levar
tiro rápido deixa a moldura mais larga, não mais piscante, e o meio da tela
continua livre. Cem de dano some em 100 tics, pouco menos de três segundos.

### A bola que estourava na cara

Imp e cacodemônio atiram uma bola que voa até você e estoura. Estourava a meio
metro da lente, e a lente de um celular é estreita: a figura do estouro saía
quatro vezes mais larga que a tela, meio segundo de azul ou de amarelo com a luta
em algum lugar atrás. Agora ela nunca é desenhada maior do que seria a três
metros, o que dava no máximo um terço da tela. Antes, num quadro lento, estourava
atrás da cabeça. Quando passaram a vir de duas e três em rajada, um terço cada uma
virou a tela toda de novo: hoje cada estouro fica entre 11 e 19%.

De quebra ela aprendeu a mirar em altura, como `P_SpawnMissile` faz. Voava reta,
e com o celular deitado passava por baixo da tela.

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

O mesmo limite seguiu errado com o celular deitado, sem zoom nenhum. De cima a
baixo a câmera enxerga aí 33 graus em tela cheia e 24 no Safari, e os monstros
eram desenhados por uma lente até 2,5 vezes mais aberta que a da sala: pequenos,
e escorregando no chão quando o celular girava. A sala andava 23 pixels e o
monstro 9. O limite agora é 15 graus, que nenhum celular alcança.

E a câmera gira depois do celular, sem avisar: a página já está deitada e o
vídeo ainda é 1080x1920. O jogo lia esse formato uma vez, ao entrar, e quem
entrasse em pé e deitasse ficava com a lente errada até o fim. Agora confere a
cada quadro.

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

Zoom de câmera sozinho aproxima o mundo e deixa a arma do mesmo tamanho, o que
lê como a cena ter mudado e você não. Num jogo de tiro, mirar é trazer a arma
ao olho. O DOOM não tem isso, então não há o que copiar, mas um sprite 2D sabe
fazer honestamente: crescer em volta do cano e subir até a massa de mira
encostar logo abaixo da cruz.

A ampliação é o que cada arma precisa para isso. O desenho termina no pulso,
então ela tem de crescer o bastante para chegar ao meio da tela sem a borda de
baixo descolar do rodapé, e há um teto de largura, senão a metralhadora
tomaria o quadro:

| arma | ampliação em pé | cano parado | cano mirando |
| --- | --- | --- | --- |
| pistola | 1,50x | 71% | 53% |
| espingarda | 2,17x | 78% | 53% |
| espingarda dupla | 2,50x | 82% | 56% |
| metralhadora | 1,84x | 82% | 67% |
| rifle de plasma | 1,55x | 77% | 64% |

As colunas são a altura do topo do cano na tela, com a mira em 50%. Deitado o
cano já está quase nela, e a ampliação é só a que leva o mesmo desenho até lá:
1,05x no Safari, e de 1,07x a 1,42x em tela cheia. Mais que isso empurra a mão
para fora da tela.

Com a arma no olho o clarão do quadril cobriria o alvo por metade de cada
tiro, então ele encolhe para a boca do cano e deixa ver através. O do plasma
não podia encolher, porque o rifle está desenhado dentro dele, e com o gatilho
preso escondia o alvo inteiro o tempo todo. Ele é cortado na linha do cano: de
lá para baixo fica exatamente sobre a arma, e o fogo de cima é achatado até
parar na mira.

E ninguém bombeia com a arma no rosto: enquanto as mãos trabalham, no pump, na
abertura da dupla e na recarga, a arma volta ao quadril e depois sobe de novo.

Seguir alguém com o celular não balança a arma. O balanço do DOOM vem de
correr, e aqui a única coisa parecida é a velocidade com que o aparelho gira,
que também é mirar. Por isso há uma zona morta: só um giro de verdade mexe
nela, e tudo para no instante do tiro.

Câmera sem zoom: o botão continua mirando. A arma aproxima e o tiro firma, só
o mundo não aproxima, e o HUD diz isso uma vez em vez de deixar um botão que
parece quebrado.

## Invasão: o DOOM entrando na sua sala

Dois modos agora. **Duelo** é o de sempre, dois celulares e uma pessoa de
verdade. **Invasão** é você, ou você e mais alguém, contra os monstros do DOOM, que
vêm andando pela sala onde você está.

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

### As hordas

`shared/hordes.js` tem as duas tabelas que fazem a dificuldade, e são uma conta só:
quem vem em cada onda e com que arma você recebe.

- **Ondas ímpares dão arma nova** (`LADDER`): espingarda na 3, metralhadora na 5,
  espingarda dupla na 7, plasma na 9, foguete na 11, BFG na 13. A primeira onda com ela é
  para aproveitar, a segunda é a que cobra.
- **Cada onda são três ou quatro levas.** Uma leva sai inteira do portal, e a próxima só
  vem quando a anterior está no fim ou demorou demais. No máximo onze na sala, e três
  demônios por vez.
- Da 14 em diante repete a última, com mais um monstro em cada leva por onda.
- **Entre uma e outra** cai um kit médico (25 de vida, se faltar) e, se for a hora, a arma.
  Eles caem onde o último morreu e vêm até você (`loot.js`), porque ninguém vai andar
  até o meio da sala olhando pelo celular.
- Metralhadora, plasma e BFG têm mais no pente aqui (`invasionMags`). No duelo elas foram
  seguradas para serem justas com quem está de pistola; monstro não reclama.
- A motosserra fica de fora: quem chega perto é assunto do soco.

Simulado com `_mira_hordas.js`, 60 partidas de cada: quem está começando cai entre a 6 e
a 8, quem joga razoável na 12 ou 13, quem joga bem na 14 ou 15. Cada onda dura de 10 a 30
segundos. Sem usar o soco, quem joga razoável para na 7 e quem joga bem na 8.

### Em dupla

Os dois apontam o celular para o mesmo ponto da parede e tocam em `Portal aqui`. É só
isso que é preciso combinar.

- **Ninguém mede onde ninguém está.** Celular nenhum sabe em que canto da sala está, e
  as bússolas de dois iPhones discordam em mais do que o ângulo entre duas pessoas lado a
  lado. Então a tela diz de que lado ficar (`Fique à esquerda de Bia`) e passa a valer: 6 m
  do portal, 24 graus entre um e outro (`squad`, no `config.js`). Cada celular gira a sala
  até o portal cair onde ele foi marcado.
- **Os monstros são um conjunto só, e moram no servidor** (`den.js`), com o mesmo código
  que joga sozinho no celular (`brains.js`). Tiro de um vale para os dois, e cada um vê os
  bichos do seu lado. Cada bicho escolhe quem tem menos gente atrás, e só esse leva.
- **O celular é acreditado** no que acertou e no que o acertou. Estão do mesmo lado, não há
  a quem enganar, e assim desviar com um passo continua sendo decidido por quem deu o passo.
- **O que se vê é de 110 ms atrás**, que é o que esconde o Wi-Fi. Quando ele piora, o atraso
  cresce sozinho até 260 ms e depois volta (`LATE_MS`, em `puppets.js`). Tiro, soco e morte
  aparecem na hora, sem esperar a resposta.
- **Quem cai assiste**, e volta com 50 de vida quando o outro limpa a onda. Caíram os dois,
  acabou. A pausa para os dois e qualquer um dos dois continua.
- **Quem perde a linha** tem dois minutos para voltar ao mesmo lugar, com a mesma vida. O
  outro segue sozinho enquanto isso.
- Vem 90% a mais de cada bicho (`EACH_MORE`). Simulado com `_mira_dupla_sim.mjs`: dois que
  jogam razoável param na 15, contra 13 sozinho; dois que jogam bem, na 18, contra 15.

**Mais de duas pessoas** é `squad.maxPlayers`. O servidor, as hordas e os lados já fazem a
conta para qualquer número; o que falta é jogar com três e acertar o ângulo e a dificuldade.

### Eles vêm pela frente

Cada onda nasce num leque de setenta graus para cada lado de onde você está
olhando naquele instante. É mais largo do que a câmera enxerga, então os das
pontas têm de ser procurados, mas nenhum começa nas suas costas: coisa que
aparece atrás nunca é vista chegando, e a primeira notícia dela é a vida
caindo.

Isso ficou errado por um tempo com o teste passando. `look.yaw` cresce girando
para a esquerda, que é o three.js, e a direção do monstro cresce para a
direita, que é uma bússola. Sem o sinal trocado a conta só valia olhando para
onde você começou. Virado 90 graus, a onda inteira nascia atrás. O teste nunca
tinha girado a câmera. Agora gira: em seis direções, o pior nasce a 68 graus
do olhar.

E basta **a rotação de frente** de cada sprite: um monstro que vem te pegar
nunca te mostra o lado. São 44 sprites no total em vez dos 180 que as oito
rotações custariam.

### De longe, e dá para desviar

Quem atira ou voa fica longe e ataca de lá: zumbi entre 4,2 e 5,2 m, imp e alma
perdida entre 4,6 e 5,6, cacodemônio entre 5,4 e 6,2. Só o demônio vem morder. Os
ataques vêm em rajada de dois ou três, mais devagar, e cada um espera a sua vez: de
um começar até o outro começar passam de um a dois segundos (`LULL_S`), metade
disso da 14ª onda em diante.

Desviar é sair do lugar. `steps.js` tira do acelerômetro o quanto o celular andou no
último segundo, e o tiro vai em linha reta para onde você estava quando ele saiu.
Meio metro para o lado ou uma agachada tiram você da frente; girar não, porque
girar não é sair. Nos dois sentidos e nas duas convenções de sinal (o iPhone conta a
aceleração ao contrário do Android, e o jogo descobre qual é pela gravidade):

| | parado | passo | passo atrasado | agachar | girar 40° |
| --- | --- | --- | --- | --- | --- |
| imp, 1,2 s de voo | acerta | desvia | desvia | desvia | acerta |
| cacodemônio, 1,6 s | acerta | desvia | desvia | desvia | acerta |
| zumbi, 0,9 s | acerta | desvia | acerta | desvia | acerta |
| alma perdida, 0,8 s | acerta | desvia | acerta | desvia | acerta |

Não é posição no espaço, que o Safari não dá: é um deslocamento que volta a zero em
uns segundos. Serve para desviar e não para andar pela sala. Sem o sensor o jogo
segue igual, só que sem desvio.

Cada tiro de uma rajada vale dois terços do dano do DOOM, para que atacar mais vezes
não mate mais depressa quem fica parado.

A primeira vez que alguma coisa vem voando, o jogo diz uma vez `Desvie: dê um passo
para o lado`. Quem já desviou não vê.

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
armas e mesmo sorteio de dano.

Na invasão cada chumbo é traçado sozinho, com o próprio desvio, e acerta quem
estiver na linha dele. Antes era um teste só no centro da mira e um dado para
quantos chumbos contar, então a espingarda entre dois imps não acertava nenhum
e numa multidão acertava exatamente um.

## A interface

O menu já foi um cartão escuro, depois as letras do WAD em cima de pedra e fogo.
As duas versões foram reprovadas, a segunda por usar "estética do DOOM" como
desculpa para tela feia. O estilo que está aqui foi escolhido entre seis
protótipos, e as cores do jogo vieram de outro dos seis.

A regra cabe numa linha: a câmera fica como ela é, o que é do jogo tem as próprias
cores, e o que se lê e se aperta é azul, papel e laranja. Houve uma versão em que
a câmera inteira saía azul, por um filtro. Durou um dia. O contrato, com medidas
e contraste, está no [`DESIGN.md`](DESIGN.md).

Prova de que ninguém mexe na câmera: a mesma imagem com e sem as camadas do jogo,
subtraída uma da outra, dá zero em todo ponto onde não há arma, monstro, portal
ou painel.

O que cada modo mostra não é igual, porque a pergunta não é igual. Na invasão é
em que onda você está. No duelo é quem está na frente, e podem ser oito: aparecem
os três primeiros, e você sempre, na sua posição de verdade.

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

**A luz da sala de verdade** (saiu junto com a arma 3D). Um arquivo `ambient.js`
espremia o quadro que o detector já desenhou num canvas de 1×1 e lia quatro
bytes. Dava a cor e o brilho médio do que a câmera está vendo, e
`World.relight()` movia a exposição e a cor das luzes com isso. Sala escura, arma
escura; lâmpada amarela, ferrolho amarelado. Só a área da imagem era amostrada,
nunca as barras pretas do letterbox, senão quanto mais retrato o celular mais
escura a leitura ficaria. Hoje nada na camada 3D recebe luz.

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

A regra que manda no resto: **nada que carrega número depende de sombra.** Sombra
escura sob texto claro some em parede branca, e era exatamente ali que o número
da vida sumia. O que precisa ser lido ou mora numa peça opaca, ou tem contorno de
papel desenhado em volta. Contorno duro funciona onde desfoque não funciona.

`pose/GPU 25Hz 13ms 60fps` só aparece em `?debug=1`. No jogo o aviso é em
português, e só quando é ruim por cinco segundos seguidos.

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
quadrados da tela. A mira ficando laranja no alvo faz o mesmo trabalho sem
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

Sprites e sons: [Freedoom](https://freedoom.github.io/), BSD de 3 cláusulas.
Letra: [Handjet](https://fonts.google.com/specimen/Handjet), de David Březina e
Rosetta, SIL OFL.
Foto da sala no menu: ["Oceanfront beach rental"](https://commons.wikimedia.org/wiki/File:Oceanfront_beach_rental_(26978149970).jpg),
de Matthew Trudeau Photography, CC0.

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

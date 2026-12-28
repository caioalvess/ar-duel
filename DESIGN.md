# AR Duel — linguagem visual

DOOM é a identidade, não a paleta. A diferença entre as duas leituras é a
diferença entre uma peça de museu e um jogo de 2027, e a primeira versão
deste arquivo errou a leitura: prendeu tudo ao PLAYPAL e à STBAR, replicou
uma chapa de aço cinza de 1993 pixel por pixel e produziu uma tela sem luz,
sem escala e de um tom só.

Este arquivo é o contrato. Tela nova respeita o que está aqui ou muda o que
está aqui, de propósito.

---

## Direção

**Inferno visto através de vidro moderno.**

Três camadas, sempre nesta ordem de profundidade:

1. **O mundo.** Pedra quente ladrilhada, e fogo subindo do chão.
2. **O vidro.** Painéis quase pretos, chanfrados, com uma aresta acesa.
3. **A cor.** Toda ela nas arestas, nos brilhos e no conteúdo — nunca em
   área grande.

A regra que mais importa: **painel grande não tem cor**. A versão anterior
pintava o painel de cinza-aço, e como o painel era a maior área da tela, a
tela inteira era cinza. Painel escuro deixa o fogo atravessar e devolve toda
a cor para onde ela pesa.

### De onde veio

- **DOOM 1993**, lido do `freedoom2.wad`: as letras, os números, os sprites,
  o efeito de fogo e as matizes de origem.
- **`nintendo-2001`** (design-md-library), pelo ramo, para o vocabulário de
  relevo — e ele continua valendo só no que é borda dura.
- **DOOM Eternal**, pelo sistema de cor: o perfil padrão de interface dele é
  **verde-e-laranja**, e cada recurso é codificado por cor para ser lido em
  uma fração de segundo. Foi daí que veio a decisão mais importante aqui.

---

## Cor

### O complemento frio é a virada

Tudo neste jogo era quente ou neutro: vermelho, laranja, marrom, cinza. Sem
nada para empurrar contra, nada canta — o vermelho só parece quente ao lado
de algo frio. Entraram duas cores frias e elas carregam significado:

| matiz | token | significa |
| --- | --- | --- |
| verde-tóxico | `--tox` `#7bff52` | seguir, confirmar, vivo, saúde |
| ciano-plasma | `--plasma` `#3bd7ff` | informação, entrada, duelo, mira |
| fogo | `--hell` `#ff3b14` | o mundo, perigo, invasão, a marca |
| âmbar | `--amber` `#ffc531` | munição, seleção |
| brasa | `--ember` `#ff9b3b` | secundário quente |

As matizes são do DOOM; a saturação é desta década. Uma paleta de 1993 foi
misturada para um CRT mostrando 256 cores ao mesmo tempo — repetir isso
literalmente num OLED não é fidelidade, é só apagado.

### Regra de uso

**Cor é função, nunca enfeite.** Se uma cor nova entrar, ela precisa
significar alguma coisa que nenhuma das cinco já significa.

- Verde nunca aparece num caminho de volta. Verde quer dizer seguir.
- Frio é informação, quente é o mundo.
- Cada arma carrega a cor da munição que ela consome: balas âmbar,
  cartuchos fogo, células plasma, e a motosserra — que não gasta nada — é a
  única coisa verde do arsenal. A legenda embaixo do nome (`balas`,
  `celulas`...) é o que transforma esse código em algo que se aprende sem
  legenda nenhuma.

### Fundo

| token | valor |
| --- | --- |
| `--ground` | `#0b0a09` |
| `--panel-solid` | `#0c0908` |
| pedra | `assets/doom/ui/rock.png` (RROCK16), ladrilhada a 128px = 2x exato |

Duas fontes de luz no `#start`: uma lavagem quente caindo do topo e o fogo
jogando laranja de baixo. É isso que dá direção e forma; antes a tela era
uniformemente escura e nada tinha sombra de lugar nenhum.

---

## O fogo

`client/src/fire.js`. O efeito de fogo dos ports de console do DOOM, a regra
real e não uma imitação: cada célula pega a de baixo, perde zero ou um
degrau de calor, e cai uma coluna para o lado. Quinze linhas.

A escada que ele sobe são as rampas 11, 13 e 14 do PLAYPAL ordenadas por
luminância: 40 degraus de preto até branco. Toda cor que o fogo pode ter é
uma cor que o DOOM enviou.

Três números decidem o visual, e todos foram medidos:

| nome | valor | por quê |
| --- | --- | --- |
| `ROWS` | 80 | a 56 o calor não se gastava antes de acabar a tela e a base ficava branca; a 80 a escada é consumida quase exatamente na altura |
| `COOL` | 0.34 | a 0.5 o fogo morria cedo e sobravam faíscas isoladas |
| `CELL_PX` | 2.4 | o número de colunas segue a largura da janela, senão 160 colunas viram blocos de 9px num monitor |

E duas armadilhas pagas:

- **Ele nasce aceso.** O calor sobe uma linha por quadro, então partir frio
  levava 2,3 s para chegar à altura cheia — o menu abria com uma linha de
  faíscas crescendo, que parece carregamento. `settle()` roda as passagens
  antes do primeiro quadro.
- **`mix-blend-mode: screen` está proibido aqui.** Clarear uma textura
  brilhante sobre uma página escura achata tudo: as chamas perdem a borda e
  o rodapé vira névoa amarela. Alfa comum preserva a forma.

O fogo **para** quando a partida começa (`fire.stop()` antes do `onStart`). O
orçamento do menu não é o do jogo. Medido: 60 fps com ele rodando.

---

## Forma: o slab

Todo painel, carta, botão de menu e célula de HUD é a mesma coisa — um
**slab**: vidro quase preto, canto chanfrado, uma aresta acesa.

Dois pseudo-elementos com o **mesmo** `clip-path`. O de fora fica 1,5px
saliente e carrega o acento; o de dentro cobre tudo menos essa borda. É
assim que se consegue uma borda chanfrada de qualquer cor, inclusive um
gradiente — `border` não faz isso, porque o `clip-path` corta a borda junto
com o resto.

O chanfro não é enfeite. Retângulo lê como carta de site, não importa o que
esteja dentro; canto cortado lê como chapa usinada, e custa um polígono.

A aresta é um gradiente a 152°: forte onde a luz principal bate (topo
esquerdo), some no meio, e volta fraca embaixo à direita onde o fogo
reflete. Todo slab da tela é iluminado do mesmo lugar, e é isso que os faz
parecerem objetos numa sala em vez de retângulos numa página.

Os três botões redondos do jogo continuam redondos — é o polegar, não o
DOOM. Eles entram no sistema pelo **anel aceso** em vez do chanfro: gatilho
fogo, recarga âmbar, mira plasma.

### Botão: barra, não moldura

Painel ganha moldura. **Botão não.** Um fio fino e igual em volta inteira
não tem direção, não tem massa e não tem peso: lê como o esboço de um
controle, não como um controle. E era o mesmo tratamento do painel que o
contém, então os dois eram feitos do mesmo nada.

O acento vira uma **barra sólida na aresta de ataque**, que se derrama na
face e morre a dois terços. Isso dá um lado de onde a luz vem, uma direção
de leitura e uma superfície de verdade. O chanfro sozinho carrega a
silhueta.

- Apertado, a lavagem **inunda a face inteira** em vez de morrer no meio.
  O botão acende debaixo do dedo; celular não tem hover, e dimmer não é
  retorno.
- O brilho é `filter: drop-shadow`, nunca `box-shadow`: a forma mora no
  `clip-path` de um pseudo-elemento, e `box-shadow` desenharia o retângulo
  que o elemento tecnicamente é.
- O `#btn-start` tem a barra mais larga e guarda um brilho em repouso. É o
  fim do fluxo inteiro e deve parecer o fim do fluxo inteiro.
- A barra é o que dá forma ao botão, então ela é **borda com significado** e
  deve 3:1. Medido: tox 13,99:1, fogo 5,06:1, plasma 10,62:1, osso 5,58:1.

### Campo: poço com barra

Campo é um buraco com uma linha embaixo, não uma caixa com contorno. A
caixa contornada tinha o mesmo defeito do botão, e aqui ainda disputava com
o anel de foco dourado o mesmo trabalho. Poço rebaixado, barra de 3px
embaixo, e o foco engrossa e acende **a própria barra** — uma forma só, um
sinal só.

O preenchimento do poço é **opaco**. Translúcido, o brilho do foco acendia
por trás e a cavidade inteira ficava verde-oliva.

### Sombra

Bisel duro para relevo; **sombra borrada só para sombra projetada**, e só
onde um objeto realmente flutua na frente da sala (os painéis dos passos e
as células do HUD). Nunca para simular relevo.

---

## Espaçamento

Escala de quatro pixels, e ela é a única fonte do ritmo:

| token | valor | onde |
| --- | --- | --- |
| `--s1` | 4px | — |
| `--s2` | 8px | etiqueta → título, legenda → corpo |
| `--s3` | 12px | fita → etiqueta, título → régua, gap de lista |
| `--s4` | 16px | padding lateral do painel |
| `--s5` | 24px | padding vertical, bloco → bloco, régua → conteúdo |
| `--s6` | 32px | marca → menu, na tela de título |

Antes disso existiam **dez** espaços verticais distintos nas quatro telas —
0, 4, 12, 14, 15, 18, 20, 22, 24 e 44 — e quatro deles fora de qualquer
grade. Ninguém decidiu aqueles números; eles se acumularam. Agora são cinco
valores, todos na escala.

Duas armadilhas que apareceram na medição:

- **Margens somam em coluna flex.** Onde o `.menu` seguia direto o título, o
  `margin-bottom` do título e o `margin-top` do menu viravam 48 — e só
  naquela tela. `.step h2 + .menu { margin-top: 0 }`.
- **`.menu.modes { gap }` estava declarado duas vezes**, e a segunda ganhava.
  O valor que eu tinha "arrumado" nascia morto.

---

## Tipografia

Contraste de escala é metade do que faz uma tela parecer desenhada.

- **A marca e os títulos**: fonte do WAD, desenhada glifo a glifo, enorme,
  com bloom em quatro camadas (núcleo quente, névoa média, lavagem larga,
  deslocamento preto duro). Um brilho vermelho só lê como borrão.
- **Micro-etiquetas**: monoespaçada, 8–9px, `letter-spacing` entre .22em e
  .26em, na cor do acento. `PASSO 03 / ARSENAL`, `BALAS`, `SAUDE`.
- **Cópia explicativa**: fonte do sistema, minúscula. A do DOOM não tem
  minúscula nem acento, e gritar instrução em português é pior que quebrar
  o personagem por duas linhas.

---

## Detalhe

Poucos, e cada um com motivo:

- **Fita de risco** no topo de cada painel. Três pixels e a tela para de
  parecer documento.
- **Pontos do carrossel girados a 45°**, para lerem como rebites e não como
  um widget de site.
- **Vitrine iluminada**: a arma projeta a própria cor no poço atrás dela.
- **Faixa do nome** tingida pela cor da arma, em vez de mais uma barra preta.

---

## Legibilidade

A única regra herdada que atravessou tudo:

> Texto sobre a câmera nunca depende de sombra. Sombra escura sob texto
> claro some contra uma parede branca.

Tudo que carrega número no jogo mora numa célula opaca. Medido sobre o vidro
(`#0a0707`):

| par | medida |
| --- | --- |
| etiqueta SAUDE (`--tox`) | 15,55:1 |
| etiqueta MUNICAO (`--amber`) | 12,69:1 |
| legenda CELULAS (`--plasma`) | 11,80:1 |
| micro-etiqueta PASSO (`--hell`) | 5,63:1 |
| descrição (`--tan`) | 12,59:1 |
| rótulo DANO | 6,59:1 |
| número vermelho no poço | 4,65:1 |
| aresta do VOLTAR | 3,39:1 |

A aresta do VOLTAR estava em 2,21:1 com alfa .28. Ela é a **única** coisa
que dá forma àquele botão — a letra dentro é sprite e flutua — então é
borda com significado e deve 3:1. Alfa .40 resolve.

---

## Armadilhas já pagas

- **`> *` não alcança nó de texto.** `.slab > * { z-index: 1 }` levanta
  elementos filhos, e o toast inteiro é um nó de texto: a frase ficou atrás
  do vidro e sumiu. A correção que cobre os dois casos é `z-index: -1` nos
  pseudos, que dentro de um contexto de empilhamento pinta acima do fundo do
  elemento e abaixo de todo o conteúdo.
- **Especificidade do acento.** O grupo define `--accent` em `.menu button`
  — (0,1,1). Um seletor de atributo puro é (0,1,0) e perde, então todo botão
  continuou vermelho. E `.ghost` empatava com `[data-go]`, o que pintou o
  VOLTAR de verde.
- **Duas regras `.therm .fill`**, a antiga depois da nova. O gradiente na cor
  da arma nasceu morto.
- **`.gun-card` tinha dois `transition:`**; o segundo apagava o primeiro, e a
  escala nunca animou.
- **`.therm::before/::after` ficam em `left/right: -6px`**, fora da célula do
  grid. Invadiam o rótulo e o número — era isso que deixava a carta
  ilegível, não a cor.
- **`#ammo b` e `#hp-text`** eram restos de quando vida e munição eram texto.
  A etiqueta nova é um `<b>` e herdou 32px branco.
- **`:hover` escrito como `background:`** apaga a imagem junto com a cor.
- **Hierarquia por `opacity` é defeito, não hierarquia.** Sobre a câmera isso
  não deixa quieto, deixa tingido: em sala verde o botão ficou verde.
  Quietude aqui é um nível de elevação a menos.
- **Anel de foco retangular em volta de campo chanfrado** desenha dois anéis
  de formatos diferentes e lê como erro. Recolorir a própria aresta para
  dourado e acendê-la é uma forma só e um sinal mais forte.

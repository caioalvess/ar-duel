// DOOM's fire.
//
// The menu had no light in it. Every surface was flat-filled, nothing moved,
// and the largest area on screen was grey — which is a faithful reading of a
// 1993 status bar and a poor reading of what makes DOOM look like DOOM. What
// makes DOOM look like DOOM is that it is lit from inside by something
// burning.
//
// So this is the real thing, not an impression of it: the fire routine from
// the console ports, the one that burns up the screen behind the logo. It is
// about fifteen lines and it has not needed changing since 1997.
//
//     for every cell, take the cell below it, lose zero or one step of heat,
//     and write it one column to either side at random.
//
// The bottom row is held at full white and the heat climbs on its own. There
// is no noise function, no curl, no particle: the whole look comes out of
// that one rule, which is why it costs nothing to run.
//
// The ladder it climbs is this WAD's own palette — PLAYPAL rows 11, 13 and
// 14, which are the pure reds, the oranges and the yellows, sorted by
// luminance. Every colour the fire can be is a colour DOOM shipped.

/** Black up through red and orange to white: 40 rungs, luminance-sorted. */
const RAMP = [
  '000000', '430000', '4f0000', '5b0000', '670000', '730000', '7f0000',
  '8b0000', '9b0000', 'a70000', 'b30000', 'bf0000', 'cb0000', 'd70000',
  'e30000', 'ef0000', 'ff0000', 'af4300', 'b74700', 'c34f00', 'cb5707',
  'd75f0b', 'df670f', 'eb6f0f', 'f37317', 'ff7f1b', 'ff8f3b', 'ffa35b',
  'ffb37b', 'ffc79b', 'ffd7bb', 'ffff00', 'ffff23', 'ffff47', 'ffff6b',
  'ffebdb', 'ffff8f', 'ffffb3', 'ffffd7', 'ffffff',
];

/** DOOM's tic. Running this at 120 Hz would not look better, only cost more. */
const TIC_MS = 1000 / 35;

/**
 * Grid size, in cells, not pixels.
 *
 * Deliberately small. The fire is pixel art and the coarseness is the look:
 * at 160 across it reads as DOOM, and at 600 across it reads as a stock
 * flame video. It is drawn at this size and scaled up by the browser with
 * nearest-neighbour, which is also why it costs so little.
 */
/**
 * Cell size in CSS pixels, which is what actually has to stay constant.
 *
 * A fixed column count stretches: 160 columns look right across a 390 px
 * phone and come out as nine-pixel blocks across a 1440 px window, which
 * stops reading as pixel art and starts reading as a broken image. The
 * column count follows the viewport instead, so a flame pixel is the same
 * size everywhere.
 */
const CELL_PX = 2.4;
const COLS_MIN = 140;
const COLS_MAX = 460;

/**
 * Tall on purpose, and this is the number that decides how the fire looks.
 *
 * Every row is one chance to lose a step of heat, and the ramp is 40 steps
 * long. At 56 rows the heat could not spend itself before it ran out of
 * screen, so the bottom third stayed pinned at white-hot and the effect read
 * as a glowing slab with flames on top of it. At 80 rows with the cooling
 * below, the ladder is consumed almost exactly over the height: white only
 * at the very base, then orange, then red, then gone.
 */
const ROWS = 80;

/**
 * Chance a cell loses a step of heat on the way up.
 *
 * The one number that decides the whole look. Over 80 rows this spends
 * about 27 of the ramp's 40 rungs, so the fire still has dark red left in
 * it when it reaches the top of the canvas and the mask can fade it into
 * smoke rather than cutting it off. Raise it and you get sparks; drop it
 * and the whole band glows white.
 */
const COOL = 0.34;

export class Fire {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.cols = Math.max(COLS_MIN, Math.min(COLS_MAX,
      Math.round((window.innerWidth || 390) / CELL_PX)));
    canvas.width = this.cols;
    canvas.height = ROWS;

    this.cells = new Uint8Array(this.cols * ROWS);
    this.image = this.ctx.createImageData(this.cols, ROWS);
    this.running = false;
    this.last = 0;
    this.frame = 0;

    // The ramp, unpacked once into the bytes putImageData wants.
    this.rgb = RAMP.map((h) => [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ]);
    this.top = RAMP.length - 1;

    this.tick = this.tick.bind(this);
  }

  /** Light the bottom row. Everything above it is still cold. */
  seed() {
    this.cells.fill(0);
    const floor = (ROWS - 1) * this.cols;
    for (let x = 0; x < this.cols; x++) this.cells[floor + x] = this.top;
  }

  /**
   * One pass of the rule.
   *
   * `rand` does two jobs at once, which is the trick in the original: its low
   * bit decides whether this cell cools by a step, and its whole value
   * decides how far sideways the heat lands. One random number per cell,
   * and the sideways drift is what turns a flat gradient into flames.
   */
  step() {
    const c = this.cells;
    const W = this.cols;
    for (let x = 0; x < W; x++) {
      for (let y = 1; y < ROWS; y++) {
        const src = y * W + x;
        const heat = c[src];
        if (heat === 0) { c[src - W] = 0; continue; }
        // Drift and cooling are two separate rolls here, where the original
        // reuses one. Tying them together fixes the cooling rate at one in
        // two or one in three with nothing in between, and that single
        // number is what decides whether this reads as fire or as sparks:
        // at one in two the heat ran out before the top and all that
        // survived were a few isolated spikes.
        const rand = (Math.random() * 4) | 0;
        const dst = src - W - rand + 1;
        // Clamped to the row so the drift wraps into nothing rather than
        // onto the far edge, which would lay a seam up one side.
        const row = src - W - x;
        if (dst >= row && dst < row + W) {
          c[dst] = heat - (Math.random() < COOL ? 1 : 0);
        }
      }
    }
  }

  paint() {
    const d = this.image.data;
    const c = this.cells;
    for (let i = 0; i < c.length; i++) {
      const [r, g, b] = this.rgb[c[i]];
      const at = i * 4;
      d[at] = r;
      d[at + 1] = g;
      d[at + 2] = b;
      // Index 0 is the cold cell, and cold has to be see-through rather than
      // black: the stone wall behind this has to show above the flames.
      d[at + 3] = c[i] === 0 ? 0 : 255;
    }
    this.ctx.putImageData(this.image, 0, 0);
  }

  tick(now) {
    if (!this.running) return;
    if (now - this.last >= TIC_MS) {
      this.last = now;
      this.step();
      this.paint();
    }
    requestAnimationFrame(this.tick);
  }

  /**
   * Burn it in before the first frame is shown.
   *
   * Heat climbs exactly one row per pass, so a cold start takes ROWS frames
   * — two and a third seconds at 35 Hz — to reach its full height. The menu
   * opened to a thin line of sparks that slowly grew into a fire, which
   * looks like something loading. Running the passes up front costs about a
   * millisecond and a half once, and the menu opens already alight.
   */
  settle() {
    this.seed();
    for (let i = 0; i < ROWS + 12; i++) this.step();
    this.paint();
  }

  start() {
    if (this.running) return;
    this.settle();
    // Someone who asked for less motion still gets the picture, just not the
    // flicker: the settled frame stays as it is.
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    this.running = true;
    this.last = 0;
    requestAnimationFrame(this.tick);
  }

  /** Stopped the moment the match starts: the menu's budget is not the game's. */
  stop() {
    this.running = false;
  }
}

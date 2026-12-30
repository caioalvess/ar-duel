// Your own blood, down the inside of the screen, for as long as you are down.
//
// DOOM changes screens by melting them: the picture is cut into columns, each
// is held back by a random number of steps a neighbour's away from its
// neighbour's, and they slide down one after another. That is `wipe_initMelt`
// and `wipe_doMelt`, and it is the most famous thirty lines in the game. This
// is the same walk along the same columns, and what comes down with them is a
// picture too: DOOM's blood fall, still running, and the face at the bottom
// of its status bar on the day you die.
//
// It is also the clock. It starts at the top when you fall and reaches the
// bottom when your time is up, so how long is left is how much of the room
// you can still see. Then it waits for a touch, and the touch lets it go.

import { INK, PRINT, canvasOf, dither, picture, printed } from './ink.js';
import { view } from './view.js';

/** One square of it, in the page's pixels. */
const CELL = 4;
/** wipe_initMelt keeps its columns within sixteen steps of each other. */
const DEPTH = 16;
/** How long it takes to run off once it is let go. */
const LIFT_MS = 620;
/**
 * How long the fall takes to run down by one square.
 *
 * DOOM's jumps thirty two at a time, four times a second, on a wall at the
 * end of a corridor. This is the whole screen, and red: at that rate every
 * square of it would be a light going on and off. Running, each of them
 * changes about once a second.
 */
const RUN_MS = 70;

/** Lying down, from this wide the words have room beside the score. */
const WIDE = 800;
/** How many squares of the fall are run together, going down. */
const SMEAR = 7;
/** From where it is thick to where the light catches it. */
const TONES = [INK.bloodDark, INK.blood, '#e8415c'];

/** Someone who asked for stillness gets the clock, which is news, and no more. */
const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');

const unit = (v) => Math.max(0, Math.min(1, v));

/** An ink as a canvas keeps it in memory: one number, back to front. */
const packed = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return ((255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
};
const PACKED = TONES.map(packed);

export class Curtain {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    /** 'up' and nothing to see, 'falling', 'down' and waiting, 'lifting'. */
    this.state = 'up';
    this.t0 = 0;
    this.ms = 1;
    this.lag = [];
    this.runs = [];
    /** How light each square of the fall is, 0 to 1. Without it, it is flat. */
    this.fallOf = null;
    this.face = null;
    canvas.hidden = true;
  }

  async load() {
    if (this.fallOf) return;
    const [fall, face] = await Promise.all([
      picture('./assets/doom/bfall1.png'), picture('./assets/doom/stfdead0.png'),
    ]);
    if (face.width) this.face = pixelsOf(printed(face, PRINT.monster));
    this.place();
    if (!fall.width) return;
    const { w, h, px } = pixelsOf(fall);
    // It is painted in fourteen reds, all of them dark. What matters is which
    // are lighter than which, and by how much on the way down: at four times
    // the size it was meant for, its single squares read as grain.
    const red = Array.from({ length: w * h }, (_, i) => {
      let sum = 0;
      for (let k = 0; k < SMEAR; k++) sum += px[((Math.floor(i / w) + k) % h) * w + (i % w)] & 255;
      return sum / SMEAR;
    });
    const ends = [...red].sort((a, b) => a - b);
    const lo = ends[Math.floor(ends.length * 0.03)];
    const hi = ends[Math.floor(ends.length * 0.985)];
    this.fallOf = { w, h, light: Float32Array.from(red, (r) => unit((r - lo) / (hi - lo))) };
  }

  resize() {
    const w = Math.ceil(view.w / CELL);
    const h = Math.ceil(view.h / CELL);
    if (this.canvas.width === w && this.canvas.height === h && this.lag.length) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = `${w * CELL}px`;
    this.canvas.style.height = `${h * CELL}px`;
    this.image = this.ctx.createImageData(w, h);
    this.px = new Uint32Array(this.image.data.buffer);
    this.deal();
    this.place();
  }

  /** Where the face goes on this screen, and where that leaves the words. */
  place() {
    if (!this.face) return;
    this.at = this.faceAt(this.canvas.width, this.canvas.height);
    const end = (this.at.y + this.face.h * this.at.size) * CELL;
    document.documentElement.style.setProperty('--face-end', `${end}px`);
  }

  /** How far behind each column is, and which of them run ahead. */
  deal() {
    const { width: w, height: h } = this.canvas;
    const depth = Math.max(8, Math.round((DEPTH * h) / 100));
    this.lag = [];
    let at = Math.floor(Math.random() * depth);
    for (let x = 0; x < w; x++) {
      // Two columns at a time, as DOOM moves them.
      if (!(x & 1)) at = Math.max(0, Math.min(depth, at + Math.floor(Math.random() * 3) - 1));
      this.lag.push(at);
    }
    this.depth = depth;
    // And here and there one gathers and runs, each at a pace of its own: a
    // thread, or a thread with a drop at the end of it.
    this.runs = [];
    for (let x = 4 + Math.floor(Math.random() * 6); x < w - 4; x += 7 + Math.floor(Math.random() * 11)) {
      this.runs.push({ x, long: 0.16 + Math.random() * 0.34, pace: 0.7 + Math.random() * 0.9, fat: Math.random() < 0.55 });
    }
    // Where on the fall this one starts, so that no two are the same.
    this.from = Math.floor(Math.random() * 64);
  }

  /** Start it down. It takes `ms` to get there. */
  fall(now, ms) {
    this.resize();
    this.deal();
    this.state = 'falling';
    this.t0 = now;
    this.began = now;
    this.ms = Math.max(1, ms);
    this.canvas.hidden = false;
  }

  /** Let it go. */
  lift(now) {
    if (this.state === 'up') return;
    this.state = 'lifting';
    this.t0 = now;
  }

  clear() {
    this.state = 'up';
    this.canvas.hidden = true;
  }

  update(now) {
    if (this.state === 'up') return;
    const t = now - this.t0;
    if (this.state === 'lifting' && t >= LIFT_MS) { this.clear(); return; }
    this.draw(t, still?.matches ? 0 : Math.floor((now - this.began) / RUN_MS));
    if (this.state === 'falling' && t >= this.ms) this.state = 'down';
  }

  /** How far down column `x` has got, in squares. */
  front(x, t) {
    const { height: h } = this.canvas;
    if (this.state !== 'falling') return h;
    const along = unit(t / this.ms);
    // The first of it is there at once: you know you are down before you
    // have read a word. From there it is a clock, and comes down like one.
    const sheet = 2 + (h + this.depth) * (0.05 * unit(t / 160) + 0.95 * along) - this.lag[x];
    return Math.max(0, Math.min(h, Math.round(sheet)));
  }

  /** @param {number} t since this part of it began @param {number} run how far the fall has run */
  draw(t, run) {
    const { width: w, height: h } = this.canvas;
    const { px } = this;
    px.fill(0);

    // How far down each column goes, and how far down its picture has slid.
    const down = new Int16Array(w);
    const slid = new Int16Array(w);
    if (this.state === 'lifting') {
      // wipe_doMelt: it goes the way it came, down, and faster as it goes.
      const gone = unit(t / LIFT_MS) ** 2 * (h + this.depth * 2);
      for (let x = 0; x < w; x++) {
        down[x] = h;
        slid[x] = Math.max(0, Math.round(gone - this.lag[x]));
      }
    } else {
      for (let x = 0; x < w; x++) down[x] = this.front(x, t);
      this.drip(down, unit(t / this.ms));
    }

    for (let x = 0; x < w; x++) {
      const top = slid[x];
      for (let y = top; y < down[x]; y++) px[y * w + x] = this.fluid(x, y - top, run);
      if (this.state === 'lifting' && top < h && top > 0) px[top * w + x] = PACKED[0];
    }
    this.portrait(down, slid);
    if (this.state === 'falling') this.edge(down);
    this.ctx.putImageData(this.image, 0, 0);
  }

  /**
   * One square of the fall.
   *
   * It is laid down twice, the second over to one side and running faster,
   * and the lighter of the two shows: one of them alone is a wall sliding
   * past, and the two together are something thick running down a wall.
   */
  fluid(x, y, run) {
    const { fallOf: f } = this;
    if (!f) return PACKED[1];
    const slow = f.light[((y - run + 8192) % f.h) * f.w + ((x + this.from) % f.w)];
    const fast = f.light[((y - run * 2 + 8192) % f.h) * f.w + ((x + this.from + 29) % f.w)];
    const light = Math.max(slow, fast * 0.8);
    // Mostly blood, thick in the dark of the fall, wet where it is lightest.
    const tone = 0.62 + light * 1.3;
    return PACKED[Math.min(2, Math.floor(tone + dither(x, y) * 0.42))];
  }

  /** The runs, ahead of the sheet they came from. */
  drip(down, along) {
    const { width: w, height: h } = this.canvas;
    for (const run of this.runs) {
      const { x, long, pace, fat } = run;
      const base = down[x];
      run.end = 0;
      if (base >= h || base <= 0) continue;
      const far = Math.round(h * long * Math.min(1, along * 3.4) * Math.min(1, along * 2.2 * pace + 0.25));
      run.end = base + far;
      for (let k = -1; k <= 1; k++) {
        if (x + k >= 0 && x + k < w) down[x + k] = Math.min(h, Math.max(down[x + k], base + far - Math.abs(k)));
      }
      run.fat = fat && far > 9;
    }
  }

  /**
   * Thickness: a dark line under everything that hangs, the drop at the end
   * of a run, and one lit square on the side the light comes from.
   */
  edge(down) {
    const { width: w, height: h } = this.canvas;
    const { px } = this;
    const put = (x, y, tone) => { if (x >= 0 && x < w && y >= 0 && y < h) px[y * w + x] = PACKED[tone]; };
    for (let x = 0; x < w; x++) {
      if (down[x] <= 0 || down[x] >= h) continue;
      put(x, down[x] - 1, 0);
      const beside = down[x + 1] ?? down[x];
      for (let y = Math.max(0, beside); y < down[x] - 1; y++) put(x, y, 0);
    }
    for (const { x, end, fat } of this.runs) {
      if (!end || end >= h + 6) continue;
      if (fat) {
        // Five wide, and round: it is as heavy as the thread will hold.
        for (let y = end - 5; y <= end; y++) {
          const half = y === end - 5 || y === end ? 1 : 2;
          for (let k = -half; k <= half; k++) put(x + k, y, k === half || y === end ? 0 : 1);
        }
        put(x - 1, end - 3, 2);
        put(x - 1, end - 2, 2);
      } else if (end > 6) {
        put(x - 1, end - 5, 2);
        put(x - 1, end - 4, 2);
      }
    }
  }

  /** The face, on whatever of the curtain has come down past it. */
  portrait(down, slid) {
    if (!this.face) return;
    const { width: w, height: h } = this.canvas;
    const { px, at } = this;
    for (let y = 0; y < this.face.h * at.size; y++) {
      const row = Math.floor(y / at.size) * this.face.w;
      for (let x = 0; x < this.face.w * at.size; x++) {
        const ink = this.face.px[row + Math.floor(x / at.size)];
        if (!(ink >>> 24)) continue;
        const cx = at.x + x;
        const cy = at.y + y + slid[cx];
        if (cx >= 0 && cx < w && cy < down[cx] && cy < h) px[cy * w + cx] = ink;
      }
    }
  }

  /**
   * Where the face goes, in squares: over the words upright, and beside them
   * lying down, clear of the score either way. `#down` in styles.css puts the
   * words where this leaves off.
   *
   * As big as a whole number of squares allows, which is what keeps it from
   * going soft: a phone gets it at two, and only a very short one at one.
   */
  faceAt(w, h) {
    const lying = w > h;
    const across = (w * (lying ? 0.26 : 0.6)) / this.face.w;
    const tall = (h * (lying ? 0.98 : 0.42)) / this.face.h;
    const size = Math.max(1, Math.min(3, Math.floor(Math.min(lying ? Math.max(2, across) : across, tall))));
    const fw = this.face.w * size;
    const fh = this.face.h * size;
    if (!lying) return { size, x: Math.round((w - fw) / 2), y: Math.round(h * 0.37 - fh / 2) };
    const along = w * CELL >= WIDE ? 0.74 : 0.67;
    return { size, x: Math.round(w * along - fw / 2), y: Math.round((h - fh) / 2) };
  }
}

/** What is drawn in a picture, one number to a pixel. */
function pixelsOf(img) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const ctx = canvasOf(w, h).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return { w, h, px: new Uint32Array(ctx.getImageData(0, 0, w, h).data.buffer) };
}

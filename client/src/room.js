// The room the menus stand in.
//
// Nobody has been asked for a camera yet, so there is nothing real to show.
// This is a photograph of a living room at the end of the day with its lamps
// lit, cut down to one short list of colours and to the same square dots as
// everything else here. When there is a portal in it, the portal lights it.
//
// It is only ever behind a menu. In a match the picture is the camera's, as
// it comes: this is not on the page then, and nothing in the game puts a
// filter, a tint or a light on what the camera sees.

import { dither, keep } from './ink.js';
import { stage } from './view.js';

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Every colour there is in it: night, water, wood, lamp and portal. */
const PALETTE = [
  '#140b28', '#21143f', '#33205f', '#4a3382', '#664da3', '#8a72c2', '#b5a4de',
  '#102f49', '#154f6b', '#1d758b', '#37a3a8', '#74d3c6', '#c3f3df',
  '#3b1632', '#61223b', '#8f3642', '#bd514b', '#e07c57', '#f5ab69', '#ffd38d', '#fff1c6',
  '#6d1a57', '#a62461', '#e03b67', '#ff6b7a', '#ffa6a0',
].map(rgb);

/** What is left of the daylight. */
const DUSK = [0.5, 0.42, 0.86];
/** The lamps in the photograph: where, how far they reach, how strong. */
const LAMPS = [
  { x: 0.257, y: 0.49, r: 0.17, power: 1.5 },
  { x: 0.54, y: 0.47, r: 0.13, power: 1.3 },
  { x: 0.49, y: 0.25, r: 0.16, power: 0.9 },
];
const LAMPLIGHT = [1.9, 1.05, 0.35];
/** And the portal, which outshines them. */
const GATE = { r: 0.42, power: 3.4, light: [1.5, 0.5, 0.42] };

/** How far the dither pushes a colour toward its neighbours, out of 255. */
const GRAIN = 26;

const byte = (v) => Math.max(0, Math.min(255, v));

/** The closest of them, worked out once for every colour that comes up. */
const nearest = (() => {
  const known = new Map();
  return (red, green, blue) => {
    const [r, g, b] = [byte(red), byte(green), byte(blue)];
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    let best = known.get(key);
    if (best) return best;
    let least = Infinity;
    for (const p of PALETTE) {
      const far = (r - p[0]) ** 2 * 0.9 + (g - p[1]) ** 2 * 1.5 + (b - p[2]) ** 2 * 0.75;
      if (far < least) { least = far; best = p; }
    }
    known.set(key, best);
    return best;
  };
})();

export class MenuRoom {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.photo = null;
    this.focus = { x: 0.5, y: 0.5 };
    this._drawn = '';
    keep(canvas, () => { this._drawn = ''; });
  }

  /**
   * @param {HTMLImageElement} photo
   * @param {{x:number,y:number}} focus the part of it that has to stay in
   *   sight whichever way the phone is held
   */
  set(photo, focus) {
    this.photo = photo;
    this.focus = focus;
  }

  /**
   * Drawn again only when something in it is somewhere else, which is when
   * the phone turns or the portal comes or goes.
   *
   * @param {{x:number,y:number,rx:number}|null} gate a portal standing in it,
   *   in the pixels of the stage
   */
  draw(gate) {
    if (!this.photo?.naturalWidth || !stage.w || !stage.h) return;
    const dpr = window.devicePixelRatio || 1;
    const key = [stage.w, stage.h, dpr, this.focus.x, gate && Math.round(gate.x), gate && Math.round(gate.y)].join();
    if (key === this._drawn) return;
    this._drawn = key;

    // A whole number of the screen's own pixels to a dot, always. Stretching
    // to fit makes one column in twenty wider than its neighbours.
    const wide = stage.w > stage.h;
    const dot = Math.max(1, Math.round((wide ? Math.max(2, stage.h / 160) : 2.5) * dpr)) / dpr;
    const w = Math.ceil(stage.w / dot);
    const h = Math.ceil(stage.h / dot);
    const { canvas, ctx, photo, focus } = this;
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${w * dot}px`;
    canvas.style.height = `${h * dot}px`;

    // `object-fit: cover`, looking at the focus and never past the edge.
    const scale = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
    const pw = photo.naturalWidth * scale;
    const ph = photo.naturalHeight * scale;
    const x0 = Math.max(w - pw, Math.min(0, w / 2 - focus.x * pw));
    const y0 = Math.max(h - ph, Math.min(0, h / 2 - focus.y * ph));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, x0, y0, pw, ph);

    const reach = Math.max(w, h);
    const lights = LAMPS.map((l) => ({
      x: x0 + l.x * pw, y: y0 + l.y * ph, r: l.r * reach, power: l.power, light: LAMPLIGHT,
    }));
    if (gate) lights.push({ ...GATE, x: gate.x / dot, y: gate.y / dot, r: GATE.r * reach });
    const image = ctx.getImageData(0, 0, w, h);
    this.dusk(image.data, w, h, lights);
    ctx.putImageData(image, 0, 0);
  }

  /** The sun goes down on it: what is left of the day, and then the lamps. */
  dusk(px, w, h, lights) {
    const lit = [0, 0, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = (y * w + x) * 4;
        const most = Math.max(px[at], px[at + 1], px[at + 2]);
        const least = Math.min(px[at], px[at + 1], px[at + 2]);
        const push = (dither(x, y) - 0.5) * GRAIN;
        let ink;
        if (most > 189 && most - least < 43 && y < h * 0.62) {
          // White and up high is a window, and what is out there is the sky.
          const down = Math.min(1, y / (h * 0.5));
          ink = nearest(107 + down * 148 + push, 61 + down * 92 + push, 158 - down * 36 + push);
        } else {
          for (let k = 0; k < 3; k++) lit[k] = DUSK[k];
          for (const l of lights) {
            const dx = (x - l.x) / l.r;
            const dy = (y - l.y) / l.r;
            const far = dx * dx + dy * dy;
            const falls = (l.power / (1 + 5 * far)) * Math.max(0, 1 - Math.sqrt(far) * 0.34);
            for (let k = 0; k < 3; k++) lit[k] += l.light[k] * falls;
          }
          ink = nearest(
            px[at] * Math.sqrt(lit[0]) + push,
            px[at + 1] * Math.sqrt(lit[1]) + push,
            px[at + 2] * Math.sqrt(lit[2]) + push,
          );
        }
        px[at] = ink[0];
        px[at + 1] = ink[1];
        px[at + 2] = ink[2];
      }
    }
  }
}

// The inks of the interface, and how the game's art is dressed.
//
// Two different things, on purpose. What you read and press is blue, paper
// and orange, flat, and the same on every screen. What is in the room with
// you, the monsters, the portal and the gun in your hands, keeps the colours
// it was painted in: a little brighter than it came, and with a dark line
// round it, because it was painted for a dark corridor and is about to stand
// in front of somebody's sofa.
//
// The camera is neither. Nothing here, or anywhere else, touches its picture.

export const INK = {
  blue: '#2417c9',
  deep: '#120a63',
  hot: '#ff4a26',
  paper: '#f4f2ff',
  /** What is left of a gauge once it has been spent. */
  spent: '#cfcbf5',
  /** Only ever your own, and only when you are down. */
  blood: '#c8102e',
  bloodDark: '#8c0a2c',
};

/** The line round whatever stands in the room, and the shadow under it. */
export const LINE = '#1b1033';

/**
 * How each kind of thing is dressed.
 *
 * `lift` is how much brighter than it was painted, `rich` how much further
 * from grey, and `outline` the line round it.
 */
export const PRINT = {
  /** What is coming for you. */
  monster: { lift: 1.15, rich: 1.1, outline: LINE },
  /** What is in your hands. */
  mine: { lift: 1.1, rich: 1.1, outline: LINE },
  /**
   * The same, with its own shot shining on it. One small step up and no more:
   * a chaingun does this nine times a second, and a gun that jumped from dark
   * to white at that rate would be a strobe the size of a hand.
   */
  lit: { lift: 1.26, rich: 1.1, outline: LINE },
  /** What burns brings a light line instead of a dark one. */
  fire: { lift: 1.15, outline: '#ffd38d' },
  plasma: { lift: 1.15, outline: '#c3e6ff' },
  /** Too small for a line: it would be more line than blood. */
  blood: { lift: 1.1, rich: 1.1 },
};

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** An ink as three numbers from 0 to 1, for a shader. */
export const unitRgb = (hex) => rgb(hex).map((v) => v / 255);

export function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/**
 * Every picture the game drew once and kept, and how to draw it again.
 *
 * A phone takes its graphics back from a page nobody is looking at, and what
 * was on a canvas goes with them. Nothing says so: the player comes back from
 * answering a message to a match with no gun and no monsters in it, because
 * all of them are on empty canvases. So whatever is kept on one says here how
 * to fill it again, from something that is not on one.
 */
const kept = new Set();

/** @param {HTMLCanvasElement} canvas @param {() => void} again */
export function keep(canvas, again) {
  canvas.again = again;
  kept.add(new WeakRef(canvas));
}

/** In the order they were first drawn, since some are made out of others. */
export function drawAgain() {
  for (const ref of kept) {
    const canvas = ref.deref();
    if (canvas) canvas.again();
    else kept.delete(ref);
  }
}

/**
 * The eight by eight ordered dither, as thresholds between 0 and 1.
 *
 * Bayer's own matrix rather than noise, because its dots land in the same
 * place every time: a wall held still is still, and a gradient is a pattern
 * instead of a crawl.
 */
export const BAYER = (() => {
  const m = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let b = 0; b < 3; b++) {
        const a = (x >> b) & 1;
        const c = (y >> b) & 1;
        v = (v << 2) | ((a ^ c) << 1) | c;
      }
      m.push((v + 0.5) / 64);
    }
  }
  return m;
})();

export const dither = (x, y) => BAYER[(y & 7) * 8 + (x & 7)];

/**
 * Dress a picture.
 *
 * Comes back as a canvas one pixel bigger all round when it has an outline.
 * `pad` says by how much and `art` how big the drawing inside it is, because
 * everything that places a sprite measures the drawing and not the line that
 * was put around it.
 *
 * `suit` recolours whatever is green, which on DOOM's marine is the armour
 * and nothing else: it is how DOOM itself told one player from another.
 *
 * `thin` leaves out every other dot, so that what is behind shows through and
 * what is in front still has hard edges.
 *
 * @param {HTMLImageElement|HTMLCanvasElement} img
 * @param {{lift?: number, rich?: number, suit?: string, outline?: string, thin?: boolean}} how
 */
export function printed(img, { lift = 1, rich = 1, suit, outline, thin } = {}) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const pad = outline ? 1 : 0;
  const c = canvasOf(w + pad * 2, h + pad * 2);
  c.pad = pad;
  c.art = { w, h };
  if (!w || !h) return c;

  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, pad, pad);
  const image = ctx.getImageData(0, 0, c.width, c.height);
  const px = image.data;
  const cloth = suit && rgb(suit);

  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    if (cloth && px[i + 1] > px[i] * 1.12 && px[i + 1] > px[i + 2] * 1.12) {
      const shade = px[i + 1] / 115;
      for (let k = 0; k < 3; k++) px[i + k] = cloth[k] * shade;
    }
    const light = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
    for (let k = 0; k < 3; k++) px[i + k] = (light + (px[i + k] - light) * rich) * lift;
    px[i + 3] = 255;
  }

  if (outline) {
    const [r, g, b] = rgb(outline);
    const solid = new Uint8Array(c.width * c.height);
    for (let i = 0; i < solid.length; i++) solid[i] = px[i * 4 + 3];
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const at = y * c.width + x;
        if (solid[at]) continue;
        const beside = (x > 0 && solid[at - 1]) || (x < c.width - 1 && solid[at + 1])
          || (y > 0 && solid[at - c.width]) || (y < c.height - 1 && solid[at + c.width]);
        if (!beside) continue;
        px[at * 4] = r;
        px[at * 4 + 1] = g;
        px[at * 4 + 2] = b;
        px[at * 4 + 3] = 255;
      }
    }
  }
  if (thin) {
    for (let y = 0; y < c.height; y++) {
      for (let x = y & 1; x < c.width; x += 2) px[(y * c.width + x) * 4 + 3] = 0;
    }
  }
  ctx.putImageData(image, 0, 0);
  keep(c, () => ctx.putImageData(image, 0, 0));
  return c;
}

/** Load one picture. A missing file comes back empty and draws as nothing. */
export async function picture(url) {
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => { /* see above */ });
  return img;
}

/**
 * Put a printed sprite on a page's canvas, at the largest whole number of
 * device pixels that its box has room for. Anything in between blurs one row
 * in three, which is exactly what makes pixel art look cheap.
 *
 * @param {number[]} [inset] room to leave at the sides, and above and below
 * @param {{w:number,h:number}} [as] fit something this big instead, for a row
 *   of different sprites that have to be at one scale
 */
export function fitPrint(canvas, print, { inset = [0, 0], as } = {}) {
  canvas.width = print.width;
  canvas.height = print.height;
  canvas.getContext('2d').drawImage(print, 0, 0);
  const box = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const w = box.clientWidth - inset[0] * 2;
  const h = box.clientHeight - inset[1] * 2;
  if (w <= 0 || h <= 0) return;
  const of = as || { w: print.width, h: print.height };
  const s = Math.max(1, Math.floor(Math.min(w / of.w, h / of.h) * dpr)) / dpr;
  canvas.style.width = `${print.width * s}px`;
  canvas.style.height = `${print.height * s}px`;
}

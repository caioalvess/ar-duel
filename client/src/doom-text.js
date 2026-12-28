// Text in DOOM's own letters.
//
// DOOM has no font file. It has sixty-three pictures, STCFN033 through
// STCFN095 — ASCII '!' to '_' — and a routine that walks a string blitting
// one after another. There is no lowercase at all, which is why every line
// of text in the game is shouted, and that is not a style choice to copy or
// ignore: it is the character set.
//
// They arrive here as one atlas with a JSON of rectangles rather than
// sixty-three files, because a menu draws dozens of glyphs at once and a
// phone opening sixty-three connections to paint a title is absurd. The
// whole alphabet is 2.5 KB.
//
// Rendering is CSS sprites, not canvas: a menu built from canvas is a
// picture of a menu — nothing in it can be focused, read aloud or tabbed
// to. Here each glyph is an <i> with a background offset, the run of them
// is aria-hidden, and the real text sits on the element the browser
// actually cares about.

const ATLAS = './assets/doom/ui/font.png';
const META = './assets/doom/ui/font.json';

let font = null;

/** Load the atlas description once. Safe to call repeatedly. */
export async function loadFont() {
  if (font) return font;
  const meta = await fetch(META).then((r) => r.json());
  font = meta;
  return font;
}

/**
 * Fold a string onto what DOOM can actually draw.
 *
 * Uppercase because there is no lowercase glyph, and accents stripped
 * because there is no 'Ç' or 'Ã' either — the font predates anyone
 * expecting it to spell Portuguese. Decomposing first means 'Ç' becomes
 * 'C' plus a mark that gets dropped, which is far better than the glyph
 * going missing and the word losing a letter.
 */
export function foldToDoom(str) {
  return String(str)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase();
}

/**
 * A run of glyphs for `str`.
 *
 * `scale` is whole pixels per source pixel. Fractional scales put glyph
 * edges between device pixels and the hard edge turns to mush, which is
 * the one thing this font cannot survive, so it is rounded to an integer
 * and never goes below 1.
 */
export function doomText(str, scale = 2) {
  const s = Math.max(1, Math.round(scale));
  // A wrapper, not a bare fragment. The glyphs need `display: block` inside
  // a flex line to have any height at all, and that rule lives on `.dt`.
  // Returning loose <i> elements meant every caller that did not add the
  // class got a run of zero-height inline boxes — present in the DOM, the
  // right size in their own styles, and invisible.
  const frag = document.createElement('span');
  frag.className = 'dt';
  if (!font) return frag;

  for (const ch2 of foldToDoom(str)) {
    if (ch2 === ' ') {
      const sp = document.createElement('i');
      // DOOM's own space: four pixels, not a glyph.
      sp.style.width = `${4 * s}px`;
      sp.style.height = `${font.line * s}px`;
      frag.append(sp);
      continue;
    }
    const g = font.glyphs[ch2];
    if (!g) continue;
    const el = document.createElement('i');
    el.style.width = `${g.w * s}px`;
    el.style.height = `${g.h * s}px`;
    el.style.backgroundImage = `url(${ATLAS})`;
    el.style.backgroundSize = `${font.atlas[0] * s}px ${font.atlas[1] * s}px`;
    el.style.backgroundPosition = `-${g.x * s}px -${g.y * s}px`;
    frag.append(el);
  }
  return frag;
}

/**
 * Put DOOM lettering on an element without taking its text away.
 *
 * The glyphs are decoration — `aria-hidden` — and the real string stays on
 * the element as its accessible name. A screen reader, a search, and
 * find-in-page all still see words; the eye sees 1993.
 */
export function setDoomText(el, str, scale = 2) {
  const run = doomText(str, scale);
  run.setAttribute('aria-hidden', 'true');

  if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', str);
  el.replaceChildren(run);
  return el;
}

/**
 * The biggest whole scale at which `str` still fits in `available` pixels.
 *
 * Whole, because a fractional scale lands glyph edges between device pixels
 * and the hard edge turns to mush — which is the one thing this font cannot
 * survive. So the title steps 5, 4, 3 as the screen narrows instead of
 * shrinking smoothly, and every step is sharp.
 */
export function fitScale(str, available, want = 2) {
  const unit = doomWidth(str, 1);
  if (!unit || !available) return Math.max(1, want);
  return Math.max(1, Math.min(want, Math.floor(available / unit)));
}

/** How wide a string will be, before drawing it. */
export function doomWidth(str, scale = 2) {
  if (!font) return 0;
  const s = Math.max(1, Math.round(scale));
  let w = 0;
  for (const c of foldToDoom(str)) {
    if (c === ' ') { w += 4 * s; continue; }
    const g = font.glyphs[c];
    if (g) w += g.w * s;
  }
  return w;
}

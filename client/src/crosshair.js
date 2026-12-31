// The crosshair, and nothing else.
//
// DOOM does not have one. In 1993 the weapon in the middle of the screen WAS
// the sight, which is why getting the barrel onto the centre line matters more
// than anything in this file.
//
// Life and shots used to stand round it, two arcs with their numbers, on the
// reasoning that the eye is already here. So is whoever you are aiming at, and
// on a phone the arcs were half as wide as the screen: they covered the one
// thing worth looking at. Now they are where nothing happens, in hud.js, and
// all that comes to the middle is what stops you shooting, for as long as it
// does: while the weapon loads the cross is a ring that closes.
//
// Drawn on the gun's own canvas rather than in the page: two layers with
// their own rounding can disagree about where the middle is by a pixel, and
// the middle is the only thing a crosshair has to be right about.

import { INK } from './ink.js';

const TAU = Math.PI * 2;

/** The ring takes up what the cross does, and closes in this many steps. */
const RING = 18;
const RING_STEPS = 16;
/** The one that closes while somebody is recorded. */
const RECORD = 46;

const UP_DOWN = [[0, 1], [0, -1]];
const ALL_ROUND = [...UP_DOWN, [1, 0], [-1, 0]];

const KICK_MS = 150;
const HIT_MS = 240;
const HURT_MS = 900;
/** How far out the mark for where a hit came from stands. */
const HURT_RADIUS = 60;

/** Never nearer than this, or there is no room between a shotgun's brackets. */
const CONE_MIN = 20;

export class Crosshair {
  constructor() {
    this.locked = false;
    this.kickAt = -Infinity;
    this.hitAt = -Infinity;
    this.hitKind = '';
    this.hurts = [];
  }

  reset() {
    this.locked = false;
    this.hurts.length = 0;
    this.kickAt = -Infinity;
    this.hitAt = -Infinity;
  }

  kick(now) {
    this.kickAt = now;
  }

  /** The shot landed: `''`, `'head'` or `'kill'`. Same mark, louder. */
  hit(now, kind = '') {
    this.hitAt = now;
    this.hitKind = kind;
  }

  /** Somebody hit you, from `bearing`: radians, 0 is ahead, right is positive. */
  hurt(now, bearing) {
    this.hurts.push({ at: now, bearing });
    if (this.hurts.length > 3) this.hurts.shift();
  }

  /**
   * @param {CanvasRenderingContext2D} ctx the gun's canvas
   * @param {object} o
   * @param {number} o.now   frame clock, milliseconds
   * @param {number} o.u     canvas pixels to one of the page's
   * @param {number} o.cone  where half of a spread lands, in canvas pixels
   *   from the middle; 0 for a weapon that fires one thing straight
   * @param {boolean} o.ready the weapon is up
   * @param {number} o.loading how far through loading it is, 0 to 1; 1 when it
   *   is not
   * @param {number} o.mid   how far down the middle of the lens is
   * @param {number|null} [o.record] how much of somebody has been recorded, 0
   *   to 1, or null when nobody is being
   */
  draw(ctx, { now, u, cone, ready, loading, mid, record = null }) {
    const kick = Math.max(0, 1 - (now - this.kickAt) / KICK_MS);
    this.drawHurts(ctx, now, u, mid);
    ctx.save();
    ctx.translate(ctx.canvas.width / 2, mid);
    ctx.scale(u, u);
    ctx.lineCap = 'butt';

    // Light with a dark line round it, which shows on anything a camera might
    // be looking at, until there is something under it to shoot. Then it is
    // orange, closes in and has a dot in the middle. That is the only word the
    // game says about who is a target: nothing is drawn on the person.
    const on = this.locked;
    const [core, line] = on ? [INK.hot, INK.paper] : [INK.paper, INK.deep];
    // The shot that empties a super shotgun is still a shot: the cross jumps
    // first, and then it is loading.
    const busy = loading < 1 && !kick;
    if (busy) this.drawRing(ctx, loading, core);
    else {
      ctx.globalAlpha = ready ? 1 : 0.4;
      this.drawCross(ctx, kick * 4 - (on ? 2 : 0), core, line, cone > 0 ? UP_DOWN : ALL_ROUND);
      if (cone > 0) this.drawCone(ctx, Math.max(CONE_MIN + kick * 6, (cone / u) * (1 + kick * 0.5)), core, line);
    }
    if (record !== null) this.drawRecord(ctx, record);
    if (on || busy) {
      ctx.fillStyle = busy ? INK.deep : line;
      ctx.fillRect(-4, -4, 8, 8);
      ctx.fillStyle = core;
      ctx.fillRect(-2, -2, 4, 4);
    }

    const since = now - this.hitAt;
    if (since < HIT_MS) {
      const far = this.hitKind === 'kill' ? 15 : 12;
      const out = far + (since / HIT_MS) * 6;
      const long = this.hitKind ? 11 : 7;
      ctx.globalAlpha = 1;
      ctx.lineCap = 'butt';
      for (const [ink, wide, more] of [[INK.paper, 9, 2], [this.hitKind === 'kill' ? INK.hot : INK.deep, 4, 0]]) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = wide;
        ctx.beginPath();
        for (const x of [-1, 1]) {
          for (const y of [-1, 1]) {
            ctx.moveTo(x * (out - more), y * (out - more));
            ctx.lineTo(x * (out + long + more), y * (out + long + more));
          }
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawCross(ctx, open, core, line, arms) {
    for (const [ink, wide, more] of [[line, 9, 2], [core, 4, 0]]) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = wide;
      ctx.beginPath();
      for (const [x, y] of arms) {
        ctx.moveTo(x * (7 + open), y * (7 + open));
        ctx.lineTo(x * (20 + open + more), y * (20 + open + more));
      }
      ctx.stroke();
    }
  }

  /**
   * A shotgun does not fire at a point. The brackets stand where half the
   * pellets land, off the same numbers the shot is rolled with, and jump when
   * it goes off. They are its arms on either side: with both, it was six marks
   * to say what four say.
   */
  drawCone(ctx, at, core, line) {
    ctx.lineCap = 'square';
    for (const [ink, wide] of [[line, 8], [core, 3]]) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = wide;
      ctx.beginPath();
      for (const side of [-1, 1]) {
        ctx.moveTo(side * (at - 4), -9);
        ctx.lineTo(side * at, -9);
        ctx.lineTo(side * at, 9);
        ctx.lineTo(side * (at - 4), 9);
      }
      ctx.stroke();
    }
  }

  /**
   * Instead of the cross, and no bigger: what is coming at you is behind it.
   * Dark whether there is somebody there or not, because what has yet to load
   * is most of it, and in paper that was a white tyre in the middle of the room.
   */
  drawRing(ctx, loading, core) {
    const done = Math.floor(loading * RING_STEPS) / RING_STEPS;
    for (const [ink, wide, part] of [[INK.deep, 8, 1], [core, 4, done]]) {
      if (!part) continue;
      ctx.strokeStyle = ink;
      ctx.lineWidth = wide;
      ctx.beginPath();
      ctx.arc(0, 0, RING, -TAU / 4, -TAU / 4 + part * TAU);
      ctx.stroke();
    }
  }

  /**
   * Round the cross, and larger: nobody is shooting yet, so there is room for
   * it, and it is all there is to look at. A quarter of the way is a quarter
   * of the ring.
   */
  drawRecord(ctx, done) {
    const steps = Math.round(done * RING_STEPS) / RING_STEPS;
    for (const [ink, wide, part] of [[INK.deep, 14, 1], [INK.paper, 8, 1], [INK.hot, 8, steps]]) {
      if (!part) continue;
      ctx.strokeStyle = ink;
      ctx.lineWidth = wide;
      ctx.beginPath();
      ctx.arc(0, 0, RECORD, -TAU / 4, -TAU / 4 + part * TAU);
      ctx.stroke();
    }
  }

  drawHurts(ctx, now, u, mid) {
    if (!this.hurts.length) return;
    this.hurts = this.hurts.filter((h) => now - h.at < HURT_MS);
    ctx.save();
    ctx.translate(ctx.canvas.width / 2, mid);
    ctx.scale(u, u);
    for (const { at, bearing } of this.hurts) {
      const left = 1 - (now - at) / HURT_MS;
      const middle = bearing - TAU / 4;
      const half = 0.42;
      for (const [ink, wide, more] of [[INK.paper, 5, 0.04], [INK.hot, 0, 0]]) {
        ctx.strokeStyle = ink;
        // It thins out instead of fading: there is no such thing as half an ink.
        ctx.lineWidth = Math.max(1, 10 * Math.min(1, left * 1.6)) + wide;
        ctx.beginPath();
        ctx.arc(0, 0, HURT_RADIUS, middle - half - more, middle + half + more);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

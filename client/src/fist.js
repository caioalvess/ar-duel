// The fist: a second thing on the weapon's canvas, on a clock of its own.
//
// It is not one of the weapon's states. The gun may be loading, turning its
// barrels or closing its breech when it is time to hit something, and all of
// that goes on under the arm; it just has to be out of the way, all of it, for
// as long as the arm is there. So this says where the arm is and how far down
// that takes the gun, and `place` in doom-weapon.js does the rest.

import { FIST, PIXEL_ASPECT, TIC_MS } from './arsenal.js';

/** The bottom of the drawings, in DOOM's lines: what stands on the edge of the
 *  screen. And the top of the highest of them, off that. */
const PIN = 208;
const TALL = 92;
/** Lying down there is less room under the crosshair than the arm is long. It
 *  may go this far past it, as a share of what there is. */
const OVER = 1.14;
/** How far under the edge it comes from and goes back to, in lines. */
const UNDER = 40;
/** And how far past straight it goes as it lands, and for how many tics: as
 *  much as there is of the longest drawing under the edge, and no more. */
const JOLT = 4;
const JOLT_TICS = 1.6;

const unit = (v) => Math.max(0, Math.min(1, v));

export class Fist {
  constructor() {
    /** When the key was pressed, on the frame clock. */
    this.t0 = -Infinity;
    this.uy = 1;
  }

  throw(now) {
    this.t0 = now;
  }

  stop() {
    this.t0 = -Infinity;
  }

  /** Is the gun out of the way because of it? */
  busy(now) {
    return now - this.t0 < FIST.gun.home * TIC_MS;
  }

  /** How far out of the way, 0 to 1: and 1 is off the screen. */
  drop(now) {
    if (!this.busy(now)) return 0;
    const t = (now - this.t0) / TIC_MS;
    const { down, up, home } = FIST.gun;
    return t < up ? unit(t / down) : 1 - unit((t - up) / (home - up));
  }

  /**
   * As large as the gun is upright, and no taller than there is room for.
   *
   * @param {number} pixel canvas pixels to one of DOOM's lines, upright
   */
  compose(w, h, mid, pixel) {
    this.uy = Math.min(pixel, ((h - mid) * OVER) / TALL);
    this.squeeze = Math.min(1, w / (this.uy / PIXEL_ASPECT) / 320);
  }

  /** @param {object} weapon whose canvas, pictures and offsets these are */
  draw(ctx, weapon, now) {
    const { states, gun } = FIST;
    let t = (now - this.t0) / TIC_MS - gun.down;
    if (t < 0) return;
    let i = 0;
    while (i < states.length && t >= states[i].tics) t -= states[i++].tics;
    if (i >= states.length) return;
    const { frame, tics, lands } = states[i];
    const box = weapon.box(frame);
    if (!box) return;

    let sink = 0;
    if (!i) sink = UNDER * (1 - t / tics);
    else if (i === states.length - 1) sink = UNDER * (t / tics);
    else if (lands) sink = -JOLT * Math.exp(-t / JOLT_TICS);

    const print = weapon.images.get(frame).mine;
    const { pad } = print;
    // The frame it starts and ends on has both fists in it. The other hand is
    // busy keeping hold of a gun.
    const from = i && i < states.length - 1 ? 0 : Math.round(print.width / 2);
    const { uy } = this;
    const ux = uy / PIXEL_ASPECT;
    const left = box.left - pad + from - FIST.axis + FIST.drift[frame] * (this.squeeze - 1);
    const x0 = Math.round(weapon.canvas.width / 2 + left * ux);
    const x1 = Math.round(weapon.canvas.width / 2 + (left + print.width - from) * ux);
    const y0 = Math.round(weapon.canvas.height - (PIN - box.top + pad - sink) * uy);
    const y1 = Math.round(y0 + print.height * uy);
    ctx.drawImage(print, from, 0, print.width - from, print.height, x0, y0, x1 - x0, y1 - y0);
  }
}

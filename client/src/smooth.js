// One Euro filter.
//
// The detector re-estimates every box from scratch each frame, so a perfectly
// still person still wobbles a few pixels. A plain low-pass would fix that and
// add lag to real movement, which is worse: the box would trail behind someone
// walking and shots would land where they used to be.
//
// One Euro solves exactly this by making the cutoff follow speed — heavy
// smoothing while the value is nearly still, almost none while it is moving.
// Casiez, Roussel & Vogel, CHI 2012.

function alpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

class Axis {
  constructor(minCutoff, beta, dCutoff) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
  }

  filter(value, dt) {
    if (this.x === null || !(dt > 0)) {
      this.x = value;
      return value;
    }
    const dRaw = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (dRaw - this.dx);
    // Faster movement raises the cutoff, so the filter gets out of the way.
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

export class BoxSmoother {
  /**
   * @param {number} minCutoff lower = steadier when still
   * @param {number} beta higher = quicker to follow real movement
   */
  constructor(minCutoff = 1.0, beta = 0.008, dCutoff = 0.3) {
    this.axes = ['x', 'y', 'w', 'h'].map(() => new Axis(minCutoff, beta, dCutoff));
    this.lastAt = 0;
  }

  /** @returns {{x:number,y:number,w:number,h:number}} smoothed copy */
  apply(box, at) {
    const dt = this.lastAt ? (at - this.lastAt) / 1000 : 0;
    this.lastAt = at;
    const [fx, fy, fw, fh] = this.axes;
    return {
      ...box,
      x: fx.filter(box.x, dt),
      y: fy.filter(box.y, dt),
      w: fw.filter(box.w, dt),
      h: fh.filter(box.h, dt),
    };
  }
}

/** Overlap between two boxes, 0 to 1. Used only to pair a box with its past. */
export function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (!inter) return 0;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

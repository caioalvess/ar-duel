// What colour is the light in the room the player is actually standing in?
//
// A weapon drawn with fixed studio lighting always looks pasted onto the
// camera feed: the room is dim and the gun is bright, or the room is a sunlit
// kitchen and the gun stays grey. The eye catches that instantly, long before
// it notices polygon count.
//
// The fix is cheap because the frame is already in memory. The detector draws
// every frame into a 320x320 canvas; squeezing that down to a single pixel
// costs one drawImage and a four-byte read, and gives the average colour and
// brightness of whatever the camera is pointing at.
//
// Only the picture area is sampled, never the letterbox bars — averaging the
// black padding in would drag the room darker the more portrait the phone is.

const SMOOTH = 0.12;      // per sample; the room's light does not jump
const EVERY_MS = 160;     // ~6 Hz is far more than ambient light needs

export class Ambient {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.at = 0;
    /** Mean linear-ish colour of the view, 0..1. Starts at a neutral room. */
    this.r = 0.5;
    this.g = 0.5;
    this.b = 0.5;
    /** Perceived brightness, 0..1. */
    this.lum = 0.5;
  }

  /**
   * @param {OffscreenCanvas|HTMLCanvasElement} src frame already drawn
   * @param {number} sx,sy,sw,sh the picture area inside src, excluding bars
   */
  sample(src, sx, sy, sw, sh, now) {
    if (now - this.at < EVERY_MS) return;
    this.at = now;

    if (!this.ctx) {
      const C = typeof OffscreenCanvas === 'function' ? OffscreenCanvas : null;
      this.canvas = C ? new C(1, 1) : document.createElement('canvas');
      if (!C) { this.canvas.width = 1; this.canvas.height = 1; }
      this.ctx = this.canvas.getContext('2d', { alpha: false, willReadFrequently: true });
      if (!this.ctx) return;
    }

    try {
      // Destination 1x1: the browser box-filters the whole region for us.
      this.ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 1, 1);
      const d = this.ctx.getImageData(0, 0, 1, 1).data;
      const r = d[0] / 255;
      const g = d[1] / 255;
      const b = d[2] / 255;
      this.r += (r - this.r) * SMOOTH;
      this.g += (g - this.g) * SMOOTH;
      this.b += (b - this.b) * SMOOTH;
      this.lum = 0.2126 * this.r + 0.7152 * this.g + 0.0722 * this.b;
    } catch {
      // A tainted or zero-sized source: keep the last reading rather than
      // flickering the lighting. Never let this throw into the capture loop.
    }
  }
}

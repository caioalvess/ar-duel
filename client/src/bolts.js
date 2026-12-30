// The plasma ball: MT_PLASMA, the one shot in this arsenal you can see.
//
// Every other weapon here is hitscan and DOOM draws nothing between the gun
// and the target. Plasma is an object — 25 map units a tic, two frames in
// flight, five for the burst — and a plasma rifle that flashes with nothing
// coming out of it is a broken one, which is what this game had.
//
// Drawn on the weapon's canvas, behind the gun, in real perspective: the
// ball leaves the muzzle and closes on the exact line the crosshair was on
// when it was fired. That line is kept as a direction in the ROOM, so if you
// swing away mid-flight the shot stays where it was going.

import { Vector3 } from 'three';
import { TIC_MS, PIXEL_ASPECT, UNIT_M } from './arsenal.js';
import { PRINT, picture, printed } from './ink.js';

const FLY = ['plssa0', 'plssb0'];
const FLY_TICS = 6;
const BURST = ['plsea0', 'plseb0', 'plsec0', 'plsed0', 'plsee0'];
const BURST_TICS = 4;

/** How far ahead of the eye the muzzle is taken to be. */
const MUZZLE_M = 1.1;
/** With nobody in the way it goes this far and is gone. */
const RANGE_M = 14;

/**
 * Size against its true size in the room.
 *
 * A phone lens sees a third of DOOM's ninety degrees, so at true scale a
 * ball that has just left the gun covers most of the screen.
 */
const SHRINK = 0.55;

export class Bolts {
  constructor(sfx) {
    this.sfx = sfx;
    this.images = new Map();
    this.offsets = {};
    this.live = [];
    this._p = new Vector3();
  }

  async load() {
    this.offsets = await fetch('./assets/doom/offsets.json').then((r) => r.json());
    await Promise.all([...FLY, ...BURST].map(async (n) => {
      const img = await picture(`./assets/doom/${n}.png`);
      if (img.width) this.images.set(n, printed(img, PRINT.plasma));
    }));
    return this;
  }

  /**
   * @param {number} at     when it was fired, on the frame clock
   * @param {Vector3} dir   unit vector in the room, from the eye
   * @param {number} speed  metres a second
   * @param {number} [dist] metres to whatever it is going to hit
   * @param {Function} [onArrive]
   */
  fire({ at, dir, speed, dist = 0, onArrive }) {
    this.live.push({
      at, dir: dir.clone(), speed, onArrive,
      stop: dist > 0 ? Math.max(dist, MUZZLE_M) : RANGE_M,
      hits: dist > 0,
      burstAt: 0,
    });
  }

  clear() {
    this.live.length = 0;
  }

  update(now) {
    for (const b of this.live) {
      if (b.burstAt) {
        b.done = now - b.burstAt >= BURST.length * BURST_TICS * TIC_MS;
        continue;
      }
      const flight = ((b.stop - MUZZLE_M) / b.speed) * 1000;
      if (now - b.at < flight) continue;
      if (!b.hits) { b.done = true; continue; }
      b.burstAt = b.at + flight;
      this.sfx?.play?.('burst', { volume: 0.5 });
      b.onArrive?.();
    }
    this.live = this.live.filter((b) => !b.done);
  }

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} view
   * @param {import('three').Camera} view.camera
   * @param {number} view.lens   focal length in canvas pixels
   * @param {number} view.now
   * @param {number} view.muzzleY where the barrel is, in canvas pixels
   * @param {number} view.mid    and the crosshair, which is the middle of
   *   what the camera sees and not always the middle of this canvas
   * @param {number} view.tall   the height of what the camera sees
   */
  draw(ctx, { camera, lens, now, muzzleY, mid, tall }) {
    if (!this.live.length) return;
    const w = ctx.canvas.width;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    // Farthest first, so a stream of them overlaps the right way round.
    for (const b of this.live) {
      const z = b.burstAt ? b.stop
        : Math.min(b.stop, MUZZLE_M + ((now - b.at) / 1000) * b.speed);
      const p = this._p.copy(b.dir).multiplyScalar(20).add(camera.position).project(camera);
      if (p.z > 1) continue;
      // One at the muzzle, nothing at the far end: the ball starts from the
      // gun and arrives ON the crosshair, wherever the target is standing.
      const near = b.stop > MUZZLE_M
        ? (1 / z - 1 / b.stop) / (1 / MUZZLE_M - 1 / b.stop)
        : 0;
      const x = (p.x * 0.5 + 0.5) * w;
      const y = mid - p.y * 0.5 * tall + (muzzleY - mid) * near;
      const name = b.burstAt
        ? BURST[Math.min(BURST.length - 1, Math.floor((now - b.burstAt) / (BURST_TICS * TIC_MS)))]
        : FLY[Math.floor((now - b.at) / (FLY_TICS * TIC_MS)) % FLY.length];
      const img = this.images.get(name);
      const off = this.offsets[name];
      if (!img || !off) continue;
      // Never wider at the muzzle than it is a stride away.
      const u = (lens * UNIT_M * SHRINK) / Math.max(z, 2.2);
      ctx.drawImage(
        img,
        Math.round(x - (img.width / 2) * (u / PIXEL_ASPECT)),
        Math.round(y - (img.height / 2) * u),
        Math.round(img.width * (u / PIXEL_ASPECT)),
        Math.round(img.height * u),
      );
    }
    ctx.restore();
  }
}

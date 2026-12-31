// What comes out of the guns whose shot you can see: the plasma ball, the
// rocket and the ball of the BFG.
//
// Every other weapon here is hitscan and DOOM draws nothing between the gun
// and the target. These are objects — so many map units a tic, a picture or
// two in flight, a handful for the burst — and a plasma rifle that flashes
// with nothing coming out of it is a broken one, which is what this game had.
//
// Drawn on the weapon's canvas, behind the gun, in real perspective: the
// ball leaves the muzzle and closes on the exact line the crosshair was on
// when it was fired. That line is kept as a direction in the ROOM, so if you
// swing away mid-flight the shot stays where it was going.

import { Vector3 } from 'three';
import { TIC_MS, PIXEL_ASPECT, UNIT_M } from './arsenal.js';
import { PRINT, picture, printed } from './ink.js';

/**
 * Each of them, frame by frame: `fly` goes round for as long as it is in the
 * air, and `burst` once, a picture and its tics.
 *
 * `size` and `burstSize` are against its true size in the room. A phone lens
 * sees a third of DOOM's ninety degrees, so at true scale a ball that has just
 * left the gun covers most of the screen.
 */
const KINDS = {
  // MT_PLASMA. With nobody in the way it goes as far as it goes and is gone.
  plasma: {
    dress: PRINT.plasma,
    fly: ['plssa0', 'plssb0'],
    flyTics: 6,
    size: 0.55,
    burst: [['plsea0', 4], ['plseb0', 4], ['plsec0', 4], ['plsed0', 4], ['plsee0', 4]],
    burstSize: 0.55,
    volume: 0.5,
  },
  // MT_ROCKET, from behind, which is the side whoever fired it sees: S_ROCKET
  // is one picture and S_EXPLODE1 to 3 are the rest.
  rocket: {
    dress: PRINT.fire,
    fly: ['misla5'],
    flyTics: 1,
    size: 0.8,
    burst: [['mislb0', 8], ['mislc0', 6], ['misld0', 4]],
    burstSize: 0.7,
    volume: 0.9,
    always: true,
  },
  // MT_BFG. `after` is A_BFGSpray, on the third of the six.
  bfg: {
    dress: PRINT.plasma,
    fly: ['bfs1a0', 'bfs1b0'],
    flyTics: 4,
    size: 0.42,
    burst: [['bfe1a0', 8], ['bfe1b0', 8], ['bfe1c0', 8], ['bfe1d0', 8], ['bfe1e0', 8], ['bfe1f0', 8]],
    burstSize: 0.5,
    volume: 0.8,
    always: true,
    after: 16,
  },
  // MT_EXTRABFG: what that leaves on everybody it finds. It does not fly.
  spark: {
    dress: PRINT.plasma,
    fly: [],
    burst: [['bfe2a0', 8], ['bfe2b0', 8], ['bfe2c0', 8], ['bfe2d0', 8]],
    burstSize: 0.6,
  },
};

/** What has to be here for one of them, which for the BFG is two. */
const NEEDS = { bfg: ['bfg', 'spark'] };

/** How far ahead of the eye the muzzle is taken to be. */
const MUZZLE_M = 1.1;
/** With nobody in the way it goes this far and is gone. */
const RANGE_M = 14;
/** Never drawn any nearer than this: a ball at the muzzle is no wider than it
 *  is a stride away, and an explosion in your face still leaves a room. */
const NEAREST_M = 2.2;
const BURST_NEAREST_M = 3.2;

export class Bolts {
  constructor(sfx) {
    this.sfx = sfx;
    this.images = new Map();
    this.offsets = null;
    this.live = [];
    this._p = new Vector3();
  }

  /** The pictures of one of them, once. */
  async load(kind) {
    this.offsets ||= fetch('./assets/doom/offsets.json').then((r) => r.json());
    const files = (NEEDS[kind] || [kind]).flatMap((k) => (
      [...KINDS[k].fly, ...KINDS[k].burst.map(([n]) => n)].map((n) => [n, KINDS[k].dress])));
    const offsets = await this.offsets;
    await Promise.all(files.map(async ([n, dress]) => {
      if (this.images.has(n)) return;
      const img = await picture(`./assets/doom/${n}.png`);
      if (img.width && offsets[n]) this.images.set(n, { print: printed(img, dress), off: offsets[n] });
    }));
    return this;
  }

  /**
   * @param {string} name   one of KINDS
   * @param {number} at     when it was fired, on the frame clock
   * @param {Vector3} dir   unit vector in the room, from the eye
   * @param {number} speed  metres a second
   * @param {number} [dist] metres to whatever it is going to hit
   * @param {Function} [onArrive]
   * @param {Function} [onAfter] for the one that is not over when it lands
   */
  fire({ name, at, dir, speed, dist = 0, onArrive, onAfter }) {
    this.live.push({
      kind: KINDS[name], at, dir: dir.clone(), speed, onArrive, onAfter,
      stop: dist > 0 ? Math.max(dist, MUZZLE_M) : RANGE_M,
      hits: dist > 0 || !!KINDS[name].always,
      burstAt: 0,
    });
  }

  /** One of those that do not fly, at a place in the room. */
  spark(now, place, eye) {
    const dir = place.clone().sub(eye);
    const stop = dir.length();
    this.live.push({ kind: KINDS.spark, at: now, dir: dir.divideScalar(stop || 1), speed: 1, stop, hits: true, burstAt: now });
  }

  clear() {
    this.live.length = 0;
  }

  update(now) {
    for (const b of [...this.live]) {
      if (b.burstAt) {
        const tics = (now - b.burstAt) / TIC_MS;
        if (b.onAfter && tics >= b.kind.after) {
          b.onAfter();
          b.onAfter = null;
        }
        b.done = tics >= b.kind.burst.reduce((n, [, t]) => n + t, 0);
        continue;
      }
      const flight = ((b.stop - MUZZLE_M) / b.speed) * 1000;
      if (now - b.at < flight) continue;
      if (!b.hits) { b.done = true; continue; }
      b.burstAt = b.at + flight;
      this.sfx?.play?.('burst', { volume: b.kind.volume, channel: 'burst', voices: 8 });
      b.onArrive?.();
    }
    this.live = this.live.filter((b) => !b.done);
  }

  /** Which picture of it is up, or null. */
  pictureOf(b, now) {
    const { fly, flyTics, burst } = b.kind;
    if (!b.burstAt) return fly[Math.floor((now - b.at) / (flyTics * TIC_MS)) % fly.length];
    let left = (now - b.burstAt) / TIC_MS;
    for (const [name, tics] of burst) {
      if (left < tics) return name;
      left -= tics;
    }
    return burst[burst.length - 1][0];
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
      const it = this.images.get(this.pictureOf(b, now));
      if (!it) continue;
      const { print, off } = it;
      const u = b.burstAt
        ? (lens * UNIT_M * b.kind.burstSize) / Math.max(z, BURST_NEAREST_M)
        : (lens * UNIT_M * b.kind.size) / Math.max(z, NEAREST_M);
      const ux = u / PIXEL_ASPECT;
      // By its own middle and not by the picture's: they are not all cut the
      // same way round it, and an explosion that jumps about is not one.
      ctx.drawImage(
        print,
        Math.round(x - (b.burstAt ? off.left + print.pad : print.width / 2) * ux),
        Math.round(y - (print.height / 2) * u),
        Math.round(print.width * ux),
        Math.round(print.height * u),
      );
    }
    ctx.restore();
  }
}

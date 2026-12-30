// DOOM's blood, which is three pictures and a rule about damage.
//
// There was a blood effect here before and it was deleted, correctly: it was
// a particle system I invented, with velocities and fades and a colour ramp,
// and none of it was DOOM. This is the actual thing.
//
// `MT_BLOOD` is one mobj with three frames and no behaviour of its own. What
// gives it life is `P_SpawnBlood`, which is six lines:
//
//     th = P_SpawnMobj(x, y, z, MT_BLOOD);
//     th->momz = FRACUNIT*2;
//     th->tics -= P_Random()&3;
//     if (damage <= 12 && damage >= 9)  P_SetMobjState(th, S_BLOOD2);
//     else if (damage < 9)              P_SetMobjState(th, S_BLOOD3);
//
// The damage picks which frame it STARTS on, and the states run C -> B -> A
// at eight tics each. So a heavy hit shows all three frames over 24 tics and
// a graze shows only the last one for eight. Blood volume is not a parameter
// anywhere — it falls out of where in the chain you begin.
//
// One puff per projectile, which is why the server reports how many landed
// rather than only their sum: a shotgun that connects with six pellets has
// to look like six.
//
// It is out in the room and not on the glass. A puff is a place in metres,
// found on the screen again every frame the way a monster is: it falls to the
// floor under it, it is as big as it is near, and it stays where somebody was
// hit while the phone goes on turning. It used to be a pair of pixels, and
// went along with the crosshair.

import { Vector3 } from 'three';
import { PIXEL_ASPECT, UNIT_M } from './arsenal.js';
import { PRINT, picture, printed } from './ink.js';
import { stage } from './view.js';

const TIC = 1 / 35;

/** S_BLOOD1, S_BLOOD2, S_BLOOD3 — eight tics each, and then S_NULL. */
const CHAIN = ['bludc0', 'bludb0', 'bluda0'];
const FRAME_TICS = 8;

/**
 * The kick upward it starts with and the gravity that takes it back: two
 * units a tic and one a tic every tic, in metres and seconds. That is about
 * 3.7 g, and blood really does plummet in DOOM. It lands, and sits there for
 * whatever is left of its three pictures.
 */
const RISE = 2 * 35 * UNIT_M;
const GRAVITY = 35 * 35 * UNIT_M;

/** Half as wide as a chest, in metres: how far apart pellets can land. */
const CHEST_M = 10 * UNIT_M;

/** Nearer the lens than this there is nothing to look at but red. */
const NEAREST_M = 0.3;

export class Blood {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} world the 3D scene, for the camera that stands in it
   */
  constructor(canvas, world) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.world = world;
    this.images = new Map();
    this.offsets = new Map();
    this.drops = [];
    this.ready = false;
    /** How many more frames the canvas has to be wiped for. */
    this.wet = 0;
    canvas.style.visibility = 'hidden';
    this._at = new Vector3();
  }

  async load() {
    if (this.ready) return this;
    const meta = await fetch('./assets/doom/offsets.json').then((r) => r.json());
    for (const name of CHAIN) {
      if (meta[name]) this.offsets.set(name, meta[name]);
      const img = await picture(`./assets/doom/${name}.png`);
      if (img.width) this.images.set(name, printed(img, PRINT.blood));
    }
    this.ready = true;
    this.resize();
    return this;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(stage.w * dpr);
    const h = Math.round(stage.h * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /**
   * Spill blood at a place in the room.
   *
   * @param {Vector3} at      where, in metres; see Game.outThere
   * @param {number} count    projectiles that landed — one puff each
   * @param {{unit:number,steps:number}} table  the weapon's damage roll
   * @param {number} [scatter] how far puffs land from the point given. All
   *   the way when the caller only knows how many hit, and next to nothing
   *   when it knows where each one did.
   */
  spawn(at, count, table, scatter = 1) {
    if (!this.ready) return;
    // DOOM calls P_SpawnBlood once per bullet, with THAT bullet's damage,
    // so a shotgun blast is a mix of frames — some pellets grazed, some
    // bit. The server reports the sum, and dividing it back out gave seven
    // identical puffs, which is the one thing a shotgun never looks like.
    //
    // So the frame is rolled here, on the weapon's own table. That is not
    // the client deciding anything that matters: the damage is already
    // decided and already applied by the server, and this picks nothing but
    // which of three pictures to draw.
    const d = table || { unit: 5, steps: 3 };
    const rollOne = () => d.unit * (1 + Math.floor(Math.random() * d.steps));
    // Sideways as the camera sees it, which is across whoever it is facing.
    const [rx, , rz] = this.world.camera.matrixWorld.elements;

    for (let i = 0; i < Math.max(1, Math.min(count, 24)); i++) {
      // 13 and up starts at the first frame, 9 to 12 at the second, below 9
      // at the last — DOOM's thresholds, untouched. A bullet rolls 5, 10 or
      // 15, which puts one value in each band.
      const hit = rollOne();
      // Pellets arrive on their own trajectories, so they land apart. DOOM
      // gets that for free because each one is traced separately; here the
      // server reports a count, and the spread has to be put back.
      const side = (Math.random() - Math.random()) * CHEST_M * scatter;
      this.drops.push({
        x: at.x + rx * side,
        y: Math.max(0, at.y + (Math.random() - Math.random()) * CHEST_M * 0.7 * scatter),
        z: at.z + rz * side,
        vy: RISE,
        frame: hit >= 13 ? 0 : hit >= 9 ? 1 : 2,
        // th->tics -= P_Random()&3 — the first frame is cut by up to three
        // tics, so a burst of blood does not animate in lockstep.
        t: (Math.random() * 4 | 0) * TIC,
      });
    }
  }

  update(dt) {
    if (!this.drops.length) return;
    for (const d of this.drops) {
      d.t += dt;
      while (d.t >= FRAME_TICS * TIC) {
        d.t -= FRAME_TICS * TIC;
        d.frame++;
      }
      if (!d.y && !d.vy) continue;
      d.vy -= GRAVITY * dt;
      d.y += d.vy * dt;
      // P_ZMovement: `if (mo->z <= mo->floorz) { mo->momz = 0; mo->z = mo->floorz; }`
      if (d.y <= 0) { d.y = 0; d.vy = 0; }
    }
    this.drops = this.drops.filter((d) => d.frame < CHAIN.length);
  }

  draw() {
    // Nothing to draw and nothing left over: the canvas is wiped, and then it
    // is gone, and a phone has one layer the size of the screen less to put
    // together.
    const was = this.wet;
    if (this.drops.length) this.wet = 3;
    else if (this.wet) this.wet--;
    else return;
    if (!was !== !this.wet) this.canvas.style.visibility = this.wet ? '' : 'hidden';

    const { ctx } = this;
    const { width: w, height: h } = this.canvas;
    ctx.clearRect(0, 0, w, h);
    if (!this.ready || !this.drops.length) return;

    const { camera } = this.world;
    const lens = (h / 2) * camera.projectionMatrix.elements[5];
    ctx.imageSmoothingEnabled = false;
    for (const d of this.drops) {
      const name = CHAIN[d.frame];
      const img = this.images.get(name);
      const off = this.offsets.get(name);
      if (!img || !off) continue;
      const eye = this._at.set(d.x, d.y, d.z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -eye.z;
      if (depth < NEAREST_M) continue;
      // A DOOM sprite hangs off its own offsets: leftoffset is the distance
      // from the left edge to the thing's centre, topoffset from the top to
      // its base. Same rule the weapon uses, same reason.
      const line = Math.max(0.6, (UNIT_M * lens) / depth);
      const across = line / PIXEL_ASPECT;
      ctx.drawImage(
        img,
        w / 2 + (eye.x / depth) * lens - (off.left + img.pad) * across,
        h / 2 - (eye.y / depth) * lens - (off.top + img.pad) * line,
        img.width * across, img.height * line,
      );
    }
  }

  clear() {
    this.drops.length = 0;
  }
}

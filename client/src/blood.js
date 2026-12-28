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

const TIC = 1 / 35;

/** S_BLOOD1, S_BLOOD2, S_BLOOD3 — eight tics each. */
const CHAIN = ['bludc0', 'bludb0', 'bluda0'];
const FRAME_TICS = 8;

/**
 * DOOM's player is 56 map units tall, and the blood sprites are sized
 * against that. Scaling by the target's height on screen is what keeps a
 * hit on somebody across the room small and a hit at arm's length big,
 * without a distance term anywhere.
 */
const DOOM_BODY_UNITS = 56;

/** A_SpawnBlood's upward kick, and the gravity that takes it back. */
const RISE_UNITS_PER_TIC = 2;
const GRAVITY_UNITS_PER_TIC2 = 1;

export class Blood {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.images = new Map();
    this.offsets = new Map();
    this.drops = [];
    this.ready = false;
    this.unit = 1;
  }

  async load() {
    if (this.ready) return this;
    const meta = await fetch('./assets/doom/offsets.json').then((r) => r.json());
    for (const name of CHAIN) {
      if (meta[name]) this.offsets.set(name, meta[name]);
      const img = new Image();
      img.src = `./assets/doom/${name}.png`;
      await img.decode().catch(() => { /* a missing frame draws as nothing */ });
      this.images.set(name, img);
    }
    this.ready = true;
    this.resize();
    return this;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.dpr = dpr;
  }

  /**
   * Spill blood at a point on screen.
   *
   * @param {number} x        CSS pixels
   * @param {number} y        CSS pixels
   * @param {number} count    projectiles that landed — one puff each
   * @param {{unit:number,steps:number}} table  the weapon's damage roll
   * @param {number} bodyPx   the target's height on screen, for scale
   * @param {number} floorY   where the target's feet are, in CSS pixels
   */
  spawn(x, y, count, table, bodyPx, floorY) {
    if (!this.ready) return;
    const dpr = this.dpr || 1;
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
    const scale = Math.max(0.6, (bodyPx * dpr) / DOOM_BODY_UNITS);
    // DOOM's floor check, which is the piece that makes the fall look
    // right: `if (mo->z <= mo->floorz) { mo->z = mo->floorz; momz = 0; }`.
    // DOOM's gravity is about 3.7g and blood really does plummet — but it
    // lands, and then sits there for the rest of its eight-tic frame.
    // Without a floor it fell two and a half thousand pixels in two thirds
    // of a second and left the screen before the second frame.
    //
    // The target's feet are the floor. If there is no body to read, a body
    // height below the impact is close enough and still bounded.
    const ground = (floorY !== undefined ? floorY : y + bodyPx) * dpr;

    for (let i = 0; i < Math.max(1, Math.min(count, 24)); i++) {
      // 13 and up starts at the first frame, 9 to 12 at the second, below 9
      // at the last — DOOM's thresholds, untouched. A bullet rolls 5, 10 or
      // 15, which puts one value in each band.
      const hit = rollOne();
      const start = hit >= 13 ? 0 : hit >= 9 ? 1 : 2;
      // Pellets arrive on their own trajectories, so they land apart. DOOM
      // gets that for free because each one is traced separately; here the
      // server reports a count, and the spread has to be put back.
      const spread = bodyPx * dpr * 0.18;
      this.drops.push({
        x: x * dpr + (Math.random() - Math.random()) * spread,
        y: y * dpr + (Math.random() - Math.random()) * spread * 0.7,
        // th->momz = FRACUNIT*2, in units per tic, converted to per second.
        vy: -RISE_UNITS_PER_TIC * 35 * scale,
        scale,
        ground,
        frame: start,
        // th->tics -= P_Random()&3 — the first frame is cut by up to three
        // tics, so a burst of blood does not animate in lockstep.
        t: (Math.random() * 3 | 0) * TIC,
      });
    }
  }

  update(dt) {
    if (!this.drops.length) return;
    const g = GRAVITY_UNITS_PER_TIC2 * 35 * 35;
    for (const d of this.drops) {
      d.t += dt;
      while (d.t >= FRAME_TICS * TIC) {
        d.t -= FRAME_TICS * TIC;
        d.frame++;
      }
      if (d.y < d.ground) {
        d.vy += g * d.scale * dt;
        d.y += d.vy * dt;
        if (d.y >= d.ground) { d.y = d.ground; d.vy = 0; }
      }
    }
    this.drops = this.drops.filter((d) => d.frame < CHAIN.length);
  }

  draw() {
    const ctx = this.ctx;
    const { width: w, height: h } = this.canvas;
    // Cleared every frame whether or not anything is alive, so the last
    // puff does not stay burned onto the canvas after it expires.
    ctx.clearRect(0, 0, w, h);
    if (!this.ready || !this.drops.length) return;

    ctx.imageSmoothingEnabled = false;
    for (const d of this.drops) {
      const name = CHAIN[d.frame];
      const img = this.images.get(name);
      const off = this.offsets.get(name);
      if (!img || !img.width || !off) continue;
      // A DOOM sprite hangs off its own offsets: leftoffset is the distance
      // from the left edge to the thing's centre, topoffset from the top to
      // its base. Same rule the weapon uses, same reason.
      const dw = img.width * d.scale;
      const dh = img.height * d.scale;
      ctx.drawImage(img, d.x - off.left * d.scale, d.y - off.top * d.scale, dw, dh);
    }
  }

  clear() {
    this.drops.length = 0;
  }
}

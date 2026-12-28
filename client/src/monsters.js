// DOOM's monsters, standing on your actual floor.
//
// There is no plane detection here and it is worth being plain about that.
// What makes a monster stay put on the carpet while you turn around is the
// gyroscope: the 3D camera copies the device's orientation every frame and
// sits at eye height, so a thing placed at (x, 0, z) is on the floor plane
// and stays there because the floor is wherever gravity says down is. The
// phone knows down far better than any pixel analysis would.
//
// The one assumption is how high you hold it — world.js puts the camera at
// 1.6 m. Hold it lower and the monsters read as slightly further away; the
// floor they stand on is still the real one, because that part comes from
// the accelerometer and not from a guess.
//
// Everything else is DOOM's, out of info.c: the frame letters, the tic
// counts, the health, the speeds and the damage rolls. They walk at you
// because that is the only thing A_Chase does when it can see you, and it
// is why this needs only the front rotation of each sprite instead of all
// eight — a monster coming for you never shows you its side.

import {
  Sprite, SpriteMaterial, TextureLoader, NearestFilter, Vector3,
} from 'three';

const TIC = 1 / 35;

/**
 * DOOM map units to metres.
 *
 * Fixed by height, not by width: the original's proportions are squat (its
 * player is 56 units tall and 32 wide, barely twice as tall as it is
 * broad), so the two disagree and only one of them can be honoured. In a
 * real room standing next to real furniture it is height that gives the
 * thing away, so 56 units is 1.7 m and the rest follows. The monsters come
 * out between 1.73 and 1.82 m, which is a person.
 */
const UNIT_M = 1.7 / 56;

/**
 * How much of DOOM's speed they keep.
 *
 * The numbers in info.c are tuned against a player who runs at about
 * 8.75 m/s and strafes. You are standing in a room holding a phone, and
 * the most you can do is step backwards. At full speed the demon crosses
 * six metres in a second and a bit, which is not a fight — it is a
 * jump scare with nothing to do about it.
 *
 * Scaled as a group so the ratios survive: the demon is still two and a
 * half times the zombie, which is the thing that makes them read as
 * different animals.
 */
const SPEED_SCALE = 0.38;

/**
 * How often one of them tries something, per second.
 *
 * DOOM lets a monster attack whenever A_Chase sees you and a die roll
 * says so, which is fair there because you are sprinting and strafing.
 * Here you are planted, and two zombies on the first wave took a hundred
 * points off in under four seconds — not a fight, an execution.
 *
 * A quarter of a second of travel plus this rate puts a pair of zombies
 * at roughly thirty damage over the four seconds it takes to shoot them,
 * which leaves the first wave survivable and the fifth not.
 */
const ATTACK_PER_SEC = {
  zombie: 0.5, imp: 0.45, demon: 0.9, cacodemon: 0.5, soul: 0.7,
};

/** A beat after it notices you before it does anything about it. */
const REACTION_S = 0.8;

/** Real gravity, in metres per second squared. */
const GRAVITY = 9.8;

/**
 * Surfaces the monsters can stand on, beyond the floor.
 *
 * Nothing here is guessed. An earlier version invented shelves at
 * furniture heights and random bearings, reasoning that players were
 * already seeing monsters on their sofa by accident so a bit of fake
 * geometry would help. It did the opposite: invented furniture does not
 * line up with real furniture, so instead of a monster on the sofa you get
 * a monster hanging in the air beside it. An illusion that the eye builds
 * is convincing; an illusion contradicted by what the eye can see is just
 * a bug.
 *
 * So surfaces come from measurement now, and the list is empty until
 * something measures them. Empty means floor only, which is never wrong.
 */

/** One walk frame letter repeated: DOOM lists each twice, two tics apart. */
const walkOf = (letters, tics) => letters.flatMap((l) => [[l, tics], [l, tics]]);

/**
 * The bestiary, straight from info.c.
 *
 * `speed` is DOOM's: map units per call of A_Chase, which happens once per
 * walk frame. Divided by the frame's tics it becomes units per tic, and
 * from there metres per second.
 */
export const BESTIARY = {
  zombie: {
    label: 'Zumbi',
    prefix: 'poss',
    hp: 20,
    radius: 20,
    speedUnits: 8,
    walkTics: 4,
    walk: walkOf(['a', 'b', 'c', 'd'], 4),
    // S_POSS_ATK1..3: aims, fires on the middle frame, recovers.
    attack: [['e', 10], ['f', 8], ['e', 8]],
    fireAt: 1,
    pain: [['g', 3], ['g', 3]],
    death: [['h', 5], ['i', 5], ['j', 5], ['k', 5], ['l', -1]],
    // A_PosAttack: a bullet, 3 * (P_Random()%5 + 1).
    ranged: true,
    damage: { unit: 3, steps: 5 },
    // Metres, like every other distance here. This said 24 — DOOM's melee
    // range in map units — and the walk test compares it against a
    // distance in metres, so the zombie decided it was already close
    // enough at nine metres and stood there shooting from across the room.
    reach: 2.0,
    sfx: { sight: 'dsposit1', attack: 'dspistol', pain: 'dspopain', death: 'dspodth1', active: 'dsposact' },
  },

  imp: {
    label: 'Imp',
    prefix: 'troo',
    hp: 60,
    radius: 20,
    speedUnits: 8,
    walkTics: 3,
    walk: walkOf(['a', 'b', 'c', 'd'], 3),
    // S_TROO_ATK1..3. A_TroopAttack claws if it can reach and throws a
    // fireball if it cannot, which is the whole character of the thing.
    attack: [['e', 8], ['f', 8], ['g', 6]],
    fireAt: 2,
    pain: [['h', 2], ['h', 2]],
    death: [['i', 8], ['j', 8], ['k', 6], ['l', 6], ['m', -1]],
    ranged: true,
    projectile: true,
    damage: { unit: 3, steps: 8 },
    reach: 2.0,
    sfx: { sight: 'dsbgsit1', attack: 'dsfirsht', melee: 'dsclaw', pain: 'dspopain', death: 'dsbgdth1', active: 'dsbgact' },
  },

  demon: {
    label: 'Demonio',
    prefix: 'sarg',
    hp: 150,
    radius: 30,
    speedUnits: 10,
    walkTics: 2,
    walk: walkOf(['a', 'b', 'c', 'd'], 2),
    attack: [['e', 8], ['f', 8], ['g', 8]],
    fireAt: 2,
    pain: [['h', 2], ['h', 2]],
    death: [['i', 8], ['j', 8], ['k', 4], ['l', 4], ['m', 4], ['n', -1]],
    // A_SargAttack: teeth only, 4 * (P_Random()%10 + 1), and it is fast.
    ranged: false,
    damage: { unit: 4, steps: 10 },
    reach: 2.0,
    sfx: { sight: 'dssgtsit', attack: 'dssgtatk', pain: 'dsdmpain', death: 'dssgtdth', active: 'dsdmact' },
  },

  /**
   * The cacodemon, which never touches your floor.
   *
   * MF_FLOAT|MF_NOGRAVITY in info.c, and here that is the whole difference:
   * it holds an altitude instead of falling to whatever is under it. Its
   * sprite is two metres across, because DOOM's cacodemon sprite overhangs
   * its 56-unit hitbox badly - which is why `standoff` exists below.
   */
  cacodemon: {
    label: 'Cacodemonio',
    prefix: 'head',
    hp: 400,
    radius: 31,
    speedUnits: 8,
    walkTics: 3,
    // S_HEAD_RUN1 is one frame looping on itself. It is a ball; it has no
    // legs to cycle. What animates it is the bob, not the sprite.
    walk: [['a', 3], ['a', 3]],
    // S_HEAD_ATK1..3: two frames of winding up, then A_HeadAttack.
    attack: [['b', 5], ['c', 5], ['d', 5]],
    fireAt: 2,
    pain: [['e', 3], ['e', 3], ['f', 6]],
    death: [['g', 8], ['h', 8], ['i', 8], ['j', 8], ['k', 8], ['l', -1]],
    ranged: true,
    projectile: true,
    ball: 'bal2',
    // A_HeadAttack's bite, when it can reach: (P_Random()%6 + 1) * 10.
    damage: { unit: 10, steps: 6 },
    reach: 2.0,
    /**
     * Where it stops coming and starts lobbing.
     *
     * This is a departure from A_Chase, which would walk it into melee
     * range, and it is deliberate. A two-metre sprite at a metre and a half
     * fills the phone completely - that is the exact failure the SLAM
     * experiment produced, where the monsters were so close there was
     * nothing on screen but monster. In DOOM you meet a cacodemon across a
     * hall. A room has no hall, so the hall goes into the monster.
     *
     * Measured rather than guessed, because the first guess was wrong: at
     * 3.6 m its sprite came out 374 px tall on a 699 px screen and nearly
     * the full width, which is the failure again. At 5.5 m it is 245 px,
     * about a third of the height - still plainly the biggest thing in the
     * room, with room left over to see the room.
     */
    standoff: 5.5,
    fly: { altitude: 0.75, bob: 0.13, bobHz: 0.42 },
    sfx: { sight: 'dscacsit', attack: 'dsfirsht', pain: 'dsdmpain', death: 'dscacdth', active: 'dsdmact' },
  },

  /** The lost soul: a burning skull that flies at your face. */
  soul: {
    label: 'Alma Perdida',
    prefix: 'skul',
    hp: 100,
    radius: 16,
    /**
     * Not DOOM's 8, and this is the one number here that is invented.
     *
     * MT_SKULL chases at speed 8 over six-tic frames, which works out
     * slower than a zombie - because the lost soul's speed is not in
     * A_Chase at all, it is in A_SkullAttack, which flings it at 20 units a
     * tic in a straight line until it hits something. That charge is a
     * state machine of its own and is not implemented. Without it the thing
     * crawls, and a crawling lost soul is not a lost soul, so the charge is
     * folded into the walk instead: it lands between the zombie and the
     * demon, which is where it belongs.
     */
    speedUnits: 14,
    walkTics: 6,
    walk: walkOf(['a', 'b'], 6),
    // S_SKULL_ATK1..2: faces you, then throws itself.
    attack: [['c', 10], ['d', 4]],
    fireAt: 1,
    pain: [['e', 3], ['e', 3]],
    death: [['f', 6], ['g', 6], ['h', 6], ['i', 6], ['j', 6], ['k', -1]],
    ranged: false,
    // A_SkullAttack: (P_Random()%8 + 1) * 3, delivered by collision.
    damage: { unit: 3, steps: 8 },
    reach: 1.6,
    /**
     * `keepsFloating` is P_KillMobj's odd one out:
     *
     *     target->flags &= ~(MF_SHOOTABLE|MF_FLOAT|MF_SKULLFLY);
     *     if (target->type != MT_SKULL)
     *         target->flags &= ~MF_NOGRAVITY;
     *
     * Everything else that flies drops when you kill it. The skull keeps
     * MF_NOGRAVITY and burns out exactly where it was hit.
     */
    fly: { altitude: 1.05, bob: 0.2, bobHz: 0.8, keepsFloating: true },
    // MT_SKULL has seesound 0 - it comes for you without announcing
    // itself, which in a room you cannot see all of is worse than a growl.
    sfx: { attack: 'dssklatk', pain: 'dsdmpain', death: 'dsfirxpl', active: 'dsdmact' },
  },
};

/**
 * The things that get thrown: two frames in flight, three for the burst.
 *
 * Projectile damage in DOOM is not in the state table, it is in
 * PIT_CheckThing: `damage = ((P_Random()%8)+1) * tmthing->info->damage`.
 * MT_TROOPSHOT carries 3 and MT_HEADSHOT carries 5, which is why the
 * cacodemon's ball hurts nearly twice as much as the imp's for the same
 * two pictures of fire.
 */
const BALLS = {
  bal1: {
    fly: ['bal1a0', 'bal1b0'],
    burst: ['bal1c0', 'bal1d0', 'bal1e0'],
    damage: { unit: 3, steps: 8 },
  },
  bal2: {
    fly: ['bal2a0', 'bal2b0'],
    burst: ['bal2c0', 'bal2d0', 'bal2e0'],
    damage: { unit: 5, steps: 8 },
  },
};

const BALL_FLY_TICS = 4;
const BALL_BURST_TICS = 6;
const BALL_SPEED_MS = 10;      // DOOM's 10 units a tic, in metres a second

const roll = (d) => d.unit * (1 + Math.floor(Math.random() * d.steps));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export class Monsters {
  /**
   * @param {object} world   the shared 3D scene and camera
   * @param {object} sfx     the sound bank
   */
  constructor(world, sfx) {
    this.world = world;
    this.sfx = sfx;
    this.textures = new Map();
    this.offsets = null;
    this.live = [];
    this.balls = [];
    this.ledges = [];
    this.ready = false;

    /** Called when something lands a hit on the player. */
    this.onPlayerHit = () => {};
    /** Called when a monster finishes dying. */
    this.onKill = () => {};

    this._v = new Vector3();
    this._v2 = new Vector3();
  }

  async load() {
    if (this.ready) return this;
    this.offsets = await fetch('./assets/doom/mon/offsets.json').then((r) => r.json());

    const loader = new TextureLoader();
    const names = new Set();
    for (const b of Object.values(BALLS)) {
      for (const n of b.fly.concat(b.burst)) names.add(n);
    }
    for (const spec of Object.values(BESTIARY)) {
      for (const list of [spec.walk, spec.attack, spec.pain, spec.death]) {
        for (const [letter] of list) {
          // Walk, attack and pain use rotation 1 — the face-on view, which
          // is the only one a monster walking at you ever shows. Death
          // frames have no rotation at all in the WAD.
          const rot = list === spec.death ? '0' : '1';
          names.add(spec.prefix + letter + rot);
        }
      }
    }

    await Promise.all([...names].map((n) => new Promise((done) => {
      loader.load(`./assets/doom/mon/${n}.png`, (tex) => {
        tex.magFilter = NearestFilter;
        tex.minFilter = NearestFilter;
        tex.generateMipmaps = false;
        this.textures.set(n, tex);
        done();
      }, undefined, () => done());
    })));

    this.ready = true;
    return this;
  }

  // ------------------------------------------------------------- spawning

  /**
   * Put one in the room.
   *
   * `bearing` is where it comes from, in radians clockwise from north, and
   * `distM` how far. Placing by bearing rather than by coordinates is what
   * makes them arrive from everywhere — you have to turn around to find
   * them, which is the whole point of playing this in a room.
   */
  spawn(kind, bearing, distM, forceFloor = false) {
    if (!this.ready) return null;
    const spec = BESTIARY[kind] || BESTIARY.zombie;

    // If there is a ledge at this bearing, it might come in on top of it
    // and have to get down. Not always: a room where everything arrives
    // from furniture is as monotonous as one where nothing does.
    // Arriving on a surface only happens when a surface was actually
    // measured. The version before this invented them at random heights and
    // bearings, and in a real room that is a monster standing in mid-air
    // next to the sofa rather than on it — the invention made the illusion
    // worse, not better. If the room has not been scanned, everything
    // comes in on the floor, which is the one surface that is always real.
    let x = Math.sin(bearing) * distM;
    let z = -Math.cos(bearing) * distM;
    // A flyer has no business asking what is under it. It comes in at its
    // cruising height and stays there until something kills it.
    let y = spec.fly ? spec.fly.altitude : 0;
    if (!spec.fly && !forceFloor && this.ledges.length) {
      const l = this.pickLedge(bearing);
      if (l) {
        const d = l.far - 0.15;
        x = Math.sin(bearing) * d;
        z = -Math.cos(bearing) * d;
        y = l.height;
      }
    }
    const sprite = new Sprite(new SpriteMaterial({
      map: this.textures.get(spec.prefix + 'a1'),
      transparent: true,
      // No depth write: these are cutouts over a camera feed with nothing
      // solid to occlude them, and writing depth makes their transparent
      // corners punch holes in whatever is drawn after.
      depthWrite: false,
      depthTest: false,
      fog: false,
    }));
    sprite.renderOrder = 1;

    const m = {
      kind,
      spec,
      sprite,
      hp: spec.hp,
      x,
      z,
      y,
      vy: 0,
      falling: false,
      state: 'walk',
      fly: spec.fly || null,
      bobT: Math.random() * 10,
      age: 0,
      seq: spec.walk,
      step: 0,
      t: 0,
      fired: false,
      sighted: false,
      nextGrowl: 2 + Math.random() * 6,
    };
    this.setFrame(m);
    this.world.scene.add(sprite);
    this.live.push(m);
    return m;
  }

  /**
   * Replace the known surfaces.
   *
   * Only ever filled by something that measured the real room. Empty means
   * floor only, which is honest and still correct.
   */
  setSurfaces(list) {
    this.ledges = list || [];
    return this.ledges;
  }

  /** How high the ground is under a point, in metres. Zero is the floor. */
  supportAt(x, z) {
    const dist = Math.hypot(x, z);
    const bearing = Math.atan2(x, -z);
    let best = 0;
    for (const l of this.ledges) {
      if (dist < l.near || dist > l.far) continue;
      let d = bearing - l.bearing;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) <= l.halfAngle && l.height > best) best = l.height;
    }
    return best;
  }

  /** A ledge a monster could arrive on, or null to use the floor. */
  pickLedge(bearing) {
    const near = this.ledges.filter((l) => {
      let d = bearing - l.bearing;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d) <= l.halfAngle;
    });
    return near.length ? pick(near) : null;
  }

  clear() {
    for (const m of this.live) this.world.scene.remove(m.sprite);
    for (const b of this.balls) this.world.scene.remove(b.sprite);
    this.live.length = 0;
    this.balls.length = 0;
  }

  // -------------------------------------------------------------- drawing

  /** Put the current frame on the sprite, sized and stood on the floor. */
  setFrame(m) {
    const [letter] = m.seq[Math.min(m.step, m.seq.length - 1)];
    const rot = m.state === 'death' ? '0' : '1';
    const name = m.spec.prefix + letter + rot;
    const tex = this.textures.get(name);
    const off = this.offsets[name];
    if (!tex || !off) return;

    m.sprite.material.map = tex;
    m.sprite.material.needsUpdate = true;
    m.sprite.scale.set(off.w * UNIT_M, off.h * UNIT_M, 1);
    // A world sprite hangs from its topoffset, measured up from the thing's
    // feet. Three.js centres a Sprite on its position, so the centre sits
    // half a sprite below that — which is what puts the feet on the floor
    // instead of the middle of the body.
    m.sprite.position.set(m.x, m.y + (off.top - off.h / 2) * UNIT_M, m.z);
  }

  // --------------------------------------------------------------- update

  update(dt, playerPos) {
    if (!this.ready) return;
    for (const m of this.live) this.step(m, dt, playerPos);
    this.live = this.live.filter((m) => {
      if (m.state === 'death' && m.done) {
        this.world.scene.remove(m.sprite);
        return false;
      }
      return true;
    });
    this.stepBalls(dt, playerPos);
  }

  step(m, dt, p) {
    const spec = m.spec;
    m.age += dt;
    const dx = p.x - m.x;
    const dz = p.z - m.z;
    const dist = Math.hypot(dx, dz);

    if (m.state !== 'death') {
      if (!m.sighted) {
        m.sighted = true;
        if (spec.sfx.sight) this.sfx?.play?.(spec.sfx.sight);
      }
      // A_Chase growls now and then. In a dark room with the phone up, this
      // is the thing that tells you something is behind you.
      m.nextGrowl -= dt;
      if (m.nextGrowl <= 0) {
        m.nextGrowl = 4 + Math.random() * 8;
        this.sfx?.play?.(spec.sfx.active);
      }
    }

    if (m.state === 'walk') {
      const reach = spec.reach;
      const canAttack = (spec.ranged ? dist < 14 : dist < reach)
        && m.age > REACTION_S
        && !m.falling;
      if (canAttack && Math.random() < dt * (ATTACK_PER_SEC[m.kind] ?? 0.5)) {
        m.state = 'attack';
        m.seq = spec.attack;
        m.step = 0;
        m.t = 0;
        m.fired = false;
        this.setFrame(m);
      } else if (dist > (spec.standoff ?? reach * 0.8) && !m.falling) {
        // A_Chase, in metres: speed units per walk frame, and a walk frame
        // is walkTics long.
        const mps = (spec.speedUnits / (spec.walkTics * TIC)) * UNIT_M * SPEED_SCALE;
        m.x += (dx / dist) * mps * dt;
        m.z += (dz / dist) * mps * dt;
      }
    }

    // Gravity, with the floor being whatever is under it right now. Walk
    // off the end of a shelf and the ground drops out from under you —
    // which is the one thing about standing on furniture that an illusion
    // cannot fake, because falling is motion and motion either happens or
    // it does not.
    // A corpse has nothing holding it up. Shoot something off a shelf and
    // it comes down, which is the most satisfying thing the physics can
    // give back for a hit.
    // A living flyer is exempt: it eases back to its cruising height and
    // breathes around it. The bob is the only thing animating a cacodemon,
    // whose entire walk is one repeated frame, so it is not decoration.
    const floats = m.fly && (m.state !== 'death' || m.fly.keepsFloating);
    if (floats) {
      m.bobT += dt;
      const want = m.fly.altitude
        + Math.sin(m.bobT * m.fly.bobHz * Math.PI * 2) * m.fly.bob;
      m.y += (want - m.y) * Math.min(1, dt * 6);
      m.vy = 0;
      m.falling = false;
      this.setFrame(m);
    }

    const ground = m.state === 'death' ? 0 : this.supportAt(m.x, m.z);
    if (!floats && (m.y > ground + 0.01 || m.vy !== 0)) {
      m.vy -= GRAVITY * dt;
      m.y += m.vy * dt;
      m.falling = true;
      if (m.y <= ground) {
        m.y = ground;
        const hard = m.vy < -2.2;
        m.vy = 0;
        m.falling = false;
        // A body hitting the floor makes a noise. DOOM has no sound for
        // this because nothing in DOOM falls, so it borrows the grunt.
        if (hard) this.sfx?.play?.('hit');
      }
    } else if (!floats && m.y < ground) {
      // Walked onto something taller: step up rather than clip through it.
      m.y = ground;
    }

    // The frame clock. Negative tics mean the last frame of a death, which
    // DOOM holds forever; here it holds until the corpse is cleared.
    const [, tics] = m.seq[Math.min(m.step, m.seq.length - 1)];
    if (tics > 0) {
      m.t += dt;
      while (m.t >= tics * TIC) {
        m.t -= tics * TIC;
        m.step++;
        if (m.state === 'attack' && m.step === spec.fireAt && !m.fired) {
          m.fired = true;
          this.doAttack(m, dist);
        }
        if (m.step >= m.seq.length) {
          if (m.state === 'death') { m.step = m.seq.length - 1; m.done = true; break; }
          m.state = 'walk';
          m.seq = spec.walk;
          m.step = 0;
        }
        this.setFrame(m);
      }
    } else if (m.state === 'death') {
      m.corpse = (m.corpse || 0) + dt;
      if (m.corpse > 6) m.done = true;
    }

    // Push apart so a wave does not arrive as one sprite stacked six deep.
    // Crude and cheap, which is all it needs to be: a handful of things in
    // a room, resolved once a frame.
    for (const o of this.live) {
      // Only against things at the same altitude. A cacodemon hovering
      // over an imp is not standing in it, and shoving them apart puts the
      // flyer somewhere it had no reason to be.
      if (o === m || o.state === 'death' || !!o.fly !== !!m.fly) continue;
      const ox = m.x - o.x;
      const oz = m.z - o.z;
      const gap = Math.hypot(ox, oz);
      const want = (m.spec.radius + o.spec.radius) * UNIT_M;
      if (gap > 0.001 && gap < want) {
        const push = (want - gap) * 0.5;
        m.x += (ox / gap) * push;
        m.z += (oz / gap) * push;
      }
    }

    if (m.state === 'walk' || m.falling) this.setFrame(m);
  }

  doAttack(m, dist) {
    const spec = m.spec;
    if (spec.projectile && dist > spec.reach) {
      this.sfx?.play?.(spec.sfx.attack);
      this.throwBall(m);
      return;
    }
    if (!spec.ranged && dist > spec.reach) return;   // swung and missed
    this.sfx?.play?.(spec.sfx.melee || spec.sfx.attack);
    // A_PosAttack throws the bullet with spread, so a shot from across the
    // room often goes wide. Scaled with distance rather than fixed: being
    // far away should be worth something, and backing off is the only
    // move a standing player has.
    if (spec.ranged && dist > spec.reach) {
      const miss = Math.min(0.75, 0.15 + dist * 0.06);
      if (Math.random() < miss) return;
    }
    this.onPlayerHit(roll(spec.damage), m);
  }

  // ------------------------------------------------------------ fireballs

  throwBall(m) {
    const kind = m.spec.ball || 'bal1';
    const sprite = new Sprite(new SpriteMaterial({
      map: this.textures.get(BALLS[kind].fly[0]),
      transparent: true,
      depthWrite: false,
      depthTest: false,
      fog: false,
    }));
    sprite.renderOrder = 2;
    this.world.scene.add(sprite);
    // Thrown from where the thing actually is, chest high on whatever it
    // is standing on — not from a fixed metre off the floor, which put an
    // imp's fireball through its own knees when it was up on a shelf.
    // Thrown from the middle of the thing, which for a flyer is wherever
    // it happens to be hovering rather than chest height off the floor.
    const mid = m.fly ? m.y + 0.8 : m.y + 1.0;
    this.balls.push({ kind, sprite, x: m.x, z: m.z, y: mid, t: 0, step: 0, burst: false });
  }

  stepBalls(dt, p) {
    for (const b of this.balls) {
      const kit = BALLS[b.kind] || BALLS.bal1;
      b.t += dt;
      if (b.burst) {
        if (b.t >= BALL_BURST_TICS * TIC) {
          b.t = 0;
          b.step++;
          if (b.step >= kit.burst.length) { b.dead = true; continue; }
          this.ballFrame(b, kit.burst[b.step]);
        }
        continue;
      }

      const dx = p.x - b.x;
      const dz = p.z - b.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.6) {
        b.burst = true;
        b.step = 0;
        b.t = 0;
        this.ballFrame(b, kit.burst[0]);
        this.sfx?.play?.('dsfirxpl');
        this.onPlayerHit(roll(kit.damage), null);
        continue;
      }
      b.x += (dx / dist) * BALL_SPEED_MS * dt;
      b.z += (dz / dist) * BALL_SPEED_MS * dt;
      this.ballFrame(b, kit.fly[Math.floor(b.t / (BALL_FLY_TICS * TIC)) % kit.fly.length]);
    }
    this.balls = this.balls.filter((b) => {
      if (b.dead) { this.world.scene.remove(b.sprite); return false; }
      return true;
    });
  }

  ballFrame(b, name) {
    const tex = this.textures.get(name);
    const off = this.offsets[name];
    if (!tex || !off) return;
    b.sprite.material.map = tex;
    b.sprite.material.needsUpdate = true;
    b.sprite.scale.set(off.w * UNIT_M, off.h * UNIT_M, 1);
    b.sprite.position.set(b.x, b.y, b.z);
  }

  // ------------------------------------------------------------- shooting

  /**
   * Whichever monster is under the crosshair, nearest first.
   *
   * The crosshair is the camera's forward axis, so this is an angle test
   * rather than a raycast against geometry: a sprite is a flat billboard
   * and its mesh has nothing meaningful to intersect. The tolerance comes
   * from the thing's own radius at its own distance, so a monster across
   * the room is a harder shot than one in your face — exactly as the real
   * player detection behaves, for the same reason.
   */
  pick(camera) {
    if (!this.ready) return null;
    let best = null;
    let bestDist = Infinity;
    for (const m of this.live) {
      if (m.state === 'death') continue;
      const dx = m.x - camera.position.x;
      const dz = m.z - camera.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.2 || dist > bestDist) continue;

      // Projected to the screen and measured against the centre, rather
      // than the horizontal angle the first version used. That test could
      // not see height, so a monster standing on a ledge was hittable by
      // pointing at the empty floor underneath it — which stopped being a
      // detail the moment they stopped all being on one plane.
      const off = this.offsets[m.spec.prefix + 'a1'];
      const mid = m.y + (off ? (off.top - off.h / 2) * UNIT_M : 0.85);
      const p = this._v.set(m.x, mid, m.z).project(camera);
      if (p.z > 1) continue;                      // behind the camera
      const w = window.innerWidth;
      const h = window.innerHeight;
      const sx = (p.x * 0.5 + 0.5) * w - w / 2;
      const sy = (-p.y * 0.5 + 0.5) * h - h / 2;

      // Its own size on screen is the tolerance, so something across the
      // room is a harder shot than something in your face — the same rule
      // the duel uses against a real body, for the same reason.
      const top = this._v2.set(m.x, m.y + (off ? off.h * UNIT_M : 1.7), m.z).project(camera);
      const halfH = Math.abs((-top.y * 0.5 + 0.5) * h - (-p.y * 0.5 + 0.5) * h);
      const halfW = Math.max(12, halfH * 0.55);
      if (Math.abs(sx) <= halfW * 1.2 && Math.abs(sy) <= Math.max(halfH, 18) * 1.2) {
        best = m;
        bestDist = dist;
      }
    }
    return best;
  }

  hurt(m, amount) {
    if (!m || m.state === 'death') return false;
    m.hp -= amount;
    if (m.hp <= 0) {
      m.state = 'death';
      m.seq = m.spec.death;
      m.step = 0;
      m.t = 0;
      // Nudge it off whatever it was standing on, so the fall starts this
      // frame instead of waiting for gravity to notice.
      // P_KillMobj clears MF_NOGRAVITY for everything but MT_SKULL, so a
      // dead cacodemon comes down and a dead lost soul burns out in place.
      if (m.fly && !m.fly.keepsFloating) m.fly = null;
      if (m.y > 0.01 && !m.fly) m.vy = -0.1;
      this.sfx?.play?.(m.spec.sfx.death);
      this.setFrame(m);
      this.onKill(m);
      return true;
    }
    // DOOM rolls against painchance; this takes the simple reading of it,
    // because a monster that never flinches reads as not having been hit.
    if (Math.random() < 0.45 && m.state !== 'attack') {
      m.state = 'pain';
      m.seq = m.spec.pain;
      m.step = 0;
      m.t = 0;
      this.sfx?.play?.(m.spec.sfx.pain);
      this.setFrame(m);
    }
    return false;
  }

  /** Everything still breathing. */
  get aliveCount() {
    return this.live.filter((m) => m.state !== 'death').length;
  }

  /** Every sound this mode needs, as the audio bank wants them. */
  static soundMap() {
    const map = { dsfirxpl: 'dsfirxpl' };
    for (const spec of Object.values(BESTIARY)) {
      for (const name of Object.values(spec.sfx)) map[name] = name;
    }
    return map;
  }
}

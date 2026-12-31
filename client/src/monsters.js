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
// counts, the health, the speeds and the damage rolls. They face you
// because that is the only thing A_Chase does when it can see you, and it
// is why this needs only the front rotation of each sprite instead of all
// eight — a monster coming for you never shows you its side.
//
// What is not DOOM's is where they stop. There everything walks into your
// face, and the ones with something to throw throw it on the way. You have a
// room and two feet, so here those stay on the far side of it and do it from
// there, in bursts, slow enough to step out of the way of: see shots.js. Only
// what has nothing but teeth comes all the way.

import { Color, Mesh, PlaneGeometry, Sprite, Vector3 } from 'three';
import { UNIT_M } from './arsenal.js';
import { UNIT_W, cutout, printTexture, shadowMaterial } from './cutouts.js';
import { LINE, PRINT, picture, printed } from './ink.js';
import { Flight, Shots, roll } from './shots.js';
import { stage } from './view.js';

const TIC = 1 / 35;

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

/** A beat after it notices you before it does anything about it. */
const REACTION_S = 0.8;

/**
 * They take turns.
 *
 * DOOM lets every one of them attack whenever a die roll says so. Nine at
 * once is a wall of fire with no side to step to, so from one starting to
 * throw to the next one starting there is always at least this long. `haste`
 * takes up to half of it away as the waves go by.
 */
const LULL_S = [1.1, 1.9];
/**
 * And how soon one takes the turn it is given, in tries a second: at once if
 * you can see it, and hardly ever if you cannot. What comes from off the side
 * of the screen is not something you failed to dodge.
 */
const EAGER = 4;
const UNSEEN = 0.25;

/** From here in, what is on its way to you grows by the frame. */
const NEAR_M = 2.2;

/** As near as anything ever comes: any nearer and it is all there is to see. */
const CLOSE_M = 1.6;
/** With room to move, how far to each side of its own place, in radians. */
const PACE = 0.2;
/** And how long it stands before moving again. What flies hardly does. */
const STAND_S = [0.3, 1.5];
const HOVER_S = [0, 0.4];

/** Biters press closer to each other than DOOM lets them, whose radius for a
 *  demon is twice as wide as the drawing of one. Any less and three of them
 *  round somebody are one in sight and two off the sides of the screen. */
const PACKED = 0.62;
/** Off the ground when it is sent flying, in metres a second. */
const HOP = 2.1;

/** How near a lost soul gets, or how far past you, before it turns back. */
const RUSH_ENDS_M = 0.8;
/** And how long it takes to be in its place again. */
const BACK_S = 1.7;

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
 *
 * `hold` is how far off it stays, in metres; without one it comes to you. And
 * `nearest` is where it stops getting any bigger, for what would fill a phone.
 * `shots` is how many it gives in one go, and `again` the entry of the attack
 * table that each of them after the first goes back to. `rest` is how long
 * until it may try again, in seconds.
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
    stand: [['a', 10], ['b', 10]],
    // S_POSS_ATK1..3: aims, fires on the middle frame, recovers. Aimed for
    // longer than DOOM's ten tics, because it is the only warning there is,
    // and then fired the way the chaingunner does it.
    attack: [['e', 14], ['f', 5], ['e', 6]],
    fireAt: 1,
    again: 1,
    shots: [2, 3],
    rest: [1.6, 3.2],
    pain: [['g', 3], ['g', 3]],
    death: [['h', 5], ['i', 5], ['j', 5], ['k', 5], ['l', -1]],
    throws: 'shot',
    /** Gun height, in metres off whatever it is standing on. */
    hand: 1.15,
    // Point blank, A_PosAttack is the same bullet: 3 * (P_Random()%5 + 1).
    damage: { unit: 3, steps: 5 },
    reach: 2.0,
    hold: [4.2, 5.2],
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
    stand: [['a', 10], ['b', 10]],
    // S_TROO_ATK1..3. A_TroopAttack claws if it can reach and throws a
    // fireball if it cannot, which is the whole character of the thing.
    attack: [['e', 8], ['f', 8], ['g', 6]],
    fireAt: 2,
    again: 1,
    shots: [2, 2],
    rest: [2, 3.6],
    pain: [['h', 2], ['h', 2]],
    death: [['i', 8], ['j', 8], ['k', 6], ['l', 6], ['m', -1]],
    throws: 'bal1',
    hand: 1.0,
    damage: { unit: 3, steps: 8 },
    reach: 2.0,
    hold: [4.6, 5.6],
    sfx: { sight: 'dsbgsit1', attack: 'dsfirsht', melee: 'dsclaw', pain: 'dspopain', death: 'dsbgdth1', active: 'dsbgact' },
  },

  demon: {
    label: 'Demônio',
    prefix: 'sarg',
    hp: 150,
    radius: 30,
    speedUnits: 10,
    walkTics: 2,
    walk: walkOf(['a', 'b', 'c', 'd'], 2),
    attack: [['e', 8], ['f', 8], ['g', 8]],
    fireAt: 2,
    rest: [0.5, 1.7],
    pain: [['h', 2], ['h', 2]],
    death: [['i', 8], ['j', 8], ['k', 4], ['l', 4], ['m', 4], ['n', -1]],
    // A_SargAttack: teeth only, 4 * (P_Random()%10 + 1), and it is fast.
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
   * its 56-unit hitbox badly - which is why it stays the furthest off.
   */
  cacodemon: {
    label: 'Cacodemônio',
    prefix: 'head',
    hp: 400,
    radius: 31,
    speedUnits: 8,
    walkTics: 3,
    // S_HEAD_RUN1 is one frame looping on itself. It is a ball; it has no
    // legs to cycle. What animates it is the bob, not the sprite.
    walk: [['a', 3], ['a', 3]],
    // S_HEAD_ATK1..3: two frames of winding up, then A_HeadAttack. The mouth
    // stays open longer than DOOM's five tics, so that three in a row are
    // three and not one long one.
    attack: [['b', 8], ['c', 6], ['d', 7]],
    fireAt: 2,
    again: 1,
    shots: [3, 3],
    rest: [2.2, 3.6],
    pain: [['e', 3], ['e', 3], ['f', 6]],
    death: [['g', 8], ['h', 8], ['i', 8], ['j', 8], ['k', 8], ['l', -1]],
    throws: 'bal2',
    hand: 0.8,
    // A_HeadAttack's bite, when it can reach: (P_Random()%6 + 1) * 10.
    damage: { unit: 10, steps: 6 },
    reach: 2.0,
    /**
     * In DOOM you meet a cacodemon across a hall. A room has no hall, so the
     * hall goes into the monster: at 3.6 m its sprite is 374 px tall on a
     * 699 px screen and nearly the full width. At 5.5 m it is 245 px, about a
     * third of the height, which is still plainly the biggest thing in the
     * room, with room left over to see the room.
     */
    hold: [5.4, 6.2],
    nearest: 3.4,
    fly: { altitude: 0.75, bob: 0.13, bobHz: 0.42 },
    sfx: { sight: 'dscacsit', attack: 'dsfirsht', pain: 'dsdmpain', death: 'dscacdth', active: 'dsdmact' },
  },

  /**
   * The lost soul, which has nothing to throw but itself.
   *
   * A_SkullAttack flings it at where you are, in a straight line, until it
   * meets something. So it is a ball of fire with teeth: it hangs back with
   * the others, screams, and comes, and if you are not there any more it goes
   * by and has to find its way back to its place. Shoot it on the way and it
   * stops dead, which is P_DamageMobj taking its momentum off it.
   *
   * DOOM's is twenty metres a second. This one gives you one second.
   */
  soul: {
    label: 'Alma Perdida',
    prefix: 'skul',
    hp: 100,
    radius: 16,
    speedUnits: 8,
    walkTics: 6,
    walk: walkOf(['a', 'b'], 6),
    // S_SKULL_ATK1..4: faces you, and then two frames round and round for as
    // long as it is flying.
    attack: [['c', 16], ['d', 4]],
    fireAt: 1,
    rest: [2.6, 4.4],
    charge: { speed: 5, wide: 0.3 },
    rushing: [['c', 4], ['d', 4]],
    pain: [['e', 3], ['e', 3]],
    // S_SKULL_DIE6 is six tics and then S_NULL: of everything in here it is
    // the only one that leaves no body. Held like the others, its last
    // picture was a ring of blood hanging in the middle of the room.
    death: [['f', 6], ['g', 6], ['h', 6], ['i', 6], ['j', 6], ['k', 6]],
    // A_SkullAttack: (P_Random()%8 + 1) * 3, delivered by collision.
    damage: { unit: 3, steps: 8 },
    hold: [4.6, 5.6],
    /** Never drawn as if it were nearer than this. */
    nearest: 2.7,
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
 * Coming through a portal.
 *
 * They start behind it, in real metres, and walk out: perspective makes them
 * small and lifts their feet off the bottom of the opening without anybody
 * having to say so. In there they are only a shape in dark ink, and the
 * colour comes up as they reach the light of the room.
 */
const COME_S = 0.6;
const COME_FROM_M = 2.3;
/** How close to its place in the line counts as having got there. */
const ARRIVED_M = 0.35;
/** And how far off that place is, for the ones that are going to leave it. */
const FIRST_M = [3.8, 4.8];

/** The dark they come out of. */
const DARK = new Color(LINE);

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const between = ([a, b]) => a + Math.random() * (b - a);
/** A place on the floor, from which way it is and how far off. */
const placeAt = (bearing, dist) => ({ x: Math.sin(bearing) * dist, z: -Math.cos(bearing) * dist });
/** The short way round from one bearing to another. */
const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/**
 * One go at you, as a table: the last entry of each is whether it fires on it.
 * However many shots there are, the winding up is only done once. And near
 * enough to touch you there is only the one: nobody can step out of that.
 */
function volley({ attack, fireAt, again, shots, reach }, dist) {
  const table = attack.map(([letter, tics], i) => [letter, tics, i === fireAt]);
  if (!shots || dist <= reach) return table;
  const more = Math.round(between(shots)) - 1;
  return table.concat(...Array.from({ length: more }, () => table.slice(again)));
}

export class Monsters {
  /**
   * @param {object} world   the shared 3D scene and camera
   * @param {object} sfx     the sound bank
   * @param {object} steps   how far you have moved
   */
  constructor(world, sfx, steps) {
    this.world = world;
    this.sfx = sfx;
    this.steps = steps;
    /** What they have thrown. */
    this.shots = new Shots(world, sfx, steps);
    this.textures = this.shots.textures;
    this.offsets = null;
    this.live = [];
    this.ledges = [];
    this.ready = false;

    /**
     * Do the ones that throw things keep their distance?
     *
     * Not from somebody who has nothing to reach them with. Against a
     * chainsaw they come all the way, throwing as they come: from across the
     * room they would never be touched, and the wave would never end.
     */
    this.shy = true;

    /** Seconds until another of them may start on you. */
    this.lull = 0;
    /** How much of a hurry they are in, 0 to 1. */
    this.haste = 0;

    /** Called when something lands a hit on the player. */
    this.onPlayerHit = () => {};
    this.shots.onHit = (damage, from) => this.onPlayerHit(damage, from);
    /** Called when something is on its way to the player. */
    this.onThrow = () => {};
    /** Called when a monster finishes dying. */
    this.onKill = () => {};

    this._v = new Vector3();
    this.blot = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shade = null;
  }

  async load() {
    if (this.ready) return this;
    this.offsets = await fetch('./assets/doom/mon/offsets.json').then((r) => r.json());
    this.shots.offsets = this.offsets;

    const names = new Map(Shots.pictures());
    for (const spec of Object.values(BESTIARY)) {
      for (const list of [spec.walk, spec.attack, spec.pain, spec.death]) {
        for (const [letter] of list) {
          // Walk, attack and pain use rotation 1 — the face-on view, which
          // is the only one a monster walking at you ever shows. Death
          // frames have no rotation at all in the WAD.
          const rot = list === spec.death ? '0' : '1';
          names.set(spec.prefix + letter + rot, PRINT.monster);
        }
      }
    }

    await Promise.all([...names].map(async ([n, dress]) => {
      const img = await picture(`./assets/doom/mon/${n}.png`);
      if (img.width) this.textures.set(n, printTexture(printed(img, dress)));
    }));

    this.shade = shadowMaterial();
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
    const sprite = new Sprite(cutout(this.textures.get(spec.prefix + 'a1')));
    sprite.renderOrder = 1;
    const shadow = new Mesh(this.blot, this.shade);
    shadow.renderOrder = 0.5;
    const wide = spec.radius * UNIT_M * 1.9;
    shadow.scale.set(wide, 1, wide);

    const m = {
      kind,
      spec,
      sprite,
      shadow,
      /** On its way out of a portal: `{ t, from, to }`, or null. */
      coming: null,
      /** Its own place to walk to before it comes for you, or null. */
      via: null,
      /** Which way that place is, for one that is going to stay round it. */
      home: bearing,
      /** Standing where it is for this much longer, in seconds. */
      wait: 0,
      /** And this long until it may try anything again. */
      rest: Math.random() * (spec.rest[0] / 2),
      /** Throwing itself at you, and then on its way back from there. */
      flight: null,
      back: null,
      /** Sent flying: which way, how far, and how long it has been. */
      thrown: null,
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
      sighted: false,
      nextGrowl: 2 + Math.random() * 6,
    };
    this.setFrame(m);
    this.world.scene.add(shadow, sprite);
    this.live.push(m);
    return m;
  }

  /**
   * Send one out of a portal.
   *
   * Everything in a wave leaves by the same door and is after the same thing,
   * which is you. Left to it they would come in single file, each hidden
   * behind the one in front. So each is given a place of its own to walk to
   * first. The ones that bite close in from there, and the ones that throw
   * stay round it.
   *
   * @param {object} gate   a portal, from Portals.open
   * @param {number} bearing which way its place is, radians
   */
  emerge(kind, gate, bearing) {
    const m = this.spawn(kind, gate.bearing, gate.dist, true);
    if (!m) return null;
    const back = 1 + COME_FROM_M / gate.dist;
    m.coming = { t: 0, from: { x: gate.x * back, z: gate.z * back }, to: { x: gate.x, z: gate.z } };
    m.home = bearing;
    m.via = placeAt(bearing, between(m.spec.hold || FIRST_M));
    if (m.fly) m.y = gate.y - 0.7;
    this.come(m, 0);
    this.setFrame(m);
    return m;
  }

  /** One step further out of the portal. */
  come(m, dt) {
    const c = m.coming;
    c.t = Math.min(1, c.t + dt / COME_S);
    m.x = c.from.x + (c.to.x - c.from.x) * c.t;
    m.z = c.from.z + (c.to.z - c.from.z) * c.t;
    if (c.t >= 1) m.coming = null;
  }

  /** How much of the portal is still on it, and whether it casts anything. */
  tint(m) {
    const { wash } = m.sprite.material.userData;
    if (m.coming) wash.set(DARK.r, DARK.g, DARK.b, 1.05 - m.coming.t);
    else wash.w = 0;
    m.shadow.visible = !m.coming || m.coming.t > 0.75;
    m.shadow.position.set(m.x, 0.01, m.z);
  }

  take(m) {
    this.world.scene.remove(m.sprite, m.shadow);
    m.sprite.material.dispose();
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
    for (const m of this.live) this.take(m);
    this.live.length = 0;
    this.shots.clear();
    this.lull = 0;
    this.haste = 0;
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
    // A world sprite hangs from its topoffset, measured up from the thing's
    // feet. Three.js centres a Sprite on its position, so the centre sits
    // half a sprite below that — which is what puts the feet on the floor
    // instead of the middle of the body.
    m.middle = (off.top - off.h / 2) * UNIT_M;
    m.sprite.position.set(m.x, m.y + m.middle, m.z);
    m.size = m.spec.nearest
      ? Math.min(1, m.sprite.position.distanceTo(this.world.camera.position) / m.spec.nearest) : 1;
    // Two more dots each way than the drawing: the line around it.
    m.sprite.scale.set((off.w + 2) * UNIT_W * m.size, (off.h + 2) * UNIT_M * m.size, 1);
  }

  /** Have it go through one of its tables, from the top. */
  play(m, seq) {
    m.seq = seq;
    m.step = 0;
    m.t = 0;
    this.setFrame(m);
  }

  // --------------------------------------------------------------- update

  update(dt, playerPos) {
    if (!this.ready) return;
    this.lull -= dt;
    for (const m of this.live) this.step(m, dt, playerPos);
    this.live = this.live.filter((m) => {
      if (m.state === 'death' && m.done) {
        this.take(m);
        return false;
      }
      return true;
    });
    this.shots.update(dt);
  }

  step(m, dt, p) {
    const spec = m.spec;
    if (m.coming) this.come(m, dt);
    else m.age += dt;
    this.tint(m);
    const dist = Math.hypot(p.x - m.x, p.z - m.z);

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

    if (m.thrown) this.slide(m, dt);
    else if (m.state === 'rush') this.rush(m, dt);
    else if (m.back) this.flyBack(m, dt);
    else if (m.state === 'walk' && !m.coming && !m.falling) {
      m.rest -= dt;
      if (this.mayAttack(m, dist) && Math.random() < dt * (this.inSight(m) ? EAGER : UNSEEN)) {
        m.state = 'attack';
        m.wait = 0;
        if (spec.hold) this.lull = between(LULL_S) * (1 - this.haste / 2);
        this.play(m, volley(spec, dist));
      } else this.walk(m, dt, p);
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
    if (floats && m.state !== 'death' && !m.flight && !m.back) {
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
    // In the air it goes on looking the way it did when it was hit.
    if (m.thrown && m.state === 'pain') m.t = 0;
    else if (tics > 0) {
      m.t += dt;
      while (m.t >= tics * TIC) {
        m.t -= tics * TIC;
        m.step++;
        if (m.state === 'attack' && m.seq[m.step]?.[2]) {
          this.doAttack(m, dist);
          // It has thrown itself, and is on another table now.
          if (m.state !== 'attack') break;
        }
        if (m.step >= m.seq.length) {
          if (m.state === 'death') { m.step = m.seq.length - 1; m.done = true; break; }
          if (m.state === 'attack') m.rest = between(spec.rest);
          // Walking, standing and flying at you go round for as long as they last.
          else if (m.state !== 'pain') { m.step = 0; this.setFrame(m); continue; }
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
      if (o === m || o.state === 'death' || !!o.fly !== !!m.fly || o.coming || m.coming) continue;
      // Nor against one that is in the middle of going for you.
      if (o.flight || o.back || m.flight || m.back) continue;
      const ox = m.x - o.x;
      const oz = m.z - o.z;
      const gap = Math.hypot(ox, oz);
      const want = (m.spec.radius + o.spec.radius) * UNIT_M * (m.spec.hold || o.spec.hold ? 1 : PACKED);
      if (gap > 0.001 && gap < want) {
        const push = (want - gap) * 0.5;
        m.x += (ox / gap) * push;
        m.z += (oz / gap) * push;
      }
    }

    if (m.state === 'walk' || m.falling || m.thrown) this.setFrame(m);
  }

  /** Is it in the picture, near enough to see it coming? */
  inSight(m) {
    const on = this.onScreen(m, this.world.camera);
    return !!on && Math.abs(on.x - stage.w / 2) < stage.w / 2;
  }

  mayAttack(m, dist) {
    if (m.age < REACTION_S || m.rest > 0) return false;
    return m.spec.hold ? this.lull <= 0 : dist < m.spec.reach;
  }

  /**
   * A_Chase, in metres: speed units per walk frame, and a walk frame is
   * walkTics long. To its own place first. From there it is either you it is
   * after, or it goes a few steps one way and the other, and stands.
   */
  walk(m, dt, p) {
    const { spec } = m;
    if (m.wait > 0) {
      m.wait -= dt;
      if (m.wait <= 0 && spec.stand) this.play(m, spec.walk);
      return;
    }
    const holds = spec.hold && this.shy;
    if (holds && !m.via) m.via = placeAt(m.home + (Math.random() * 2 - 1) * PACE, between(spec.hold));
    const goal = m.via || p;
    const dx = goal.x - m.x;
    const dz = goal.z - m.z;
    const left = Math.hypot(dx, dz);
    if (left > (m.via ? ARRIVED_M : CLOSE_M)) {
      const pace = (spec.speedUnits / (spec.walkTics * TIC)) * UNIT_M * SPEED_SCALE;
      m.x += (dx / left) * pace * dt;
      m.z += (dz / left) * pace * dt;
      return;
    }
    m.via = null;
    if (!holds) return;
    m.wait = between(m.fly ? HOVER_S : STAND_S);
    if (spec.stand) this.play(m, spec.stand);
  }

  doAttack(m, dist) {
    const { spec } = m;
    if (spec.charge) {
      this.sfx?.play?.(spec.sfx.attack);
      m.state = 'rush';
      m.flight = new Flight(m.sprite.position, this.world.camera.position, spec.charge, this.steps);
      this.play(m, spec.rushing);
      this.onThrow();
      return;
    }
    if (spec.throws && dist > spec.reach) {
      this.sfx?.play?.(spec.sfx.attack);
      // From where the thing actually is, and whatever it is standing on: a
      // fixed metre off the floor put an imp's fire through its own knees
      // when it was up on a shelf.
      this.shots.throw(spec.throws, this._v.set(m.x, m.y + spec.hand, m.z));
      this.onThrow();
      return;
    }
    if (dist > spec.reach) return;   // swung and missed
    this.sfx?.play?.(spec.sfx.melee || spec.sfx.attack);
    this.onPlayerHit(roll(spec.damage), m);
  }

  // ------------------------------------------------------ the one that comes

  /** On its way to where you were. */
  rush(m, dt) {
    const { flight } = m;
    const at = flight.go(dt);
    m.x = at.x;
    m.z = at.z;
    m.y = at.y - m.middle;
    this.setFrame(m);
    if (!m.by && flight.left < RUSH_ENDS_M) {
      if (flight.hits) {
        this.onPlayerHit(roll(m.spec.damage), m);
        this.turnBack(m);
        return;
      }
      m.by = true;
      if (flight.aimed) this.shots.onDodge();
    }
    if (flight.left < -RUSH_ENDS_M) this.turnBack(m);
  }

  /** It has had you or it has missed, and either way it goes back to its place. */
  turnBack(m) {
    const bearing = Math.atan2(m.x, -m.z);
    m.back = {
      t: 0,
      bearing,
      turn: turnTo(bearing, m.home),
      dist: Math.hypot(m.x, m.z),
      out: this.shy ? between(m.spec.hold) : CLOSE_M,
      y: m.y,
    };
    m.flight = null;
    m.by = false;
    m.via = null;
    m.rest = between(m.spec.rest);
    m.state = 'walk';
    this.play(m, m.spec.walk);
  }

  /**
   * Round the side and out, and never across the middle: that is where you
   * are. One that went by comes back into the picture from the edge of it,
   * already most of the way to where it is going.
   */
  flyBack(m, dt) {
    const { back } = m;
    back.t = Math.min(1, back.t + dt / BACK_S);
    const k = back.t * back.t * (3 - 2 * back.t);
    const { x, z } = placeAt(back.bearing + back.turn * k, back.dist + (back.out - back.dist) * k);
    m.x = x;
    m.z = z;
    m.y = back.y + (m.spec.fly.altitude - back.y) * k;
    this.setFrame(m);
    if (back.t >= 1) m.back = null;
  }

  // ------------------------------------------------------------- shooting

  /** Metres from the eye to a monster, along the floor. */
  distanceTo(m, camera) {
    return Math.hypot(m.x - camera.position.x, m.z - camera.position.z);
  }

  /**
   * Where a monster is on screen, in CSS pixels: its middle and half its size
   * each way; and how deep into the picture, in metres. Null when it is
   * behind you.
   *
   * Half as wide as DOOM's own `radius` for the thing, or as its picture if
   * that is wider, so what you can hit is what you can see.
   */
  onScreen(m, camera) {
    const off = this.offsets[m.spec.prefix + 'a1'];
    if (!off) return null;
    const w = stage.w;
    const h = stage.h;
    const eye = this._v.set(m.x, m.y + (off.top - off.h / 2) * UNIT_M, m.z)
      .applyMatrix4(camera.matrixWorldInverse);
    const depth = -eye.z;
    if (depth < 0.15) return null;
    const lens = (h / 2) * camera.projectionMatrix.elements[5];
    const size = lens * m.size;
    return {
      x: w / 2 + (eye.x / depth) * lens,
      y: h / 2 - (eye.y / depth) * lens,
      halfW: (Math.max(m.spec.radius * UNIT_M, (off.w / 2) * UNIT_W) / depth) * size,
      halfH: (((off.h / 2) * UNIT_M) / depth) * size,
      depth,
    };
  }

  /**
   * Whichever monster is down the line of a shot, nearest first.
   *
   * `ox` and `oy` are how far that line is from the middle of the screen,
   * in pixels: zero for the crosshair itself, and a pellet's own deviation
   * for a pellet. A box test and not a raycast — a sprite is a flat card
   * and its mesh has nothing meaningful to intersect — and since the box is
   * the thing's real size at its real distance, something across the room
   * is a harder shot than something in your face without a rule saying so.
   *
   * @param {(m: object) => boolean} [standing] skip one that is already
   *   dead of pellets counted a moment ago
   */
  pick(camera, ox = 0, oy = 0, standing = null) {
    if (!this.ready) return null;
    const px = stage.w / 2 + ox;
    const py = stage.h / 2 + oy;
    let best = null;
    let bestDist = Infinity;
    for (const m of this.live) {
      if (m.state === 'death' || (standing && !standing(m))) continue;
      const dist = this.distanceTo(m, camera);
      if (dist < 0.2 || dist > bestDist) continue;
      const on = this.onScreen(m, camera);
      if (!on) continue;
      // Never smaller than a thumb's tremor, however far away it is.
      if (Math.abs(px - on.x) > Math.max(on.halfW, 12)) continue;
      if (Math.abs(py - on.y) > Math.max(on.halfH, 16)) continue;
      best = m;
      bestDist = dist;
    }
    return best;
  }

  /** Whoever is within so many metres of a place, and how far each is from
   *  it: along the floor, and from their edge and not their middle. */
  near(at, reachM) {
    return this.live.flatMap((m) => {
      if (m.state === 'death') return [];
      const metres = Math.max(0, Math.hypot(m.x - at.x, m.z - at.z) - m.spec.radius * UNIT_M);
      return metres < reachM ? [[m, metres]] : [];
    });
  }

  /**
   * A_BFGSpray: so many lines out from where you are, and what each of them
   * meets first. Nobody is hit through somebody else.
   *
   * @returns {Map<object, number>} how many of the lines each of them got
   */
  swept(eye, dir, { lines, acrossDeg }) {
    const standing = this.live.filter((m) => m.state !== 'death').map((m) => {
      const [x, z] = [m.x - eye.x, m.z - eye.z];
      const far = Math.hypot(x, z);
      return { m, far, at: Math.atan2(x, -z), half: Math.atan2(m.spec.radius * UNIT_M, far) };
    }).sort((a, b) => a.far - b.far);
    const middle = Math.atan2(dir.x, -dir.z);
    const got = new Map();
    for (let i = 0; i < lines; i++) {
      const line = middle + (((i + 0.5) / lines - 0.5) * acrossDeg * Math.PI) / 180;
      const met = standing.find(({ at, half }) => Math.abs(Math.atan2(Math.sin(line - at), Math.cos(line - at))) <= half);
      if (met) got.set(met.m, (got.get(met.m) || 0) + 1);
    }
    return got;
  }

  /**
   * Everything a punch gets to: this near you, and in front of you.
   *
   * @param {number} bearing which way you are facing, as they reckon it
   */
  within(bearing, { reachM, acrossDeg }) {
    const half = (acrossDeg * Math.PI) / 360;
    return this.live.filter((m) => m.state !== 'death' && !m.coming && Math.hypot(m.x, m.z) <= reachM
      && Math.abs(turnTo(bearing, Math.atan2(m.x, -m.z))) <= half);
  }

  /**
   * Hit by a fist: what that hurts, and away from you with it.
   *
   * A lost soul on its way in only has to be stopped. It knows its own way back.
   *
   * @returns {boolean} whether that was the end of it
   */
  punched(m, amount, { farM, outM, ms }) {
    const flying = m.flight || m.back;
    const killed = this.hurt(m, amount);
    if (flying) return killed;
    const from = Math.hypot(m.x, m.z) || 0.01;
    m.thrown = { x: m.x / from, z: m.z / from, far: Math.max(0, Math.min(farM, outM - from)), s: ms / 1000, t: 0 };
    if (!m.fly) m.vy = HOP;
    if (killed) return true;
    if (m.state !== 'pain') this.sfx?.play?.(m.spec.sfx.pain);
    m.state = 'pain';
    m.wait = 0;
    m.via = null;
    m.rest = between(m.spec.rest);
    this.play(m, m.spec.pain);
    return false;
  }

  /** On its way back from a fist: all of the speed at once, and then less. */
  slide(m, dt) {
    const { thrown } = m;
    const gone = (t) => 1 - (1 - Math.min(1, t / thrown.s)) ** 2;
    const was = gone(thrown.t);
    thrown.t += dt;
    const step = (gone(thrown.t) - was) * thrown.far;
    m.x += thrown.x * step;
    m.z += thrown.z * step;
    if (thrown.t >= thrown.s) m.thrown = null;
  }

  /** Where the middle of one of them is, in the room. */
  middleOf(m) {
    const off = this.offsets[m.spec.prefix + 'a1'];
    return new Vector3(m.x, m.y + (off.top - off.h / 2) * UNIT_M, m.z);
  }

  hurt(m, amount) {
    if (!m || m.state === 'death') return false;
    m.hp -= amount;
    if (m.hp <= 0) {
      m.coming = null;
      m.flight = null;
      m.back = null;
      m.state = 'death';
      // Nudge it off whatever it was standing on, so the fall starts this
      // frame instead of waiting for gravity to notice.
      // P_KillMobj clears MF_NOGRAVITY for everything but MT_SKULL, so a
      // dead cacodemon comes down and a dead lost soul burns out in place.
      if (m.fly && !m.fly.keepsFloating) m.fly = null;
      if (m.y > 0.01 && !m.fly) m.vy = -0.1;
      this.sfx?.play?.(m.spec.sfx.death);
      this.play(m, m.spec.death);
      this.onKill(m);
      return true;
    }
    if (m.state === 'rush') this.turnBack(m);
    // DOOM rolls against painchance; this takes the simple reading of it,
    // because a monster that never flinches reads as not having been hit. One
    // that was in the middle of throwing something has to start over.
    if (Math.random() < 0.45) {
      if (m.state === 'attack') m.rest = between(m.spec.rest) / 2;
      m.state = 'pain';
      m.wait = 0;
      this.play(m, m.spec.pain);
      this.sfx?.play?.(m.spec.sfx.pain);
    }
    return false;
  }

  /** Everything still breathing. */
  get aliveCount() {
    return this.live.filter((m) => m.state !== 'death').length;
  }

  /**
   * Is there anything about to get to you, or on its way back from it?
   *
   * What is still across the room hardly moves on the screen: it is in the
   * last couple of metres that it does. What has gone past is out of sight,
   * and what has burst stays where it is.
   */
  get coming() {
    const near = ({ left }) => left > 0 && left < NEAR_M;
    return this.shots.live.some((s) => !s.burst && near(s.flight)) || this.live.some((m) => m.back || (m.flight && near(m.flight)));
  }

  /** Every sound this mode needs, as the audio bank wants them. */
  static soundMap() {
    const map = { dsfirxpl: 'dsfirxpl', portal: 'dstelept' };
    for (const spec of Object.values(BESTIARY)) {
      for (const name of Object.values(spec.sfx)) map[name] = name;
    }
    return map;
  }
}

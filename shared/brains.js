// What the monsters do, with nobody looking.
//
// Everything here is DOOM's, out of info.c and p_enemy.c: the tic counts, the
// health, the speeds and the damage rolls. It draws nothing and it plays
// nothing, so that it can run in two places. Alone, on your own phone, where
// monsters.js puts pictures on it. And with somebody else, on the server,
// where both phones are told what came of it: see server/squad.js.
//
// What is not DOOM's is where they stop. There everything walks into your
// face, and the ones with something to throw throw it on the way. You have a
// room and two feet, so here those stay on the far side of it and do it from
// there, in bursts, slow enough to step out of the way of: see flight.js. Only
// what has nothing but teeth comes all the way.

import { BESTIARY, UNIT_M, roll } from './bestiary.js';
import { Flight } from './flight.js';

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

/** How high up they take your eyes to be. */
export const EYE_M = 1.6;

/**
 * Coming through a portal.
 *
 * They start behind it, in real metres, and walk out: perspective makes them
 * small and lifts their feet off the bottom of the opening without anybody
 * having to say so. In there they are only a shape in dark ink, and the
 * colour comes up as they reach the light of the room.
 */
export const COME_S = 0.6;
const COME_FROM_M = 2.3;
/** How close to its place in the line counts as having got there. */
const ARRIVED_M = 0.35;
/** And how far off that place is, for the ones that are going to leave it. */
const FIRST_M = [3.8, 4.8];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const between = ([a, b]) => a + Math.random() * (b - a);
/** Where you are, when you are the only one there is. */
const HERE = { x: 0, z: 0 };
/** A place on the floor, from which way it is and how far off, and from whom. */
export const placeAt = (bearing, dist, from = HERE) => ({ x: from.x + Math.sin(bearing) * dist, z: from.z - Math.cos(bearing) * dist });
/** The short way round from one bearing to another. */
export const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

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

export class Brains {
  /** @param {object} steps how far whoever they are after has moved */
  constructor(steps) {
    this.steps = steps;
    /** How big their pictures are: assets/doom/mon/offsets.json. */
    this.offsets = null;
    this.live = [];
    /**
     * Surfaces they can stand on, beyond the floor.
     *
     * Nothing here is guessed. An earlier version invented shelves at
     * furniture heights and random bearings, and invented furniture does not
     * line up with real furniture: instead of a monster on the sofa you get a
     * monster hanging in the air beside it. Empty means floor only, which is
     * never wrong.
     */
    this.ledges = [];
    this.ready = true;

    /**
     * Do the ones that throw things keep their distance?
     *
     * Not from somebody who has nothing to reach them with. Against a
     * chainsaw they come all the way, throwing as they come: from across the
     * room they would never be touched, and the wave would never end.
     */
    this.shy = true;

    /** How fast they make room for each other, in metres a second. */
    this.elbow = Infinity;

    /** Seconds until another of them may start on you. With several people
     *  there, each of them has one of these: see `prey`. */
    this.lull = 0;
    /** How much of a hurry they are in, 0 to 1. */
    this.haste = 0;

    /** Called when something lands a hit on the player. */
    this.onPlayerHit = () => {};
    /** Called when something is on its way to the player. */
    this.onThrow = () => {};
    /** Called when a monster finishes dying. */
    this.onKill = () => {};
  }

  // ------------------------------------- for whoever has something to show

  /** One has just come into being. */
  dress() {}

  /** And is not there any more. */
  take() {}

  /** How much of the portal is still on it. */
  tint() {}

  /** One of its noises. `by` is whoever made it make it, if anybody did. */
  say() {}

  /** Something leaves its hand. */
  fling() {}

  /** One that had you did not get you. */
  dodged() {}

  /** Can whoever it is after see it? */
  inSight() {
    return true;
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
    const m = {
      kind,
      spec,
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
    this.dress(m);
    this.setFrame(m);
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
   * @param {object} gate   a portal: where it stands, which way that is from
   *   whoever it is after and how far off
   * @param {number} bearing which way its place is, radians
   * @param {{x: number, z: number}} [prey] whom it is after, with several there
   */
  emerge(kind, gate, bearing, prey) {
    const m = this.spawn(kind, gate.bearing, gate.dist, true);
    if (!m) return null;
    m.prey = prey || null;
    m.coming = { t: 0, from: placeAt(gate.bearing, COME_FROM_M, gate), to: { x: gate.x, z: gate.z } };
    m.home = bearing;
    m.via = placeAt(bearing, between(m.spec.hold || FIRST_M), prey);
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
    this.lull = 0;
    this.haste = 0;
  }

  // --------------------------------------------------------------- pictures

  /** The name of the one it is on. Only the dead have no front and back. */
  pictureOf(m) {
    const [letter] = m.seq[Math.min(m.step, m.seq.length - 1)];
    return m.spec.prefix + letter + (m.state === 'death' ? '0' : '1');
  }

  /** On to the next one, which is not as tall as the last. */
  setFrame(m) {
    const off = this.offsets?.[this.pictureOf(m)];
    // A world sprite hangs from its topoffset, measured up from the thing's
    // feet: the middle of it is half a sprite below that.
    if (off) m.middle = (off.top - off.h / 2) * UNIT_M;
  }

  /** Have it go through one of its tables, from the top. */
  play(m, seq) {
    m.seq = seq;
    m.step = 0;
    m.t = 0;
    this.setFrame(m);
  }

  // --------------------------------------------------------------- update

  /** @param {{x: number, z: number}} prey whom they are after, those of them
   *    that are not after anybody in particular */
  update(dt, prey) {
    if (!this.ready) return;
    this.lull -= dt;
    for (const m of this.live) this.step(m, dt, m.prey || prey);
    this.live = this.live.filter((m) => {
      if (m.state !== 'death' || !m.done) return true;
      this.take(m);
      return false;
    });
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
        if (spec.sfx.sight) this.say(m, spec.sfx.sight);
      }
      // A_Chase growls now and then. In a dark room with the phone up, this
      // is the thing that tells you something is behind you.
      m.nextGrowl -= dt;
      if (m.nextGrowl <= 0) {
        m.nextGrowl = 4 + Math.random() * 8;
        this.say(m, spec.sfx.active);
      }
    }

    if (m.thrown) this.slide(m, dt);
    else if (m.state === 'rush') this.rush(m, dt, p);
    else if (m.back) this.flyBack(m, dt, p);
    else if (m.state === 'walk' && !m.coming && !m.falling) {
      m.rest -= dt;
      if (this.mayAttack(m, dist) && Math.random() < dt * (this.inSight(m) ? EAGER : UNSEEN)) {
        m.state = 'attack';
        m.wait = 0;
        if (spec.hold) (m.prey || this).lull = between(LULL_S) * (1 - this.haste / 2);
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
        if (hard) this.say(m, 'hit');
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
          this.doAttack(m, dist, p);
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
        const push = Math.min((want - gap) * 0.5, this.elbow * dt);
        m.x += (ox / gap) * push;
        m.z += (oz / gap) * push;
      }
    }

    if (m.state === 'walk' || m.falling || m.thrown) this.setFrame(m);
  }

  mayAttack(m, dist) {
    if (m.age < REACTION_S || m.rest > 0) return false;
    return m.spec.hold ? (m.prey || this).lull <= 0 : dist < m.spec.reach;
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
    if (holds && !m.via) m.via = placeAt(m.home + (Math.random() * 2 - 1) * PACE, between(spec.hold), p);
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

  doAttack(m, dist, p) {
    const { spec } = m;
    if (spec.charge) {
      this.say(m, spec.sfx.attack);
      m.state = 'rush';
      m.flight = new Flight({ x: m.x, y: m.y + m.middle, z: m.z }, { x: p.x, y: EYE_M, z: p.z }, spec.charge, this.steps);
      this.play(m, spec.rushing);
      this.onThrow(m);
      return;
    }
    if (spec.throws && dist > spec.reach) {
      this.say(m, spec.sfx.attack);
      this.fling(m);
      this.onThrow(m);
      return;
    }
    if (dist > spec.reach) return;   // swung and missed
    this.say(m, spec.sfx.melee || spec.sfx.attack);
    this.onPlayerHit(roll(spec.damage), m);
  }

  // ------------------------------------------------------ the one that comes

  /** On its way to where you were. */
  rush(m, dt, p) {
    const { flight } = m;
    const at = flight.go(dt);
    m.x = at.x;
    m.z = at.z;
    m.y = at.y - m.middle;
    this.setFrame(m);
    if (!m.by && flight.left < RUSH_ENDS_M) {
      if (flight.hits) {
        this.bit(m);
        this.turnBack(m, p);
        return;
      }
      m.by = true;
      if (flight.aimed) this.dodged();
    }
    if (flight.left < -RUSH_ENDS_M) this.turnBack(m, p);
  }

  /** One that threw itself has got to somebody. */
  bit(m) {
    this.onPlayerHit(roll(m.spec.damage), m);
  }

  /** It has had you or it has missed, and either way it goes back to its place. */
  turnBack(m, p = m.prey || HERE) {
    const [x, z] = [m.x - p.x, m.z - p.z];
    const bearing = Math.atan2(x, -z);
    m.back = {
      t: 0,
      bearing,
      turn: turnTo(bearing, m.home),
      dist: Math.hypot(x, z),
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
  flyBack(m, dt, p) {
    const { back } = m;
    back.t = Math.min(1, back.t + dt / BACK_S);
    const k = back.t * back.t * (3 - 2 * back.t);
    const { x, z } = placeAt(back.bearing + back.turn * k, back.dist + (back.out - back.dist) * k, p);
    m.x = x;
    m.z = z;
    m.y = back.y + (m.spec.fly.altitude - back.y) * k;
    this.setFrame(m);
    if (back.t >= 1) m.back = null;
  }

  // ------------------------------------------------------------ being hit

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
   * @param {{x: number, z: number}} [by] whose fist it was
   * @returns {boolean} whether that was the end of it
   */
  punched(m, amount, shove, by = HERE) {
    const flying = m.flight || m.back;
    const killed = this.hurt(m, amount, by);
    if (flying) return killed;
    this.shove(m, shove, by);
    if (killed) return true;
    if (m.state !== 'pain') this.say(m, m.spec.sfx.pain, by);
    m.state = 'pain';
    m.wait = 0;
    m.via = null;
    m.rest = between(m.spec.rest);
    this.play(m, m.spec.pain);
    return false;
  }

  shove(m, { farM, outM, ms }, by = HERE) {
    const [x, z] = [m.x - by.x, m.z - by.z];
    const from = Math.hypot(x, z) || 0.01;
    m.thrown = { x: x / from, z: z / from, far: Math.max(0, Math.min(farM, outM - from)), s: ms / 1000, t: 0 };
    if (!m.fly) m.vy = HOP;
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

  /** @returns {boolean} whether that was the end of it */
  hurt(m, amount, by) {
    if (!m || m.state === 'death') return false;
    m.hp -= amount;
    if (m.hp <= 0) {
      this.say(m, m.spec.sfx.death, by);
      this.die(m);
      this.onKill(m, by);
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
      this.say(m, m.spec.sfx.pain, by);
    }
    return false;
  }

  die(m) {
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
    this.play(m, m.spec.death);
  }

  /** Everything still breathing. */
  get aliveCount() {
    return this.live.filter((m) => m.state !== 'death').length;
  }
}

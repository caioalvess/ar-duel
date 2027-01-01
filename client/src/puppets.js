// The monsters of an invasion with somebody else in it.
//
// There is only one lot of them, and it is on the server: see server/squad.js.
// It says twenty times a second where they are, in a room with the portal in
// the middle of it. This turns that room until the portal is where this phone
// was told it goes, and draws them there, a moment late, so that there is
// always somewhere to go on to.
//
// What cannot wait for the server does not. One that you kill falls as you
// shoot it, one that you punch flies as you punch it, and what is thrown at you
// is in the air here, because only this phone knows whether you stepped aside.

import { KINDS } from '/shared/bestiary.js';
import { COME_S, EYE_M } from '/shared/brains.js';
import { Flight } from '/shared/flight.js';
import { Monsters } from './monsters.js';

/** They are shown as they were this long ago: two of the server's ticks, and a
 *  Wi-Fi that is not always on time. When it is worse than that, longer: every
 *  time there is nothing newer to go on to, by so much, and then little by
 *  little back again. */
const LATE_MS = [110, 260];
const LATER_MS = 25;
const SOONER_MS = 0.15;
/** So far out, the clock is put right at once and not little by little. */
const JUMP_MS = 400;
/** What this phone made one of them do, and what the server has it doing, are
 *  the same place again in this. */
const EASE_S = 0.15;
/** A rush is over so near you: see brains.js. */
const RUSH_ENDS_M = 0.8;
const HERE = { x: 0, z: 0 };

export class Puppets extends Monsters {
  /** @param {Monsters} own the ones for playing alone, whose pictures these are */
  constructor(world, sfx, steps, own) {
    super(world, sfx, steps);
    this.own = own;
    /** The server's clock, as far behind it as they are shown. */
    this.clock = 0;
    this.late = LATE_MS[0];
    /** The last thing heard, on that clock. */
    this.newest = 0;
    /** Dead here, and not yet there. */
    this.gone = new Set();
    /** What has been done to them since the server was last told. */
    this.shot = [];
    this.fists = [];
    /** Called with those: `[[monster, damage], ...]`, and whether it was a fist. */
    this.onClaim = () => {};
    this.stand({ h: 0, x: 0, z: 0 }, 0);
  }

  async load() {
    await this.own.load();
    this.textures = this.own.textures;
    this.offsets = this.own.offsets;
    this.shade = this.own.shade;
    this.shots.textures = this.textures;
    this.shots.offsets = this.offsets;
    this.ready = true;
    return this;
  }

  /**
   * Where this phone is in the room they all share, and which way that lies.
   *
   * @param {{h: number, x: number, z: number}} at the place, and which way the
   *   portal is from it, in there
   * @param {number} bearing which way it is out here
   */
  stand(at, bearing) {
    this.at = at;
    this.bearing = bearing;
    this.turned = bearing - at.h;
    this.cos = Math.cos(this.turned);
    this.sin = Math.sin(this.turned);
  }

  /** A place in there, out here. */
  here(x, z) {
    const [dx, dz] = [x - this.at.x, z - this.at.z];
    return { x: dx * this.cos - dz * this.sin, z: dx * this.sin + dz * this.cos };
  }

  find(id) {
    return this.live.find((m) => m.id === id && m.state !== 'death') || null;
  }

  // ------------------------------------------------- what the server says

  /** @param {number} n its clock @param {any[][]} rows see `rows` in den.js */
  heard(n, rows) {
    this.newest = n;
    this.late = Math.max(LATE_MS[0], this.late - SOONER_MS);
    const off = n - this.late - this.clock;
    this.clock += Math.abs(off) > JUMP_MS ? off : off * 0.1;
    const there = new Set();
    for (const [id, kind, x, y, z, letter, hp, coming] of rows) {
      there.add(id);
      if (this.gone.has(id)) continue;
      const at = { n, ...this.here(x / 100, z / 100), y: y / 100, letter };
      const m = this.find(id) || this.appear(id, KINDS[kind], at, hp);
      m.trail.push(at);
      // The server has yet to hear of what was just done to it here.
      m.hp = Math.min(m.hp, hp);
      if (coming) m.coming ||= { t: 0 };
      else m.coming = null;
    }
    for (const id of this.gone) if (!there.has(id)) this.gone.delete(id);
    this.live = this.live.filter((m) => {
      if (m.state === 'death' || there.has(m.id)) return true;
      this.take(m);
      return false;
    });
  }

  appear(id, kind, at, hp) {
    const m = this.spawn(kind, 0, 1, true);
    Object.assign(m, { id, hp, x: at.x, y: at.y, z: at.z, letter: at.letter, trail: [], off: { x: 0, y: 0, z: 0 } });
    return m;
  }

  /** @param {{x: number, z: number}|null} at where whoever it is for stands, or
   *    null when that is you */
  threw(id, at) {
    const m = this.find(id);
    if (!m) return;
    const from = { x: m.x, y: m.y + m.spec.hand, z: m.z };
    this.shots.throw(m.spec.throws, from, at && { ...this.here(at.x, at.z), y: EYE_M });
  }

  /** It has thrown itself, and at you. */
  rushed(id) {
    const m = this.find(id);
    if (!m) return;
    m.by = false;
    m.flight = new Flight({ x: m.x, y: m.y + m.middle, z: m.z }, this.world.camera.position, m.spec.charge, this.steps);
  }

  /** Somebody else got it. What you got is down already. */
  fell(id) {
    const m = this.find(id);
    if (m) this.die(m);
  }

  // ---------------------------------------------------------- what is done

  die(m) {
    this.gone.add(m.id);
    super.die(m);
  }

  hurt(m, amount) {
    return this.wound(m, amount, this.shot);
  }

  punched(m, amount, shove) {
    const flying = !!m.flight;
    m.flight = null;
    const killed = this.wound(m, amount, this.fists);
    if (!flying) this.shove(m, shove);
    return killed;
  }

  wound(m, amount, told) {
    if (!m || m.state === 'death') return false;
    told.push([m.id, amount]);
    m.hp -= amount;
    if (m.hp > 0) return false;
    this.say(m, m.spec.sfx.death);
    this.die(m);
    return true;
  }

  // ---------------------------------------------------------------- moving

  update(dt) {
    this.clock += dt * 1000;
    if (this.clock > this.newest) {
      // Stopped for a moment, and not from here to there in one frame.
      this.clock = this.newest;
      this.late = Math.min(LATE_MS[1], this.late + LATER_MS);
    }
    super.update(dt, HERE);
    for (const [told, fist] of [[this.shot, false], [this.fists, true]]) {
      if (told.length) this.onClaim(told.splice(0), fist);
    }
  }

  step(m, dt) {
    if (m.state === 'death') {
      super.step(m, dt, HERE);
      return;
    }
    if (m.coming) m.coming.t = Math.min(1, m.coming.t + dt / COME_S);
    const to = this.placeOf(m);
    const { off } = m;
    if (m.flight || m.thrown) {
      if (m.flight) this.charge(m, dt);
      else this.slide(m, dt);
      if (!m.flight) m.y = to.y + off.y;
      for (const k of ['x', 'y', 'z']) off[k] = m[k] - to[k];
    } else {
      const left = Math.exp(-dt / EASE_S);
      for (const k of ['x', 'y', 'z']) {
        off[k] *= left;
        m[k] = to[k] + off[k];
      }
    }
    this.tint(m);
    this.setFrame(m);
  }

  /** Where the server had it, at the moment that is being shown. */
  placeOf({ trail }) {
    while (trail.length > 2 && trail[1].n <= this.clock) trail.shift();
    const [a, b = a] = trail;
    const k = b === a ? 1 : Math.max(0, Math.min(1, (this.clock - a.n) / (b.n - a.n)));
    const mid = (key) => a[key] + (b[key] - a[key]) * k;
    return { x: mid('x'), y: mid('y'), z: mid('z') };
  }

  /** On its way to where you were. What it does after that is the server's. */
  charge(m, dt) {
    const { flight } = m;
    const at = flight.go(dt);
    Object.assign(m, { x: at.x, y: at.y - m.middle, z: at.z });
    if (!m.by && flight.left < RUSH_ENDS_M) {
      m.by = true;
      if (flight.hits) {
        m.flight = null;
        this.bit(m);
      } else if (flight.aimed) this.dodged();
    }
    if (flight.left < -RUSH_ENDS_M) m.flight = null;
  }

  /** The one it is on now, or, flying off a fist, how that looks. */
  pictureOf(m) {
    if (m.state === 'death' || !m.trail) return super.pictureOf(m);
    const letter = m.thrown ? m.spec.pain[0][0] : m.trail[0].letter;
    return `${m.spec.prefix}${letter}1`;
  }

  clear() {
    super.clear();
    this.gone.clear();
    this.shot.length = 0;
    this.fists.length = 0;
  }
}

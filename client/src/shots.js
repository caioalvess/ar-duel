// What they throw at you, and getting out of its way.
//
// In DOOM a ball of fire is aimed once. P_SpawnMissile takes the angle to
// where you are as it leaves the hand, and after that nobody touches it: it
// goes in a straight line until it meets something. That is the whole reason
// it can be dodged. Here they used to be turned toward you on every frame, on
// the reasoning that somebody holding a phone does not move, and so not one of
// them ever missed.
//
// Somebody holding a phone can take a step to the side. So this is DOOM's rule
// again, at a speed that leaves time to take it. And since the room is seen
// through the phone, what moves on the screen when you step is the ball: it
// slides over and goes by.

import { Sprite, Vector3 } from 'three';
import { UNIT_M } from './arsenal.js';
import { UNIT_W, cutout } from './cutouts.js';
import { PRINT } from './ink.js';

const TIC = 1 / 35;
const UP = new Vector3(0, 1, 0);

/**
 * The things that get thrown: two frames in flight, three for the burst.
 *
 * Projectile damage in DOOM is not in the state table, it is in
 * PIT_CheckThing: `damage = ((P_Random()%8)+1) * tmthing->info->damage`.
 * MT_TROOPSHOT carries 3 and MT_HEADSHOT carries 5, which is why the
 * cacodemon's ball hurts nearly twice as much as the imp's for the same
 * two pictures of fire.
 *
 * `speed` is metres a second and is not DOOM's, which is ten for both. That
 * crosses a room in half a second, and it takes most of one to see a thing
 * coming and be somewhere else. `stray` is how far off the line one may leave,
 * in degrees: they come in threes, and not every one of the three is for you.
 */
const KINDS = {
  bal1: {
    dress: PRINT.fire,
    fly: ['bal1a0', 'bal1b0'],
    burst: ['bal1c0', 'bal1d0', 'bal1e0'],
    damage: { unit: 3, steps: 8 },
    speed: 3.6,
    stray: 4,
  },
  bal2: {
    dress: PRINT.plasma,
    fly: ['bal2a0', 'bal2b0'],
    burst: ['bal2c0', 'bal2d0', 'bal2e0'],
    damage: { unit: 5, steps: 8 },
    speed: 3.2,
    stray: 5,
  },
  /**
   * A zombie's bullet, which in DOOM is not there to be seen: it hits or it
   * does not, the instant it is fired. What DOOM does draw is the spark where
   * one lands, and that is what comes across the room here. A_PosAttack's
   * damage, and a third of its spread.
   */
  shot: {
    dress: PRINT.fire,
    fly: ['puffa0'],
    size: 0.6,
    burst: [],
    damage: { unit: 3, steps: 5 },
    speed: 4.6,
    stray: 8,
  },
};

const FLY_TICS = 4;
const BURST_TICS = 6;
/**
 * How near one of these is ever drawn, flying and going off.
 *
 * They burst on you, which is to say on the lens, and half a metre from a
 * phone's narrow one the fire is four times as wide as the screen: half a
 * second of solid blue with a fight somewhere behind it. And they come in
 * threes. So one may loom a little on its way in, and what it does when it
 * gets here is kept to a tenth of the picture.
 */
const NEAREST_M = 2;
const BURST_NEAREST_M = 4;
/** Thrown at your face: how near the eyes it lands, and how far under them. */
const LANDS_M = 0.6;
const AIM_M = 0.08;
/** Wider of you than this and it has missed: half a head and half a ball. */
const WIDE_M = 0.22;
/** DOOM throws them one at a time. Out of a burst, each is worth this of one. */
const SHARE = 2 / 3;
/** One that goes by meets the wall behind you, this much further on. */
const WALL_M = 1.6;

export const roll = (d) => d.unit * (1 + Math.floor(Math.random() * d.steps));

const OFF = new Vector3();

/** Something on its way, in a straight line, to where you were. */
export class Flight {
  /**
   * @param {Vector3} from where it leaves
   * @param {Vector3} eye  and where you are looking out from
   * @param {object} how   `speed` in metres a second, `stray` in degrees, and
   *   `wide`, how far to one side of you it can go and still have got you
   * @param {object} steps how far you have moved: see steps.js
   */
  constructor(from, eye, { speed, stray = 0, wide = WIDE_M }, steps) {
    this.from = from.clone();
    this.to = eye.clone();
    this.to.y -= AIM_M;
    this.dir = this.to.clone().sub(from);
    /** How far it has to go to get to you, and how far it has gone. */
    this.far = this.dir.length();
    this.gone = 0;
    this.dir.divideScalar(this.far);
    // `(P_Random()-P_Random())`, which is mostly straight and now and then not.
    const off = () => (Math.random() - Math.random()) * stray * (Math.PI / 180);
    if (stray) {
      this.dir.applyAxisAngle(UP, off());
      this.dir.y += off() * 0.4;
      this.dir.normalize();
    }
    this.speed = speed;
    this.reach = wide;
    this.steps = steps;
    this.was = steps.at.clone();
    this.at = from.clone();
    /** Would it have got you, if you had stayed there? */
    this.aimed = this.hits;
  }

  go(dt) {
    this.gone += this.speed * dt;
    // You have gone one way, which through a phone is the ball going the other.
    this.at.copy(this.from).addScaledVector(this.dir, this.gone).add(this.was).sub(this.steps.at);
    return this.at;
  }

  /** Metres until it gets to you, and then since it did. */
  get left() {
    return this.far - this.gone;
  }

  /** The way things are, is it going to get you? */
  get hits() {
    OFF.copy(this.at).sub(this.to);
    return OFF.addScaledVector(this.dir, -OFF.dot(this.dir)).length() < this.reach;
  }
}

export class Shots {
  /**
   * @param {object} world the shared 3D scene and camera
   * @param {object} sfx   the sound bank
   * @param {object} steps how far you have moved
   */
  constructor(world, sfx, steps) {
    this.world = world;
    this.sfx = sfx;
    this.steps = steps;
    /** Given by whoever loads the pictures: see Monsters.load. */
    this.textures = new Map();
    this.offsets = {};
    this.live = [];

    /** One got you: how much it hurts, and the thing itself. */
    this.onHit = () => {};
    /** One was going to and did not, because you were not there any more. */
    this.onDodge = () => {};
  }

  /** Every picture of theirs, and how each is dressed. */
  static pictures() {
    return Object.values(KINDS).flatMap((k) => [...k.fly, ...k.burst].map((name) => [name, k.dress]));
  }

  /** @param {string} kind one of KINDS @param {Vector3} from */
  throw(kind, from) {
    const kit = KINDS[kind];
    const sprite = new Sprite(cutout(this.textures.get(kit.fly[0])));
    sprite.renderOrder = 2;
    this.world.scene.add(sprite);
    const flight = new Flight(from, this.world.camera.position, kit, this.steps);
    const shot = { kind, kit, sprite, flight, x: from.x, y: from.y, z: from.z, t: 0, step: 0, burst: false, by: false };
    this.live.push(shot);
    this.show(shot, kit.fly[0]);
    return shot;
  }

  update(dt) {
    for (const s of this.live) this.step(s, dt);
    this.live = this.live.filter((s) => {
      if (s.done) this.drop(s);
      return !s.done;
    });
  }

  step(s, dt) {
    const { kit, flight } = s;
    s.t += dt;
    if (s.burst) {
      if (s.t < BURST_TICS * TIC) return;
      s.t = 0;
      s.step++;
      if (s.step >= kit.burst.length) s.done = true;
      else this.show(s, kit.burst[s.step]);
      return;
    }

    const { x, y, z } = flight.go(dt);
    Object.assign(s, { x, y, z });
    if (!s.by && flight.left < LANDS_M) {
      if (flight.hits) {
        this.land(s);
        return;
      }
      s.by = true;
      if (flight.aimed) this.onDodge();
    }
    if (flight.left < -WALL_M) {
      // Behind you, and heard: it was that close.
      if (kit.burst.length) this.sfx?.play?.('dsfirxpl', { volume: 0.25 });
      s.done = true;
      return;
    }
    this.show(s, kit.fly[Math.floor(s.t / (FLY_TICS * TIC)) % kit.fly.length]);
  }

  land(s) {
    const { kit } = s;
    s.burst = true;
    s.step = 0;
    s.t = 0;
    if (kit.burst.length) {
      this.show(s, kit.burst[0]);
      this.sfx?.play?.('dsfirxpl');
    } else s.done = true;
    // The thing itself, which is still on the side it came from.
    this.onHit(Math.round(roll(kit.damage) * SHARE), s);
  }

  show(s, name) {
    const tex = this.textures.get(name);
    const off = this.offsets[name];
    if (!tex || !off) return;
    s.sprite.material.map = tex;
    s.sprite.position.set(s.x, s.y, s.z);
    const far = s.sprite.position.distanceTo(this.world.camera.position);
    const size = (s.kit.size || 1) * Math.min(1, far / (s.burst ? BURST_NEAREST_M : NEAREST_M));
    s.sprite.scale.set((off.w + 2) * UNIT_W * size, (off.h + 2) * UNIT_M * size, 1);
  }

  drop(s) {
    this.world.scene.remove(s.sprite);
    s.sprite.material.dispose();
  }

  clear() {
    for (const s of this.live) this.drop(s);
    this.live.length = 0;
  }
}

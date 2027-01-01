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

import { Sprite } from 'three';
import { SHARE, THROWN, UNIT_M, roll } from '/shared/bestiary.js';
import { Flight } from '/shared/flight.js';
import { UNIT_W, cutout } from './cutouts.js';
import { PRINT } from './ink.js';

const TIC = 1 / 35;

/** What they look like: two frames in flight, three for the burst. */
const KINDS = {
  bal1: { ...THROWN.bal1, dress: PRINT.fire, fly: ['bal1a0', 'bal1b0'], burst: ['bal1c0', 'bal1d0', 'bal1e0'] },
  bal2: { ...THROWN.bal2, dress: PRINT.plasma, fly: ['bal2a0', 'bal2b0'], burst: ['bal2c0', 'bal2d0', 'bal2e0'] },
  shot: { ...THROWN.shot, dress: PRINT.fire, fly: ['puffa0'], size: 0.6, burst: [] },
};

/** For what is not meant for you, it does not matter where you have gone. */
const NOBODY = { at: { x: 0, y: 0, z: 0 } };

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
/** Thrown at your face: how near the eyes it lands. */
const LANDS_M = 0.6;
/** One that goes by meets the wall behind you, this much further on. */
const WALL_M = 1.6;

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

  /**
   * @param {string} kind one of KINDS
   * @param {{x: number, y: number, z: number}} from
   * @param {{x: number, y: number, z: number}} [at] somebody else, whose own
   *   phone knows whether it gets them. Here it is only to be seen.
   */
  throw(kind, from, at) {
    const kit = KINDS[kind];
    const sprite = new Sprite(cutout(this.textures.get(kit.fly[0])));
    sprite.renderOrder = 2;
    this.world.scene.add(sprite);
    const flight = at ? new Flight(from, at, kit, NOBODY) : new Flight(from, this.world.camera.position, kit, this.steps);
    const shot = { kind, kit, away: !!at, sprite, flight, x: from.x, y: from.y, z: from.z, t: 0, step: 0, burst: false, by: false };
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
    if (s.away && flight.left < LANDS_M) {
      this.splash(s);
      return;
    }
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
    this.splash(s);
    if (kit.burst.length) this.sfx?.play?.('dsfirxpl');
    // The thing itself, which is still on the side it came from.
    this.onHit(Math.round(roll(kit.damage) * SHARE), s);
  }

  /** What it does when it gets there, if it does anything. */
  splash(s) {
    s.burst = true;
    s.step = 0;
    s.t = 0;
    if (s.kit.burst.length) this.show(s, s.kit.burst[0]);
    else s.done = true;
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

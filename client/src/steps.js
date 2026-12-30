// How far you have just moved.
//
// The game does not know where in the room you are, and an iPhone's browser has
// no way of telling it. What it can say, sixty times a second, is how hard the
// phone is being pushed and which way. That is enough for the one thing a ball
// of fire has to know: in the second and a half since it was thrown, did
// whoever it was thrown at get out of the way?
//
// Pushes add up to a speed and the speed to a distance. The least error in a
// push would walk you across the street in half a minute, so both of them leak,
// and a phone that is being held still is not going anywhere whatever the sums
// say. A step to the side is there for as long as anything is in the air, and
// is forgotten a few seconds later.
//
// The numbers were chosen on made-up people: a thousand steps, crouches, turns
// and taps, with the sway of a hand and the error of a sensor on top. A step
// comes out at four fifths of what it was, and standing still at three
// centimetres.

import { Vector3 } from 'three';

/** How long a speed is remembered, and how long a distance. */
const SPEED_S = 6;
const PLACE_S = 8;
/** A hand trembles ten times a second: how much of that is smoothed away. */
const SOFT_S = 0.07;
/** Pushed less than this, for this long, it is being held still. */
const CALM_MS2 = 0.6;
const CALM_S = 0.1;
/** And then its speed is gone in this. */
const REST_S = 0.08;
/**
 * How far in front of you a phone is held.
 *
 * Turning on the spot swings it round you, half a metre of it for a quarter of
 * a turn, and it is the phone that says it has moved. It is you that they are
 * throwing at, so what the turn did is taken off.
 */
const ARM_M = 0.42;

const leak = (dt, seconds) => Math.exp(-dt / seconds);

export class Steps {
  /** @param {object} look which way the phone is pointing */
  constructor(look) {
    this.look = look;
    /** How far from where you were, in metres of the room. */
    this.at = new Vector3();
    this.speed = new Vector3();
    this.on = false;
    this._soft = new Vector3();
    this._push = new Vector3();
    this._arm = new Vector3();
    this._swung = new Vector3();
    this._calm = 0;
    this._last = 0;
    this._heard = -Infinity;
    this._onMotion = this._onMotion.bind(this);
  }

  /** Is this phone saying anything? Some have nothing to say it with. */
  get works() {
    return this.on && performance.now() - this._heard < 500;
  }

  /** The permission it takes on an iPhone is the one the gyroscope asked for. */
  start() {
    if (this.on) return;
    this.on = true;
    this.speed.set(0, 0, 0);
    this._soft.set(0, 0, 0);
    this._calm = 0;
    this._last = 0;
    window.addEventListener('devicemotion', this._onMotion, { passive: true });
  }

  stop() {
    this.on = false;
    window.removeEventListener('devicemotion', this._onMotion);
  }

  _onMotion({ acceleration: own, accelerationIncludingGravity: all, timeStamp }) {
    if (!own || !all || own.x === null || all.x === null || this.look.mode !== 'gyro') return;
    this._heard = performance.now();
    const dt = this._last ? (timeStamp - this._last) / 1000 : 0;
    this._last = timeStamp;

    const { look, _push: push, _arm: arm, speed, at } = this;
    look.update();
    const was = this._swung.copy(arm);
    arm.set(0, 0, -ARM_M).applyQuaternion(look.quaternion);
    // The first one, or the first after a while: there is nothing to add it to.
    if (!(dt > 0 && dt < 0.2)) return;

    // An iPhone counts every push the wrong way round, and gravity with them.
    // Nothing says so, but gravity gives it away.
    push.set(all.x - own.x, all.y - own.y, all.z - own.z);
    const sign = look.toRoom(push).y < 0 ? -1 : 1;
    look.toRoom(push.set(own.x, own.y, own.z).multiplyScalar(sign));

    this._soft.lerp(push, Math.min(1, dt / SOFT_S));
    this._calm = this._soft.length() < CALM_MS2 ? this._calm + dt : 0;

    speed.addScaledVector(push, dt).multiplyScalar(leak(dt, this._calm > CALM_S ? REST_S : SPEED_S));
    at.addScaledVector(speed, dt).add(was).sub(arm).multiplyScalar(leak(dt, PLACE_S));
  }
}

// Something on its way, in a straight line, to where you were.
//
// DOOM aims a ball of fire once. P_SpawnMissile takes the angle to where you
// are as it leaves the hand, and after that nobody touches it. That is the
// whole reason it can be dodged.

/** Thrown at your face, and this far under the eyes. */
const AIM_M = 0.08;
/** Wider of you than this and it has missed: half a head and half a ball. */
const WIDE_M = 0.22;

const copy = ({ x, y, z }) => ({ x, y, z });

export class Flight {
  /**
   * @param {{x: number, y: number, z: number}} from where it leaves
   * @param {{x: number, y: number, z: number}} eye  and where you are looking out from
   * @param {object} how   `speed` in metres a second, `stray` in degrees, and
   *   `wide`, how far to one side of you it can go and still have got you
   * @param {{at: {x: number, y: number, z: number}}} steps how far you have
   *   moved: see client/src/steps.js
   */
  constructor(from, eye, { speed, stray = 0, wide = WIDE_M }, steps) {
    this.from = copy(from);
    this.to = copy(eye);
    this.to.y -= AIM_M;
    const d = { x: this.to.x - from.x, y: this.to.y - from.y, z: this.to.z - from.z };
    /** How far it has to go to get to you, and how far it has gone. */
    this.far = Math.hypot(d.x, d.y, d.z);
    this.gone = 0;
    for (const k of ['x', 'y', 'z']) d[k] /= this.far;
    // `(P_Random()-P_Random())`, which is mostly straight and now and then not.
    const off = () => (Math.random() - Math.random()) * stray * (Math.PI / 180);
    if (stray) {
      const a = off();
      [d.x, d.z] = [d.x * Math.cos(a) + d.z * Math.sin(a), d.z * Math.cos(a) - d.x * Math.sin(a)];
      d.y += off() * 0.4;
      const long = Math.hypot(d.x, d.y, d.z);
      for (const k of ['x', 'y', 'z']) d[k] /= long;
    }
    this.dir = d;
    this.speed = speed;
    this.reach = wide;
    this.steps = steps;
    this.was = copy(steps.at);
    this.at = copy(from);
    /** Would it have got you, if you had stayed there? */
    this.aimed = this.hits;
  }

  go(dt) {
    this.gone += this.speed * dt;
    // You have gone one way, which through a phone is the ball going the other.
    for (const k of ['x', 'y', 'z']) this.at[k] = this.from[k] + this.dir[k] * this.gone + this.was[k] - this.steps.at[k];
    return this.at;
  }

  /** Metres until it gets to you, and then since it did. */
  get left() {
    return this.far - this.gone;
  }

  /** The way things are, is it going to get you? */
  get hits() {
    const { at, to, dir } = this;
    const [x, y, z] = [at.x - to.x, at.y - to.y, at.z - to.z];
    const along = x * dir.x + y * dir.y + z * dir.z;
    return Math.hypot(x - dir.x * along, y - dir.y * along, z - dir.z * along) < this.reach;
  }
}

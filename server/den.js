import { readFileSync } from 'node:fs';
import { KINDS } from '../shared/bestiary.js';
import { Brains, turnTo } from '../shared/brains.js';
import { NEWS } from '../shared/protocol.js';

const PICTURES = JSON.parse(readFileSync(new URL('../client/assets/doom/mon/offsets.json', import.meta.url), 'utf8'));
/** Nobody moves, as far as anybody here can tell. */
const STILL = { at: { x: 0, y: 0, z: 0 } };
const DEG = Math.PI / 180;
/** So far past somebody it turns round. */
const PAST_M = -0.8;

const cm = (metres) => Math.round(metres * 100);

/**
 * The monsters of an invasion with more than one of you in it.
 *
 * They think here as they do on a phone that is playing alone, in a room where
 * the portal is the middle of everything. Nothing is drawn: what they do is
 * written down in `news`, and where they are in `rows`, and each phone puts its
 * own pictures on it from where it stands.
 *
 * What gets to somebody is up to their own phone, which is the one that knows
 * whether they stepped out of the way. All but teeth: those are decided here.
 */
export class Den extends Brains {
  constructor() {
    super(STILL);
    this.offsets = PICTURES;
    this.news = [];
    this.nextId = 1;
    // Two at a time come out here, and one on top of the other would be next to
    // it from one tick to the next.
    this.elbow = 2;
  }

  dress(m) {
    m.id = this.nextId++;
  }

  /** Each noise is for one phone: whose monster it is, or who hurt it. All of
   *  them on all of the phones in a room is an echo. Whoever kills one has
   *  heard it already. */
  say(m, name, by) {
    const who = by || m.prey;
    if (who && m.hp > 0) this.news.push([NEWS.SAY, name, who.id]);
  }

  fling(m) {
    this.news.push([NEWS.THROW, m.id, m.prey.id]);
  }

  doAttack(m, dist, prey) {
    super.doAttack(m, dist, prey);
    if (m.state === 'rush') this.news.push([NEWS.RUSH, m.id, prey.id]);
  }

  rush(m, dt, prey) {
    const { flight } = m;
    const at = flight.go(dt);
    m.x = at.x;
    m.z = at.z;
    m.y = at.y - m.middle;
    if (flight.left < PAST_M) this.turnBack(m, prey);
  }

  /** Whoever it is after says which way they are looking, and how wide. */
  inSight(m) {
    const { prey } = m;
    if (prey.yaw === null) return true;
    const way = Math.atan2(m.x - prey.x, prey.z - m.z);
    return Math.abs(turnTo(prey.yaw * DEG, way)) < prey.half * DEG;
  }

  /** The dead are for the phones to lay out. */
  hurt(m, amount, by) {
    const killed = super.hurt(m, amount, by);
    if (killed) m.done = true;
    return killed;
  }

  find(id) {
    return this.live.find((m) => m.id === id && m.state !== 'death') || null;
  }

  /** Off to somebody else, from wherever it is. */
  turnOn(m, prey, home) {
    m.prey = prey;
    m.home = home;
    m.via = null;
    m.back = null;
  }

  /** Where everybody is and what they look like: number, kind, x, y and z in
   *  centimetres, which picture, health, and whether it is still coming out. */
  get rows() {
    return this.live.filter((m) => m.state !== 'death').map((m) => [
      m.id, KINDS.indexOf(m.kind), cm(m.x), cm(m.y), cm(m.z),
      m.seq[Math.min(m.step, m.seq.length - 1)][0], m.hp, m.coming ? 1 : 0,
    ]);
  }
}

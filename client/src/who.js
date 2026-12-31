import { CONFIG } from '/shared/config.js';

// Which of the people in the picture is playing, and which of the players it is.
//
// The camera sees people and not names. With one opponent every person under
// the crosshair used to be them, so shooting a passer-by, or somebody on the
// sofa, took health off whoever you were playing.
//
// So everybody is recorded before it starts: see scan.js. One phone looks at
// each of them for a moment, and the others are sent what it made of them. From
// then on, who somebody is comes down to whose recording they are most like,
// and whether they are like any of them at all. It is the same from behind, and
// it does not have to be learnt in the middle of a match.
//
// How tall they are has its say too. A child is no shorter in a picture than
// somebody further away, but the phone knows how far down it is looking at their
// feet, and that gives them away.
//
// Whoever went in without being recorded still gives themselves away:
//
//   they hold a phone up in front of them, and passers-by let their arms hang;
//   the body faces the way the phone points, which the server is told;
//   they do not change clothes, so once the first two leave no doubt, the
//   colours of the shirt and the trousers settle the rest;
//   and nobody is in two places, so whoever was over there a moment ago is not
//   the one over here.
//
// And where two of the recorded are hard to tell apart, that is what decides.
//
// None is certain. A compass indoors can be off by a quarter of a turn, and
// people do eat and wave. So they are weighed: each says how much likelier
// what is seen is of that player than of anybody else, as a logarithm, and
// what they say is added up. Above nothing, it is them.
//
// In doubt it is them too. A shot in the back in the first second of a match
// has to count, before anything has been learnt and with no arms to be seen,
// and one swallowed there is worse than a passer-by who counts now and then.

const W = CONFIG.who;

const BINS = 36;
const STEP = 360 / BINS;

/** The short way round from one bearing to another, -180 to 180. */
const between = (a, b) => ((((a - b) % 360) + 540) % 360) - 180;

/** A bump of one, spread over the circle around `deg`. */
function bump(deg, wide) {
  const out = new Float32Array(BINS);
  let sum = 0;
  for (let i = 0; i < BINS; i++) {
    const off = between(i * STEP, deg) / wide;
    sum += out[i] = Math.exp(-0.5 * off * off);
  }
  for (let i = 0; i < BINS; i++) out[i] /= sum;
  return out;
}

/** Colours as far apart as they look, from [r, g, b]. */
function lab(r, g, b) {
  const lin = (v) => (v > 10.31 ? ((v / 255 + 0.055) / 1.055) ** 2.4 : v / 3294.6);
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505);
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** Lighter or darker counts for less: clouds pass, and people walk under lamps. */
const unlike = (p, q, i) => Math.hypot((p[i] - q[i]) * 0.6, p[i + 1] - q[i + 1], p[i + 2] - q[i + 2]);

/** How different two sets of clothes are: as much as what differs most in them. */
const differ = (p, q) => Math.max(unlike(p, q, 0), p.length > 3 && q.length > 3 ? unlike(p, q, 3) * 0.9 : 0);

/** How much like the player whoever wears these has been, and for how long. */
const proven = (l) => (l.like * l.n) / (l.n + W.fewest);

/** The clothes among these that these could be, if any. */
function nearest(worn, look) {
  let out = null;
  let off = W.sameLook;
  for (const l of worn) {
    const d = l.look.length === look.length ? differ(l.look, look) : Infinity;
    if (d < off) [off, out] = [d, l];
  }
  return out;
}

/** Metres from one place to another. */
const apart = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);

/** How alike two prints are: 1 for the same picture twice. */
export function likeness(p, q) {
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += p[i] * q[i];
  return sum;
}

/** To the length of one, which is what `likeness` goes by. */
export function unit(p) {
  const long = Math.sqrt(likeness(p, p)) || 1;
  for (let i = 0; i < p.length; i++) p[i] /= long;
  return p;
}

/** From the waist up, or all of them. */
export const KINDS = ['whole', 'top'];

const HOPE = bump(0, W.compassDeg).map((v) => W.compassTrust * v + (1 - W.compassTrust) / BINS);

export class Who {
  constructor() {
    /** For each player, how far their compass and this one have been apart. */
    this._apart = new Map();
    /** For each player, how much has been learnt of that. */
    this._lessons = new Map();
    /** For each player, the clothes seen on them and on whoever is not them. */
    this._worn = new Map();
    /** For each player, where they were last seen beyond doubt, and when. */
    this._spot = new Map();
    /** Everybody seen in the last few seconds, and where. */
    this._about = [];
    this._at = 0;
    /** What the players were recorded looking like, by who they are, and what
     *  others who are about were. */
    this._signs = new Map();
    this._others = [];
    /** How tall this phone found whoever it recorded, by their recording. */
    this._tall = new Map();
    this._printedAt = -Infinity;
  }

  /**
   * Everybody who has been recorded.
   *
   * @param {Map<number, {whole: Float32Array|null, top: Float32Array, mark: string}>} signs
   *   of the others: nobody is in their own camera
   * @param {Array} others the same, of people who are not playing
   */
  known(signs, others) {
    this._signs = signs;
    this._others = others;
  }

  /** This phone recorded somebody, and that is how tall they are. */
  measured(mark, tall) {
    this._tall.set(mark, tall);
  }

  has(id) {
    return this._signs.has(id);
  }

  /**
   * Is it time to look at who they are? At once if somebody in the picture has
   * not been looked at, often while they are new to it, and now and then after
   * that. With nobody there it may be any moment, and until somebody turns up
   * it costs next to nothing.
   */
  due(bodies, now) {
    if (!this._signs.size && !this._others.length) return false;
    const least = Math.min(3, ...bodies.map((b) => b.track?.prints || 0));
    if (now - this._printedAt < (!bodies.length || !least ? W.newMs : least < 3 ? W.freshMs : W.againMs)) return false;
    this._printedAt = now;
    // Somebody recorded without their feet can only be compared from the waist up.
    return [...this._signs.values(), ...this._others].every((s) => s.whole) || 'both';
  }

  /** A shot at somebody who is not playing, or so it says: look again. */
  doubt() {
    this._printedAt = -Infinity;
  }

  forget() {
    this._apart.clear();
    this._lessons.clear();
    this._worn.clear();
    this._spot.clear();
    this._about = [];
  }

  /**
   * Gives every body its `who`: the id of a player, or null for anybody else.
   *
   * @param {Array} bodies what the reader found, each on its `track`
   * @param {Array} rivals the other players, with the `heading` and `tilt` of
   *   their phones in degrees, or null
   * @param {(body: object) => number|null} facing which way a body faces, in
   *   compass degrees
   * @param {(body: object) => {x: number, z: number}|null} place where a body
   *   is, in metres from here, however the phone has turned since
   * @param {(body: object) => number|null} tall how tall it is, in heights of
   *   this phone
   */
  judge(bodies, rivals, facing, place, tall = () => null, now = performance.now()) {
    const gone = Math.min(1, (now - this._at) / W.forgetMs);
    this._at = now;
    for (const [id, n] of this._lessons) this._lessons.set(id, n * (1 - gone));
    for (const apart of this._apart.values()) {
      for (let i = 0; i < BINS; i++) apart[i] += (HOPE[i] - apart[i]) * gone;
    }

    for (const body of bodies) {
      const { track } = body;
      track.at = place(body);
      track.away = Math.abs(body.turned) > 110;
      if (body.print) this._print(track, body.print);
      const high = tall(body);
      if (high) track.tall = track.tall ? track.tall + (high - track.tall) * 0.2 : high;
      if (!track.says) this._recall(track, bodies, now);
      track.seen = Math.min(W.steady, track.seen + 1);
      if (body.look) {
        const [r, g, b, ...legs] = body.look;
        track.look = legs.length ? [...lab(r, g, b), ...lab(...legs)] : lab(r, g, b);
      }
      const deg = facing(body);
      for (const r of rivals) {
        // With nothing to go by, whatever was held against them wears off: they
        // may have let the phone down a moment before it was known here.
        const was = track.says.get(r.id);
        const fresh = this._weigh(body, r, deg);
        if (body.look && !this.has(r.id)) this._dress(track, r.id, fresh);
        const said = fresh ?? (was < W.hunch ? W.hunch : null);
        if (said === null) continue;
        // The first times count for a lot and the later ones settle it: one odd
        // reading of somebody watched for a while is not another person.
        track.says.set(r.id, was === undefined ? said : was + (said - was) / track.seen);
      }
    }

    // Whoever is most like somebody who is not playing is not playing.
    const strangers = [...this._others];
    for (const [id, sign] of this._signs) if (!rivals.some((r) => r.id === id)) strangers.push(sign);
    for (const { track } of bodies) {
      track.other = Math.min(0, ...strangers.map((s) => -this._like(track, s)));
    }

    for (const body of bodies) {
      const { track } = body;
      body.who = null;
      let best = 0;
      for (const r of rivals) {
        const says = this._sum(track, r.id, now);
        // Slower to let go of somebody than to take them on, and there is only
        // one of each player: not this one if another is far more like them.
        const held = says + (track.who === r.id ? W.hold : 0);
        if (held <= best) continue;
        if (bodies.some((b) => b !== body && this._sum(b.track, r.id, now) > held + W.apart)) continue;
        best = held;
        body.who = r.id;
      }
      body.odds = best;
      track.who = body.who;
      if (body.who !== null) this._learn(body, rivals.find((r) => r.id === body.who), facing(body));
    }

    for (const { track } of bodies) {
      if (!track.at) continue;
      for (const r of rivals) {
        if (track.who === r.id && this._sum(track, r.id, now) >= W.sureOfThem) {
          this._spot.set(r.id, { track, at: track.at, when: now });
        }
      }
    }
    this._about = this._about.filter((a) => now - a.when < W.rememberMs && !bodies.some((b) => b.track === a.track));
    for (const { track } of bodies) if (track.at) this._about.push({ track, when: now });
  }

  /** All there is to say for this body being that player. */
  _sum(track, id, now) {
    const sign = this._signs.get(id);
    const told = track.says.get(id) ?? W.hunch;
    const says = told + this._reach(track, id, now);
    if (!sign) return says + this._dressed(track, id) + track.other;
    // Arms up, and turned the very way that player's phone is being aimed: a
    // camera with the sun in it does not get to say that it is somebody else.
    // In the first family match eleven good shots were lost to that.
    const like = Math.max(this._like(track, sign), told >= W.aiming ? W.inDoubt : -Infinity);
    return says + like + this._height(track, sign) + track.other;
  }

  /**
   * What it says that somebody looks like this recording, or does not. Nothing
   * before there has been time to look at them, and then in doubt it is them.
   */
  _like(track, sign) {
    const kind = KINDS.find((k) => track[k] && sign[k]);
    if (!kind) return 0;
    const says = (likeness(track[kind], sign[kind]) - W.signMid) * W.signPer;
    // One look may be of a blur, with the phone still on its way round. It is
    // enough to say it is them, and it takes a few to be sure that it is not.
    const sure = Math.min(1, ((track.looks || 0) + 1) / W.sureAfter);
    return Math.max(W.signAgainst * sure, Math.min(W.signFor, says));
  }

  /** Only against them: somebody the right height is not anybody in particular. */
  _height(track, sign) {
    const tall = this._tall.get(sign.mark);
    if (!tall || !track.tall) return 0;
    const over = Math.abs(Math.log(track.tall / tall)) - W.tallSlack;
    return over > 0 ? Math.max(W.tallAgainst, -over * W.tallPer) : 0;
  }

  /**
   * What the last few looks at somebody come to. One that is nothing like them
   * is somebody else, who has walked in front, and starts from nothing.
   */
  _print(track, print) {
    const kind = KINDS.find((k) => track[k] && print[k]);
    if (kind && likeness(track[kind], print[kind]) < W.another) {
      for (const k of KINDS) track[k] = null;
      track.prints = 0;
      track.looks = 0;
      track.tall = 0;
      track.says = new Map();
      track.seen = 0;
      track.who = null;
    }
    // Up close the feet are out of the picture, and from there on it is only
    // from the waist up that they are seen. What they looked like whole goes:
    // it was kept, and as nothing came to correct it, one bad look at somebody
    // on their way in made a stranger of them for as long as they stood there.
    if (!kind) track.prints = 0;
    track.looks = Math.min(W.printsKept, (track.looks || 0) + 1);
    track.prints = Math.min(W.printsKept, (track.prints || 0) + 1);
    for (const k of KINDS) {
      if (!print[k]) track[k] = null;
      else if (!track[k]) track[k] = Float32Array.from(print[k]);
      else {
        for (let i = 0; i < print[k].length; i++) track[k][i] += (print[k][i] - track[k][i]) / track.prints;
        unit(track[k]);
      }
    }
  }

  /**
   * Somebody comes back into the picture, or the phone swung round and lost
   * them. Whoever was in that place a moment ago and was not playing still is
   * not. Only what was against them is kept: a player needs no such help.
   */
  _recall(track, bodies, now) {
    track.says = new Map();
    track.seen = 0;
    if (!track.at) return;
    let near = null;
    let off = Infinity;
    for (const a of this._about) {
      if (bodies.some((b) => b.track === a.track)) continue;
      const d = apart(a.track.at, track.at);
      if (d < off && d < this._slack(track.at, now - a.when)) [near, off] = [a.track, d];
    }
    if (!near) return;
    for (const [id, says] of near.says) if (says < 0) track.says.set(id, says);
    track.seen = Math.min(near.seen, W.recall);
    track.look = near.look;
    // What they look like, until they have been looked at again.
    if (track.prints) return;
    for (const k of KINDS) track[k] = near[k] ? Float32Array.from(near[k]) : null;
    track.looks = near.looks;
  }

  /** How far somebody can have got since, allowing for how roughly it is known. */
  _slack(at, ms) {
    return W.roughM + Math.hypot(at.x, at.z) * W.rough + (ms / 1000) * W.paceM;
  }

  /** What it says that the player was seen elsewhere a moment ago. */
  _reach(track, id, now) {
    const spot = this._spot.get(id);
    if (!spot || spot.track === track || !track.at) return 0;
    const over = apart(spot.at, track.at) - this._slack(track.at, now - spot.when);
    return over > 0 ? Math.max(W.elsewhere, -over * W.perM) : 0;
  }

  /**
   * What the clothes say. Not whether they were ever seen on somebody who
   * might be this player, but whether whoever wears them has been as much like
   * the player, and for as long, as anybody has. One of them is the player,
   * and nobody changes clothes. A jacket or a rucksack does make another
   * person of somebody seen from behind, so there it counts for less.
   */
  _dressed(track, id) {
    const worn = this._worn.get(id);
    if (!track.look || !worn) return 0;
    const best = worn.reduce((a, b) => (proven(b) > proven(a) ? b : a));
    if (proven(best) < W.sureEnough) return 0;
    const l = nearest(worn, track.look);
    if (l === best) return W.familiar;
    // Less like them, for as long as it has been seen; and less often seen.
    const less = l ? Math.max(0, best.like - l.like - W.near) * (l.n / (l.n + W.lookAfter)) : 0;
    const newer = Math.max(0, proven(best) - (l ? proven(l) : 0) - W.near);
    if (!less && !newer) return W.familiar;
    return Math.max(W.stranger, -less * W.unlike - newer * W.newcomer) * (track.away ? W.fromBehind : 1);
  }

  /** Remembers how much like each player whoever wears these clothes has been. */
  _dress(track, id, said) {
    if (said === null) return;
    if (!this._worn.has(id)) this._worn.set(id, []);
    const worn = this._worn.get(id);
    let l = nearest(worn, track.look);
    if (l) for (let i = 0; i < l.look.length; i++) l.look[i] += (track.look[i] - l.look[i]) * 0.1;
    else {
      if (worn.length >= W.looks) worn.splice(worn.indexOf(worn.reduce((a, b) => (b.n < a.n ? b : a))), 1);
      worn.push(l = { look: [...track.look], like: 0, n: 0 });
    }
    l.n = Math.min(W.longest, l.n + 1);
    l.like += (said - l.like) / l.n;
  }

  /** How much more like this player than like anybody, or null: nothing to go by. */
  _weigh(body, r, deg) {
    // A phone let down is not held in front of anybody, and points at the floor.
    const tilt = typeof r.tilt === 'number' ? Math.abs(r.tilt) : 0;
    if (tilt >= W.upDeg) return null;
    const off = this._off(r, deg);
    if (off === null && body.arms === null) return null;
    // Until this player has been seen for a while their compass can speak for
    // them, and hardly against them: it may be the compass that is wrong.
    let turned = off === null ? 0 : Math.log(this._of(r.id)[off] * BINS);
    if (turned < 0) turned *= Math.min(1, W.newCompass + (this._lessons.get(r.id) || 0) / W.lessons);
    // Arms that hang are nobody's who aims. On the way down there it is less
    // and less strange, and their own phone says how far down it is.
    let arms = body.arms === null ? 0 : W.arms[body.arms];
    if (arms < 0) arms *= Math.max(0, Math.min(1, (W.upDeg - tilt) / (W.upDeg - W.aimDeg)));
    return W.hunch + turned + arms;
  }

  /** Which bin the difference between the body and the phone falls in. */
  _off(r, deg) {
    if (typeof r.heading !== 'number' || deg === null) return null;
    return Math.round((between(deg, r.heading) + 360) / STEP) % BINS;
  }

  _of(id) {
    if (!this._apart.has(id)) this._apart.set(id, Float32Array.from(HOPE));
    return this._apart.get(id);
  }

  /**
   * Two compasses in one room disagree, and by the same amount for as long as
   * nobody moves house. Whatever it is, seeing the same player again and again
   * tells it, and from then on facing the wrong way says a great deal more.
   */
  _learn(body, r, deg) {
    if (body.arms !== 'up') return;
    if (typeof r.tilt === 'number' && Math.abs(r.tilt) >= W.upDeg) return;
    const off = this._off(r, deg);
    if (off === null) return;
    this._lessons.set(r.id, (this._lessons.get(r.id) || 0) + 1);
    const apart = this._of(r.id);
    const seen = bump(off * STEP, W.bodyDeg);
    for (let i = 0; i < BINS; i++) {
      apart[i] = Math.max(W.leastOdds / BINS, apart[i] + (seen[i] - apart[i]) * W.lesson);
    }
  }
}

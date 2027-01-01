// What comes through the portal, wave by wave, and what you have to stop it
// with.
//
// The two are one table because they are one question. A demon is ten seconds
// of a pistol and two of a plasma rifle, so how hard a wave is has nothing to
// do with how many are in it until you know which gun it is met with. Every
// other wave leaves a better one behind.

import { BESTIARY } from './bestiary.js';

/** The wave each weapon is there from. The chainsaw is not among them: these
 *  keep their distance, and what comes near there is a fist for. */
export const LADDER = [
  [1, 'pistol'], [3, 'shotgun'], [5, 'chaingun'], [7, 'ssg'], [9, 'plasma'], [11, 'rocket'], [13, 'bfg'],
];

export const weaponAt = (wave) => LADDER.findLast(([from]) => wave >= from)[1];

/**
 * Who comes, a pack at a time: one pack is out of the portal at once, and the
 * next is not until most of that one is down. That is what makes it a horde
 * and not a queue, and it is what a fist that clears the whole of the front of
 * you is for, and a gun that does the same.
 *
 * The first wave with a gun is one to enjoy it on, and the second is the one
 * it was given to you for.
 */
const HORDES = [
  [{ zombie: 2 }, { zombie: 3 }, { zombie: 3 }],
  [{ zombie: 3 }, { zombie: 2, demon: 1 }, { zombie: 3 }],
  [{ zombie: 4 }, { zombie: 3, demon: 1 }, { zombie: 3, imp: 1 }],
  [{ imp: 2, demon: 1 }, { zombie: 3, demon: 2 }, { imp: 2, soul: 1 }],
  [{ zombie: 5 }, { zombie: 3, demon: 2 }, { zombie: 3, imp: 2 }],
  [{ imp: 3, demon: 1 }, { zombie: 3, demon: 3 }, { imp: 2, soul: 2 }],
  [{ zombie: 5, imp: 1 }, { demon: 3 }, { zombie: 4, imp: 3 }],
  [{ imp: 3, demon: 2 }, { cacodemon: 1, zombie: 3 }, { soul: 2, demon: 3 }],
  [{ zombie: 5, imp: 2 }, { demon: 3, soul: 2 }, { zombie: 5, imp: 3 }],
  [{ imp: 3, demon: 3 }, { cacodemon: 1, soul: 2 }, { zombie: 5, demon: 3 }],
  [{ zombie: 7, imp: 2 }, { demon: 4, imp: 3 }, { zombie: 5, soul: 3 }, { demon: 4, imp: 3 }],
  [{ imp: 4, demon: 4 }, { cacodemon: 2, zombie: 3 }, { soul: 3, demon: 4 }, { cacodemon: 1, imp: 5 }],
  [{ zombie: 9, demon: 2 }, { imp: 6, demon: 3 }, { zombie: 6, soul: 4 }, { imp: 5, demon: 5 }],
  [{ imp: 7, demon: 3 }, { cacodemon: 2, zombie: 7 }, { soul: 5, demon: 5 }, { cacodemon: 3, imp: 6 }],
];

/** From there on it is the last of them again, with one more of these in every
 *  pack for each wave after it, in turn. */
const MORE = ['imp', 'zombie', 'demon', 'soul'];

/** The wave from which they come at you as fast as they are going to. */
const HASTY = 14;
/** How long between one coming out and the next of its pack. */
const OUT_MS = [420, 260];
/** The next pack comes when there are no more than this many left of the last,
 *  or when this long has gone by all the same. */
const LEFT = [0, 2];
const PATIENCE_MS = [14000, 9000];
/** Never more than this many in the room, for the sake of the phone, and a few
 *  over with more of you. */
const MOST = 11;
const MOST_MORE = 4;

/** Never more than this many with teeth at a time for each of you. */
const BITERS = 3;

/** How much more of everything there is for each of you after the first. */
const EACH_MORE = 0.9;

/** One comes through as long after the last as its wave says, give or take
 *  this much of it. */
export const UNEVEN = [0.8, 1.2];
/** The portal stays open this long behind the last of them. */
export const SHUT_MS = 900;

/**
 * How wide they fan out once they are through, each side of the portal.
 *
 * Forty degrees against a camera that sees about twenty each side upright:
 * wide enough that the ones on the ends have to be followed, and nobody ends
 * up behind you.
 */
const FAN = (40 * Math.PI) / 180;

/** Between the last of one wave and the first of the next, and the same when
 *  there is a new gun to get hold of in the meantime. */
const REST_MS = 2600;
const NEW_GUN_MS = 3900;

/** What is in a medikit, which is what a wave leaves for whoever it hurt. */
export const HEALS = 25;
/** On the floor, and then on its way to you, in seconds. */
export const LOOT_S = { lies: 0.75, comes: 0.42 };

const mix = ([a, b], t) => a + (b - a) * t;

/**
 * A pack for more than one of you. Not that many times over: somebody with a
 * friend next to them shoots half of what they shoot at into something already
 * dead. The first of a kind is only one all the same, or the first cacodemon
 * would be two.
 */
const shared = (pack, crowd) => Object.fromEntries(Object.entries(pack)
  .map(([kind, n]) => [kind, Math.max(n, Math.round(n * (1 + EACH_MORE * (crowd - 1))))]));

/** The kinds in a pack, one after another, in no order. */
function shuffled(pack) {
  const list = Object.entries(pack).flatMap(([kind, n]) => Array(n).fill(kind));
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/**
 * @param {number} wave
 * @param {number} [crowd] how many of you there are to stop it
 * @returns {{packs: string[][], haste: number, outMs: number, left: number,
 *   patienceMs: number}} who comes, in the order they do, and how pressing
 *   they are about it
 */
export function hordeAt(wave, crowd = 1) {
  const beyond = Math.max(0, wave - HORDES.length);
  const packs = HORDES[Math.min(wave, HORDES.length) - 1].map((pack) => {
    const more = { ...pack };
    for (let i = 0; i < beyond; i++) {
      const kind = MORE[i % MORE.length];
      more[kind] = (more[kind] || 0) + 1;
    }
    return shuffled(shared(more, crowd));
  });
  const haste = Math.min(1, (wave - 1) / (HASTY - 1));
  return {
    packs,
    haste,
    outMs: mix(OUT_MS, haste) / crowd,
    left: Math.round(mix(LEFT, haste)) + crowd - 1,
    patienceMs: mix(PATIENCE_MS, haste),
  };
}

/** What the next wave is met with, whether it is something new, and how long
 *  there is to get hold of it. */
export function spoilsOf(wave) {
  const gun = weaponAt(wave + 1);
  const better = gun !== weaponAt(wave);
  return { gun, better, restMs: better ? NEW_GUN_MS : REST_MS };
}

/**
 * A place in the fan for each of a wave. By the golden section, so that however
 * many there are, and whichever of them are still up, they are not all to one
 * side.
 *
 * @returns {() => number} how far to one side of the portal the next one goes
 */
export function fan() {
  const first = Math.random();
  let n = 0;
  return () => (((first + n++ * 0.618034) % 1) - 0.5) * 2 * FAN;
}

/**
 * Out of the portal next, or nobody, while there is a roomful already.
 *
 * @param {{kind: string}[]} queue whoever it is, is taken off it
 * @param {object[]} live who is there
 * @param {number} [crowd] how many of you there are
 */
export function nextOut(queue, live, crowd = 1) {
  const up = live.filter((m) => m.state !== 'death');
  if (up.length >= MOST + MOST_MORE * (crowd - 1)) return null;
  const bites = ({ kind }) => !BESTIARY[kind].hold;
  const full = up.filter(bites).length >= BITERS * crowd;
  const i = full ? queue.findIndex((q) => !bites(q)) : 0;
  return i < 0 ? null : queue.splice(i, 1)[0] || null;
}

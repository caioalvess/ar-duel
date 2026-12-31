// What comes through the portal, wave by wave, and what you have to stop it
// with.
//
// The two are one table because they are one question. A demon is ten seconds
// of a pistol and two of a plasma rifle, so how hard a wave is has nothing to
// do with how many are in it until you know which gun it is met with. Every
// other wave leaves a better one behind.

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
/** Never more than this many in the room, for the sake of the phone. */
export const MOST = 11;

/** Never more than this many with teeth at a time: there is one of you. */
export const BITERS = 3;

const mix = ([a, b], t) => a + (b - a) * t;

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
 * @returns {{packs: string[][], haste: number, outMs: number, left: number,
 *   patienceMs: number}} who comes, in the order they do, and how pressing
 *   they are about it
 */
export function hordeAt(wave) {
  const beyond = Math.max(0, wave - HORDES.length);
  const packs = HORDES[Math.min(wave, HORDES.length) - 1].map((pack) => {
    const more = { ...pack };
    for (let i = 0; i < beyond; i++) {
      const kind = MORE[i % MORE.length];
      more[kind] = (more[kind] || 0) + 1;
    }
    return shuffled(more);
  });
  const haste = Math.min(1, (wave - 1) / (HASTY - 1));
  return {
    packs, haste, outMs: mix(OUT_MS, haste), left: Math.round(mix(LEFT, haste)), patienceMs: mix(PATIENCE_MS, haste),
  };
}

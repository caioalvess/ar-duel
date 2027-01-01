// Who stands on the first screen, and what they are up to there.
//
// Two targets, and each shows what is behind it: things coming out of a hole
// in the wall, and people shooting at each other. The pictures are the ones
// of the match, moved by hand here, because on this screen nothing is
// decided and nobody can lose.

import { PRINT, canvasOf, keep, picture, printed } from './ink.js';
import { drawPortal } from './portal.js';

/** One step of the soldiers: four tics of the original, near enough. */
export const BEAT_MS = 120;

/** What each of the three has on. */
const SUITS = { back: '#ffc14d', left: '#ff6b5a', right: '#37b3a8' };

/** How far his feet are from the left of each picture of him, as the WAD has
 *  it. By the feet and not by the edge, or he slides back as he fires. */
const FEET = { a: 11, b: 16, c: 12, d: 14, e: 21, f: 27, g: 19 };

/** Room at the sides for the leg of whoever is stepping. */
const SLACK = 2;
const CROWD = { w: 74 + SLACK * 2, h: 66 };

/**
 * What the three of them do, a letter a beat: `e` aims, `f` fires, `g` is
 * hit, and the arrows are a step to that side. Read down a column and it is
 * a fight: whoever is fired at is hit on the next beat, and each ends where
 * it began, so that it can start again.
 */
const FIGHT = {
  back: '>>>>>efee<<<<<<<<eeeeee>>>eeeeeggg>>>>>efe<<<<<e',
  left: 'eeeeeeegggeeefee>>>eeeegggeeeefee<<<eeeeegggeeee',
  right: 'eee<<<eeeee>>>gggeeeeefee<<<eeeee>>>eeeeeeeeeeee',
};
const BEATS = FIGHT.left.length;
const STEP = 2;

/** Where the feet of each start. The third is behind the other two and so
 *  further up: in front of them, he hid the fire of both. */
const PLACE = { back: [40, 0], left: [16, 8], right: [58, 8] };

/** That string, as a picture and a place for every beat. */
function acted(who) {
  const [start, y] = PLACE[who];
  let x = start;
  let walked = 0;
  return [...FIGHT[who]].map((does) => {
    if (does === '<' || does === '>') {
      x += does === '>' ? STEP : -STEP;
      return { pose: 'abcd'[walked++ % 4], x, y };
    }
    return { pose: does, x: does === 'g' ? x + (who === 'left' ? -1 : 1) : x, y };
  });
}

/**
 * Three of them and not one, because a duel is not always between two. The
 * one on the left has turned round and is shooting at the others.
 */
export async function crowd() {
  const poses = Object.keys(FEET);
  const drawn = await Promise.all(poses.map((p) => picture(`./assets/menu/play${p}2${p}8.png`)));
  const cast = Object.keys(PLACE).map((who) => ({
    turned: who === 'left',
    acts: acted(who),
    prints: Object.fromEntries(poses.map((p, i) => [p, printed(drawn[i], { ...PRINT.monster, suit: SUITS[who] })])),
  }));

  const c = canvasOf(CROWD.w, CROWD.h);
  const ctx = c.getContext('2d');
  let beat = 0;
  const draw = () => {
    ctx.clearRect(0, 0, c.width, c.height);
    // Furthest first, and of two as far the one firing last, or the other
    // would be standing on his shot.
    const depth = ({ acts }) => acts[beat].y + (acts[beat].pose === 'f' ? 0.5 : 0);
    for (const { turned, acts, prints } of [...cast].sort((a, b) => depth(a) - depth(b))) {
      const { pose, x, y } = acts[beat];
      const print = prints[pose];
      ctx.save();
      ctx.translate(SLACK + x, y);
      if (turned) ctx.scale(-1, 1);
      ctx.drawImage(print, -FEET[pose] - print.pad, 0);
      ctx.restore();
    }
  };
  draw();
  keep(c, draw);
  /** Move them to where they are at `t` milliseconds. True if anything did. */
  c.at = (t) => {
    const next = Math.floor(t / BEAT_MS) % BEATS;
    if (next === beat) return false;
    beat = next;
    draw();
    return true;
  };
  return c;
}

/** Seen from behind, aiming in and up at the portal, and where his feet are in
 *  each of his pictures: from the left of it, and from the top. */
const BACKS = { a: ['playa4a6', 17, 54], e: ['playe4e6', 24, 54], f: ['playf4f6', 29, 54], g: ['playg4g6', 17, 54] };
/** A letter a beat, as above. They take turns, and neither is ever hit. */
const HOLDS = {
  right: 'eeefeeefefefeeeeeeeeefeeefeeeeee',
  left: 'eeeeeeeeeeeefefeeefeeeeeefefeeee',
};
/** What it is all drawn on, in dots; the portal in it; and where they stand. */
const PARTY = { w: 104, h: 110 };
const DOOR = { x: 52, y: 49, rx: 31, ry: 44, ms: 80 };
const STAND = { right: [87, 109], left: [17, 109] };

/**
 * One of you in front of the portal, or two. That is the whole difference
 * between the two ways into an invasion, so it is the whole picture.
 *
 * @param {('left'|'right')[]} who which of them are there
 */
export async function party(who) {
  const back = Object.entries(BACKS);
  const [drawn, thing] = await Promise.all([
    Promise.all(back.map(([, [file]]) => picture(`./assets/menu/${file}.png`))), imp(),
  ]);
  const cast = who.map((side) => ({
    side,
    prints: Object.fromEntries(back.map(([pose], i) => [pose, printed(drawn[i], { ...PRINT.monster, suit: SUITS[side] })])),
  }));
  const c = canvasOf(PARTY.w, PARTY.h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let last = -Infinity;
  const draw = (t) => {
    ctx.clearRect(0, 0, c.width, c.height);
    drawPortal(ctx, DOOR.x, DOOR.y, DOOR.rx, DOOR.ry, t / 1000);
    thing.at(t);
    ctx.drawImage(thing, DOOR.x - 27, DOOR.y - 24);
    const beat = Math.floor(t / BEAT_MS) % HOLDS.right.length;
    for (const { side, prints } of cast) {
      const pose = HOLDS[side][beat];
      const [, left, top] = BACKS[pose];
      const [x, y] = STAND[side];
      ctx.save();
      ctx.translate(x, y - top);
      if (side === 'left') ctx.scale(-1, 1);
      ctx.drawImage(prints[pose], -left - prints[pose].pad, 0);
      ctx.restore();
    }
  };
  draw(1400);
  keep(c, () => draw(1400));
  c.at = (t) => {
    if (t - last < DOOR.ms) return false;
    last = t;
    draw(t);
    return true;
  };
  return c;
}

/** The one stepping out, and where its feet are in each of its pictures. */
const IMP = [['trooa1', 23, 56], ['troob1', 24, 58], ['trooc1', 25, 56], ['trood1', 25, 58]];
const IMP_MS = 240;

/** It walks and gets nowhere: it is always just coming out. */
export async function imp() {
  const prints = await Promise.all(IMP.map(async ([file]) => printed(await picture(`./assets/doom/mon/${file}.png`), PRINT.monster)));
  const c = canvasOf(54, 64);
  const ctx = c.getContext('2d');
  let step = 0;
  const draw = () => {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(prints[step], 26 - IMP[step][1], 58 - IMP[step][2]);
  };
  draw();
  keep(c, draw);
  c.at = (t) => {
    const next = Math.floor(t / IMP_MS) % IMP.length;
    if (next === step) return false;
    step = next;
    draw();
    return true;
  };
  return c;
}

/** The one in the air, the same way: drifting, lighting up, and its one eye
 *  half shut and shut. */
const FLYER = {
  a: ['heada1', 31, 61], b: ['headb1', 30, 61], c: ['headc1', 32, 62], d: ['headd1', 32, 62], e: ['heade1', 31, 62], f: ['headf1', 30, 63],
};
/** What it does, a letter for each of these. It blinks, and now and then it is
 *  about to spit. */
const FLYER_MS = 140;
const DRIFTS = 'aaabbbaaabbbaefeabbbaaabbbaaabbbccddccaabbbefebb';

/**
 * It has no canvas of its own. It is drawn on the one the portal turns on,
 * over the rim of it and behind the other one, which is what puts it halfway
 * through. `x` and `y` are the middle of it.
 */
export async function flyer() {
  const prints = Object.fromEntries(await Promise.all(Object.entries(FLYER).map(async ([pose, [file]]) => (
    [pose, printed(await picture(`./assets/doom/mon/${file}.png`), PRINT.monster)]
  ))));
  return (ctx, x, y, t) => {
    const pose = DRIFTS[Math.floor(t / FLYER_MS) % DRIFTS.length];
    const [, left, top] = FLYER[pose];
    const sway = Math.sin(t / 1100) * 1.5;
    const bob = Math.sin(t / 520) * 3;
    ctx.drawImage(prints[pose], Math.round(x + sway) - left - 1, Math.round(y + bob) + 28 - top);
  };
}

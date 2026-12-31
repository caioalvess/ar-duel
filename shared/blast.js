// What goes off, and what that costs whoever is near it.
//
// Two weapons here do more than hit what they are pointed at, and both sides
// of the game need the sums: the server for people, and the phone for
// monsters, which are nobody else's business.

/** P_RadiusAttack: all of it where it goes off, and nothing `reachM` away. */
export function blastAt({ damage, reachM }, metres) {
  return Math.max(0, Math.round(damage * (1 - Math.max(0, metres) / reachM)));
}

/** What one line of a sweep does: A_BFGSpray adds up fifteen dice of eight. */
export function sweepRoll({ dice, sides }) {
  let sum = 0;
  for (let i = 0; i < dice; i++) sum += 1 + Math.floor(Math.random() * sides);
  return sum;
}

/** The angle from one line of a sweep to the next, in degrees. */
export const sweepStep = ({ lines, acrossDeg }) => acrossDeg / lines;

/**
 * How many of those lines somebody stands across, being this far away and
 * `halfM` to each side of their middle. Whoever is in it gets one at least.
 */
export function linesOn(sweep, metres, halfM) {
  const across = 2 * Math.atan2(halfM, Math.max(0.6, metres)) * (180 / Math.PI);
  return Math.max(1, Math.floor(across / sweepStep(sweep) + Math.random()));
}

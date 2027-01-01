// Does the arsenal still hang together?
//
//     npm run check
//
// The weapon a player sees and the weapon the server allows are described in
// two files, and the pictures and sounds they name are a third thing again.
// Nothing at runtime notices when they disagree: a wrong cadence just feels
// off, a missing frame draws as nothing, a missing sound is silence. All
// three have shipped here. This takes a fraction of a second and says which.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { CONFIG } from '../shared/config.js';
import {
  DOOM_WEAPONS, FIST, LYING, TIC_MS, UNIT_M, armGone, cadenceTics, framesOf, landsAt, loadsItself, reloadPlan, soundsOf,
} from '../client/src/arsenal.js';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'assets');
const offsets = JSON.parse(readFileSync(path.join(ASSETS, 'doom', 'offsets.json'), 'utf8'));

const problems = [];
const expect = (ok, what) => { if (!ok) problems.push(what); };

/** A picture, and where it goes. */
const drawn = (who, f) => {
  expect(existsSync(path.join(ASSETS, 'doom', `${f}.png`)), `${who}: no picture for ${f}`);
  expect(offsets[f], `${who}: no offsets for ${f}, so it would land anywhere`);
};
const heard = (who, s) => expect(existsSync(path.join(ASSETS, 'sfx', `${s}.wav`)), `${who}: no sound file for ${s}`);

for (const [key, spec] of Object.entries(DOOM_WEAPONS)) {
  const gun = CONFIG.weapons[key];
  expect(gun, `${key}: in the arsenal but not in CONFIG.weapons`);
  if (!gun) continue;

  expect(cadenceTics(spec) === gun.fireTics,
    `${key}: the animation takes ${cadenceTics(spec)} tics between shots, the server allows one every ${gun.fireTics}`);
  expect(loadsItself(spec) === !!gun.selfLoading,
    `${key}: selfLoading disagrees with its firing table`);
  expect(spec.attack.some((s) => s.shot), `${key}: nothing in its firing table shoots`);
  expect(spec.attack.some((s) => s.refire), `${key}: its firing table never lets the trigger back in`);

  // What flies is drawn at one speed and costs health at another, if these two
  // disagree. The plasma is the one that costs it on the spot.
  if (gun.flies) {
    expect(Math.abs(gun.flies - (spec.projectile.unitsPerTic * UNIT_M * 1000) / TIC_MS) < 0.02,
      `${key}: drawn at ${((spec.projectile.unitsPerTic * UNIT_M * 1000) / TIC_MS).toFixed(2)} m/s and counted at ${gun.flies}`);
  }
  if (gun.blast) expect(Math.abs(gun.blast.reachM - gun.blast.damage * UNIT_M) < 0.05, `${key}: its blast does not reach as far as it is worth`);

  for (const f of framesOf(spec)) drawn(key, f);
  for (const s of soundsOf(spec)) heard(key, s);
  expect(existsSync(path.join(ASSETS, 'menu', `${LYING[key]}.png`)), `${key}: no portrait`);

  if (!gun.infiniteAmmo && !gun.selfLoading) {
    const plan = reloadPlan(spec, gun.reloadMs);
    expect(Math.abs(plan.k / TIC_MS - 1) < 0.02,
      `${key}: the reload is drawn for ${(spec.reload.tics * TIC_MS).toFixed(0)} ms and the server takes ${gun.reloadMs}`);
    expect(plan.down < plan.up && plan.up < plan.rack,
      `${key}: a reload of ${gun.reloadMs} ms has no time left to load anything`);
    expect(plan.cues.every((c, i) => !i || c.at > plan.cues[i - 1].at), `${key}: its reload sounds are out of order`);
    expect(plan.knocks.every((n) => n.at > plan.down * 0.9 && n.at < plan.rack),
      `${key}: something knocks the gun while it is still pointed`);
    // A gun that sits still and silent for longer than this reads as stuck.
    const beats = [0, ...plan.knocks.map((n) => n.at), plan.rack];
    const quiet = Math.max(...beats.slice(1).map((b, i) => b - beats[i]));
    expect(quiet < 450, `${key}: ${quiet.toFixed(0)} ms of its reload have nothing happening`);
  }
}
for (const key of Object.keys(CONFIG.weapons)) {
  expect(DOOM_WEAPONS[key], `${key}: in CONFIG.weapons but not in the arsenal`);
}

// The fist is on a key and not in the list, and the server has a say in it too.
const { punch } = CONFIG;
expect(landsAt(FIST) === punch.landsAt, `fist: lands ${landsAt(FIST)} tics in, and is counted ${punch.landsAt} in`);
expect(FIST.gun.home === punch.tics, `fist: the gun is back after ${FIST.gun.home} tics, the server allows another after ${punch.tics}`);
expect(FIST.gun.up >= armGone(FIST), `fist: the arm is there until ${armGone(FIST)} tics in, and the gun is back from ${FIST.gun.up}`);
for (const { frame } of FIST.states) drawn('fist', frame);
heard('fist', FIST.sfx);

if (problems.length) {
  for (const p of problems) console.error('  x ' + p);
  process.exit(1);
}
for (const [key, spec] of Object.entries(DOOM_WEAPONS)) {
  const t = cadenceTics(spec);
  console.log(`  ${key.padEnd(9)} ${String(t).padStart(2)} tics  ${(60000 / (t * TIC_MS)).toFixed(1).padStart(5)} rounds a minute`);
}
console.log('  arsenal and server agree');

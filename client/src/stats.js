// What a weapon is worth, off the same table the server shoots with.

import { CONFIG } from '/shared/config.js';
import { DOOM_WEAPONS, TIC_MS } from './arsenal.js';

const GUNS = CONFIG.weapons;
const DEG = 180 / Math.PI;

/**
 * The share of a cone of spread that lands inside a half-angle.
 *
 * DOOM aims each pellet with `(P_Random() - P_Random())` scaled by the
 * weapon's spread, and the difference of two uniforms is a triangle peaked
 * at zero. So the fraction within ±h of centre has a closed form, and there
 * is no reason to roll dice in a menu.
 */
const withinCone = (spread, half) =>
  (half >= spread ? 1 : 1 - ((spread - half) / spread) ** 2);

/** What a shot is worth, on average, at this range. */
function damageAt(gun, metres) {
  const half = Math.atan2(CONFIG.bodyHalfWidthM, Math.max(0.6, metres)) * DEG;
  const hits = gun.pellets === 1 ? 1 : Math.max(1, gun.pellets * withinCone(gun.spreadDeg, half));
  // The weapon's own table, falling back to the bullet: DOOM does not use one
  // formula. A bullet is 5/10/15, the plasma ball 5 to 40, the chainsaw 2 to 20.
  const d = gun.damage || CONFIG.doomDamage;
  return (hits * d.unit * (d.steps + 1)) / 2;
}

const comma = (n) => n.toFixed(1).replace('.', ',');

/**
 * Three numbers to choose a weapon by, each with the words that follow it.
 *
 * The last is how much of its bite at arm's length is left at ten metres,
 * except for the one weapon that has none at any distance: the chainsaw
 * says how far it reaches instead.
 */
export function weaponStats(key) {
  const gun = GUNS[key];
  const reach = gun.rangeM || CONFIG.meleeRangeM;
  return [
    [String(Math.round(damageAt(gun, gun.melee ? reach : 5))), 'de dano'],
    [comma(1000 / (gun.fireTics * TIC_MS)), 'tiros por segundo'],
    gun.melee
      ? [`${comma(reach)}\u00a0m`, 'de alcance']
      : [`${Math.round((damageAt(gun, 10) / damageAt(gun, 2)) * 100)}%`, 'da força a 10\u00a0m'],
  ];
}

/** Every weapon there is, in the order DOOM keys them: 2, 3, 3, 4, 6, 1. */
export const WEAPON_KEYS = Object.keys(DOOM_WEAPONS);

/** Short enough to be set two hundred pixels tall. */
export const shortName = (key) => ({ ssg: 'Dupla', plasma: 'Plasma' }[key] || DOOM_WEAPONS[key].label);

/** "a pistola", "o rifle de plasma". */
export const withArticle = (key) => `${key === 'plasma' ? 'o' : 'a'} ${DOOM_WEAPONS[key].label.toLowerCase()}`;

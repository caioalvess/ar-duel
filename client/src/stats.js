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
  return (hits * d.unit * (d.steps + 1)) / 2 + (gun.blast ? gun.blast.damage : 0);
}

const comma = (n) => n.toFixed(1).replace('.', ',');

/**
 * Three numbers to choose a weapon by, each with the words that follow it.
 *
 * The last is how much of its bite at arm's length is left at ten metres,
 * except where there is something better to say. The chainsaw has none of it
 * at any distance, and says how far it reaches; the rocket, how far off you
 * have to be; and the BFG, that there is nowhere. With one shot to a magazine
 * it is not so many a second either, it is so long from one to the next.
 */
export function weaponStats(key) {
  const gun = GUNS[key];
  const reach = gun.rangeM || CONFIG.meleeRangeM;
  const far = () => `${Math.round((damageAt(gun, 10) / damageAt(gun, 2)) * 100)}%`;
  return [
    [String(Math.round(damageAt(gun, gun.melee ? reach : 5))), 'de dano'],
    gun.mag === 1
      ? [`${comma((gun.fireTics * TIC_MS + gun.reloadMs) / 1000)}\u00a0s`, 'entre tiros']
      : [comma(1000 / (gun.fireTics * TIC_MS)), 'tiros por segundo'],
    gun.melee ? [`${comma(reach)}\u00a0m`, 'de alcance']
      : gun.blast ? [`${comma(gun.blast.reachM)}\u00a0m`, 'de explosão']
        : gun.sweep ? ['Todos', 'à sua frente']
          : [far(), 'da força a 10\u00a0m'],
  ];
}

/**
 * Every weapon there is, two by two. In four columns each of the second row is
 * under the one it is the bigger brother of: the shotguns, the two that never
 * stop, the two that go off, and what you have when you have nothing else.
 */
export const WEAPON_KEYS = ['pistol', 'shotgun', 'chaingun', 'rocket', 'chainsaw', 'ssg', 'plasma', 'bfg'];

/** Short enough to be set two hundred pixels tall. */
export const shortName = (key) => ({ ssg: 'Dupla', plasma: 'Plasma', rocket: 'Foguete', bfg: 'BFG' }[key] || DOOM_WEAPONS[key].label);

/** "a pistola", "o rifle de plasma", "a BFG 9000". */
export const withArticle = (key) => {
  const { label } = DOOM_WEAPONS[key];
  return `${['plasma', 'rocket'].includes(key) ? 'o' : 'a'} ${key === 'bfg' ? label : label.toLowerCase()}`;
};

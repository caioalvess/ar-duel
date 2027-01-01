// The arsenal, as data: DOOM's own weapon state tables.
//
// Every number here is transcribed from linuxdoom-1.10 — `info.c` for the
// frames and the tics, `p_pspr.c` and `p_enemy.c` for what each action
// function does when its state is entered. A tic is 1/35 of a second.
//
// There is no DOM and no canvas in this file on purpose. The menu, the
// renderer and `tools/check-arsenal.mjs` all read the same table, and the
// check can run in Node in a fraction of a second — which is what keeps the
// cadence the server enforces and the animation the phone draws from
// drifting apart again.
//
// The sprites are Freedoom's (BSD 3-clause), not id's: the 1993 look with
// nothing of id Software's in it.

/** Milliseconds in one of DOOM's tics. */
export const TIC_MS = 1000 / 35;

/** WEAPONTOP and WEAPONBOTTOM, the two ends of the psprite's vertical travel. */
export const WEAPON_TOP = 32;
export const WEAPON_BOTTOM = 128;

/** LOWERSPEED and RAISESPEED: units per tic. Sixteen tics end to end. */
export const TRAVEL_TICS = (WEAPON_BOTTOM - WEAPON_TOP) / 6;

/**
 * How much taller than wide a DOOM pixel is.
 *
 * The game drew 320x200 and every monitor of 1993 showed that on a 4:3
 * tube, so a pixel came out 1.2 times taller than it was wide and all of
 * the art was drawn to be seen that way. On square pixels every sprite is
 * squashed by a sixth — which is most of why these weapons looked stubby
 * here and look right in any video of the original.
 */
export const PIXEL_ASPECT = 1.2;

// As a path and not from the root of the page, because tools/check-arsenal.mjs
// reads this file too, and there the root is the disk's.
export { UNIT_M } from '../../shared/bestiary.js';

/** One state: a frame held for some tics, plus what happens on entry. */
const st = (frame, tics, on = {}) => ({ frame, tics, ...on });

/**
 * One sound of a weapon being loaded, `at` tics into it.
 *
 * `knocks` is where the clacks sit INSIDE that recording, in milliseconds,
 * measured off the waveform, and how hard each one shoves the gun, in DOOM
 * units: down for something pulled out, up for something pushed home.
 */
const cue = (at, sound, ...knocks) => ({ at, sound, knocks });

/**
 * The eight weapons.
 *
 * `axis`    where the barrel is, in DOOM's 320-wide space. Measured off the
 *           sprites, not chosen: every gun in the WAD points at x = 161, one
 *           unit right of centre because the engine draws at `sx = 1`. This
 *           is the column that has to land under the crosshair.
 * `attack`  the firing states, starting at the one that fires.
 * `windup`  the states DOOM plays BEFORE that one. See below.
 * `flash`   the muzzle flash, a second sprite on its own clock.
 * `drift`   frames where the weapon is being handled rather than aimed, and
 *           how far its body sits from the axis in them. A narrow screen
 *           pulls these in; see `DoomWeapon.shiftOf`.
 * `stow`    the tics after a shot during which the hands are busy, so the
 *           sights come down and go back up. Only the two that work a
 *           mechanism between shots have one.
 * `reload`  how a magazine goes in: the sounds, and what the gun does on
 *           each of them. See `reloadPlan`.
 *
 * `projectile` what comes out of it, for the three whose shot can be seen:
 *           which one of bolts.js, and DOOM's speed for it.
 * `rings`   its noise is not cut short by the gun being loaded after it.
 * `flashWraps` the fire goes round the barrel instead of standing on it, so
 *           it is never moved off it either.
 * `flashFull` with the sights up it is not kept under the crosshair.
 *
 * On `windup`: DOOM waits before firing — four tics on the pistol, three on
 * the shotguns — holding the ready frame while it does. Played in that
 * order it is 114 ms between the thumb and the shot, on top of what a touch
 * screen already costs. So the wait is kept, but at the other end: the shot
 * is immediate and the same tics are spent on the way into the next one.
 * Held down, the rhythm is DOOM's to the tic.
 *
 * The BFG is the exception. Its wait is most of a second, everybody in the
 * room can hear it coming, and without it there is nothing to stop anybody
 * from clearing a room with a thumb. So its table begins where DOOM's does,
 * and the state that shoots is the third: see `chargeTics`.
 *
 * On `refire`: that rhythm is not the length of the whole table. A_ReFire
 * runs when its state is ENTERED, so with the trigger down the state it
 * sits on is never seen. Counting it anyway is what made the pistol fire
 * every 19 tics here instead of every 14, and the shotgun every 44 instead
 * of every 37.
 */
export const DOOM_WEAPONS = {
  pistol: {
    label: 'Pistola',
    kind: 'DOOM',
    axis: 161,
    ready: 'pisga0',
    windup: [st('pisga0', 4)],                     // S_PISTOL1
    attack: [
      st('pisgb0', 6, { shot: true }),             // S_PISTOL2, A_FirePistol
      st('pisgc0', 4),                             // S_PISTOL3
      st('pisgb0', 5, { refire: true }),           // S_PISTOL4, A_ReFire
    ],
    flash: [st('pisfa0', 7)],
    sfx: 'dspistol',
    // Magazine out, magazine in, and the slide goes home as it comes up.
    reload: {
      tics: 31.5,
      cues: [
        cue(6, 'dsswtchn', [60, -8]),
        cue(19.5, 'dswpnup', [20, 11]),
      ],
    },
  },

  shotgun: {
    label: 'Espingarda',
    kind: 'DOOM',
    axis: 161,
    ready: 'shtga0',
    windup: [st('shtga0', 3)],                     // S_SGUN1
    attack: [
      st('shtga0', 7, { shot: true }),             // S_SGUN2, A_FireShotgun
      st('shtgb0', 5),                             // S_SGUN3..7: the pump
      st('shtgc0', 5),
      st('shtgd0', 4),
      st('shtgc0', 5),
      st('shtgb0', 5),
      st('shtga0', 3),                             // S_SGUN8
      st('shtga0', 7, { refire: true }),           // S_SGUN9, A_ReFire
    ],
    flash: [st('shtfa0', 4), st('shtfb0', 3)],
    drift: { shtgb0: -38, shtgc0: -53, shtgd0: -62 },
    stow: [3, 31],
    // No separate sound for the pump. DSSHOTGN already has it recorded in:
    // the two clacks sit at 0.56 and 0.72 s, right where frames D and C are
    // on screen. Playing DSSGCOCK over that pumped the gun twice.
    sfx: 'dsshotgn',
    // The one gun here whose handling DOOM did draw, so the reload ends the
    // way it would in the hand: shells in, up, and rack the first one.
    reload: {
      tics: 45.5,
      cues: [
        cue(6, 'dsdbload', [60, 8]),
        cue(10.5, 'dsdbload', [60, 8]),
      ],
      rack: [
        st('shtgb0', 5),
        st('shtgc0', 5, { sound: 'dssgcock' }),
        st('shtgd0', 4),
        st('shtgc0', 5),
        st('shtgb0', 5),
      ],
    },
  },

  ssg: {
    label: 'Espingarda dupla',
    kind: 'DOOM',
    axis: 161,
    ready: 'sht2a0',
    windup: [st('sht2a0', 3)],                     // S_DSGUN1
    // Both barrels, then the reload — which for this one weapon is part of
    // DOOM's firing table: break it open, two shells in, snap it shut.
    // `load` marks the state where the shells actually go in, and that is
    // the moment the counter refills.
    attack: [
      st('sht2a0', 7, { shot: true }),             // S_DSGUN2, A_FireShotgun2
      st('sht2b0', 7),                             // S_DSGUN3
      st('sht2c0', 7),                             // S_DSGUN4, A_CheckReload
      st('sht2d0', 7, { sound: 'dsdbopn' }),       // S_DSGUN5, A_OpenShotgun2
      st('sht2e0', 7),                             // S_DSGUN6
      st('sht2f0', 7, { sound: 'dsdbload', load: true }), // S_DSGUN7, A_LoadShotgun2
      st('sht2g0', 6),                             // S_DSGUN8
      // A_CloseShotgun2 plays its sound and then calls A_ReFire itself.
      st('sht2h0', 6, { sound: 'dsdbcls', refire: true }), // S_DSGUN9
      st('sht2a0', 5, { refire: true }),           // S_DSGUN10, A_ReFire
    ],
    // Four and three tics, where info.c has five and four. The change is
    // Freedoom's own, in the DEHACKED lump that ships inside the WAD: the
    // gun leaves this frame after seven tics, and a nine-tic flash was left
    // hanging in the air behind it.
    flash: [st('sht2i0', 4), st('sht2j0', 3)],
    drift: { sht2c0: 21, sht2d0: 46, sht2e0: 58, sht2f0: 66, sht2g0: 48, sht2h0: 21 },
    stow: [3, 42],
    sfx: 'dsdshtgn',
  },

  chaingun: {
    label: 'Metralhadora',
    kind: 'DOOM',
    axis: 161,
    ready: 'chgga0',
    windup: [],
    // Two firing states, one shot in each, and that alternation is the
    // barrels turning. DOOM always runs both: a tap is two rounds.
    attack: [
      st('chgga0', 4, { shot: true }),             // S_CHAIN1, A_FireCGun
      st('chggb0', 4, { shot: true }),             // S_CHAIN2, A_FireCGun
      st('chggb0', 0, { refire: true }),           // S_CHAIN3, A_ReFire
    ],
    // A_FireCGun picks the flash by which of the two states it is in:
    // `flashstate + psp->state - S_CHAIN1`.
    flash: [st('chgfa0', 4), st('chgfb0', 4)],
    flashRule: 'state',
    // DOOM gives the chaingun the pistol's report. So does this.
    sfx: 'dspistol',
    // Old box off, new box on, belt in, cover shut.
    reload: {
      tics: 52.5,
      cues: [
        cue(6, 'dsswtchn', [60, -8], [420, 7]),
        cue(30, 'dsdbload', [60, 9]),
        cue(40.5, 'dswpnup', [20, -6]),
      ],
    },
  },

  rocket: {
    label: 'Lança-foguetes',
    kind: 'DOOM',
    axis: 160.5,
    ready: 'misga0',
    windup: [st('misgb0', 8)],                     // S_MISSILE1
    attack: [
      st('misgb0', 12, { shot: true }),            // S_MISSILE2, A_FireMissile
      st('misgb0', 0, { refire: true }),           // S_MISSILE3, A_ReFire
    ],
    // Three tics each, where info.c has three and then four of the rest: in
    // DOOM the fire starts eight tics before the rocket leaves, and here the
    // two are at once. Fifteen would have it burning on a gun back at rest.
    flash: [st('misfa0', 3), st('misfb0', 3), st('misfc0', 3), st('misfd0', 3)],
    flashWraps: true,
    sfx: 'dsrlaunc',
    // The one before is still on its way, and still heard.
    voices: 2,
    rings: true,
    // MT_ROCKET, which goes off with the barrel's noise and not the plasma's.
    projectile: { kind: 'rocket', unitsPerTic: 20, sfx: 'dsbarexp' },
    // Open, three rockets in one at a time, and shut.
    reload: {
      tics: 84,
      cues: [
        cue(7, 'dsdbopn', [150, -9]),
        cue(23, 'dsdbload', [60, 9]),
        cue(37, 'dsdbload', [60, 9]),
        cue(51, 'dsdbload', [60, 9]),
        cue(63, 'dsdbcls', [100, 10]),
        cue(74, 'dswpnup', [20, -5]),
      ],
    },
  },

  plasma: {
    label: 'Rifle de plasma',
    kind: 'DOOM',
    axis: 161,
    ready: 'plsga0',
    windup: [],
    attack: [
      st('plsga0', 3, { shot: true }),             // S_PLASMA1, A_FirePlasma
      st('plsgb0', 20, { refire: true }),          // S_PLASMA2, A_ReFire: it vents
    ],
    // `flashstate + (P_Random()&1)`: a coin toss, every shot. DOOM runs it
    // four tics; the gun leaves the frame after three, and these two flash
    // sprites have the lit gun drawn INTO them, so the fourth tic showed
    // the rifle in two places at once.
    flash: [st('plsfa0', 3), st('plsfb0', 3)],
    flashRule: 'random',
    flashHasGun: true,
    sfx: 'dsplasma',
    // Each ball in DOOM is its own object with its own sound, so shots
    // overlap a little instead of cutting each other off.
    voices: 3,
    // MT_PLASMA: 25 units a tic, and it is a thing you can see.
    projectile: { kind: 'plasma', unitsPerTic: 25, sfx: 'dsfirxpl' },
    // The same latch twice: undone and the cell out, cell in and done up.
    reload: {
      tics: 70,
      cues: [
        cue(7, 'dsswtchn', [60, -6], [420, -10]),
        cue(31, 'dsswtchn', [60, 11], [420, 7]),
        cue(58, 'dswpnup', [20, -5]),
      ],
    },
  },

  bfg: {
    label: 'BFG 9000',
    kind: 'DOOM',
    axis: 160,
    ready: 'bfgga0',
    windup: [],
    // Frame C is Freedoom's, and DOOM's table has no use for it: the gun
    // pushed up, as it is drawn inside both pictures of its fire. With B under
    // them, as in info.c, there would be two guns on the screen.
    attack: [
      st('bfgga0', 20),                            // S_BFG1, A_BFGsound
      st('bfggc0', 10, { flash: true }),           // S_BFG2, A_GunFlash
      st('bfggc0', 10, { shot: true }),            // S_BFG3, A_FireBFG
      st('bfggb0', 20, { refire: true }),          // S_BFG4, A_ReFire
    ],
    flash: [st('bfgfa0', 11), st('bfgfb0', 6)],
    flashHasGun: true,
    flashFull: true,
    // One recording for all of it: the whine going up, and the ball leaving.
    sfx: 'dsbfg',
    rings: true,
    projectile: { kind: 'bfg', unitsPerTic: 25, sfx: 'dsrxplod' },
    // Open, the dead cell undone and out, a new one in and done up, shut.
    reload: {
      tics: 105,
      cues: [
        cue(6, 'dsdbopn', [150, -9]),
        cue(21, 'dsswtchn', [60, -6], [420, -10]),
        cue(48, 'dsdbload', [60, 12]),
        cue(58, 'dsswtchn', [60, 7], [420, 7]),
        cue(83, 'dsdbcls', [100, 10]),
        cue(95, 'dswpnup', [20, -5]),
      ],
    },
  },

  chainsaw: {
    label: 'Motosserra',
    kind: 'DOOM',
    // The blade seen edge-on, in the two cutting frames. This is the only
    // weapon the WAD does not draw on the centre line.
    axis: 198.5,
    ready: 'sawgc0',
    // S_SAW and S_SAWB: the only weapon that moves while you just hold it.
    idle: [st('sawgc0', 4), st('sawgd0', 4)],
    windup: [],
    attack: [
      st('sawga0', 4, { shot: true }),             // S_SAW1, A_Saw
      st('sawgb0', 4, { shot: true }),             // S_SAW2, A_Saw
      st('sawgb0', 0, { refire: true }),           // S_SAW3, A_ReFire
    ],
    flash: [],
    // At rest it is held out to the side, half a screen from the cut.
    drift: { sawgc0: 48, sawgd0: 48 },
    // Four sounds, one per thing it does. A_Saw plays SAWFUL when it bites
    // air and SAWHIT when it bites somebody; A_WeaponReady runs SAWIDL for
    // as long as you hold it; P_BringUpWeapon pulls the cord with SAWUP.
    sfx: 'dssawhit',
    missSfx: 'dssawful',
    idleSfx: 'dssawidl',
    upSfx: 'dssawup',
    noSights: true,
  },
};

export const DOOM_DEFAULT = 'pistol';

/**
 * The fist: S_PUNCH1 to S_PUNCH5.
 *
 * Not one of the weapons, because nobody carries it instead of one. It is on a
 * key of its own, under whatever is in hand, so it has to be there and gone
 * again before the gun is missed.
 *
 * `states`  the arm, as in info.c, near enough: four tics, four, five, four and
 *           five there. DOOM counts the blow on the second of them, with the
 *           arm half way out, since there is nothing to see it be early by.
 *           Here what is hit leaves the ground, so it counts where the arm is
 *           straight, and what comes before that is cut to keep it soon.
 * `gun`     what the other hand does with the weapon: off the screen by `down`,
 *           on its way back from `up`, and there, able to fire, at `home`. The
 *           arm is only ever there in between. Most of these are held with both
 *           hands, and a fist next to any of it is a third one.
 * `drift`   how far each frame is from the middle: see `drift` above.
 */
export const FIST = {
  axis: 161,
  ready: 'pungd0',
  states: [
    st('pungb0', 2),
    st('pungc0', 2),
    st('pungd0', 6, { lands: true }),
    st('pungc0', 2),
    st('pungb0', 2),
  ],
  gun: { down: 3, up: 17, home: 22 },
  drift: { pungb0: 122, pungc0: 84, pungd0: 14 },
  sfx: 'dspunch',
};

/** Tics from the key to the blow. */
export const landsAt = ({ states, gun }) => gun.down + sum(states.slice(0, states.findIndex((s) => s.lands)));

/** And to the arm being gone again. */
export const armGone = ({ states, gun }) => gun.down + sum(states);

const sum = (states) => states.reduce((n, s) => n + s.tics, 0);

/**
 * Tics between shots with the trigger held.
 *
 * From the shot to the first A_ReFire, plus the wind-up into the next one,
 * shared between however many shots the table fires on the way.
 */
export function cadenceTics(spec) {
  const upTo = spec.attack.findIndex((s) => s.refire);
  const shots = spec.attack.filter((s) => s.shot).length;
  return (sum(spec.attack.slice(0, upTo)) + sum(spec.windup)) / shots;
}

/** Tics from the trigger to the shot. None, for every one of them but one. */
export const chargeTics = (spec) => sum(spec.attack.slice(0, spec.attack.findIndex((s) => s.shot)));

/** How many shots one pull of the trigger always fires. */
export const shotsPerPull = (spec) => spec.attack.filter((s) => s.shot).length;

/** True when the weapon loads itself as part of firing. */
export const loadsItself = (spec) => spec.attack.some((s) => s.load);

/**
 * Every noise one pull of the trigger makes, and when, in milliseconds: the
 * shot under the name it always has, and whatever the hands do after it. One
 * that has to charge is heard from when it starts to.
 */
export function noisesOf(spec) {
  const out = [];
  let at = 0;
  const charges = chargeTics(spec) > 0;
  for (const [i, s] of spec.attack.entries()) {
    if (charges ? !i : s.shot) out.push({ at, sound: 'shot' });
    if (s.sound) out.push({ at, sound: s.sound });
    at += s.tics * TIC_MS;
  }
  return out;
}

/** Tics a gun takes to dip out of the aim to be loaded, and to come back. */
export const DIP_TICS = 7;

/**
 * A reload, cut to exactly `ms`, with every time in milliseconds.
 *
 * DOOM has no reload: a weapon fires until the ammunition is gone, and the
 * WAD holds no picture of a magazine for any of these. The first version
 * borrowed A_Lower and A_Raise, the only vocabulary there is for a gun
 * leaving the hand — and that is what it looked like. The plasma rifle left
 * the screen empty for over a second, which reads as the weapon being gone.
 *
 * So the gun only dips, stays in sight, and is knocked about by the hands
 * under it: a shove on every clack of the sound, where the clack really is.
 * No frame is borrowed from another action to do it. The shotgun alone gets
 * more, because racking the first shell is something DOOM did draw.
 *
 * It has to END when the gun can fire. It used to run at its own speed and
 * stop, so the plasma rifle was up and looking ready a full second before
 * the trigger did anything.
 */
export function reloadPlan(spec, ms) {
  const { tics, cues = [], rack = [] } = spec.reload;
  // Milliseconds per tic of THIS reload: the server can start one late.
  const k = ms / tics;
  const racking = sum(rack);
  return {
    k,
    down: DIP_TICS * k,
    up: (tics - racking - DIP_TICS) * k,
    rack: (tics - racking) * k,
    end: ms,
    cues: cues.map((c) => ({ at: c.at * k, sound: c.sound })),
    knocks: cues.flatMap((c) => c.knocks.map(([at, units]) => ({ at: c.at * k + at, units }))),
  };
}

/** Each of them lying on the floor of the level, which is its portrait. */
export const LYING = {
  pistol: 'pista0', shotgun: 'shota0', ssg: 'sgn2a0', chaingun: 'mguna0',
  rocket: 'launa0', plasma: 'plasa0', bfg: 'bfuga0', chainsaw: 'csawa0',
};

/** Every sprite any weapon can put on screen. */
export function framesOf(spec) {
  const all = [
    ...spec.windup, ...spec.attack, ...spec.flash,
    ...(spec.idle || []), ...(spec.reload?.rack || []),
  ].map((s) => s.frame);
  return [...new Set([spec.ready, ...all])];
}

/** Every sound a weapon can make, by the file it lives in. */
export function soundsOf(spec) {
  const { cues = [], rack = [] } = spec.reload || {};
  return [...new Set([
    spec.sfx, spec.missSfx, spec.idleSfx, spec.upSfx, spec.projectile?.sfx,
    ...[...spec.attack, ...cues, ...rack].map((s) => s.sound),
  ].filter(Boolean))];
}

// Who they are and what they throw, straight from info.c.
//
// Numbers and nothing else: what thinks with them is brains.js, on a phone or
// on the server, and what draws them is client/src/monsters.js.

/**
 * One of DOOM's map units, in metres.
 *
 * Fixed by height: its player is 56 units tall and a person is 1.7 m. The
 * original's proportions are squat, so height and width cannot both be
 * honoured, and in a real room next to real furniture it is height that
 * gives a thing away.
 */
export const UNIT_M = 1.7 / 56;

/** One walk frame letter repeated: DOOM lists each twice, two tics apart. */
const walkOf = (letters, tics) => letters.flatMap((l) => [[l, tics], [l, tics]]);

/**
 * The bestiary, straight from info.c.
 *
 * `speed` is DOOM's: map units per call of A_Chase, which happens once per
 * walk frame. Divided by the frame's tics it becomes units per tic, and
 * from there metres per second.
 *
 * `hold` is how far off it stays, in metres; without one it comes to you. And
 * `nearest` is where it stops getting any bigger, for what would fill a phone.
 * `shots` is how many it gives in one go, and `again` the entry of the attack
 * table that each of them after the first goes back to. `rest` is how long
 * until it may try again, in seconds.
 */
export const BESTIARY = {
  zombie: {
    label: 'Zumbi',
    prefix: 'poss',
    hp: 20,
    radius: 20,
    speedUnits: 8,
    walkTics: 4,
    walk: walkOf(['a', 'b', 'c', 'd'], 4),
    stand: [['a', 10], ['b', 10]],
    // S_POSS_ATK1..3: aims, fires on the middle frame, recovers. Aimed for
    // longer than DOOM's ten tics, because it is the only warning there is,
    // and then fired the way the chaingunner does it.
    attack: [['e', 14], ['f', 5], ['e', 6]],
    fireAt: 1,
    again: 1,
    shots: [2, 3],
    rest: [1.6, 3.2],
    pain: [['g', 3], ['g', 3]],
    death: [['h', 5], ['i', 5], ['j', 5], ['k', 5], ['l', -1]],
    throws: 'shot',
    /** Gun height, in metres off whatever it is standing on. */
    hand: 1.15,
    // Point blank, A_PosAttack is the same bullet: 3 * (P_Random()%5 + 1).
    damage: { unit: 3, steps: 5 },
    reach: 2.0,
    hold: [4.2, 5.2],
    sfx: { sight: 'dsposit1', attack: 'dspistol', pain: 'dspopain', death: 'dspodth1', active: 'dsposact' },
  },

  imp: {
    label: 'Imp',
    prefix: 'troo',
    hp: 60,
    radius: 20,
    speedUnits: 8,
    walkTics: 3,
    walk: walkOf(['a', 'b', 'c', 'd'], 3),
    stand: [['a', 10], ['b', 10]],
    // S_TROO_ATK1..3. A_TroopAttack claws if it can reach and throws a
    // fireball if it cannot, which is the whole character of the thing.
    attack: [['e', 8], ['f', 8], ['g', 6]],
    fireAt: 2,
    again: 1,
    shots: [2, 2],
    rest: [2, 3.6],
    pain: [['h', 2], ['h', 2]],
    death: [['i', 8], ['j', 8], ['k', 6], ['l', 6], ['m', -1]],
    throws: 'bal1',
    hand: 1.0,
    damage: { unit: 3, steps: 8 },
    reach: 2.0,
    hold: [4.6, 5.6],
    sfx: { sight: 'dsbgsit1', attack: 'dsfirsht', melee: 'dsclaw', pain: 'dspopain', death: 'dsbgdth1', active: 'dsbgact' },
  },

  demon: {
    label: 'Demônio',
    prefix: 'sarg',
    hp: 150,
    radius: 30,
    speedUnits: 10,
    walkTics: 2,
    walk: walkOf(['a', 'b', 'c', 'd'], 2),
    attack: [['e', 8], ['f', 8], ['g', 8]],
    fireAt: 2,
    rest: [0.5, 1.7],
    pain: [['h', 2], ['h', 2]],
    death: [['i', 8], ['j', 8], ['k', 4], ['l', 4], ['m', 4], ['n', -1]],
    // A_SargAttack: teeth only, 4 * (P_Random()%10 + 1), and it is fast.
    damage: { unit: 4, steps: 10 },
    reach: 2.0,
    sfx: { sight: 'dssgtsit', attack: 'dssgtatk', pain: 'dsdmpain', death: 'dssgtdth', active: 'dsdmact' },
  },

  /**
   * The cacodemon, which never touches your floor.
   *
   * MF_FLOAT|MF_NOGRAVITY in info.c, and here that is the whole difference:
   * it holds an altitude instead of falling to whatever is under it. Its
   * sprite is two metres across, because DOOM's cacodemon sprite overhangs
   * its 56-unit hitbox badly - which is why it stays the furthest off.
   */
  cacodemon: {
    label: 'Cacodemônio',
    prefix: 'head',
    hp: 400,
    radius: 31,
    speedUnits: 8,
    walkTics: 3,
    // S_HEAD_RUN1 is one frame looping on itself. It is a ball; it has no
    // legs to cycle. What animates it is the bob, not the sprite.
    walk: [['a', 3], ['a', 3]],
    // S_HEAD_ATK1..3: two frames of winding up, then A_HeadAttack. The mouth
    // stays open longer than DOOM's five tics, so that three in a row are
    // three and not one long one.
    attack: [['b', 8], ['c', 6], ['d', 7]],
    fireAt: 2,
    again: 1,
    shots: [3, 3],
    rest: [2.2, 3.6],
    pain: [['e', 3], ['e', 3], ['f', 6]],
    death: [['g', 8], ['h', 8], ['i', 8], ['j', 8], ['k', 8], ['l', -1]],
    throws: 'bal2',
    hand: 0.8,
    // A_HeadAttack's bite, when it can reach: (P_Random()%6 + 1) * 10.
    damage: { unit: 10, steps: 6 },
    reach: 2.0,
    /**
     * In DOOM you meet a cacodemon across a hall. A room has no hall, so the
     * hall goes into the monster: at 3.6 m its sprite is 374 px tall on a
     * 699 px screen and nearly the full width. At 5.5 m it is 245 px, about a
     * third of the height, which is still plainly the biggest thing in the
     * room, with room left over to see the room.
     */
    hold: [5.4, 6.2],
    nearest: 3.4,
    fly: { altitude: 0.75, bob: 0.13, bobHz: 0.42 },
    sfx: { sight: 'dscacsit', attack: 'dsfirsht', pain: 'dsdmpain', death: 'dscacdth', active: 'dsdmact' },
  },

  /**
   * The lost soul, which has nothing to throw but itself.
   *
   * A_SkullAttack flings it at where you are, in a straight line, until it
   * meets something. So it is a ball of fire with teeth: it hangs back with
   * the others, screams, and comes, and if you are not there any more it goes
   * by and has to find its way back to its place. Shoot it on the way and it
   * stops dead, which is P_DamageMobj taking its momentum off it.
   *
   * DOOM's is twenty metres a second. This one gives you one second.
   */
  soul: {
    label: 'Alma Perdida',
    prefix: 'skul',
    hp: 100,
    radius: 16,
    speedUnits: 8,
    walkTics: 6,
    walk: walkOf(['a', 'b'], 6),
    // S_SKULL_ATK1..4: faces you, and then two frames round and round for as
    // long as it is flying.
    attack: [['c', 16], ['d', 4]],
    fireAt: 1,
    rest: [2.6, 4.4],
    charge: { speed: 5, wide: 0.3 },
    rushing: [['c', 4], ['d', 4]],
    pain: [['e', 3], ['e', 3]],
    // S_SKULL_DIE6 is six tics and then S_NULL: of everything in here it is
    // the only one that leaves no body. Held like the others, its last
    // picture was a ring of blood hanging in the middle of the room.
    death: [['f', 6], ['g', 6], ['h', 6], ['i', 6], ['j', 6], ['k', 6]],
    // A_SkullAttack: (P_Random()%8 + 1) * 3, delivered by collision.
    damage: { unit: 3, steps: 8 },
    hold: [4.6, 5.6],
    /** Never drawn as if it were nearer than this. */
    nearest: 2.7,
    /**
     * `keepsFloating` is P_KillMobj's odd one out:
     *
     *     target->flags &= ~(MF_SHOOTABLE|MF_FLOAT|MF_SKULLFLY);
     *     if (target->type != MT_SKULL)
     *         target->flags &= ~MF_NOGRAVITY;
     *
     * Everything else that flies drops when you kill it. The skull keeps
     * MF_NOGRAVITY and burns out exactly where it was hit.
     */
    fly: { altitude: 1.05, bob: 0.2, bobHz: 0.8, keepsFloating: true },
    // MT_SKULL has seesound 0 - it comes for you without announcing
    // itself, which in a room you cannot see all of is worse than a growl.
    sfx: { attack: 'dssklatk', pain: 'dsdmpain', death: 'dsfirxpl', active: 'dsdmact' },
  },
};

/** By number, which is how they are named between the server and a phone. */
export const KINDS = Object.keys(BESTIARY);

/**
 * What they throw.
 *
 * Projectile damage in DOOM is not in the state table, it is in
 * PIT_CheckThing: `damage = ((P_Random()%8)+1) * tmthing->info->damage`.
 * MT_TROOPSHOT carries 3 and MT_HEADSHOT carries 5, which is why the
 * cacodemon's ball hurts nearly twice as much as the imp's for the same
 * two pictures of fire.
 *
 * `speed` is metres a second and is not DOOM's, which is ten for both. That
 * crosses a room in half a second, and it takes most of one to see a thing
 * coming and be somewhere else. `stray` is how far off the line one may leave,
 * in degrees: they come in threes, and not every one of the three is for you.
 */
export const THROWN = {
  bal1: { damage: { unit: 3, steps: 8 }, speed: 3.6, stray: 4 },
  bal2: { damage: { unit: 5, steps: 8 }, speed: 3.2, stray: 5 },
  /**
   * A zombie's bullet, which in DOOM is not there to be seen: it hits or it
   * does not, the instant it is fired. What DOOM does draw is the spark where
   * one lands, and that is what comes across the room here. A_PosAttack's
   * damage, and a third of its spread.
   */
  shot: { damage: { unit: 3, steps: 5 }, speed: 4.6, stray: 8 },
};

/** DOOM throws them one at a time. Out of a burst, each is worth this of one. */
export const SHARE = 2 / 3;

export const roll = (d) => d.unit * (1 + Math.floor(Math.random() * d.steps));

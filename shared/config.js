// Single source of truth for gameplay tuning. Imported by both server and client.
export const CONFIG = {
  tickRate: 10,                 // state broadcasts per second (no positions to send)

  player: {
    maxHp: 100,
    // Down for this long, while the blood runs down your screen. Then it
    // waits: you come back when you touch the glass, not when the clock runs
    // out, so nobody is stood up again while they are looking at the floor.
    respawnMs: 5000,
    // Nobody can shoot you for a moment after that.
    graceMs: 2000,
    // Lose the line in the middle of a match and your score waits this long.
    keepMs: 120000,
    maxPlayers: 8,
  },

  // Fallbacks, for a client that joins without naming a weapon.
  weapon: {
    magSize: 12,
    reloadMs: 1050,
    fireIntervalMs: 135,
    damage: 25,
  },

  /**
   * The arsenal, with DOOM's own numbers.
   *
   * `fireTics` is the cadence with the trigger held, out of the state
   * tables in info.c — DOOM had no separate cooldown, a weapon was simply
   * busy until its animation let it go. A tic is 1/35 s, so the pistol's
   * fourteen tics are 400 ms and the chaingun's four are 114.
   *
   * It is NOT the length of the whole table, which is what stood here
   * before: A_ReFire runs on entering its state, so with the trigger down
   * the frames after it never play. Adding them up made the pistol, the
   * shotgun and the super shotgun a quarter to a sixth slower than DOOM's.
   * These come out at 150, 56.8, 41.2, 525, 105, 700, 52.5 and 525 rounds a
   * minute, down the list.
   * `npm run check` recomputes them from client/src/arsenal.js and fails if
   * the two ever disagree.
   *
   * `pellets` and `spreadDeg` come from p_pspr.c. A_FireShotgun fires seven
   * bullets through P_GunShot, which deviates by (P_Random()-P_Random())<<18
   * — plus or minus 5.6 degrees. A_FireShotgun2 fires twenty at <<19, which
   * is 11.2. The first shot of a pistol or chaingun burst is accurate and
   * the rest spread, which is why holding the trigger is worse than tapping.
   *
   * `damage` is DOOM's for every hitscan weapon: 5 * (1 + random%3), rolled
   * per pellet. One pistol bullet does 5, 10 or 15, so it takes seven to
   * twenty of them to drop someone — and a shotgun at close range can do it
   * in one.
   *
   * `mag` and `reloadMs` are this game's, not DOOM's: DOOM has no magazine
   * and no reload. They are sized by how long a weapon should carry a fight.
   *
   * The super shotgun is the exception, because DOOM did give that one a
   * reload: it is drawn into the firing table, after every shot. So both
   * barrels go at once, as they always did (`perShot`), and it puts its own
   * two shells back (`selfLoading`) inside the 51 tics. Giving it a second,
   * separate reload on top made it load the gun twice.
   */
  /**
   * More to a magazine, in the invasion only.
   *
   * These three were cut short so that nobody with one could finish somebody
   * with a pistol. Monsters have no such claim, and a gun that is handed over
   * as better than the last had better be.
   */
  invasionMags: { chaingun: 80, plasma: 60, bfg: 3 },

  weapons: {
    pistol:   { fireTics: 14, mag: 12, reloadMs: 900,  pellets: 1,  spreadDeg: 5.6,  firstShotAccurate: true },
    shotgun:  { fireTics: 37, mag: 8,  reloadMs: 1300, pellets: 7,  spreadDeg: 5.6,  firstShotAccurate: false },
    // The only one that also spreads up and down: A_FireShotgun2 adds
    // `(P_Random()-P_Random())<<5` to the slope, which is 7.1 degrees.
    ssg:      { fireTics: 51, mag: 2,  reloadMs: 0,    pellets: 20, spreadDeg: 11.2, firstShotAccurate: false,
                spreadUpDeg: 7.1, perShot: 2, selfLoading: true },
    chaingun: { fireTics: 4,  mag: 50, reloadMs: 1500, pellets: 1,  spreadDeg: 5.6,  firstShotAccurate: true },

    // MT_ROCKET: `20 * (P_Random()%8 + 1)` for being in the way of it, and
    // then it goes off. P_RadiusAttack(128) is 128 where that happens and one
    // less for every map unit from there, out to 3.9 metres at the scale the
    // monsters are drawn to. So whoever it hits is dead, as in DOOM, and what
    // keeps it honest is three to a magazine and a long time putting them in.
    //
    // In DOOM it hurts you as well, if you are that near. Not here: a living
    // room is smaller than that, and there is nowhere to stand.
    //
    // `flies` is metres a second: 20 units a tic. It costs health when it gets
    // there and not when it leaves.
    rocket:   { fireTics: 20, mag: 3,  reloadMs: 2400, pellets: 1,  spreadDeg: 0,    firstShotAccurate: true,
                damage: { unit: 20, steps: 8 }, flies: 21.25, blast: { damage: 128, reachM: 3.9 } },

    // S_PLASMA1 is 3 tics and A_ReFire cuts the 20-tic frame after it short
    // while the trigger is held, so this is DOOM's fastest weapon — 11.7
    // shots a second against the chaingun's 8.75. The plasma ball is a
    // projectile with no random spread at all, unlike every bullet in the
    // game, so spreadDeg is genuinely zero rather than left out.
    //
    // Its damage is the other half of why it is frightening: the ball rolls
    // `5 * (P_Random()%8 + 1)`, which is 5 to 40 against a bullet's 5 to 15.
    //
    // On DOOM's own numbers that is 263 damage a second, five times the best
    // this game had, and it would make the other five pointless. The per-shot
    // figures stay exactly as the original has them — that is what fidelity
    // means — and the balancing is done with the magazine, which DOOM never
    // had and which is mine to set. Thirty shots is two kills and a bit, then
    // two seconds of standing there reloading.
    plasma:   { fireTics: 3,  mag: 30, reloadMs: 2000, pellets: 1,  spreadDeg: 0,    firstShotAccurate: true,
                damage: { unit: 5, steps: 8 } },

    // MT_BFG: `100 * (P_Random()%8 + 1)` for being in the way of the ball, and
    // sixteen tics after it lands A_BFGSpray draws forty lines out from whoever
    // fired it, ninety degrees across, and each does fifteen dice of eight to
    // the first thing it meets. Everybody you can see, in other words.
    //
    // It takes thirty tics of the forty to come out, and those are not hidden
    // like the wait of the others: they are the weapon. One to a magazine,
    // because in DOOM each costs forty cells.
    bfg:      { fireTics: 40, mag: 1,  reloadMs: 3000, pellets: 1,  spreadDeg: 0,    firstShotAccurate: true,
                damage: { unit: 100, steps: 8 }, flies: 26.56,
                sweep: { lines: 40, acrossDeg: 90, dice: 15, sides: 8, afterMs: 457 } },

    // A_Saw, twice per eight tics. `2 * (P_Random()%10 + 1)` is 2 to 20 a
    // hit — weak alone, and it lands nearly nine times a second.
    //
    // No ammo and no reload, which is DOOM: the chainsaw costs nothing to
    // run. What it costs is that you have to be close enough to touch
    // somebody, in a game where that means physically walking up to them.
    chainsaw: { fireTics: 4,  mag: 0,  reloadMs: 0,    pellets: 1,  spreadDeg: 0,    firstShotAccurate: true,
                damage: { unit: 2, steps: 10 }, melee: true, infiniteAmmo: true, rangeM: 1.8 },
  },

  /**
   * The fist, which is under whichever weapon is carried and has a key of its
   * own. The gun goes down, the arm goes out, the gun comes back, one after the
   * other: `tics` is all of that, and `landsAt` how far into it the blow is.
   *
   * A_Punch is `2 * (P_Random()%10 + 1)`, and against people that is all there
   * is to it. It reaches as far as the chainsaw does, for the same reasons.
   *
   * `shove` is what it does to monsters, and to nobody else: everything within
   * `reachM` of you and in front, all at once, goes back `farM` metres. It is
   * further than the 2 metres a demon bites from, so whatever can bite can be
   * hit. Nobody is thrown further from you than `outM`: there is a wall there.
   */
  punch: {
    tics: 22,
    landsAt: 7,
    damage: { unit: 2, steps: 10 },
    rangeM: 1.8,
    shove: { reachM: 2.7, acrossDeg: 170, farM: 3, outM: 5.4, ms: 560 },
  },

  /** DOOM's hitscan damage roll: 5 * (1 + random%3). */
  // The default bullet: 5, 10 or 15. A weapon may override it — the plasma
  // ball and the chainsaw roll on different tables in DOOM, and flattening
  // them to one would throw away most of what separates the arsenal.
  doomDamage: { unit: 5, steps: 3 },

  /**
   * How close counts as touching, for the chainsaw.
   *
   * DOOM's MELEERANGE is 64 units. Its player is 16 units in radius and
   * this game already fixes a body at 0.26 m half-width, so one unit is
   * 0.01625 m and the original reach converts to 1.06 m.
   *
   * It is set wider than that on purpose. A 1.7 m person exactly fills a
   * portrait frame at about 1.05 m, which is the same place DOOM's number
   * lands — right where the pose detector starts losing the head and the
   * feet, and where the distance estimate it feeds stops being worth
   * trusting. A reach that only works where the camera cannot see is not a
   * reach. See `vision.personHeightM` for the other end of this.
   */
  meleeRangeM: 1.8,

  /**
   * Aiming down sights.
   *
   * Not from DOOM — DOOM has no sights, no zoom and no second fire mode.
   * This is the game's own, and it is built on the one thing a phone has
   * that a 1993 PC did not: a camera that can actually magnify.
   *
   * The trade is real and it is not a number in this file. Magnifying
   * narrows the field of view, so aiming costs peripheral vision in a game
   * where the other player is physically behind you half the time. What is
   * here is only the reward.
   */
  ads: {
    zoom: 2.4,              // asked for; the camera gives what it can
    enterMs: 260,           // how long the sights take to settle
    exitMs: 150,
    // Spread multiplier while settled. A tighter cone, not a guaranteed
    // hit: the super shotgun aimed still throws twenty pellets over five
    // degrees, which is a wall of lead and not a rifle.
    // Only the shotguns feel this one, and that is correct rather than an
    // oversight: a single bullet that the camera agreed was on target
    // already always lands, so there is no roll left to improve. What the
    // pistol and the chaingun get from aiming is the magnification itself —
    // a distant body is easier to put a crosshair on, and crossing
    // vision.zoneMinHeightPx is what makes a headshot possible at a range
    // where the detector would otherwise refuse to call zones at all.
    spreadMul: 0.45,
  },

  /** Half-width of a person, in metres, for working out how much of the
   *  spread cone actually lands on them. */
  bodyHalfWidthM: 0.26,

  vision: {
    // Nobody wears or carries anything. The camera looks for a human body and
    // that is the target.
    //
    // These are the values that detect reliably. They were once tightened to
    // stop shots landing through walls and that broke detection outright on a
    // slower phone — the wall problem is handled by maxTurnDeg alone now,
    // which costs the detector nothing. Do not add filters here to fix aiming
    // bugs; fix them where they happen.
    // The model's own input size. The frame is letterboxed to this before it
    // leaves the page, so nothing is cropped away and the transfer stays small.
    inputPx: 320,
    // Ceiling on the detection rate. It was twenty-two a second, and that is
    // what heats a phone up: after three minutes of duel an iPhone dropped
    // from sixty pictures a second to forty-five, and later to twenty. Between
    // one reading and the next the gyroscope carries the aim, so fifteen feel
    // the same.
    minIntervalMs: 60,
    // With nobody in the picture for a while, half as often. That is most of a
    // duel: somebody hiding, somebody looking for them. Whoever walks into it
    // is seen within a seventh of a second, and from then on it is fifteen.
    idleAfterMs: 800,
    idleIntervalMs: 130,
    // With one opponent it looks for one body, which costs half of what looking
    // for two does. Which one it has hold of is another matter: this often it
    // looks past them, and this soon after a shot that found nobody.
    glanceMs: 1000,
    doubtMs: 500,
    // Somebody who is not playing makes it look for two, which on an iPhone is
    // forty milliseconds a reading against twenty-three. This long without two
    // in the picture, and it goes back to looking for one.
    crowdMs: 8000,
    // How much of the graphics chip's time it may have. Somebody is found just
    // as well at eight readings a second as at sixteen, measured with an
    // iPhone's delay, so a reading that takes longer is followed by a longer
    // rest: the phone works as hard with two people about as with one, and
    // less hard, not more, once it is hot and everything takes it longer. It
    // was three tenths, and the fastest iPhone here read ten or eleven times a
    // second with it, for nothing, and came out of a match the hottest.
    duty: 0.22,
    // But with somebody there it never waits longer than this for the next one,
    slowestMs: 125,
    // unless that would leave the chip no time for anything else.
    maxDuty: 0.7,
    printPx: 960,               // long side of the picture people are told apart in
    maxAgeMs: 260,              // floor; the real limit follows the device below
    // The capture pipeline is serial — grab, infer, reply, grab again — so the
    // gap between readings is always longer than the inference itself. 1.5x
    // the measured period sat below that and rejected good shots as stale.
    agePeriods: 2.5,
    // A body that blinks out for one reading is still there. Without this
    // grace the trigger goes dead at random, which feels like a broken game.
    aimGraceMs: 220,
    minHeightPx: 48,            // smaller than this on screen is not trustworthy

    // How far a gun reaches in a duel, and the sights carry it as many times
    // further as they magnify: eight metres, and nineteen aimed. It is a rule
    // and not what the reader happens to manage, so that it is the same for
    // everybody, whatever their phone and however long it has been watching.
    // The half is for telling metres from a picture, which is never exact.
    reachM: 8.5,
    // Once on somebody it holds on this much further, or whoever stands on the
    // line has the crosshair blinking at them.
    reachSlack: 1.15,
    // What body.js measures of somebody, in metres: from the ears to the
    // ankles, and the shoulders. Off photographs of five people put at known
    // distances. `personHeightM` below is a head taller than the first, and
    // reads a quarter too far; what a shot is worth is tuned to that.
    bodyTallM: 1.37,
    bodyWideM: 0.3,

    // The one guard against shooting through a wall: you cannot see someone,
    // swing away and still hit them. Deliberately generous — a hand holding a
    // phone is never still, and this must never cost a legitimate shot.
    maxTurnDeg: 30,

    // Aim tolerance, as a fraction of the screen's short side, applied
    // EQUALLY on both axes. It used to be 22% of the box width sideways and
    // nothing at all vertically: you were forgiven two degrees of horizontal
    // error and zero vertical, while the vertical axis is the one that decides
    // head/torso/legs. That is exactly how a hitbox ends up feeling huge and
    // missing at the same time. Hand tremor is a roughly constant angle in
    // every direction, so the tolerance should be too.
    // Overlap needed to treat a box as the same body as last read, purely so
    // its smoothing filter continues. Never used to discard anything.
    trackIoU: 0.2,

    aimPadFrac: 0.03,           // ~12 px on a 412 px-wide phone, about 1 degree
    aimPadMinPx: 8,
    aimPadMaxPx: 18,
    // Hysteresis: once the crosshair is on someone it takes a bit more to come
    // off than it took to go on, so holding the aim at the edge of a body does
    // not strobe the colour.
    stickyFactor: 1.8,

    // The tolerance above is a number of SCREEN pixels, which is right for
    // hand tremor but wrong as a share of the target: 12 px around someone
    // 450 px tall is invisible, and the same 12 px around someone 90 px tall
    // swallows them whole. Measured against 276 COCO photos with human-drawn
    // masks, precision fell from 0.79 at 3 m to 0.48 at 10 m — half of what
    // accepted a shot was not a person. Capping the pad against the target's
    // own height holds precision at ~0.79 at every distance.
    aimPadMaxFrac: 0.05,
    aimPadFloorPx: 6,       // ...but never below hand tremor itself

    // The head is the 4x zone, so it is the one that must not be generous.
    // A circle sized to head HEIGHT is half again too wide, and since the head
    // is tested first, shoulders and neck were coming back as headshots: only
    // 0.44 of that zone was really head at 10 m. An ellipse cut off at the
    // neck line, with half the tolerance, takes it to 0.98.
    headPadFactor: 0.5,
    headWidthK: 0.70,
    headNeckK: 0.10,

    // Below this height a box is too coarse to say WHERE it was hit. The
    // detector regresses boxes from a 320 px input, so a short box carries
    // only a few cells of vertical resolution and its "head" band is noise.
    // Such a hit still lands — it just counts as body, never a 4x headshot.
    zoneMinHeightPx: 120,
    personHeightM: 1.7,         // only used to show a distance on the HUD
    // DOOM has no headshots at all — a bullet is a bullet wherever it lands.
    // These stay because this game is aimed through a camera at a person who
    // is really standing there, and without a reason to aim carefully the
    // whole detector is decoration. What changed is what they multiply: a
    // pistol headshot used to be 4 x 25 and an instant kill, and on DOOM's
    // numbers it is 4 x 10 = 40, so three of them. The guns that one-shot
    // now are the ones that should — a shotgun to the head, close.
    headMultiplier: 4,
    legMultiplier: 0.6,
  },

  // Telling players from everybody else in the picture: client/src/who.js. The
  // numbers are logarithms of odds, and add up; above nothing it is a player.
  who: {
    // Before looking at anything: in a duel, somebody under the crosshair is
    // rather your opponent than not.
    hunch: 0.5,
    // How they hold their arms. Off 550 photographs, with and without a phone in
    // hand: a phone held up shows in nine of ten and arms hanging in one of 25.
    arms: { up: 0.95, between: -0.4, down: -2.6 },
    // How far apart two phones' compasses are at first, and how often that is
    // any guide. Off five duels between real iPhones.
    compassDeg: 35,
    compassTrust: 0.75,
    // How well a body's turn is read, with how squarely a phone is held.
    bodyDeg: 25,
    lesson: 0.04,               // how much one reading of a player teaches
    leastOdds: 0.12,            // no difference is ever ruled out altogether
    forgetMs: 40_000,           // and what was learnt fades
    newCompass: 0.3,            // how far a compass nobody has checked yet is
    lessons: 20,                // held against its player, and when it is checked
    aimDeg: 12,                 // a phone tilted less than this is being aimed,
    upDeg: 32,                  // and further than this it is not
    steady: 8,                  // readings that what is thought of somebody rests on
    hold: 0.8,                  // slower to let go of somebody than to take them on
    apart: 0.5,                 // this much more like them, and it is the other one
    // Where people are. Out of the picture for a moment, or lost while the phone
    // swung round, they are still who they were, and players do not jump.
    rememberMs: 4000,
    recall: 2,                  // readings that what is remembered counts for
    roughM: 0.6,                // how roughly a place is known: this much,
    rough: 0.15,                // and this much of how far off it is
    paceM: 2.5,                 // metres a second
    perM: 1.5,                  // held against them for every metre beyond that
    elsewhere: -2.5,            // and never more than this
    // What they look like against how they were recorded: detector.worker.js.
    // Off 1200 photographs of 260 people by several cameras, through this very
    // reader: 0.75 for the same person, give or take 0.09, and 0.47 for two of
    // them. From behind it is the same as from the front.
    signMid: 0.61,              // where it could be either
    signPer: 28,                // held for or against them, for each unit off that
    signFor: 4,
    signAgainst: -5,
    sureAfter: 4,               // looks, and one more, before it is all of that
    // Seen to aim just as their phone says they do, and looks are never more
    // than this against them. Lower, and with five playing more of the people
    // who stand about with a phone up are taken for one of them.
    aiming: 2.3,
    inDoubt: -1.5,
    another: 0.6,              // this unlike a moment ago is somebody else
    printsKept: 6,              // readings an impression of somebody rests on
    newMs: 100,                 // between looks at somebody never looked at,
    freshMs: 260,               // at somebody new to the picture
    againMs: 1100,              // and at somebody already known
    // How tall, against the height the phone is held at: only for whoever this
    // very phone recorded, and only against them.
    tallSlack: 0.2,
    tallPer: 8,
    tallAgainst: -2.5,
    // What they wear, for whoever was not recorded and once there has been time
    // to learn it. Off 640 pairs of
    // people in the same photograph: three in four differ by more than 15, and
    // the same person seen again, in other light, hardly ever does.
    sameLook: 13,
    familiar: 0.6,              // the clothes of whoever has been most like them,
    near: 0.35,                 // or near enough,
    unlike: 3,                  // and held against anybody else for each bit less,
    newcomer: 0.8,              // with less for having been seen less,
    lookAfter: 3,
    stranger: -4,               // down to this,
    fromBehind: 0.4,            // and this much of it from behind
    fewest: 10,                 // seen this often, clothes are half proven
    sureEnough: 0.8,            // and proven this much, they are the player's
    sureOfThem: 1.6,            // so much like them that where they are is known
    longest: 60,
    looks: 6,                   // front, back, in the sun, in the shade, and others'
  },
  // Recording who is who before a duel: client/src/scan.js, and `deal` in
  // server/room.js.
  call: {
    looks: 5,                   // pictures of somebody that make a recording
    everyMs: 260,               // and how far apart
    wholeMs: 2500,              // this long for their feet to be seen, then without
    lostMs: 2500,               // off them for this long and it starts again
    slack: 0.12,                // this far beside them is still them, in their own heights
    countMs: 3000,
    // So much alike that one in ten would be taken for the other. One pair in
    // two hundred is, or two people in the same uniform.
    alike: 0.78,
    others: 6,                  // people about who are not playing
  },
  // The invasion with somebody else: server/squad.js.
  squad: {
    maxPlayers: 2,
    tickRate: 20,
    /**
     * Where each of them is taken to be: this far from the portal, all of them,
     * and this many degrees round it from one to the next.
     *
     * Nobody measures it. No phone knows where in a room it is, and two of
     * their compasses disagree by more than two people standing together do. So
     * each is told which side to stand on, and it is so.
     */
    gateM: 6,
    apartDeg: 24,
    countMs: 3000,
    enterMs: 8000,              // this long for all of them to be in, and then without
    firstWaveMs: 1800,
    backWith: 50,               // life, for whoever went down in the wave before
  },
  net: {
    inputHz: 10,                // heartbeat, and which way the phone points
  },
};

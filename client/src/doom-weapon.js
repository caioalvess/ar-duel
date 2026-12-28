// The weapon, drawn the way DOOM drew it: a sprite on a 2D canvas.
//
// This replaces a 3D viewmodel, and the trade is lopsided in its favour. The
// whole arsenal here — pistol, shotgun, super shotgun and chaingun, with
// every firing frame — is 130 KB. One textured 3D weapon with hands was 1.4
// MB and three separate asset packs failed to import at all: skeletons that
// skinned to fifty times size, hands bound to the wrong bones, animations
// that exported as two identical keyframes. A sprite has none of those
// failure modes. It is a picture.
//
// Sprites are Freedoom's (BSD 3-clause), not id's. Freedoom is a clean-room
// replacement for DOOM's assets, so this is the 1993 look without using
// anything belonging to id Software.
//
// The state tables below follow DOOM's own, from info.c: the same frame
// letters, the same tic counts. A tic is 1/35 of a second.

const TIC = 1 / 35;

/**
 * Weapon states, following DOOM.
 *
 * `fire` is the sequence a shot plays, each entry `[sprite, tics]`.
 * `flash` is the muzzle flash, on its own clock, because DOOM drew it as a
 * separate sprite layer — which is why it can outlast the frame that started
 * it and be brighter than the gun.
 * `cues` are sounds fired partway through, at a tic offset. The super
 * shotgun's break-open reload is three of them, sitting where DOOM's
 * A_OpenShotgun2, A_LoadShotgun2 and A_CloseShotgun2 sit.
 *
 * There is deliberately no reload FRAME sequence. DOOM has no reload — a
 * weapon fires until its ammo runs out. What DOOM does have is lowering and
 * raising, for switching weapons: a vertical slide with the sprite held on
 * one frame. Inventing a reload out of the leftover frames is what made the
 * gun jump around, because those frames are different sizes and anchor
 * differently from each other.
 */
export const DOOM_WEAPONS = {
  pistol: {
    // Where the eye goes when the sights come up: the top of the slide.
    // Read off a contact sheet with a pixel grid over it, not guessed.
    adsAnchor: [37, 8],
    label: 'Pistola',
    kind: 'DOOM',
    ready: 'pisga0',
    // S_PISTOL1..4
    fire: [['pisga0', 4], ['pisgb0', 6], ['pisgc0', 4], ['pisgb0', 5]],
    flash: [['pisfa0', 7]],
    sfx: 'dspistol',
    // DOOM never reloads a pistol, so it has no sound for one. The weapon
    // switch is the closest thing it has, and it is the sound that belongs
    // to this exact animation: a weapon going down and coming back up.
    reloadSfx: 'dsswtchn',
  },
  shotgun: {
    // Where the eye goes when the sights come up: the top of the barrel.
    // Read off a contact sheet with a pixel grid over it, not guessed.
    adsAnchor: [36, 6],
    label: 'Espingarda',
    kind: 'DOOM',
    ready: 'shtga0',
    // S_SGUN1..9. The long tail after the shot is the pump, and in DOOM it
    // is part of firing rather than a separate reload.
    fire: [
      ['shtga0', 3], ['shtga0', 7], ['shtgb0', 5], ['shtgc0', 5],
      ['shtgd0', 4], ['shtgc0', 5], ['shtgb0', 5], ['shtga0', 3],
    ],
    flash: [['shtfa0', 4], ['shtfb0', 3]],
    sfx: 'dsshotgn',
    cues: [[26, 'dssgcock']],
    reloadSfx: 'dssgcock',
  },
  ssg: {
    // Where the eye goes when the sights come up: between the two barrels.
    // Read off a contact sheet with a pixel grid over it, not guessed.
    adsAnchor: [33, 6],
    label: 'Espingarda dupla',
    kind: 'DOOM',
    ready: 'sht2a0',
    // S_DSGUN1..10. This one really does reload mid-sequence: it breaks
    // open, takes two shells and snaps shut, with its own sound for each.
    fire: [
      ['sht2a0', 3], ['sht2a0', 7], ['sht2b0', 7], ['sht2c0', 7],
      ['sht2d0', 7], ['sht2e0', 7], ['sht2f0', 7], ['sht2g0', 6],
      ['sht2h0', 6], ['sht2a0', 5],
    ],
    // S_DSGUNFLASH1/2. The super shotgun has its OWN flash frames, SHT2 I
    // and J — it does not borrow the shotgun's. Using SHTF put a
    // single-barrel flash on a double-barrel muzzle, which is the kind of
    // wrong that reads before it is understood.
    flash: [['sht2i0', 5], ['sht2j0', 4]],
    sfx: 'dsdshtgn',
    cues: [[24, 'dsdbopn'], [38, 'dsdbload'], [50, 'dsdbcls']],
    reloadSfx: 'dsdbcls',
  },
  chaingun: {
    // Where the eye goes when the sights come up: the top of the barrel cluster.
    // Read off a contact sheet with a pixel grid over it, not guessed.
    adsAnchor: [53, 10],
    label: 'Metralhadora',
    kind: 'DOOM',
    ready: 'chgga0',
    // S_CHAIN1..2. DOOM gives the chaingun the pistol's report.
    fire: [['chgga0', 4], ['chggb0', 4]],
    // S_CHAINFLASH1/2 — but the chaingun does not play them as a sequence.
    // A_FireCGun picks ONE of them, by where the weapon itself is in its
    // two-frame loop: `flashstate + psp->state - S_CHAIN1`. So each shot
    // shows a single frame and consecutive shots alternate. Playing both
    // per shot, which is what every other weapon does, double-flashed at
    // nearly nine shots a second and was the worst of the "strange" ones.
    flash: [['chgfa0', 5], ['chgfb0', 5]],
    flashAlternates: true,
    sfx: 'dspistol',
    reloadSfx: 'dsswtchn',
  },

  plasma: {
    label: 'Rifle de plasma',
    kind: 'DOOM',
    ready: 'plsga0',
    // Where the eye goes when the sights come up: the top of the housing.
    // Read off a contact sheet with a pixel grid over it, not guessed.
    adsAnchor: [48, 6],
    // S_PLASMA1 then S_PLASMA2. A_ReFire runs the moment the second frame
    // is entered and re-fires if the trigger is still down, so holding it
    // shows frame A over and over and letting go is the only way to see B.
    // Writing the 20 tics out keeps that true instead of approximating it.
    fire: [['plsga0', 3], ['plsgb0', 20]],
    // S_PLASMAFLASH1/2 — one frame of four tics, and A_FirePlasma picks
    // between them with `flashstate + (P_Random()&1)`. Not a sequence and
    // not an alternation: a coin toss, every shot.
    flash: [['plsfa0', 4], ['plsfb0', 4]],
    flashRandom: true,
    // The light it throws is the colour of the thing throwing it. Every
    // other weapon here fires powder and gets the default amber; plasma is
    // blue, and an amber wash around a blue flash reads as two effects
    // happening at once rather than one.
    glowRgb: [130, 175, 255],
    sfx: 'dsplasma',
    reloadSfx: 'dsswtchn',
  },
  chainsaw: {
    label: 'Motosserra',
    kind: 'DOOM',
    ready: 'sawgc0',
    // S_SAW and S_SAWB. The chainsaw is the only weapon in DOOM that moves
    // while you are just holding it — two frames, four tics each, which is
    // the motor running. Standing still with it is a different thing from
    // standing still with a shotgun, and that is entirely this animation.
    idle: [['sawgc0', 4], ['sawgd0', 4]],
    // S_SAW1/S_SAW2, A_Saw on both, so it bites twice every eight tics.
    // Frames A and B, which are NOT the two it idles on — the chainsaw is
    // the only weapon here with a different pair for resting and cutting,
    // and I had both pointing at the resting pair.
    fire: [['sawga0', 4], ['sawgb0', 4]],
    // No flash state at all. It is not a gun.
    flash: [],
    sfx: 'dssawful',
    // A_Saw plays one sound when it connects and another when it hits air.
    missSfx: 'dssawidl',
    reloadSfx: 'dssawup',
    // No sights. Magnifying a target you have to be within arm's reach of
    // would be worse than useless, so the aim control hides with this in
    // hand rather than sitting there doing damage.
    noSights: true,
  },
};

export const DOOM_DEFAULT = 'pistol';

/**
 * Offsets that are wrong in the art, corrected here.
 *
 * The whole reason DOOM sprites line up is that every frame of an animation
 * carries the same pivot, so the weapon stays put while the picture
 * changes. Freedoom's PLSG B does not: its leftoffset is 65 units away from
 * PLSG A's, which slid the plasma rifle half its own width to the left on
 * every shot and snapped it back. Stacking the two frames at the same
 * origin shows the gun drawn in the same place inside both — so it is the
 * number that is wrong, not the drawing.
 *
 * Patched at load rather than in the extracted JSON, because the JSON is
 * generated and a correction living there would vanish the next time the
 * WAD is re-read.
 */
const OFFSET_FIXES = {
  plsgb0: { left: -115 },
};

/**
 * How far the weapon travels when it is put away, and how fast.
 *
 * DOOM's own numbers: WEAPONTOP is 32, WEAPONBOTTOM is 128, and A_Lower
 * moves by LOWERSPEED — six units — every tic. Kept as a fraction of the
 * sprite's own height so it reads the same at any screen size.
 */
const ZOOM = 1.7;

/** The most of the 200-unit-tall view the weapon may claim. */
const HEIGHT_CAP = 1.2;

/**
 * The most of the screen's width the widest frame of a weapon may cover.
 *
 * DOOM mapped its 320-wide view onto the screen exactly; this zooms by 1.7,
 * which is right for a narrow weapon on a tall phone and wrong for a wide
 * one. The chainsaw is 178 units across — 56% of DOOM's view, and 94% of
 * the screen here, clipped at both edges and swallowing the picture.
 *
 * Measured against every frame the weapon can show, not only the one it
 * rests on: the chainsaw's idle frames are nearly twice the width of its
 * cutting frames, and sizing by either one alone clips the other.
 */
const WIDTH_CAP = 0.78;

/**
 * Aiming down sights, for a weapon that has no sights.
 *
 * A DOOM weapon is drawn from the hip and has no irons to line up, so there
 * is nothing here to be faithful to and nothing to copy. But what a shooter
 * physically does when you aim is move your HEAD closer to the receiver,
 * and that a 2D sprite can do honestly: grow, and slide the part you would
 * be sighting down up toward the crosshair.
 *
 * ADS_SCALE is how much closer the head gets. ADS_ANCHOR_Y is where the
 * anchor lands, as a fraction of screen height — just below the middle, so
 * the weapon rises to meet the crosshair without covering it.
 */
const ADS_SCALE = 2.0;
const ADS_ANCHOR_Y = 0.58;

/**
 * How much of the screen's width an aimed weapon may cover.
 *
 * Aiming scales the whole psprite layer about the sight anchor, and that
 * scales the distance BETWEEN frames too — so a shotgun whose pump already
 * slides 145 units sideways slides 290 while aimed, and most of it leaves
 * the screen. Measured: the shotgun hung 586 pixels off the left, the super
 * shotgun 504 off the right, the plasma 271 off the right.
 *
 * Clamping where the weapon is drawn would be the wrong fix: the point of
 * the anchor is that the sights land on the crosshair, and sliding the gun
 * sideways to make it fit would put them somewhere else. So the ZOOM gives
 * way instead, per weapon, by exactly enough and no more.
 */
const ADS_WIDTH_CAP = 1.0;

const WEAPON_TOP = 32;
const WEAPON_BOTTOM = 128;
/** A_Lower and A_Raise move the weapon LOWERSPEED units every tic. */
const LOWER_SPEED = 6 / TIC;

/** Every sprite any weapon needs, loaded once. */
function spriteList() {
  const names = new Set();
  for (const w of Object.values(DOOM_WEAPONS)) {
    names.add(w.ready);
    for (const [n] of w.fire) names.add(n);
    for (const [n] of w.flash) names.add(n);
    for (const [n] of w.idle || []) names.add(n);
  }
  return [...names];
}

const totalTics = (seq) => seq.reduce((n, [, t]) => n + t, 0);

export class DoomWeapon {
  /**
   * @param {HTMLCanvasElement} canvas its own layer, above the camera feed
   *   and below the HUD
   * @param {object|null} sfx the game's audio
   */
  constructor(canvas, sfx) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sfx = sfx;

    this.images = new Map();
    this.offsets = new Map();
    this.key = DOOM_DEFAULT;
    this.spec = DOOM_WEAPONS[DOOM_DEFAULT];
    this.ready = false;

    /** The firing sequence, and how far into it. */
    this.seq = null;
    this.seqT = 0;
    this.flashT = -1;
    this.flashSeq = null;
    /** How far the sights are up, 0 at the hip and 1 fully aimed. */
    this.adsT = 0;
    /** Clock for a weapon that moves while it is just being held. */
    this.idleT = 0;
    /** DOOM units to shift left so a wide sprite stays on screen. */
    this.nudgeX = 0;
    /** The magnification aiming may use, capped by how wide this weapon is. */
    this.adsScale = ADS_SCALE;
    /** The point the sights bring to the eye, in DOOM units. Set on load. */
    this.adsAnchor = null;
    /** Shot counter, only so the chaingun can alternate its flash frame. */
    this.shots = 0;

    /** The psprite position, in DOOM units. sy walks between
     *  WEAPON_TOP and WEAPON_BOTTOM as the weapon is put away. */
    this.sx = 1;
    this.sy = WEAPON_TOP;
    this.lowering = false;
    this.reloading = false;
    this.lowerScale = 1;

    this.bob = 0;
    this.bobAmt = 0;

    this._hand = 1;
    this.visible = true;
    this.resize();
  }

  // ---------------------------------------------------------------- load

  async load(pick) {
    const key = DOOM_WEAPONS[pick] ? pick : DOOM_DEFAULT;
    this.key = key;
    this.spec = DOOM_WEAPONS[key];

    if (!this.images.size) {
      // The offsets are the whole reason this looks right. Every DOOM patch
      // stores the point in its artwork that the engine positions, so an
      // animation pivots around the same spot in the hand however much the
      // frames differ in size. Without them the frames are just pictures of
      // different sizes stacked at the bottom of the screen, which is what
      // they were, and why the gun jumped and the flash floated.
      const meta = await fetch('./assets/doom/offsets.json').then((r) => r.json());
      for (const [name, o] of Object.entries(meta)) {
        this.offsets.set(name, OFFSET_FIXES[name] ? { ...o, ...OFFSET_FIXES[name] } : o);
      }

      await Promise.all(spriteList().map(async (name) => {
        const img = new Image();
        img.src = `./assets/doom/${name}.png`;
        await img.decode().catch(() => { /* a missing frame draws as nothing */ });
        this.images.set(name, img);
      }));
    }

    // The sight anchor, lifted out of sprite pixels into the 320x200 space
    // the psprite lives in, so the transform that raises the sights does
    // not have to know which frame is on screen. Computed from the ready
    // frame and left alone: every firing frame pivots around the same
    // offsets, so the anchor holds for the whole animation and the weapon
    // cannot jump mid-burst.
    this.adsAnchor = this.anchorOf(this.spec);

    this.ready = true;
    this.seq = null;
    // After `ready`, and through resize, because the overhang is measured
    // against the canvas: computing it here directly read a `unit` of zero
    // on a canvas that had not been laid out yet, and silently returned a
    // nudge of nothing for the one weapon that needs it.
    this.resize();
    return this;
  }

  /**
   * How far left a weapon has to shift to stay on screen.
   *
   * DOOM mapped its 320-wide view onto the screen exactly. This does not:
   * it zooms, so the view is wider than the screen and the left and right
   * edges are cropped. Every weapon is drawn near the middle and does not
   * care — except the chainsaw, which DOOM draws hard against the right
   * edge, held out to the side. At this zoom half of it fell off.
   *
   * The zoom is mine, so the correction is mine, and it is measured rather
   * than typed per weapon: shift by exactly the overhang, or not at all.
   */
  /** Every frame this weapon can put on screen, by name. */
  frameNames(spec = this.spec) {
    const names = new Set([spec.ready]);
    for (const [n] of spec.fire) names.add(n);
    for (const [n] of spec.idle || []) names.add(n);
    return names;
  }

  /**
   * How wide the whole animation is, in DOOM units, left edge to right.
   *
   * Not the widest single frame, which is what this measured first and is
   * the wrong quantity: the shotgun's frames are each under 120 units but
   * the pump slides them across 145 units between them, and sizing to the
   * widest one let the far frames fall off the edge the moment the trigger
   * went down.
   */
  spanOf(spec = this.spec) {
    if (!this.ready || !spec) return 0;
    let left = Infinity;
    let right = -Infinity;
    for (const n of this.frameNames(spec)) {
      const o = this.offsets.get(n);
      const img = this.images.get(n);
      if (!o || !img) continue;
      left = Math.min(left, 1 - o.left);
      right = Math.max(right, 1 - o.left + img.width);
    }
    return Number.isFinite(left) ? right - left : 0;
  }

  /**
   * The largest aim magnification that keeps the weapon on screen.
   *
   * Half-widths from the anchor, because the anchor is what goes to the
   * middle: whichever side reaches further is the one that runs out of
   * screen first.
   */
  adsScaleOf(spec = this.spec) {
    if (!this.ready || !spec || !this.adsAnchor || !this.unit) return ADS_SCALE;
    // The resting frame only, not every frame in the animation.
    //
    // Measuring all of them was too strict: the shotgun's pump and the
    // super shotgun's break-open throw their frames far sideways for a few
    // tics, and demanding those fit collapsed both weapons to no
    // magnification at all. What has to fit is the picture you hold while
    // aiming; a pump that travels past the edge for a sixth of a second was
    // already doing that before any of this and nobody minded.
    const anchorX = this.adsAnchor.x - this.nudgeX;
    const off = this.offsets.get(spec.ready);
    const img = this.images.get(spec.ready);
    if (!off || !img) return ADS_SCALE;
    const left = 1 - off.left - this.nudgeX;
    const reach = Math.max(anchorX - left, left + img.width - anchorX);
    if (!(reach > 0)) return ADS_SCALE;
    const room = (this.canvas.width / 2) * ADS_WIDTH_CAP;
    return Math.max(1, Math.min(ADS_SCALE, room / (reach * this.unit)));
  }

  nudgeOf(spec) {
    if (!this.unit) return 0;
    const visibleLeft = -this.originX / this.unit;
    const visibleRight = visibleLeft + this.canvas.width / this.unit;

    // Across every frame, not just the resting one. The chainsaw rests on a
    // frame 178 units wide and cuts with one 96 wide drawn further right;
    // the shotgun's pump slides its frames 80 units sideways. Measuring one
    // frame let the others hang off an edge mid-animation.
    let left = Infinity;
    let right = -Infinity;
    for (const n of this.frameNames(spec)) {
      const o = this.offsets.get(n);
      const img = this.images.get(n);
      if (!o || !img) continue;
      left = Math.min(left, 1 - o.left);
      right = Math.max(right, 1 - o.left + img.width);
    }
    if (!Number.isFinite(left)) return 0;

    // Signed: positive shifts the weapon left, negative shifts it right.
    // The first version only ever shifted left, because the chainsaw was
    // the weapon that prompted it and the chainsaw hangs off the right.
    // The shotgun hangs off the LEFT, and a one-directional fix cannot see
    // that at all.
    const overRight = right - visibleRight;
    const overLeft = visibleLeft - left;
    if (overRight <= 0 && overLeft <= 0) return 0;
    if (overRight > 0 && overLeft > 0) {
      // Wider than the view even after the width cap: centre what there is
      // rather than pick a side to sacrifice.
      return (left + right) / 2 - (visibleLeft + visibleRight) / 2;
    }
    // Never fix one edge by pushing the other off.
    return overRight > 0
      ? Math.min(overRight, Math.max(0, left - visibleLeft))
      : -Math.min(overLeft, Math.max(0, visibleRight - right));
  }


  /**
   * A weapon's sight anchor in DOOM units, plus where its sprite ends.
   *
   * The bottom edge matters as much as the anchor. These sprites are short
   * — the shotgun is 62 pixels of a 200-tall view — so lifting the barrel
   * to the crosshair lifts the whole weapon clean off the bottom of the
   * screen and leaves it floating in the middle of the picture, which is
   * what the first attempt did. A real viewmodel never does that because a
   * real viewmodel has a stock and forearms running off the bottom edge;
   * these have about an inch of hand.
   */
  anchorOf(spec) {
    const off = this.offsets.get(spec.ready);
    const img = this.images.get(spec.ready);
    const a = spec.adsAnchor;
    if (!off || !img || !a) return null;

    // The bottom edge is the HIGHEST bottom of any frame, not the resting
    // frame's own.
    //
    // Every frame carries its own offsets, so they do not all end at the
    // same place: the plasma rifle's firing frame stops 12 units short of
    // its resting frame. Aiming pins the resting frame to the bottom of the
    // screen, and that 12 units became a 63-pixel gap under the gun every
    // time it fired — at 86 milliseconds a shot, a flicker of the weapon
    // tearing off the bottom edge and snapping back.
    //
    // Taking the highest bottom means the lift is limited by the frame that
    // runs out first, and every other frame ends below the screen edge
    // rather than above it. The frames still differ vertically, which is
    // the recoil and belongs there; what goes is the hole underneath.
    let bottom = Infinity;
    for (const n of this.frameNames(spec)) {
      const o = this.offsets.get(n);
      const im = this.images.get(n);
      if (!o || !im) continue;
      bottom = Math.min(bottom, WEAPON_TOP - o.top + im.height);
    }
    if (!Number.isFinite(bottom)) bottom = WEAPON_TOP - off.top + img.height;

    return {
      x: 1 - off.left + a[0],
      y: WEAPON_TOP - off.top + a[1],
      bottom,
    };
  }

  // ---------------------------------------------------------------- state

  get hand() {
    return this._hand < 0 ? 'left' : 'right';
  }

  setHand(hand) {
    this._hand = hand === 'left' ? -1 : 1;
    return this.hand;
  }

  /** Kept so the renderer could be swapped for a 3D one without edits. */
  layout() {
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    // DOOM drew on 320x200 and the sprites were authored for it. Scaling by
    // height alone was the first instinct and it is wrong on a phone: a
    // portrait screen is four times deeper than DOOM's view, so the shotgun
    // came out 1074 pixels tall and swallowed the picture. Fitting the whole
    // 320x200 viewport inside the real one keeps the weapon the fraction of
    // the frame it was in 1993, whichever way the phone is held.
    // DOOM's 320x200 mapped onto the real screen. Fitted by width so the
    // weapon keeps the horizontal presence it had, with DOOM's bottom edge
    // pinned to the screen's bottom edge — which is where a weapon that
    // hangs off the bottom expects to hang off.
    // ZOOM because a phone is not a 4:3 monitor. Fitted to the width alone
    // the weapon is proportionally right and feels stranded at the bottom of
    // a screen twice as tall as DOOM's; this brings it back to the size it
    // reads at when you are sitting in front of one. DOOM's bottom edge
    // stays pinned to the screen's bottom edge either way, which is where a
    // weapon that hangs off the bottom expects to hang off.
    // Scaled by width, then capped by height.
    //
    // Width alone is right in portrait and wrong the moment the phone turns:
    // a landscape screen is twice as wide for a third of the height, so the
    // same rule made the super shotgun fill the frame and push its own
    // muzzle off the top. The cap keeps the weapon to roughly the share of
    // the height it had in DOOM's own 320x200 — about half — whichever way
    // the phone is held, and leaves portrait exactly as it was, since there
    // the width is always the binding constraint.
    const span = this.spanOf();
    this.unit = Math.min(
      (w / 320) * ZOOM,
      (h / 200) * HEIGHT_CAP,
      span ? (w * WIDTH_CAP) / span : Infinity,
    );
    // The most this weapon may magnify when aimed.
    //
    // Measured from the sight anchor outward, not across the whole span,
    // because the anchor is what ends up at the middle of the screen and it
    // is not the middle of the weapon. The plasma's anchor sits 48 units
    // from its left edge and 78 from its right, so sizing by the span left
    // the long side hanging 98 pixels off. The binding half is the one that
    // decides.
    //
    // Computed here rather than per frame: deriving it from whichever frame
    // happens to be on screen would make the gun breathe as it animated.
    this.adsScale = ADS_SCALE;
    this.originX = (w - 320 * this.unit) / 2;
    this.originY = h - 200 * this.unit;
    // The overhang depends on the screen, so these are re-measured whenever
    // the screen changes rather than frozen at load. Order matters: the
    // nudge moves the anchor, and the aim scale is measured from it.
    if (this.ready) {
      this.nudgeX = this.nudgeOf(this.spec);
      this.adsScale = this.adsScaleOf();
    }
  }

  // ---------------------------------------------------------------- actions

  /**
   * Pull the trigger.
   *
   * `hit` is whether the camera had anybody under the crosshair. Only the
   * chainsaw cares — A_Saw plays one sound when it connects and another
   * when it hits air, which is the whole feel of swinging one.
   */
  fire(hit = true) {
    if (this.reloading) return;
    this.seq = this.spec.fire;
    this.seqT = 0;
    if (this.spec.flash.length) {
      this.flashT = 0;
      // Three different rules, because DOOM has three.
      //
      // Most weapons chain their flash states together and play the lot.
      // A_FireCGun picks ONE by where the weapon is in its two-frame loop,
      // so consecutive shots alternate. A_FirePlasma picks one at random,
      // `flashstate + (P_Random()&1)`, every shot.
      this.flashSeq = this.spec.flashRandom
        ? [this.spec.flash[Math.floor(Math.random() * this.spec.flash.length)]]
        : this.spec.flashAlternates
          ? [this.spec.flash[this.shots % this.spec.flash.length]]
          : this.spec.flash;
    }
    this.shots++;
    this.sfx?.play?.(!hit && this.spec.missSfx ? 'miss' : 'shot');
  }

  /**
   * Put the weapon away and bring it back.
   *
   * This is DOOM's A_Lower and A_Raise, what it does when you swap weapons:
   * the sprite holds one frame and slides off the bottom edge. It is the
   * only weapon-handling animation DOOM has that is not firing, which makes
   * it the honest thing to use for a reload the original never had.
   */
  startReload(durationMs) {
    this.reloading = true;
    this.lowering = true;
    this.seq = null;
    // Down and back up at DOOM's own speed, unless the game wants it
    // quicker — then it keeps the shape and loses the dwell.
    const natural = ((WEAPON_BOTTOM - WEAPON_TOP) / LOWER_SPEED) * 2 * 1000;
    this.lowerScale = Math.max(1, natural / Math.max(1, durationMs));
    this.sfx?.play?.('reload');
  }

  endReload() {
    this.reloading = false;
    this.lowering = false;
  }

  /**
   * How far the sights are up, 0 to 1.
   *
   * DOOM has no aimed fire, so there is no state table to follow here and
   * nothing to be faithful to. What there IS is the psprite: the same sx
   * and sy the engine already moves for bobbing and for lowering. Aiming
   * drives them further — the weapon slides toward the bottom of the
   * screen and its bob dies away.
   *
   * It is doing a real job, not decorating. Magnified, the view is the
   * thing you are reading, and a sprite drawn at 1.7x screen width across
   * the bottom third of it is in the way of exactly the part you zoomed in
   * to see.
   */
  setAds(t) {
    this.adsT = Math.max(0, Math.min(1, t || 0));
  }

  /** There is no 3D weapon any more; the game still asks, so answer calmly. */
  muzzleWorld(out) {
    return out.set(0, 0, 0);
  }

  // ---------------------------------------------------------------- frame

  update(dt, turnYaw = 0) {
    this.idleT += dt;

    if (this.seq) {
      const before = this.seqT;
      this.seqT += dt;
      // Sounds fired partway through, like the super shotgun breaking open.
      // Checked against elapsed time rather than the current frame, so a
      // dropped frame cannot swallow one.
      for (const [tic, name] of this.spec.cues || []) {
        const at = tic * TIC;
        if (before < at && this.seqT >= at) this.sfx?.play?.(name);
      }
      if (this.seqT >= totalTics(this.seq) * TIC) {
        this.seq = null;
        this.seqT = 0;
      }
    }

    if (this.flashT >= 0 && this.flashSeq) {
      this.flashT += dt;
      if (this.flashT >= totalTics(this.flashSeq) * TIC) this.flashT = -1;
    }

    if (this.reloading) {
      const step = LOWER_SPEED * this.lowerScale * dt;
      if (this.lowering) {
        this.sy += step;
        if (this.sy >= WEAPON_BOTTOM) {
          this.sy = WEAPON_BOTTOM;
          this.lowering = false;
        }
      } else {
        this.sy -= step;
        if (this.sy <= WEAPON_TOP) {
          this.sy = WEAPON_TOP;
          this.reloading = false;
        }
      }
      this.sx = 1;
      this.draw();
      return;
    }

    // A_WeaponReady's bob, which is a figure of eight:
    //   sx = 1 + bob*cos(a)
    //   sy = WEAPONTOP + bob*|sin(a)|
    // DOOM drove `a` off the level clock and `bob` off how fast the player
    // was moving. Here you move with your own feet and the phone is only
    // the camera, so turning drives it instead — the same curve, an honest
    // source for it.
    // Aiming kills the bob. A weapon that still swings while you are
    // holding a magnified view on someone reads as the hands shaking, and
    // the whole promise of the sights is that they are steadier.
    const want = Math.min(16, Math.abs(turnYaw) * 7) * (1 - this.adsT);
    this.bobAmt += (want - this.bobAmt) * (1 - Math.exp(-6 * dt));
    this.bob += dt * 3.0;
    this.sx = 1 + this.bobAmt * Math.cos(this.bob);
    this.sy = WEAPON_TOP + this.bobAmt * Math.abs(Math.sin(this.bob));

    // And slides it down out of the magnified view. Not all the way to
    // WEAPON_BOTTOM — the weapon disappearing entirely loses which gun you
    // are holding, and DOOM's whole HUD language is that the weapon is
    // always on screen.

    this.draw();
  }

  /** The sprite a sequence is showing right now. */
  frameOf(seq, t) {
    let acc = 0;
    for (const [name, tics] of seq) {
      acc += tics * TIC;
      if (t < acc) return name;
    }
    return seq[seq.length - 1][0];
  }

  draw() {
    const ctx = this.ctx;
    const { width: w, height: h } = this.canvas;
    ctx.clearRect(0, 0, w, h);
    if (!this.ready || !this.visible) return;

    // No smoothing, ever. A DOOM sprite blown up with bilinear filtering
    // looks like a photograph of a sprite; the hard pixel edge is the whole
    // identity.
    ctx.imageSmoothingEnabled = false;

    // Handedness and the sights are canvas transforms applied once, around
    // everything. They used to be worked into each sprite's coordinates,
    // which meant the muzzle flash computed its own mirrored position and
    // its own scale — and anything the weapon did that the flash did not do
    // identically showed up as the flash drifting off the barrel. One
    // transform cannot drift from itself.
    ctx.save();
    this.applyViewTransform();

    const name = this.seq
      ? this.frameOf(this.seq, this.seqT)
      : this.spec.idle
        // The chainsaw idles: two frames on a loop, which is the motor
        // running. Driven off the bob clock rather than a counter of its
        // own, so it cannot drift from the rest of the weapon.
        ? this.frameOf(this.spec.idle, this.idleT % (totalTics(this.spec.idle) * TIC))
        : this.spec.ready;
    this.blit(name, this.sx, this.sy);

    // The flash is a second psprite in DOOM, with its own sx and sy left at
    // the defaults — so it is placed entirely by its own offsets, and it
    // lands on the muzzle without anyone positioning it. That is why it was
    // floating before: I was positioning it.
    if (this.flashT >= 0 && this.flashSeq) {
      const frame = this.frameOf(this.flashSeq, this.flashT);
      // A_Light1 and A_Light2 raise the player's `extralight`, which
      // brightens the whole rendered world for as long as the flash lasts;
      // S_LIGHTDONE's A_Light0 puts it back. That light, not the sprite, is
      // what makes a DOOM muzzle flash read as fire.
      //
      // DOOM could brighten everything because everything was its own
      // renderer. Here the world is a camera feed, and a full-screen wash
      // at the chaingun's nine shots a second would be a strobe at the
      // frequency that triggers seizures. So the light is cast FROM the
      // muzzle instead: a short warm falloff centred on the flash sprite.
      this.glow(frame);
      this.blit(frame, 0, WEAPON_TOP);
    }

    ctx.restore();
  }

  /**
   * Handedness and the sights, as one transform.
   *
   * The mirror is about the middle of DOOM's 320-wide space, which lands
   * exactly on the middle of the screen — so the point the sights aim at is
   * a fixed point of the mirror, and the two compose without a special
   * case.
   *
   * The sights then scale the whole psprite layer about the weapon's anchor
   * and walk that anchor toward the crosshair. The head getting closer and
   * the gun coming up are the same motion, which is why one interpolation
   * covers both.
   */
  applyViewTransform() {
    const ctx = this.ctx;
    const u = this.unit;

    if (this._hand < 0) {
      ctx.translate(this.originX + 320 * u, 0);
      ctx.scale(-1, 1);
      ctx.translate(-this.originX, 0);
    }

    if (this.adsT <= 0 || !this.adsAnchor) return;

    const k = 1 + this.adsT * ((this.adsScale || ADS_SCALE) - 1);
    // The same nudge blit applies, or the sights would pivot around a point
    // the weapon is no longer drawn at.
    const ax = this.originX + (this.adsAnchor.x - this.nudgeX) * u;
    const ay = this.originY + this.adsAnchor.y * u;

    // How far up the anchor would like to go, and how far it may.
    //
    // Growing the sprite about the anchor pushes its bottom edge further
    // below the screen, and that overhang is exactly the room there is to
    // rise without the weapon lifting off the bottom. Taking the smaller of
    // the two means a short sprite rises less than a tall one and none of
    // them ever floats — no per-weapon tuning, and nothing to re-tune when
    // the screen changes shape.
    const bottomScaled = ay + (this.originY + this.adsAnchor.bottom * u - ay) * k;
    const room = Math.max(0, bottomScaled - this.canvas.height);
    const wanted = Math.max(0, ay - this.canvas.height * ADS_ANCHOR_Y);
    const lift = Math.min(wanted, room) * this.adsT;

    const tx = this.canvas.width / 2;
    const cx = ax + (tx - ax) * this.adsT;
    const cy = ay - lift;

    ctx.translate(cx, cy);
    ctx.scale(k, k);
    ctx.translate(-ax, -ay);
  }

  /** The light A_Light1 would have cast, thrown from the muzzle outward. */
  glow(name) {
    const img = this.images.get(name);
    const off = this.offsets.get(name);
    if (!img || !off) return;

    // Plain coordinates: handedness and the sights are already applied to
    // the canvas by the time this runs, so doing either of them again here
    // would apply it twice.
    const u = this.unit;
    const cx = this.originX + (1 - off.left - this.nudgeX + img.width / 2) * u;
    const cy = this.originY + (WEAPON_TOP - off.top + img.height / 2) * u;
    const r = Math.max(img.width, img.height) * u * 3.2;

    // Brightest at the start of the flash and gone by its end, so a held
    // trigger pulses with the shots instead of sitting lit.
    const life = totalTics(this.flashSeq) * TIC;
    const k = Math.max(0, 1 - this.flashT / life);

    // Amber unless the weapon says otherwise: muzzle flash is burning
    // powder, and that is what five of the six are doing.
    const [cr, cg, cb] = this.spec.glowRgb || [255, 170, 60];
    const g = this.ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    const hot = (v) => Math.min(255, Math.round(v + (255 - v) * 0.55));
    g.addColorStop(0, `rgba(${hot(cr)}, ${hot(cg)}, ${hot(cb)}, ${(0.30 * k).toFixed(3)})`);
    g.addColorStop(0.45, `rgba(${cr}, ${cg}, ${cb}, ${(0.11 * k).toFixed(3)})`);
    g.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);

    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draw one sprite the way R_DrawPSprite does.
   *
   *   x = sx - leftoffset
   *   y = sy - topoffset
   *
   * in DOOM's own 320x200 space, which is then mapped onto the real screen.
   * sx is 1 at rest and swings with the bob; sy starts at WEAPONTOP and
   * grows toward WEAPONBOTTOM as the weapon is lowered.
   */
  blit(name, sx, sy) {
    const img = this.images.get(name);
    const off = this.offsets.get(name);
    if (!img || !img.width || !off) return;

    const u = this.unit;
    const x = this.originX + (sx - off.left - this.nudgeX) * u;
    const y = this.originY + (sy - off.top) * u;
    this.ctx.drawImage(img, x, y, img.width * u, img.height * u);
  }

}

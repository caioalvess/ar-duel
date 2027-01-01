// The weapon in your hands, drawn and animated the way DOOM did it.
//
// Two halves. One is `p_pspr.c`: a small machine that walks the state tables
// in arsenal.js — ready, firing, lowering, raising — and runs whatever each
// state does when it is entered. The other is `R_DrawPSprite`: a picture
// placed by its own offsets in a 320x200 space, then mapped onto the screen.
//
// The rule everything here serves: THE BARREL IS ON THE CENTRE LINE. The
// shot goes where the crosshair is, so the gun has to be pointing at it, at
// the hip and down the sights and on every frame of every weapon. The first
// version slid each weapon sideways until its widest frame fitted the
// screen, and the measured result was a shotgun aimed 44 pixels to the
// right of its own crosshair and a super shotgun 17 to the left. Now the
// axis is fixed and it is the wide frames that have to come in.

import {
  DOOM_WEAPONS, DOOM_DEFAULT, FIST, TIC_MS, TRAVEL_TICS, PIXEL_ASPECT,
  WEAPON_TOP, WEAPON_BOTTOM, framesOf, reloadPlan,
} from './arsenal.js';
import { Fist } from './fist.js';
import { PRINT, picture, printed } from './ink.js';
import { Sheet } from './sheet.js';
import { view } from './view.js';

export { DOOM_WEAPONS, DOOM_DEFAULT } from './arsenal.js';

/**
 * An offset that is wrong in the art, corrected here.
 *
 * Every frame of a DOOM animation carries the same pivot, which is what
 * keeps a weapon still while its picture changes. Freedoom's PLSG B does
 * not: its leftoffset is 65 units away from PLSG A's, and stacking the two
 * at one origin shows the gun drawn in the same place inside both. So the
 * number is wrong and the drawing is not. Patched at load rather than in
 * the extracted JSON, which is generated and would lose it.
 */
const OFFSET_FIXES = {
  plsgb0: { left: -115 },
};

// ------------------------------------------------------------- composition

/**
 * How much of a phone held upright a weapon takes.
 *
 * Fitted to the width alone, DOOM's 320 columns leave the gun a sixth of
 * the way up a screen four times deeper than the one it was drawn for, a
 * long way below the crosshair it is supposed to be pointing at. What makes
 * the original composition work is the DISTANCE from the muzzle to the
 * middle of the view, so that is what this restores: the pistol's front
 * sight comes out 71% of the way down the screen, against 67% in DOOM.
 *
 * UPRIGHT_LINES caps it on short, wide screens, where the width would make
 * the gun tall enough to reach the crosshair by itself.
 */
const UPRIGHT_ZOOM = 2.05;
const UPRIGHT_LINES = 253;

/**
 * And lying down: the same picture, down to its last line, and as near the
 * same size as fits.
 *
 * This used to copy DOOM with its status bar up, a view that ends at psprite
 * line 184. The lines below that are where the hands are, and in DOOM the bar
 * is what covers them. There is no bar here. Then it copied DOOM without the
 * bar, which ends at line 200, and that still took the pistol's forearms: two
 * of these pictures go on for ten lines more, and upright shows them.
 *
 * So turning the phone never changes how much of the gun there is. It would
 * like to be as big as it is upright, too, and what stops it is the crosshair:
 * HIP_GAP is the share of the height that is kept clear between the two.
 *
 * As big as it is UPRIGHT is not as big as the screen is short. PHONE is how
 * long a phone is for its width, and is there because the height lies: Safari
 * leaves 280 of the 390 pixels an iPhone is wide, and measuring the gun
 * against those took a quarter off every one of them.
 */
const HIP_GAP = 0.07;
const PHONE = 844 / 390;

// ------------------------------------------------------------------ sights

/**
 * Down the sights: closer, and up.
 *
 * DOOM has no aimed fire, so there is nothing to copy. What a shooter does
 * physically is bring the gun to the eye, and a sprite can do that: grow
 * about the barrel, and rise until the front sight sits just under the
 * crosshair. The scale is whatever that takes for the weapon in hand —
 * these pictures end where the arm does, so a gun has to be big enough to
 * reach the crosshair without its bottom edge lifting off the screen.
 *
 * SIGHT_GAP is the space left under the middle of the lens, as a share of the
 * height, and SIGHT_CLEAR the least it can be in the gun's own pixels, which
 * is what the lower half of the crosshair takes up. ADS_WIDTH is how wide the
 * gun may get against the screen: a chaingun big enough to reach the middle
 * would be all there is to see.
 *
 * ADS_MIN is the least it grows, and only upright. Lying down the gun is
 * already most of the way to the crosshair, and growing any more than it takes
 * to get there pushes the hands off the bottom of the screen.
 */
const SIGHT_GAP = 0.03;
const SIGHT_CLEAR = 4.2;
const ADS_MIN = 1.5;
const ADS_MAX = 2.5;
const ADS_WIDTH = 1.25;

/** How much of a frame's upward kick survives with the gun shouldered. */
const ADS_KICK = 0.45;

/**
 * The flash with the sights up: smaller, and with holes in it.
 *
 * From the hip the fire is well under the crosshair, as it is in DOOM. With
 * the front sight just below it the same sprite lands on whoever you are
 * aiming at, for half of every shot — so it shrinks onto the muzzle and is
 * printed in every other dot, which lets the target show through.
 */
const ADS_FLASH_SIZE = 0.62;
/** The least that kind of fire is pressed down to: still a flame. */
const LIT_MIN = 0.3;

// ------------------------------------------------------------------- sway

/**
 * The bob, from A_WeaponReady:
 *
 *     sx = 1 + bob * cos(128 * leveltime)
 *     sy = WEAPONTOP + bob * |sin(128 * leveltime)|
 *
 * 128 fine angles a tic over a circle of 8192 is one cycle every 64 tics.
 *
 * DOOM's `bob` is how fast you are running. This game cannot see you walk,
 * so it is driven by how fast the phone is swinging — and that is also what
 * aiming is. So there is a dead zone: following somebody across the room
 * leaves the barrel exactly on the crosshair, and only a real swing moves
 * it. It stops the moment you fire, as it does in DOOM.
 */
const BOB_TICS = 64;
const BOB_DEADZONE = 0.7;     // radians a second
const BOB_PER_RAD = 3;
const BOB_MAX = 7;            // DOOM units; the original goes to 16

/**
 * Being loaded: how far the gun dips, as a share of what shows of it, and
 * how long a knock takes to die away. Half leaves enough on screen to see
 * it being handled and takes the barrel well off the crosshair.
 */
const DIP = 0.5;
const KNOCK_MS = 70;

const TRAVEL = WEAPON_BOTTOM - WEAPON_TOP;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const mix = (a, b, t) => a + (b - a) * t;
const unit = (v) => Math.max(0, Math.min(1, v));
const smooth = (t) => t * t * (3 - 2 * t);

export class DoomWeapon {
  /**
   * @param {HTMLCanvasElement} canvas its own layer, above the camera feed
   *   and below the HUD
   * @param {object|null} sfx the game's audio
   */
  constructor(canvas, sfx) {
    this.canvas = canvas;
    this.ctx = new Sheet(canvas);
    this.sfx = sfx;

    this.images = new Map();
    this.offsets = new Map();
    this.key = DOOM_DEFAULT;
    this.spec = DOOM_WEAPONS[DOOM_DEFAULT];
    this.ready = false;
    /** The weapon that was last sent for: in hand, or on its way. */
    this.asked = null;

    /**
     * Which state the psprite is in: 'down' off screen, 'raise' and 'lower'
     * for A_Raise and A_Lower, 'ready' for A_WeaponReady, 'attack' along
     * the firing table, 'windup' on the way into a held shot, 'reload'.
     */
    this.mode = 'down';
    /** When that state began, in the frame clock's milliseconds. */
    this.t0 = 0;
    /** Which entry of the firing table is on screen. */
    this.i = 0;
    this.now = 0;

    /** The muzzle flash: `{ states, t0 }`, or null. */
    this.flash = null;
    /** Reload timings while one is running. */
    this.plan = null;
    this.cueI = 0;
    this.rackI = -1;

    /** The shells went in. The game refills the counter on this. */
    this.onLoad = () => {};

    /** The psprite position, in DOOM units. */
    this.sx = 1;
    this.sy = WEAPON_TOP;
    this.bobAmt = 0;

    /** How far the sights were asked up, and how far the gun really is. */
    this.adsT = 0;
    this.pose = 0;
    this.stowed = 0;

    /** The other hand. */
    this.fist = new Fist();

    this._hand = 1;
    this.resize();
  }

  // ---------------------------------------------------------------- load

  /** Is every picture of it here? */
  has(key) {
    return framesOf(DOOM_WEAPONS[key]).every((name) => this.images.has(name));
  }

  /** Have a weapon's pictures here, and nothing else about it changed. */
  async fetch(key) {
    const spec = DOOM_WEAPONS[key];
    const meta = this.offsets.size
      ? null
      : await fetch('./assets/doom/offsets.json').then((r) => r.json());
    for (const [name, o] of Object.entries(meta || {})) {
      this.offsets.set(name, OFFSET_FIXES[name] ? { ...o, ...OFFSET_FIXES[name] } : o);
    }

    // Only this weapon's pictures. Each is dressed once for every way it can be
    // lit, and drawn from then on. A missing frame draws as nothing.
    const fires = new Set(spec.flash.map((s) => s.frame));
    const burning = spec.flashHasGun ? PRINT.plasma : PRINT.fire;
    await Promise.all(framesOf(spec).map(async (name) => {
      if (this.images.has(name)) return;
      const img = await picture(`./assets/doom/${name}.png`);
      if (!img.width) return;
      this.images.set(name, {
        w: img.width,
        h: img.height,
        mine: printed(img, PRINT.mine),
        ...(fires.has(name)
          ? { fire: printed(img, burning), thin: printed(img, { ...burning, thin: true }) }
          : { lit: printed(img, PRINT.lit) }),
      });
    }));
  }

  /** And the arm's, for a match. */
  async fetchFist() {
    await Promise.all(FIST.states.map(async ({ frame }) => {
      if (this.images.has(frame)) return;
      const img = await picture(`./assets/doom/${frame}.png`);
      if (img.width) this.images.set(frame, { w: img.width, h: img.height, mine: printed(img, PRINT.mine) });
    }));
  }

  async load(pick) {
    const key = DOOM_WEAPONS[pick] ? pick : DOOM_DEFAULT;
    this.asked = key;
    await this.fetch(key);
    // Sent for one weapon and then another before this one was in: the last
    // is the one that comes up. Until its pictures are all here the old one
    // stays in hand, whole. Halfway through a shot it is on a state that the
    // new one's table may not have.
    if (this.asked !== key) return this;
    this.take(key);
    return this;
  }

  /** This one from now on, out of sight. Its pictures have to be here. */
  take(key) {
    this.asked = key;
    this.key = key;
    this.spec = DOOM_WEAPONS[key];

    // When each firing state begins, in milliseconds from the first. One
    // longer than the table, so the last entry is where it ends.
    let at = 0;
    this.starts = [0, ...this.spec.attack.map((s) => (at += s.tics * TIC_MS))];

    this.ready = true;
    this.mode = 'down';
    this.resize();
  }

  // ------------------------------------------------------------ composition

  get hand() {
    return this._hand < 0 ? 'left' : 'right';
  }

  setHand(hand) {
    this._hand = hand === 'left' ? -1 : 1;
    return this.hand;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(view.w * dpr);
    const h = Math.round(view.h * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.ctx.forget();
    }
    this.dpr = dpr;
    /** The crosshair, in canvas pixels from the top. */
    this.mid = view.eye * dpr;
    this.compose(w, h);
  }

  /** A frame's box in psprite space, with the gun at rest. The drawing's own
   *  box: the line printed round it is not part of the gun. */
  box(name) {
    const o = this.offsets.get(name);
    const img = this.images.get(name);
    if (!o || !img) return null;
    return {
      left: 1 - o.left,
      top: WEAPON_TOP - o.top,
      w: img.w,
      h: img.h,
      bottom: WEAPON_TOP - o.top + img.h,
    };
  }

  /** Fit DOOM's space to this screen, and work out where the sights go. */
  compose(w, h) {
    const wide = w > h;
    const across = wide ? Math.max(h, w / PHONE) : w;
    const own = (across / 320) * UPRIGHT_ZOOM * PIXEL_ASPECT;
    // One of DOOM's pixels, top to bottom, on this screen. The crosshair is
    // drawn in these, so it is one size whatever the gun had to come down to.
    this.pixel = wide ? own : Math.min(own, h / UPRIGHT_LINES);
    this.scale(this.pixel, w);
    this.fist.compose(w, h, this.mid, this.pixel);

    this.pin = 200;
    this.travel = TRAVEL;
    this.headroom = WEAPON_BOTTOM;
    this.dip = 0;
    this.sights = { k: 1, top: 0, y: 0 };
    if (!this.ready) return;

    const boxes = framesOf(this.spec)
      .filter((n) => !this.spec.flash.some((f) => f.frame === n))
      .map((n) => [n, this.box(n)])
      .filter(([, b]) => b);
    const rest = this.box(this.spec.ready);
    if (!rest || !boxes.length) return;
    this.restTop = rest.top;

    // The bottom of the screen is the bottom of the ART, whichever way up the
    // phone is: the first of this weapon's frames to run out decides, so no
    // frame can ever show a gap under the gun.
    this.pin = Math.min(...boxes.map(([, b]) => b.bottom));

    const clear = Math.max(h * SIGHT_GAP, SIGHT_CLEAR * this.pixel);
    if (wide) {
      // Nothing to sight down is nothing to leave room for: the chainsaw
      // may stand right up to where the others stop when they are aimed.
      const gap = this.spec.noSights ? clear : Math.max(clear, h * HIP_GAP);
      this.scale(Math.min(this.pixel, (h - this.mid - gap) / (this.pin - rest.top)), w);
    }

    /** How many lines there are from the barrel up to the crosshair. */
    this.headroom = (h - this.mid) / this.uy - (this.pin - rest.top);

    this.dip = DIP * (this.pin - rest.top);

    // Lowered has to mean gone.
    this.travel = Math.max(TRAVEL, this.pin - Math.min(rest.top, ...boxes
      .filter(([n]) => this.spec.idle?.some((s) => s.frame === n))
      .map(([, b]) => b.top)) + 4);

    // The sights. `floor` is the lowest line every frame is sure to cover the
    // way it is drawn: with its kick held down, or as it is for the ones
    // where the gun is being handled, since those start on the way back down.
    // Lying down there is nothing to spare, and what fills the space under
    // the crosshair is the same picture that stood at the hip.
    const floor = wide ? this.pin : Math.min(...boxes.map(([n, b]) => (
      b.bottom + (this.spec.drift?.[n] ? 0 : this.kickOf(b, 1)))));
    const reach = (floor - rest.top) * this.uy;
    const eye = this.mid + clear;
    const k = Math.min(
      Math.max((h - eye) / reach, wide ? 1 : ADS_MIN),
      ADS_MAX,
      Math.max(1.1, (w * ADS_WIDTH) / (rest.w * this.ux)),
    );
    this.sights = { k, top: rest.top, y: Math.max(eye, h - reach * k) };
  }

  /** Set how big the gun is drawn: `uy` canvas pixels to a psprite line. */
  scale(uy, w) {
    this.uy = uy;
    this.ux = uy / PIXEL_ASPECT;
    // A narrow screen sees fewer of DOOM's 320 columns than were drawn for,
    // and by this much. Frames thrown to the side come in by the same.
    this.squeeze = Math.min(1, w / this.ux / 320);
  }

  /**
   * How much of a flash fits between the gun and the crosshair, 1 for all.
   *
   * DOOM's fire stops at the middle of the view, on the line, for the
   * tallest of them. The gun is drawn bigger than that lying down, and fire
   * past the crosshair is fire over whoever is being shot at.
   */
  fitOf(box) {
    const middle = this.pin - (this.canvas.height - this.mid) / this.uy;
    return unit((box.bottom - middle) / box.h);
  }

  /** How far a handled frame moves toward the centre on a narrow screen. */
  shiftOf(name) {
    const d = this.spec.drift?.[name];
    return d ? d * (this.squeeze - 1) : 0;
  }

  /**
   * How far down a frame's kick is held at this much of the sights.
   *
   * At the hip, only by what would take the barrel past the crosshair. In
   * DOOM none of them reaches it, and none does here with the phone upright;
   * lying down the pistol stands close enough under it to.
   */
  kickOf(box, pose) {
    const kick = Math.max(0, this.restTop - box.top);
    return Math.max(kick * (1 - ADS_KICK) * pose, (kick - this.headroom) * (1 - pose));
  }

  /** The top of the barrel, in canvas pixels: where a shot leaves from. */
  get muzzleY() {
    return this.toY(this.restTop + 4 + this.sy - WEAPON_TOP);
  }

  /** Psprite space to canvas pixels, for wherever the gun is being held. */
  toX(x) {
    const k = mix(1, this.sights.k, this.pose);
    return this.canvas.width / 2 + (x - this.spec.axis) * this.ux * k;
  }

  toY(y) {
    const hip = this.canvas.height - (this.pin - y) * this.uy;
    const aimed = this.sights.y + (y - this.sights.top) * this.uy * this.sights.k;
    return mix(hip, aimed, this.pose);
  }

  // ---------------------------------------------------------------- actions

  /** True when nothing stands between the trigger and a shot. */
  get up() {
    return (this.mode === 'ready' || this.mode === 'attack' || this.mode === 'windup') && !this.fist.busy(this.now);
  }

  /** Out of the way, for the other arm. Whatever it was doing it goes on with. */
  punch(now) {
    this.fist.throw(now);
    this.flash = null;
  }

  /** P_BringUpWeapon: from below the screen, sixteen tics. */
  raise(now) {
    this.mode = 'raise';
    this.t0 = now;
    this.flash = null;
    this.plan = null;
    this.sfx?.hush?.('weapon');
    if (this.spec.upSfx) this.sfx?.play?.('up', { channel: 'weapon' });
  }

  /** P_DropWeapon: you died, so it goes away and stays away. */
  lower(now) {
    if (this.mode === 'lower' || this.mode === 'down') return;
    this.mode = 'lower';
    this.t0 = now;
    this.flash = null;
    this.plan = null;
    this.fist.stop();
    // The motor stops. A shot already in the air is heard to its end.
    this.sfx?.hush?.('weapon');
  }

  /**
   * One shot, at `at` on the frame clock.
   *
   * `at` is when the shot was DUE, which on a held trigger is a few
   * milliseconds before the frame that noticed. Starting the animation from
   * there keeps it in step with the cadence instead of a frame behind.
   *
   * `hit` only matters to the chainsaw, which makes one noise in the air
   * and another in somebody. `silent` is for when somebody else is seeing to
   * the noise, all of it: see Game.blank.
   */
  fire(at, hit = true, silent = false) {
    this.silent = silent;
    const { attack, flash, flashRule } = this.spec;
    // Carry on along the table if this is its next firing state — that is
    // the chaingun turning — and otherwise start from the top.
    let i = 0;
    if (this.mode === 'attack') {
      const next = this.i + 1;
      const due = this.t0 + this.starts[next];
      if (attack[next]?.shot && Math.abs(at - due) < TIC_MS / 2) i = next;
    }
    this.mode = 'attack';
    this.i = i;
    this.t0 = at - this.starts[i];

    // Three rules, because DOOM has three: chain them all, the one that goes
    // with the state, or a coin toss. One that charges lights up when it is
    // due to and not when the trigger goes: see `stepAttack`.
    const states = flashRule === 'state' ? [flash[i % flash.length]]
      : flashRule === 'random' ? [flash[Math.floor(Math.random() * flash.length)]]
        : flash;
    this.flash = flash.length && !attack.some((s) => s.flash) ? { states, t0: at } : null;
    if (silent) return;
    this.sfx?.play?.(!hit && this.spec.missSfx ? 'miss' : 'shot', {
      // What goes off is heard to the end, whatever the hands are doing by then.
      channel: this.spec.rings ? 'shot' : 'weapon', voices: this.spec.voices || 1,
    });
  }

  /** Out of the aim, loaded, and back on it in exactly `ms`. */
  startReload(now, ms) {
    this.mode = 'reload';
    this.t0 = now;
    this.flash = null;
    this.plan = reloadPlan(this.spec, ms);
    this.cueI = 0;
    this.rackI = -1;
  }

  /** The game says it is loaded, whatever the animation thinks. */
  endReload() {
    if (this.mode === 'reload') this.settle();
  }

  /** How far up the sights are asked to be, 0 to 1. */
  setAds(t) {
    this.adsT = unit(t || 0);
  }

  cue(name) {
    if (name) this.sfx?.play?.(name, { channel: 'weapon' });
  }

  settle() {
    this.mode = 'ready';
    this.t0 = this.now;
    this.plan = null;
    // The chainsaw's motor, for as long as it is only being held.
    // Eight tics, both idle states, and under the shots: this output stage
    // lifts anything quiet, and a motor as loud as the gunfire is all noise.
    if (this.spec.idleSfx) {
      this.sfx?.loop?.('idle', { channel: 'weapon', seconds: (8 * TIC_MS) / 1000, volume: 0.22 });
    }
  }

  // ---------------------------------------------------------------- frame

  /**
   * One frame of it, on the sheet. What else goes on there comes after this,
   * and `show` is the end of it.
   *
   * @param {number} now the frame clock, in milliseconds
   * @param {object} hold what the player is doing
   * @param {boolean} hold.trigger the trigger is down
   * @param {number} hold.turn how fast the phone is swinging, radians a second
   */
  update(now, { trigger = false, turn = 0 } = {}) {
    const dt = Math.min(0.05, Math.max(0, (now - this.now) / 1000));
    this.now = now;
    this.ctx.begin();
    if (!this.ready) return;

    if (this.mode === 'attack') this.stepAttack(trigger);
    if (this.mode === 'windup' && now - this.t0 >= this.windupMs) this.settle();
    if (this.mode === 'raise' && now - this.t0 >= TRAVEL_TICS * TIC_MS) this.settle();
    if (this.mode === 'lower' && now - this.t0 >= TRAVEL_TICS * TIC_MS) this.mode = 'down';
    if (this.mode === 'reload') this.stepReload();

    if (this.flash) {
      const life = this.flash.states.reduce((n, s) => n + s.tics, 0) * TIC_MS;
      if (now - this.flash.t0 >= life) this.flash = null;
    }

    this.place(dt, Math.abs(turn));
    this.draw();
  }

  /** Put on the screen whatever has been drawn since `update`. */
  show() {
    this.ctx.end(performance.now());
  }

  get windupMs() {
    return this.spec.windup.reduce((n, s) => n + s.tics, 0) * TIC_MS;
  }

  /** P_SetPsprite: move along the table, doing what each state does. */
  stepAttack(trigger) {
    const { attack } = this.spec;
    while (this.now - this.t0 >= this.starts[this.i + 1]) {
      const next = this.i + 1;
      if (next >= attack.length) { this.settle(); return; }
      this.i = next;
      const state = attack[next];
      if (!this.silent) this.cue(state.sound);
      if (state.load) this.onLoad();
      if (state.flash) this.flash = { states: this.spec.flash, t0: this.t0 + this.starts[next] };
      // A_ReFire. With the trigger down this state is never seen: the gun
      // goes straight back to the top of the table.
      if (state.refire && trigger) {
        this.mode = 'windup';
        this.t0 += this.starts[next];
        return;
      }
    }
  }

  stepReload() {
    const t = this.now - this.t0;
    const { cues, rack, end, k } = this.plan;
    while (t >= cues[this.cueI]?.at) this.cue(cues[this.cueI++].sound);
    const states = this.spec.reload.rack || [];
    if (t >= rack && states.length) {
      let at = rack;
      let i = -1;
      while (i + 1 < states.length && t >= at) {
        i++;
        at += states[i].tics * k;
      }
      while (this.rackI < i) this.cue(states[++this.rackI].sound);
    }
    if (t >= end) this.settle();
  }

  /** Are the hands working the gun, rather than pointing it? */
  get busyHands() {
    if (this.fist.busy(this.now)) return true;
    if (this.mode === 'reload' || this.mode === 'raise' || this.mode === 'lower') return true;
    const { stow } = this.spec;
    if (this.mode !== 'attack' || !stow) return false;
    const tics = (this.now - this.t0) / TIC_MS;
    return tics >= stow[0] && tics < stow[1];
  }

  /** How far down the gun is, in DOOM units, `t` into what it is doing. */
  dropAt(t) {
    const along = t / (TRAVEL_TICS * TIC_MS);
    if (this.mode === 'down') return this.travel;
    if (this.mode === 'lower') return this.travel * unit(along);
    if (this.mode === 'raise') return this.travel * unit(1 - along);
    if (this.mode !== 'reload') return 0;

    const { down, up, rack, knocks } = this.plan;
    const share = t < up ? t / down : 1 - (t - up) / (rack - up);
    const shove = knocks.reduce((n, { at, units }) => (
      t >= at ? n + units * Math.exp((at - t) / KNOCK_MS) : n), 0);
    // Never above where it is held: the art ends at the wrist, and a shove
    // past that would show the cut.
    return Math.max(0, this.dip * unit(share) - shove);
  }

  /**
   * How far down takes the picture it is showing off the screen, the line round
   * it and all. By the picture, because the ones with a hand on the pump are
   * twice as tall as the gun at rest; and with the sights up the edge of the
   * screen may be further down the gun than it is at the hip.
   */
  get height() {
    const name = this.frameNow();
    const box = this.box(name);
    if (!box) return 0;
    const edge = this.sights.top + (this.canvas.height - this.sights.y) / (this.uy * this.sights.k);
    return Math.max(this.pin, edge) - box.top + this.images.get(name).mine.pad + 1;
  }

  /** Where the psprite is this frame: travel, sway and the sights. */
  place(dt, turn) {
    const drop = Math.max(this.dropAt(this.now - this.t0),
      this.fist.drop(this.now) * this.height);

    const idle = this.mode === 'ready';
    const want = idle
      ? Math.min(BOB_MAX, Math.max(0, turn - BOB_DEADZONE) * BOB_PER_RAD) * (1 - this.adsT)
      : 0;
    this.bobAmt = mix(this.bobAmt, want, ease(idle ? 6 : 30, dt));
    const a = (this.now / TIC_MS / BOB_TICS) * Math.PI * 2;
    this.sx = 1 + this.bobAmt * Math.cos(a);
    this.sy = WEAPON_TOP + this.bobAmt * Math.abs(Math.sin(a)) + drop;

    // Nobody works a pump with the gun against their cheek. While the hands
    // are busy it comes down to the hip and goes back up after, which is
    // also what keeps a frame 143 units tall from filling a magnified view.
    this.stowed = mix(this.stowed, this.busyHands ? 1 : 0, ease(22, dt));
    this.pose = smooth(this.adsT) * (1 - this.stowed);
  }

  /** The picture this state shows. */
  frameNow() {
    const { spec } = this;
    const t = (this.now - this.t0) / TIC_MS;
    const along = (states, tics) => {
      let left = tics;
      for (const s of states) {
        if (left < s.tics) return s.frame;
        left -= s.tics;
      }
      return states[states.length - 1].frame;
    };
    if (this.mode === 'attack') return spec.attack[this.i].frame;
    if (this.mode === 'windup' && spec.windup.length) return along(spec.windup, t);
    if (this.mode === 'reload' && this.rackI >= 0) return spec.reload.rack[this.rackI].frame;
    if (this.mode === 'ready' && spec.idle) {
      return along(spec.idle, t % spec.idle.reduce((n, s) => n + s.tics, 0));
    }
    return spec.ready;
  }

  // ----------------------------------------------------------------- draw

  draw() {
    const { ctx } = this;
    const { width: w } = this.canvas;
    this.drawBehind?.(ctx);
    if (this.mode === 'down') return;

    // Never smoothed. A DOOM sprite scaled with filtering is a photograph
    // of a sprite; the hard edge is the whole identity.
    ctx.imageSmoothingEnabled = false;
    ctx.save();
    // The mirror for a left-handed grip is about the middle of the screen,
    // which is where the barrel is, so it cannot move the aim.
    if (this._hand < 0) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }

    const name = this.frameNow();
    const box = this.box(name);
    if (box) {
      const sink = this.spec.drift?.[name] ? 0 : this.kickOf(box, this.pose);
      // A_Light1 and A_Light2 raise `extralight`, which lights the gun along
      // with everything else, and it is what sells the fire as light and not
      // as a sticker. Here that is the same frame, a step brighter. The room
      // gets none of it: what the camera sees is left alone.
      this.blit(name, box, { shift: this.shiftOf(name), sink, ink: this.flash ? 'lit' : 'mine' });
      if (this.flash) this.drawFlash(box, sink);
    }
    this.fist.draw(ctx, this, this.now);
    ctx.restore();
  }

  /**
   * R_DrawPSprite: placed by its offsets, on whole pixels.
   *
   * `size` shrinks it toward a point on the barrel at psprite line `about`,
   * which only the flash ever asks for. `ink` is which printing of it.
   */
  blit(name, box, { shift = 0, sink = 0, size = 1, about = 0, ink = 'mine' } = {}) {
    const print = this.images.get(name)[ink];
    const { pad } = print;
    const dx = this.sx - 1 + shift;
    const dy = this.sy - WEAPON_TOP + sink;
    const at = (v, mid) => mid + (v - mid) * size;
    const { axis } = this.spec;
    const x0 = Math.round(this.toX(at(box.left - pad, axis) + dx));
    const x1 = Math.round(this.toX(at(box.left + box.w + pad, axis) + dx));
    const y0 = Math.round(this.toY(at(box.top - pad, about) + dy));
    const y1 = Math.round(this.toY(at(box.top + box.h + pad, about) + dy));
    this.ctx.drawImage(print, x0, y0, x1 - x0, y1 - y0);
  }

  /**
   * The muzzle flash.
   *
   * P_MovePsprites ends by copying the weapon's sx and sy into the flash,
   * so wherever the gun has swayed or kicked to, the fire goes with it. It
   * used to be drawn at a fixed spot here, and came off the barrel whenever
   * the phone was moving — which is to say always.
   */
  drawFlash(gunBox, sink) {
    let left = (this.now - this.flash.t0) / TIC_MS;
    let i = 0;
    while (i < this.flash.states.length - 1 && left >= this.flash.states[i].tics) {
      left -= this.flash.states[i++].tics;
    }
    const name = this.flash.states[i].frame;
    const box = this.box(name);
    if (!box) return;

    if (this.spec.flashHasGun || this.spec.flashWraps) { this.drawLitGun(name, box, gunBox, sink); return; }
    // From the hip it gives way at the tip and keeps its foot on the gun;
    // with the sights up it closes on the muzzle.
    this.blit(name, box, {
      sink,
      size: mix(this.fitOf(box), ADS_FLASH_SIZE, this.pose),
      about: mix(box.bottom, gunBox.top + 6, this.pose),
      ink: this.pose > 0.5 ? 'thin' : 'fire',
    });
  }

  /**
   * Fire that belongs where it was drawn: the lit gun and what comes out of
   * it in one picture, or fire all round the mouth of it.
   *
   * It cannot close on the muzzle like the others, because the gun would
   * shrink with it and show double, or burn inside its own barrel. So the
   * picture is cut along the top of the barrel. Below that it stays exactly
   * over the gun; the fire above it is pressed down until it stops at the
   * crosshair. Left alone it is on screen for as long as the trigger is down,
   * and with the sights up it covered whoever was being shot at completely.
   *
   * That is for the ones that go on firing. The BFG's comes once, to say that
   * it is about to, and is let burn as high as it was drawn.
   */
  drawLitGun(name, box, gunBox, sink) {
    const rows = gunBox.top - box.top;
    const dy = this.sy - WEAPON_TOP + sink;
    const top = this.toY(gunBox.top + dy);
    const line = this.uy * mix(1, this.sights.k, this.pose);
    const room = (top - this.mid) / line;
    const press = this.spec.flashFull ? 1 : Math.max(LIT_MIN, unit(room / rows));

    // One picture dressed twice: fire down to the barrel, gun from there. Or
    // fire all the way, if there is no gun in it.
    const { fire, thin, mine } = this.images.get(name);
    const burning = this.pose > 0.5 ? thin : fire;
    const rest = this.spec.flashHasGun ? mine : burning;
    const { pad } = mine;
    const x0 = Math.round(this.toX(box.left - pad + this.sx - 1));
    const x1 = Math.round(this.toX(box.left + box.w + pad + this.sx - 1));
    const y0 = Math.round(top - (rows + pad) * press * line);
    const y1 = Math.round(top);
    const y2 = Math.round(this.toY(box.bottom + pad + dy));
    const cut = rows + pad;
    this.ctx.drawImage(burning, 0, 0, mine.width, cut, x0, y0, x1 - x0, y1 - y0);
    this.ctx.drawImage(rest, 0, cut, mine.width, mine.height - cut, x0, y1, x1 - x0, y2 - y1);
  }
}

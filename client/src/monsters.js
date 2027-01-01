// DOOM's monsters, standing on your actual floor.
//
// There is no plane detection here and it is worth being plain about that.
// What makes a monster stay put on the carpet while you turn around is the
// gyroscope: the 3D camera copies the device's orientation every frame and
// sits at eye height, so a thing placed at (x, 0, z) is on the floor plane
// and stays there because the floor is wherever gravity says down is. The
// phone knows down far better than any pixel analysis would.
//
// The one assumption is how high you hold it — world.js puts the camera at
// 1.6 m. Hold it lower and the monsters read as slightly further away; the
// floor they stand on is still the real one, because that part comes from
// the accelerometer and not from a guess.
//
// What they do about you is in shared/brains.js. This is what of it can be
// seen and heard. They face you because that is the only thing A_Chase does
// when it can see you, and it is why this needs only the front rotation of
// each sprite instead of all eight: a monster coming for you never shows you
// its side.

import { Color, Mesh, PlaneGeometry, Sprite, Vector3 } from 'three';
import { BESTIARY, UNIT_M } from '/shared/bestiary.js';
import { Brains } from '/shared/brains.js';
import { UNIT_W, cutout, printTexture, shadowMaterial } from './cutouts.js';
import { LINE, PRINT, picture, printed } from './ink.js';
import { Shots } from './shots.js';
import { stage } from './view.js';

/** From here in, what is on its way to you grows by the frame. */
const NEAR_M = 2.2;

/** The dark they come out of. */
const DARK = new Color(LINE);

export class Monsters extends Brains {
  /**
   * @param {object} world   the shared 3D scene and camera
   * @param {object} sfx     the sound bank
   * @param {object} steps   how far you have moved
   */
  constructor(world, sfx, steps) {
    super(steps);
    this.world = world;
    this.sfx = sfx;
    /** What they have thrown. */
    this.shots = new Shots(world, sfx, steps);
    this.shots.onHit = (damage, from) => this.onPlayerHit(damage, from);
    this.textures = this.shots.textures;
    this.ready = false;

    this._v = new Vector3();
    this.blot = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shade = null;
  }

  async load() {
    if (this.ready) return this;
    this.offsets = await fetch('./assets/doom/mon/offsets.json').then((r) => r.json());
    this.shots.offsets = this.offsets;

    const names = new Map(Shots.pictures());
    for (const spec of Object.values(BESTIARY)) {
      for (const list of [spec.walk, spec.attack, spec.pain, spec.death]) {
        for (const [letter] of list) {
          // Walk, attack and pain use rotation 1 — the face-on view, which
          // is the only one a monster walking at you ever shows. Death
          // frames have no rotation at all in the WAD.
          const rot = list === spec.death ? '0' : '1';
          names.set(spec.prefix + letter + rot, PRINT.monster);
        }
      }
    }

    await Promise.all([...names].map(async ([n, dress]) => {
      const img = await picture(`./assets/doom/mon/${n}.png`);
      if (img.width) this.textures.set(n, printTexture(printed(img, dress)));
    }));

    this.shade = shadowMaterial();
    this.ready = true;
    return this;
  }

  // ----------------------------------------- what the brains have to show

  dress(m) {
    m.sprite = new Sprite(cutout(this.textures.get(m.spec.prefix + 'a1')));
    m.sprite.renderOrder = 1;
    m.shadow = new Mesh(this.blot, this.shade);
    m.shadow.renderOrder = 0.5;
    const wide = m.spec.radius * UNIT_M * 1.9;
    m.shadow.scale.set(wide, 1, wide);
    this.world.scene.add(m.shadow, m.sprite);
  }

  take(m) {
    this.world.scene.remove(m.sprite, m.shadow);
    m.sprite.material.dispose();
  }

  /** How much of the portal is still on it, and whether it casts anything. */
  tint(m) {
    const { wash } = m.sprite.material.userData;
    if (m.coming) wash.set(DARK.r, DARK.g, DARK.b, 1.05 - m.coming.t);
    else wash.w = 0;
    m.shadow.visible = !m.coming || m.coming.t > 0.75;
    m.shadow.position.set(m.x, 0.01, m.z);
  }

  say(m, name) {
    this.sfx?.play?.(name);
  }

  /**
   * From where the thing actually is, and whatever it is standing on: a fixed
   * metre off the floor put an imp's fire through its own knees when it was up
   * on a shelf.
   */
  fling(m) {
    this.shots.throw(m.spec.throws, { x: m.x, y: m.y + m.spec.hand, z: m.z });
  }

  dodged() {
    this.shots.onDodge();
  }

  clear() {
    super.clear();
    this.shots.clear();
  }

  update(dt, prey) {
    super.update(dt, prey);
    this.shots.update(dt);
  }

  // -------------------------------------------------------------- drawing

  /** Put the current frame on the sprite, sized and stood on the floor. */
  setFrame(m) {
    super.setFrame(m);
    const name = this.pictureOf(m);
    const tex = this.textures.get(name);
    const off = this.offsets[name];
    if (!tex || !off) return;

    m.sprite.material.map = tex;
    // Three.js centres a Sprite on its position, so the centre goes where the
    // middle of the picture is, which is what puts the feet on the floor.
    m.sprite.position.set(m.x, m.y + m.middle, m.z);
    m.size = m.spec.nearest
      ? Math.min(1, m.sprite.position.distanceTo(this.world.camera.position) / m.spec.nearest) : 1;
    // Two more dots each way than the drawing: the line around it.
    m.sprite.scale.set((off.w + 2) * UNIT_W * m.size, (off.h + 2) * UNIT_M * m.size, 1);
  }

  /** Is it in the picture, near enough to see it coming? */
  inSight(m) {
    const on = this.onScreen(m, this.world.camera);
    return !!on && Math.abs(on.x - stage.w / 2) < stage.w / 2;
  }

  // ------------------------------------------------------------- shooting

  /** Metres from the eye to a monster, along the floor. */
  distanceTo(m, camera) {
    return Math.hypot(m.x - camera.position.x, m.z - camera.position.z);
  }

  /**
   * Where a monster is on screen, in CSS pixels: its middle and half its size
   * each way; and how deep into the picture, in metres. Null when it is
   * behind you.
   *
   * Half as wide as DOOM's own `radius` for the thing, or as its picture if
   * that is wider, so what you can hit is what you can see.
   */
  onScreen(m, camera) {
    const off = this.offsets[m.spec.prefix + 'a1'];
    if (!off) return null;
    const w = stage.w;
    const h = stage.h;
    const eye = this._v.set(m.x, m.y + (off.top - off.h / 2) * UNIT_M, m.z)
      .applyMatrix4(camera.matrixWorldInverse);
    const depth = -eye.z;
    if (depth < 0.15) return null;
    const lens = (h / 2) * camera.projectionMatrix.elements[5];
    const size = lens * m.size;
    return {
      x: w / 2 + (eye.x / depth) * lens,
      y: h / 2 - (eye.y / depth) * lens,
      halfW: (Math.max(m.spec.radius * UNIT_M, (off.w / 2) * UNIT_W) / depth) * size,
      halfH: (((off.h / 2) * UNIT_M) / depth) * size,
      depth,
    };
  }

  /**
   * Whichever monster is down the line of a shot, nearest first.
   *
   * `ox` and `oy` are how far that line is from the middle of the screen,
   * in pixels: zero for the crosshair itself, and a pellet's own deviation
   * for a pellet. A box test and not a raycast — a sprite is a flat card
   * and its mesh has nothing meaningful to intersect — and since the box is
   * the thing's real size at its real distance, something across the room
   * is a harder shot than something in your face without a rule saying so.
   *
   * @param {(m: object) => boolean} [standing] skip one that is already
   *   dead of pellets counted a moment ago
   */
  pick(camera, ox = 0, oy = 0, standing = null) {
    if (!this.ready) return null;
    const px = stage.w / 2 + ox;
    const py = stage.h / 2 + oy;
    let best = null;
    let bestDist = Infinity;
    for (const m of this.live) {
      if (m.state === 'death' || (standing && !standing(m))) continue;
      const dist = this.distanceTo(m, camera);
      if (dist < 0.2 || dist > bestDist) continue;
      const on = this.onScreen(m, camera);
      if (!on) continue;
      // Never smaller than a thumb's tremor, however far away it is.
      if (Math.abs(px - on.x) > Math.max(on.halfW, 12)) continue;
      if (Math.abs(py - on.y) > Math.max(on.halfH, 16)) continue;
      best = m;
      bestDist = dist;
    }
    return best;
  }

  /** Where the middle of one of them is, in the room. */
  middleOf(m) {
    const off = this.offsets[m.spec.prefix + 'a1'];
    return new Vector3(m.x, m.y + (off.top - off.h / 2) * UNIT_M, m.z);
  }

  /**
   * Is there anything about to get to you, or on its way back from it?
   *
   * What is still across the room hardly moves on the screen: it is in the
   * last couple of metres that it does. What has gone past is out of sight,
   * and what has burst stays where it is.
   */
  get coming() {
    const near = ({ left }) => left > 0 && left < NEAR_M;
    return this.shots.live.some((s) => !s.burst && near(s.flight)) || this.live.some((m) => m.back || (m.flight && near(m.flight)));
  }

  /** Every sound this mode needs, as the audio bank wants them. */
  static soundMap() {
    const map = { dsfirxpl: 'dsfirxpl', portal: 'dstelept' };
    for (const spec of Object.values(BESTIARY)) {
      for (const name of Object.values(spec.sfx)) map[name] = name;
    }
    return map;
  }
}

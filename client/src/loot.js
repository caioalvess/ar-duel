// What a wave leaves behind: something for your wounds, and every other time a
// better gun.
//
// In DOOM these lie about and you walk over them. Nobody is going to walk over
// anything in a living room with a phone in front of their face, so they lie
// where the last of the wave fell for as long as it takes to see what they
// are, and come to you.

import { Mesh, PlaneGeometry, Sprite, Vector3 } from 'three';
import { UNIT_M } from './arsenal.js';
import { UNIT_W, cutout, printTexture, shadowMaterial } from './cutouts.js';
import { PRINT, picture, printed } from './ink.js';

/** On the floor, and then on the way, in seconds. */
const LIES_S = 0.75;
const COMES_S = 0.42;
/** Where they come to, from the eye: into the hands, at the foot of the screen. */
const HANDS = [0, -0.75, -1.1];
/** Never drawn as if nearer than this: a shotgun half a metre off is a wall. */
const NEAREST_M = 2.6;
/** They come off whatever dropped them, this fast. */
const HOP = 2.2;
const GRAVITY = 9.8;

export class Loot {
  constructor(world) {
    this.world = world;
    this.pictures = new Map();
    this.live = [];
    this.shade = null;
    this.blot = null;
  }

  /** @param {string[]} files what may be dropped, by where its picture is */
  async load(files) {
    if (!this.blot) {
      this.blot = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      this.shade = shadowMaterial();
    }
    await Promise.all(files.map(async (file) => {
      if (this.pictures.has(file)) return;
      const img = await picture(`./assets/${file}.png`);
      if (img.width) this.pictures.set(file, { tex: printTexture(printed(img, PRINT.mine)), w: img.width + 2, h: img.height + 2 });
    }));
  }

  /**
   * @param {string} file which picture
   * @param {{x: number, y: number, z: number}} at where it falls from
   * @param {number} aside metres to one side of there, for when there are two
   * @param {() => void} taken it has got to you
   */
  drop(file, at, aside, taken) {
    const it = this.pictures.get(file);
    if (!it) { taken(); return; }
    const far = Math.hypot(at.x, at.z) || 1;
    const sprite = new Sprite(cutout(it.tex));
    sprite.renderOrder = 2;
    const shadow = new Mesh(this.blot, this.shade);
    shadow.renderOrder = 0.5;
    shadow.scale.set(it.w * UNIT_W * 1.1, 1, it.w * UNIT_W * 0.5);
    this.world.scene.add(shadow, sprite);
    const from = new Vector3(at.x + (-at.z / far) * aside, Math.max(0.3, at.y), at.z + (at.x / far) * aside);
    this.live.push({ ...it, sprite, shadow, taken, at: from, vy: HOP, t: 0 });
  }

  update(dt) {
    for (const l of this.live) this.step(l, dt);
    this.live = this.live.filter((l) => !l.done);
  }

  step(l, dt) {
    l.t += dt;
    const rest = (l.h / 2) * UNIT_M;
    if (l.t < LIES_S) {
      l.vy -= GRAVITY * dt;
      l.at.y = Math.max(rest, l.at.y + l.vy * dt);
      l.shadow.position.set(l.at.x, 0.01, l.at.z);
    } else {
      l.shadow.visible = false;
      const t = Math.min(1, (l.t - LIES_S) / COMES_S);
      // From wherever it lies to wherever the phone is pointing by now.
      const cam = this.world.camera;
      l.to = (l.to || new Vector3()).set(...HANDS).applyQuaternion(cam.quaternion).add(cam.position);
      l.start ||= l.at.clone();
      l.at.lerpVectors(l.start, l.to, t * t);
      l.at.y += Math.sin(t * Math.PI) * 0.35;
      if (t >= 1) {
        this.take(l);
        l.taken();
        return;
      }
    }
    l.sprite.position.copy(l.at);
    const size = Math.min(1, l.at.distanceTo(this.world.camera.position) / NEAREST_M);
    l.sprite.scale.set(l.w * UNIT_W * size, l.h * UNIT_M * size, 1);
  }

  take(l) {
    l.done = true;
    this.world.scene.remove(l.sprite, l.shadow);
    l.sprite.material.dispose();
  }

  clear() {
    for (const l of this.live) this.take(l);
    this.live.length = 0;
  }
}

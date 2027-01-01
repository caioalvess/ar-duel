// The way in: a hole in the wall of the room, and everything comes through it.
//
// There used to be nothing here. A wave was a handful of monsters that were
// not in the room and then were, spread in front of you, and the only thing
// that told you so was that they were suddenly there. Now they arrive from
// somewhere. You see it open, you see each one step out, and you get to
// shoot at them while they do.
//
// It stands on the floor for the same reason the monsters do: its middle is
// at a height in metres, at a distance in metres, and the gyroscope keeps it
// there while you turn.
//
// Drawn twice, from one recipe: once on the graphics chip for the match, and
// once dot by dot for the menu, where it is ninety dots tall and stands
// behind the word "Invasão".

import { DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { UNIT_M } from './arsenal.js';
import { BAYER, dither, unitRgb } from './ink.js';

/** Half its width and half its height, in metres. */
const RX = 0.8;
const RY = 1.14;
/** Room round the edge for what it spits out. */
const MARGIN = 1.6;

const OPEN_S = 0.7;
const CLOSE_S = 0.4;

/** What it burns in, from the rim to the dark in the middle. */
const RAMP = ['#fff1c6', '#ffd38d', '#f5ab69', '#ff6b7a', '#e03b67', '#a62461', '#6d1a57', '#33205f'];
/** The heat just outside the rim, which is one of those. */
const HALO = 3;
/** What is thrown off it, and which of those colours each one is. */
const SPARKS = 14;
const SPARK_INK = [0, 1, 3];

/**
 * Which of those colours one dot of it is, or -1 for none.
 *
 * `x` and `y` are how far the dot is from the middle, in radii, so the rim is
 * at one. From outside in: a rim of light that never keeps still, a band of
 * orange, and then fire being wound down into the dark. The middle is left
 * dark on purpose, because that is where the next one appears.
 *
 * The shader below is this same function. Change one and change the other.
 */
function inkAt(x, y, cut, t) {
  const r = Math.hypot(x, y);
  const a = Math.atan2(y, x);
  const rim = 1 + 0.035 * Math.sin(a * 5 + t * 2.4) + 0.03 * Math.sin(a * 8 - t * 3.1);
  if (r >= rim) return r < rim + 0.13 && cut > (r - rim) * 9 - 0.5 ? HALO : -1;
  if (r > rim * 0.9) return 0;
  if (r > rim * 0.8) return 1;
  const arms = Math.sin(a * 2 + r * 9 - t * 3) * 0.9 + Math.sin(a * 3 - r * 6 + t * 2) * 0.5;
  const at = 2.1 + (1 - r) * 4.6 + arms + cut * 1.1;
  return Math.max(0, Math.min(RAMP.length - 1, Math.floor(at + 0.5)));
}

/** Where a spark is, in radii, and whether it is still alight. */
function sparkAt(i, t) {
  const k = (t * 0.35 + i * 0.618) % 1;
  const out = 1 + k * 0.62;
  return { x: Math.cos(i * 2.4) * out, y: Math.sin(i * 2.4) * out - k * 0.12, lit: k < 0.8 };
}

const FRAGMENT = `
precision highp float;
varying vec2 at;
uniform float time;
uniform float open;
uniform vec2 radius;   // in cells
uniform vec3 ramp[${RAMP.length}];
uniform float bayer[64];

void main() {
  // It opens from a slit: full height first, then the width.
  vec2 full = radius * vec2(max(0.02, open), min(1.0, 0.35 + open * 0.65));
  // Down is positive, as it is on a page.
  vec2 cell = floor(at * vec2(1.0, -1.0) * radius * ${MARGIN.toFixed(2)});
  vec2 p = (cell + 0.5) / full;
  float cut = bayer[int(mod(cell.y, 8.0)) * 8 + int(mod(cell.x, 8.0))] - 0.5;
  float r = length(p);
  float a = atan(p.y, p.x);
  float rim = 1.0 + 0.035 * sin(a * 5.0 + time * 2.4) + 0.03 * sin(a * 8.0 - time * 3.1);
  int ink = -1;
  if (r >= rim) {
    if (r < rim + 0.13 && cut > (r - rim) * 9.0 - 0.5) ink = ${HALO};
    for (int i = 0; i < ${SPARKS}; i++) {
      float n = float(i);
      float k = fract(time * 0.35 + n * 0.618);
      vec2 spark = vec2(cos(n * 2.4), sin(n * 2.4)) * (1.0 + k * 0.62) - vec2(0.0, k * 0.12);
      vec2 off = cell - floor(spark * full);
      float side = i % 4 == 0 ? 2.0 : 1.0;
      if (k < 0.8 && off.x >= 0.0 && off.y >= 0.0 && off.x < side && off.y < side) {
        ink = i % 3 == 0 ? ${SPARK_INK[0]} : i % 3 == 1 ? ${SPARK_INK[1]} : ${SPARK_INK[2]};
      }
    }
    if (ink < 0) discard;
  } else if (r > rim * 0.9) {
    ink = 0;
  } else if (r > rim * 0.8) {
    ink = 1;
  } else {
    float arms = sin(a * 2.0 + r * 9.0 - time * 3.0) * 0.9 + sin(a * 3.0 - r * 6.0 + time * 2.0) * 0.5;
    ink = int(clamp(floor(2.1 + (1.0 - r) * 4.6 + arms + cut * 1.1 + 0.5), 0.0, ${(RAMP.length - 1).toFixed(1)}));
  }
  gl_FragColor = vec4(ramp[ink], 1.0);
}`;

const VERTEX = `
varying vec2 at;
void main() {
  at = position.xy * 2.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Overshoots and settles, the way something torn open would. */
const burst = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export class Portals {
  constructor(world, sfx) {
    this.world = world;
    this.sfx = sfx;
    this.gates = [];
    this.plane = new PlaneGeometry(1, 1);
    this.inks = {
      ramp: { value: RAMP.map((hex) => new Vector3(...unitRgb(hex))) },
      bayer: { value: BAYER },
    };
  }

  /**
   * Tear one open.
   *
   * @param {number} bearing radians, clockwise, like everything that arrives
   * @param {number} dist    metres
   * @param {boolean} [quiet] nothing is coming out of it yet
   */
  open(bearing, dist, quiet = false) {
    const cells = [RX / UNIT_M, RY / UNIT_M];
    const material = new ShaderMaterial({
      uniforms: { ...this.inks, time: { value: 0 }, open: { value: 0 }, radius: { value: cells } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
    });
    const mesh = new Mesh(this.plane, material);
    mesh.scale.set(RX * 2 * MARGIN, RY * 2 * MARGIN, 1);
    mesh.position.set(Math.sin(bearing) * dist, RY + 0.02, -Math.cos(bearing) * dist);
    // Square on to whoever is standing in the middle of the room.
    mesh.rotation.y = -bearing;
    mesh.renderOrder = 0;
    this.world.scene.add(mesh);
    const gate = { mesh, bearing, dist, x: mesh.position.x, z: mesh.position.z, y: mesh.position.y, t: 0, open: 0, closing: 0 };
    this.gates.push(gate);
    if (!quiet) this.sfx?.play?.('portal', { channel: 'portal' });
    return gate;
  }

  /** Somewhere else with it, for as long as nobody has settled on a place. */
  move(gate, bearing) {
    const { mesh, dist } = gate;
    gate.bearing = bearing;
    gate.x = mesh.position.x = Math.sin(bearing) * dist;
    gate.z = mesh.position.z = -Math.cos(bearing) * dist;
    mesh.rotation.y = -bearing;
  }

  /** Is it wide enough yet for something to come through? */
  ready(gate) {
    return gate.t >= OPEN_S * 0.75 && !gate.closing;
  }

  close(gate) {
    if (gate && !gate.closing) gate.closing = 1e-6;
  }

  update(dt) {
    for (const g of this.gates) {
      g.t += dt;
      if (g.closing) g.closing += dt;
      const shut = g.closing ? Math.min(1, g.closing / CLOSE_S) : 0;
      g.open = Math.max(0, burst(Math.min(1, g.t / OPEN_S)) * (1 - shut * shut));
      g.mesh.material.uniforms.time.value = g.t;
      g.mesh.material.uniforms.open.value = g.open;
    }
    this.gates = this.gates.filter((g) => {
      if (g.closing < CLOSE_S) return true;
      this.drop(g);
      return false;
    });
  }

  drop(gate) {
    this.world.scene.remove(gate.mesh);
    gate.mesh.material.dispose();
  }

  /** Gone, with no more ado. */
  remove(gate) {
    if (!this.gates.includes(gate)) return;
    this.drop(gate);
    this.gates = this.gates.filter((g) => g !== gate);
  }

  clear() {
    for (const g of this.gates) this.drop(g);
    this.gates.length = 0;
  }
}

const BYTES = RAMP.map((hex) => unitRgb(hex).map((v) => Math.round(v * 255)));

/** The same thing on a small canvas, in dots. */
export function drawPortal(ctx, cx, cy, rx, ry, t) {
  const x0 = Math.max(0, Math.floor(cx - rx * MARGIN));
  const y0 = Math.max(0, Math.floor(cy - ry * MARGIN));
  const w = Math.min(ctx.canvas.width, Math.ceil(cx + rx * MARGIN)) - x0;
  const h = Math.min(ctx.canvas.height, Math.ceil(cy + ry * MARGIN)) - y0;
  if (w <= 0 || h <= 0) return;
  const image = ctx.getImageData(x0, y0, w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = inkAt((x0 + i + 0.5 - cx) / rx, (y0 + j + 0.5 - cy) / ry, dither(x0 + i, y0 + j) - 0.5, t);
      if (k < 0) continue;
      const at = (j * w + i) * 4;
      [image.data[at], image.data[at + 1], image.data[at + 2]] = BYTES[k];
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, x0, y0);
  for (let i = 0; i < SPARKS; i++) {
    const { x, y, lit } = sparkAt(i, t);
    if (!lit) continue;
    ctx.fillStyle = RAMP[SPARK_INK[i % 3]];
    const side = i % 4 ? 1 : 2;
    ctx.fillRect(Math.floor(cx + x * rx), Math.floor(cy + y * ry), side, side);
  }
}

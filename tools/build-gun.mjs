// Turn the Poly Haven "service_pistol" download into the single .glb the game
// ships. Run it again whenever the source or the texture budget changes:
//
//   node tools/build-gun.mjs
//
// Three things have to happen and none of them are cosmetic.
//
// 1. The download contains TWO pistols. Poly Haven ships a colour variant,
//    "_b", parked 15 cm above the first one. Loading the file as-is renders
//    both, and the second one hangs in the air beside the player's hand.
// 2. It also contains a loose magazine and a loose cartridge, laid out for a
//    product shot. Neither belongs in a first-person view.
// 3. The textures are 1k JPEGs totalling 2.2 MB. The client already carries a
//    5.5 MB vision model over a phone connection, so they are resized to 512
//    first (tools/shrink-gun-textures.py) and embedded here.
//
// Dropping the unused half also lets the vertex buffer be rebuilt with only
// the accessors that survive, which is where most of the .bin saving comes
// from.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'assets-src', 'service_pistol');
const OUT = join(ROOT, 'client', 'assets', 'pistol.glb');

/** The parts of the gun that stay. Everything else is dropped by name. */
const KEEP = [
  'service_pistol_pistol_a',
  'service_pistol_slide_a',
  'service_pistol_hammer_a',
  'service_pistol_trigger_a',
  'service_pistol_magazine_empty',
];

/** Resized textures, by the URI the glTF refers to. */
const TEXTURES = {
  'textures/service_pistol_diff_1k.jpg': 'textures/diff_512.jpg',
  'textures/service_pistol_arm_1k.jpg': 'textures/arm_512.jpg',
  'textures/service_pistol_nor_gl_1k.jpg': 'textures/nor_gl_512.jpg',
};

/**
 * Which magazine, and where it belongs.
 *
 * The download has two. The "loaded" one models the whole cartridge stack
 * and costs 9,094 triangles — 55% of the entire gun — for geometry that
 * lives inside the grip and is never visible. The "empty" one is 1,894 and
 * its bounding box matches to within 1.4 mm (the loaded one's top round
 * protrudes above the feed lips, which is the whole difference). It is also
 * the more truthful of the two: the reload animation plays when you have
 * just fired the magazine dry.
 *
 * The source parks it 10 cm to -X of the grip, beside the gun rather than in
 * it, because the download is laid out as a product shot. Seating it is what
 * makes the reload animation possible at all: the mag has to start home so it
 * has somewhere to drop out of and return to.
 */
const MAGAZINE = 'service_pistol_magazine_empty';
const MAGAZINE_SEATED = [0, 0, 0];

const gltf = JSON.parse(readFileSync(join(SRC, 'service_pistol_1k.gltf'), 'utf8'));
const bin = readFileSync(join(SRC, gltf.buffers[0].uri));

// ---------------------------------------------------------------- prune

const keepNodeIdx = [];
for (const [i, n] of gltf.nodes.entries()) if (KEEP.includes(n.name)) keepNodeIdx.push(i);
if (keepNodeIdx.length !== KEEP.length) {
  throw new Error(
    `expected ${KEEP.length} parts, matched ${keepNodeIdx.length} - did the source change?`,
  );
}

// Walk node -> mesh -> accessor -> bufferView, keeping only what is reachable.
const keepMesh = new Map();   // old index -> new index
const keepAcc = new Map();
const keepView = new Map();

const takeAccessor = (old) => {
  if (old === undefined) return undefined;
  if (keepAcc.has(old)) return keepAcc.get(old);
  const idx = keepAcc.size;
  keepAcc.set(old, idx);
  const bv = gltf.accessors[old].bufferView;
  if (bv !== undefined && !keepView.has(bv)) keepView.set(bv, keepView.size);
  return idx;
};

const newNodes = [];
for (const i of keepNodeIdx) {
  const src = gltf.nodes[i];
  const node = { name: src.name };
  for (const k of ['translation', 'rotation', 'scale']) if (src[k]) node[k] = src[k];
  if (src.name === MAGAZINE) node.translation = MAGAZINE_SEATED;
  if (src.mesh !== undefined) {
    if (!keepMesh.has(src.mesh)) keepMesh.set(src.mesh, keepMesh.size);
    node.mesh = keepMesh.get(src.mesh);
  }
  newNodes.push(node);
}

const newMeshes = [];
for (const [oldIdx] of [...keepMesh.entries()].sort((a, b) => a[1] - b[1])) {
  const m = gltf.meshes[oldIdx];
  newMeshes.push({
    name: m.name,
    primitives: m.primitives.map((p) => {
      const attributes = {};
      for (const [k, v] of Object.entries(p.attributes)) attributes[k] = takeAccessor(v);
      const out = { attributes, material: p.material };
      if (p.indices !== undefined) out.indices = takeAccessor(p.indices);
      if (p.mode !== undefined) out.mode = p.mode;
      return out;
    }),
  });
}

// ---------------------------------------------------------------- repack

const chunks = [];
let offset = 0;
const pad4 = (n) => (n + 3) & ~3;
const push = (buf) => {
  const at = offset;
  chunks.push(buf);
  offset += buf.length;
  const pad = pad4(offset) - offset;
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  return at;
};

const newViews = [];
for (const [oldIdx] of [...keepView.entries()].sort((a, b) => a[1] - b[1])) {
  const v = gltf.bufferViews[oldIdx];
  const start = v.byteOffset || 0;
  const at = push(bin.subarray(start, start + v.byteLength));
  const out = { buffer: 0, byteOffset: at, byteLength: v.byteLength };
  if (v.byteStride !== undefined) out.byteStride = v.byteStride;
  if (v.target !== undefined) out.target = v.target;
  newViews.push(out);
}

const newAccessors = [];
for (const [oldIdx] of [...keepAcc.entries()].sort((a, b) => a[1] - b[1])) {
  const a = { ...gltf.accessors[oldIdx] };
  if (a.bufferView !== undefined) a.bufferView = keepView.get(a.bufferView);
  newAccessors.push(a);
}

// Images move into the buffer too, so the result is one self-contained file.
const newImages = [];
for (const img of gltf.images) {
  const swap = TEXTURES[img.uri];
  if (!swap) throw new Error(`no resized texture mapped for ${img.uri}`);
  const path = join(SRC, swap);
  if (!existsSync(path)) throw new Error(`missing ${path} - run the resize step first`);
  const bytes = readFileSync(path);
  const at = push(bytes);
  newViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length });
  newImages.push({ mimeType: 'image/jpeg', bufferView: newViews.length - 1, name: swap });
}

// ---------------------------------------------------------------- material

const mat = structuredClone(gltf.materials[0]);
// The third map is an ARM pack: ambient occlusion in red, roughness in green,
// metalness in blue. The source declares it only as metallicRoughness, so the
// occlusion channel is downloaded and then ignored. Pointing occlusionTexture
// at the same texture costs no extra bytes and brings back the contact shading
// in the slide serrations and around the trigger guard, which is most of what
// gives a close-up object its sense of depth.
mat.occlusionTexture = { index: 2 };
// Single-sided: a solid object does not need back faces, and dropping them
// halves the fragment work on a phone GPU for no visible difference.
mat.doubleSided = false;

// The download lies along +X: muzzle at +X, hammer at -X, slide on top. The
// game's weapon rig assumes a model whose barrel points down -Z, like a
// camera looks down -Z. Rather than carry a correction term through every
// placement calculation in weapon.js, the rotation is baked in here, under a
// root node, so the asset arrives already pointing the right way and its
// bounding box reads as (thickness, height, length) the way the layout code
// expects.
//
// Quarter turn about Y: it sends +X to -Z and leaves the gun's own up axis
// alone, which matters because the magazine still has to drop along -Y.
const ROOT_ROTATION = [0, Math.SQRT1_2, 0, Math.SQRT1_2];

const partCount = newNodes.length;
newNodes.push({
  name: 'pistol',
  rotation: ROOT_ROTATION,
  children: Array.from({ length: partCount }, (_, i) => i),
});

const json = {
  asset: { version: '2.0', generator: 'pxl-duel build-gun' },
  scene: 0,
  scenes: [{ name: 'Scene', nodes: [newNodes.length - 1] }],
  nodes: newNodes,
  meshes: newMeshes,
  accessors: newAccessors,
  bufferViews: newViews,
  buffers: [{ byteLength: offset }],
  materials: [mat],
  textures: gltf.textures,
  samplers: gltf.samplers,
  images: newImages,
};

// ---------------------------------------------------------------- write GLB

const binChunk = Buffer.concat(chunks);
const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
const jsonPad = Buffer.alloc(pad4(jsonBytes.length) - jsonBytes.length, 0x20);  // spaces
const jsonChunk = Buffer.concat([jsonBytes, jsonPad]);

const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;

const header = Buffer.alloc(12);
header.write('glTF', 0, 'ascii');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);

const jsonHead = Buffer.alloc(8);
jsonHead.writeUInt32LE(jsonChunk.length, 0);
jsonHead.write('JSON', 4, 'ascii');

const binHead = Buffer.alloc(8);
binHead.writeUInt32LE(binChunk.length, 0);
binHead.write('BIN', 4, 'ascii');   // the 4th byte stays 0, as the spec wants

writeFileSync(OUT, Buffer.concat([header, jsonHead, jsonChunk, binHead, binChunk]));

const tris = newMeshes.reduce(
  (n, m) => n + m.primitives.reduce(
    (k, p) => k + (p.indices !== undefined ? newAccessors[p.indices].count / 3 : 0), 0),
  0,
);

console.log(OUT);
console.log(`  parts     ${newNodes.slice(0, -1).map((n) => n.name.replace('service_pistol_', '')).join(', ')}`);
console.log(`  triangles ${tris}`);
console.log(`  geometry  ${(binChunk.length / 1024).toFixed(0)} KB (source bin was ${(bin.length / 1024).toFixed(0)} KB)`);
console.log(`  total     ${(total / 1024).toFixed(0)} KB`);

// Shrink the textures inside a .glb, leaving everything else untouched.
//
//   node tools/shrink-glb.mjs in.glb out.glb [maxPx=512] [quality=88] [clipRe]
//
// clipRe keeps only the animations whose name matches, and drops the rest
// with the accessors and bufferViews only they referenced. An arm rig that
// ships a reload for twenty-four different weapons is mostly keyframes for
// weapons this game does not have.
//
// Asset packs are authored for desktop and ship 2048px PNGs; the first-person
// arms here are 9 MB of file for 13,704 triangles, and 8.6 MB of that is three
// textures. On a phone, over a connection already carrying a 5.8 MB vision
// model, that is the whole budget spent on something drawn a few hundred
// pixels tall.
//
// Resizing is done by Pillow through a short Python call rather than in JS,
// because there is no image codec in Node and the alternative is dragging in
// a native dependency for three files.
//
// Only fully opaque materials are safe to move to JPEG; the caller checks
// that, and this script refuses images it cannot identify.

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [, , input, output, maxPxArg, qualityArg, clipRe] = process.argv;
if (!input || !output) {
  console.error('uso: node tools/shrink-glb.mjs entrada.glb saida.glb [px] [qualidade]');
  process.exit(1);
}
const maxPx = Number(maxPxArg || 512);
const quality = Number(qualityArg || 88);

const pad4 = (n) => (n + 3) & ~3;

// ---------------------------------------------------------------- read

const src = readFileSync(input);
if (src.subarray(0, 4).toString() !== 'glTF') throw new Error(`${input} is not a GLB`);
const jsonLen = src.readUInt32LE(12);
const json = JSON.parse(src.subarray(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;
const bin = src.subarray(binStart, binStart + src.readUInt32LE(20 + jsonLen));

// Snapshotted, because pruning rewrites json.bufferViews and the repack
// still has to read the original bytes by their original index.
const sourceViews = json.bufferViews.slice();

const viewBytes = (i) => {
  const v = sourceViews[i];
  const at = v.byteOffset || 0;
  return bin.subarray(at, at + v.byteLength);
};

// ---------------------------------------------------------------- resize

const work = mkdtempSync(join(tmpdir(), 'glbtex-'));
const replaced = new Map();   // bufferView index -> new bytes
let before = 0;
let after = 0;

try {
  for (const [i, img] of (json.images || []).entries()) {
    if (img.bufferView === undefined) continue;
    const bytes = viewBytes(img.bufferView);
    const ext = img.mimeType === 'image/jpeg' ? 'jpg' : 'png';
    const from = join(work, `t${i}.${ext}`);
    const to = join(work, `t${i}.out.jpg`);
    writeFileSync(from, bytes);

    const report = execFileSync('python', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
k = min(1.0, ${maxPx} / max(w, h))
if k < 1.0:
    im = im.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
im.save(sys.argv[2], 'JPEG', quality=${quality}, optimize=True)
print(f'{w}x{h}')
`, from, to], { encoding: 'utf8' }).trim();

    const out = readFileSync(to);
    replaced.set(img.bufferView, out);
    img.mimeType = 'image/jpeg';
    before += bytes.length;
    after += out.length;
    console.log(`  imagem ${i}: ${report} ${(bytes.length / 1024).toFixed(0)} KB -> ${maxPx}px ${(out.length / 1024).toFixed(0)} KB`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

// ---------------------------------------------------------------- clips

if (clipRe && json.animations) {
  const keep = new RegExp(clipRe, 'i');
  const before = json.animations.length;
  json.animations = json.animations.filter((a) => keep.test(a.name || ''));
  console.log(`  clipes: ${before} -> ${json.animations.length} (${json.animations.map((a) => a.name).join(', ')})`);

  // Accessors referenced only by the clips that just went away are now dead
  // weight; so are the bufferViews only those accessors pointed at. Walking
  // what is still reachable is the only safe way to drop them, since an
  // accessor can be shared between a clip and a mesh.
  const liveAcc = new Set();
  for (const a of json.animations) {
    for (const s of a.samplers) { liveAcc.add(s.input); liveAcc.add(s.output); }
  }
  for (const m of json.meshes || []) {
    for (const p of m.primitives) {
      if (p.indices !== undefined) liveAcc.add(p.indices);
      for (const v of Object.values(p.attributes)) liveAcc.add(v);
      for (const t of p.targets || []) for (const v of Object.values(t)) liveAcc.add(v);
    }
  }
  for (const sk of json.skins || []) if (sk.inverseBindMatrices !== undefined) liveAcc.add(sk.inverseBindMatrices);

  const accMap = new Map();
  const newAcc = [];
  json.accessors.forEach((acc, i) => {
    if (!liveAcc.has(i)) return;
    accMap.set(i, newAcc.length);
    newAcc.push(acc);
  });
  const remap = (i) => accMap.get(i);
  for (const a of json.animations) for (const s of a.samplers) { s.input = remap(s.input); s.output = remap(s.output); }
  for (const m of json.meshes || []) {
    for (const p of m.primitives) {
      if (p.indices !== undefined) p.indices = remap(p.indices);
      for (const k of Object.keys(p.attributes)) p.attributes[k] = remap(p.attributes[k]);
      for (const t of p.targets || []) for (const k of Object.keys(t)) t[k] = remap(t[k]);
    }
  }
  for (const sk of json.skins || []) if (sk.inverseBindMatrices !== undefined) sk.inverseBindMatrices = remap(sk.inverseBindMatrices);
  json.accessors = newAcc;

  const liveViews = new Set();
  for (const a of json.accessors) if (a.bufferView !== undefined) liveViews.add(a.bufferView);
  for (const im of json.images || []) if (im.bufferView !== undefined) liveViews.add(im.bufferView);
  const viewMap = new Map();
  const newViews = [];
  json.bufferViews.forEach((v, i) => {
    if (!liveViews.has(i)) return;
    viewMap.set(i, newViews.length);
    newViews.push({ ...v, __from: i });
  });
  for (const a of json.accessors) if (a.bufferView !== undefined) a.bufferView = viewMap.get(a.bufferView);
  for (const im of json.images || []) if (im.bufferView !== undefined) im.bufferView = viewMap.get(im.bufferView);
  const remapped = new Map();
  for (const [i, bytes] of replaced) if (viewMap.has(i)) remapped.set(viewMap.get(i), bytes);
  replaced.clear();
  for (const [k, v] of remapped) replaced.set(k, v);
  json.bufferViews = newViews;
}

if (!replaced.size && !clipRe) {
  console.log('nada para reduzir');
  process.exit(0);
}

// ---------------------------------------------------------------- repack

const chunks = [];
let offset = 0;
const push = (buf) => {
  const at = offset;
  chunks.push(buf);
  offset += buf.length;
  const pad = pad4(offset) - offset;
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  return at;
};

// Every bufferView is rewritten in order, so offsets stay valid whether or
// not the view's bytes changed. Rebuilding is cheaper than trying to patch
// offsets in place and far harder to get subtly wrong.
json.bufferViews = json.bufferViews.map((v, i) => {
  const bytes = replaced.get(i) || viewBytes(v.__from !== undefined ? v.__from : i);
  const at = push(bytes);
  const out = { buffer: 0, byteOffset: at, byteLength: bytes.length };
  if (v.byteStride !== undefined) out.byteStride = v.byteStride;
  if (v.target !== undefined) out.target = v.target;
  return out;
});

const binChunk = Buffer.concat(chunks);
json.buffers = [{ byteLength: binChunk.length }];

const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
const jsonPad = Buffer.alloc(pad4(jsonBytes.length) - jsonBytes.length, 0x20);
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
binHead.write('BIN', 4, 'ascii');

writeFileSync(output, Buffer.concat([header, jsonHead, jsonChunk, binHead, binChunk]));
console.log(`texturas ${(before / 1024 / 1024).toFixed(2)} -> ${(after / 1024 / 1024).toFixed(2)} MB`);
console.log(`${output}: ${(src.length / 1024 / 1024).toFixed(2)} -> ${(total / 1024 / 1024).toFixed(2)} MB`);

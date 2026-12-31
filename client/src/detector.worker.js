// Body tracking, off the main thread.
//
// Nobody wears or carries anything: the camera finds a human body and that is
// the target. The render loop must never wait for this, so the page hands over
// an ImageBitmap (a transferable GPU handle) and gets bodies back whenever the
// model is done.
//
// PoseLandmarker rather than ObjectDetector, and the reason is measured, not
// assumed: same machine, same input, same delegate, pose_landmarker_lite runs
// at 4.0 ms against EfficientDet-Lite0's 13.7 ms on GPU — 3.4x faster — and
// the file is smaller (5.5 MB against 7.25 MB). It returns 33 points of the
// body instead of a rectangle, which is what lets the hit region follow the
// person's real shape instead of a box with empty corners.
//
// Classic worker on purpose: MediaPipe loads its WebAssembly with
// importScripts, which does not exist inside a module worker and fails there
// with "ModuleFactory not set".

importScripts('../vendor/mp/vision_bundle.js');

const here = self.location.href;
let landmarker = null;
/** How many bodies to look for at once. See PeopleTracker.expect. */
let poses = 1;
let ready = false;
let busy = false;
let lastStamp = 0;
let backend = '?';

// The WebGL delegate cannot run a quantised graph, so a float16 model is the
// only one that actually reaches the GPU. CPU is the fallback, not the plan.
const PLANS = [
  { delegate: 'GPU', name: 'pose/GPU' },
  { delegate: 'CPU', name: 'pose/CPU' },
];

async function boot() {
  const fileset = await Vision.FilesetResolver.forVisionTasks(
    new URL('../vendor/mp/wasm', here).href,
  );

  let lastError = null;
  let set = poses;
  for (const plan of PLANS) {
    try {
      landmarker = await Vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: new URL('../vendor/mp/pose-lite.task', here).href,
          delegate: plan.delegate,
        },
        // Handed over, or it picks one by the browser's name: on an iPhone it
        // trusts nobody but Safari, and for Chrome, Firefox and Google it goes
        // looking for a `document`, which a worker does not have.
        canvas: new OffscreenCanvas(1, 1),
        runningMode: 'VIDEO',
        numPoses: set,
        // Low on purpose. Someone half out of frame, or turned away, is still
        // a target; tightening these is how detection gets broken.
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
        outputSegmentationMasks: false,
      });
      backend = plan.name;
      break;
    } catch (e) {
      lastError = e;
      landmarker = null;
    }
  }
  if (!landmarker) throw lastError || new Error('no backend available');

  // Whoever turned up while it was loading.
  while (set !== poses) {
    set = poses;
    await landmarker.setOptions({ numPoses: set });
  }
  rehearse();
  ready = true;
  self.postMessage({ type: 'ready', backend });
}

/**
 * Somebody standing there, in the fewest strokes the model still takes for a
 * person. On a square of 256: the ink, how thick, and where the stroke goes.
 */
const SOMEBODY = [
  ['#2b3350', 17, 118, 142, 114, 186, 113, 226],  // legs
  ['#2b3350', 17, 138, 142, 142, 186, 143, 226],
  ['#d9a27e', 9, 102, 78, 90, 112, 92, 142],      // arms
  ['#d9a27e', 9, 154, 78, 166, 112, 164, 142],
  ['#8c2f39', 13, 105, 74, 97, 98],               // a shirt
  ['#8c2f39', 13, 151, 74, 159, 98],
  ['#8c2f39', 40, 128, 88, 128, 127],
  ['#d9a27e', 27, 128, 40, 128, 46],              // a face
  ['#d9a27e', 11, 128, 56, 128, 66],
  ['#33241c', 20, 123, 30, 133, 30],
  ['#222222', 4, 122.6, 41, 122.7, 41],
  ['#222222', 4, 133.4, 41, 133.5, 41],
  ['#9b3d3d', 2, 123.5, 52, 132.5, 52],
];

/**
 * A look at somebody, and one at nobody, before saying it is ready.
 *
 * Loading is not the slow part: the graphics chip only prepares the model
 * when it is first used. On an iPhone that had never opened the game that
 * took eighteen seconds, and they were the first eighteen of a match, spent
 * firing at somebody who could not be hit and who could hit back.
 *
 * Somebody first, because one half of the model finds a body and the other,
 * which measures it, is left alone until there is one. Nobody after, so that
 * it does not go into the match looking for the drawing.
 */
function rehearse() {
  try {
    const c = new OffscreenCanvas(256, 256);
    const ctx = c.getContext('2d', { alpha: false });
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const strokes of [SOMEBODY, []]) {
      ctx.fillStyle = '#b9b2a4';
      ctx.fillRect(0, 0, 256, 256);
      for (const [ink, thick, ...path] of strokes) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = thick;
        ctx.beginPath();
        for (let i = 0; i < path.length; i += 2) ctx.lineTo(path[i], path[i + 1]);
        ctx.stroke();
      }
      const picture = c.transferToImageBitmap();
      landmarker.detectForVideo(picture, ++lastStamp);
      picture.close();
    }
  } catch { /* the first real one will have to do it */ }
}

/** How often what people wear is looked at, and how finely. */
const LOOK_MS = 200;
const LOOK_PX = 6;
let lookedAt = -Infinity;
let swatch = null;

/**
 * What each of them is wearing: the colour of the shirt, and of the trousers
 * if they can be seen, as [r, g, b] or [r, g, b, r, g, b]. It is how who.js
 * knows somebody again. No picture leaves this function.
 */
function looksOf(picture, bodies) {
  swatch ||= new OffscreenCanvas(LOOK_PX * 3, LOOK_PX).getContext('2d', { alpha: false, willReadFrequently: true });
  return bodies.map((p) => {
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const top = mid(p[11], p[12]);
    const hip = mid(p[23], p[24]);
    const long = Math.hypot(top.x - hip.x, top.y - hip.y);
    if (!(long > 8)) return null;
    const cut = (i, x, y, w, h) => swatch.drawImage(picture, x - w, y - h, w * 2, h * 2, i * LOOK_PX, 0, LOOK_PX, LOOK_PX);
    const middle = mid(top, hip);
    cut(0, middle.x, middle.y, Math.max(0.2 * long, 0.3 * Math.abs(p[11].x - p[12].x)), 0.28 * long);
    const legs = [[23, 25], [24, 26]].filter(([, knee]) => p[knee].v > 0.5);
    legs.forEach(([h, k], i) => cut(i + 1, p[h].x * 0.6 + p[k].x * 0.4, p[h].y * 0.6 + p[k].y * 0.4, 0.09 * long, 0.13 * long));

    const { data } = swatch.getImageData(0, 0, LOOK_PX * 3, LOOK_PX);
    // The middle value and not the average, which a hand in front would shift.
    const colour = (from, to) => [0, 1, 2].map((c) => {
      const all = [];
      for (let y = 0; y < LOOK_PX; y++) for (let x = from; x < to; x++) all.push(data[(y * LOOK_PX * 3 + x) * 4 + c]);
      return all.sort((a, b) => a - b)[all.length >> 1];
    });
    return [...colour(0, LOOK_PX), ...(legs.length ? colour(LOOK_PX, LOOK_PX * (1 + legs.length)) : [])];
  });
}

// ------------------------------------------------------------------ prints

/**
 * A second model, half a megabyte: OSNet x0.25, made to tell whether two
 * pictures are of the same person. It is given the whole of somebody and not
 * their face: the build, the hair, the clothes, the shoes and how they go
 * together. What comes out is 512 numbers that mean nothing to anybody, and
 * two sets of them can be compared.
 *
 * On 700 people filmed by several cameras, and with the clothes of the two as
 * alike as they come: the colours alone tell one from the other six times in
 * ten, and this more than nine.
 *
 * It runs on the processor on purpose. It is small enough, and it is one model
 * less for the graphics chip to prepare the first time a phone comes here.
 */
let printer = null;
const PRINT_W = 128;
const PRINT_H = 256;
/** What there is where the picture ends: the grey the model takes for nothing. */
const NOTHING = 'rgb(124,116,104)';
/** Darker than this, of 255, there is somebody against the light. */
const DIM = 58;
let cutting = null;
let turn = 0;

async function bootPrinter() {
  const fileset = await Vision.FilesetResolver.forVisionTasks(new URL('../vendor/mp/wasm', here).href);
  printer = await Vision.ImageEmbedder.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: new URL('../vendor/mp/who.tflite', here).href, delegate: 'CPU' },
    canvas: new OffscreenCanvas(1, 1),
    runningMode: 'IMAGE',
    l2Normalize: true,
  });
  cutting = new OffscreenCanvas(PRINT_W, PRINT_H).getContext('2d', { alpha: false, willReadFrequently: true });
  // The first is the slow one, here too.
  cutting.fillStyle = NOTHING;
  cutting.fillRect(0, 0, PRINT_W, PRINT_H);
  printer.embed(cutting.canvas);
}

/**
 * Where all of somebody would be, in the pixels of the model's picture: twice
 * as tall as it is wide, from over the hair to under the shoes, whether or not
 * the camera has their feet. So whoever is near and cut off at the waist is
 * drawn at the size they were recorded at, with nothing where the legs go.
 */
function frameOf(p) {
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const top = mid(p[11], p[12]);
  const hip = mid(p[23], p[24]);
  const long = Math.hypot(top.x - hip.x, top.y - hip.y);
  if (!(long > 8)) return null;
  const face = (p[7].y + p[8].y + p[0].y) / 3;
  const y0 = Math.min(face - long * 0.43, top.y - long * 0.62);
  const ankles = [27, 28].filter((i) => p[i].v > 0.5).map((i) => p[i].y);
  const y1 = ankles.length ? Math.max(...ankles) + long * 0.24 : hip.y + long * 1.75;
  const h = Math.max(y1 - y0, long * 2);
  return { x: (top.x + hip.x) / 2 - h / 4, y: y0, w: h / 2, h, waist: (hip.y + long * 0.1 - y0) / h };
}

/**
 * Against the sun a camera makes a shadow of somebody, and to the model a
 * shadow is nobody it knows: in the first match played out of doors, that is
 * what kept good shots from counting. The colours are still in there, all of
 * them squeezed into the dark end. So they are spread out again, as if the
 * picture had been taken for the person and not for the sky behind them.
 *
 * Only when they are that dark. In any other light it is a picture like the
 * one they were recorded in, and best left as it is.
 */
function develop() {
  const picture = cutting.getImageData(0, 0, PRINT_W, PRINT_H);
  const { data } = picture;
  const light = [];
  // Down the middle of them, where there is more of them than of what is behind.
  for (let y = 24; y < 230; y += 3) {
    for (let x = 44; x < 84; x += 3) {
      const i = (y * PRINT_W + x) * 4;
      light.push(0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]);
    }
  }
  light.sort((a, b) => a - b);
  const at = (part) => light[Math.floor(light.length * part)];
  if (at(0.5) > DIM) return;
  const black = at(0.02) * 0.9;
  const white = Math.max(black + 24, at(0.96));
  const middle = Math.min(0.95, Math.max(0.03, (at(0.5) - black) / (white - black)));
  const bend = Math.max(0.45, Math.min(1.3, Math.log(0.42) / Math.log(middle)));
  const to = Uint8ClampedArray.from({ length: 256 }, (_, v) => 215 * (Math.max(0, v - black) / (white - black)) ** bend);
  for (let i = 0; i < data.length; i += 4) for (let c = i; c < i + 3; c++) data[c] = to[data[c]];
  cutting.putImageData(picture, 0, 0);
}

/**
 * The prints of two of the people in the picture, or a crowd would hold up the
 * next reading: whoever is nearest the crosshair, which is the middle of it,
 * and the others in turn.
 *
 * `whole` is of all of them. `top` is from the waist up, which is what to go by
 * when their legs are not to be seen.
 *
 * @param {ImageBitmap} fine the same frame, larger than the model gets it
 * @param {{k: number, x: number, y: number, size: number}} map model pixels to
 *   its own, and how many of them there are
 * @param {boolean} both of somebody who is being recorded, both kinds, and of
 *   nobody else
 */
function printsOf(fine, bodies, { k, x, y, size }, both) {
  const out = bodies.map(() => null);
  if (!printer) return out;
  const off = (p) => Math.abs((p[11].x + p[12].x + p[23].x + p[24].x) / 4 - size / 2);
  const [first, ...rest] = bodies.map((_, i) => i).sort((a, b) => off(bodies[a]) - off(bodies[b]));
  const list = both || !rest.length ? [first] : [first, rest[turn++ % rest.length]];
  for (const at of list) {
    const f = frameOf(bodies[at]);
    if (!f) continue;
    const cut = { x: (f.x - x) * k, y: (f.y - y) * k, w: f.w * k, h: f.h * k };
    // Shins in the picture: that is as good as all of them.
    const whole = (fine.height - cut.y) / cut.h > 0.86;
    const draw = (part) => {
      cutting.fillStyle = NOTHING;
      cutting.fillRect(0, 0, PRINT_W, PRINT_H);
      cutting.drawImage(fine, cut.x, cut.y, cut.w, cut.h, 0, 0, PRINT_W, PRINT_H);
      develop();
      if (part === 'top') cutting.fillRect(0, f.waist * PRINT_H, PRINT_W, PRINT_H);
      return Float32Array.from(printer.embed(cutting.canvas).embeddings[0].floatEmbedding);
    };
    out[at] = {};
    if (whole) out[at].whole = draw('whole');
    if (!whole || both) out[at].top = draw('top');
  }
  return out;
}

boot().then(bootPrinter).catch((e) => {
  // Without the second one there is still a game: see who.js.
  if (ready) return;
  self.postMessage({ type: 'error', message: String((e && e.message) || e) });
});

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'expect') {
    poses = msg.poses;
    // Before it has loaded, `poses` is all there is to change.
    if (ready) landmarker.setOptions({ numPoses: poses }).catch(() => { /* keeps looking for as many as before */ });
    return;
  }
  if (msg.type !== 'frame') return;

  // Coming back to the page after a while, an iPhone hands over a picture that
  // is not there. Tripping on it used to be the end of the reader: whoever had
  // gone to answer a message came back to a gun that could not hit anybody.
  if (!msg.bitmap || !ready || busy) {
    msg.bitmap?.close();
    msg.fine?.close();
    self.postMessage({ type: 'skip', seq: msg.seq });
    return;
  }
  busy = true;

  const t0 = performance.now();
  // Timestamps must strictly increase or the VIDEO pipeline rejects the frame.
  const stamp = Math.max(lastStamp + 1, Math.round(msg.at));
  lastStamp = stamp;

  let bodies = [];
  let looks = null;
  let prints = null;
  try {
    const result = landmarker.detectForVideo(msg.bitmap, stamp);
    // Landmarks arrive normalised to the input image. Scale them here so the
    // page only ever deals in one unit: pixels of the frame it sent.
    const s = msg.size;
    bodies = (result.landmarks || []).map((pts) =>
      pts.map((p) => ({
        x: p.x * s,
        y: p.y * s,
        v: p.visibility === undefined ? 1 : p.visibility,
      })),
    );
    if (bodies.length && msg.clothes && t0 - lookedAt >= LOOK_MS) {
      lookedAt = t0;
      try {
        looks = looksOf(msg.bitmap, bodies);
      } catch { /* they are told apart without it, only not as well */ }
    }
    if (bodies.length && msg.fine) {
      try {
        prints = printsOf(msg.fine, bodies, msg.map, msg.both);
      } catch { /* the same */ }
    }
  } catch {
    bodies = [];
  } finally {
    msg.bitmap.close();
    msg.fine?.close();
    busy = false;
  }

  self.postMessage({
    type: 'bodies',
    seq: msg.seq,
    at: msg.at,
    window: msg.size,
    ms: performance.now() - t0,
    backend,
    bodies,
    looks,
    prints,
    knows: !!printer,
  });
};

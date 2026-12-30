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

boot().catch((e) => {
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
    self.postMessage({ type: 'skip', seq: msg.seq });
    return;
  }
  busy = true;

  const t0 = performance.now();
  // Timestamps must strictly increase or the VIDEO pipeline rejects the frame.
  const stamp = Math.max(lastStamp + 1, Math.round(msg.at));
  lastStamp = stamp;

  let bodies = [];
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
  } catch {
    bodies = [];
  } finally {
    msg.bitmap.close();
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
  });
};

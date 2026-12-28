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
  for (const plan of PLANS) {
    try {
      landmarker = await Vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: new URL('../vendor/mp/pose-lite.task', here).href,
          delegate: plan.delegate,
        },
        runningMode: 'VIDEO',
        numPoses: 2,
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

  ready = true;
  self.postMessage({ type: 'ready', backend });
}

boot().catch((e) => {
  self.postMessage({ type: 'error', message: String((e && e.message) || e) });
});

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type !== 'frame') return;

  if (!ready || busy) {
    msg.bitmap.close();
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
  }
  msg.bitmap.close();

  busy = false;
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

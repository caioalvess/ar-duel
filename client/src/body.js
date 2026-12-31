import { CONFIG } from '/shared/config.js';

// A hit region shaped like the person, built from pose landmarks.
//
// The old approach took the detector's rectangle and tested the whole thing.
// A standing person fills roughly two thirds of their bounding box, so the
// empty corners — beside the head, between the ankles, either side of the
// legs — all counted as hits. That is why aiming visibly off someone still
// scored, and why the box looked far too big.
//
// Here the body is a small set of capsules (a segment with a radius) plus one
// circle for the head. Testing a point against a capsule is a dot product and
// a comparison, so the whole body costs about a dozen of those — nothing
// measurable per frame, and it follows the pose: arm out, the arm is hittable
// where the arm actually is.

const V = CONFIG.vision;

// MediaPipe Pose landmark indices.
const NOSE = 0;
const EAR_L = 7;
const EAR_R = 8;
const SHOULDER_L = 11;
const SHOULDER_R = 12;
const ELBOW_L = 13;
const ELBOW_R = 14;
const WRIST_L = 15;
const WRIST_R = 16;
const HIP_L = 23;
const HIP_R = 24;
const KNEE_L = 25;
const KNEE_R = 26;
const ANKLE_L = 27;
const ANKLE_R = 28;

const MIN_VIS = 0.35;   // below this the model is guessing where a joint is

/**
 * Limb thicknesses, as a fraction of shoulder width. Shoulder width is the
 * one measurement the model gives reliably even when legs are out of frame,
 * and human limb girth scales with it closely enough for a hit test.
 */
const R = {
  torso: 0.25,
  upperArm: 0.085,
  forearm: 0.068,
  thigh: 0.12,
  shin: 0.088,
  head: 0.27,
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const seen = (p) => p && p.v >= MIN_VIS;

/**
 * Turn 33 landmarks into the few shapes worth testing against.
 * Returns null when the pose is too incomplete to mean anything.
 *
 * @param {Array<{x:number,y:number,v:number}>} lm landmarks in screen pixels
 */
export function buildBody(lm) {
  if (!lm || lm.length < 29) return null;

  const sl = lm[SHOULDER_L];
  const sr = lm[SHOULDER_R];
  const hl = lm[HIP_L];
  const hr = lm[HIP_R];
  if (!seen(sl) || !seen(sr)) return null;

  // Scale comes from the shoulders; if the hips are visible, average in the
  // torso height so a person seen side-on does not collapse to a sliver.
  let scale = dist(sl, sr);
  if (seen(hl) && seen(hr)) {
    const torsoH = dist(mid(sl, sr), mid(hl, hr));
    scale = Math.max(scale, torsoH * 0.62);
  }
  if (!(scale > 4)) return null;

  const capsules = [];
  const add = (a, b, rFrac, zone) => {
    if (!seen(a) || !seen(b)) return;
    capsules.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, r: scale * rFrac, zone });
  };

  // Torso: one fat capsule down the middle, shoulders to hips.
  const shoulderMid = mid(sl, sr);
  const hipMid = seen(hl) && seen(hr) ? mid(hl, hr) : null;
  if (hipMid) {
    capsules.push({
      ax: shoulderMid.x, ay: shoulderMid.y,
      bx: hipMid.x, by: hipMid.y,
      r: scale * R.torso, zone: 'body',
    });
  }
  // Shoulder line, so the outer edges of the chest are covered too.
  add(sl, sr, R.torso * 0.78, 'body');

  add(sl, lm[ELBOW_L], R.upperArm, 'body');
  add(sr, lm[ELBOW_R], R.upperArm, 'body');
  add(lm[ELBOW_L], lm[WRIST_L], R.forearm, 'body');
  add(lm[ELBOW_R], lm[WRIST_R], R.forearm, 'body');

  add(hl, lm[KNEE_L], R.thigh, 'legs');
  add(hr, lm[KNEE_R], R.thigh, 'legs');
  add(lm[KNEE_L], lm[ANKLE_L], R.shin, 'legs');
  add(lm[KNEE_R], lm[ANKLE_R], R.shin, 'legs');
  if (seen(hl) && seen(hr)) add(hl, hr, R.thigh, 'body');

  // Head: centred between the ears when both are visible, else on the nose.
  const el = lm[EAR_L];
  const er = lm[EAR_R];
  let head = null;
  if (seen(el) && seen(er)) {
    head = { ...mid(el, er), r: Math.max(dist(el, er) * 0.78, scale * 0.20) };
  } else if (seen(lm[NOSE])) {
    head = { x: lm[NOSE].x, y: lm[NOSE].y, r: scale * R.head };
  }

  if (head) {
    // An ellipse, not a circle: a head is clearly taller than it is wide, and
    // a circle sized to its height overhangs the shoulders on both sides.
    head.rx = head.r * V.headWidthK;
    head.ry = head.r;
    // ...and it stops at the neck. Without this the bottom of the circle sits
    // on the collarbone, and since the head is tested first, a chest hit was
    // being paid as a one-shot kill.
    head.maxY = shoulderMid.y - scale * V.headNeckK;
  }

  if (!capsules.length && !head) return null;

  const box = boundsOf(capsules, head);
  const turned = turnOf(lm, scale, shoulderMid);
  return {
    capsules, head, scale, box, shoulderMid, turned,
    arms: armsOf(lm, shoulderMid, hipMid, turned),
    ends: endsOf(lm, shoulderMid, hipMid),
  };
}

/**
 * How high in the picture their ears and their ankles are, which is enough to
 * tell how tall they are. Null when either is out of it, or when they are
 * crouching: that is not somebody shorter.
 */
function endsOf(lm, shoulderMid, hipMid) {
  const sure = (...at) => at.every((i) => lm[i].v > 0.5);
  if (!hipMid || !sure(EAR_L, EAR_R, ANKLE_L, ANKLE_R)) return null;
  const top = mid(lm[EAR_L], lm[EAR_R]).y;
  const feet = mid(lm[ANKLE_L], lm[ANKLE_R]).y;
  return feet - hipMid.y > (hipMid.y - shoulderMid.y) * 1.35 ? { top, feet } : null;
}

/**
 * Which way they are facing, in degrees: 0 for straight at the camera, 180
 * for away from it, and positive for turned toward the right of the picture.
 *
 * Rough, and it only has to be: it is how the server tells three people
 * apart, by asking whose phone was pointing that way. Somebody facing you has
 * their left shoulder on YOUR right, and somebody with their back to you has
 * not, so the shoulders give front from back and how far round; the nose,
 * which leads the turn, gives the side.
 */
function turnOf(lm, scale, shoulderMid) {
  const across = Math.max(-1, Math.min(1, (lm[SHOULDER_L].x - lm[SHOULDER_R].x) / scale));
  const side = lm[NOSE].x < shoulderMid.x ? -1 : 1;
  return (side * Math.acos(across) * 180) / Math.PI;
}

/**
 * How they hold their arms: 'up' with a hand in front of the chest or higher,
 * as whoever aims a phone does, 'down' with them hanging, 'between', or null
 * when it cannot be told.
 *
 * Heights go along the trunk, 0 at the hips and 1 at the shoulders. From
 * behind, a hand in front of the chest is hidden and only the idle one shows,
 * so there one arm hanging says nothing.
 */
function armsOf(lm, shoulderMid, hipMid, turned) {
  if (!hipMid) return null;
  const tx = shoulderMid.x - hipMid.x;
  const ty = shoulderMid.y - hipMid.y;
  const long = tx * tx + ty * ty;
  const height = (p) => ((p.x - hipMid.x) * tx + (p.y - hipMid.y) * ty) / long;
  const arms = [[ELBOW_L, WRIST_L], [ELBOW_R, WRIST_R]]
    .filter(([, w]) => seen(lm[w]))
    .map(([e, w]) => ({ hand: height(lm[w]), elbow: height(lm[e]) }));
  if (arms.some((a) => a.hand > 0.4 && a.hand > a.elbow - 0.12)) return 'up';
  if (!arms.length || (arms.length < 2 && Math.abs(turned) > 110)) return null;
  // Hanging, and not bent at the waist: that is a phone held low.
  return arms.every((a) => a.hand < 0.25 && a.elbow - a.hand > 0.3) ? 'down' : 'between';
}

function boundsOf(capsules, head) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const eat = (x, y, r) => {
    if (x - r < x0) x0 = x - r;
    if (y - r < y0) y0 = y - r;
    if (x + r > x1) x1 = x + r;
    if (y + r > y1) y1 = y + r;
  };
  for (const c of capsules) {
    eat(c.ax, c.ay, c.r);
    eat(c.bx, c.by, c.r);
  }
  // Deliberately head.r, not rx: box.h drives minHeightPx, zoneMinHeightPx
  // and the distance readout. Shrinking it here could silently reject bodies
  // the detector found, which would be a detection regression.
  if (head) eat(head.x, head.y, head.r);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Squared distance from a point to a segment. */
function distToSegSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/**
 * Which part of the body is under a point, or null.
 * Head wins over everything, since a headshot is the valuable call.
 *
 * @param {number} pad aim tolerance, applied outward from the body
 */
export function hitBody(body, x, y, pad) {
  if (!body) return null;

  const h = body.head;
  if (h && y <= (h.maxY === undefined ? Infinity : h.maxY)) {
    // Half tolerance on the head: it is the 4x zone, so it should be the
    // hardest to claim by accident.
    const hp = pad * V.headPadFactor;
    const dx = (x - h.x) / ((h.rx || h.r) + hp);
    const dy = (y - h.y) / ((h.ry || h.r) + hp);
    if (dx * dx + dy * dy <= 1) return 'head';
  }

  let legs = false;
  for (const c of body.capsules) {
    const r = c.r + pad;
    if (distToSegSq(x, y, c.ax, c.ay, c.bx, c.by) <= r * r) {
      if (c.zone === 'body') return 'body';
      legs = true;
    }
  }
  return legs ? 'legs' : null;
}

/** Apparent height of the person, for distance and for size thresholds. */
export function bodyHeight(body) {
  return body ? body.box.h : 0;
}

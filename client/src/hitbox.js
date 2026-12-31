import { CONFIG } from '/shared/config.js';
import { hitBody, bodyHeight } from './body.js';
import { view } from './view.js';

// Which part of a tracked person is under the crosshair.
//
// The body arrives as capsules and a head circle built from pose landmarks,
// so there is no rectangle to guess inside: a hit is a hit on an actual limb.
// Everything here does is apply the aim tolerance and decide the multiplier.

const V = CONFIG.vision;

/**
 * Aim tolerance in screen pixels, the same on both axes.
 *
 * Exported so the debug overlay draws the exact region the hit test accepts.
 * One rule used twice, not two copies of one rule.
 */
export function aimPadPx(body, sticky = false) {
  const base = Math.min(view.w, view.h) * V.aimPadFrac;
  let pad = Math.max(V.aimPadMinPx, Math.min(V.aimPadMaxPx, base));
  if (sticky) pad *= V.stickyFactor;
  if (!body) return pad;
  // Never let the tolerance grow large relative to the target. Without this
  // the forgiveness that feels right up close turns a distant person into a
  // balloon of empty space that still counts as a hit.
  return Math.min(pad, Math.max(V.aimPadFloorPx, bodyHeight(body) * V.aimPadMaxFrac));
}

/**
 * @returns {{zone:string, multiplier:number}|null}
 */
export function resolveHit(body, aimX, aimY, sticky = false) {
  const pad = aimPadPx(body, sticky);
  const zone = hitBody(body, aimX, aimY, pad);
  if (!zone) return null;

  // A body too small on screen cannot be localised well enough to say WHICH
  // part was hit. It still takes damage — it just never awards a headshot.
  if (zone === 'head' && bodyHeight(body) < V.zoneMinHeightPx) {
    return { zone: 'body', multiplier: 1 };
  }

  if (zone === 'head') return { zone, multiplier: V.headMultiplier };
  if (zone === 'legs') return { zone, multiplier: V.legMultiplier };
  return { zone: 'body', multiplier: 1 };
}

/**
 * Closest person under the crosshair. On screen, nearer simply means taller,
 * so the tallest body wins when two overlap.
 */
export function pickTarget(people, aimX, aimY, sticky = false) {
  let best = null;
  for (const body of people) {
    if (bodyHeight(body) < V.minHeightPx) continue;
    const hit = resolveHit(body, aimX, aimY, sticky);
    if (!hit) continue;
    if (!best || bodyHeight(body) > bodyHeight(best.box)) best = { box: body, ...hit };
  }
  return best;
}

/**
 * Whoever is not playing and stands right under the crosshair, without any of
 * the tolerance a target gets: a shot at them stops there.
 */
export function strangerAt(people, aimX, aimY) {
  let best = null;
  for (const body of people) {
    if (body.who !== null || bodyHeight(body) < V.minHeightPx || !hitBody(body, aimX, aimY, 0)) continue;
    if (!best || nearestOf(body, 1) < nearestOf(best, 1)) best = body;
  }
  return best;
}

/**
 * How far off they are, taking the nearer of two answers. Somebody crouching,
 * or behind a wall to the waist, is short without being far, and their
 * shoulders say so.
 */
export function nearestOf(body, focalPx) {
  return focalPx * Math.min(V.bodyTallM / bodyHeight(body), V.bodyWideM / body.scale);
}

/** Rough distance in metres from how tall the person looks. HUD only. */
export function distanceOf(body, focalPx) {
  const h = bodyHeight(body);
  if (!h || !focalPx) return null;
  return (V.personHeightM * focalPx) / h;
}

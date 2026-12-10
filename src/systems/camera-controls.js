import * as THREE from 'three';
import { camera, renderer, controls } from '../core/three-setup.js';
import { state } from '../core/state.js';
import { MAP_OFFSET_X, MAP_OFFSET_Z } from '../world/map.js';

// ==================== CAMERA: ORBIT + PRESETS + INTRO SWEEP ====================
// OrbitControls (damping, zoom limits) lives in three-setup.js; this module
// adds the cinematic intro sweep, named camera presets, and screen shake.
//
// DEFAULT PLAY VIEW — pulled back for the whole-region game (round 3):
// the gameplay area is the entire 432 x 270 South China region, not just
// Hong Kong, so the default view sits ~121 units out, due south of HK,
// polar 51.9 deg from vertical. At 45 deg FOV it shows ~28% of the region
// ground at 16:9 (was 11% at the old 32-unit close-up): HK, the estuary,
// Macau, Shenzhen and ~53 units of open sea to the south, so typhoons
// (27 u/s) are visible ~2 s before landfall instead of appearing on top
// of the island. A 1-unit tower is 1.0% of screen height; a 10-unit
// typhoon is 10% — the typhoon/laser agents rebuilt both for exactly
// this ~120-unit distance. FOV stays 45 deg (no distortion); zooming in
// with the wheel still works (minDistance 10).
// Verified numerically, /tmp/defaultcam2.mjs.
export const DEFAULT_CAM_POS = new THREE.Vector3(0, 75, 95);
export const DEFAULT_TARGET = new THREE.Vector3(0, 0.4, 0);

// REGION OVERVIEW preset — frames the whole 432 x 270 region
// (x -169.6..+262.4, z -105.3..+164.7, centre MAP_OFFSET 46.4/29.7) with the
// 45° vertical FOV. Camera 550 out, polar 0.62 rad from vertical, due south
// of the centre: pos (46.4, 448, 349), target (46.4, 0, 29.7).
// Framing (45° vertical FOV; verified numerically, /tmp/regioncheck.mjs):
// 16:9 — far corners NDC (±0.47, +0.42), near corners (±0.62, −0.56),
// max |NDC| 0.62; 4:3 — max |NDC| 0.83 (was 0.97 — Taiwan and the far
// corners sat on the frame edge). The whole region fits with margin.
export const REGION_TARGET = new THREE.Vector3(MAP_OFFSET_X, 0, MAP_OFFSET_Z);
export const REGION_CAM_POS = new THREE.Vector3(MAP_OFFSET_X, 448, MAP_OFFSET_Z + 319.3);

let tween = null; // { fromPos, toPos, fromTarget, toTarget, t, dur, hold, onDone }
let introDone = false;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function flyTo(pos, target, dur = 1.6, onDone = null) {
  tween = {
    fromPos: camera.position.clone(),
    toPos: pos.clone(),
    fromTarget: controls.target.clone(),
    toTarget: target.clone(),
    t: 0,
    dur,
    onDone
  };
}

export function goPreset(name) {
  cancelTween();
  const c = new THREE.Vector3(0, 0.4, 0);
  if (name === 'cinematic') {
    // Low, dramatic angle across the harbour
    flyTo(new THREE.Vector3(16, 5.5, 20), c, 1.8);
  } else if (name === 'top') {
    // TRUE top-down over HK: camera directly above the centre, polar angle 0
    // (needs controls.minPolarAngle = 0 in three-setup.js — the old 0.08
    // clamped it to 4.6 deg off vertical. Polar 0 is stable, no NaN:
    // verified headless in /tmp/camera-test.mjs.)
    flyTo(new THREE.Vector3(0, 40, 0), c, 1.8);
  } else if (name === 'low') {
    flyTo(new THREE.Vector3(-13, 4.2, 13), c, 1.8);
  } else if (name === 'region') {
    // Whole-region overview (see REGION_CAM_POS framing math above)
    flyTo(REGION_CAM_POS, REGION_TARGET, 2.2);
  } else {
    flyTo(DEFAULT_CAM_POS, DEFAULT_TARGET, 1.8); // default play view
  }
}

export function cancelTween() {
  tween = null;
}

/**
 * Cinematic intro flyover on the menu screen: START CLOSE over the
 * harbour, then ZOOM OUT to reveal the whole South China region, then
 * settle into the default play view. ~6.8 s total (was 7.2 s). Any
 * click or keypress skips straight to the default view (skipIntro);
 * any pointer drag or preset click also cancels the tween, so the user
 * is always in control. Waypoint distances from their targets stay
 * inside maxDistance 600 (region reveal sits 550 out).
 */
const INTRO_WAYPOINTS = [
  // pos, target, duration (s)
  { pos: new THREE.Vector3(16, 5.5, 20), target: new THREE.Vector3(0, 0, 0), dur: 2.0 }, // close drift across the harbour (old cinematic shot)
  { pos: REGION_CAM_POS, target: REGION_TARGET, dur: 2.8 }, // the big zoom-out: the whole region revealed
  { pos: DEFAULT_CAM_POS, target: DEFAULT_TARGET, dur: 2.0 } // settle into the default play view
];

let introSkipHandlers = null;

function removeIntroSkipListeners() {
  if (!introSkipHandlers) return;
  document.removeEventListener('pointerdown', introSkipHandlers.onPointer);
  document.removeEventListener('keydown', introSkipHandlers.onKey);
  introSkipHandlers = null;
}

/** Skip the intro: snap straight to the default play view. */
export function skipIntro() {
  if (!introSkipHandlers && introDone) return;
  cancelTween();
  introDone = true;
  removeIntroSkipListeners();
  camera.position.copy(DEFAULT_CAM_POS);
  controls.target.copy(DEFAULT_TARGET);
}

export function playIntro() {
  if (introDone) return;
  introDone = true;
  // Establishing shot: CLOSE over the harbour, low above the water.
  camera.position.set(10, 4, 14);
  controls.target.set(0, 0, 0);
  // Click / keypress skips straight to the default view.
  introSkipHandlers = {
    onPointer: () => skipIntro(),
    onKey: () => skipIntro()
  };
  document.addEventListener('pointerdown', introSkipHandlers.onPointer);
  document.addEventListener('keydown', introSkipHandlers.onKey);
  let step = 0;
  const next = () => {
    if (step >= INTRO_WAYPOINTS.length) {
      removeIntroSkipListeners();
      return;
    }
    const w = INTRO_WAYPOINTS[step++];
    flyTo(w.pos, w.target, w.dur, next);
  };
  next();
}

/** Advance the camera tween; call every frame AFTER controls.update() (the
 *  game loop does controls.update() first) so the tween gets the last word
 *  each frame. On arrival the tween HOLDS the exact endpoint for 0.4 s
 *  while the OrbitControls damping residuals drain: a recent fling/pan
 *  otherwise keeps drifting the camera after the flight ends (the reported
 *  "Reset doesn't return" — headless repro + fix verified in
 *  /tmp/camera-test.mjs: fling+Reset landed 0.26 units off without the hold).
 *  Any pointer drag cancels the tween, so the user is always in control. */
export function updateCameraTween(dt) {
  if (!tween) return;
  if (tween.t < 1) {
    tween.t += dt / tween.dur;
    const k = easeInOutCubic(Math.min(1, tween.t));
    camera.position.lerpVectors(tween.fromPos, tween.toPos, k);
    controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
    if (tween.t >= 1) {
      // Snap exactly (float-safe) and hold the endpoint while residuals drain.
      camera.position.copy(tween.toPos);
      controls.target.copy(tween.toTarget);
      tween.hold = 0.4;
    }
    return;
  }
  tween.hold -= dt;
  camera.position.copy(tween.toPos);
  controls.target.copy(tween.toTarget);
  if (tween.hold <= 0) {
    const done = tween.onDone;
    tween = null;
    if (done) done();
  }
}

/** Screen shake: set state.shake (amplitude) and this offsets the camera after controls update. */
const _shakeOffset = new THREE.Vector3();
export function applyShake() {
  const amp = state.shake;
  if (amp <= 0.001) return;
  _shakeOffset.set(
    (Math.random() - 0.5) * amp,
    (Math.random() - 0.5) * amp * 0.6,
    (Math.random() - 0.5) * amp
  );
  camera.position.add(_shakeOffset);
}

export function decayShake(dt) {
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 1.4);
}

export function addShake(amount) {
  state.shake = Math.min(0.9, state.shake + amount);
}

export function initCameraControls() {
  const canvas = renderer.domElement;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // Any manual drag cancels the intro / preset tween so the user is in control.
  canvas.addEventListener('pointerdown', () => cancelTween());
  // Pinch zoom is handled natively by OrbitControls touch support.
}

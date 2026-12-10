import * as THREE from 'three';
import { camera, renderer, controls } from '../core/three-setup.js';
import { state } from '../core/state.js';
import { MAP_OFFSET_X, MAP_OFFSET_Z } from '../world/map.js';

// ==================== CAMERA: ORBIT + PRESETS + INTRO SWEEP ====================
// OrbitControls (damping, zoom limits) lives in three-setup.js; this module
// adds the cinematic intro sweep, named camera presets, and screen shake.
//
// REGION OVERVIEW preset — frames the whole 432 x 270 region
// (x -169.6..+262.4, z -105.3..+164.7, centre MAP_OFFSET 46.4/29.7) with the
// 45° vertical FOV. Camera 480 out, polar 0.62 rad from vertical, due south
// of the centre: pos (46.4, 391, 308.7), target (46.4, 0, 29.7).
// Framing (45° vertical FOV; verified numerically, /tmp/mapcheck/check.mjs):
// 16:9 — far corners NDC (±0.52, +0.47), near corners (±0.73, −0.66);
// 4:3 — max |NDC| 0.97. The whole region fits with margin.
export const REGION_TARGET = new THREE.Vector3(MAP_OFFSET_X, 0, MAP_OFFSET_Z);
export const REGION_CAM_POS = new THREE.Vector3(MAP_OFFSET_X, 391, MAP_OFFSET_Z + 279);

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
    flyTo(new THREE.Vector3(20, 16, 20), c, 1.8); // default
  }
}

export function cancelTween() {
  tween = null;
}

/**
 * Cinematic intro flyover on the menu screen: a multi-waypoint sweep of the
 * whole region — open sea south-east -> coast -> Hong Kong harbour -> the
 * default orbit view. ~7.2s total. Any pointer drag, preset click or game
 * start cancels the tween (cancelTween), so the user is always in control.
 * Waypoint distances from their targets stay inside maxDistance 600.
 */
const INTRO_WAYPOINTS = [
  // pos, target, duration (s)
  { pos: new THREE.Vector3(150, 60, 140), target: new THREE.Vector3(46, 0, 30), dur: 2.6 }, // sweep in over the sea
  { pos: new THREE.Vector3(40, 25, 90), target: new THREE.Vector3(0, 0, 0), dur: 2.4 }, // down the coast to the harbour
  { pos: new THREE.Vector3(20, 16, 20), target: new THREE.Vector3(0, 0.4, 0), dur: 2.2 } // default view
];

export function playIntro() {
  if (introDone) return;
  introDone = true;
  // Establishing shot: high over the open sea south-east of the region.
  camera.position.set(260, 150, 300);
  controls.target.set(46, 0, 30);
  let step = 0;
  const next = () => {
    if (step >= INTRO_WAYPOINTS.length) return;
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

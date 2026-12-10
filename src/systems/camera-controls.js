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
    holdDur: 0.4,
    onDone
  };
}

/** Fly along Catmull-Rom splines (position + target) with one easing over
 *  the whole flight — used by the intro so velocity is continuous from the
 *  harbour to the settle, with no stop-start legs. Unlike flyTo there is
 *  no end hold: the spline ends exactly on its endpoint, and no user
 *  input exists to drain residuals from during the menu. */
function flySpline(posCurve, tgtCurve, dur = 8.5, onDone = null) {
  tween = {
    splinePos: posCurve,
    splineTgt: tgtCurve,
    t: 0,
    dur,
    holdDur: 0,
    onDone
  };
}

export function goPreset(name) {
  endIntro(); // a preset click ends the intro, not just its tween (see endIntro)
  const c = new THREE.Vector3(0, 0.4, 0);
  if (name === 'cinematic') {
    // Low, dramatic angle down Victoria Harbour: the intro's verified
    // opening shot — low over the harbour's east end (12, 4.5, 1), looking
    // WEST down the channel at (-5, 1.6, 1), water down the middle of frame,
    // skyline on both sides. The old (16, 5.5, 20) -> (0, 0.4, 0) framing
    // was the discredited round-3 intro start: south-east over open sea,
    // its sightline to HK centre crossed the north-shore skyline band at
    // height 0.54-0.74 while tower tops reach 1.02, so the harbour hid
    // behind rooftops. This shot's sightline stays 1.7-3.9 above the water
    // (intro spline check, /tmp/introcheck/check.mjs; re-verified here in
    // /tmp/camcheck/check.mjs: ray clearance 1.73 min, polar 1.402 rad
    // inside the 1.45 clamp, distance 17.2 inside 10-600).
    flyTo(new THREE.Vector3(12, 4.5, 1), new THREE.Vector3(-5, 1.6, 1), 1.8);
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
 * Cinematic intro flyover on the menu screen — ONE continuous spline
 * (round 4; round 3 was three chained easeInOut legs with a 0.4 s dead
 * hold at each waypoint, so the camera stopped dead twice mid-flight and
 * the "~6.8 s" claim was really ~8.0 s):
 *
 *   1. CLOSE over Victoria Harbour: the camera sits low (y 4.5) over the
 *      water at the harbour's east end (12, 4.5, 1), looking WEST down the
 *      channel at (-5, 1.6, 1) — harbour water down the middle of frame,
 *      the HK Island skyline on the left, Kowloon on the right. (Round 3
 *      started at (10, 4, 14), south-east over open sea with HK Island
 *      between the camera and the harbour: its sightline to (0, 0, 0)
 *      crossed the north-shore skyline band at height 0.54-0.74 while
 *      tower tops reach 1.02, so the harbour hid behind rooftops and the
 *      ray dived below sea level past the target. The opening drift then
 *      moved AWAY from HK, (10, 4, 14) -> (16, 5.5, 20).)
 *   2. A slow drift south and a climbing pull-back to the south-east.
 *   3. The REVEAL: the whole 432 x 270 South China region from
 *      REGION_CAM_POS (46.4, 448, 349), ~550 out.
 *   4. A gentle swoop back down to settle exactly on the default play
 *      view (0, 75, 95).
 *
 * One Catmull-Rom spline for the camera and one for the target, one
 * easeInOutCubic over the whole 8.5 s — velocity is continuous (no
 * stop-start legs, no mid-flight holds), slow at the harbour, fast on
 * the climb, gentle on the settle. Verified numerically against
 * terrainHeight() (/tmp/introcheck/check.mjs): min clearance 4.78 over
 * 2001 samples, polar angle max 1.402 rad (OrbitControls clamps at
 * 1.45), distance to target 11.9-550.1 (limits 10-600), settle lands
 * exactly on DEFAULT_CAM_POS / DEFAULT_TARGET.
 *
 * Any click or keypress skips straight to the default view (skipIntro);
 * any pointer drag or preset click also ends the intro cleanly
 * (endIntro), so the user is always in control and no skip listener is
 * left armed to snap the camera later.
 */
const INTRO_POS_POINTS = [
  new THREE.Vector3(12, 4.5, 1), // low over the eastern harbour, looking west down the channel
  new THREE.Vector3(8, 7, 10), // drift south, rise gently
  new THREE.Vector3(24, 55, 70), // pull back south-east, climbing
  REGION_CAM_POS.clone(), // the reveal: the whole region
  DEFAULT_CAM_POS.clone() // settle on the default play view
];
const INTRO_TGT_POINTS = [
  new THREE.Vector3(-5, 1.6, 1), // down the harbour channel
  new THREE.Vector3(0, 1.2, 3), // HK Island / harbour centre
  new THREE.Vector3(18, 0, 18), // region south
  REGION_TARGET.clone(),
  DEFAULT_TARGET.clone()
];
const INTRO_DURATION = 8.5;

let introSkipHandlers = null;

function removeIntroSkipListeners() {
  if (!introSkipHandlers) return;
  document.removeEventListener('pointerdown', introSkipHandlers.onPointer);
  document.removeEventListener('keydown', introSkipHandlers.onKey);
  introSkipHandlers = null;
}

/**
 * End the intro cleanly, whatever state it is in: stop any intro/preset
 * tween, mark it done, and disarm the click/key skip listeners. Safe to
 * call any time (game start, preset click, drag). Previously those paths
 * only called cancelTween(), so the skip listeners stayed armed: starting
 * the game with Enter (the placement.js menu handler — no pointerdown
 * fires) left them live, and the first gameplay click or keypress then
 * snapped the camera to the default view mid-game. A preset click or a
 * drag during the intro had the same snap-back on the next click.
 */
export function endIntro() {
  cancelTween();
  introDone = true;
  removeIntroSkipListeners();
}

/** Skip the intro: snap straight to the default play view. */
export function skipIntro() {
  if (!introSkipHandlers && introDone) return;
  endIntro();
  camera.position.copy(DEFAULT_CAM_POS);
  controls.target.copy(DEFAULT_TARGET);
  camera.lookAt(controls.target);
}

export function playIntro() {
  if (introDone) return;
  introDone = true;
  // Establishing shot: CLOSE over the harbour, low above the water.
  camera.position.set(12, 4.5, 1);
  controls.target.set(-5, 1.6, 1);
  camera.lookAt(controls.target);
  // Click / keypress skips straight to the default view.
  introSkipHandlers = {
    onPointer: () => skipIntro(),
    onKey: () => skipIntro()
  };
  document.addEventListener('pointerdown', introSkipHandlers.onPointer);
  document.addEventListener('keydown', introSkipHandlers.onKey);
  const posCurve = new THREE.CatmullRomCurve3(INTRO_POS_POINTS, false, 'centripetal');
  const tgtCurve = new THREE.CatmullRomCurve3(INTRO_TGT_POINTS, false, 'centripetal');
  flySpline(posCurve, tgtCurve, INTRO_DURATION, removeIntroSkipListeners);
}

/** Advance the camera tween; call every frame AFTER controls.update() (the
 *  game loop does controls.update() first) so the tween gets the last word
 *  each frame. The tween also re-aims the camera (lookAt) after moving it:
 *  controls.update() already did its lookAt from the pre-tween position,
 *  so without this the camera keeps the previous frame's orientation for
 *  one frame — a visible mis-aim at spline speed. Spline tweens (the
 *  intro) have holdDur 0 and finish the moment they land; flyTo tweens
 *  (presets) HOLD the exact endpoint for 0.4 s while the OrbitControls
 *  damping residuals drain: a recent fling/pan otherwise keeps drifting
 *  the camera after the flight ends (the reported "Reset doesn't return"
 *  — headless repro + fix verified in /tmp/camera-test.mjs: fling+Reset
 *  landed 0.26 units off without the hold).
 *  Any pointer drag cancels the tween, so the user is always in control. */
export function updateCameraTween(dt) {
  if (!tween) return;
  if (tween.t < 1) {
    tween.t += dt / tween.dur;
    const k = easeInOutCubic(Math.min(1, tween.t));
    if (tween.splinePos) {
      camera.position.copy(tween.splinePos.getPoint(k));
      controls.target.copy(tween.splineTgt.getPoint(k));
    } else {
      camera.position.lerpVectors(tween.fromPos, tween.toPos, k);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
    }
    camera.lookAt(controls.target);
    if (tween.t >= 1) {
      // Snap exactly (float-safe) and hold the endpoint while residuals drain.
      if (tween.splinePos) {
        camera.position.copy(tween.splinePos.getPoint(1));
        controls.target.copy(tween.splineTgt.getPoint(1));
      } else {
        camera.position.copy(tween.toPos);
        controls.target.copy(tween.toTarget);
      }
      camera.lookAt(controls.target);
      if (tween.holdDur > 0) {
        tween.hold = tween.holdDur;
      } else {
        const done = tween.onDone;
        tween = null;
        if (done) done();
      }
    }
    return;
  }
  tween.hold -= dt;
  if (tween.splinePos) {
    camera.position.copy(tween.splinePos.getPoint(1));
    controls.target.copy(tween.splineTgt.getPoint(1));
  } else {
    camera.position.copy(tween.toPos);
    controls.target.copy(tween.toTarget);
  }
  camera.lookAt(controls.target);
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
  // A manual DRAG cancels the intro / preset tween so the user is in
  // control — but a plain pointerdown does NOT. The old handler cancelled
  // on ANY canvas pointerdown, so a normal map click (e.g. to place a
  // tower) during a 1.8 s preset flight killed the tween mid-way and
  // stranded the camera at a low oblique intermediate pose, with no
  // resume: the reported "Top sometimes shows a low oblique view".
  // Reproduced headless with real OrbitControls r165 (/tmp/camcheck):
  // Top from Low, clicked at t=0.3 s, froze at (-12.76, 4.86, 12.76),
  // polar 76 deg. OrbitControls only moves the camera on pointermove,
  // so cancelling on the first real drag (same >6 px click-vs-drag line
  // as placement.js's 7 px click test) keeps the user in control without
  // killing flights on clicks. During the intro this changes nothing: a
  // pointerdown anywhere still fires the document-level skip listener
  // first and snaps to the default view.
  let downPos = null;
  canvas.addEventListener('pointerdown', (e) => {
    downPos = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!downPos) return;
    if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) {
      downPos = null;
      endIntro();
    }
  });
  const clearDown = () => { downPos = null; };
  canvas.addEventListener('pointerup', clearDown);
  canvas.addEventListener('pointercancel', clearDown);
  // Pinch zoom is handled natively by OrbitControls touch support.
}

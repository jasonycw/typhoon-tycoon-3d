import * as THREE from 'three';
import { camera, renderer, controls } from '../core/three-setup.js';
import { state } from '../core/state.js';

// ==================== CAMERA: ORBIT + PRESETS + INTRO SWEEP ====================
// OrbitControls (damping, zoom limits) lives in three-setup.js; this module
// adds the cinematic intro sweep, named camera presets, and screen shake.

let tween = null; // { fromPos, toPos, fromTarget, toTarget, t, dur, onDone }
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
    flyTo(new THREE.Vector3(0.5, 34, 0.5), c, 1.8);
  } else if (name === 'low') {
    flyTo(new THREE.Vector3(-13, 4.2, 13), c, 1.8);
  } else {
    flyTo(new THREE.Vector3(20, 16, 20), c, 1.8); // default
  }
}

export function cancelTween() {
  tween = null;
}

/** Cinematic intro sweep on the menu screen: high wide arc down to the default view. */
export function playIntro() {
  if (introDone) return;
  introDone = true;
  camera.position.set(-34, 26, -30);
  controls.target.set(0, 0.4, 0);
  flyTo(new THREE.Vector3(20, 16, 20), new THREE.Vector3(0, 0.4, 0), 3.2);
}

/** Advance the camera tween; call every frame before controls.update(). */
export function updateCameraTween(dt) {
  if (!tween) return;
  tween.t += dt / tween.dur;
  const k = easeInOutCubic(Math.min(1, tween.t));
  camera.position.lerpVectors(tween.fromPos, tween.toPos, k);
  controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
  if (tween.t >= 1) {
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

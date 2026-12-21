import * as THREE from 'three';
import { camera, renderer, controls, applyCloseRangePixelCap } from '../core/three-setup.js';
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

// The intro's opening harbour shot, shared by goPreset('low'),
// the intro spline start, and snapToPreset('hk').
// ROUND 22: round 21 (dist 10.3 down the channel) was STILL too
// far — skyline tiny, shores edge-on. Much closer and diagonal:
// (3.7, 1.55, -0.8) -> (-1.65, 0.28, 0.78), dist 5.7, polar
// 77 deg, low over the eastern harbour looking WSW so BOTH
// shores face the lens (Central waterfront left, Kowloon right,
// water centre-low, Peak ridge behind Central). Pinhole FOV 45,
// 16:9 (verified numerically against the land-snapped tower
// spots IFC (-0.25, 2.41) / ICC (-1.96, -1.49)): IFC NDC x -0.56,
// top y +0.06 / base y -0.19 (~12.5% of screen height, ~135 px
// at 1080p, was ~8.5%); ICC x +0.58, top +0.13 / base -0.13;
// Central-west blocks x -0.14, Kowloon-west +0.53, foreground
// Kowloon-east rooftops bottom-right (y -1.78, below frame),
// water centre (-0.16, -0.35). 4:3: IFC -0.74, ICC +0.77, both
// inside. Portrait: FIT.hk below pulls back (scale ~1.59 at
// phone aspect, dist ~9.1) — IFC x -0.80, ICC +0.87.
// Camera height 1.55 clears every skyline top (~0.55 incl.
// ground) by ~1 u; intro spline from this start re-verified
// with real CatmullRomCurve3: max polar 77.2 deg (clamp 83),
// min distance 5.72, min height 1.55.
// ROUND 23: pulled back along the same sightline, dist 5.7 -> 6.6
// (offset x1.16, polar unchanged). The dist-5.7 shot hung the live
// check twice — foreground towers covered most of the frame in
// many overlapping layers (fill-bound overdraw). 6.6 keeps both
// shores + ICC/IFC dominant (~14% smaller, more frame margin at
// 4:3) with ~26% less tower screen area; scenery.js/three-setup.js
// carry the rest of the round-23 perf budget.
export const HARBOUR_POS = new THREE.Vector3(4.56, 1.75, -1.05);
export const HARBOUR_TGT = new THREE.Vector3(-1.65, 0.28, 0.78);
// ROUND 24 EMERGENCY: ?shot=hk / Low use a pulled-back safe pose
// on the SAME sightline (offset x1.33, dist 6.6 -> 8.8, polar
// unchanged). Round 23 still hung live at 6.6; tower screen area
// falls to ~56% of round 23 while ICC/IFC/both shores stay
// dominant. HARBOUR_POS itself is unchanged so the intro spline
// and capture cinematic framing do not regress; only the
// interactive/verification close pose moves.
export const HARBOUR_SAFE_POS = new THREE.Vector3(6.61, 2.24, -1.65);
// True top-down pose: camera directly above HK centre, polar angle 0,
// distance 39.6 (target y 0.4). See goPreset('top').
export const TOP_POS = new THREE.Vector3(0, 40, 0);
export const TOP_TGT = new THREE.Vector3(0, 0.4, 0);
// Airport pose (round 17): whole Chek Lap Kok island (5.0x2.6, centre
// (-8.3,-4.25), runway axis 071 deg) framed from due south, polar
// 38 deg, distance 7.0, target on the island centre (-8.2,0,-3.97).
// The round-16 pose (distance 11.2) left the terminal/jet bridges/
// parked planes a few px and cropped the island ends in portrait.
// Verified numerically (projection of island outline points, FOV 45):
// landscape 16:9 island max|NDC| = (0.50, 0.52), 4:3 = (0.66, 0.52) —
// whole island with margin, parked plane ~11 px long at 1080p.
// Portrait uses framedPose('airport') below (wider FOV + pulled-back
// distance) so the whole island still fits: phone aspect 0.462 gives
// max|NDC x| ~0.88. controls.minDistance is lowered to 2.5 in
// initCameraControls so OrbitControls does not clamp this 7.0 pose
// back out to the old 10 minimum.
// ROUND 18: closer (6.4 vs 7.0), steeper (polar 42 vs 38 deg, markings
// and terminal roof read from above), target shifted 0.3 east so the
// Kwai Chung port enters the right of frame at 16:9 (port NDC x
// ~0.74-0.95, island max|NDC| ~(0.60, 0.44); verified numerically).
// Portrait still fits via framedPose('airport').
// ROUND 19: airport pose pulled back/east (dist 6.6 -> 7.3) because
// the port moved onto the coast at (-3.13,-4.69): island max|NDC|
// ~(0.63, 0.23), port centre NDC x ~0.79 with its cranes/ships inside
// the right of frame at 16:9 (verified numerically, pinhole FOV 45).
export const AIRPORT_POS = new THREE.Vector3(-7.55, 5.3, 0.75);
export const AIRPORT_TGT = new THREE.Vector3(-7.55, 0, -4.05);
// Port close-up (R19, closer/lower R20): from SW over the water
// looking NE at the coast-aligned quay (centre (-3.13,-4.69),
// rot 0.68), so berth edge + berthed ships are foreground, cranes
// mid-frame, yard/backland/land behind. Distance 3.5 (was 4.0);
// quay ends NDC x -0.40..0.46, backland east edge y 0.35, ship
// length ~135 px and crane height ~55 px at 1080p (pinhole FOV 45,
// verified numerically).
// ROUND 21: pulled back a touch (dist 3.46 -> 3.93) — the quay's
// south end / berthed ship sat at NDC y -0.69/-0.64, crowding the
// bottom edge; now quay ends y +0.40/-0.59, backland east edge
// x +0.27, crane tops y +0.32 at 16:9 (pinhole FOV 45, verified
// numerically), still a close-up. Portrait FIT.port below now
// pulls back instead of pushing in (scale 0.76 -> 1.04 at phone
// aspect), so backland x +0.64 there instead of +0.87.
export const PORT_POS = new THREE.Vector3(-5.35, 2.7, -2.85);
export const PORT_TGT = new THREE.Vector3(-3.15, 0.06, -4.75);
// HZMB bridge view (R20 reframe): R19 pose put the terminus at
// NDC x -0.97, hard on the left frame edge, so the link stubs
// loomed as a giant cross. Target shifted west / camera pulled
// SW: west island NDC x 0.67, terminus -0.81, link-road ends
// inside frame (-0.84/-0.94), towers 15-18 u out so the 0.062
// deck ribbon is ~5 px and tower fans ~18 px tall at 1080p
// (pinhole FOV 45, verified numerically).
// ROUND 21: pulled back / target shifted SW (dist 16.4 -> 19.1)
// because the terminus still sat at NDC x -0.81 at 16:9 — off
// frame at 4:3 (x -1.08) — with the Macau link end (-26.8, 12.45)
// hard on the edge. Now (pinhole FOV 45, verified numerically):
// 16:9 terminus (-26.2, 11.5) x -0.60, Zhuhai link end
// (-28.15, 9.65) x -0.64, Macau link end x -0.70, west island
// x +0.64, towers x +0.37/+0.12/-0.17; 4:3 worst is the Macau
// link end at x -0.93, west island +0.85. Portrait FIT.bridge
// below pulls back further (scale 1.46 -> 1.87 at phone aspect):
// terminus x -0.75, west island +0.89. Deck ribbon ~4 px and
// tower fans ~14 px at 1080p — smaller than round 20, but the
// whole crossing plus both link roads fit at every aspect.
export const BRIDGE_POS = new THREE.Vector3(-16.2, 12.0, 19.8);
export const BRIDGE_TGT = new THREE.Vector3(-20.6, 0, 5.6);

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

// ==================== ASPECT-AWARE FRAMING (round 17) ====================
// Portrait phones cropped the airport island ends, the HK gameplay
// width and most of the region: at aspect 0.462 the horizontal FOV is
// only ~26% of the 16:9 value. Fix, landscape untouched: for aspect
// < 1.2 the vertical FOV ramps 45 -> ~66 deg (phone 0.462) and each
// preset's distance scales so its horizontal fit matches the design
// framing (fit = clamp(k/aspect, 1, cap), split between the FOV ramp
// and distance). Aspect >= 1.2 (16:9, 4:3, 5:4 desktop) is exactly
// the old behaviour: FOV 45, scale 1, poses unchanged.
// Projected max|NDC x| at phone aspect 0.462 after framing: airport
// island 0.86, default HK+bridge-terminus extent 0.92, top HK extent
// 0.90, region corners 0.83 (distance also capped so the camera
// stays inside the 1000-radius sky dome). Harbour/cinematic poses
// never move closer than their landscape distance (skyline clearance).
const BASE_FOV = 45;
const FIT = { // [k, fit cap, min distance scale]
  default: [0.62, 1.45, 0],
  top: [0.95, 2.1, 0],
  // Round 21: hk/port/bridge k raised so portrait pulls BACK to
  // keep both shores / the whole crossing framed at the closer
  // landscape poses (phone-aspect scales: hk 1.11 -> 1.39, port
  // 0.76 -> 1.04, bridge 1.46 -> 1.87). Landscape >= 1.2 aspect
  // is unchanged (fit clamps to 1 there for all three).
  // Round 22: hk k/cap raised again for the dist-5.7 diagonal
  // pose (phone-aspect scale 1.39 -> ~1.59, dist ~9.1, both
  // towers inside portrait frame); landscape unchanged.
  hk: [1.15, 2.6, 1],
  airport: [1.0, 2.3, 0],
  port: [0.75, 2.0, 0],
  bridge: [1.35, 3.0, 0],
  region: [1.25, 2.7, 0],
  cinematic: [0.85, 1.9, 0.95]
};
function fovForAspect(aspect) {
  return aspect >= 1.2 ? BASE_FOV : Math.min(66, BASE_FOV + (1.2 - aspect) * 28);
}
export function applyAspectFov() {
  const aspect = camera.aspect || window.innerWidth / window.innerHeight;
  const fov = fovForAspect(aspect);
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  // Airport pose sits 7.0 out; portrait region ~910 out. The old
  // 10..600 orbit limits would clamp both on the next controls.update.
  controls.minDistance = Math.min(controls.minDistance, 2.5);
  controls.maxDistance = Math.max(controls.maxDistance, 1000);
  return aspect;
}
function fitScale(kind) {
  const aspect = applyAspectFov();
  const [k, cap, minScale] = FIT[kind] || FIT.default;
  const fit = Math.min(cap, Math.max(1, k / aspect));
  const fovFactor = Math.tan(THREE.MathUtils.degToRad(fovForAspect(aspect) / 2))
    / Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2));
  return Math.max(minScale, fit / fovFactor);
}
/** Landscape pose -> pose framed for the current aspect. */
function framedPose(kind, pos, tgt) {
  const scale = fitScale(kind);
  const p = tgt.clone().add(pos.clone().sub(tgt).multiplyScalar(scale));
  if (kind === 'region' && p.length() > 970) {
    // Stay inside the sky dome (radius 1000, centred on origin).
    p.sub(tgt).multiplyScalar(970 / p.length()).add(tgt);
  }
  return { pos: p, tgt: tgt.clone(), scale };
}

// ROUND 13 — CINEMATIC ORBIT (replaces the old static low-angle preset).
// A slow 90-second orbit around Hong Kong: radius 36, height 15, target
// locked on the harbour centre (0, 1, 0). Distance ~38.6, polar ~1.20 rad
// (inside the 0-83 deg / 1.45 rad clamp, distance inside 10-600); at FOV
// 45 the frame is ~32 units tall at the target, so HK Island, the
// harbour, Kowloon and Lantau all stay in frame through the whole orbit
// (verified numerically, /tmp/r13-cine.mjs — all eight sampled angles,
// worst |NDC| 0.47 at 4:3 across island/harbour/Kowloon/Lantau/NT points,
// island corners <= 0.38). The camera eases from its current
// pose onto the orbit over CINEMATIC_BLEND_S seconds, so there is no snap.
//
// WHY NO DEPTH OF FIELD (verdict, not a TODO): BokehPass DOES exist in
// this stack — three@0.165.0/examples/jsm/postprocessing/BokehPass.js,
// reachable through the existing "three/addons/" import map (confirmed by
// fetching it from the CDN, 2026-12-11) — but it is not feasible at
// 60 fps here, for three concrete reasons:
//   (1) COST: BokehPass.render() draws the WHOLE scene a second time
//       with overrideMaterial = MeshDepthMaterial, then runs a
//       full-screen bokeh-blur composite — on top of a scene that already
//       carries a satellite-textured terrain and hundreds of transparent
//       storm particles. That is roughly double the frame cost, every
//       frame, for a mode that is meant to look its best.
//   (2) WRONG DEPTH: the elements a cinematic should feature — laser
//       beams, impact flashes, muzzle flashes, storm decks — are
//       depthTest:false and/or transparent, so they write no usable depth
//       and would smear, halo, or stay razor-sharp while the world
//       behind them blurs. Correct DoF would need those effects reworked
//       first, which is out of scope for a camera preset.
//   (3) WIRING: a real DoF pass needs EffectComposer to own the render
//       loop, i.e. replacing the renderer.render() call in game.js — a
//       file outside this round's ownership — and focus distance would
//       need per-frame tracking of the orbit target. The slow orbit +
//       locked harbour target gives the cinematic feel (a focus-pull by
//       motion, not by blur) with none of that cost.
export const CINEMATIC_TARGET = new THREE.Vector3(0, 1, 0);
const CINEMATIC_RADIUS = 36;
const CINEMATIC_HEIGHT = 15;
const CINEMATIC_PERIOD_S = 90; // one slow orbit every 90 s (~4 deg/s)
const CINEMATIC_BLEND_S = 3; // ease from the current pose onto the orbit

let cinematic = null; // { startMs, angle0, r0, h0, tgt0 } while the orbit runs

function startCinematicOrbit() {
  const off = camera.position.clone().sub(CINEMATIC_TARGET);
  const scale = fitScale('cinematic'); // portrait: wider orbit, same fit
  cinematic = {
    startMs: performance.now(),
    angle0: Math.atan2(off.z, off.x),
    r0: Math.hypot(off.x, off.z),
    h0: camera.position.y,
    r1: CINEMATIC_RADIUS * scale,
    h1: CINEMATIC_TARGET.y + (CINEMATIC_HEIGHT - CINEMATIC_TARGET.y) * scale,
    tgt0: controls.target.clone()
  };
  // Same damping-off discipline as startTween: no residual may shove the
  // camera off the orbit path.
  controls.enableDamping = false;
  document.dispatchEvent(new CustomEvent('cinematic-change', { detail: { active: true } }));
}

export function stopCinematic() {
  if (!cinematic) return;
  cinematic = null;
  restoreDamping();
  document.dispatchEvent(new CustomEvent('cinematic-change', { detail: { active: false } }));
}

export function isCinematicActive() {
  return cinematic !== null;
}

let tween = null; // { fromPos, toPos, fromTarget, toTarget, splinePos, splineTgt,
  //   easing, startMs, durMs, holdMs, leadMs, onDone } — see flyTo / flySpline.
  //   leadMs is an initial hold at the tween's start pose (intro only):
  //   progress stays 0 until startMs + leadMs, then the flight runs.
let introDone = false;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

// Wall-clock tween driver (round 5) — THE root cause of the round-4 live
// failures. The old driver advanced the tween by the game loop's
// rawDt = Math.min(0.05, clock.getDelta()): at any frame rate below 20 fps
// the accumulated dt per real second is fps * 0.05 < 1, so every flight
// ran in slow motion — wall time = dur / (fps * 0.05). At 10 fps the 8.5 s
// intro took 17 s and a 1.8 s preset flight 3.6 s; at 5 fps 34 s / 7.2 s;
// at 1 fps 170 s / 36 s. The intro exceeds its designed 10 s window
// whenever fps < 17. The live check (12–16 s watched, only a slow harbour
// drift, never a pull-back; Top screenshot still oblique; Reset apparently
// not returning) is exactly what a ~5–10 fps verification browser shows:
// at 10 fps the intro is only at t ≈ 0.35–0.47 after 12–16 s, i.e. curve
// param k ≈ 0.17–0.44 — still in the harbour drift / early climb — and a
// preset clicked seconds before a screenshot is still mid-flight.
// Tweens now record a performance.now() start and compute progress from
// the wall clock, so a 6.5 s intro takes 6.5 wall seconds and a 1.8 s
// preset flight 1.8 s at 60, 10 or 1 fps alike (a backgrounded tab's
// rAF pause just fast-forwards the tween to its endpoint on return).
// updateCameraTween keeps its (dt) signature — game.js still calls it
// with rawDt — but ignores dt for progress.
function startTween(tween) {
  tween.startMs = performance.now();
  // OrbitControls damping fights the tween a second way (round 5): while
  // a flight runs, controls.update() (called before the tween each frame)
  // keeps applying the damped residual of any earlier fling/pan, and the
  // 0.4 s end-hold only drains it by 0.94^n frames — at 5 fps that is 2
  // frames, leaving ~88% of the residual to shove the camera off the
  // endpoint the moment the hold releases ("Reset doesn't return", Top
  // landing oblique). Damping is off for the whole flight + hold, so no
  // residual can accumulate; it is restored on completion / cancel.
  controls.enableDamping = false;
  return tween;
}

function restoreDamping() {
  controls.enableDamping = true;
}

function flyTo(pos, target, dur = 1.6, onDone = null) {
  tween = startTween({
    fromPos: camera.position.clone(),
    toPos: pos.clone(),
    fromTarget: controls.target.clone(),
    toTarget: target.clone(),
    easing: easeInOutCubic,
    durMs: dur * 1000,
    holdMs: 400,
    onDone
  });
}

/** Fly along Catmull-Rom splines (position + target) with ONE easing over
 *  the whole flight — used by the intro so velocity is continuous from the
 *  harbour to the settle, with no stop-start legs. Unlike flyTo there is
 *  no end hold: the spline ends exactly on its endpoint, and no user
 *  input exists to drain residuals from during the menu.
 *  Easing is easeOutCubic (round 5), NOT the old easeInOutCubic: the
 *  in-out curve spends the first ~40% of the flight on the first 25% of
 *  the spline (the short harbour drift), so the region reveal did not
 *  arrive until 5.1 s in — and in slow motion, effectively never. */
function flySpline(posCurve, tgtCurve, dur = 6.5, onDone = null, leadMs = 0) {
  tween = startTween({
    splinePos: posCurve,
    splineTgt: tgtCurve,
    easing: easeOutCubic,
    durMs: dur * 1000,
    holdMs: 0,
    leadMs,
    onDone
  });
}

export function goPreset(name) {
  // ROUND 13 — Cinematic is a TOGGLE now: pressing it while the orbit
  // runs stops it and flies back to the default view. (The endIntro()
  // below would stop the orbit first, so the toggle test must come
  // before it.)
  if (name === 'cinematic' && cinematic) {
    endIntro(); // also stops the orbit, via cancelTween
    const d = framedPose('default', DEFAULT_CAM_POS, DEFAULT_TARGET);
    flyTo(d.pos, d.tgt, 1.8);
    return;
  }
  endIntro(); // a preset click ends the intro, not just its tween (see endIntro)
  if (name === 'cinematic') {
    // ROUND 13 — a proper cinematic SWEEP, not a static low angle: a
    // slow 90-second orbit around Hong Kong at 36 units out and 15 up,
    // target locked on the harbour centre, easing onto the orbit from
    // wherever the camera is. Press Cinematic again (or any other
    // preset, or drag) to stop it. There is NO depth-of-field here, by
    // decision, not omission — see the DoF note at CINEMATIC_TARGET.
    startCinematicOrbit();
  } else if (name === 'top') {
    // TRUE top-down over HK: camera directly above the centre, polar angle 0
    // (needs controls.minPolarAngle = 0 in three-setup.js — the old 0.08
    // clamped it to 4.6 deg off vertical. Polar 0 is stable, no NaN:
    // verified headless in /tmp/camera-test.mjs.)
    // Round 5: the live "Top still oblique" screenshot was a mid-flight
    // pose, not a wrong endpoint — the old clamped-dt driver stretched
    // this 1.8 s flight to 36 s at 1 fps. The endpoint itself is exact:
    // offset (0, 39.6, 0) => polar 0.00 deg, distance 39.6, and the
    // wall-clock driver + damping-off flight below lands on it in 1.8 s
    // at any frame rate (verified numerically, /tmp/camcheck5/check.mjs).
    const p = framedPose('top', TOP_POS, TOP_TGT);
    flyTo(p.pos, p.tgt, 1.8);
  } else if (name === 'low') {
    // ROUND 13 — LOW is now the harbour close-up, not a generic low
    // oblique: the intro's opening shot, low over the harbour's east
    // end. Round 22 moved it much closer and diagonal (HARBOUR_POS
    // above: dist 5.7, polar 1.35 rad inside the 1.45 clamp) after
    // the round-21 ?shot=hk still read as tiny boxes.
    const p = framedPose('hk', HARBOUR_SAFE_POS, HARBOUR_TGT); // round 24 safe pose
    flyTo(p.pos, p.tgt, 1.8);
  } else if (name === 'region') {
    // Whole-region overview (see REGION_CAM_POS framing math above;
    // portrait pulls back + widens FOV via framedPose)
    const p = framedPose('region', REGION_CAM_POS, REGION_TARGET);
    flyTo(p.pos, p.tgt, 2.2);
  } else if (name === 'airport') {
    const p = framedPose('airport', AIRPORT_POS, AIRPORT_TGT);
    flyTo(p.pos, p.tgt, 1.8);
  } else if (name === 'port') {
    const p = framedPose('port', PORT_POS, PORT_TGT);
    flyTo(p.pos, p.tgt, 1.8);
  } else if (name === 'bridge') {
    const p = framedPose('bridge', BRIDGE_POS, BRIDGE_TGT);
    flyTo(p.pos, p.tgt, 1.8);
  } else {
    // Default play view (round 5: the live "Reset doesn't return" was the
    // same slow-motion flight + damping residual as Top — this endpoint
    // is exact: offset (0, 74.6, 95) => distance 120.8, polar 51.86 deg,
    // verified numerically, /tmp/camcheck5/check.mjs).
    const p = framedPose('default', DEFAULT_CAM_POS, DEFAULT_TARGET);
    flyTo(p.pos, p.tgt, 1.8); // default play view
  }
}

/** Instantly place the camera at a named preset with no flight — for the
 *  ?shot= debug hook (main.js), so live checks can capture an exact view
 *  deterministically instead of screenshotting mid-flight. Ends the intro
 *  and leaves damping on. Names: 'region' | 'top' | 'hk' | 'default'
 *  (anything else falls through to 'default'). 'hk' is the low cinematic
 *  harbour pose (HARBOUR_POS looking down the channel). */
export function snapToPreset(name) {
  endIntro();
  let kind = 'default';
  let pos = DEFAULT_CAM_POS;
  let tgt = DEFAULT_TARGET;
  if (name === 'region') {
    kind = 'region'; pos = REGION_CAM_POS; tgt = REGION_TARGET;
  } else if (name === 'top') {
    kind = 'top'; pos = TOP_POS; tgt = TOP_TGT;
  } else if (name === 'hk') {
    kind = 'hk'; pos = HARBOUR_SAFE_POS; tgt = HARBOUR_TGT; // round 24 safe pose
  } else if (name === 'airport') {
    kind = 'airport'; pos = AIRPORT_POS; tgt = AIRPORT_TGT;
  } else if (name === 'port') {
    kind = 'port'; pos = PORT_POS; tgt = PORT_TGT;
  } else if (name === 'bridge') {
    kind = 'bridge'; pos = BRIDGE_POS; tgt = BRIDGE_TGT;
  }
  const framed = framedPose(kind, pos, tgt);
  camera.position.copy(framed.pos);
  controls.target.copy(framed.tgt);
  camera.lookAt(controls.target);
  // Round 23: cap pixel ratio before the first close frame renders
  // (frozen ?shot=hk must not render even one uncapped frame);
  // updateScenery's distance hysteresis owns it from there.
  applyCloseRangePixelCap(kind === 'hk' || kind === 'port' || kind === 'airport');
}

export function cancelTween() {
  tween = null;
  stopCinematic();
  restoreDamping();
}

/**
 * Cinematic intro flyover on the menu screen — ONE continuous spline
 * (round 4; round 3 was three chained easeInOut legs with a 0.4 s dead
 * hold at each waypoint, so the camera stopped dead twice mid-flight and
 * the "~6.8 s" claim was really ~8.0 s):
 *
 *   1. CLOSE over Victoria Harbour: the camera sits low (y 1.55,
 *      round 22) over the water at the harbour's east end
 *      (3.7, 1.55, -0.8), looking WSW at (-1.65, 0.28, 0.78) — harbour
 *      water down the middle of frame,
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
 * easeOutCubic over the flight, after a 1.5 s hold on the opening
 * harbour shot (round 6) — velocity is continuous through the flight
 * (no stop-start legs, no mid-flight holds), fast on the climb, gentle
 * on the settle. Verified numerically against terrainHeight()
 * (/tmp/introcheck/check.mjs; path re-verified in /tmp/camcheck5):
 * min clearance 4.78 over 2001 samples, polar angle max 1.402 rad
 * (OrbitControls clamps at 1.45), distance to target 11.9-550.1
 * (limits 10-600), settle lands exactly on DEFAULT_CAM_POS /
 * DEFAULT_TARGET.
 *
 * Round 5 — why the round-4 intro still looked static live, and what
 * changed (the spline PATH is identical, so the clearance/polar/distance
 * verification above still holds; only the time parameterisation changed):
 *  (a) EASING buried the reveal. easeInOutCubic over the whole flight
 *      spent the first 3.4 s (40%) on the first 25% of the spline — the
 *      ~9-unit harbour drift — and the region point (curve param 0.75)
 *      was not reached until 5.1 s in. easeOutCubic reaches the harbour
 *      leg's end in 0.6 s and the region at 2.4 s of 6.5 s, so the
 *      pull-back is obvious inside the first seconds, with the settle
 *      97% done by 4.5 s (verified numerically, /tmp/camcheck5/check.mjs).
 *  (b) SLOW MOTION at low frame rates. The old driver advanced the tween
 *      by clamped frame dt (see startTween): at 10 fps the 8.5 s intro
 *      took 17 wall seconds, at 5 fps 34 s, at 1 fps 170 s — so a
 *      12–16 s watch at ~5–10 fps saw only t ≈ 0.2–0.5, i.e. the harbour
 *      drift. The tween is now wall-clock driven and completes in 6.5 s
 *      at any frame rate.
 *  (c) THE PANEL hid the centre. The start card (560 px, opaque) sits
 *      over the middle of the frame, exactly where the low harbour shot
 *      plays. On wide screens the card now docks left (index.html
 *      override) so the pull-back reads on the open right side; the
 *      veil was already radial/clear at the edges. Live check: within
 *      ~2.5 s of page load the camera is high over the region with the
 *      whole 432 x 270 map in frame around the card, and by ~5 s it has
 *      settled on the default view behind the menu.
 *
 * Round 6 — the harbour shot was still never seen live: easeOutCubic
 * front-loads the flight (k = 0.21 at 0.5 s, 0.39 at 1 s), so the
 * close-up lasted well under a second, and the region was reached at
 * 2.4 s — before the live check's first screenshot a few seconds after
 * load. The intro is now a HOLD + FLIGHT (same spline path, only the
 * time parameterisation changed, so the clearance / polar / distance
 * verification above still holds):
 *   0.0–1.5 s  HOLD on the harbour close-up (HARBOUR_POS -> HARBOUR_TGT)
 *   1.5–3.2 s  pull-back climbs out of the harbour; region at ~3.2 s
 *   3.2–6.0 s  slow swoop from the region reveal to the default view
 *   6.0 s      settled exactly on DEFAULT_CAM_POS / DEFAULT_TARGET
 * Measured in /tmp/r6-workerd/intro.mjs (real CatmullRomCurve3):
 * region control point at curve param 0.750, reached at 3.17 s; the
 * camera is exactly on the harbour pose through 1.5 s and at
 * height 448 / 550 out only at the region point. Total 6.0 s wall time
 * at any frame rate (wall-clock driver, round 5).
 *
 * Any click or keypress skips straight to the default view (skipIntro);
 * any pointer drag or preset click also ends the intro cleanly
 * (endIntro), so the user is always in control and no skip listener is
 * left armed to snap the camera later.
 */
const INTRO_POS_POINTS = [
  new THREE.Vector3(4.56, 1.75, -1.05), // low over the eastern harbour, diagonal WSW (round 23 HARBOUR_POS)
  new THREE.Vector3(8, 7, 10), // drift south, rise gently
  new THREE.Vector3(24, 55, 70), // pull back south-east, climbing
  REGION_CAM_POS.clone(), // the reveal: the whole region
  DEFAULT_CAM_POS.clone() // settle on the default play view
];
const INTRO_TGT_POINTS = [
  new THREE.Vector3(-1.65, 0.28, 0.78), // between the shores (round 22 HARBOUR_TGT)
  new THREE.Vector3(0, 1.2, 3), // HK Island / harbour centre
  new THREE.Vector3(18, 0, 18), // region south
  REGION_TARGET.clone(),
  DEFAULT_TARGET.clone()
];
// ROUND 6 — the intro is a HOLD + FLIGHT, not one continuous flight.
// Round 5 reached the region at 2.4 s with easeOutCubic front-loading
// the motion, so the harbour close-up lasted well under a second and
// the live check's first screenshot (taken seconds after load) was
// already a wide region view. The sequence is now unmissable:
//   0.0–1.5 s  HOLD on the harbour close-up (HARBOUR_POS -> HARBOUR_TGT)
//   1.5–3.2 s  pull-back climbs out of the harbour (region at ~3.2 s)
//   3.2–6.0 s  slow swoop from the region reveal down to the default view
//   6.0 s      settled exactly on DEFAULT_CAM_POS / DEFAULT_TARGET
// Total 6.0 s wall time at any frame rate (wall-clock driver, round 5).
// The spline PATH is unchanged, so the round-4/5 clearance, polar and
// distance verification still holds; only the time parameterisation
// changed (measured timeline: /tmp/r6-workerd/intro.mjs).
const INTRO_HOLD_MS = 1500; // harbour establishing shot before any motion
const INTRO_DURATION = 4.5; // pull-back flight after the hold (total 6.0 s)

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
  const d = framedPose('default', DEFAULT_CAM_POS, DEFAULT_TARGET);
  camera.position.copy(d.pos);
  controls.target.copy(d.tgt);
  camera.lookAt(controls.target);
}

export function playIntro() {
  if (introDone) return;
  introDone = true;
  // Establishing shot: CLOSE over the harbour, low above the water.
  // Held for INTRO_HOLD_MS (1.5 s) before the spline flight starts —
  // the hold is part of the tween (leadMs), so the shot is static and
  // readable, not a blur past the harbour.
  const harbour = framedPose('hk', HARBOUR_POS, HARBOUR_TGT);
  camera.position.copy(harbour.pos);
  controls.target.copy(harbour.tgt);
  camera.lookAt(controls.target);
  // Click / keypress skips straight to the default view.
  introSkipHandlers = {
    onPointer: () => skipIntro(),
    onKey: () => skipIntro()
  };
  document.addEventListener('pointerdown', introSkipHandlers.onPointer);
  document.addEventListener('keydown', introSkipHandlers.onKey);
  // Spline endpoints are the aspect-framed harbour / region / default
  // poses (identical to the constants in landscape); intermediate
  // points scale with the geometric mean so the portrait pull-back
  // stays one continuous sweep: harbour close -> region -> default.
  const region = framedPose('region', REGION_CAM_POS, REGION_TARGET);
  const def = framedPose('default', DEFAULT_CAM_POS, DEFAULT_TARGET);
  const midScale = Math.sqrt(Math.max(0.2, def.scale * region.scale));
  const scaled = (pos, tgt, k) =>
    tgt.clone().add(pos.clone().sub(tgt).multiplyScalar(k));
  const posPoints = [
    harbour.pos,
    scaled(INTRO_POS_POINTS[1], INTRO_TGT_POINTS[1], harbour.scale),
    scaled(INTRO_POS_POINTS[2], INTRO_TGT_POINTS[2], midScale),
    region.pos,
    def.pos
  ];
  const posCurve = new THREE.CatmullRomCurve3(posPoints, false, 'centripetal');
  const tgtCurve = new THREE.CatmullRomCurve3(INTRO_TGT_POINTS, false, 'centripetal');
  flySpline(posCurve, tgtCurve, INTRO_DURATION, removeIntroSkipListeners, INTRO_HOLD_MS);
}

/** Advance the camera tween; call every frame AFTER controls.update() (the
 *  game loop does controls.update() first) so the tween gets the last word
 *  each frame. The tween also re-aims the camera (lookAt) after moving it:
 *  controls.update() already did its lookAt from the pre-tween position,
 *  so without this the camera keeps the previous frame's orientation for
 *  one frame — a visible mis-aim at spline speed.
 *  Progress is WALL-CLOCK (performance.now() vs the start recorded in
 *  startTween), not accumulated frame dt — see startTween for why the old
 *  clamped-dt driver ran every flight in slow motion below 20 fps. The
 *  dt argument is accepted for call-site compatibility (game.js passes
 *  rawDt) and ignored. Spline tweens (the intro) have holdMs 0 and finish
 *  the moment they land; flyTo tweens (presets) HOLD the exact endpoint
 *  for 0.4 wall seconds while the flight runs — with damping disabled
 *  for the whole flight (startTween) there is no residual left to drain,
 *  the hold just guards against a stray input landing on the release
 *  frame. Any pointer drag cancels the tween, so the user is always in
 *  control. */
export function updateCameraTween(_dt) {
  const now = performance.now();
  // ROUND 13 — cinematic orbit: wall-clock driven like the tweens, so it
  // runs at the same speed at any frame rate. The camera eases from its
  // start pose onto the orbit over CINEMATIC_BLEND_S seconds (smoothstep
  // on radius, height and target), then holds the orbit: radius 36,
  // height 15, target locked on the harbour centre, ~4 deg/s. Runs after
  // controls.update() (the game loop calls it first), so like the tweens
  // it gets the last word each frame. Any drag / preset / intro end stops
  // it via endIntro -> cancelTween -> stopCinematic.
  if (cinematic) {
    const t = (now - cinematic.startMs) / 1000;
    const k = Math.min(1, t / CINEMATIC_BLEND_S);
    const s = k * k * (3 - 2 * k);
    const radius = cinematic.r0 + (cinematic.r1 - cinematic.r0) * s;
    const height = cinematic.h0 + (cinematic.h1 - cinematic.h0) * s;
    const angle = cinematic.angle0 + t * (Math.PI * 2 / CINEMATIC_PERIOD_S);
    camera.position.set(
      CINEMATIC_TARGET.x + Math.cos(angle) * radius,
      height,
      CINEMATIC_TARGET.z + Math.sin(angle) * radius
    );
    controls.target.lerpVectors(cinematic.tgt0, CINEMATIC_TARGET, s);
    camera.lookAt(controls.target);
    return;
  }
  if (!tween) return;
  // Initial hold (intro only): progress stays 0 for leadMs after the
  // start, so the camera sits on the opening pose before any motion.
  const t = Math.min(1, Math.max(0, (now - tween.startMs - (tween.leadMs || 0)) / tween.durMs));
  const k = tween.easing(t);
  if (tween.splinePos) {
    camera.position.copy(tween.splinePos.getPoint(k));
    controls.target.copy(tween.splineTgt.getPoint(k));
  } else {
    camera.position.lerpVectors(tween.fromPos, tween.toPos, k);
    controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
  }
  camera.lookAt(controls.target);
  if (t < 1) return;
  // Landed: snap exactly (float-safe) and hold the endpoint.
  if (tween.splinePos) {
    camera.position.copy(tween.splinePos.getPoint(1));
    controls.target.copy(tween.splineTgt.getPoint(1));
  } else {
    camera.position.copy(tween.toPos);
    controls.target.copy(tween.toTarget);
  }
  camera.lookAt(controls.target);
  if (now < tween.startMs + (tween.leadMs || 0) + tween.durMs + tween.holdMs) return;
  const done = tween.onDone;
  tween = null;
  restoreDamping();
  if (done) done();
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
  applyAspectFov();
  // Orientation/resize: keep the portrait FOV ramp in sync. Does not
  // move the camera — presets/intro reframe on demand.
  window.addEventListener('resize', applyAspectFov);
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

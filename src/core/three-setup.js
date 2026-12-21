import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PRESENTATION } from './config.js';

// ==================== THREE.JS SETUP ====================
export const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, PRESENTATION.maxPixelRatioHigh));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // round 24: PCF, not PCFSoft (close-view fill budget)
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15; // golden-hour warmth (was 1.05)
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);

export const scene = new THREE.Scene();
// The scenery world is far bigger than the 30-unit playable map (mainland
// to the north/west, Taiwan ~250 units east), so the fog and the camera
// far plane must reach it; the playable area itself stays inside fog near.
//
// Fog 80 -> 2000 (was 55 -> 380, which washed the region out: at the old
// maxDistance 260 the fog factor was (260-55)/325 = 63%). Linear fog factor
// is (d-80)/1920: 8.9% at 250, 14.1% at 350, 24.5% at 550 (farthest region
// corner from the overview camera), 0% across the playable area.
scene.fog = new THREE.Fog(0x9db8cc, 80, 2000);

// Camera far 2200 covers the 1000-radius sky dome from the farthest allowed
// viewpoint (maxDistance 600 -> dome surface at most ~1600 away); near 0.5
// keeps depth precision sane over that range (closest orbit is 10 units).
export const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 2200);
// Default play view (round 3): pulled back to ~121 units out, due south of
// Hong Kong — the game is the whole region now, not a close-up of the
// island. Must match DEFAULT_CAM_POS in systems/camera-controls.js;
// FOV stays 45 deg (see that file for the framing numbers).
camera.position.set(0, 75, 95);

// Orbit camera — drag to orbit, wheel / pinch to zoom, right-drag also works.
export const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.4, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 10;
controls.maxDistance = 600; // region overview sits ~480 out; 260 could not frame the 432-wide region
controls.maxPolarAngle = 1.45; // never go below the horizon
controls.minPolarAngle = 0; // true top-down (Top preset, polar 0) must not be clamped; verified stable, no NaN — /tmp/camera-test.mjs
controls.enablePan = true; // the 432-wide region must be explorable, not HK-locked
controls.screenSpacePanning = true; // drag-the-map panning (screen-space, not world-up)

// Lighting — sun + sky bounce + soft ambient. Intensities are driven by
// setStormMood() in world/sky.js as storms approach.
// GOLDEN HOUR default: low warm sun from the west-southwest (26, 14, 12 —
// ~28° elevation) in warm amber 0xffd9a8, so the long terrain shadows and
// the harbour read cinematic from the default camera.
export const sunLight = new THREE.DirectionalLight(0xffd9a8, 2.4);
sunLight.position.set(26, 14, 12);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024); // round 24: 1M texels, was 4M
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 80;
sunLight.shadow.camera.left = -22;
sunLight.shadow.camera.right = 22;
sunLight.shadow.camera.top = 22;
sunLight.shadow.camera.bottom = -22;
sunLight.shadow.bias = -0.0004;
sunLight.shadow.radius = 4;
scene.add(sunLight);

export const hemiLight = new THREE.HemisphereLight(0xbfd8ff, 0x3d5a3a, 0.85);
scene.add(hemiLight);

export const ambientLight = new THREE.AmbientLight(0x8899bb, 0.35);
scene.add(ambientLight);

// Warm sunset fill from the opposite side so buildings never go pitch black.
const fillLight = new THREE.DirectionalLight(0xff9a66, 0.35);
fillLight.position.set(-14, 8, -16);
scene.add(fillLight);

export const clock = new THREE.Clock();

// Debug handles
window.__scene = scene;
window.__camera = camera;
window.__controls = controls;

// ==================== CAPTURE VIEWPORT (fixed landscape) ====================
// ?capture=<scene> must record 1920x1080 no matter what shape the
// operator's window is — a portrait cloud-browser viewport (886x1920)
// previously produced a portrait clip. While capture is active the
// drawing buffer is pinned to exactly CAPTURE_WIDTH x CAPTURE_HEIGHT at
// pixelRatio 1 and the camera aspect to 16:9; the canvas is only
// LETTERBOXED via CSS to fit the window (CSS size never changes the
// recorded bitmap, and the letterbox keeps the on-screen preview
// undistorted). Window resizes during capture re-letterbox only.
// exitCaptureViewport() restores the pre-capture pixel ratio, canvas
// style and window-sized rendering. Normal play never calls either.
export const CAPTURE_WIDTH = 1920;
export const CAPTURE_HEIGHT = 1080;
let captureViewport = null; // { width, height } while capturing
let savedViewport = null;   // pre-capture pixelRatio + inline canvas style
let currentQuality = 'high';
let closeRangePixelCap = false; // round 23/24, see applyCloseRangePixelCap
// Round 24 diagnostics: ?hkperf=off|pixel|shadow|full (default full).
// off/pixel/shadow exist only to bisect the ?shot=hk hang live;
// normal play and ?shot=hk use full safe mode.
export const HK_PERF_MODE = (() => {
  const m = new URLSearchParams(window.location.search).get('hkperf');
  return ['off', 'pixel', 'shadow', 'full'].includes(m) ? m : 'full';
})();

function layoutCaptureCanvas() {
  if (!captureViewport) return;
  const canvas = renderer.domElement;
  const scale = Math.min(
    window.innerWidth / captureViewport.width,
    window.innerHeight / captureViewport.height);
  canvas.style.position = 'fixed';
  canvas.style.left = '50%';
  canvas.style.top = '50%';
  canvas.style.transform = 'translate(-50%, -50%)';
  canvas.style.width = `${Math.floor(captureViewport.width * scale)}px`;
  canvas.style.height = `${Math.floor(captureViewport.height * scale)}px`;
  canvas.style.zIndex = '0'; // HUD (z 10) and overlays stay above it
}

function captureViewportInfo() {
  if (!captureViewport) return null;
  const canvas = renderer.domElement;
  return {
    width: captureViewport.width,
    height: captureViewport.height,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    pixelRatio: renderer.getPixelRatio(),
    aspect: camera.aspect,
  };
}

/** Pin renderer + camera to a fixed landscape size for recording.
 *  Returns the verified geometry ({width,height,canvasWidth,
 *  canvasHeight,pixelRatio,aspect}); idempotent while active. */
export function enterCaptureViewport(width = CAPTURE_WIDTH, height = CAPTURE_HEIGHT) {
  const canvas = renderer.domElement;
  if (!captureViewport) {
    savedViewport = {
      pixelRatio: renderer.getPixelRatio(),
      style: {
        position: canvas.style.position,
        left: canvas.style.left,
        top: canvas.style.top,
        transform: canvas.style.transform,
        width: canvas.style.width,
        height: canvas.style.height,
        zIndex: canvas.style.zIndex,
      },
    };
  }
  captureViewport = { width, height };
  renderer.setPixelRatio(1);
  // updateStyle=false: setSize must not stamp 1920x1080 CSS pixels onto a
  // portrait window; layoutCaptureCanvas() owns the CSS box instead.
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  layoutCaptureCanvas();
  return captureViewportInfo();
}

/** Restore window-sized rendering after capture (done, error or abort).
 *  Safe to call when capture is not active. */
export function exitCaptureViewport() {
  if (!captureViewport) return false;
  captureViewport = null;
  const canvas = renderer.domElement;
  const saved = savedViewport;
  savedViewport = null;
  // Quality formula (not the saved ratio) so a quality toggle made
  // during capture takes effect on restore; with no toggle it equals
  // the saved pre-capture ratio.
  const qualityPr = currentQuality === 'low'
    ? PRESENTATION.maxPixelRatioLow : PRESENTATION.maxPixelRatioHigh;
  const capPr = closeRangePixelCap
    ? Math.min(qualityPr, CLOSE_RANGE_MAX_PIXEL_RATIO) : qualityPr;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, capPr));
  if (saved) {
    for (const [prop, value] of Object.entries(saved.style)) {
      canvas.style[prop] = value;
    }
  }
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  applyCloseRangeShadows();
  return true;
}

// ==================== CLOSE-RANGE SAFE MODE (rounds 23-24) ====================
// The harbour close-up (?shot=hk, Low preset; also port/airport)
// stacks many tower layers over most of the frame at a grazing
// angle. Round 23 capped pixelRatio at 1.25 and the live shot
// STILL hung (cloud viewport is likely DPR 1, so that cap was a
// no-op there). Round 24 strong budget: pixelRatio 1.0 close,
// shadows fully off close (no shadow-map pass, no shadow
// sampling in any receiving material), PCF + 1024 shadow map
// when shadows return at Default/Region. scenery.js drives this
// from camera distance with hysteresis and hides transparent
// drapes/detail layers close; camera-controls.js applies it
// immediately on snap/preset so the first frozen frame is safe.
// Capture viewport (fixed 1920x1080 at ratio 1) is never resized
// and capture shadow state is not toggled mid-take; the close
// state is re-applied on exitCaptureViewport().
const CLOSE_RANGE_MAX_PIXEL_RATIO = 1.0;
function closeShadowsOff() {
  return closeRangePixelCap && (HK_PERF_MODE === 'shadow' || HK_PERF_MODE === 'full');
}
function applyCloseRangeShadows() {
  if (captureViewport) return;
  const enabled = currentQuality !== 'low' && !closeShadowsOff();
  if (renderer.shadowMap.enabled === enabled && sunLight.castShadow === enabled) return;
  renderer.shadowMap.enabled = enabled;
  sunLight.castShadow = enabled;
  // Shadow sampling is compiled into receiving materials; flag
  // them once per hysteresis transition (not per frame).
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
}
export function applyCloseRangePixelCap(close) {
  if (HK_PERF_MODE === 'off') close = false;
  if (closeRangePixelCap === close) { applyCloseRangeShadows(); return; }
  closeRangePixelCap = close;
  if (captureViewport) return; // exitCaptureViewport re-applies pixel + shadows
  const qualityPr = currentQuality === 'low'
    ? PRESENTATION.maxPixelRatioLow : PRESENTATION.maxPixelRatioHigh;
  const cap = close ? Math.min(qualityPr, CLOSE_RANGE_MAX_PIXEL_RATIO) : qualityPr;
  const pr = Math.min(window.devicePixelRatio, cap);
  if (Math.abs(renderer.getPixelRatio() - pr) >= 0.001) {
    renderer.setPixelRatio(pr);
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  applyCloseRangeShadows();
}
window.__HKPERF = () => ({
  mode: HK_PERF_MODE,
  close: closeRangePixelCap,
  pixelRatio: renderer.getPixelRatio(),
  shadowMapEnabled: renderer.shadowMap.enabled,
  sunCastShadow: sunLight.castShadow,
  shadowMapSize: sunLight.shadow.mapSize.x,
  capture: !!captureViewport,
});

export function getCaptureViewport() {
  return captureViewportInfo();
}
window.__captureViewport = getCaptureViewport;

// ==================== RESIZE HANDLER ====================
window.addEventListener('resize', () => {
  if (captureViewport) {
    // Recording geometry is fixed; a resize only re-letterboxes the
    // preview. Re-assert size/aspect so nothing can drift mid-take.
    renderer.setPixelRatio(1);
    renderer.setSize(captureViewport.width, captureViewport.height, false);
    camera.aspect = captureViewport.width / captureViewport.height;
    camera.updateProjectionMatrix();
    layoutCaptureCanvas();
    return;
  }
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ==================== QUALITY ====================
export function applyQuality(quality) {
  currentQuality = quality;
  if (captureViewport) {
    // Quality may toggle shadows mid-capture, but pixelRatio stays 1 and
    // the buffer stays exactly capture-sized (a ratio bump would silently
    // turn the recording into 3840x2160). The chosen quality's ratio is
    // applied by exitCaptureViewport()/the next applyQuality call.
    renderer.setPixelRatio(1);
    renderer.setSize(captureViewport.width, captureViewport.height, false);
    layoutCaptureCanvas();
  } else {
    const qualityPr = quality === 'low' ? PRESENTATION.maxPixelRatioLow : PRESENTATION.maxPixelRatioHigh;
    const pr = closeRangePixelCap
      ? Math.min(qualityPr, CLOSE_RANGE_MAX_PIXEL_RATIO) : qualityPr;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, pr));
  }
  const shadows = quality !== 'low' && (captureViewport || !closeShadowsOff());
  if (renderer.shadowMap.enabled !== shadows || sunLight.castShadow !== shadows) {
    renderer.shadowMap.enabled = shadows;
    sunLight.castShadow = shadows;
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }
}

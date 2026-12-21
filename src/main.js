// ==================== MAIN — ENTRY POINT ====================
// The game loop, world init and start/restart wiring all live in
// systems/game.js (imported here for its side effects). This module only
// re-exports the debug handle and confirms the boot.
import { startGame } from './systems/game.js';
import { playIntro, snapToPreset } from './systems/camera-controls.js';
import { getTerrainMesh } from './world/map.js';
import { setOceanDebug } from './world/sky.js';
import { BUILD_HASH, BUILD_LABEL } from './core/version.js';
import { CAPTURE_SCENES, initCaptureMode } from './systems/capture.js';
import { enterCaptureViewport, exitCaptureViewport } from './core/three-setup.js';

// Build marker: window.__BUILD for debugging, plus a small version string
// on the start screen (index.html #buildVersion; the hardcoded text there
// is only a fallback if this module fails to load).
window.__BUILD = BUILD_HASH;
const buildEl = document.getElementById('buildVersion');
if (buildEl) buildEl.textContent = BUILD_LABEL;

// ---------- satellite texture status (round 5) ----------
// Worker A (map.js) exports getSatelliteTextureStatus() returning
// { state: 'loading'|'loaded'|'failed', width, height } and sets
// window.__TEXSTATUS — but this module must not hard-depend on it:
// a static named import of an export that does not exist yet is a module
// link error that would kill the whole boot. So the status is read
// defensively: window.__TEXSTATUS first, then a dynamic import of the
// export (typeof-guarded), then — as a last resort — the terrain mesh's
// own material, which map.js already exposes via getTerrainMesh()
// (map present => loaded with image size; no map + fallback colour
// 0x5a6b62 => failed; otherwise still loading).
// Round 12: the status used to refresh only on boot and after 2 s and
// 5 s — and a ?v=round11 hard reload left the line on "loading…" for
// over a minute even though the texture had arrived. The fetch itself
// is fast (350,389-byte map-satellite.jpg measured 0.79-1.03 s live
// with cache disabled), but on a slow/throttled live-check browser the
// load + 2048x1280 gamma lift can finish after the 5 s cutoff, and then
// nothing ever re-checked: the line was stuck, not the texture. So the
// status now polls every 1 s until it reaches a terminal state
// (loaded/failed), capped at 120 s. If none of the sources exists yet
// the line stays on "loading…" instead of breaking anything.
const TEX_FAIL_COLOR = 0x5a6b62; // map.js fallback colour on texture error
function texStatusText(s) {
  if (!s) return 'satellite texture: loading…';
  if (s.state === 'loaded') return `satellite texture: loaded ${s.width}×${s.height}`;
  if (s.state === 'failed') return 'satellite texture: FAILED — fallback colour';
  return 'satellite texture: loading…';
}
function texStatusFromMesh() {
  try {
    const mesh = getTerrainMesh();
    const mat = mesh?.material;
    if (!mat) return null;
    if (mat.map?.image) {
      return { state: 'loaded', width: mat.map.image.width, height: mat.map.image.height };
    }
    if (mat.color && mat.color.getHex() === TEX_FAIL_COLOR) return { state: 'failed', width: 0, height: 0 };
  } catch { /* mesh not built yet — stay on "loading…" */ }
  return null;
}
function refreshTexStatus() {
  const el = document.getElementById('texStatus');
  if (!el) return true; // nothing to show — stop polling
  if (window.__TEXSTATUS) {
    el.textContent = texStatusText(window.__TEXSTATUS);
    return window.__TEXSTATUS.state !== 'loading';
  }
  import('./world/map.js').then((m) => {
    if (typeof m.getSatelliteTextureStatus === 'function') {
      el.textContent = texStatusText(m.getSatelliteTextureStatus());
    } else {
      el.textContent = texStatusText(texStatusFromMesh());
    }
  }).catch(() => {
    el.textContent = texStatusText(texStatusFromMesh());
  });
  return false;
}
if (!refreshTexStatus()) {
  let texStatusChecks = 0;
  const texStatusTimer = setInterval(() => {
    if (refreshTexStatus() || ++texStatusChecks >= 120) clearInterval(texStatusTimer);
  }, 1000);
}

// ---------- ?shot= debug hook (round 5; airport added round 6) ----------
// ?shot=region|top|hk|default|airport autostarts the game (skips the intro and
// the start panel) and places the camera at the named preset, so live
// checks can capture an exact view deterministically instead of
// screenshotting mid-flight. 'hk' is the low cinematic harbour pose
// (12, 4.5, 1) looking down the channel; 'airport' looks due north at
// Chek Lap Kok (-9.6, 18, 8) -> (-9.6, 0.6, -2.5). Anything else is ignored and
// the game boots normally. No gameplay change: startGame() is the same
// entry the Start button calls, and snapToPreset() only moves the camera.
const shot = new URLSearchParams(location.search).get('shot');

// ---------- ?test=repel debug hook (round 14) ----------
// ?test=repel grants the Repel prerequisites (University + Research
// Center + power, see applyTestRepel in systems/game.js) so the orange
// ring + storm diversion can be verified live in Year 1 instead of
// after the Years 4-8 tech climb that round 13 could not complete
// before HSI collapsed. Verification-only: without the parameter the
// game boots byte-for-byte as before (same 5000 HSI, same starter
// Power Plant, same spawns). Composes with ?shot=: both are read
// independently from the same query string, and the grant is applied
// by startGame() either way. With ?test=repel but no ?shot= the game
// still autostarts (default camera) so the check is one URL load.
const testRepel = new URLSearchParams(location.search).get('test') === 'repel';

// ---------- ?capture= continuous clip recording (round 16) ----------
// ?capture=cinematic|laser|repel|typhoon|daynight autostarts the game,
// stages the named scene via game.js's window.__setupCaptureScene hook
// (see systems/capture.js for the contract) and records the WebGL canvas
// continuously at up to 60 fps for 8 s at a FIXED 1920x1080 landscape
// size (enter/exitCaptureViewport pin renderer+camera regardless of the
// window shape — portrait windows letterbox the preview only), then
// restores normal rendering and auto-downloads typhoon-<scene>.webm,
// with a screenshot-verifiable DOM status line. This replaces the
// frame-burst slideshow clips.
// Takes precedence over ?shot=/?test= autostart (it starts the game
// itself; repel also gets the testRepel grant). An unknown capture value
// is ignored and the game boots normally, exactly as without the
// parameter. ?ocean= below still applies — recording starts async, after
// scene staging, so the ocean mode is set before the first recorded frame.
const captureScene = new URLSearchParams(location.search).get('capture');
if (CAPTURE_SCENES.includes(captureScene)) {
  initCaptureMode({
    scene: captureScene, startGame, snapToPreset, testRepel,
    enterCaptureViewport, exitCaptureViewport,
  });
} else if (shot === 'region' || shot === 'top' || shot === 'hk' || shot === 'default' || shot === 'airport') {
  startGame({ testRepel });
  snapToPreset(shot);
} else if (testRepel) {
  startGame({ testRepel: true });
} else {
  // Cinematic intro sweep behind the start menu.
  playIntro();
}

// ---------- ?ocean= debug hook (round 7) ----------
// ?ocean=flat|nospec|nocaps|nodetail|nofoam|noswell bisects the ocean
// shader live: each value disables exactly one ocean term (flat disables
// all of them), so ?shot=region&ocean=<variant> at night shows which term
// carries the diagonal bands — the variant that kills the bands names the
// term. Composes with ?shot=: both are read independently from the same
// query string (URLSearchParams), and the mode is pushed to the ocean
// material's uOceanDebug uniform by sky.js setOceanDebug(), which applies
// it live whether the material already exists or is created later, so it
// works with ?shot= (startGame + snapToPreset above) and without it.
// Unknown or missing values mean the default ocean (mode 0). The mode is
// mirrored to window.__OCEAN_DEBUG for live confirmation.
const OCEAN_DEBUG_MODES = { flat: 1, nospec: 2, nocaps: 3, nodetail: 4, nofoam: 5, noswell: 6, nogerstner: 7 };
const oceanParam = new URLSearchParams(location.search).get('ocean');
setOceanDebug(OCEAN_DEBUG_MODES[oceanParam] ?? 0);

// ==================== CAPTURE MODE — CONTINUOUS CLIP RECORDING (round 16) ====================
// Real continuous capture for README clips, replacing the old frame-burst
// slideshow pipeline (laser-firing.mp4 was 3 frames at 1.5 fps,
// typhoon-approach.mp4 was 8 frames at 3 fps — a PPT, not a video).
//
// Usage:  ?capture=cinematic|laser|repel|typhoon|daynight
//         [&captureSeconds=6..10]   (default 8)
//
// main.js calls initCaptureMode() ONLY for a valid ?capture= value, so
// normal play (and ?shot= / ?ocean= / ?test=repel) is unaffected.
//
// What gets recorded: canvas.captureStream(60) on the WebGL canvas only.
// The HUD, build buttons and overlays are DOM, not canvas, so they never
// appear in the clip. There is deliberately NO recording overlay element:
// status goes to console, document.title and window.__CAPTURE, so nothing
// pollutes the frames.
//
// Scene setup contract (coordinator implements this in systems/game.js):
//   window.__setupCaptureScene = async (sceneName) => { ... }
//     Deterministically set camera / time-of-day / structures / storms for
//     the named scene. May be sync or return a Promise. After it resolves
//     it SHOULD also set  window.__CAPTURE_SCENE_READY = sceneName.
//   — or — game.js may simply set window.__CAPTURE_SCENE_READY = sceneName
//     itself once the scene is staged, without a setup function.
// If neither hook exists, capture still starts the game and records the
// fallback framing (see FALLBACK_PRESET) and says so in
// window.__CAPTURE.hook === 'absent-fallback' plus .warning — it never
// crashes and never silently pretends the scene was staged.
//
// Operator API:
//   window.__CAPTURE = { scene, status, startedAt, endedAt, blobUrl,
//                        filename, error, warning, hook, mimeType,
//                        durationMs, size, rafFrames, focusLost }
//     status: 'starting' | 'waiting-hook' | 'recording' | 'done' | 'error'
//   window.__CAPTURE_START()  (re)start: restarts game, re-runs the scene
//                             hook, records again. No-op while recording.
//   window.__CAPTURE_STOP()   stop early and finalise the download.
// On completion the WebM auto-downloads as typhoon-<scene>.webm and
// window.__CAPTURE.status becomes 'done' with .blobUrl set, so a browser
// operator can just wait for status === 'done'.
//
// FOCUS REQUIREMENT: the game auto-pauses on window blur / tab hide
// (systems/game.js), which would freeze the clip into exactly the kind of
// slideshow this pipeline exists to prevent. Keep the tab focused and
// visible for the whole recording. If focus/visibility is lost mid-record
// this module aborts with an explicit error instead of emitting a frozen
// clip; refocus and call window.__CAPTURE_START() to retry.

export const CAPTURE_SCENES = ['cinematic', 'laser', 'repel', 'typhoon', 'daynight'];

const DEFAULT_SECONDS = 8;
const MIN_SECONDS = 6;
const MAX_SECONDS = 10;
const HOOK_WAIT_MS = 2000;   // grace period for a hook/ready flag to appear
const READY_WAIT_MS = 5000;  // after calling the hook, wait for the ready flag
const FOCUS_WAIT_MS = 5000;  // grace period to gain focus before recording
const WARMUP_MS = 750;       // let textures/first frames settle, avoid black head
const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  '', // let the browser pick its default
];
// Framing used only when game.js provides no scene hook at all.
const FALLBACK_PRESET = {
  cinematic: 'hk',
  laser: 'default',
  repel: 'default',
  typhoon: 'default',
  daynight: 'default',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs, pollMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(pollMs);
  }
  return predicate();
}

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const mime of MIME_CANDIDATES) {
    if (mime === '' || MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return null;
}

export function initCaptureMode({ scene, startGame, snapToPreset, testRepel = false } = {}) {
  if (!CAPTURE_SCENES.includes(scene)) return false;

  const params = new URLSearchParams(location.search);
  const requested = Number(params.get('captureSeconds'));
  const seconds = Number.isFinite(requested) && requested > 0
    ? Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, requested))
    : DEFAULT_SECONDS;

  const capture = {
    scene,
    status: 'starting',
    startedAt: null,
    endedAt: null,
    blobUrl: null,
    filename: `typhoon-${scene}.webm`,
    error: null,
    warning: null,
    hook: 'pending',
    mimeType: null,
    durationMs: seconds * 1000,
    size: null,
    rafFrames: 0,
    focusLost: false,
  };
  window.__CAPTURE = capture;

  let recorder = null;
  let chunks = [];
  let stopTimer = null;
  let rafId = null;
  let runToken = 0; // invalidates stale async runs when restarted

  function setStatus(status, detail = '') {
    capture.status = status;
    document.title = `[capture:${scene} ${status}] Typhoon Tycoon 3D`;
    console.info(`[capture] ${scene}: ${status}${detail ? ` — ${detail}` : ''}`);
  }

  function fail(message) {
    capture.error = message;
    setStatus('error', message);
    console.error(`[capture] ${scene}: ERROR — ${message}`);
  }

  function gameCanvas() {
    // three-setup.js prepends the WebGL canvas to <body>; the only other
    // canvas (#radarCanvas) lives inside the HUD, so body > canvas is it.
    return document.querySelector('body > canvas');
  }

  // Abort rather than record a frozen (auto-paused) slideshow.
  function onFocusLost(kind) {
    if (capture.status !== 'recording') return;
    capture.focusLost = true;
    capture.warning =
      `${kind} during recording: the game auto-pauses when unfocused/hidden, ` +
      'so this take would be frozen frames. Keep the tab focused and visible, ' +
      'then call window.__CAPTURE_START() to retry.';
    console.warn(`[capture] ${scene}: ${capture.warning}`);
    discardTake(capture.warning);
  }
  window.addEventListener('blur', () => onFocusLost('window blur'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) onFocusLost('tab hidden');
  });

  function discardTake(reason) {
    runToken += 1;
    if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      try { recorder.stop(); } catch { /* already stopping */ }
    }
    recorder = null;
    chunks = [];
    fail(reason);
  }

  async function stageScene(token) {
    // Preferred path: coordinator's deterministic setup hook in game.js.
    if (typeof window.__setupCaptureScene === 'function') {
      capture.hook = 'setupCaptureScene';
      await window.__setupCaptureScene(scene);
      if (token !== runToken) return false;
      if (window.__CAPTURE_SCENE_READY !== scene) {
        // Hook ran but has not (yet) flagged ready: give async staging a
        // bounded chance, then record anyway — the hook was awaited, so
        // the scene is as staged as it is going to get.
        const ready = await waitFor(
          () => window.__CAPTURE_SCENE_READY === scene, READY_WAIT_MS);
        if (!ready) {
          capture.warning =
            '__setupCaptureScene ran but never set ' +
            `window.__CAPTURE_SCENE_READY === '${scene}'; recording anyway.`;
          console.warn(`[capture] ${scene}: ${capture.warning}`);
        }
      }
      return token === runToken;
    }

    if (window.__CAPTURE_SCENE_READY === scene) {
      capture.hook = 'scene-ready-flag';
      return true;
    }

    // Neither hook present yet: brief grace period in case game.js
    // registers it after main.js runs, then fall back loudly.
    setStatus('waiting-hook', 'waiting for window.__setupCaptureScene / __CAPTURE_SCENE_READY');
    const appeared = await waitFor(
      () => typeof window.__setupCaptureScene === 'function'
        || window.__CAPTURE_SCENE_READY === scene,
      HOOK_WAIT_MS);
    if (token !== runToken) return false;
    if (appeared) return stageScene(token);

    capture.hook = 'absent-fallback';
    capture.warning =
      'No window.__setupCaptureScene hook and no ' +
      `window.__CAPTURE_SCENE_READY === '${scene}' from game.js; recording ` +
      'the unstaged fallback framing instead. Implement the hook in ' +
      'systems/game.js for a deterministic scene.';
    console.warn(`[capture] ${scene}: ${capture.warning}`);
    try { snapToPreset?.(FALLBACK_PRESET[scene]); } catch { /* framing only */ }
    return true;
  }

  function finalise() {
    if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    const blob = new Blob(chunks, { type: capture.mimeType || 'video/webm' });
    chunks = [];
    recorder = null;
    capture.endedAt = Date.now();
    capture.size = blob.size;
    if (capture.blobUrl) URL.revokeObjectURL(capture.blobUrl);
    capture.blobUrl = URL.createObjectURL(blob);
    if (blob.size === 0) {
      fail('MediaRecorder produced an empty file (0 bytes).');
      return;
    }
    setStatus('done', `${capture.filename}, ${blob.size} bytes, ` +
      `${capture.rafFrames} rAF frames in ${seconds}s`);
    const a = document.createElement('a');
    a.href = capture.blobUrl;
    a.download = capture.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function start() {
    if (capture.status === 'recording' || capture.status === 'starting'
        || capture.status === 'waiting-hook') {
      if (capture.status === 'recording') return capture;
      // A start is already in flight (the autostart); don't double-run.
      if (runToken > 0) return capture;
    }
    const token = ++runToken;
    capture.error = null;
    capture.warning = null;
    capture.focusLost = false;
    capture.rafFrames = 0;
    capture.blobUrl = null;
    capture.size = null;
    setStatus('starting');

    // Same entry point as the Start button / ?shot=. The repel scene needs
    // the Repel prerequisites, so it composes with the round-14 test grant.
    startGame({ testRepel: testRepel || scene === 'repel' });

    try {
      if (!await stageScene(token)) return capture;
    } catch (err) {
      if (token === runToken) {
        fail(`window.__setupCaptureScene('${scene}') threw: ${err?.message || err}`);
      }
      return capture;
    }
    if (token !== runToken) return capture;

    const canvas = gameCanvas();
    if (!canvas || typeof canvas.captureStream !== 'function') {
      fail('WebGL canvas not found or canvas.captureStream unsupported in this browser.');
      return capture;
    }
    if (typeof MediaRecorder === 'undefined') {
      fail('MediaRecorder is not supported in this browser; cannot record. ' +
        'Use a Chromium-based browser for capture.');
      return capture;
    }
    const mimeType = pickMimeType();
    if (mimeType === null) {
      fail('MediaRecorder supports none of: ' + MIME_CANDIDATES.filter(Boolean).join(', '));
      return capture;
    }
    capture.mimeType = mimeType || 'video/webm';

    // rAF (and therefore the game) throttles/pauses in an unfocused tab.
    if (!document.hasFocus() || document.hidden) {
      setStatus('starting', 'waiting for tab focus/visibility before recording');
      const focused = await waitFor(
        () => document.hasFocus() && !document.hidden, FOCUS_WAIT_MS);
      if (token !== runToken) return capture;
      if (!focused) {
        capture.warning =
          'Tab never gained focus before recording; the game may be ' +
          'auto-paused and the clip frozen. Keep the tab focused/visible.';
        console.warn(`[capture] ${scene}: ${capture.warning}`);
      }
    }

    await sleep(WARMUP_MS); // settle: textures, first storm frames, no black head
    if (token !== runToken) return capture;

    let stream;
    try {
      stream = canvas.captureStream(60);
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 12_000_000,
      });
    } catch (err) {
      fail(`Could not start MediaRecorder (${capture.mimeType}): ${err?.message || err}`);
      return capture;
    }

    chunks = [];
    recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    recorder.onerror = (e) => fail(`MediaRecorder error: ${e.error?.message || e.error || e}`);
    recorder.onstop = () => { if (token === runToken) finalise(); };

    capture.startedAt = Date.now();
    const countRaf = () => {
      capture.rafFrames += 1;
      rafId = requestAnimationFrame(countRaf);
    };
    rafId = requestAnimationFrame(countRaf);
    recorder.start(250); // timeslice: chunks survive an early stop
    setStatus('recording', `${seconds}s at up to 60 fps, ${capture.mimeType}, ` +
      'canvas only (HUD is DOM and is not captured). Keep tab focused.');
    stopTimer = setTimeout(() => stop(), seconds * 1000);
    return capture;
  }

  function stop() {
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop(); // onstop -> finalise() -> download + status 'done'
    }
    return capture;
  }

  window.__CAPTURE_START = start;
  window.__CAPTURE_STOP = stop;

  // Autostart: loading ?capture=<scene> is the whole operator action.
  start().catch((err) => fail(`unexpected capture failure: ${err?.message || err}`));
  return true;
}

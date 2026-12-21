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
// What gets recorded: canvas.captureStream(60) on the WebGL canvas only,
// at a FIXED 1920x1080 landscape size regardless of the operator's
// viewport (a portrait 886x1920 cloud-browser window previously produced
// a portrait clip). main.js injects enter/exitCaptureViewport from
// core/three-setup.js: renderer pinned to 1920x1080 at pixelRatio 1,
// camera aspect 16:9, canvas CSS letterboxed to fit the window without
// distorting the recorded bitmap; restored after done/error/abort.
// The HUD, build buttons and overlays are DOM, not canvas, so they never
// appear in the clip. A DOM status line (#captureStatus, outside the
// canvas, so also never recorded) mirrors scene / 1920x1080 / duration /
// rafFrames / error / download filename so a plain screenshot verifies
// the take; after 'done' the filename in it is a clickable download link
// (fallback if the auto-download was missed). Status also goes to
// console, document.title and window.__CAPTURE.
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
//                        durationMs, recordedMs, size, rafFrames,
//                        focusLost, width, height, canvasWidth,
//                        canvasHeight, pixelRatio, aspect,
//                        trackWidth, trackHeight }
//                        (width/height are the fixed 1920x1080 target;
//                        canvas*/track* are what was actually recorded)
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
export const CAPTURE_WIDTH = 1920;
export const CAPTURE_HEIGHT = 1080;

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

export function initCaptureMode({
  scene, startGame, snapToPreset, testRepel = false,
  enterCaptureViewport, exitCaptureViewport,
} = {}) {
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
    durationMs: seconds * 1000, // planned take length
    recordedMs: null,           // actual recorder run time, set on finalise
    size: null,
    rafFrames: 0,
    focusLost: false,
    width: CAPTURE_WIDTH,
    height: CAPTURE_HEIGHT,
    canvasWidth: null,
    canvasHeight: null,
    pixelRatio: null,
    aspect: CAPTURE_WIDTH / CAPTURE_HEIGHT,
    trackWidth: null,
    trackHeight: null,
  };
  window.__CAPTURE = capture;

  let recorder = null;
  let chunks = [];
  let stopTimer = null;
  let rafId = null;
  let runToken = 0; // invalidates stale async runs when restarted

  // ---- visible DOM status line (outside canvas: never recorded) ----
  // Screenshot-verifiable proof of the take: an operator (or a browser
  // task that cannot read window.__CAPTURE or find the download) can
  // read scene, fixed size, duration, rAF frames, error and filename
  // straight off the page. After 'done' the filename is a real download
  // link to the blob, so the file is retrievable even if the
  // auto-download was blocked or landed somewhere unexpected.
  let statusEl = document.getElementById('captureStatus');
  if (!statusEl) {
    statusEl = document.createElement('div');
    statusEl.id = 'captureStatus';
    document.body.appendChild(statusEl);
  }
  statusEl.setAttribute('role', 'status');
  // Inline styles: visibility must not depend on style.css/index.html.
  statusEl.style.cssText = [
    'position:fixed', 'top:8px', 'left:50%', 'transform:translateX(-50%)',
    'z-index:9999', 'max-width:96vw', 'box-sizing:border-box',
    'background:rgba(0,0,0,0.88)', 'color:#b9f6ca',
    'border:1px solid rgba(105,240,174,0.7)', 'border-radius:8px',
    'padding:6px 12px', 'font:600 13px/1.5 ui-monospace,Menlo,Consolas,monospace',
    'text-align:center', 'white-space:normal', 'word-break:break-word',
    'pointer-events:none',
  ].join(';');

  function renderStatusLine() {
    const duration = capture.recordedMs != null
      ? `${(capture.recordedMs / 1000).toFixed(2)}s`
      : (capture.status === 'recording' && capture.startedAt
        ? `${((Date.now() - capture.startedAt) / 1000).toFixed(2)}s/${seconds}s`
        : `${seconds}s planned`);
    const parts = [
      `CAPTURE ${capture.status}`,
      `scene=${scene}`,
      `size=${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}`,
      `duration=${duration}`,
      `rafFrames=${capture.rafFrames}`,
      `error=${capture.error || 'none'}`,
    ];
    statusEl.textContent = '';
    statusEl.appendChild(document.createTextNode(`${parts.join(' ')} file=`));
    if (capture.status === 'done' && capture.blobUrl) {
      const link = document.createElement('a');
      link.href = capture.blobUrl;
      link.download = capture.filename;
      link.textContent = capture.filename;
      link.style.cssText = 'color:#8ff4ff;text-decoration:underline;pointer-events:auto';
      statusEl.appendChild(link);
      statusEl.appendChild(document.createTextNode(
        ` bytes=${capture.size} (auto-downloaded to the browser download folder; ` +
        'click filename to download again)'));
    } else {
      statusEl.appendChild(document.createTextNode(capture.filename));
    }
    if (capture.warning) {
      statusEl.appendChild(document.createElement('br'));
      statusEl.appendChild(document.createTextNode(`warning=${capture.warning}`));
    }
    statusEl.style.color = capture.status === 'error' ? '#ff8a80' : '#b9f6ca';
    statusEl.style.borderColor = capture.status === 'error'
      ? 'rgba(255,82,82,0.85)' : 'rgba(105,240,174,0.7)';
  }

  let statusTimer = null;
  function setStatus(status, detail = '') {
    capture.status = status;
    document.title = `[capture:${scene} ${status}] Typhoon Tycoon 3D`;
    console.info(`[capture] ${scene}: ${status}${detail ? ` — ${detail}` : ''}`);
    renderStatusLine();
    // Keep rafFrames/duration fresh on the status line while recording,
    // so even a mid-take screenshot is accurate (2 Hz DOM text, cheap).
    if (status === 'recording' && !statusTimer) {
      statusTimer = setInterval(renderStatusLine, 500);
    } else if (status !== 'recording' && statusTimer) {
      clearInterval(statusTimer);
      statusTimer = null;
    }
  }

  // ---- fixed landscape viewport enter/exit ----
  let viewportActive = false;
  function enterViewport() {
    if (typeof enterCaptureViewport !== 'function'
        || typeof exitCaptureViewport !== 'function') {
      // Refuse rather than silently record whatever shape the window is.
      throw new Error(
        'capture viewport hooks missing: main.js must pass ' +
        'enterCaptureViewport/exitCaptureViewport from core/three-setup.js ' +
        `so recording is fixed at ${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}.`);
    }
    const info = enterCaptureViewport(CAPTURE_WIDTH, CAPTURE_HEIGHT) || {};
    viewportActive = true;
    capture.canvasWidth = info.canvasWidth ?? null;
    capture.canvasHeight = info.canvasHeight ?? null;
    capture.pixelRatio = info.pixelRatio ?? null;
    capture.aspect = info.aspect ?? (CAPTURE_WIDTH / CAPTURE_HEIGHT);
    return info;
  }
  function exitViewport() {
    if (!viewportActive) return;
    viewportActive = false;
    try { exitCaptureViewport?.(); } catch { /* restore is best-effort */ }
  }

  function fail(message) {
    capture.error = message;
    exitViewport(); // never leave the game pinned at capture size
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
    capture.recordedMs = capture.startedAt ? capture.endedAt - capture.startedAt : null;
    capture.size = blob.size;
    if (capture.blobUrl) URL.revokeObjectURL(capture.blobUrl);
    capture.blobUrl = URL.createObjectURL(blob);
    if (blob.size === 0) {
      fail('MediaRecorder produced an empty file (0 bytes).');
      return;
    }
    // Blob is sealed: restore normal window-sized rendering BEFORE the
    // status line/download, so the 'done' screenshot shows the game at
    // its normal shape with the verifiable status line on top.
    exitViewport();
    setStatus('done', `${capture.filename}, ${blob.size} bytes, ` +
      `${capture.rafFrames} rAF frames in ${seconds}s, ` +
      `${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}`);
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
    capture.recordedMs = null;
    capture.trackWidth = null;
    capture.trackHeight = null;
    setStatus('starting');

    // Pin the fixed 1920x1080 landscape geometry BEFORE starting/staging
    // so scene framing is composed for 16:9 and the very first frame is
    // already the right shape, whatever the window shape is.
    try {
      enterViewport();
    } catch (err) {
      fail(err?.message || String(err));
      return capture;
    }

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

    // Re-assert + verify the fixed geometry immediately before recording:
    // staging/quality/resize must not have drifted it. A wrong-shaped
    // take is an explicit error, never a silently portrait clip.
    try {
      enterViewport();
    } catch (err) {
      fail(err?.message || String(err));
      return capture;
    }
    if (canvas.width !== CAPTURE_WIDTH || canvas.height !== CAPTURE_HEIGHT) {
      fail(`canvas is ${canvas.width}×${canvas.height}, expected fixed ` +
        `${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}; refusing to record a wrong-shaped clip.`);
      return capture;
    }

    let stream;
    try {
      stream = canvas.captureStream(60);
      const trackSettings = stream.getVideoTracks?.()[0]?.getSettings?.() || {};
      capture.trackWidth = trackSettings.width ?? null;
      capture.trackHeight = trackSettings.height ?? null;
      if ((capture.trackWidth != null && capture.trackWidth !== CAPTURE_WIDTH)
          || (capture.trackHeight != null && capture.trackHeight !== CAPTURE_HEIGHT)) {
        stream.getTracks?.().forEach((t) => t.stop());
        fail(`captureStream track is ${capture.trackWidth}×${capture.trackHeight}, ` +
          `expected ${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}; refusing to record.`);
        return capture;
      }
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
    // discardTake (not bare fail): stops the recorder/timer and restores
    // the viewport, so the scheduled stop cannot finalise over the error.
    recorder.onerror = (e) => {
      if (token === runToken) {
        discardTake(`MediaRecorder error: ${e.error?.message || e.error || e}`);
      }
    };
    recorder.onstop = () => { if (token === runToken) finalise(); };

    capture.startedAt = Date.now();
    const countRaf = () => {
      capture.rafFrames += 1;
      rafId = requestAnimationFrame(countRaf);
    };
    rafId = requestAnimationFrame(countRaf);
    recorder.start(250); // timeslice: chunks survive an early stop
    setStatus('recording', `${seconds}s at up to 60 fps, ` +
      `${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}, ${capture.mimeType}, ` +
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

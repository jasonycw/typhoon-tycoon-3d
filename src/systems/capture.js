// ==================== CAPTURE MODE — DETERMINISTIC OFFLINE CLIPS (round 18) ====================
// Round 17 retrieval worked but the WebMs were PPT: ffprobe showed
// 3-5 frames, rafFrames 6-11, because cloud-browser rAF throttling +
// game auto-pause + wall-clock MediaRecorder/canvas.captureStream made
// the clip timeline depend on how often the browser painted. Recording
// the same way again is not a fix, so round 18 removes wall clock and
// rAF from the timeline entirely:
//
//   * Fixed timestep: exactly 60 fps, captureSeconds 6-10 (default 8
//     = 480 frames). For each frame capture.js explicitly steps the
//     simulation/camera/effects by 1/60 s (game.js
//     stepDeterministicFrame under a virtual performance.now() +
//     seeded Math.random), renders, snapshots the canvas, and encodes
//     that frame with explicit timestamp i/60 s. However long a frame
//     takes to render/encode in real time, the clip is 480 frames at
//     60 fps. Auto-pause/blur-abort are disabled in capture mode;
//     losing focus/hiding the tab is noted and ignored.
//   * Primary encoder: WebCodecs VideoEncoder H.264 (avc1, probed via
//     isConfigSupported) + the small MP4 muxer below (no CDN, no
//     vendored dependency; single video track, explicit stts/ctts).
//     Downloads typhoon-<scene>.mp4, 1920x1080, 60 fps.
//   * Robust fallback: if WebCodecs/H.264 is unavailable or encoding
//     fails, the take automatically restarts as a deterministic
//     frame-sequence archive typhoon-<scene>-frames.zip (WebP q0.85,
//     JPEG if WebP encode is unsupported; frame-000000.webp ... plus
//     manifest.json), which tools/make-clip.sh assembles at 60 fps.
//     Force either path with &captureFormat=mp4|frames.
//   * Fixed 1920x1080 landscape regardless of window shape (renderer
//     pinned by enterCaptureViewport; portrait windows letterbox the
//     preview only). Canvas only: HUD/overlays are DOM, never recorded.
//   * Screenshot-verifiable DOM status line (#captureStatus, outside
//     the canvas): status, scene, format, 1920x1080, fps, duration,
//     frames rendered/encoded of total, error, filename + bytes, with
//     a clickable download link after done (fallback if the
//     auto-download was missed). Same data on window.__CAPTURE,
//     console and document.title.
//
// Usage:  ?capture=cinematic|laser|repel|typhoon|daynight
//         [&captureSeconds=6..10] [&captureFormat=mp4|frames]
// main.js calls initCaptureMode() ONLY for a valid ?capture= value, so
// normal play is unchanged. Scene staging contract (game.js):
// window.__setupCaptureScene(scene) stages camera/time/structures/
// storms under the virtual clock and sets __CAPTURE_SCENE_READY.
//
// Operator API:
//   window.__CAPTURE = { scene, status, format, codec, fps, seconds,
//     totalFrames, framesRendered, framesEncoded, width, height,
//     canvasWidth, canvasHeight, filename, size, blobUrl, error,
//     warning, hook, focusEvents, wallMs, ... }
//     status: 'starting'|'waiting-texture'|'staging'|'recording'|
//             'finalising'|'done'|'error'
//   window.__CAPTURE_START()  (re)start a take. No-op while recording.
//   window.__CAPTURE_STOP()   stop early: finalises if >= 6 s of frames
//                             exist, otherwise discards with an error.
// A take may take minutes of real time in a slow/cloud browser (480
// frames rendered + encoded one by one) — that is expected; watch
// framesRendered climb to totalFrames, then status 'done'.

export const CAPTURE_SCENES = ['cinematic', 'laser', 'repel', 'typhoon', 'daynight'];
export const CAPTURE_WIDTH = 1920;
export const CAPTURE_HEIGHT = 1080;
export const CAPTURE_FPS = 60;

const DEFAULT_SECONDS = 8;
const MIN_SECONDS = 6;
const MAX_SECONDS = 10;
const HOOK_WAIT_MS = 2000;
const READY_WAIT_MS = 5000;
const TEXTURE_WAIT_MS = 20000;
const FALLBACK_PRESET = {
  cinematic: 'hk', laser: 'default', repel: 'default',
  typhoon: 'default', daynight: 'default',
};
const H264_CODECS = ['avc1.64002A', 'avc1.640028', 'avc1.4D402A', 'avc1.42002A'];

// ==================== pure helpers (unit-tested in node) ====================

/** Explicit presentation timestamp (microseconds) for frame i. This —
 *  not the wall clock — is what the encoder/muxer stamp on the frame,
 *  so slow rendering cannot stretch or collapse the timeline. */
export function frameTimestampUs(frameIndex, fps = CAPTURE_FPS) {
  return Math.round(frameIndex * 1_000_000 / fps);
}

/** The deterministic frame loop: step, encode with explicit timestamp,
 *  yield, repeat — exactly totalFrames times however slow step/encode
 *  are in real time. Returns frames rendered. */
export async function runDeterministicFrames({
  totalFrames, fps = CAPTURE_FPS, step, encode, yieldControl, shouldStop,
}) {
  let rendered = 0;
  for (let i = 0; i < totalFrames; i++) {
    if (shouldStop?.()) break;
    step(i);
    rendered += 1;
    await encode(i, frameTimestampUs(i, fps));
    await yieldControl();
  }
  return rendered;
}

// ---- CRC32 (for the ZIP frame archive) ----
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Stored (uncompressed) ZIP as Blob parts: frame blobs are referenced,
 *  not copied, so a 480-frame archive does not double its memory.
 *  entries: [{ name, data: Blob|Uint8Array, crc, size }] */
export function buildZipParts(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed: deterministic
  for (const e of entries) {
    const name = enc.encode(e.name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);          // version needed
    local.setUint16(6, 0x0800, true);      // UTF-8 names
    local.setUint16(8, 0, true);           // stored
    local.setUint16(10, 0, true);          // time
    local.setUint16(12, dosDate, true);
    local.setUint32(14, e.crc, true);
    local.setUint32(18, e.size, true);
    local.setUint32(22, e.size, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, e.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, 0, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, e.crc, true);
    cen.setUint32(20, e.size, true);
    cen.setUint32(24, e.size, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + e.size;
  }
  const centralSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return [...parts, ...central, new Uint8Array(end.buffer)];
}

// ---- minimal MP4 muxer for WebCodecs H.264 (avc format) ----
// Single video track, one chunk, constant frame duration, explicit
// composition offsets (ctts) if the encoder emits B-frames. Layout:
// ftyp | mdat (all samples) | moov. Timescale 60000 (1000/frame @60).
function box(type, ...payloads) {
  const size = 8 + payloads.reduce((s, p) => s + p.length, 0);
  const head = new DataView(new ArrayBuffer(8));
  head.setUint32(0, size);
  for (let i = 0; i < 4; i++) head.setUint8(4 + i, type.charCodeAt(i));
  return [new Uint8Array(head.buffer), ...payloads];
}
function u32(...vals) {
  const v = new DataView(new ArrayBuffer(4 * vals.length));
  vals.forEach((n, i) => v.setUint32(i * 4, n >>> 0));
  return new Uint8Array(v.buffer);
}
function u16(...vals) {
  const v = new DataView(new ArrayBuffer(2 * vals.length));
  vals.forEach((n, i) => v.setUint16(i * 2, n & 0xffff));
  return new Uint8Array(v.buffer);
}
const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);

export class Mp4Muxer {
  constructor({ width, height, fps = CAPTURE_FPS }) {
    this.width = width;
    this.height = height;
    this.fps = fps;
    this.timescale = fps * 1000;
    this.samples = []; // { data:Uint8Array, key, timestampUs }
    this.avcC = null;  // decoderConfig.description from the encoder
  }
  addSample(data, { key = false, timestampUs = 0 } = {}) {
    this.samples.push({ data, key, timestampUs });
  }
  /** Returns Blob parts for the finished MP4. */
  finalize() {
    if (!this.samples.length) throw new Error('MP4 muxer: no samples');
    if (!this.avcC) throw new Error('MP4 muxer: encoder gave no avcC decoder config');
    const n = this.samples.length;
    const delta = 1000; // timescale units per frame
    const duration = n * delta;
    const ftyp = box('ftyp', u32(0x69736f6d, 512, 0x69736f6d, 0x69736f32, 0x61766331, 0x6d703431)); // isom iso2 avc1 mp41
    const ftypSize = ftyp.reduce((s, p) => s + p.length, 0);
    const mdatDataSize = this.samples.reduce((s, x) => s + x.data.length, 0);
    const chunkOffset = ftypSize + 8; // mdat header
    const mdat = box('mdat', ...this.samples.map((s) => s.data));

    // Composition offsets (presentation - decode), in timescale units.
    const offsets = this.samples.map((s, i) =>
      Math.round(s.timestampUs * this.timescale / 1_000_000) - i * delta);
    const hasCtts = offsets.some((o) => o !== 0);
    const firstPts = Math.round(this.samples[0].timestampUs * this.timescale / 1_000_000);

    const mvhd = box('mvhd', u32(0, 0, 0, this.timescale, duration, 0x00010000),
      u16(0x0100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, 2));
    const tkhd = box('tkhd', u32(0x00000007, 0, 0, 1, 0, duration),
      u32(0, 0), u16(0, 0, 0, 0), MATRIX,
      u32(this.width << 16, this.height << 16));
    const elst = hasCtts && firstPts > 0
      ? box('edts', ...box('elst', u32(0, 1, duration, firstPts), u16(1, 0)))
      : [];
    const mdhd = box('mdhd', u32(0, 0, 0, this.timescale, duration), u16(0x55c4, 0));
    const hdlr = box('hdlr', u32(0, 0, 0x76696465, 0, 0, 0), // 'vide'
      new TextEncoder().encode('VideoHandler\0'));
    const vmhd = box('vmhd', u32(1), u16(0, 0, 0, 0));
    const dinf = box('dinf', ...box('dref', u32(0, 1), ...box('url ', u32(1))));
    const avc1 = box('avc1', new Uint8Array(6), u16(1), u16(0, 0),
      u32(0, 0, 0), u16(this.width, this.height),
      u32(0x00480000, 0x00480000, 0), u16(1), new Uint8Array(32),
      u16(0x0018), u16(0xffff), ...box('avcC', this.avcC));
    const stsd = box('stsd', u32(0, 1), ...avc1);
    const stts = box('stts', u32(0, 1, n, delta));
    let ctts = [];
    if (hasCtts) {
      const runs = [];
      for (const o of offsets) {
        if (runs.length && runs[runs.length - 1][1] === o) runs[runs.length - 1][0]++;
        else runs.push([1, o]);
      }
      ctts = box('ctts', u32(0x01000000, runs.length), ...runs.map(([c, o]) => u32(c, o)));
    }
    const keyIdx = this.samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
    const stss = keyIdx.length && keyIdx.length < n
      ? box('stss', u32(0, keyIdx.length), u32(...keyIdx)) : [];
    const stsc = box('stsc', u32(0, 1, 1, n, 1));
    const stsz = box('stsz', u32(0, 0, n), u32(...this.samples.map((s) => s.data.length)));
    const stco = box('stco', u32(0, 1, chunkOffset));
    const stbl = box('stbl', ...stsd, ...stts, ...ctts, ...stss, ...stsc, ...stsz, ...stco);
    const minf = box('minf', ...vmhd, ...dinf, ...stbl);
    const mdia = box('mdia', ...mdhd, ...hdlr, ...minf);
    const trak = box('trak', ...tkhd, ...elst, ...mdia);
    const moov = box('moov', ...mvhd, ...trak);
    void mdatDataSize;
    return [...ftyp, ...mdat, ...moov];
  }
}

// Internals exported for the node synthetic tests (slow-render
// timestamps, muxer remux, zip round-trip). Not used by the game.
export const __captureInternals = {
  frameTimestampUs, runDeterministicFrames, crc32, buildZipParts, Mp4Muxer,
};

// ==================== browser capture mode ====================

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// MessageChannel yield: not subject to background-tab timer throttling,
// so the frame loop keeps stepping even if the tab is hidden/occluded.
const yieldControl = (() => {
  if (typeof MessageChannel === 'undefined') return () => sleep(0);
  const channel = new MessageChannel();
  let resolveFn = null;
  channel.port1.onmessage = () => { const r = resolveFn; resolveFn = null; r?.(); };
  return () => new Promise((resolve) => {
    resolveFn = resolve;
    channel.port2.postMessage(0);
  });
})();

async function waitFor(predicate, timeoutMs, pollMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(pollMs);
  }
  return predicate();
}

async function probeH264Encoder(width, height) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const codec of H264_CODECS) {
    for (const hardwareAcceleration of ['prefer-hardware', 'prefer-software', undefined]) {
      const config = {
        codec, width, height,
        bitrate: 16_000_000,
        framerate: CAPTURE_FPS,
        latencyMode: 'realtime', // no B-frame delay; timestamps stay explicit
        avc: { format: 'avc' },
        ...(hardwareAcceleration ? { hardwareAcceleration } : {}),
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support?.supported) return support.config || config;
      } catch { /* try next candidate */ }
    }
  }
  return null;
}

export function initCaptureMode({
  scene, startGame, snapToPreset, testRepel = false,
  enterCaptureViewport, exitCaptureViewport,
  beginDeterministicCapture, stepDeterministicFrame, endDeterministicCapture,
} = {}) {
  if (!CAPTURE_SCENES.includes(scene)) return false;

  const params = new URLSearchParams(location.search);
  const requested = Number(params.get('captureSeconds'));
  const seconds = Number.isFinite(requested) && requested > 0
    ? Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, requested))
    : DEFAULT_SECONDS;
  const totalFrames = Math.round(seconds * CAPTURE_FPS);
  const forcedFormat = ['mp4', 'frames'].includes(params.get('captureFormat'))
    ? params.get('captureFormat') : null;

  const capture = {
    scene,
    status: 'starting',
    format: null,          // 'mp4' | 'frames-zip'
    codec: null,
    fps: CAPTURE_FPS,
    seconds,
    totalFrames,
    framesRendered: 0,
    framesEncoded: 0,
    width: CAPTURE_WIDTH,
    height: CAPTURE_HEIGHT,
    canvasWidth: null,
    canvasHeight: null,
    pixelRatio: null,
    filename: `typhoon-${scene}.mp4`,
    size: null,
    blobUrl: null,
    error: null,
    warning: null,
    hook: 'pending',
    focusEvents: 0,        // blur/hide during take (ignored, not fatal)
    startedAt: null,       // real wall ms (operator info only)
    wallMs: null,          // real time the take took to render+encode
    durationMs: seconds * 1000, // clip duration (frames / fps)
  };
  window.__CAPTURE = capture;

  let running = false;
  let stopRequested = false;

  // ---- visible DOM status line (outside canvas: never recorded) ----
  let statusEl = document.getElementById('captureStatus');
  if (!statusEl) {
    statusEl = document.createElement('div');
    statusEl.id = 'captureStatus';
    document.body.appendChild(statusEl);
  }
  statusEl.setAttribute('role', 'status');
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
    const parts = [
      `CAPTURE ${capture.status}`,
      `scene=${scene}`,
      `format=${capture.format || 'pending'}`,
      `size=${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}`,
      `fps=${CAPTURE_FPS}`,
      `duration=${seconds}s`,
      `frames=${capture.framesRendered}/${totalFrames}`,
      `encoded=${capture.framesEncoded}`,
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
    const isError = capture.status === 'error';
    statusEl.style.color = isError ? '#ff8a80' : '#b9f6ca';
    statusEl.style.borderColor = isError
      ? 'rgba(255,82,82,0.85)' : 'rgba(105,240,174,0.7)';
  }

  function setStatus(status, detail = '') {
    capture.status = status;
    document.title = `[capture:${scene} ${status} ${capture.framesRendered}/${totalFrames}] Typhoon Tycoon 3D`;
    console.info(`[capture] ${scene}: ${status}${detail ? ` — ${detail}` : ''}`);
    renderStatusLine();
  }

  // Focus/visibility loss no longer aborts or freezes the take:
  // deterministic stepping ignores the wall clock and auto-pause is
  // disabled in capture mode. It is counted for operator visibility.
  const noteFocusEvent = (kind) => {
    if (!running) return;
    capture.focusEvents += 1;
    if (capture.focusEvents === 1) {
      capture.warning =
        `${kind} during capture — ignored: deterministic fixed-step ` +
        'capture continues without rAF/focus (round 18).';
      console.warn(`[capture] ${scene}: ${capture.warning}`);
      renderStatusLine();
    }
  };
  window.addEventListener('blur', () => noteFocusEvent('window blur'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) noteFocusEvent('tab hidden');
  });

  function gameCanvas() {
    return document.querySelector('body > canvas');
  }

  async function stageScene() {
    if (typeof window.__setupCaptureScene === 'function') {
      capture.hook = 'setupCaptureScene';
      await window.__setupCaptureScene(scene);
      if (window.__CAPTURE_SCENE_READY !== scene) {
        const ready = await waitFor(
          () => window.__CAPTURE_SCENE_READY === scene, READY_WAIT_MS);
        if (!ready) {
          capture.warning =
            '__setupCaptureScene ran but never set ' +
            `window.__CAPTURE_SCENE_READY === '${scene}'; recording anyway.`;
        }
      }
      return;
    }
    if (window.__CAPTURE_SCENE_READY === scene) {
      capture.hook = 'scene-ready-flag';
      return;
    }
    const appeared = await waitFor(
      () => typeof window.__setupCaptureScene === 'function'
        || window.__CAPTURE_SCENE_READY === scene,
      HOOK_WAIT_MS);
    if (appeared) return stageScene();
    capture.hook = 'absent-fallback';
    capture.warning =
      'No window.__setupCaptureScene hook from game.js; recording the ' +
      'unstaged fallback framing instead.';
    try { snapToPreset?.(FALLBACK_PRESET[scene]); } catch { /* framing only */ }
  }

  async function waitForTexture() {
    // Let the satellite texture land before frame 0 so it does not pop
    // in mid-clip. Bounded: a failed/slow texture never blocks the take.
    setStatus('waiting-texture', 'waiting for satellite texture (max 20 s)');
    const settled = await waitFor(
      () => window.__TEXSTATUS && window.__TEXSTATUS.state !== 'loading',
      TEXTURE_WAIT_MS, 250);
    if (!settled) {
      capture.warning = 'satellite texture still loading after 20 s; capturing anyway.';
      console.warn(`[capture] ${scene}: ${capture.warning}`);
    }
  }

  // One full take in the given format. Throws on failure; the caller
  // falls back from mp4 to the frame archive and restages from scratch.
  async function runAttempt(format, { waitTexture }) {
    if (typeof beginDeterministicCapture !== 'function'
        || typeof stepDeterministicFrame !== 'function'
        || typeof endDeterministicCapture !== 'function') {
      throw new Error('deterministic capture hooks missing: main.js must pass ' +
        'begin/step/endDeterministicCapture from systems/game.js.');
    }
    if (typeof enterCaptureViewport !== 'function'
        || typeof exitCaptureViewport !== 'function') {
      throw new Error('capture viewport hooks missing: main.js must pass ' +
        'enterCaptureViewport/exitCaptureViewport from core/three-setup.js.');
    }
    capture.format = format === 'mp4' ? 'mp4' : 'frames-zip';
    capture.codec = null;
    capture.framesRendered = 0;
    capture.framesEncoded = 0;
    capture.filename = format === 'mp4'
      ? `typhoon-${scene}.mp4` : `typhoon-${scene}-frames.zip`;

    const info = enterCaptureViewport(CAPTURE_WIDTH, CAPTURE_HEIGHT) || {};
    capture.canvasWidth = info.canvasWidth ?? null;
    capture.canvasHeight = info.canvasHeight ?? null;
    capture.pixelRatio = info.pixelRatio ?? null;
    try {
      startGame({ testRepel: testRepel || scene === 'repel' });
      if (waitTexture) await waitForTexture();
      // Fresh start after any texture wait, then virtual time + seeded
      // RNG, prime (anchor subsystems, place defaults), then stage.
      startGame({ testRepel: testRepel || scene === 'repel' });
      beginDeterministicCapture(scene);
      try {
        for (let i = 0; i < 3; i++) stepDeterministicFrame(1 / CAPTURE_FPS, -1);
        setStatus('staging', `staging ${scene} under virtual clock`);
        await stageScene();

        const canvas = gameCanvas();
        if (!canvas) throw new Error('WebGL canvas not found.');
        if (canvas.width !== CAPTURE_WIDTH || canvas.height !== CAPTURE_HEIGHT) {
          throw new Error(`canvas is ${canvas.width}×${canvas.height}, expected fixed ` +
            `${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}; refusing to capture a wrong-shaped clip.`);
        }
        capture.canvasWidth = canvas.width;
        capture.canvasHeight = canvas.height;
        // Synchronous snapshot target: drawImage right after render,
        // before compositing can clear the WebGL drawing buffer.
        const snap = document.createElement('canvas');
        snap.width = CAPTURE_WIDTH;
        snap.height = CAPTURE_HEIGHT;
        const snapCtx = snap.getContext('2d', { alpha: false });

        let encoder = null;
        let muxer = null;
        let encoderError = null;
        const frameEntries = [];
        let frameExt = null;

        if (format === 'mp4') {
          const config = await probeH264Encoder(CAPTURE_WIDTH, CAPTURE_HEIGHT);
          if (!config) {
            throw new Error('WebCodecs H.264 encoding unavailable in this browser ' +
              '(VideoEncoder/VideoFrame missing or no avc1 config supported).');
          }
          capture.codec = config.codec;
          muxer = new Mp4Muxer({ width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT, fps: CAPTURE_FPS });
          encoder = new VideoEncoder({
            output: (chunk, metadata) => {
              const desc = metadata?.decoderConfig?.description;
              if (desc && !muxer.avcC) {
                muxer.avcC = desc instanceof Uint8Array ? desc : new Uint8Array(desc);
              }
              const data = new Uint8Array(chunk.byteLength);
              chunk.copyTo(data);
              muxer.addSample(data, {
                key: chunk.type === 'key',
                timestampUs: chunk.timestamp,
              });
              capture.framesEncoded += 1;
            },
            error: (e) => { encoderError = e; },
          });
          encoder.configure(config);
        }

        setStatus('recording',
          `${totalFrames} frames at ${CAPTURE_FPS} fps fixed-step, ` +
          `${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}, format=${capture.format}` +
          `${capture.codec ? ` codec=${capture.codec}` : ''}; ` +
          'real time may take minutes — watch frames climb.');
        const rendered = await runDeterministicFrames({
          totalFrames,
          fps: CAPTURE_FPS,
          shouldStop: () => stopRequested,
          step: (i) => {
            stepDeterministicFrame(1 / CAPTURE_FPS, i);
            snapCtx.drawImage(canvas, 0, 0);
            capture.framesRendered = i + 1;
            if (i % 5 === 0 || i === totalFrames - 1) renderStatusLine();
          },
          encode: async (i, timestampUs) => {
            if (encoderError) throw new Error(`VideoEncoder error: ${encoderError.message || encoderError}`);
            if (format === 'mp4') {
              const frame = new VideoFrame(snap, {
                timestamp: timestampUs,
                duration: Math.round(1_000_000 / CAPTURE_FPS),
              });
              try {
                encoder.encode(frame, { keyFrame: i % CAPTURE_FPS === 0 });
              } finally {
                frame.close();
              }
              // Backpressure: never queue unbounded 1080p frames.
              while (encoder.encodeQueueSize > 10 && !encoderError) {
                await Promise.race([
                  new Promise((r) => encoder.addEventListener('dequeue', r, { once: true })),
                  sleep(250),
                ]);
              }
              if (encoderError) throw new Error(`VideoEncoder error: ${encoderError.message || encoderError}`);
            } else {
              if (!frameExt) {
                const probe = await new Promise((r) => snap.toBlob(r, 'image/webp', 0.85));
                frameExt = probe && probe.type === 'image/webp' ? 'webp' : 'jpg';
                if (frameExt === 'webp' && probe) {
                  const bytes = new Uint8Array(await probe.arrayBuffer());
                  frameEntries.push({
                    name: `frame-${String(i).padStart(6, '0')}.webp`,
                    data: probe, crc: crc32(bytes), size: probe.size,
                  });
                  capture.framesEncoded += 1;
                  return;
                }
              }
              const blob = await new Promise((r) => snap.toBlob(
                r, frameExt === 'webp' ? 'image/webp' : 'image/jpeg', 0.85));
              if (!blob) throw new Error(`canvas.toBlob failed at frame ${i}`);
              const bytes = new Uint8Array(await blob.arrayBuffer());
              frameEntries.push({
                name: `frame-${String(i).padStart(6, '0')}.${frameExt}`,
                data: blob, crc: crc32(bytes), size: blob.size,
              });
              capture.framesEncoded += 1;
            }
          },
          yieldControl,
        });

        if (stopRequested && rendered < MIN_SECONDS * CAPTURE_FPS) {
          const err = new Error(`stopped early at ${rendered}/${totalFrames} frames ` +
            `(< ${MIN_SECONDS} s); take discarded.`);
          err.stopped = true;
          throw err;
        }
        setStatus('finalising', `${rendered} frames rendered`);
        capture.durationMs = Math.round(rendered * 1000 / CAPTURE_FPS);

        if (format === 'mp4') {
          await encoder.flush();
          encoder.close();
          if (encoderError) throw new Error(`VideoEncoder error: ${encoderError.message || encoderError}`);
          if (capture.framesEncoded !== rendered) {
            throw new Error(`encoder produced ${capture.framesEncoded} chunks for ` +
              `${rendered} frames; refusing an incomplete clip.`);
          }
          return new Blob(muxer.finalize(), { type: 'video/mp4' });
        }
        const manifest = {
          scene, fps: CAPTURE_FPS, frames: rendered,
          width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT,
          seconds: rendered / CAPTURE_FPS, frameExt,
          generator: 'typhoon-tycoon-3d deterministic capture (round 18)',
          assemble: `tools/make-clip.sh typhoon-${scene}-frames.zip assets/videos/${scene} --expect-1920x1080 --contact-sheet`,
        };
        const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
        const entries = [
          { name: 'manifest.json', data: manifestBytes, crc: crc32(manifestBytes), size: manifestBytes.length },
          ...frameEntries,
        ];
        return new Blob(buildZipParts(entries), { type: 'application/zip' });
      } finally {
        endDeterministicCapture();
      }
    } finally {
      try { exitCaptureViewport(); } catch { /* restore is best-effort */ }
    }
  }

  async function start() {
    if (running) return capture;
    running = true;
    stopRequested = false;
    capture.error = null;
    capture.warning = null;
    capture.focusEvents = 0;
    capture.size = null;
    capture.wallMs = null;
    capture.startedAt = Date.now();
    if (capture.blobUrl) { URL.revokeObjectURL(capture.blobUrl); capture.blobUrl = null; }
    setStatus('starting');

    const attempts = forcedFormat ? [forcedFormat] : ['mp4', 'frames'];
    let lastError = null;
    for (let a = 0; a < attempts.length; a++) {
      try {
        const blob = await runAttempt(attempts[a], { waitTexture: a === 0 });
        capture.size = blob.size;
        capture.blobUrl = URL.createObjectURL(blob);
        capture.wallMs = Date.now() - capture.startedAt;
        if (blob.size === 0) throw new Error('capture produced an empty file (0 bytes).');
        setStatus('done',
          `${capture.filename}, ${blob.size} bytes, ${capture.framesRendered} frames ` +
          `at ${CAPTURE_FPS} fps (${(capture.durationMs / 1000).toFixed(2)} s clip), ` +
          `${CAPTURE_WIDTH}×${CAPTURE_HEIGHT}, format=${capture.format}, ` +
          `real time ${(capture.wallMs / 1000).toFixed(1)} s`);
        const link = document.createElement('a');
        link.href = capture.blobUrl;
        link.download = capture.filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        running = false;
        return capture;
      } catch (err) {
        lastError = err;
        console.error(`[capture] ${scene}: ${attempts[a]} attempt failed — ${err?.message || err}`);
        if (err?.stopped || a === attempts.length - 1) break;
        capture.warning =
          `${attempts[a]} capture failed (${err?.message || err}); ` +
          'restarting take as deterministic frame-sequence archive.';
        renderStatusLine();
      }
    }
    capture.error = lastError?.message || String(lastError);
    capture.wallMs = Date.now() - capture.startedAt;
    setStatus('error', capture.error);
    running = false;
    return capture;
  }

  function stop() {
    if (running) stopRequested = true;
    return capture;
  }

  window.__CAPTURE_START = start;
  window.__CAPTURE_STOP = stop;
  renderStatusLine();
  start().catch((err) => {
    capture.error = `unexpected capture failure: ${err?.message || err}`;
    setStatus('error', capture.error);
    running = false;
  });
  return true;
}

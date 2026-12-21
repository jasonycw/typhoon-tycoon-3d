# Continuous clip capture (round 16)

Real continuous recording for README clips — replacing the old frame-burst
slideshows (`laser-firing.mp4` was 3 frames at 1.5 fps,
`typhoon-approach.mp4` was 8 frames at 3 fps). No screenshot bursts, no
duplicated padding, no interpolation: if a take is not genuinely moving,
the tooling rejects it.

## How it works

`?capture=<scene>` autostarts the game, stages a deterministic scene via
the `window.__setupCaptureScene(scene)` hook in `src/systems/game.js`
(camera / time-of-day / structures / storms), then records the WebGL
canvas with `canvas.captureStream(60)` + `MediaRecorder`
(VP9 → VP8 → default WebM) for 8 seconds and auto-downloads
`typhoon-<scene>.webm`.

- **Canvas only:** the HUD, build buttons and overlays are DOM, not
  canvas, so they never appear in the clip. There is no recording
  overlay either — status is in `window.__CAPTURE`, the console and the
  tab title, so no frame is polluted.
- **Focus is mandatory:** the game auto-pauses on window blur / tab
  hide. Keep the tab focused and visible for the whole take. If focus
  is lost mid-record, capture aborts with an explicit error instead of
  emitting frozen frames; refocus and run `window.__CAPTURE_START()`
  in the console to retry. `window.__CAPTURE_STOP()` stops early.
- Without `?capture=`, normal play is unaffected; `?shot=`, `?ocean=`
  and `?test=repel` behave exactly as before.

## Browser steps (per scene)

Serve the repo (or use the live site) and open one URL per scene.
Use a Chromium-based browser (MediaRecorder + VP9/VP8 WebM).

| Scene | URL | Download |
|---|---|---|
| cinematic | `index.html?capture=cinematic` | `typhoon-cinematic.webm` |
| laser | `index.html?capture=laser` | `typhoon-laser.webm` |
| repel | `index.html?capture=repel` | `typhoon-repel.webm` |
| typhoon | `index.html?capture=typhoon` | `typhoon-typhoon.webm` |
| daynight | `index.html?capture=daynight` | `typhoon-daynight.webm` |

Live example: `https://jasonycw.github.io/typhoon-tycoon-3d/?capture=laser`

1. Open the URL and **keep the tab focused and visible** — do not click
   away, minimise, or switch tabs until it finishes (~10 s total:
   staging + warmup + 8 s recording).
2. Wait until `window.__CAPTURE.status === 'done'`
   (tab title shows `[capture:<scene> done]`). Check
   `window.__CAPTURE.error === null` and
   `window.__CAPTURE.hook === 'setupCaptureScene'`
   (`'absent-fallback'` means game.js did not stage the scene — do not
   ship that take). `window.__CAPTURE.rafFrames` should be roughly
   8 × your display refresh rate (≈480 at 60 Hz).
3. The file auto-downloads to the browser's download folder as
   `typhoon-<scene>.webm` (also available via `window.__CAPTURE.blobUrl`).
   If the browser asks where to save, save it there — after `done`,
   focus no longer matters.
4. Optional: `?capture=laser&captureSeconds=10` records 10 s instead of
   8 (clamped to 6–10 s).

If `status === 'error'`, read `window.__CAPTURE.error` — unsupported
MediaRecorder, a throwing scene hook, an empty recording and focus loss
all report explicitly rather than producing a bad clip.

## Convert + validate

From the repo root, per scene (adjust the download path):

```sh
tools/make-clip.sh ~/Downloads/typhoon-cinematic.webm assets/videos/cinematic --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-laser.webm     assets/videos/laser     --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-repel.webm     assets/videos/repel     --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-typhoon.webm   assets/videos/typhoon   --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-daynight.webm  assets/videos/daynight  --contact-sheet
```

Outputs: `assets/videos/<scene>.mp4` (60 fps when the source is ≥59 fps,
otherwise the source rate — never upconverted by duplicating frames) and
`assets/videos/<scene>.gif` (24 fps, ≤960 px wide), plus
`assets/videos/<scene>-contact.jpg` with `--contact-sheet`.
`--start SEC` / `--duration SEC` (6–10) trim a longer take; a 6–8 s take
is used whole. Shorter than 6 s is rejected — never padded.

`make-clip.sh` validates its own output and refuses to write anything
that fails. To re-check existing clips at any time:

```sh
tools/validate-clip.sh assets/videos/*.mp4 assets/videos/*.gif
```

Acceptance gate (exit non-zero on any failure, with reasons):

- duration 6–10 s
- MP4 ≥ 30 fps (prefer 60), GIF ≥ 24 fps — *effective* fps from counted
  decoded frames, so a lying container header cannot pass
- \> 90% unique decoded frames (frame-hash comparison)
- ≤ 10% near-exact frozen time (`freezedetect` at −60 dB)

The validator prints ffprobe metadata plus a metrics line per file
(`fps=… unique_frames=… unique_ratio=… frozen=…`) — keep that output as
the evidence when reporting a clip as done.

## Contact sheet (visual evidence)

`--contact-sheet` above writes one automatically. Manually:

```sh
ffmpeg -y -i assets/videos/laser.mp4 \
  -vf "fps=1,scale=320:-2,tile=4x2:margin=4:padding=4" -frames:v 1 \
  assets/videos/laser-contact.jpg
```

Eight frames, one per second: motion (storm position, beams, camera,
light) must visibly progress across tiles — identical tiles mean a PPT.

## Frame sequences

`tools/make-clip.sh <frames-dir> <fps> <output-basename> [glob]` still
exists for genuinely high-rate sequences, but now requires fps ≥ 30 and
≥ 6 s of frames, and the output must pass the same uniqueness gate.
A 1 fps screenshot burst is rejected, not sped up.

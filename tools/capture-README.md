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

- **Fixed 1920×1080 landscape, whatever the window shape:** before
  staging, capture pins the renderer to exactly 1920×1080 at
  pixelRatio 1 and the camera aspect to 16:9
  (`enterCaptureViewport` in `src/core/three-setup.js`). A portrait
  window (e.g. an 886×1920 cloud-browser viewport) only letterboxes the
  on-screen preview via CSS — the recorded bitmap is never portrait and
  never stretched. Normal window-sized rendering is restored after
  done/error/abort. If the canvas or the capture track is somehow not
  1920×1080, capture fails explicitly instead of emitting a
  wrong-shaped clip.
- **Canvas only:** the HUD, build buttons and overlays are DOM, not
  canvas, so they never appear in the clip.
- **Screenshot-verifiable status line:** a DOM bar at the top of the
  page (`#captureStatus`, outside the canvas so never recorded) shows
  `CAPTURE <status> scene=<scene> size=1920×1080 duration=…
  rafFrames=… error=… file=typhoon-<scene>.webm` throughout, and after
  `done` adds the byte count and makes the filename a clickable
  download link. A plain screenshot of that line verifies the take —
  no console access needed. Status is also in `window.__CAPTURE`
  (including `width`/`height`, `canvasWidth`/`canvasHeight`,
  `trackWidth`/`trackHeight`, `pixelRatio`, `recordedMs`), the console
  and the tab title.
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
2. Wait until the status line reads `CAPTURE done … size=1920×1080 …
   error=none file=typhoon-<scene>.webm` (equivalently
   `window.__CAPTURE.status === 'done'`; tab title shows
   `[capture:<scene> done]`). Screenshot that line as evidence. Check
   `window.__CAPTURE.error === null`,
   `window.__CAPTURE.canvasWidth === 1920`,
   `window.__CAPTURE.canvasHeight === 1080` and
   `window.__CAPTURE.hook === 'setupCaptureScene'`
   (`'absent-fallback'` means game.js did not stage the scene — do not
   ship that take). `window.__CAPTURE.rafFrames` should be roughly
   8 × your display refresh rate (≈480 at 60 Hz).
3. **Where the download lands:** the file auto-downloads as
   `typhoon-<scene>.webm` into **that browser profile's download
   folder** — in a cloud/remote browser that is the cloud browser's
   download folder, *not* the repo, the workspace, or your local
   `~/Downloads` (unless the browser runs on your own machine). The
   parent/operator retrieves it from there: the browser task reports
   the exact filename from the status line / downloads UI, and the
   file is collected from the browser's download folder by whatever
   file-retrieval route that browser provides. If the auto-download
   was blocked or cannot be found, click the filename link in the
   status line (same blob, `window.__CAPTURE.blobUrl`) to download
   again — do this before reloading, the blob URL dies on reload.
   Never upload the clip to a third-party file host to move it, and
   no credentials are involved at any step. If the browser asks where
   to save, save it in the download folder — after `done`, focus no
   longer matters.
4. Optional: `?capture=laser&captureSeconds=10` records 10 s instead of
   8 (clamped to 6–10 s).

If `status === 'error'`, read `window.__CAPTURE.error` — unsupported
MediaRecorder, a throwing scene hook, an empty recording and focus loss
all report explicitly rather than producing a bad clip.

## Convert + validate

From the repo root, per scene (adjust the download path):

```sh
tools/make-clip.sh ~/Downloads/typhoon-cinematic.webm assets/videos/cinematic --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-laser.webm     assets/videos/laser     --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-repel.webm     assets/videos/repel     --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-typhoon.webm   assets/videos/typhoon   --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-daynight.webm  assets/videos/daynight  --expect-1920x1080 --contact-sheet
```

(`--expect-1920x1080` enforces the fixed capture size for these
sources; without it a different-sized smooth source only warns and is
still converted. Adjust `~/Downloads/` to wherever the retrieved file
actually is — see "Where the download lands" above.)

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
# raw capture source: also enforce the fixed 1920x1080 size
tools/validate-clip.sh --expect-size 1920x1080 ~/Downloads/typhoon-laser.webm
```

Verification checklist per scene: (1) status-line screenshot shows
`CAPTURE done`, `size=1920×1080`, `error=none`, the filename and a
plausible `rafFrames`; (2) `ffprobe` on the retrieved WebM shows
`width=1920 height=1080`; (3) `validate-clip.sh --expect-size
1920x1080` passes on the source; (4) `make-clip.sh
--expect-1920x1080` passes its output gate; (5) contact sheet shows
motion progressing tile to tile.

Acceptance gate (exit non-zero on any failure, with reasons):

- duration 6–10 s
- exact size when `--expect-size WxH` is given (opt-in; outputs at
  1280/960 wide are validated without it)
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

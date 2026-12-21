# Deterministic clip capture (round 18)

Real continuous clips for the README — replacing both the old
frame-burst slideshows (`laser-firing.mp4` was 3 frames at 1.5 fps)
and round 17's wall-clock recordings, whose WebMs were PPT again
(ffprobe: 3–5 frames, rafFrames 6–11) because cloud-browser rAF
throttling + game auto-pause + `MediaRecorder`/`canvas.captureStream`
made the clip timeline depend on how often the browser painted.

Round 18 removes wall clock and rAF from the timeline entirely.
Re-recording the old way is not a fix; this is a different pipeline.

## How it works

`?capture=<scene>` autostarts the game, stages a deterministic scene
(camera / fixed start time / structures / storms, `__setupCaptureScene`
in `src/systems/game.js`), then **explicitly steps** the simulation,
camera and effects at a fixed **1/60 s timestep** under a virtual
`performance.now()` + seeded `Math.random`, rendering and encoding
each frame with explicit timestamp `i/60` s:

- **480 frames for the default 8 s** (`&captureSeconds=6..10` →
  360–600 frames), always **1920×1080, 60 fps**, whatever the window
  shape (portrait windows letterbox the preview only) and however
  long each frame takes to render/encode in real time. A slow/cloud
  browser may need **minutes** per take — that is expected; the
  status line shows `frames=<rendered>/480 encoded=<n>` climbing.
- **Auto-pause is disabled** in capture mode: blur / tab-hide /
  long frame gaps are counted (`focusEvents`) and ignored, never
  aborting or freezing the take. Focus is no longer required.
- **Primary output:** WebCodecs `VideoEncoder` H.264 + a small
  built-in MP4 muxer (no CDN) → `typhoon-<scene>.mp4`.
- **Fallback output:** if WebCodecs/H.264 is unavailable or encoding
  fails, the take automatically restarts as a deterministic
  frame-sequence archive → `typhoon-<scene>-frames.zip`
  (`frame-000000.webp` … WebP q0.85, JPEG if WebP encode is
  unsupported, plus `manifest.json` with fps/frames/size).
  `tools/make-clip.sh` assembles it at exactly 60 fps. Force a path
  with `&captureFormat=mp4|frames`.
- **Canvas only:** HUD/build buttons/overlays are DOM, never recorded.
- **Screenshot-verifiable status line** (`#captureStatus`, outside the
  canvas): `CAPTURE <status> scene=<scene> format=mp4|frames-zip
  size=1920×1080 fps=60 duration=8s frames=<n>/480 encoded=<n>
  error=none file=typhoon-<scene>.mp4`, plus bytes and a clickable
  download link after `done`. Same data in `window.__CAPTURE`
  (`status`, `format`, `codec`, `framesRendered`, `framesEncoded`,
  `totalFrames`, `filename`, `size`, `error`, `hook`, `wallMs`),
  the console and the tab title.
- Without `?capture=`, normal play is unchanged.

Scenes (fixed start time, hero subject tracked for the whole take at
real storm speed): `cinematic` 08:00 harbour orbit, storm arriving;
`laser` 17:30 dusk, closer tracking shot of laser tower + beam +
typhoon; `repel` 10:00, full 45 u ring with storms deflecting across
it; `typhoon` 11:00, close tracked spiral approaching HK;
`daynight` 16:45 → ~20:45 dusk-to-night orbit with city lights.

## Fixed-time verification shots

`?shot=` views are frozen at a fixed time of day (round 18), so
screenshots are comparable whenever taken:

| URL | View |
|---|---|
| `?shot=default` | default preset, **10:00 frozen** |
| `?shot=region` / `?shot=hk` / `?shot=airport` / `?shot=top` | preset, 10:00 frozen |
| `?shot=region&time=21` | region, **21:00 frozen** (night) |
| `?shot=night` | default preset, 21:00 frozen |
| `?shot=hk&time=17:45` | harbour at dusk, frozen |

`&time=` accepts `21`, `21:30` or `6.5` (0–24). Frozen = simulation
held at one instant (storms, HUD clock and day clock do not advance;
late satellite texture still appears). Confirm via tab title
`[shot:<name> HH:MM frozen]` or `window.__SHOT`.

## Browser steps (per scene)

Serve the repo (or use the live site) and open one URL per scene.
Chromium-based browser recommended (WebCodecs H.264); without it the
frame-archive fallback still produces a valid take.

| Scene | URL | Download |
|---|---|---|
| cinematic | `index.html?capture=cinematic` | `typhoon-cinematic.mp4` |
| laser | `index.html?capture=laser` | `typhoon-laser.mp4` |
| repel | `index.html?capture=repel` | `typhoon-repel.mp4` |
| typhoon | `index.html?capture=typhoon` | `typhoon-typhoon.mp4` |
| daynight | `index.html?capture=daynight` | `typhoon-daynight.mp4` |

(Fallback downloads are `typhoon-<scene>-frames.zip` instead.)

Live example: `https://jasonycw.github.io/typhoon-tycoon-3d/?capture=laser`

1. Open the URL. **Do not judge by elapsed time** — in a slow/cloud
   browser a take can take minutes of real time. Watch the status
   line: `frames=` must climb to `480/480` (default 8 s). Focus /
   visibility no longer matter, but keep the tab open.
2. Wait for `CAPTURE done … format=mp4 size=1920×1080 fps=60
   frames=480/480 encoded=480 error=none file=typhoon-<scene>.mp4
   bytes=<n>` (equivalently `window.__CAPTURE.status === 'done'`).
   Screenshot that line as evidence. Check `error === null`,
   `framesRendered === totalFrames`, `framesEncoded === totalFrames`,
   `canvasWidth === 1920`, `canvasHeight === 1080`,
   `hook === 'setupCaptureScene'`. `format=frames-zip` is also a
   valid take (assemble with make-clip below) — note the `warning=`
   line explaining why the fallback ran.
3. **Where the download lands:** the file auto-downloads into **that
   browser profile's download folder** — in a cloud/remote browser
   that is the cloud browser's download folder, not the repo or your
   local `~/Downloads`. Retrieve it from there by whatever
   file-retrieval route that browser provides, using the exact
   filename from the status line. If the auto-download was missed,
   click the filename link in the status line (same blob) before
   reloading. Never upload the clip to a third-party file host.
4. Optional: `&captureSeconds=10` (600 frames) or `=6` (360);
   `&captureFormat=frames` forces the archive path (e.g. to test it).
   `window.__CAPTURE_STOP()` stops early (finalises only if ≥ 6 s of
   frames exist); `window.__CAPTURE_START()` retakes after done/error.

## Convert + validate

From the repo root, per scene (adjust the download path; `.mp4` or
`-frames.zip` both work):

```sh
tools/make-clip.sh ~/Downloads/typhoon-cinematic.mp4 assets/videos/cinematic --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-laser.mp4     assets/videos/laser     --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-repel.mp4     assets/videos/repel     --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-typhoon.mp4   assets/videos/typhoon   --expect-1920x1080 --contact-sheet
tools/make-clip.sh ~/Downloads/typhoon-daynight.mp4  assets/videos/daynight  --expect-1920x1080 --contact-sheet
# fallback archive example:
tools/make-clip.sh ~/Downloads/typhoon-laser-frames.zip assets/videos/laser --expect-1920x1080 --contact-sheet
```

Outputs: `assets/videos/<scene>.mp4` (60 fps from a 60 fps source)
and `assets/videos/<scene>.gif` (24 fps, ≤960 px wide), plus
`<scene>-contact.jpg` with `--contact-sheet`. `--duration SEC`
(6–10) trims a longer take; nothing is ever padded with duplicated
frames. `make-clip.sh` validates its own output and refuses to write
anything that fails.

Re-check raw captures and outputs at any time:

```sh
tools/validate-clip.sh --expect-size 1920x1080 ~/Downloads/typhoon-laser.mp4
tools/validate-clip.sh --expect-size 1920x1080 ~/Downloads/typhoon-laser-frames.zip
tools/validate-clip.sh assets/videos/*.mp4 assets/videos/*.gif
```

Acceptance gate (exit non-zero on any failure, with reasons):

- duration 6–10 s
- exact size when `--expect-size WxH` is given (1920×1080 for raw
  captures; outputs at 1280/960 wide are validated without it)
- MP4 ≥ 30 fps (target 60 — below 59 warns), GIF ≥ 24 fps —
  *effective* fps from counted decoded frames, so a lying container
  header (or a 3-frame PPT WebM) cannot pass
- \> 90% unique decoded frames (frame-hash comparison)
- ≤ 10% near-exact frozen time (`freezedetect` at −60 dB)
- frame archives: manifest fps/frame-count/size/duration checked;
  decoded uniqueness/frozen gates run on the assembled MP4/GIF

Verification checklist per scene: (1) status-line screenshot shows
`CAPTURE done`, `size=1920×1080`, `fps=60`, `frames=480/480`,
`encoded=480`, `error=none`, filename + bytes; (2) `ffprobe` on the
retrieved file shows 1920×1080, ~480 frames, 8.00 s (MP4) or the
archive manifest says 480 frames at 60 fps (ZIP); (3)
`validate-clip.sh --expect-size 1920x1080` passes on the source;
(4) `make-clip.sh --expect-1920x1080` passes its output gate;
(5) contact sheet shows motion progressing tile to tile.

## Contact sheet (visual evidence)

`--contact-sheet` above writes one automatically. Manually:

```sh
ffmpeg -y -i assets/videos/laser.mp4 \
  -vf "fps=1,scale=320:-2,tile=4x2:margin=4:padding=4" -frames:v 1 \
  assets/videos/laser-contact.jpg
```

Eight frames, one per second: motion (storm position, beams, camera,
light) must visibly progress across tiles — identical tiles mean a PPT.

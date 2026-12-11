# Typhoon Tycoon 3D

A **true-3D** tower-defence remake of [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) (2015), rebuilt on the 2.5D Three.js version at [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon).

**Play online:** https://jasonycw.github.io/typhoon-tycoon-3d/ (GitHub Pages — no server, no build step, just open the link)

Defend Hong Kong from typhoons for 20 years. The game plays on the whole South China region — Hong Kong at the centre, mainland China to the north and west, Taiwan far to the east — on real satellite imagery, with a real Gerstner-wave ocean, a day/night cycle with a real moon, and eight structures to build.

## Screenshots

Real live screenshots captured 2026-12-11 during live verification — the daylight, night, laser and start-screen shots are from the Round 15 build (`Round 15 · 11ad099`); the airport shot is from the Round 13 build. No mock-ups, no renders.

![Default play view in daylight](assets/screenshots/region-day.jpg)
*Spring Day 08:00, Year 0 — the default play view in daylight: Hong Kong and the small Chek Lap Kok island at the centre, real satellite terrain, and the Round 15 sea — deep blue with near-shore foam and subtle mottling, no striping.*

![Night sea with the moon patch](assets/screenshots/region-night-moon.jpg)
*Summer Night 21:00, Year 2 — the moon patch on the south sea is a smooth radial glow with no banding; seven typhoons drift as grey moonlit spirals with directional shading, and the coastal city lights are on.*

![Laser tower firing](assets/screenshots/laser-action.jpg)
*Summer Night 20:00, Year 6 — two laser beams in a V from the tower platform, amber with white-hot cores, striking two grey moonlit typhoons; the beams are scaled to the tower, not Death-Star sized.*

![Chek Lap Kok airport, true scale](assets/screenshots/airport.jpg)
*Spring Dusk 16:00, Year 1 — the first clean airport shot: two runways, the platform and the small terminal at true local scale, with the container port cranes beside it.*

![Start screen](assets/screenshots/start-screen.jpg)
*The start screen — goal, controls and the Round 15 build marker with the satellite texture status.*

### Videos

Short clips from the same Round 13 live verification run (frame bursts captured during play, assembled with `tools/make-clip.sh` — MP4 linked, GIF embedded):

![Laser tower firing](assets/videos/laser-firing.gif)
*[laser-firing.mp4](assets/videos/laser-firing.mp4) (2.0 s, 3 frames at 1.5 fps, 1920×958) — laser beams firing at typhoons, with "TYPHOON DISSIPATED +80 HSI" toasts. The burst's 8-frame run also held a Year 8 banner frame and four Game Over frames; only the three clean laser frames are in the clip.*

![Typhoons approaching Hong Kong](assets/videos/typhoon-approach.gif)
*[typhoon-approach.mp4](assets/videos/typhoon-approach.mp4) (2.7 s, 8 frames at 3 fps, 1920×958) — typhoons converging on Hong Kong through the day/night cycle; the later frames of the run are Game Over overlays and are not in the clip.*

Still to capture live: the Gerstner ocean day and night, a repel tower diverting a storm around its ring, night lighting (moon, lit buildings, typhoons dimming after dark), the cinematic orbit over the harbour, and a full storm season at 2× speed.

## Features

- **Real 3D region on real satellite imagery** — the entire original 2D map as a 432 × 270-unit terrain: Hong Kong at the centre (Hong Kong Island, Kowloon, New Territories, Lantau and the outlying islands, with the real coastline, Victoria Harbour as a proper channel, and real peaks — Victoria Peak, Tai Mo Shan, Lantau Peak, Lion Rock — at ×4 vertical exaggeration), mainland China to the north and west with ridged relief, the Pearl River estuary to the west, and Taiwan ~250 units east. The ground texture is **real satellite imagery** (Esri World Imagery, 345 zoom-9 tiles stitched and thin-plate-spline warped onto the map). The original map distorts reality, so the warp misplaces the coastline by up to ~76 map px in places; at load the texture is corrected to the height field, so confident deep-sea texels are repainted with local land colour wherever they sit on raised land — sea texture never sits on land.
- **Hero assets at true scale** — the Hong Kong–Zhuhai–Macau Bridge and Chek Lap Kok airport are built to the map's own scale and sit on their satellite-texture features (runway centrelines, bridge deck line and island outlines verified against the texture). The original 2D map is non-uniformly distorted — the Hong Kong core is ~1.2 km per unit while the region as a whole is ~3.7 km per unit — so HK-core assets use the local scale, which is the only scale on which they sit on their texture features. Heights use a uniform **×4 vertical exaggeration** (the same factor the terrain already uses); deck and platform heights are storm-clearance floors above the wave crests, and the flying airliner stays at readability scale (a true-scale 70 m plane is sub-pixel everywhere except the airport shot).

  | Asset | Real | Game units |
  |---|---|---|
  | HZMB deck width | 33 m | 0.028 |
  | HZMB tower height | 200 m | 0.67 (×4) |
  | HZMB main bridge | 22.9 km | 19.9 (endpoint-anchored) |
  | HZMB tunnel | 6.7 km | 6.1 (endpoint-anchored) |
  | HKBCF / west island | ~1.5 km² | ~0.45 across |
  | Terminus island | 1,930 × 930 m | 1.6 × 0.8 |
  | Chek Lap Kok island | 12.5 km², ~5.0 × 2.3 km | 4.2 × 1.9 |
  | Runway (each) | 3,800 × 60 m | 3.2 × 0.05 |
  | Runway separation | ~1.55 km | 1.3 |
  | Terminal 1 | ~500 m long, 30 m tall | 0.42 × 0.12 (×4) |
  | Control tower | 70 m | 0.23 (×4) |
  | Parked airliner | 70 m long | 0.058 |
  | Hong Kong Island | 78 km², 13 km long | ~9.4 long (terrain) |
  | Taiwan | 394 × 144 km | 106 × 39 at regional scale (terrain, length compressed ~20% by the original map) |

- **A real Gerstner-wave ocean** — six directional wave trains with true Gerstner displacement and normals (wavelengths 55 / 34 / 16 / 11 / 7 / 4.5 units, fanning ~150° so the sea reads as a sea rather than one repeated diagonal train), sun/moon specular, coastal foam, depth-based colour and wind streaks. It reads as a sea at Region distance and up close (`?shot=hk`). The moon patch is a smooth radial glow at every night hour and season (verified at Spring 22:00, Summer 23:00, Autumn 03:00) — the sheen's normal blends to flat at Region distance so the swell cannot stripe it.
- **Night you can actually play** — a textured moon disc in the sky, real moonlight (a directional light from the moon's position plus a lifted hemisphere/ambient floor) so the terrain stays readable, lit buildings (a glow sprite and ground light pool per structure, windows brightened ×2.5 at night), and typhoons that dim with the night instead of glowing white against a dark map.
- **Typhoons at real satellite scale** — storms dwarf Hong Kong: visual diameter up to ~28 units (Hong Kong Island is ~11 long), the main face is the original game's real satellite storm image (`typhoon.png`) over a spiral underlay, with soft white cloud puffs, a tall eyewall around a real eye, a dark storm shadow on the sea, a rain curtain, lightning and distance-delayed thunder. Storms home on Hong Kong (heading recomputed every frame) and visibly shrink as they lose HP, never below 60% of spawn size; they drain HSI from the moment their leading edge reaches the Hong Kong zone, and after passing Hong Kong they turn translucent and dissolve instead of lingering over the island.
- **Combat** — laser towers on floating pontoons with aiming, recoiling twin barrels; the beam is scaled to the tower (core ~0.5 units, ~5 px at the default camera — it reads as coming *from* the tower, not dwarfing the island); spinning ice-crystal freeze towers; dish-tracking repel towers that divert storms around a visible orange ring and delay landfall by ~1–2 s (they do **not** make storms miss Hong Kong — homing re-aims every storm at the centre, so repel buys diversion and laser time, not a wall); smoking power plants; lathed nuclear cooling towers; a university with clock tower; a research centre with a scanning radio dish; a stepped, lit-window CheungKong HQ. Kill explosions with smoke and screen shake, building/tree destruction debris, an HK-hit red warning pulse, and earthquake shockwaves.
- **Seasons and day/night** — the 20-year game cycles through spring, summer, autumn and winter (one season per year, distinct palettes and light), and a 48 s day/night cycle runs through dawn, day, dusk and night with a moon, stars and 540 city lights (round soft glows). Both clocks run on wall time, so neither stalls under a throttled tab; hiding the tab auto-pauses the game instead of fast-forwarding it. The red danger vignette flashes on a typhoon's arrival over Hong Kong, then steps down to a subdued warning.
- **Camera** — drag to orbit, scroll / pinch to zoom, right-drag to pan, with damping and zoom limits. Presets: **Region** (strategic overview of the whole 432-wide map), **Low** (harbour close-up, looking west down the channel), **Top** (true top-down), **Cinematic** (a slow 90-second orbit around Hong Kong with the harbour centred — toggle it on/off; there is no depth-of-field post effect, because BokehPass would double the render cost and smear the depth-free effects, so the cinematic is a focus-pull by motion instead), **Reset** (default play view). The game opens with a cinematic pull-back: a low shot over the harbour that zooms out to reveal the whole region before settling into the default view.
- **Audio** — all SFX synthesised with WebAudio (laser, freeze, repel, explosions, build, power, earthquake, thunder, siren); the original BGM track is reused, with separate BGM / SFX mute toggles.
- **Modern glass HUD** — year countdown, HSI, typhoon count, Laser kills counter, power battery, 8-button toolbar with costs / power / tooltips and locked states, pause, 1×/2× speed, HD/SD quality toggle, help panel, and a radar minimap (bottom right) showing the whole region with live typhoon, tower and building dots. Touch friendly: tap to place, drag to orbit, pinch to zoom. Placement raycasts the whole 432×270 region, and the placement ghost is a complete solid disc floated clear of sloped terrain, readable at Region distance.

## Scale: the whole region

Round 2 plays on the **entire original map**, not just the harbour: the
432 × 270-unit region from the 2D original's 960×600 canvas, Hong Kong at
the centre, mainland China to the north and west, the Pearl River estuary
to the west, Taiwan ~250 units east. Structures build on **any** land or
sea cell in the region; typhoons spawn at the east, south and south-west
sea edges and take ~6–10 s to reach Hong Kong.

Scale factor 0.45 units per 2D pixel (432/960). Every distance, speed and
radius is the 2D number times 0.45; the economy (HSI 5000 start, costs,
power, 20 years, kill reward) is unchanged:

| Quantity | 2D original | 3D (×0.45) |
|---|---|---|
| Map | 960×600 px | 432×270 units |
| Laser range | 150 px | 67.5 |
| Freeze range | 70 px | 31.5 |
| Repel range | 100 px | 45 (+10 with CheungKong HQ) |
| HK danger radius | 165 px | 74.25 |
| HSI effect radius | 100 px | 45 |
| Typhoon base speed | 60 px/s | 27 u/s |
| Earthquake blast radius | 50 px | 22.5 (20–25) |

Difficulty, verified by simulation with the real code paths: 0 towers lose
in Year 8–10 at any frame rate; 1 laser survives to Year 12–13; 2 lasers
win narrowly at throttled rates but still lose ~Year 15 at full rate;
4 lasers win narrowly at full rate; a full tree wins comfortably. Storms
spawn on the intended cadence at any frame rate (spawn backlog carries
across year boundaries; the year timer keeps its overshoot).

Terrain relief (real numbers, verified in node): the beach bench sits at
+0.25; mainland hills run to ~7.7 units (mean ~3.9); Taiwan's Central
Mountain Range peaks at ~16.2 (mean ~6.7). Relief is ridged multi-octave
noise — sharp crests and varied valleys, never a smooth cone.

Minimap: the HUD radar (bottom right) draws the whole region from the
land/sea mask with Hong Kong marked, live typhoon blips (red), towers
(cyan) and buildings (green), plus a rotating sweep.

## How to play

**Goal:** survive 20 years of typhoons. Each typhoon that reaches Hong Kong drains HSI (Hang Seng Index). If HSI drops to 0, you lose. Survive all 20 years and you save Hong Kong!

### Controls

| Key | Action |
|-----|--------|
| `1` | Select Power Plant |
| `2` | Select Laser Tower |
| `3` | Select Freeze Tower |
| `4` | Select Repel Tower |
| `Q` | Select Nuclear Power Plant |
| `W` | Select University |
| `E` | Select Research Center |
| `R` | Select CheungKong HQ |
| `Esc` | Cancel selection |
| `Space` | Pause / resume |
| Click / tap map | Place selected structure (or tap a tower to inspect its range) |
| Drag | Orbit camera |
| Mouse wheel / pinch | Zoom camera |

### Structures

| Structure | Cost | Power | Effect |
|-----------|------|-------|--------|
| **Power Plant** | 1000 HSI | +10 | Generates power (land) |
| **Laser Tower** | 500 HSI | -3 | 40 damage / 0.5s, 80 DPS (sea) |
| **Freeze Tower** | 700 HSI | -6 | Slows typhoons 50% for 2s (sea, requires University) |
| **Repel Tower** | 2500 HSI | -10 | Diverts typhoons around its ring, delays landfall (sea, requires Research Center) |
| **Nuclear Plant** | 5000 HSI | +40 | High-output power (land, requires Research Center) |
| **University** | 2500 HSI | -20 | Unlocks Freeze Tower; +5 laser damage each |
| **Research Center** | 4000 HSI | -30 | Unlocks Repel Tower & Nuclear Plant; +3 laser damage each (requires University) |
| **CheungKong HQ** | 7000 HSI | -50 | Doubles HSI passive income; Repel Tower +range/force (requires Research Center) |

### Rules worth knowing

- Towers build on the **sea**, buildings on **land** — anywhere in the region, not just around Hong Kong. A free Power Plant is placed for you at the start, on the land closest to Hong Kong.
- If power consumption exceeds generation, towers go **offline** until you build more power.
- Typhoons **recharge over sea** and **decay over land** — kill them before they reach Hong Kong.
- From **Year 5**, earthquakes strike land anywhere in the region with a red warning zone (3–8s warning) and destroy buildings inside a 20–25-unit blast radius.
- Typhoon count per year ramps from 3 (Year 1) to 24 (Year 12+). The 20-year game runs roughly 9 minutes at 1×.
- HSI passively grows +150/s (doubled with CheungKong HQ), +80 per typhoon dissipated.

## Tech

- **Three.js r165** via CDN import map (jsDelivr) — no build step, no backend, no server code.
- Pure ES modules, vanilla JS. All asset paths are relative, so the game works at any subpath (e.g. `https://<user>.github.io/typhoon-tycoon-3d/`).
- Performance: shared geometries/materials, instanced trees, capped particles, capped pixel ratio (2 on High, 1.25 on Low), no per-frame allocations in hot loops.

## Project structure

```
index.html            — page shell + glass HUD + import map
style.css             — HUD / overlay styling
src/
  core/               — config.js (gameplay numbers), state.js, three-setup.js,
                        version.js (build hash shown on the start screen)
  world/              — map.js (terrain + land/sea, satellite texture), sky.js (sky, Gerstner ocean, moon, clouds, storm mood)
  systems/            — audio, camera-controls, earthquake, effects, enemies,
                        game, landmarks, night-lights, placement, scenery, seasons, towers, ui, waves
  main.js             — entry point
assets/
  bgm.mp3             — reused BGM (see Credits)
  typhoon.png         — reused satellite storm texture overlay
  map.png             — original 2D map, reused as the land/sea mask source (see Credits)
  map-satellite.jpg   — real Esri World Imagery warped onto the map (the terrain texture)
  map-texture.png     — superseded painted texture (rounds 1–3), kept for reference
  map-mask.js         — land/sea bitmask derived from map.png
  screenshots/        — live screenshots from the Round 13 and Round 15 verifications (see Screenshots above)
  videos/             — live clips from the Round 13 verification (see Videos above)
tools/
  make-clip.sh        — assemble a folder of captured frames into an MP4 + GIF with ffmpeg (see Videos above)
```

## Running locally

Just serve the folder with any static server (there is no server code to run):

```bash
python3 -m http.server 8080
# open http://localhost:8080/
```

Debug views: `?shot=region|top|hk|default|airport` autostarts the game (skips the
intro and the start panel) and places the camera at the named preset —
`region` is the whole-region overview, `top` is true top-down over Hong
Kong, `hk` is the low cinematic harbour view, `default` is the normal
play view, `airport` is a close view of Chek Lap Kok at true scale — so a screenshot captures that exact view deterministically.
Any other value is ignored and the game boots normally.

Repel test: `?test=repel` (composes with `?shot=`) starts the game with
University + Research Center already built and enough power/HSI to place a
Repel tower immediately, so the repel ring and storm diversion can be
checked in minutes. Without it the game is unchanged.

Ocean bisection: `?ocean=flat|nospec|nocaps|nodetail|nofoam|noswell|nogerstner` (composes with `?shot=`, e.g. `?shot=region&ocean=nocaps`) disables one ocean-shader term at a time — `flat` renders a flat deep-blue sea with no fragment effects, `nogerstner` restores the pre-Round-13 sine-wave sea for comparison — so a screenshot at night from the Region view shows which term produces any banding. No parameter means the default ocean.

## Credits

- **Original game:** [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) by @ericksli, @jasonycw, @shinypichu88, and @vicksonzero (Alexander Cheung, Dickson Chui, Eric Li, Jason Yu).
- **2.5D remake:** [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon) — gameplay numbers, wave scaling, earthquake and power-outage systems preserved exactly.
- **Background music:** *Typhoon Tycoon (Final)* by [Michael Clark](https://michaelclarkmusic.wordpress.com/) — reused from the original game.
- **Storm texture:** original `typhoon.png` from the classic 2D version, used as the satellite overlay on 3D storms.
- **Map:** original `img/map.png` from the classic 2D version (`assets/map.png`) — the land/sea mask (`assets/map-mask.js`) and the terrain's coordinate frame are derived from it.
- **Satellite imagery:** Esri World Imagery — Esri, Maxar, Earthstar Geographics, and the GIS User Community. 345 zoom-9 tiles stitched and thin-plate-spline warped onto the game map (`assets/map-satellite.jpg`); the same attribution is shown on the start screen.
- **Three.js:** https://threejs.org/
- 3D remake built with Muse Spark 1.3.

## Deploying to GitHub Pages

The repo is a static site: publish from the `master` branch root (Settings → Pages → Deploy from branch → `master` / `/ (root)`). The included `.nojekyll` file makes sure Pages serves every file as-is. No build step is needed.

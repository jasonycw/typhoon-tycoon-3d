# Typhoon Tycoon 3D

A true-3D tower-defence remake of [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon), rebuilt from the [2.5D remake](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon).

**▶ Play online:** https://jasonycw.github.io/typhoon-tycoon-3d/

Defend Hong Kong for 20 years on a satellite-textured South China region: Hong Kong in the centre, mainland China to the north and west, the Pearl River estuary and Hong Kong–Zhuhai–Macau Bridge to the west, Chek Lap Kok airport and container port nearby, and Taiwan far to the east. Build power and defence structures, keep the grid online, and stop typhoons draining the Hang Seng Index (HSI) to zero.

![Cinematic orbit over the South China region](assets/videos/cinematic.gif)

*Cinematic capture, Round 26. [Watch the 60 fps MP4](assets/videos/cinematic.mp4).*

## Smooth gameplay captures

All five clips below were captured deterministically from the Round 26 build at 1920×1080, 60 fps, 480 frames over 8 seconds. The README MP4s are 1280×720 at 60 fps; the inline GIFs are 512×288 at 24 fps. Every MP4 and GIF passes `tools/validate-clip.sh` with 100% unique decoded frames and zero frozen time — these are continuous captures, not screenshot slideshows.

### Laser defence

![Laser towers firing at typhoons](assets/videos/laser.gif)

*Laser towers track and fire on approaching storms. [60 fps MP4](assets/videos/laser.mp4) · [contact sheet](assets/videos/laser-contact.jpg)*

### Repel tower

![Repel tower diverting a typhoon](assets/videos/repel.gif)

*The repel ring diverts storms and buys laser time; it delays landfall rather than making homing typhoons miss Hong Kong entirely. [60 fps MP4](assets/videos/repel.mp4) · [contact sheet](assets/videos/repel-contact.jpg)*

### Typhoon approach

![Typhoon spiral approaching the coast](assets/videos/typhoon.gif)

*A spiral cloud deck with a clear eye approaches the coast. [60 fps MP4](assets/videos/typhoon.mp4) · [contact sheet](assets/videos/typhoon-contact.jpg)*

### Day to night

![Day turning to night over Hong Kong](assets/videos/daynight.gif)

*Dusk falls, city lights come on, and moonlight keeps the map readable. [60 fps MP4](assets/videos/daynight.mp4) · [contact sheet](assets/videos/daynight-contact.jpg)*

## Screenshots

Fresh Round 26 screenshots, captured 2026-12-21.

![Default regional view in daylight](assets/screenshots/region-day.jpg)

*Default view at 10:00: satellite terrain, Hong Kong near the centre, mainland to the north and west.*

![Hong Kong harbour skyline](assets/screenshots/hong-kong-harbour.jpg)

*Hong Kong harbour view at 10:00, with dense waterfront blocks on both shores, the airport and bridge in the background.*

![Chek Lap Kok airport](assets/screenshots/airport.jpg)

*Chek Lap Kok at 10:00: three runways, Y-shaped terminal, taxiways, container port and bridge link.*

![Regional view at night](assets/screenshots/region-night.jpg)

*Regional view at 21:00: blue moonlit terrain and sea, with warm city lights.*

![Start screen](assets/screenshots/start-screen.jpg)

*Start screen with the goal, controls, build marker and satellite-texture status.*

## How to play

**Goal:** survive 20 years. Typhoons that reach Hong Kong drain HSI; if HSI reaches 0, the economy collapses. Survive all 20 years to win.

- Towers build on the **sea**; buildings build on **land**.
- Keep generation above consumption, or towers go offline in a blackout.
- Typhoons recharge over sea and decay over land.
- Earthquakes begin in Year 5 and can destroy land buildings.
- HSI starts at 5000, grows passively, and gains 80 for each dissipated typhoon.

### Controls

The build toolbar deliberately keeps the original two-row keyboard layout:

| Row | Keys | Structures |
|---|---|---|
| Top | `1` `2` `3` `4` | Power Plant · Laser Tower · Freeze Tower · Repel Tower |
| Bottom | `Q` `W` `E` `R` | Nuclear Plant · University · Research Center · CheungKong HQ |

Other controls: click/tap the map to place, drag to orbit, mouse wheel or pinch to zoom, right-drag to pan, `Space` to pause/resume, and `Esc` to cancel selection. Camera presets include Cinematic, Top, Low, Region and Reset. The opening cinematic starts close over Hong Kong and zooms out to the whole gameplay region.

### Structures and power

| Structure | Key | Cost | Power | Notes |
|---|---:|---:|---:|---|
| Power Plant | `1` | 1000 | +10 | Land |
| Laser Tower | `2` | 500 | −3 | Sea; 40 damage every 0.5 s |
| Freeze Tower | `3` | 700 | −6 | Sea; requires University; slows storms |
| Repel Tower | `4` | 2500 | −10 | Sea; requires Research Center; diverts/delays storms |
| Nuclear Plant | `Q` | 5000 | +40 | Land; requires Research Center |
| University | `W` | 2500 | −20 | Land; unlocks Freeze Tower |
| Research Center | `E` | 4000 | −30 | Land; requires University; unlocks Repel/Nuclear |
| CheungKong HQ | `R` | 7000 | −50 | Land; requires Research Center; doubles passive HSI income and strengthens Repel |

## Features

- **Whole-region 3D map** — 432×270-unit terrain based on the original 960×600 map, with Hong Kong central, mainland north/west and Taiwan east.
- **Satellite terrain** — Esri World Imagery tiles stitched and warped onto the game map, corrected at load so deep-sea texture does not sit on raised land.
- **Gerstner-wave ocean** — directional wave trains, coastal foam, depth colour, sun/moon specular and a smooth moonlight column at night.
- **Seasons and day/night** — distinct seasonal palettes and a readable moonlit night with lit windows and city-light points.
- **Landmarks and scenery** — Chek Lap Kok airport, container port, Hong Kong–Zhuhai–Macau Bridge, harbour skyline, cities, villages, farms, groves, boats and aircraft.
- **Combat and disasters** — laser, freeze and repel towers; typhoon growth/decay; earthquakes; warning vignette; radar minimap.
- **Audio** — synthesised WebAudio effects plus the original background music, with separate mute toggles.
- **Static web app** — Three.js ES modules, no server and no build step.

## Map scale, honestly

The original 2D map is geographically distorted, so no single scale fits everywhere. The Hong Kong core is about **1.2 km per game unit**, while the whole region averages about **3.7 km per unit**. Hong Kong landmarks therefore use the local core scale so they sit on their satellite features; regional terrain uses the broader map frame.

Vertical relief and landmark heights use **×1.5 vertical exaggeration**. A small number of readability exceptions are documented in the asset audit: bridge deck and some tower/cable/ship/aircraft details use pixel-minimum sizes so they remain visible at gameplay distance, while player structures are deliberately oversized. Decorations and landmarks are otherwise kept close to map scale and aggregated where true-scale objects would be sub-pixel.

Known limitations:

- The repel tower diverts and delays homing typhoons; it does not guarantee they miss Hong Kong.
- The moon is procedural, not a photographic texture.
- Some repainted coastline patches are local land-colour corrections, not real satellite imagery.
- Very small true-scale details can still be hard to read at regional distance.

## Capture and media tools

Deterministic capture scenes are available with:

```text
?capture=cinematic|laser|repel|typhoon|daynight
```

Capture renders fixed 1920×1080 frames at 60 fps with explicit timestamps, independent of tab focus or requestAnimationFrame throttling. Convert and validate a take with:

```bash
tools/make-clip.sh ~/Downloads/typhoon-laser.mp4 assets/videos/laser \
  --expect-1920x1080 --contact-sheet

tools/validate-clip.sh assets/videos/laser.mp4 assets/videos/laser.gif
```

The validator rejects short, low-fps, duplicated-frame and frozen clips, so screenshot bursts cannot pass as video.

Fixed-time screenshot views are also available:

```text
?shot=default|region|hk|airport|port|bridge|night
?shot=region&time=21
```

## Running locally

Serve the folder with any static server:

```bash
python3 -m http.server 8080
# open http://localhost:8080/
```

## Project structure

```text
index.html                 page shell, HUD and import map
style.css                  HUD and overlay styling
src/core/                  config, state, renderer setup, build version
src/world/                 terrain/satellite texture, sky, ocean and moon
src/systems/               gameplay, camera, scenery, landmarks, effects, audio
assets/screenshots/        Round 26 screenshots
assets/videos/             smooth MP4/GIF captures and contact sheets
tools/make-clip.sh         continuous-capture converter and smoothness gate
tools/validate-clip.sh     fps/unique-frame/frozen-time validator
tools/audit-assets.mjs     asset scale audit
```

## Credits

- **Original game:** [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) by Eric Li, Jason Yu, Alexander Cheung and Dickson Chui.
- **2.5D remake:** [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon), whose gameplay numbers and systems this remake preserves.
- **Background music:** *Typhoon Tycoon (Final)* by [Michael Clark](https://michaelclarkmusic.wordpress.com/), reused from the original game.
- **Satellite imagery:** Esri World Imagery — Esri, Maxar, Earthstar Geographics and the GIS User Community.
- **Storm texture and original map:** reused from the classic 2D version.
- **Three.js:** https://threejs.org/
- 3D remake built with Muse Spark 1.3.

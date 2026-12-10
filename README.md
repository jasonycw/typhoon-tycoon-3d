# Typhoon Tycoon 3D

A **true-3D** tower-defence remake of [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) (2015), rebuilt on the 2.5D Three.js version at [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon).

**Play online:** https://jasonycw.github.io/typhoon-tycoon-3d/ (GitHub Pages — no server, no build step, just open the link)

## What is new in 3D

- **Real 3D Hong Kong** — a procedural island built from an analytic height field (Hong Kong Island, Kowloon, New Territories, Lantau and the outlying islands) with elevation, beaches, peaks (Victoria Peak, Tai Mo Shan, Lion Rock), a flattened city core, and a skyline of ~85 towers with lit windows that glow brighter as storms darken the sky.
- **Animated Victoria Harbour** — a custom water shader with waves, fresnel sky reflection and sun glints.
- **Volumetric typhoons** — five stacked spiral cloud decks with differential rotation, a vortex funnel down to the sea, a dark eye with a bright pulsing eyewall, asymmetric spiral rainbands, a swirling rain curtain, lightning flashes and distance-delayed thunder. Storms shrink and dim as they lose HP.
- **Day-to-storm mood** — sun, sky, fog and clouds darken as typhoons approach or multiply.
- **Procedural 3D structures** — all 8 structures are real models: laser towers on floating pontoons with aiming, recoiling twin barrels; spinning ice-crystal freeze towers; dish-tracking repel towers; smoking power plants; lathed nuclear cooling towers; a university with clock tower; a research centre with a scanning radio dish; and a stepped, lit-window CheungKong HQ.
- **Combat VFX** — laser beams from the barrel muzzle, freeze beams with fading afterimages, expanding repel rings, kill explosions with smoke and screen shake, building/tree destruction debris, HK-hit red warning pulse, earthquake shockwaves.
- **Orbit camera** — drag to orbit, scroll / pinch to zoom, with damping, zoom limits, a cinematic intro sweep and preset buttons (Cinematic / Top / Low).
- **Audio** — all SFX synthesised with WebAudio (laser, freeze, repel, explosions, build, power, earthquake, thunder, siren); the original BGM track is reused, with separate BGM / SFX mute toggles.
- **Modern glass HUD** — year countdown, HSI, typhoon count, power battery, 8-button toolbar with costs / power / tooltips and locked states, pause, 1×/2× speed, HD/SD quality toggle, help panel. Touch friendly: tap to place, drag to orbit, pinch to zoom.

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
| **Laser Tower** | 500 HSI | -3 | 25 damage / 0.5s (sea) |
| **Freeze Tower** | 700 HSI | -6 | Slows typhoons 50% for 2s (sea, requires University) |
| **Repel Tower** | 2500 HSI | -10 | Pushes typhoons away (sea, requires Research Center) |
| **Nuclear Plant** | 5000 HSI | +40 | High-output power (land, requires Research Center) |
| **University** | 2500 HSI | -20 | Unlocks Freeze Tower; +5 laser damage each |
| **Research Center** | 4000 HSI | -30 | Unlocks Repel Tower & Nuclear Plant; +3 laser damage each (requires University) |
| **CheungKong HQ** | 7000 HSI | -50 | Doubles HSI passive income; Repel Tower +range/force (requires Research Center) |

### Rules worth knowing

- Towers build on the **sea**, buildings on **land**. A free Power Plant is placed for you at the start.
- If power consumption exceeds generation, towers go **offline** until you build more power.
- Typhoons **recharge over sea** and **decay over land** — kill them before they reach Hong Kong.
- From **Year 5**, earthquakes strike land with a red warning zone (3–8s warning) and destroy buildings inside it.
- Typhoon count per year ramps from 3 (Year 1) to 30 (Year 15+), and spawn intervals quicken to 1.5s by Year 20.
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
  core/               — config.js (gameplay numbers), state.js, three-setup.js
  world/              — map.js (procedural terrain + land/sea), sky.js (sky, water, clouds, storm mood)
  systems/            — audio, camera-controls, earthquake, effects, enemies,
                        game, placement, scenery, towers, ui, waves
  main.js             — entry point
assets/
  bgm.mp3             — reused BGM (see Credits)
  typhoon.png         — reused satellite storm texture overlay
  map.png             — original 2D map, reused as the terrain texture/mask (see Credits)
  map-texture.png     — map.png with the HK harbour repainted to match the 3D height field
  map-mask.js         — land/sea bitmask derived from map.png
```

## Running locally

Just serve the folder with any static server (there is no server code to run):

```bash
python3 -m http.server 8080
# open http://localhost:8080/
```

## Credits

- **Original game:** [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) by @ericksli, @jasonycw, @shinypichu88, and @vicksonzero (Alexander Cheung, Dickson Chui, Eric Li, Jason Yu).
- **2.5D remake:** [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon) — gameplay numbers, wave scaling, earthquake and power-outage systems preserved exactly.
- **Background music:** *Typhoon Tycoon (Final)* by [Michael Clark](https://michaelclarkmusic.wordpress.com/) — reused from the original game.
- **Storm texture:** original `typhoon.png` from the classic 2D version, used as the satellite overlay on 3D storms.
- **Map:** original `img/map.png` from the classic 2D version (`assets/map.png`) — the 3D terrain's ground texture and land/sea mask are derived from it, with Hong Kong's harbour carved to match the 3D height field (`assets/map-texture.png`, `assets/map-mask.js`).
- **Three.js:** https://threejs.org/
- 3D remake built with Muse Spark 1.3.

## Deploying to GitHub Pages

The repo is a static site: publish from the `master` branch root (Settings → Pages → Deploy from branch → `master` / `/ (root)`). The included `.nojekyll` file makes sure Pages serves every file as-is. No build step is needed.

import * as THREE from 'three';
import { clock, renderer, scene, camera, controls } from '../core/three-setup.js';
import { CONFIG } from '../core/config.js';
import { state, getStructConfig } from '../core/state.js';
import { enemies, updateEnemies, sharedEnemyMats, sharedEnemyGeoms, segCircleTimeIn, spawnEnemy } from './enemies.js';
import { towers, buildings, updateTowers, removeTowerBeam, updatePower, updateBuildings, sharedTowerGeoms } from './towers.js';
import { effects, updateEffects, clearEffects, spawnImpactRing } from './effects.js';
import { updateScenery, updateTreeRegrowth, resetScenery } from './scenery.js';
import { gridCells } from '../world/map.js';
import { updateYears } from './waves.js';
import { updateEarthquakes, resetEarthquakes } from './earthquake.js';
import { setStatus, updateBuildButtonStates, updateUI, updateHud, gameOver, initUIControls, showStormBanner, hideStormBanner, showYearCard, hideYearCard, showKillToast, spawnFloater, togglePause } from './ui.js';
import { placeDefaultBuildings, placeStructure, updatePlacement, clearPreviewGhost } from './placement.js';
import './placement.js'; // DOM listeners registered at module level
import { startBGM } from './audio.js';
import { setStormMood, updateSky, updateLightning } from '../world/sky.js';
import { initSeasons, updateSeasons, resetSeasons, getPlayingWallSeconds, setCaptureDayTime } from './seasons.js';
import { initCameraControls, updateCameraTween, applyShake, decayShake, addShake, endIntro, goPreset } from './camera-controls.js';
import { createMap } from '../world/map.js';
import { createSky } from '../world/sky.js';
import { setupScenery } from './scenery.js';
import { initLandmarks, updateLandmarks } from './landmarks.js';

// ==================== WORLD INIT ====================
createMap(scene);
createSky(scene);
initSeasons(scene); // seasons + day/night cycle + city lights (src/systems/seasons.js)
setupScenery();
initLandmarks(); // src/systems/landmarks.js (landmarks agent's module)
initCameraControls();
initUIControls();

// ==================== HSI UPDATE ====================
const hsiDisplayEl = document.getElementById('hsiDisplay');

// ROUND 7 — WALL-CLOCK STEP FOR HSI (same shape as enemies.js gameStep /
// towers.js towerStep, but on the SHARED playing-wall heartbeat from
// seasons.js instead of a private performance.now() anchor): gameLoop dt
// is capped at 1.0 s, so at the verification browser's ~2 s/frame
// updateHSI ran at half wall pace — passive income (+150/s) halved
// (hurts the player) while the proximity drain halved too (helps), and
// both desynced from the years/enemies/towers, which all run on wall
// time. hsiStep returns the heartbeat seconds since the last updateHSI
// call, x timeScale (2x must accrue twice as fast per real second, as
// the years do), capped at 5.0 s like B's helpers. At full rate
// (step <= 0.06 s) it returns the game's dt exactly, so slow-mo and
// full-rate play are bit-identical. The heartbeat only advances while
// phase is 'playing' (seasons.js gates it), so paused time banks 0 —
// a private anchor would bank short pauses (< 5 s) instead. NO
// DOUBLE-COUNTING: updateYears reads the same heartbeat through its
// own anchor (two systems reading one clock, not one step spent
// twice), enemies/towers use their own private anchors for their own
// systems, and updateHSI is the only consumer of hsiStep. The game
// dt cap stays 1.0 s for everything else (construction, earthquakes,
// buildings); only HSI moves to wall pace. Verified by arithmetic
// model /tmp/r7-workerc/followup.mjs: 20 wall-s at 2 s/frame gives
// +2850 HSI (truth +3000; the 150 is the one-time first-frame anchor)
// vs +1500 before; full-rate 20 s is +3000 before and after; a 3 s
// pause mid-game banks 0.
let _lastHsiWall = -1; // getPlayingWallSeconds() at the last updateHSI call
function hsiStep(dt) {
  const nowWall = getPlayingWallSeconds();
  let step = 0;
  if (_lastHsiWall >= 0 && nowWall >= _lastHsiWall) step = nowWall - _lastHsiWall;
  _lastHsiWall = nowWall;
  if (step <= 0.06) return dt; // full-rate / first frame: use the game's dt
  return Math.min(step * (state.timeScale || 1), 5.0); // throttled: wall pace
}

// ROUND 7 (coordinator): same wall-pace treatment for earthquakes.
// Worker C flagged that quake countdowns/spawn timer still ran on the
// 1.0 s-capped dt, so quakes fired late in a throttled tab. Same pattern
// as hsiStep above, own anchor (updateEarthquakes is the only consumer).
let _lastQuakeWall = -1; // getPlayingWallSeconds() at the last updateEarthquakes call
function quakeStep(dt) {
  const nowWall = getPlayingWallSeconds();
  let step = 0;
  if (_lastQuakeWall >= 0 && nowWall >= _lastQuakeWall) step = nowWall - _lastQuakeWall;
  _lastQuakeWall = nowWall;
  if (step <= 0.06) return dt; // full-rate / first frame: use the game's dt
  return Math.min(step * (state.timeScale || 1), 5.0); // throttled: wall pace
}

function updateHSI(dt) {
  if (state.phase !== 'playing') return;

  let change = CONFIG.hsiPassiveRate * dt;
  // CheungKong bonus doubles passive income only.
  if (state.hasCheungKong) change *= 2;
  // Random fluctuation
  change += (Math.random() * (CONFIG.hsiRandomMax - CONFIG.hsiRandomMin) + CONFIG.hsiRandomMin) * dt;

  // HSI loss from nearby typhoons — ROUND 11 SEGMENT proximity drain
  // (see segCircleTimeIn in enemies.js, and the cover drain there):
  // the old code charged 150/s * (1 - dist/45) whenever the storm's
  // frame-END position was inside the 45-unit circle. At 2 s/frame a
  // storm jumps ~108 units between samples while the circle is 90
  // across, so it could jump clean over it and drain nothing for the
  // crossing — sim: only 34% of throttled storms ever sampled inside
  // it (100% at full rate). The charge is now the time the movement
  // segment (prevX/prevZ -> x/z, written by updateEnemies earlier
  // this frame — updateHSI runs after updateEnemies in gameLoop)
  // spent inside the circle, at the mean (1 - r/45) factor along the
  // inside portion: a crossing storm drains for its crossing time, a
  // clip drains for the clip. At full rate the segment is ~0.45 units
  // so this is a no-op (sim: full-rate outcomes identical on/off).
  for (const e of enemies) {
    const prox = segCircleTimeIn(e.prevX ?? e.x, e.prevZ ?? e.z, e.x, e.z, CONFIG.hsiTyphoonEffectRadius);
    if (prox.frac > 0) {
      change -= CONFIG.hsiDamagePerTyphoon * dt * prox.frac * prox.meanProx;
    }
  }

  state.hsi += change;
  if (state.hsi <= 0) {
    state.hsi = 0;
    gameOver();
    return;
  }
  state.hsi = Math.max(0, state.hsi);
  const roundedHsi = Math.round(state.hsi);
  if (hsiDisplayEl.textContent !== roundedHsi.toString()) {
    hsiDisplayEl.textContent = roundedHsi;
  }
  updateBuildButtonStates();
}

// ==================== CONSTRUCTION ANIMATION ====================
/** Animate structures rising / scaling up from 0 to 1 over 0.35s */
function updateConstruction() {
  for (const s of [...towers, ...buildings]) {
    if (!s.constructing) continue;
    const elapsed = state.gameTime - s.constructStartTime;
    const t = Math.min(1, elapsed / 0.35);
    const scale = 0.01 + (1 - 0.01) * (1 - Math.pow(1 - t, 3));
    s.mesh.scale.setScalar(scale);
    if (t >= 1) {
      s.mesh.scale.setScalar(1);
      s.constructing = false;
      if (getStructConfig(s.type)?.builtOn === 'sea') {
        s.online = !state.powerOutage;
      }
    }
  }
}

// ==================== STORM MOOD ====================
function updateStormMood(dt) {
  const target = state._stormMoodTarget ?? 0;
  const next = state.stormMood + (target - state.stormMood) * Math.min(1, dt * 0.5);
  if (Math.abs(next - state.stormMood) > 0.001) {
    state.stormMood = next;
    setStormMood(next);
  }
}

// ==================== KILL / DAMAGE / YEAR WATCH ====================
// Watches state the game loop does not own (kills happen in enemies.js,
// years in waves.js) and fires the presentation: slow-mo + shake +
// shockwave ring + kill toast on a kill, floating damage numbers on hp
// loss, the storm banner on the first typhoon of a wave, the year card on
// a year change. All throttled / change-checked; no per-frame DOM writes.
let slowMoUntil = 0; // performance.now() ms — slow-mo ends here
let _prevKills = 0;
let _prevYear = 0;
let _prevEnemyCount = 0;
let _prevEnemyRefs = new Set();
const _lastHp = new WeakMap();
const _lastPos = new WeakMap();
let _dmgTimer = 0;
const _projV = new THREE.Vector3();

function watchCombat(rawDt) {
  // --- year change -> dramatic year card ---
  if (state.year !== _prevYear) {
    _prevYear = state.year;
    if (state.year > 0) showYearCard(state.year);
  }
  // --- first typhoon of a wave -> storm banner ---
  if (enemies.length > 0 && _prevEnemyCount === 0 && state.year > 0) {
    showStormBanner(`YEAR ${state.year} — TYPHOON INBOUND`);
  }
  _prevEnemyCount = enemies.length;

  // --- kills -> slow-mo + shake + shockwave ring + kill toast ---
  const kills = state.enemiesKilled;
  if (kills !== _prevKills) {
    const delta = kills - _prevKills;
    _prevKills = kills;
    if (delta > 0) {
      slowMoUntil = performance.now() + 600; // ~0.35x for 0.6s real time
      addShake(0.35);
      showKillToast();
      const shock = document.getElementById('shockwave');
      if (shock) {
        shock.classList.remove('active');
        void shock.offsetWidth;
        shock.classList.add('active');
      }
      // Ring at the kill site: the enemy that vanished since last frame.
      // (Despawns don't increment the kill counter, so a vanished enemy
      // in the same window as a kill is the kill.)
      const now = new Set(enemies);
      let shown = 0;
      for (const e of _prevEnemyRefs) {
        if (!now.has(e) && shown < delta) {
          const p = _lastPos.get(e);
          if (p) spawnImpactRing(p.x, 0.9, p.z, 0, 0, 0xffd54f);
          shown++;
        }
      }
    }
  }

  // --- floating damage numbers (throttled, ~8 Hz real time) ---
  _dmgTimer += rawDt;
  if (_dmgTimer >= 0.12) {
    _dmgTimer = 0;
    for (const e of enemies) {
      if (!e.alive) continue;
      const prev = _lastHp.get(e);
      if (prev !== undefined && e.hp < prev) {
        const dmg = Math.round(prev - e.hp);
        if (dmg > 0) {
          _projV.set(e.x, 2.2, e.z).project(camera);
          if (_projV.z < 1) {
            spawnFloater(
              (_projV.x * 0.5 + 0.5) * window.innerWidth,
              (-_projV.y * 0.5 + 0.5) * window.innerHeight,
              `-${dmg}`, 'dmg'
            );
          }
        }
      }
      _lastHp.set(e, e.hp);
      _lastPos.set(e, { x: e.x, z: e.z });
    }
    _prevEnemyRefs = new Set(enemies);
  }
}

// ==================== DETERMINISTIC TIME (round 18) ====================
// Round 17 capture was PPT (3-5 frames per 8 s WebM): cloud-browser rAF
// throttling + auto-pause + wall-clock MediaRecorder/canvas.captureStream
// meant the clip's timestamps came from however often the browser felt
// like painting. The fix is to take time away from the wall clock
// entirely for capture and fixed-time verification shots:
//
//   * A VIRTUAL performance.now() is installed. Every subsystem that
//     reads the wall clock (seasons heartbeat/day clock, waves years,
//     enemies/towers gameStep anchors, camera tweens/cinematic orbit,
//     THREE.Clock) calls performance.now() at use time, so overriding
//     the property virtualises all of them at once without editing
//     those modules. Math.random is seeded (mulberry32) at the same
//     time, so a capture take is reproducible frame for frame.
//   * Capture mode: the rAF loop no-ops (no sim, no render, no
//     auto-pause on blur/hide/gap) and capture.js explicitly steps
//     stepDeterministicFrame(1/60) once per encoded frame, advancing
//     virtual time by exactly 1/60 s however long the real render +
//     encode takes. Frame timestamps are therefore i/60 s by
//     construction, independent of rAF, focus and wall-clock dt.
//   * Frozen shot mode (?shot=...): virtual time never advances; the
//     rAF loop re-renders the same frozen instant (dt = 0) so late
//     texture loads still appear, but nothing moves and the day clock
//     stays at the fixed hour.
//   * Ending capture does NOT restore the raw clock (every subsystem
//     anchor would see a multi-minute gap and the seasons heartbeat
//     would bank it into the year timer). Instead performance.now
//     keeps running at real rate with a fixed offset, so it stays
//     monotonic and continuous with the capture's virtual end and the
//     game resumes smoothly from the staged scene. The offset is
//     page-local and invisible to gameplay. Math.random is restored.
// Normal play (no ?capture=, no ?shot=) never installs any of this.
const realPerformanceNow = performance.now.bind(performance);
const realMathRandom = Math.random;
let deterministicMode = null; // null | 'capture' | 'frozen'
let virtualNowMs = 0;
let captureSceneName = null;
let captureHeroStorm = null;
let captureHeroTower = null;

function installVirtualClock(startMs) {
  virtualNowMs = startMs;
  performance.now = () => virtualNowMs;
  if (performance.now() !== virtualNowMs) {
    throw new Error('could not install virtual performance.now() for deterministic capture');
  }
}
function seedCaptureRandom(seed) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Begin deterministic capture for a scene. Call AFTER startGame() and
 *  BEFORE __setupCaptureScene(), so staging anchors (day clock,
 *  cinematic orbit start, storm/tower wall steps) are all virtual.
 *  capture.js then primes a few steps (anchoring every subsystem with
 *  no staged entities yet) and stages the scene. */
export function beginDeterministicCapture(sceneName) {
  deterministicMode = 'capture';
  captureSceneName = sceneName;
  captureHeroStorm = null;
  captureHeroTower = null;
  installVirtualClock(realPerformanceNow());
  // Fixed seed per scene: same take every run.
  let seed = 0x9e3779b9;
  for (const ch of String(sceneName)) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0;
  seedCaptureRandom(seed);
}

/** Advance virtual time by exactly dt and run one full frame
 *  (simulation, camera, effects, render) at that fixed step.
 *  frameIndex >= 0 applies the capture camera path for that frame;
 *  pass -1 for priming steps before staging. */
export function stepDeterministicFrame(dt, frameIndex = -1) {
  if (deterministicMode !== 'capture') {
    throw new Error('stepDeterministicFrame called outside deterministic capture');
  }
  virtualNowMs += dt * 1000;
  clock.elapsedTime += dt; // sky shader time; getDelta is not called here
  clock.oldTime = virtualNowMs;
  frameBody(dt, { deterministic: true, frameIndex });
}

/** End capture: resume real-rate time with a fixed offset (see above),
 *  restore Math.random, and hand the rAF loop back to normal play. */
export function endDeterministicCapture() {
  if (deterministicMode !== 'capture') return;
  deterministicMode = null;
  captureSceneName = null;
  const offset = virtualNowMs - realPerformanceNow();
  performance.now = () => realPerformanceNow() + offset;
  Math.random = realMathRandom;
  clock.oldTime = performance.now();
}

/** Fixed-time verification shot: freeze the day clock at `hour`
 *  (0-24, e.g. 10 = 10:00, 21 = 21:00) and hold the whole simulation
 *  at that instant. Call after startGame() + snapToPreset(). The day
 *  cycle is 48 s with 0 = 06:00, so cycle seconds = (hour - 6) * 2. */
export function freezeAtHour(hour) {
  deterministicMode = 'frozen';
  installVirtualClock(realPerformanceNow());
  const cycleSeconds = (((hour - 6) % 24) + 24) % 24 * 2;
  setCaptureDayTime(cycleSeconds);
  // Prime twice at dt = 0: anchors every subsystem to the frozen
  // instant and renders the exact shot immediately (the rAF loop then
  // keeps re-rendering it, so a late satellite texture still appears).
  frameBody(0, { deterministic: true, frameIndex: -1 });
  frameBody(0, { deterministic: true, frameIndex: -1 });
  window.__FROZEN_HOUR = hour;
}

// Capture camera paths (round 18): deterministic per-frame framing so
// the hero subject stays in shot for the whole take at real storm
// speed (~28 u/s crosses the old static framing in ~2 s). Applied
// immediately before render, after controls/tween/shake, so it has the
// last word. 'cinematic' uses the existing orbit system instead.
function applyCaptureCameraPath(frameIndex) {
  if (deterministicMode !== 'capture' || frameIndex < 0) return;
  const t = frameIndex / 60;
  const k = Math.min(1, t / 8); // 0..1 across the default 8 s take
  if (captureSceneName === 'laser' && captureHeroStorm && captureHeroTower) {
    // Track the tower<->storm midpoint from the south-west, slowly
    // dollying in: tower, beam and typhoon stay framed together while
    // the storm approaches, passes the tower and crosses HK.
    const mx = captureHeroTower.wx + (captureHeroStorm.x - captureHeroTower.wx) * 0.42;
    const mz = captureHeroTower.wz + (captureHeroStorm.z - captureHeroTower.wz) * 0.42;
    camera.position.set(mx - 36 + 6 * k, 25 - 4 * k, mz + 46 - 7 * k);
    controls.target.set(mx, 1, mz);
  } else if (captureSceneName === 'typhoon' && captureHeroStorm) {
    // Slow arc around the hero storm, spiral filling the frame, HK
    // beyond it as it approaches from the south-east.
    const ang = Math.atan2(42, -30) + 0.35 * k;
    camera.position.set(
      captureHeroStorm.x + Math.cos(ang) * 52,
      27 - 3 * k,
      captureHeroStorm.z + Math.sin(ang) * 52);
    controls.target.set(captureHeroStorm.x, 1.5, captureHeroStorm.z);
  } else if (captureSceneName === 'repel') {
    // Wide enough for the full 45 u ring; slow pan following the
    // storms' westward deflection across it.
    camera.position.set(26 - 12 * k, 64 - 8 * k, 108 - 12 * k);
    controls.target.set(48 - 18 * k, 0, 12 - 8 * k);
  } else if (captureSceneName === 'daynight') {
    // Slow orbit over the harbour while dusk falls to night.
    const ang = 0.9 + 0.45 * k;
    camera.position.set(Math.cos(ang) * 58, 25, Math.sin(ang) * 58);
    controls.target.set(0, 1, 0);
  } else {
    return; // cinematic: orbit system owns the camera
  }
  camera.lookAt(controls.target);
}

function renderFrame(frameIndex = -1) {
  applyCaptureCameraPath(frameIndex);
  renderer.render(scene, camera);
}

// ==================== GAME LOOP ====================
function gameLoop() {
  requestAnimationFrame(gameLoop);
  if (deterministicMode === 'capture') return; // capture.js steps explicitly
  if (deterministicMode === 'frozen') {
    frameBody(0, { deterministic: true, frameIndex: -1 });
    return;
  }
  frameBody(clock.getDelta(), {});
}

function frameBody(rawElapsed, { deterministic = false, frameIndex = -1 } = {}) {
  // AUTO-PAUSE BACKSTOP (round 7): the visibilitychange handler below is
  // the primary trigger, but the round-6 live check showed the game
  // advancing ~1 year while hidden before pausing — the event did not
  // pause the game at hide in that (throttled/headless) browser, while
  // throttled rAF frames kept running and the wall-clock year timer
  // (waves.js, fed by the updateSeasons heartbeat) kept consuming
  // them. So the loop itself checks every frame, BEFORE any simulation
  // runs: if the document is hidden and the game is playing, pause now.
  // If rAF is fully stopped while hidden, no frame runs at all and
  // nothing advances; if throttled frames run, the first one pauses —
  // either way the hidden interval contributes exactly zero game time,
  // because updateSeasons only accumulates the playing-wall heartbeat
  // while phase is 'playing' and updateYears only runs while playing.
  // No auto-resume: the game stays paused until the player resumes.
  // GAP HOLE (round-7 follow-up, verified by arithmetic model
  // /tmp/r7-workerc/followup.mjs): the hidden check above only fires
  // on a frame where document.hidden is true — but if rAF is fully
  // stopped while hidden AND the event never fired, the first frame
  // after return sees a VISIBLE document with a 30 s+ gap, and
  // updateSeasons banks the whole gap into the heartbeat before
  // updateYears consumes it (a full year jump on return). So the guard
  // also fires on any single frame gap over 5 s — the same threshold
  // B's wall-step helpers use to re-anchor instead of banking — which
  // pauses BEFORE updateSeasons runs, so the gap contributes zero
  // everywhere (enemies/towers also re-anchor past 5 s; updateYears'
  // step is 0 because the heartbeat never advanced). At the
  // verification browser's ~2 s/frame the threshold never false-fires;
  // it only ever trips on a genuine freeze / hidden interval.
  // Deterministic capture / frozen shot: auto-pause is disabled — blur,
  // hide and long real frame gaps must not freeze the take (round 18).
  if (!deterministic && state.phase === 'playing' && (document.hidden || rawElapsed > 5)) togglePause();
  // WALL-CLOCK DT (round 6): the old `Math.min(0.05, clock.getDelta())`
  // silently discarded real time whenever a frame took longer than
  // 50 ms, so under a throttled / occluded tab (~1 fps, as the
  // verification browser runs) storms, towers and combat crawled at
  // ~0.05x real time while the wall-clock years/days (waves.js,
  // seasons.js) flew by — a desync. clock.getDelta() returns the REAL
  // seconds since the last frame; the game dt is now that elapsed time
  // scaled by the player's 1x/2x setting (and the 0.35x kill slow-mo),
  // with ONE guard: a single frame may contribute at most 1.0 s of game
  // time, so a tab restore / hitch cannot dump a huge step into the
  // loop. INTEGRATION (round 6): the cap was 0.25 s in the first draft,
  // but enemies.js / towers.js already run their own wall-step helpers
  // capped at 1.0 s, so a 0.25 s game-loop cap no longer guards enemy
  // motion at all — it only throttles updateHSI (passive income +
  // proximity drain), construction and earthquakes, making the game
  // harder per wall-year in a throttled tab than at full rate while
  // the HSI drain runs at full wall pace. 1.0 s keeps every game-loop
  // consumer in step with the enemy/tower helpers (all linear in dt;
  // updateYears deliberately ignores dt, updateBuildings only spins
  // dishes and smoke timers). Longer gaps are the auto-pause guard
  // above, not the clamp. Paused (or menu / end screens):
  // game dt is 0 — frozen, like the pause button. The visual dt stays
  // clamped at 0.25 s (boats, clouds and planes must not teleport
  // after a restore). The year timer and day clock are untouched:
  // updateYears() and updateSeasons() run on their own wall anchors and
  // ignore this dt, so the kill slow-mo still slows combat without
  // slowing the years, exactly as round 5 arranged.
  const rawDt = Math.min(0.25, rawElapsed); // visual dt (boats, clouds, planes…)
  // Slow-mo dips the effective time scale to ~0.35 for 0.6s real time after
  // a kill, then restores the player's own 1x/2x setting untouched.
  const effScale = performance.now() < slowMoUntil ? 0.35 : state.timeScale;
  const dt = state.phase === 'playing' ? Math.min(1.0, rawElapsed * effScale) : 0;

  // OrbitControls first, camera tween second: the tween gets the last word
  // each frame, so a preset flight follows its exact path and lands exactly
  // on its endpoint instead of fighting the controls' damped residuals
  // (a recent fling/pan otherwise keeps drifting the camera after the
  // flight ends — the reported "Reset doesn't return"; the tween/residual
  // interaction is verified headless in /tmp/camera-test.mjs, and the
  // tween holds its endpoint 0.4 s so the residuals drain before release).
  controls.update();
  updateCameraTween(rawDt);
  updateHud(rawDt, enemies, towers, buildings);

  if (state.phase === 'playing') {
    if (!state.defaultBuildingsPlaced) {
      placeDefaultBuildings();
      if (!state.sceneryPlaced) {
        state.sceneryPlaced = true;
      }
      state.defaultBuildingsPlaced = true;
    }

    updateYears(dt);
    if (state.phase !== 'playing') { updateEffects(dt); renderFrame(frameIndex); return; }
    updateEarthquakes(quakeStep(dt));
    updatePower();
    updateConstruction();
    updateEnemies(dt);
    if (state.phase !== 'playing') { updateEffects(dt); renderFrame(frameIndex); return; }
    updateTowers(dt);
    updateBuildings(dt);
    watchCombat(rawDt);
    updateHSI(hsiStep(dt)); // wall-clock step (see hsiStep above), not the 1.0 s-capped dt
    if (state.phase !== 'playing') { updateEffects(dt); renderFrame(frameIndex); return; }
    updateEffects(dt);
    updatePlacement(dt);
    updateTreeRegrowth(dt);
  } else {
    updateEffects(dt);
  }

  updateScenery(rawDt);
  updateLandmarks(rawDt);
  updateSeasons(rawDt); // day/night + season cycle (real time; freezes when paused)
  updateSky(rawDt, clock.elapsedTime);
  updateLightning(rawDt);
  updateStormMood(rawDt);
  decayShake(rawDt);
  applyShake();
  renderFrame(frameIndex);
}

gameLoop();

// ==================== VISIBILITYCHANGE AUTO-PAUSE ====================
// A backgrounded tab fast-forwards years/days on wall-clock timing
// (waves.js / seasons.js), so hiding the tab mid-game now pauses it —
// the SAME paused state as the pause button (togglePause() in ui.js:
// phase 'paused', pause overlay shown, pause button ▶). No auto-resume:
// when the tab is visible again the game stays paused until the player
// resumes (button / Space), and no time is banked — seasons.js freezes
// the day clock and the playing-wall heartbeat while paused, and
// waves.js re-anchors its wall step on resume, so the hidden interval
// contributes zero game time. Guarded to phase 'playing' only, so it
// never fires on the start screen, the game-over / win screens, or
// before the first startGame(); togglePause() itself is a no-op outside
// playing/paused, so this cannot fight the pause button.
document.addEventListener('visibilitychange', () => {
  if (!deterministicMode && document.hidden && state.phase === 'playing') togglePause();
});
// ROUND 7 backstops for hide paths that do not deliver visibilitychange
// promptly (headless tab-switch, window minimise): window blur and
// pagehide pause the same way. All three funnel through the same guard
// (phase 'playing' only; togglePause() itself is a no-op outside
// playing/paused), so they cannot fight the pause button, and the
// in-loop check in gameLoop() above covers even a missed event.
window.addEventListener('blur', () => {
  if (!deterministicMode && state.phase === 'playing') togglePause();
});
window.addEventListener('pagehide', () => {
  if (!deterministicMode && state.phase === 'playing') togglePause();
});

// ==================== START / RESTART ====================
// ROUND 14 — ?test=repel verification hook (see applyTestRepel below
// and main.js): startGame accepts an optional { testRepel: true }.
// The DOM buttons call startGame with the click Event as the argument,
// so the flag is tested strictly (Event has no testRepel property).
export function startGame(opts = {}) {
  state.phase = 'playing';
  endIntro(); // stop the intro flyover / any preset tween AND disarm its
  // click/key skip listeners — the old cancelTween() left them armed, so
  // starting with Enter (no pointerdown) meant the first gameplay click
  // or keypress snapped the camera to the default view mid-game.
  slowMoUntil = 0;
  _prevKills = 0;
  _prevYear = 0;
  _prevEnemyCount = 0;
  _prevEnemyRefs = new Set();
  hideStormBanner();
  hideYearCard();
  state.hsi = CONFIG.hsiInit;
  state.hsiMax = CONFIG.hsiInit;
  state.powerQuota = 0;
  state.powerUsed = 0;
  state.year = 0;
  state.enemiesKilled = 0;
  state.enemiesDissipated = 0; // round 6: every storm that leaves the board (see enemies.js removeEnemy)
  state.laserKills = 0; // round 7: laser kills only (see enemies.js damageEnemy; HUD counter in ui.js)
  state.gameTime = 0;
  state.yearTimer = CONFIG.waveInitDelay;
  state.spawnTimer = 0;
  state.enemiesPerYear = 3;
  state.enemiesSpawnedInYear = 0;
  state.enemyCount = 0;
  state.hasUniversity = false;
  state.hasResearchCenter = false;
  state.hasCheungKong = false;
  state.universityCount = 0;
  state.researchCenterCount = 0;
  state.selectedType = null;
  state.powerOutage = false;
  state.timeScale = 1;
  state.stormMood = 0;
  state._stormMoodTarget = 0;
  state.defaultBuildingsPlaced = false;
  state.sceneryPlaced = false;
  setStormMood(0);
  resetSeasons(); // back to dawn on a spring morning

  clearEffects();

  for (const e of enemies) {
    if (e.hpBar) {
      scene.remove(e.hpBar.group);
      if (e.hpBar.fill?.material) e.hpBar.fill.material.dispose();
    }
    scene.remove(e.mesh);
    e.mesh.traverse(child => {
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach(m => { if (!sharedEnemyMats.has(m)) m.dispose(); });
        } else if (!sharedEnemyMats.has(child.material)) {
          child.material.dispose();
        }
      }
      if (child.geometry && !sharedEnemyGeoms.has(child.geometry)) child.geometry.dispose();
      if (child.isInstancedMesh) child.dispose();
    });
  }
  enemies.length = 0;

  resetScenery();

  for (const t of towers) {
    removeTowerBeam(t);
    scene.remove(t.mesh);
    t.mesh.traverse(c => {
      if (c.material) c.material.dispose();
      if (c.geometry && !sharedTowerGeoms.has(c.geometry)) c.geometry.dispose();
    });
  }
  towers.length = 0;

  for (const b of buildings) {
    scene.remove(b.mesh);
    b.mesh.traverse(c => {
      if (c.material) c.material.dispose();
      if (c.geometry) c.geometry.dispose();
    });
  }
  buildings.length = 0;

  for (const cell of gridCells) cell.occupied = null;

  const lockedTypes = ['FreezeTower', 'RepelTower', 'NuclearPlant', 'ResearchCenter', 'CheungKong'];
  document.querySelectorAll('.build-btn[data-type]').forEach(btn => {
    btn.classList.toggle('disabled', lockedTypes.includes(btn.dataset.type));
    btn.classList.remove('selected');
  });

  // ROUND 14 — ?test=repel: grant the Repel prerequisites (below).
  // Runs after the reset above and after the buttons are re-locked, so
  // the grant's unlockStructure calls stick; placeStructure's own
  // setStatus lines are overwritten by the 'Game started!' line below.
  if (opts && opts.testRepel === true) applyTestRepel();

  for (const id of ['overlay', 'gameover', 'winoverlay', 'pauseOverlay']) {
    document.getElementById(id).classList.add('hidden');
  }
  document.getElementById('hud').classList.remove('hidden');
  clearPreviewGhost();
  document.getElementById('cancelBtn').classList.add('hidden');
  document.getElementById('shockwave').classList.remove('active');
  document.getElementById('powerOverlay').classList.remove('active');
  document.getElementById('powerOverlay').classList.add('hidden');
  document.getElementById('powerTip').classList.add('hidden');
  document.getElementById('pauseBtn').textContent = '⏸';
  document.getElementById('speedBtn').textContent = '1×';
  document.getElementById('speedBtn').classList.remove('active-state');
  document.getElementById('dangerOverlay').className = 'hidden';
  resetEarthquakes();
  startBGM();

  setStatus('Game started! Build towers and defend Hong Kong!', '#69f0ae');
  updateUI();
}

// ROUND 14 — ?test=repel grant (verification-only; main.js reads the
// ?test=repel URL parameter and passes { testRepel: true } to startGame).
// Round 13 live verification could not build University (2500) +
// Research Center (4000) + Repel (2500) + power before HSI collapsed in
// Years 4-8, so the orange ring + storm diversion was never observed
// live. This grants the prerequisites AS IF the player had built them,
// through the real placement path (placeStructure, { free: true } —
// meshes on the map, tech flags set, build buttons unlocked, power
// accounted), so a Repel tower can be placed in Year 1 and the ring +
// diversion verified in minutes. Normal play is untouched: without the
// parameter this never runs (same 5000 HSI, same starter Power Plant,
// same spawns — no gameplay constant is read or changed here).
// The grant: University + Research Center on land cells 6-14 u from the
// centre (clear of the starter plant, which placeDefaultBuildings puts
// on the nearest land cell at ~3.3 u on the first playing frame), and
// six free Power Plants (+60) on land cells 10-25 u out, so the power
// balance is +20 before the Repel tower and +10 after it (quota 70
// once the starter plant lands, used -60) — never an outage. Plants go
// first so the balance never dips negative mid-grant (updatePower
// would flash an outage + sound). HSI stays 5000: Repel costs 2500,
// leaving 2500. Repel itself is NOT pre-placed — the verifier places
// it, which is the interaction under test. Live spot (sim-validated,
// /tmp/r14-repel-sim5.mjs): east-southeast of HK at about (45, 15),
// ~47 u out, in the east-approach fan — east-lane storms bow 33.6 u
// mean / are delayed 1.77 s mean, 0/40 stalled. A tower tucked close
// to HK, e.g. (28, 28), only clips the edge of its own 45 u ring
// (storms pass ~39 u from it) and deflects far less — do not verify
// there. The mechanic itself is unchanged (towers.js / enemies.js
// untouched): the sim re-run of the round-13 numbers is in the commit
// message's QA section.
function findTestSite(minR, maxR, placed) {
  const cands = gridCells.filter((c) => c.isLand && !c.occupied);
  cands.sort((a, b) => (a.wx * a.wx + a.wz * a.wz) - (b.wx * b.wx + b.wz * b.wz));
  for (const c of cands) {
    const r = Math.hypot(c.wx, c.wz);
    if (r < minR || r > maxR) continue;
    if (placed.some((p) => Math.hypot(p.wx - c.wx, p.wz - c.wz) < 2.5)) continue;
    return c;
  }
  return null;
}

function applyTestRepel() {
  const placed = [];
  const grant = (type, minR, maxR) => {
    const cell = findTestSite(minR, maxR, placed);
    if (!cell) return false;
    if (!placeStructure(cell.wx, cell.wz, type, { free: true })) return false;
    placed.push(cell);
    return true;
  };
  for (let i = 0; i < 6; i++) grant('PowerPlant', 10, 25);
  grant('University', 6, 14);
  grant('ResearchCenter', 6, 14);
  window.__TEST_REPEL = true; // live confirmation the grant ran
}


// ==================== CAPTURE SCENES (rounds 16/18) ====================
// Deterministic scenes for ?capture=cinematic|laser|repel|typhoon|daynight.
// Round 18: capture.js starts the game, installs the virtual clock
// (beginDeterministicCapture), primes, calls this hook, then explicitly
// steps 1/60 s frames and encodes each with an explicit timestamp —
// no captureStream/MediaRecorder, no rAF, no wall clock. Staging below
// runs under virtual time, so every anchor it sets (day clock,
// cinematic orbit) is on the capture timeline. Scene design assumes
// real storm speed (~28 u/s at gameTime 120, so ~228 u per 8 s take):
// storms start far enough out that the action spans the whole clip,
// and applyCaptureCameraPath() tracks the hero subject. Fixed start
// times: cinematic 08:00, laser 17:30 (dusk, beams vs sea), repel
// 10:00, typhoon 11:00, daynight 16:45 -> ~20:45 (dusk to night).
// Normal play never calls this: without ?capture= the hook is inert
// and no gameplay number is changed.
function captureCamera(x, y, z, tx, ty, tz) {
  endIntro();
  camera.position.set(x, y, z);
  controls.target.set(tx, ty, tz);
  camera.lookAt(controls.target);
}
function capturePlace(type, x, z) {
  if (!placeStructure(x, z, type, { free: true })) return null;
  const s = [...towers, ...buildings].at(-1);
  if (s) {
    s.constructing = false;
    s.online = true;
    s.mesh.scale.setScalar(1);
  }
  return s;
}
function captureStorm(x, z, hp = 900) {
  spawnEnemy();
  const e = enemies.at(-1);
  if (!e) return null;
  e.x = x; e.z = z; e.prevX = x; e.prevZ = z;
  e.hp = hp; e.maxHp = hp; e.age = 0;
  e.mesh.position.x = x; e.mesh.position.z = z;
  if (e.hpBar) { e.hpBar.group.position.x = x; e.hpBar.group.position.z = z; }
  return e;
}
window.__setupCaptureScene = (sceneName) => {
  const scenes = ['cinematic', 'laser', 'repel', 'typhoon', 'daynight'];
  if (!scenes.includes(sceneName)) return false;
  state.year = 2; // Summer palette for capture scenes
  state.gameTime = 120;
  state.hsi = 20000;
  state.timeScale = 1;
  // No stray spawns or year rollover mid-take: quota met, timers parked
  // well beyond the longest (10 s) clip. HUD countdown is DOM, never
  // recorded, so the parked values are invisible in the clip.
  state.enemiesSpawnedInYear = state.enemiesPerYear;
  state.spawnTimer = 60;
  state.yearTimer = 60;
  captureHeroStorm = null;
  captureHeroTower = null;
  if (sceneName === 'cinematic') {
    setCaptureDayTime(4); // 08:00
    capturePlace('PowerPlant', 6, -8);
    captureHeroTower = capturePlace('LaserTower', 18, 28);
    // Far south-east: reaches HK near the end of the orbit take,
    // entering laser range for beams in the last seconds.
    captureHeroStorm = captureStorm(170, 130, 1600);
    goPreset('cinematic'); // slow harbour orbit (virtual-clock driven)
  } else if (sceneName === 'laser') {
    setCaptureDayTime(23); // 17:30, beams read against dusk sea
    capturePlace('PowerPlant', 6, -8);
    captureHeroTower = capturePlace('LaserTower', 18, 28);
    // ~79 u from the tower: inside the 67.5 u laser range within
    // ~0.4 s, so the beam (0.45 s life, 0.5 s interval) is on for
    // essentially the whole take while the camera tracks tower+storm.
    captureHeroStorm = captureStorm(84, 66, 1600);
    captureStorm(-120, 95, 1100); // background second storm
    captureCamera(10, 25, 90, 46, 1, 44); // frame 0; path takes over
  } else if (sceneName === 'repel') {
    setCaptureDayTime(8); // 10:00
    // capture.js starts repel with the ?test=repel grant already applied.
    captureHeroTower = capturePlace('RepelTower', 45, 15);
    // Both storms enter the 45 u ring a few seconds in and bow away
    // from the tower as they deflect past it toward HK.
    captureHeroStorm = captureStorm(148, 78, 1500);
    captureStorm(128, -52, 1200);
    captureCamera(26, 64, 108, 48, 0, 12); // frame 0; path takes over
  } else if (sceneName === 'typhoon') {
    setCaptureDayTime(10); // 11:00
    // Hero storm tracked close (spiral prominent) from the south-east;
    // HK grows beyond it and it arrives near the end of the take.
    captureHeroStorm = captureStorm(150, 120, 1700);
    captureStorm(-130, 105, 1100); // distant second spiral
    captureCamera(120, 27, 162, 150, 1.5, 120); // frame 0; path takes over
  } else if (sceneName === 'daynight') {
    setCaptureDayTime(21.5); // 16:45 -> ~20:45 over 8 s: dusk to night
    capturePlace('PowerPlant', 6, -8);
    captureHeroTower = capturePlace('LaserTower', 18, 28);
    captureHeroStorm = captureStorm(165, 125, 1600);
    captureCamera(36, 25, 45, 0, 1, 0); // frame 0; orbit path takes over
  }
  updatePower();
  window.__CAPTURE_SCENE_READY = sceneName;
  return true;
};

document.getElementById('startBtn').addEventListener('click', startGame);
document.getElementById('restartBtn').addEventListener('click', startGame);
document.getElementById('winRestartBtn').addEventListener('click', startGame);


// Runtime geometry bounds audit (Round 16): parent/live check can call
// window.__assetBounds() after ?shot=default or a capture scene and compare
// measured Box3 sizes with asset-audit-round16.md. This measures actual
// scene geometry, not source constants.
window.__assetBounds = () => {
  const out = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const centre = new THREE.Vector3();
  scene.traverse((obj) => {
    if (!obj.name || !(obj.name.startsWith('asset-') || obj.name.startsWith('structure-'))) return;
    const excluded = [];
    obj.traverse((child) => {
      if (child.userData?.excludeFromBounds && child.visible) {
        child.visible = false;
        excluded.push(child);
      }
    });
    box.setFromObject(obj);
    for (const child of excluded) child.visible = true;
    if (box.isEmpty()) return;
    box.getSize(size);
    box.getCenter(centre);
    out.push({
      name: obj.name,
      size: [size.x, size.y, size.z].map(v => +v.toFixed(4)),
      centre: [centre.x, centre.y, centre.z].map(v => +v.toFixed(3)),
      minY: +box.min.y.toFixed(4),
      maxY: +box.max.y.toFixed(4),
      userData: obj.userData || {}
    });
  });
  return out;
};

// ==================== DEBUG ====================
window.__debug = {
  state, enemies, towers, buildings, startGame, CONFIG
};

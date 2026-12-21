import * as THREE from 'three';
import { state } from '../core/state.js';
import { getTerrainMesh, setTerrainNightF, terrainHeight, groundHeight, isSeaAt } from '../world/map.js';
import { setEnvironment } from '../world/sky.js';
import { initNightLights, updateNightLights } from './night-lights.js';

// ==================== SEASONS + DAY/NIGHT ====================
//
// One visible day/night cycle every DAY_LENGTH seconds of play, and one
// season per game year, cycling spring -> summer -> autumn -> winter.
//
// TIMING (why 48 s, not one day per year): a game year lasts ~12.6 s in
// year 1 and ~25 s in later years (see waves.js getYearDuration), so a
// day-per-year cycle would strobe through night every ~6 s in year 1 and
// change speed as the game progresses. A fixed 48 s cycle is steady and
// readable: dawn ~4 s, day ~16 s, dusk ~4 s, night ~24 s, ~10 full days
// across the 20-year game, and the player sees the sky change within
// seconds of starting.
//
// WALL CLOCK, ABSOLUTE ANCHOR (round-5 fix): the round-4 fix advanced
// dayTime from performance.now() but capped each step at 5 s, so under a
// heavily occluded tab it still lost time — the round-4 live playthrough
// measured 80-90 s days at 1x, i.e. ~0.56x real time, which is exactly
// what a 5 s cap does at ~9 s/frame (~0.11 fps). dayTime is now an
// absolute function of wall time — dayTime = _dayBase + (now -
// _dayAnchor) / 1000 — so the cycle is a true 48 s at ANY frame rate,
// however long the gaps between frames are. Pause still freezes it: the
// pause branch banks the current dayTime into _dayBase and drops the
// anchor, so no time is banked while paused and the cycle resumes exactly
// where it stopped. It is unaffected by the 1x / 2x speed toggle and the
// kill slow-mo, which only scale the gameplay dt. (A tab left
// backgrounded for minutes returns with the sun advanced by the real time
// that passed — correct for a wall clock, and the same trade-off the year
// timer makes; an auto-pause on visibilitychange would be the guard for
// that, in game.js.)
//
// SHARED PLAYING-WALL HEARTBEAT: updateSeasons() runs every frame in
// every phase (game.js calls it outside the playing branch), so it is the
// one place that can tell playing time from paused time: _playingWall
// accumulates uncapped wall seconds, but only while phase === 'playing'.
// waves.js drives the year timer from getPlayingWallSeconds(), which is
// how years advance in wall time even when frames are seconds apart (the
// year timer used to advance by the clamped game dt — 0.05 s/frame — so
// at ~0.56 fps years ran at ~0.056x real time: 56.9 s of game years at 2x
// took ~17 min of real time in the round-4 playthrough).
//
// SEASON MAPPING (year -> season, (year - 1) % 4; year 0 / menu = Spring):
//   years 1, 5, 9, 13, 17  -> Spring   (fresh green)
//   years 2, 6, 10, 14, 18 -> Summer  (bright, hazy — typhoon season)
//   years 3, 7, 11, 15, 19 -> Autumn  (warm golden)
//   years 4, 8, 12, 16, 20 -> Winter  (cooler, drier, paler)
// Each season is unmistakable: its own sky / fog / sun palette plus a
// terrain tint applied at runtime through getTerrainMesh().material.color
// (the terrain material multiplies its map texture by .color, so tinting
// it re-colours the whole region without touching map.js). Season colours
// blend over ~3 s at a year change instead of snapping.
//
// TERRAIN TINT STRENGTH (round 5): the round-4 tints were hue-separated
// (green -> gold -> rust -> cold blue-grey) with every sRGB channel >=
// 0.35 — but material.color multiplies the texture in LINEAR space, and
// setHex converts the hex to linear first: Autumn's blue 0.35 sRGB is
// 0.10 linear, so on a mid-slope vertex (0.55) in a valley (hillshade
// 0.7) the texture's blue channel was multiplied by 0.038 — the
// satellite rendered as dark green murk, and at the Region camera most
// of a forest pixel was fog colour, not terrain (see map.js, /tmp/chain.mjs).
// The round-5 tints are pale near-whites (every sRGB channel >= 0.80)
// and are applied at half strength toward white, so the combined tint
// multiplier stays >= ~0.56 on every channel: the satellite keeps its
// own colours, and the seasons read through the sky / fog / sun palette
// and the HUD instead of through the ground.
//
// NIGHT READABILITY (round 13 — Jason: night was unplayable, no moon,
// no moonlight, buildings unlit, typhoons brighter than the map):
//   * ROUND 20 REBALANCE: rounds 17/18 overshot — at 21:00 the
//     terrain read as bright green daytime satellite (moon 0.95 +
//     hemi 0.80 + ambient 0.50 over lifted palette colours, plus a
//     0.20 emissive albedo floor), the sea was black, and the city
//     points were ~1 px and invisible. Night is now darker AND
//     bluer on land (moon 0.68 / hemi 0.58 / ambient 0.34, deeper
//     blue palette, a blue terrain tint, emissive floor 0.09)
//     while the sea and warm city lights are lifted in sky.js /
//     below, so coast, water and lit windows carry the read
//     instead of a glowing green landmass. Day values are
//     untouched: every formula below reduces to the old day value
//     at dayF = 1 / nightF = 0.
//   * MOONLIGHT: the old code kept the directional light on the true sun
//     path all night, so after sunset it sat BELOW the horizon and lit
//     nothing — night ran on hemi/ambient only, which is why the terrain
//     went unreadable. The directional is now the moon at night
//     (from discDir — see updateSeasons). Round 17 raised the night
//     floors again after the live check still read near-black
//     terrain: moonlight 0.85, hemi 0.75, ambient 0.52, with a
//     lifted night palette; sky.js storm floors match (sun 0.45,
//     hemi 0.50, ambient 0.38). Total night light is still well
//     under half of day, so night reads as night — moonlit, not
//     daylight. City-light points shrank drastically the same
//     round (core 0.45 -> 0.16 u, halo 1.6 -> 0.5 u): they were
//     huge glowing balls, now they are points.
//   * MOON: a crisp textured disc in the sky dome (sky.js, moonF).
//   * LIT BUILDINGS: night-lights.js adds a per-structure glow sprite +
//     ground light pool and brightens the static emissive windows at
//     night, so placed towers/buildings stay identifiable.
//   * TYPHOONS: enemies.js setTyphoonNightF dims the unlit storm parts
//     to 30% and the emissive lifts to 15% at full night, so storms sit
//     darker than the lit map. Laser beams, range rings and HP bars are
//     MeshBasicMaterial (unlit) and the HUD is DOM — those stay bright on
//     purpose. City lights (below) make the night skyline read clearly.
//
// PERFORMANCE: one Points draw call per lights layer (two layers share one
// geometry), no per-frame allocations — every colour / vector below is a
// preallocated module temp, and setEnvironment() copies into sky.js temps.

export const DAY_LENGTH = 48; // seconds per full day/night cycle

export const SEASONS = [
  { name: 'Spring', icon: '🌸', terrain: 0xe2f0d8, skyTop: 0x4a90d8, skyHor: 0xc4e6f2, sun: 0xffe9b8, fog: 0xa8c8d8, hemiSky: 0xcfe0ff, sunI: 1.0, fogNear: 80, fogFar: 2000 },
  { name: 'Summer', icon: '🌻', terrain: 0xf7ecd2, skyTop: 0x3a7cc8, skyHor: 0xd8e8e8, sun: 0xfff2cc, fog: 0xb8c8c0, hemiSky: 0xd8e8ff, sunI: 1.05, fogNear: 55, fogFar: 1300 },
  { name: 'Autumn', icon: '🍂', terrain: 0xf3e3cc, skyTop: 0x4a7ab8, skyHor: 0xf2c890, sun: 0xffd28a, fog: 0xc8b098, hemiSky: 0xffe0b8, sunI: 0.95, fogNear: 70, fogFar: 1700 },
  { name: 'Winter', icon: '❄️', terrain: 0xdde8f2, skyTop: 0x5a7fb8, skyHor: 0xd0dce8, sun: 0xe8f0ff, fog: 0xb8c8d8, hemiSky: 0xd8e0f0, sunI: 0.85, fogNear: 110, fogFar: 2400 }
];

// Night palette (shared by all seasons; the season tint fades out at night).
// ROUND 18 root cause: rounds 13/17 raised night light INTENSITIES
// (moon 0.85, hemi 0.75, ambient 0.52) and terrain stayed near-black,
// because the hemi/ambient COLOURS were near-black in linear space —
// hemiSky 0x2a3a5c is linear (0.023, 0.045, 0.110), so hemi 0.75
// contributed ~0.03 green irradiance; ambient 0x3d4f6b ~0.04. The
// palette colours themselves are lifted ~3x in linear terms here
// (hemiSky 0x54688c, ambient 0x66799c) with intensities roughly
// unchanged, plus the terrain albedo floor in map.js. Night still
// reads as night: total night irradiance stays ~1/4 of day and the
// hue is blue moonlight, not daylight.
const NIGHT = {
  // Round 20: deeper blue, less green. skyTop/skyHor are consumed by
  // the raw sky-dome shader (linear values displayed as-is), so they
  // sit brighter in hex than the lit-material colours to read as a
  // deep-blue night sky rather than black; hemi/ambient/moon feed
  // standard materials and are cut in linear terms vs round 18
  // (hemiSky green 0.14 -> 0.09, ambient green 0.19 -> 0.12).
  // Round 21 midpoint: round 20 overshot dark (terrain near-black,
  // south islands black discs, sea black outside the moon column).
  // Palette lifted part-way back toward round 19 but kept bluer
  // (green channel held down relative to blue), so the lift reads
  // as moonlight, not returning daylight green.
  skyTop: new THREE.Color(0x24406e), skyHor: new THREE.Color(0x476894),
  fog: new THREE.Color(0x2a425f), hemiSky: new THREE.Color(0x51688f),
  hemiGround: new THREE.Color(0x22384a), ambient: new THREE.Color(0x5c739e), // round 25: ground bounce bluer, less teal-green
  moon: new THREE.Color(0xaec6f2), moonDisc: new THREE.Color(0xe8eefc), // round 25: bluer moonlight, same intensity midpoint
  // Terrain diffuse tint at full night (see the tint block in
  // updateSeasons): multiplies the satellite map in linear space
  // (~0.13 / 0.25 / 0.69), cutting the green channel hardest so
  // vegetation goes blue-teal under moonlight instead of staying
  // daytime green. It also tames the fixed warm fill light
  // (three-setup.js, not ours to dim) on the terrain.
  terrain: new THREE.Color(0x7a9fe0) // round 25: green held down vs round 21's 0x82a4e2 — blue moonlit, not teal daylight
};
const DAY = {
  hemiGround: new THREE.Color(0x3d5a3a), ambient: new THREE.Color(0x8899bb)
};
const DUSK = {
  skyTop: new THREE.Color(0x6a5a9a), skyHor: new THREE.Color(0xff9a50),
  fog: new THREE.Color(0xe89868), sunDisc: new THREE.Color(0xff8a3c)
};
const SUN_DISC_DAY = new THREE.Color(0xffe9c4);

export function seasonForYear(year) {
  if (year <= 0) return 0; // menu / pre-start: Spring
  return (year - 1) % 4;
}

// ---------- runtime state (module temps: zero per-frame allocation) ----------
let dayTime = 0; // seconds into the day/night cycle (0 = 06:00 sunrise)
let _dayBase = 0; // dayTime value at the anchor wall time below
let _dayAnchor = -1; // performance.now() at which dayTime was _dayBase (-1 = unanchored; reset on pause / restart so no time is banked)
let _playingWall = 0; // total real seconds spent in phase 'playing' (shared heartbeat for waves.js)
let _lastLoopWall = -1; // performance.now() of the last updateSeasons call, any phase
let _seasonIdx = 0;
// Smoothed season palette: lerps toward the target season so a year
// change blends over ~3 s instead of snapping.
const _cur = {
  terrain: new THREE.Color(0x9ee08c), skyTop: new THREE.Color(0x4a90d8),
  skyHor: new THREE.Color(0xc4e6f2), sun: new THREE.Color(0xffe9b8),
  fog: new THREE.Color(0xa8c8d8), hemiSky: new THREE.Color(0xcfe0ff),
  sunI: 1.0, fogNear: 80, fogFar: 2000
};
const _env = {
  sunDir: new THREE.Vector3(0, 0.4, 0.3), sunColor: new THREE.Color(0xffe9b8),
  sunIntensity: 2.4, hemiSky: new THREE.Color(0xcfe0ff),
  hemiGround: new THREE.Color(0x3d5a3a), hemiIntensity: 0.85,
  ambientColor: new THREE.Color(0x8899bb), ambientIntensity: 0.35,
  skyTop: new THREE.Color(0x4a90d8), skyHor: new THREE.Color(0xc4e6f2),
  sunDiscColor: new THREE.Color(0xffe9c4), discDir: new THREE.Vector3(0, 0.4, 0.3),
  fogColor: new THREE.Color(0xa8c8d8), fogNear: 80, fogFar: 2000,
  nightF: 0, waterSunDir: new THREE.Vector3(0, 0.4, 0.3)
};
// Scratch colour (never allocated in the hot loop).
const _c1 = new THREE.Color();
// White target for the half-strength terrain tint (round 5, see below).
const _WHITE = new THREE.Color(0xffffff);

// HUD cache: read by ui.js, updated in place (no allocation).
const _hud = {
  seasonName: 'Spring', seasonIcon: '🌸',
  phaseName: 'Day', phaseIcon: '☀️', clockLabel: '06:00', nightF: 0
};
export function getSeasonHudState() { return _hud; }

// Round 19 — exact HUD clock for staged time. Normal play shows the
// nearest hour (one game-hour = 2 s; a minute label would churn the
// DOM ~30x/s). But ?shot= freezes lighting at an exact hour
// (10:00 / 21:00 / 17:45) and capture stages an exact day time, and
// the HUD must agree with the light in the frame: setCaptureDayTime
// (the freeze/capture staging entry) switches the label to exact
// HH:MM and stamps phase + clock immediately, so the HUD is correct
// even before the next updateSeasons tick. resetSeasons (normal
// start/restart) switches back to the rounded-hour label.
let _exactHudClock = false;
function stampHudPhaseClock(t) {
  if (t < 0.08) { _hud.phaseName = 'Dawn'; _hud.phaseIcon = '🌅'; }
  else if (t < 0.42) { _hud.phaseName = 'Day'; _hud.phaseIcon = '☀️'; }
  else if (t < 0.50) { _hud.phaseName = 'Dusk'; _hud.phaseIcon = '🌇'; }
  else { _hud.phaseName = 'Night'; _hud.phaseIcon = '🌙'; }
  // Game clock: 06:00 at sunrise, 12:00 noon, 18:00 sunset, 00:00 midnight.
  const hours = (6 + t * 24) % 24;
  if (_exactHudClock) {
    const hh = Math.floor(hours);
    const mm = Math.floor((hours - hh) * 60 + 1e-6);
    _hud.clockLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  } else {
    const hh = Math.floor(hours + 0.5) % 24;
    _hud.clockLabel = `${String(hh).padStart(2, '0')}:00`;
  }
}

/** Total real seconds the game has spent in phase 'playing' since the
 * last resetSeasons(). Monotonic while playing, frozen while paused or
 * on the menu / end screens, reset to 0 on restart. waves.js diffs this
 * once per frame to advance the year timer in wall time. */
export function getPlayingWallSeconds() { return _playingWall; }

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

// ---------- city lights ----------
// Own lights layer: two THREE.Points sharing one static geometry — warm
// core dots (lit windows) plus a larger soft halo. No per-frame work
// beyond opacity. Positions mirror the city definitions in scenery.js
// (DISTANT_CITIES + the HK harbour skyline bands) without editing it:
//   Shenzhen (0,-12)  Guangzhou (-55,-55)  Zhuhai (-31,2)  Taipei (257,-70)
//   HK Island shore x -5.5..5.5, z 1.9..4.2; Kowloon shore x -3.5..3.5, z -2.4..-0.2
// Round 22: round 21's points still read faint — 540 points spread
// uniformly over five cities is sparse at play distance, and many
// sit inside building volumes where depth hides them. Density is
// up (900) and sampling is CLUSTERED (city cores / harbour nodes,
// below), so lit districts read as warm clusters of points; the
// points themselves stay small (see initSeasons) — brightness
// comes from colour > 1, not from bigger glow balls.
// Counts: Shenzhen 220, Guangzhou 140, Zhuhai 110, Taipei 150, HK 280 = 900.
// Round 23: still faint live, so density up again (1200: HK 400,
// Shenzhen 280, Guangzhou 170, Zhuhai 130, Taipei 220) and — the
// quiet culprit — fog:false on both layers below: PointsMaterial
// fog mixed the additive warm points toward the blue night fog,
// washing distant cities (Taipei especially) out entirely. Warm
// points stay warm at any distance; opacity is still 0 by day.
export const CITY_LIGHT_COUNT = 1200;
let _lightsCoreMat = null;
let _lightsHaloMat = null;

const CITY_LIGHT_DEFS = [
  { cx: 0, cz: -12, rx: 12, rz: 6, count: 280 },    // Shenzhen
  { cx: -55, cz: -55, rx: 10, rz: 10, count: 170 }, // Guangzhou
  { cx: -31, cz: 2, rx: 9, rz: 7, count: 130 },     // Zhuhai / Macau
  { cx: 257, cz: -70, rx: 5, rz: 14, count: 220 },  // Taipei
  { hk: true, count: 400 }                          // Hong Kong harbour shores
];
// HK lit-district nodes along the two harbour shores (x, z): the
// island north shore and the Kowloon south shore, west to east.
const HK_LIGHT_NODES = [
  [-4.2, 2.7], [-1.5, 2.7], [0.8, 2.7], [3.2, 2.8], [5.0, 2.9],
  [-2.4, -1.0], [-0.6, -1.0], [1.2, -1.1], [2.8, -1.2]
];

function sampleCityLights() {
  const pos = new Float32Array(CITY_LIGHT_COUNT * 3);
  let i = 0;
  for (const def of CITY_LIGHT_DEFS) {
    let placed = 0;
    let attempts = 0;
    while (placed < def.count && attempts < def.count * 20) {
      attempts++;
      let wx, wz;
      if (def.hk) {
        if (Math.random() < 0.72) {
          // Clustered on a lit-district node (triangular offsets,
          // ~+-0.85 x / +-0.38 z) so the shores read as districts,
          // not an even sprinkle.
          const node = HK_LIGHT_NODES[Math.floor(Math.random() * HK_LIGHT_NODES.length)];
          wx = node[0] + (Math.random() + Math.random() - 1) * 0.85;
          wz = node[1] + (Math.random() + Math.random() - 1) * 0.38;
        } else {
          const island = Math.random() < 0.55;
          wx = island ? -5.5 + Math.random() * 11 : -3.5 + Math.random() * 7;
          wz = island ? 1.9 + Math.random() * 2.3 : -2.4 + Math.random() * 2.2;
        }
      } else {
        const a = Math.random() * Math.PI * 2;
        // 68% in the bright core (rr <= 0.62, centre-weighted),
        // the rest spread over the full ellipse as suburbs.
        const rr = Math.random() < 0.68
          ? Math.pow(Math.random(), 1.35) * 0.62
          : Math.sqrt(Math.random());
        wx = def.cx + Math.cos(a) * rr * def.rx;
        wz = def.cz + Math.sin(a) * rr * def.rz;
      }
      if (isSeaAt(wx, wz)) continue;
      // Window height: 0.04..0.24 above the ground, biased low
      // (x1.5 city towers are 0.045..0.28 tall in the core, lower
      // regionally); the slightly higher ceiling keeps more points
      // clear of the low blocks that depth-hid them.
      const y = Math.max(groundHeight(wx, wz), 0.05) + 0.06 + Math.pow(Math.random(), 1.4) * 0.26; // round 23: clear low blocks
      pos[i * 3] = wx;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = wz;
      i++;
      placed++;
    }
  }
  return { positions: pos, count: i };
}

// Round soft sprite for the lights (round-5 fix): a PointsMaterial with
// no map renders every point as a hard SQUARE, which is why the night
// city lights read as glowing yellow squares. A radial-gradient canvas
// texture fades to transparent at the corners, so each point renders as
// a small round glow instead. Shared by both layers (the warm material
// colour multiplies the white texture, so the hue is unchanged).
let _glowSprite = null;
function makeGlowSprite() {
  if (_glowSprite) return _glowSprite;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  // Round 22: tighter falloff — a crisp bright core with a short
  // skirt, so a point reads as a lit window, not a soft ball, at
  // the slightly larger sizes below.
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.38, 'rgba(255,255,255,0.35)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  _glowSprite = new THREE.CanvasTexture(c);
  return _glowSprite;
}

export function initSeasons(scene) {
  initNightLights();
  const { positions, count } = sampleCityLights();
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(46.4, 0, 29.7), 300);
  const sprite = makeGlowSprite();
  // Round 22: brightness from colour > 1 (additive, pre-tonemap)
  // rather than size — core 0.30 -> 0.34 u at x1.45 colour, halo
  // 0.72 -> 0.80 u at x1.2 with the tighter sprite falloff above,
  // so clusters glow warm without becoming round-17 balls
  // (0.45 / 1.6 u). Opacity still 0 by day.
  // Round 23: core x2.1 at 0.38 u, halo x1.55 at 0.86 u, fog off
  // (see CITY_LIGHT_COUNT) — brighter warm windows, size barely
  // moves, still far below the round-17 balls.
  // Round 25: core brighter and slightly SMALLER (x2.7, 0.36 u),
  // halo smaller (0.78 u) — strength in the point, not the ball.
  // Round 26: warm city still faint live against the blue
  // midpoint, so colour does the work again — core x3.8 at
  // 0.38 u, halo x2.3 at 0.84 u (opacity below 0.30 -> 0.38).
  // Still points/windows, far under the round-17 balls.
  _lightsCoreMat = new THREE.PointsMaterial({
    color: new THREE.Color(0xffc95e).multiplyScalar(3.8), size: 0.38, sizeAttenuation: true, map: sprite,
    transparent: true, opacity: 0, depthWrite: false, alphaTest: 0.01, fog: false,
    blending: THREE.AdditiveBlending
  });
  _lightsHaloMat = new THREE.PointsMaterial({
    color: new THREE.Color(0xffa63d).multiplyScalar(2.3), size: 0.84, sizeAttenuation: true, map: sprite, // round 26: warmer skirt, still tight
    transparent: true, opacity: 0, depthWrite: false, alphaTest: 0.01, fog: false,
    blending: THREE.AdditiveBlending
  });
  const core = new THREE.Points(geom, _lightsCoreMat);
  const halo = new THREE.Points(geom, _lightsHaloMat);
  core.name = 'cityLights';
  halo.name = 'cityLightsHalo';
  halo.renderOrder = 5; // under the cores, over ground light pools
  core.renderOrder = 6;
  core.frustumCulled = false;
  halo.frustumCulled = false;
  scene.add(core);
  scene.add(halo);
  // Place any shortfall (sea-skipped samples) at the origin, hidden below
  // the terrain — count is exact in practice, this is just a guard.
  if (count < CITY_LIGHT_COUNT) {
    for (let k = count; k < CITY_LIGHT_COUNT; k++) {
      positions[k * 3 + 1] = -10;
    }
    geom.attributes.position.needsUpdate = true;
  }
  return count;
}

/** Restart: back to dawn on a spring morning. Called from startGame(). */
export function resetSeasons() {
  dayTime = 0;
  _dayBase = 0;
  _dayAnchor = -1; // re-anchor the wall clock: no time banked across the restart
  _playingWall = 0;
  _lastLoopWall = -1;
  _seasonIdx = seasonForYear(state.year);
  const s = SEASONS[_seasonIdx];
  _cur.terrain.setHex(s.terrain);
  _cur.skyTop.setHex(s.skyTop);
  _cur.skyHor.setHex(s.skyHor);
  _cur.sun.setHex(s.sun);
  _cur.fog.setHex(s.fog);
  _cur.hemiSky.setHex(s.hemiSky);
  _cur.sunI = s.sunI;
  _cur.fogNear = s.fogNear;
  _cur.fogFar = s.fogFar;
  // HUD back to the spring-morning state with the rounded-hour
  // clock (round 19: a staged exact clock must not leak into play).
  _exactHudClock = false;
  _hud.seasonName = s.name;
  _hud.seasonIcon = s.icon;
  _hud.nightF = 0;
  stampHudPhaseClock(0);
}

/** Capture/freeze-only: set the day clock to an absolute cycle second
 * (0 = 06:00, 24 = 18:00, 36 = midnight). Normal play never calls
 * this. Round 19: also stamps the HUD phase/clock exact (HH:MM) at
 * staging time — ?shot= froze the lighting at 10:00/21:00 while the
 * HUD still read the boot default Day 06:00. */
export function setCaptureDayTime(seconds) {
  _dayBase = ((seconds % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH;
  dayTime = _dayBase;
  _dayAnchor = performance.now();
  _exactHudClock = true;
  const s = SEASONS[seasonForYear(state.year)];
  _hud.seasonName = s.name;
  _hud.seasonIcon = s.icon;
  stampHudPhaseClock(_dayBase / DAY_LENGTH);
}

/** Per-frame tick: advance the cycle, blend the season, push env to sky.js.
 * The `dt` argument (game.js's clamped frame delta) is deliberately NOT
 * used for the clock: see the TIMING note at the top of this file. The
 * cycle is an absolute function of wall time, so it is a true 48 s of
 * real time at any frame rate, at 1x or 2x speed, and through kill
 * slow-mo. */
export function updateSeasons(dt) {
  const now = performance.now();
  // Shared playing-wall heartbeat (feeds waves.js): accumulate uncapped
  // wall seconds, but only while actually playing. This runs before the
  // pause branch on purpose — during pause the anchor keeps updating
  // while nothing accumulates, so the paused interval contributes zero
  // and nothing is banked on resume.
  if (_lastLoopWall >= 0 && state.phase === 'playing') {
    _playingWall += (now - _lastLoopWall) / 1000;
  }
  _lastLoopWall = now;

  if (state.phase === 'paused') {
    // Freeze the day clock: bank the current dayTime and drop the anchor.
    if (_dayAnchor >= 0) {
      _dayBase += (now - _dayAnchor) / 1000;
      _dayAnchor = -1;
    }
    return;
  }
  // Absolute anchor: dayTime is derived from wall time, never from a
  // capped per-frame step, so a frame gap of any length loses no time.
  if (_dayAnchor < 0) _dayAnchor = now;
  const prevDayTime = dayTime;
  dayTime = _dayBase + (now - _dayAnchor) / 1000;
  // Wall seconds since the last tick (blend only — the clock itself is
  // the absolute value above). Uncapped: after a long gap the season
  // blend simply arrives (k clamps at 1), which is correct.
  const step = Math.max(0, dayTime - prevDayTime);

  // --- season: target palette + slow blend toward it ---
  const targetIdx = seasonForYear(state.year);
  if (targetIdx !== _seasonIdx) _seasonIdx = targetIdx;
  const s = SEASONS[targetIdx];
  const k = Math.min(1, step * 0.6); // ~3 s to mostly arrive
  _cur.terrain.lerp(_c1.setHex(s.terrain), k);
  _cur.skyTop.lerp(_c1.setHex(s.skyTop), k);
  _cur.skyHor.lerp(_c1.setHex(s.skyHor), k);
  _cur.sun.lerp(_c1.setHex(s.sun), k);
  _cur.fog.lerp(_c1.setHex(s.fog), k);
  _cur.hemiSky.lerp(_c1.setHex(s.hemiSky), k);
  _cur.sunI += (s.sunI - _cur.sunI) * k;
  _cur.fogNear += (s.fogNear - _cur.fogNear) * k;
  _cur.fogFar += (s.fogFar - _cur.fogFar) * k;

  // --- day/night: t=0 sunrise (06:00), 0.25 noon, 0.5 sunset (18:00), 0.75 midnight ---
  const t = (dayTime % DAY_LENGTH) / DAY_LENGTH;
  const ang = t * Math.PI * 2;
  const sunY = Math.sin(ang) * 0.75; // -0.75..0.75 (sun elevation proxy)
  _env.sunDir.set(Math.cos(ang), sunY, 0.35).normalize();
  const dayF = clamp01(sunY * 2.0 + 0.12); // 0 = night, 1 = day
  const nightF = 1 - dayF;
  const duskF = sunY > 0 ? clamp01(1 - sunY * 4.5) : 0; // warm glow near the horizon
  const sunUp = sunY > -0.02;

  // Sun / moon light: day sun 2.4 * season factor, night MOONLIGHT
  // from the moon direction (see the disc block below, which sets
  // _env.sunDir to discDir at night). Round 20 night values:
  // moonlight 0.68 / hemi 0.58 / ambient 0.34 (round 18's
  // 0.95 / 0.80 / 0.50 over lifted colours rendered as daytime).
  // With the blue terrain tint + 0.09 emissive floor below, land
  // sits dark blue-teal; readability comes from the lifted sea,
  // coast foam and warm city lights, not from flooding the map.
  // Every line still hits its exact old day value at dayF = 1.
  // Round 21: moon 0.68 -> 0.84, hemi 0.58 -> 0.70, ambient
  // 0.34 -> 0.43 (round 19 was 0.95 / 0.80 / 0.50). Day values
  // at dayF = 1 are exact: sun 2.4*sunI, hemi 0.85, ambient 0.35.
  _env.sunIntensity = sunUp
    ? 0.84 + (2.4 * _cur.sunI - 0.84) * dayF
    : 0.84;
  _env.sunColor.copy(NIGHT.moon).lerp(_cur.sun, dayF);
  _env.hemiIntensity = 0.70 + (0.85 - 0.70) * dayF;
  _env.hemiSky.copy(NIGHT.hemiSky).lerp(_cur.hemiSky, dayF);
  _env.hemiGround.copy(NIGHT.hemiGround).lerp(DAY.hemiGround, dayF);
  _env.ambientIntensity = 0.43 - 0.08 * dayF; // night 0.43, day env 0.35 as before (sky.js floor lifts day)
  _env.ambientColor.copy(NIGHT.ambient).lerp(DAY.ambient, dayF);

  // Sky + fog: night palette -> season palette by dayF, then dusk warmth.
  _env.skyTop.copy(NIGHT.skyTop).lerp(_cur.skyTop, dayF);
  _env.skyHor.copy(NIGHT.skyHor).lerp(_cur.skyHor, dayF);
  _env.fogColor.copy(NIGHT.fog).lerp(_cur.fog, dayF);
  if (duskF > 0) {
    _env.skyTop.lerp(DUSK.skyTop, duskF * 0.6);
    _env.skyHor.lerp(DUSK.skyHor, duskF);
    _env.fogColor.lerp(DUSK.fog, duskF * 0.5);
  }
  // Sky-dome disc: sun by day, orange near the horizon, moon at night.
  if (sunUp) {
    _env.discDir.copy(_env.sunDir);
    _env.sunDiscColor.copy(SUN_DISC_DAY).lerp(_cur.sun, dayF * 0.5);
    if (duskF > 0) _env.sunDiscColor.lerp(DUSK.sunDisc, duskF);
  } else {
    // Round 14 — FLATTENED MOON PATH: the old discDir was the true
    // anti-sun direction, so the moon culminated at 65 deg elevation.
    // That is why it was (nearly) never seen: the default camera looks
    // down 38 deg (top of frame -15.6 deg — the frame contains no sky
    // above the horizon at all), the cinematic orbit's top of frame is
    // +1.2 deg, and ?shot=hk's is +12.8 deg, so the moon was in frame
    // only within ~1 s of moonrise/set (measured: hk 10% of the night,
    // cinematic ~1%, default/region/top 0% — node harness /tmp/r14).
    // A HIGHER moon would be worse for every one of these cameras, not
    // better. The path is flattened instead: same azimuth as before
    // (opposite the sun, rising east / setting west through the north),
    // but elevation peaks at 40 deg at midnight and is 0 at moonrise /
    // moonset, so the moon spends more of the night low (below the top
    // of frame for a low user orbit for 40% of the night, was 34%).
    // The moonlight directional follows discDir, so the light still
    // comes from the visible moon; midnight top-facing surfaces dim
    // only ~7% (sin 40 vs sin 65 deg — harness /tmp/r14), no intensity
    // compensation. The disc itself is also larger (sky.js: ~2.6 deg
    // radius, was ~1.8 deg). Stated plainly: the settled default view
    // still can never show the moon — that is geometric, not a bug.
    const np = clamp01((t - 0.5) / 0.5); // 0 at moonrise (sunset), 1 at moonset (sunrise)
    const moonEl = (40 * Math.PI / 180) * Math.sin(Math.PI * np); // peak 40 deg at midnight
    const mhLen = Math.hypot(_env.sunDir.x, _env.sunDir.z); // >= 0.35 (z is always 0.35), never 0
    const mhx = -_env.sunDir.x / mhLen;
    const mhz = -_env.sunDir.z / mhLen;
    _env.discDir.set(mhx * Math.cos(moonEl), Math.sin(moonEl), mhz * Math.cos(moonEl));
    _env.sunDiscColor.copy(NIGHT.moonDisc);
  }
  // Round 13 — moonlight direction: at night the directional light comes
  // from the moon (discDir), not from below the horizon (see the sun
  // block above). The switch happens at sunUp=false, when the light is
  // at its night floor — no visible pop.
  if (!sunUp) _env.sunDir.copy(_env.discDir);
  _env.waterSunDir.copy(_env.discDir);
  _env.fogNear = _cur.fogNear;
  _env.fogFar = _cur.fogFar;
  _env.nightF = nightF;

  setEnvironment(_env);

  // --- terrain tint: season by day, blue moonlight tint at night ---
  // Round 5: season tint applied at half strength toward white (see
  // TERRAIN TINT STRENGTH above) — the full season colour would
  // crush the satellite texture's channels in linear space.
  // Round 20: that near-white tint is then lerped to NIGHT.terrain
  // by nightF, so the diffuse satellite itself goes blue-teal at
  // night (material.color multiplies the map; the emissive floor
  // below is NOT multiplied by it, hence lowering it separately).
  // At nightF = 0 this is exactly the old day tint.
  const terrain = getTerrainMesh();
  if (terrain) {
    terrain.material.color.copy(_cur.terrain).lerp(_WHITE, 0.55)
      .lerp(NIGHT.terrain, nightF);
    // Albedo floor (map.js): emissiveMap is the satellite texture
    // itself, so this lifts land/coast proportionally to their own
    // colour at any moon angle. Round 20: full-night floor
    // 0.20 -> 0.09 — at 0.20 the unlit emissive alone kept the
    // satellite at daytime brightness regardless of the lights.
    // Day stays 0.05. Guarded on emissiveMap existing so the
    // pre-load / failed-load terrain never glows flat.
    if (terrain.material.emissiveMap) {
      terrain.material.emissiveIntensity = 0.05 + nightF * 0.11; // round 21: full-night 0.09 -> 0.16 (round 19: 0.20); day 0.05
    }
  }
  // Round 22: dark-island emissive floor + coast rim in map.js's
  // terrain shader, gated by nightF there (0 by day). The global
  // emissiveIntensity above stays at the round-21 midpoint; only
  // dark texels on low land get the extra floor.
  setTerrainNightF(nightF);

  // --- city lights fade in with the night ---
  // Round 20: round 18's points (core 0.13 u / halo 0.34 u at
  // 0.07) were ~1 px cores at play distance — invisible against
  // the then-bright terrain. Against the darkened blue land they
  // now carry the night read: core 0.20 u at full opacity, halo
  // 0.48 u at 0.14, both warmer. Still points with a soft glow,
  // not the round-17 balls (0.45 / 1.6 u).
  if (_lightsCoreMat) _lightsCoreMat.opacity = nightF * 1.0;
  if (_lightsHaloMat) _lightsHaloMat.opacity = nightF * 0.38; // round 26: halo back up, core still carries the read

  // --- lit buildings (round 13): markers + light pools + window boost ---
  updateNightLights(nightF);

  // --- HUD cache --- (exact HH:MM when staged/frozen, else
  // nearest hour; see stampHudPhaseClock)
  _hud.seasonName = s.name;
  _hud.seasonIcon = s.icon;
  _hud.nightF = nightF;
  stampHudPhaseClock(t);
}

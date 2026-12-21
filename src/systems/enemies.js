import * as THREE from 'three';
import { scene, camera, renderer } from '../core/three-setup.js';
import { CONFIG, PRESENTATION } from '../core/config.js';
import { state } from '../core/state.js';
import { spawnBurst, spawnExplosion } from './effects.js';
import { destroySceneryNear } from './scenery.js';
import { isSeaAt, isOnMap, MAP_PLANE_SIZE, MAP_PLANE_DEPTH, MAP_OFFSET_X, MAP_OFFSET_Z } from '../world/map.js';
import { lightningFlash } from '../world/sky.js';
import { gameOver } from './ui.js';
import { playHitSound, playThunder, playSiren, playExplosionSound } from './audio.js';

export const enemies = [];

// Debug handle for live inspection (window.__enemies).
window.__enemies = enemies;

// Night lighting: _nightF is 0 by day, 1 at full night, driven every
// frame by sky.js setEnvironment() (the existing per-frame env fan-out
// — seasons.js owns the cycle, sky.js owns the lights, so the call
// lives there rather than adding a seasons -> enemies edge).
// updateEnemies reads it once per frame (nightRain / nightEmissive,
// below): lit cloud materials follow the moonlight through the lights
// with no colour scaling; only the small daytime emissive lift (to
// zero at full night) and the unlit rain points are scaled here.
// window.__typhoonNightF mirrors the value for live inspection.
let _nightF = 0;
export function setTyphoonNightF(f) {
  _nightF = Math.min(1, Math.max(0, f));
  window.__typhoonNightF = _nightF; // live inspection
}

const SPAWN_EDGE_MARGIN = 0.8;
const DESPAWN_MAP_MARGIN = 2.0;

function randomInRange(min, max) {
  return min + Math.random() * (max - min);
}

// Spawn at the SEA edges of the 432 x 270 region (centre 46.4, 29.7):
// east edge (open sea; the sea check filters out Taiwan, z ~-86..-2),
// south edge (open sea), and the west edge's only sea band (z 94..106,
// the South China Sea south-west of the Pearl River estuary mouth — the
// rest of the west edge is mainland, verified against the map mask).
// Travel to HK: east 9.7 s, south 6.1 s, west band ~7.2 s at base speed.
function getOceanSpawnPoint() {
  const halfW = MAP_PLANE_SIZE / 2;
  const halfD = MAP_PLANE_DEPTH / 2;
  const minX = MAP_OFFSET_X - halfW + SPAWN_EDGE_MARGIN;
  const maxX = MAP_OFFSET_X + halfW - SPAWN_EDGE_MARGIN;
  const minZ = MAP_OFFSET_Z - halfD + SPAWN_EDGE_MARGIN;
  const maxZ = MAP_OFFSET_Z + halfD - SPAWN_EDGE_MARGIN;

  for (let attempt = 0; attempt < 80; attempt++) {
    const side = Math.floor(Math.random() * 3);
    const point = side === 0
      ? { x: maxX, z: randomInRange(minZ, maxZ) } // east edge
      : side === 1
        ? { x: randomInRange(minX, maxX), z: maxZ } // south edge
        : { x: minX, z: randomInRange(94, 106) }; // west edge, estuary sea band
    if (isOnMap(point.x, point.z) && isSeaAt(point.x, point.z)) return point;
  }
  return { x: maxX, z: MAP_OFFSET_Z };
}

function isBeyondDespawnBounds(x, z) {
  const halfW = MAP_PLANE_SIZE / 2;
  const halfD = MAP_PLANE_DEPTH / 2;
  return x < MAP_OFFSET_X - halfW - DESPAWN_MAP_MARGIN ||
    x > MAP_OFFSET_X + halfW + DESPAWN_MAP_MARGIN ||
    z < MAP_OFFSET_Z - halfD - DESPAWN_MAP_MARGIN ||
    z > MAP_OFFSET_Z + halfD + DESPAWN_MAP_MARGIN;
}

// ROUND 6 — WALL-CLOCK GAME STEP (throttled-tab dwell): updateEnemies
// receives dt from game.js, which is clamped to 0.05 s/frame, while the
// year timer runs on WALL clock (waves.js). In a throttled cloud-browser
// tab (~0.5-5 fps) game-time then advances at 0.03-0.25x real time but
// years advance at full speed — one storm's 6-game-second pass across HK
// spans several game-YEARS in real time, which is the observed "storm
// sits over HK from Year 7 to Year 13" (the state machine itself is
// fine in game-time: median drain-zone dwell 6.1 s, see the dissolve
// comment in updateEnemies). The step below recovers the real elapsed
// time (re-anchored after gaps > 5 s so a pause/resume never banks a
// jump) and engages ONLY when the tab is actually throttled (wall gap >
// 0.06 s, i.e. below ~17 fps); at a normal 60 fps it returns dt
// unchanged, so full-rate play is bit-identical. It also ignores the
// 0.6 s post-kill slow-mo (game.js local, invisible here) — enemies move
// at full speed through it, a negligible 0.6 s per kill. towers.js has
// the same helper for the laser cooldown so fire rate keeps up with
// wall-paced movement.
//
// ROUND 7 — the recovery cap is now 5.0 s, not 1.0 s. The 1.0 s cap was
// the second half of the throttled-tab DPS collapse (see towers.js):
// at the verification browser's ~2 s/frame the year timer advances 2
// wall-seconds per frame while enemies only ever moved 1.0, so storms
// crawled at half wall pace relative to the spawn cadence AND the laser
// (capped at one shot per frame) fired at a quarter of its full-rate
// shots-per-year. The > 5 s re-anchor above is the real hitch guard —
// a tab restore never banks a jump — so the 1.0 cap only ever discarded
// real time in a sustained slow tab. A 2 s step moves a storm ~54
// units, which can jump clean over the <12 throughHK point trigger, so
// updateEnemies now also checks the movement SEGMENT against the
// 12-unit circle (see below); without it a storm oscillates on HK and
// drains for the full 25 s backstop (verified in /tmp/r7-sim.mjs:
// after-noseg variant, median dwell 26 s, game over year 6-7 with the
// laser killing 48-61% of storms).
let _lastEnemyWall = -1;
function gameStep(dt) {
  const now = performance.now();
  let wdt = -1;
  if (_lastEnemyWall >= 0) wdt = (now - _lastEnemyWall) / 1000;
  _lastEnemyWall = now;
  if (wdt < 0 || wdt > 5) return dt; // first frame / after pause: no catch-up
  if (wdt <= 0.06) return dt; // full-rate tab: use the game's dt exactly
  return Math.min(wdt * (state.timeScale || 1), 5.0); // throttled: recover real time
}

// Distance from the origin (HK centre) to the segment (x1,z1)->(x2,z2):
// the round-7 throughHK tunnelling guard (see gameStep above).
function segDistToOrigin(x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  let t = lenSq === 0 ? 0 : (-(x1 * dx + z1 * dz)) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cz = z1 + t * dz;
  return Math.hypot(cx, cz);
}

// ROUND 11 — time a movement segment spends inside a circle around the
// origin, for the segment drain (cover drain in updateEnemies below,
// proximity drain in game.js updateHSI). Returns { frac, meanProx }:
// frac is the fraction of the segment inside the circle of radius R
// (0..1), meanProx is the mean of max(0, 1 - r/R) over the inside
// portion (5-point sample). The two drains need different halves of
// this: the cover drain is flat per second in the zone, so it charges
// hp * rate * sdt * frac; the proximity drain falls off with distance,
// so it charges rate * dt * frac * meanProx. At full rate the segment
// is ~0.45 units, frac is 0/1 and meanProx is the endpoint factor, so
// both drains are unchanged there. Exported for game.js.
export function segCircleTimeIn(x1, z1, x2, z2, R) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const a = dx * dx + dz * dz;
  const r1sq = x1 * x1 + z1 * z1;
  if (a === 0) {
    if (r1sq >= R * R) return { frac: 0, meanProx: 0 };
    return { frac: 1, meanProx: Math.max(0, 1 - Math.sqrt(r1sq) / R) };
  }
  const b = 2 * (x1 * dx + z1 * dz);
  const c = r1sq - R * R;
  const disc = b * b - 4 * a * c;
  let u0;
  let u1;
  if (disc < 0) {
    // The segment never crosses the boundary: wholly inside or outside.
    if (r1sq >= R * R) return { frac: 0, meanProx: 0 };
    u0 = 0;
    u1 = 1;
  } else {
    const sq = Math.sqrt(disc);
    u0 = Math.max(0, (-b - sq) / (2 * a));
    u1 = Math.min(1, (-b + sq) / (2 * a));
    if (u0 > u1) return { frac: 0, meanProx: 0 };
  }
  let sum = 0;
  const N = 5;
  for (let k = 0; k < N; k++) {
    const u = u0 + (u1 - u0) * ((k + 0.5) / N);
    sum += Math.max(0, 1 - Math.hypot(x1 + u * dx, z1 + u * dz) / R);
  }
  return { frac: u1 - u0, meanProx: sum / N };
}

// ==================== TYPHOON VISUAL (rebuilt) ====================
// Soft satellite spiral cloud system. The previous build failed live
// as huge flat grey oval puffs/discs with hard ellipse edges and
// moire: its opaque instanced flattened spheres (2-5 u wide, ~0.25 u
// tall, depthWrite on) read as solid ellipses, the radial-gradient
// puff texture compounded the blob look, DoubleSide transparent
// decks double-blended to grey, and the storm was oversized
// (diameter 14-34 u, cloud top 1.2-2.4 u, eye 1.96-3.74 u).
// This rebuild removes every solid puff/disc primitive: the cloud is
// three feathered alpha layers (outer rainbands / mid bands / core
// with eyewall + clear eye) whose textures are generated per-pixel
// from value-noise fbm modulated by logarithmic spiral bands, so
// alpha dissolves gradually at the rim, in the band gaps and at the
// eyewall inner edge — there is no hard silhouette anywhere.
//
// SCALE CONTRACT (visual only — no gameplay number changes):
//   strength t = (hp / baseHpAtSpawn - 0.4) / 1.2, in [0,1] over the
//     existing 0.4x..1.6x spawn-HP variety.
//   Full-HP visual diameter  D0 = 10 + 14t        (10..24 u)
//   Full-HP cloud-top height H0 = 0.7 + 0.7t      (0.7..1.4 u above sea)
//   Full-HP eye diameter     E0 = 1.4 + 1.2t      (1.4..2.6 u,
//     i.e. eye/diameter 0.140 for the weakest storm, 0.108 for the
//     strongest — satellite-plausible, larger storms have relatively
//     smaller eyes)
//   As HP falls the diameter uses the SAME shrink factor as the old
//   visual/hit radius, f = 0.6 + 0.4*hpRatio, so D = D0*f; height
//   eases less, H = H0*(0.8 + 0.2*hpRatio); the eye collapses a
//   little faster than the shield, E = E0*(0.55 + 0.45*hpRatio).
// Gameplay radii are deliberately NOT derived from D: the root group
// keeps the exact old scale (spawnScale 3.3..8.7, shrinking by f) and
// hitRadius = rootScale * 1.8 (5.94..15.66 u at full HP), so the HSI
// cover-drain zone (CONFIG.islandRadius + hitRadius), scenery
// destruction, storm mood and laser segment acquisition are bit-for-bit
// what they were. D is now 0.77x..0.84x the hit diameter
// (2*hitRadius) at full HP — the feathered cirrus rim, rain curtain
// and shadow reach toward the gameplay edge while the dense cloud
// reads at satellite scale. The 45 u proximity-drain effect radius
// (CONFIG.hsiTyphoonEffectRadius) is unchanged. The visual child
// group counter-scales the root transform so the cloud system itself
// is built in normalised space: local radius 1 = D/2, local y 0..1 =
// sea level..cloud top. Root y stays 2.3 (the old group origin); the
// visual child offsets by -2.3/rootScale so local y=0 sits on the sea.
// The core layer is scaled per-frame (applyVisualScale) so its
// texture eye hole (radius EYE_HOLE_R of the core radius) lands
// exactly on E at every strength/HP, instead of a fixed-ratio eye.
//
// FORM: outer rainband deck (full diameter, lowest, slowest), mid
// band deck (0.80x, counter-phased texture), core deck (central
// overcast + bright eyewall + punched eye, fastest), a dark eye-well
// disc below the eyewall, a points rain curtain under the decks and
// a very soft shadow on the sea. Each deck is a polar-grid disc
// displaced by a cloud-top profile (eye depression, eyewall peak,
// dome falling to the rim) plus smoothed value-noise undulation, so
// the silhouette has real relief from oblique cameras without any
// cylinder wall, funnel, torus or solid puff. Differential rotation:
// outer 0.050, mid 0.090, core 0.150 rad/s (counterclockwise, +y) —
// in 8 s the core laps the outer bands by ~46 degrees and the layers
// visibly shear; rain swirl is likewise differential (inner laps
// outer). Each deck also bobs vertically by <=0.012 normalised units
// on its own phase (subtle undulation, no allocation per frame).
//
// LIGHTING: every cloud part is MeshLambertMaterial (map + bumpMap
// from the same texture, so sun/moon direction shades the band
// relief per-pixel) — at night the storm is moonlit grey with a
// directional light/shade split, exactly like the terrain, with no
// colour scaling. Emissive is only a small daytime lift
// (0.05..0.08) scaled by (1 - nightF) in updateEnemies, reaching
// zero at full night (window.__typhoonNightF / setTyphoonNightF API
// preserved). The rain PointsMaterial has no lit equivalent, so its
// colour is dimmed to 25% at full night, as before. Freeze tint
// (armMats colour swap) and the over-HK clarity fade are preserved.
// HP bars stay unlit UI, narrower/thinner than before so they read
// without dominating the smaller storm.
//
// TRANSPARENCY / MOIRE: FrontSide only (no back-face double-blend),
// depthWrite off on every storm part, fixed renderOrder
// shadow<outer<eye<rain<mid<core<HP bar, alphaTest 0.008 to discard
// the fully-feathered fringe instead of sorting it. Textures are
// power-of-two-friendly canvas textures with mipmaps,
// LinearMipmapLinear minification and anisotropy up to 8 (renderer
// max), and the fbm has no periodic high-frequency pattern to alias
// at region zoom.
//
// PERFORMANCE: shared geometries/textures/material templates; per
// storm only material clones (clarity fade / freeze tint) and one
// rain BufferGeometry are created, all disposed in removeEnemy via
// the shared sets below. Draw calls per storm: 6 cloud/rain/shadow
// + 2 HP bar = 8 at any quality (rain point count still scales).

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}
function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Seeded value noise + fbm, shared by the texture generator and the
// deck displacement. No periodic lattice pattern at texture scale:
// frequencies are low (2-5 cycles across the storm) with one fine
// octave only as low-amplitude grain.
function makeValueNoise(seed) {
  const rng = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = p[i]; p[i] = p[j]; p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  function noise2(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const h = (X, Y) => perm[(perm[X & 255] + Y) & 255] / 255;
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), u),
      lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
  }
  function fbm(x, y, octaves) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise2(x * freq, y * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  }
  return { noise2, fbm };
}

// Core texture eye-hole radius as a fraction of the core deck radius.
// applyVisualScale scales the core deck so this hole is exactly the
// contract eye diameter E.
const EYE_HOLE_R = 0.20;

// Cloud-top profiles in normalised units (local y, 1 = cloud top).
// Core: eye depression, eyewall peak at r~0.27 (just outside the
// eye hole), central-overcast dome falling to a soft rim; mesh y
// offset/scale in spawnEnemy place the peak at y=1. Band decks:
// a low dome only — they sit under the core.
function coreProfile(r) {
  const dome = 0.86 - 0.36 * smoothstep(0.30, 1.0, r);
  const eyewall = 0.12 * Math.exp(-Math.pow((r - 0.27) / 0.07, 2));
  const eyeDip = 0.42 * Math.exp(-Math.pow(r / 0.13, 2));
  return dome + eyewall - eyeDip;
}
function bandProfile(r) {
  return 0.52 - 0.24 * smoothstep(0.15, 1.0, r);
}

// Polar-grid disc in the XZ plane (radius 1), displaced by the given
// profile plus smoothed noise undulation, planar UVs for the spiral
// texture. Rings concentrate toward the eye. The rim vertices sit
// where texture alpha is already ~0, so the geometry edge is never
// visible as a silhouette.
const deckNoise = makeValueNoise(1710);
function createCloudDiscGeometry(rings, sectors, profile, noiseAmp, noiseFreq) {
  const positions = [];
  const uvs = [];
  const indices = [];
  positions.push(0, profile(0), 0);
  uvs.push(0.5, 0.5);
  for (let i = 1; i <= rings; i++) {
    const r = Math.pow(i / rings, 1.25);
    for (let j = 0; j < sectors; j++) {
      const phi = (j / sectors) * Math.PI * 2;
      const x = Math.cos(phi) * r;
      const z = Math.sin(phi) * r;
      let y = profile(r);
      y += noiseAmp * (deckNoise.fbm(x * noiseFreq + 5, z * noiseFreq - 5, 3) - 0.5) *
        smoothstep(0.05, 0.35, r);
      positions.push(x, y, z);
      uvs.push(0.5 + x / 2, 0.5 + z / 2);
    }
  }
  const ringStart = i => 1 + (i - 1) * sectors;
  for (let j = 0; j < sectors; j++) {
    indices.push(0, ringStart(1) + ((j + 1) % sectors), ringStart(1) + j);
  }
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < sectors; j++) {
      const a = ringStart(i) + j;
      const b = ringStart(i) + ((j + 1) % sectors);
      const c = ringStart(i + 1) + j;
      const d = ringStart(i + 1) + ((j + 1) % sectors);
      indices.push(a, d, c, a, b, d);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

// Procedural satellite spiral texture, generated per-pixel (no drawn
// puff circles — those were the hard-ellipse source). Map-polar
// angle phi = atan2(z, x) with x east / z south; canvas row maps to
// -z under flipY + planar UV, handled by z = -cy below. Spiral bands
// follow u = phi - twist*ln(r/0.14): constant-u curves are
// logarithmic spirals whose outer ends lag clockwise (increasing
// phi) behind the counterclockwise rotation, like a northern-
// hemisphere cyclone. Domain-warped fbm breaks the bands into
// irregular cloud streets with genuinely transparent gaps; alpha
// envelopes feather the rim, the band gaps and (core) the eyewall
// inner edge. Albedo only: blue-grey shaded gaps to near-white
// crests; scene lighting + bumpMap do the sun/moon shading.
function createSpiralTexture(size, kind, seed) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  const data = image.data;
  const noise = makeValueNoise(seed);
  const arms = kind === 'mid' ? 2 : 3;
  const twist = kind === 'core' ? 2.2 : 2.6;
  const phase = kind === 'mid' ? 1.7 : kind === 'core' ? 0.6 : 0.0;
  for (let py = 0; py < size; py++) {
    const cy = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const cx = ((px + 0.5) / size) * 2 - 1;
      const x = cx;
      const z = -cy;
      const r = Math.hypot(x, z);
      const idx = (py * size + px) * 4;
      if (r > 1) continue; // alpha 0 outside the disc
      const phi = Math.atan2(z, x);
      const warp = noise.fbm(x * 2.2 + seed * 0.01, z * 2.2 - seed * 0.01, 2) - 0.5;
      const detail = noise.fbm(x * 4.5 + 10, z * 4.5 - 7, 4);
      const fine = noise.noise2(x * 22 + 3, z * 22 - 3);
      const u = phi - twist * Math.log(Math.max(r, 0.06) / 0.14) + phase + warp * 1.6;
      const band = Math.pow(0.5 + 0.5 * Math.cos(arms * u), 1.5);
      const band2 = Math.pow(0.5 + 0.5 * Math.cos(5 * u + 1.3), 2.0);
      let alpha;
      let shade;
      if (kind === 'core') {
        const inner = smoothstep(EYE_HOLE_R - 0.015, EYE_HOLE_R + 0.055, r);
        const outerEnv = 1 - smoothstep(0.58, 1.0, r);
        const ring = Math.exp(-Math.pow((r - 0.27) / 0.075, 2));
        let cov = 0.62 + 0.38 * band + 0.18 * band2 + (detail - 0.5) * 0.55 +
          (1 - smoothstep(0.20, 0.55, r)) * 0.38;
        cov = Math.min(1.15, Math.max(0, cov));
        alpha = inner * outerEnv * smoothstep(0.18, 0.85, cov) * 0.98;
        // Uniform bright eyewall ring around the clear eye.
        alpha = Math.max(alpha, inner * ring * 0.97 * (0.8 + 0.2 * detail));
        shade = Math.min(1.12, Math.max(0,
          0.62 + 0.34 * cov + 0.30 * ring + (fine - 0.5) * 0.06));
      } else {
        // Inner envelope clears the eye region so band decks never
        // show through the core's eye hole.
        const inner = kind === 'mid' ? smoothstep(0.15, 0.36, r) : smoothstep(0.12, 0.36, r);
        const outerEnv = 1 - smoothstep(kind === 'mid' ? 0.64 : 0.60, 1.0, r);
        const cov = band * 0.85 + band2 * 0.25 + (detail - 0.5) * 0.75;
        alpha = inner * Math.pow(outerEnv, 0.75) * smoothstep(0.16, 0.88, cov) * 0.95;
        // Faint cirrus veil in the gaps, never a solid disc.
        alpha += inner * outerEnv * smoothstep(0.55, 0.95, detail) * 0.10;
        shade = Math.min(1.1, Math.max(0, 0.60 + 0.42 * cov + (fine - 0.5) * 0.06));
      }
      const t = clamp01(shade);
      data[idx] = 255 * lerp(0.40, 0.93, t);
      data[idx + 1] = 255 * lerp(0.48, 0.95, t);
      data[idx + 2] = 255 * lerp(0.62, 0.98, Math.min(1, t * 1.02));
      data[idx + 3] = 255 * clamp01(alpha);
    }
  }
  ctx.putImageData(image, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

const outerTexture = createSpiralTexture(640, 'outer', 1701);
const midTexture = createSpiralTexture(448, 'mid', 1702);
const coreTexture = createSpiralTexture(640, 'core', 1703);

// Dark eye well: radial gradient disc sitting below the eyewall.
// Centre is deep blue-grey, not black, and the rim feathers out
// under the eyewall so the eye edge is cloud-defined, not drawn.
function createEyeTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(18,34,52,1)');
  g.addColorStop(0.62, 'rgba(24,44,66,1)');
  g.addColorStop(0.88, 'rgba(40,62,88,0.92)');
  g.addColorStop(1, 'rgba(56,80,106,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}
const eyeTexture = createEyeTexture();

// Soft round sprite for rain points (square points read as confetti
// at the default camera).
function createRainSprite() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
const rainSprite = createRainSprite();

// Very soft storm shadow on the sea under the decks. Low opacity and
// a long feather: it grounds the storm without reading as a grey
// disc of its own.
function createStormShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 2, c, c, c);
  g.addColorStop(0, 'rgba(8,18,30,0.62)');
  g.addColorStop(0.45, 'rgba(8,18,30,0.38)');
  g.addColorStop(0.78, 'rgba(8,18,30,0.14)');
  g.addColorStop(1, 'rgba(8,18,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}
const stormShadowTexture = createStormShadowTexture();

// Shared geometries (normalised space, see scale contract above).
const bandGeom = createCloudDiscGeometry(30, 110, bandProfile, 0.05, 3.2);
const coreGeom = createCloudDiscGeometry(36, 128, coreProfile, 0.035, 4.0);
const eyeGeom = new THREE.CircleGeometry(1, 48);
const stormShadowGeom = new THREE.CircleGeometry(1, 56);
const hpBarBgGeom = new THREE.BoxGeometry(0.8, 0.035, 0.04);
const hpBarFillGeom = new THREE.BoxGeometry(0.76, 0.035, 0.035);

// Shared material templates; per-storm clones fade with clarity and
// take the freeze tint. FrontSide + depthWrite off + alphaTest on
// every cloud deck (see transparency note above). bumpMap reuses the
// albedo texture so band crests catch sun/moon directionally.
function cloudMaterial(map, color, emissiveIntensity, bumpScale) {
  return new THREE.MeshLambertMaterial({
    map, bumpMap: map, bumpScale, color,
    transparent: true, opacity: 1, alphaTest: 0.008,
    side: THREE.FrontSide, depthWrite: false,
    emissive: 0xe8eef5, emissiveIntensity
  });
}
const outerMatShared = cloudMaterial(outerTexture, 0xdfe7ef, 0.05, 0.7);
const midMatShared = cloudMaterial(midTexture, 0xe9eff5, 0.06, 0.8);
const coreMatShared = cloudMaterial(coreTexture, 0xffffff, 0.08, 0.9);
const eyeMatShared = new THREE.MeshLambertMaterial({
  map: eyeTexture, transparent: true, opacity: 0.96,
  side: THREE.FrontSide, depthWrite: false
});
const stormShadowMat = new THREE.MeshLambertMaterial({
  map: stormShadowTexture, transparent: true, opacity: 0.24,
  depthWrite: false, side: THREE.FrontSide
});
const hpBarBgMat = new THREE.MeshBasicMaterial({
  color: 0x1c2126, transparent: true, opacity: 0.82,
  depthTest: false, depthWrite: false
});

export const sharedEnemyGeoms = new Set([bandGeom, coreGeom, eyeGeom, stormShadowGeom, hpBarBgGeom, hpBarFillGeom]);
export const sharedEnemyMats = new Set([outerMatShared, midMatShared, coreMatShared, eyeMatShared, stormShadowMat, hpBarBgMat]);

// Apply the visual scale contract for the storm's current HP. Writes
// userData.visualDiameter / cloudTopHeight / eyeDiameter (world
// units) for the runtime bounds audit, and mirrors them on the enemy.
function applyVisualScale(e, hpRatio) {
  const t = e.strengthT;
  const diameter = (10 + 14 * t) * (0.6 + 0.4 * hpRatio);
  const cloudTop = (0.7 + 0.7 * t) * (0.8 + 0.2 * hpRatio);
  const eye = (1.4 + 1.2 * t) * (0.55 + 0.45 * hpRatio);
  const rootScale = e.mesh.scale.x;
  const v = e.visualGroup;
  v.scale.set((diameter / 2) / rootScale, cloudTop / rootScale, (diameter / 2) / rootScale);
  v.position.y = -2.3 / rootScale; // local y=0 on the sea (root y=2.3)
  const ud = e.mesh.userData;
  ud.visualDiameter = diameter;
  ud.cloudTopHeight = cloudTop;
  ud.eyeDiameter = eye;
  e.visualDiameter = diameter;
  e.cloudTopHeight = cloudTop;
  e.eyeDiameter = eye;
  // Shadow disc at fixed world height above the sea swell; local y
  // is in cloud-top units, world y = H * localY.
  if (ud.shadowDisc) ud.shadowDisc.position.y = 0.12 / cloudTop;
  // Eye well + core deck: normalised radius 1 = diameter/2, so the
  // eye radius in local units is eye/diameter. The well extends a
  // little under the eyewall; the core deck scales so its texture
  // eye hole (EYE_HOLE_R of core radius) is exactly the eye.
  if (ud.eyeWell) {
    const s = 1.18 * eye / diameter;
    ud.eyeWell.scale.set(s, s, 1);
  }
  if (ud.coreLayer) {
    const s = (eye / diameter) / EYE_HOLE_R;
    ud.coreLayer.scale.set(s, 0.92, s);
  }
}

// ==================== TYPHOON SPAWN ====================
export function spawnEnemy() {
  const { x, z } = getOceanSpawnPoint();

  const baseHp = CONFIG.enemyBaseHP + state.gameTime * CONFIG.enemyHpGrowthPerSec;
  const hp = Math.round(baseHp * (0.4 + Math.random() * 1.2)); // 40%-160% size variety
  const hpRatioSpawn = hp / baseHp;
  const strengthT = Math.min(1, Math.max(0, (hpRatioSpawn - 0.4) / 1.2));

  const typhoonGroup = new THREE.Group();
  typhoonGroup.name = 'asset-typhoon';
  typhoonGroup.position.set(x, 2.3, z);
  // Root scale is the OLD gameplay transform, unchanged: 1.5 + ratio*4.5
  // (3.3..8.7), shrinking toward 60% as HP falls. hitRadius derives
  // from it exactly as before; only the visual child (below) maps to
  // the diameter/height contract above.
  const initScale = 1.5 + hpRatioSpawn * 4.5;
  typhoonGroup.scale.setScalar(initScale);
  typhoonGroup.userData.hitRadius = initScale * 1.8;

  const visualGroup = new THREE.Group();
  visualGroup.name = 'typhoon-visual';
  typhoonGroup.add(visualGroup);

  const allTyphoonMats = [];
  const fadeMats = [];
  const layers = []; // { mesh, spin, baseY, bobPhase, bobAmp }
  const rng = mulberry32((Math.random() * 0xffffffff) >>> 0);
  const lowQ = state.quality === 'low';

  const cloneMat = (template, baseOpacity) => {
    const mat = template.clone();
    mat.opacity = baseOpacity;
    mat._bop = baseOpacity;
    allTyphoonMats.push(mat);
    fadeMats.push({ mat, base: baseOpacity });
    return mat;
  };
  const addLayer = (mesh, spin, bobAmp, renderOrder) => {
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    visualGroup.add(mesh);
    layers.push({
      mesh, spin, baseY: mesh.position.y,
      bobPhase: rng() * Math.PI * 2, bobAmp
    });
    return mesh;
  };

  // Very soft shadow on the sea (does not rotate), inset from the
  // cloud rim so it never defines the storm silhouette.
  const shadowMat = cloneMat(stormShadowMat, 0.24);
  const shadowDisc = new THREE.Mesh(stormShadowGeom, shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.scale.set(0.88, 0.88, 1);
  shadowDisc.renderOrder = 1;
  shadowDisc.frustumCulled = false;
  visualGroup.add(shadowDisc);
  typhoonGroup.userData.shadowDisc = shadowDisc;

  // Outer rainbands: full diameter, lowest deck, slowest rotation.
  // Random initial phase per storm so identical textures never align.
  const outerMat = cloneMat(outerMatShared, 0.92);
  const outerLayer = new THREE.Mesh(bandGeom, outerMat);
  outerLayer.rotation.y = rng() * Math.PI * 2;
  addLayer(outerLayer, 0.050, 0.008, 2);

  // Dark eye well below the eyewall (scaled in applyVisualScale).
  const eyeMat = cloneMat(eyeMatShared, 0.96);
  const eyeWell = new THREE.Mesh(eyeGeom, eyeMat);
  eyeWell.rotation.x = -Math.PI / 2;
  eyeWell.position.y = 0.34;
  eyeWell.renderOrder = 3;
  eyeWell.frustumCulled = false;
  visualGroup.add(eyeWell);
  typhoonGroup.userData.eyeWell = eyeWell;

  // Rain curtain: points falling + swirling under the decks.
  const rainCount = Math.round((lowQ ? PRESENTATION.rainPerStormLow : PRESENTATION.rainPerStormHigh) * 1.5);
  const rainPositions = new Float32Array(rainCount * 3);
  const rainData = [];
  for (let i = 0; i < rainCount; i++) {
    const angle = rng() * Math.PI * 2;
    const radius = 0.15 + 0.78 * Math.pow(rng(), 0.7);
    const top = 0.44 - 0.20 * radius;
    const y = 0.02 + rng() * top;
    rainPositions[i * 3] = Math.cos(angle) * radius;
    rainPositions[i * 3 + 1] = y;
    rainPositions[i * 3 + 2] = Math.sin(angle) * radius;
    rainData.push({
      angle, radius, top,
      speed: 2.4 + rng() * 2.6, // world u/s, converted in update
      swirl: 0.06 + 0.12 * (1 - radius) // inner rain laps outer
    });
  }
  const rainBufferGeom = new THREE.BufferGeometry();
  rainBufferGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 0xa9cbe8, size: 0.13, map: rainSprite, transparent: true,
    opacity: 0.48, depthWrite: false, sizeAttenuation: true
  });
  rainMat._bop = 0.48;
  allTyphoonMats.push(rainMat);
  fadeMats.push({ mat: rainMat, base: 0.48 });
  const rain = new THREE.Points(rainBufferGeom, rainMat);
  rain.renderOrder = 4;
  rain.frustumCulled = false;
  visualGroup.add(rain);

  // Mid bands: 0.80x deck with its own counter-phased texture,
  // turning faster than the outer bands (differential rotation).
  const midMat = cloneMat(midMatShared, 0.88);
  const midLayer = new THREE.Mesh(bandGeom, midMat);
  midLayer.scale.set(0.80, 0.85, 0.80);
  midLayer.position.y = 0.14;
  midLayer.rotation.y = rng() * Math.PI * 2;
  addLayer(midLayer, 0.090, 0.010, 5);

  // Core: central overcast + eyewall + clear eye, fastest rotation.
  // xz scale is set per-frame by applyVisualScale (exact eye size);
  // y scale/offset place the eyewall peak at local y=1 (cloud top).
  const coreMat = cloneMat(coreMatShared, 0.98);
  const coreLayer = new THREE.Mesh(coreGeom, coreMat);
  coreLayer.position.y = 0.10;
  coreLayer.rotation.y = rng() * Math.PI * 2;
  addLayer(coreLayer, 0.150, 0.006, 6);
  typhoonGroup.userData.coreLayer = coreLayer;

  const decks = layers.map(l => l.mesh);
  typhoonGroup.userData.decks = decks;
  typhoonGroup.userData.rain = rain;
  typhoonGroup.userData.rainData = rainData;
  typhoonGroup.userData.particles = [];
  typhoonGroup.userData.funnel = null;

  scene.add(typhoonGroup);

  const enemy = {
    mesh: typhoonGroup,
    visualGroup,
    strengthT,
    visualDiameter: 0,
    cloudTopHeight: 0,
    eyeDiameter: 0,
    eyewallMat: coreMat, // compat alias: eyewall is part of the core deck
    funnelMat: outerMat, // compat alias: the funnel is long gone
    armMats: [outerMat, midMat, coreMat], // freeze tint targets
    allTyphoonMats,
    fadeMats, // { mat, base } list, faded by e.clarity (below)
    clarity: 1, // 1 = full storm, lower = see-through over HK
    dissolving: false, // true once clearedHK — storm fades out
    decks,
    layers,
    spawnScale: initScale, // full-HP root scale; updateEnemies shrinks toward 60% of this as HP falls
    hpBar: null,
    x, z,
    prevX: x, // position before this frame's move (set in
    prevZ: z, // updateEnemies below) — towers.js uses the prev->current
    // segment for laser acquisition, so a storm that jumps over the
    // range circle between throttled frames still counts as engaged.
    hp,
    maxHp: hp,
    speed: CONFIG.enemyBaseSpeed * 0.7 + state.gameTime / 80,
    moveAngle: Math.atan2(-z, -x),
    isSlowed: 0,
    slowFactor: 0,
    repelX: 0,
    repelZ: 0,
    alive: true,
    passedHK: false,
    clearedHK: false,
    sirenPlayed: false,
    lightningTimer: 4 + Math.random() * 8,
    wobbleSpeed: 0.4 + Math.random() * 1.2,
    wobblePhase: Math.random() * Math.PI * 2,
    // Wobble amp 0.2..0.6 is a bounded heading OFFSET (see
    // updateEnemies), not a rate: the track still curves, but the
    // offset is zero-mean around the homing heading, so the storm
    // weaves around the direct line to HK instead of wandering off it.
    wobbleAmp: 0.2 + Math.random() * 0.4,
    age: 0, // seconds since spawn; drives the wobble phase (not gameTime,
    // so the offset is zero-mean from the storm's own spawn, not biased
    // by the global clock phase at spawn)
    throughHK: false, // set once the storm closes to <12 units: from there
    // the heading is frozen so it flies straight through HK and out the
    // far side (a homing heading flips 180 deg at the origin and the
    // storm would U-turn and oscillate on the centre, draining forever)
    inDrainSecs: 0 // game-seconds spent draining over HK (backstop
    // in updateEnemies: a storm may drain for at most 25 s, whatever stalls it)
  };
  for (const am of enemy.armMats) am.userData.baseHex = am.color.getHex();
  applyVisualScale(enemy, 1);

  // Health bar — billboarded to camera, always readable, above the
  // cloud top and never wider than the storm: width is 28% of the
  // visual diameter clamped to 2.6..5.6 u (bar geometry is 0.8 wide),
  // thin enough not to dominate the smaller storm.
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(x, enemy.cloudTopHeight + 0.45, z);
  hpBarGroup.scale.setScalar(Math.min(5.6, Math.max(2.6, enemy.visualDiameter * 0.28)) / 0.8);
  hpBarGroup.renderOrder = 10;
  const hpBg = new THREE.Mesh(hpBarBgGeom, hpBarBgMat);
  hpBg.renderOrder = 10;
  hpBarGroup.add(hpBg);
  const hpFill = new THREE.Mesh(hpBarFillGeom, new THREE.MeshBasicMaterial({ color: 0x66bb6a, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }));
  hpFill.position.z = 0.01;
  hpFill.renderOrder = 11;
  hpBarGroup.add(hpFill);
  hpBarGroup.quaternion.copy(camera.quaternion);
  scene.add(hpBarGroup);
  enemy.hpBar = { group: hpBarGroup, bg: hpBg, fill: hpFill };

  enemies.push(enemy);
  state.enemyCount++;
}

// ROUND 8 — danger-vignette envelope state (see the danger block at the
// end of updateEnemies): wall-clock timestamps for the JS-driven flash.
// _dangerFlashUntil is the end of the current 2.5 s strong hold;
// _dangerLastFlashStart throttles re-fires to at most one per 8 s during
// a continuous siege; _dangerWasOver tracks the hide -> show edge.
let _dangerFlashUntil = 0;
let _dangerLastFlashStart = -Infinity;
let _dangerWasOver = false;

export function updateEnemies(dt) {
  // ROUND 6: sdt is the gameplay step — the wall-clock gameStep when the
  // tab is throttled, dt itself at full rate (see gameStep above).
  // Everything that moves the game (heading, speed, regen/decay, drain,
  // clarity, lightning) uses sdt; pure visuals (layer spin, rain)
  // keep dt.
  const sdt = gameStep(dt);
  // Night factors (setTyphoonNightF above): lit cloud parts need NO
  // colour scaling — they follow the moonlight like everything else.
  // What remains is the small daytime emissive lift on the cloud
  // decks, scaled to zero at full night, and the rain
  // PointsMaterial, which has no lit equivalent — its colour is
  // dimmed to 25% at full night. Computed once per frame.
  const nightRain = 1 - 0.75 * _nightF;
  const nightEmissive = 1 - _nightF;
  let minDistToHK = Infinity;
  let maxHitR = 0;
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (!e.alive) continue;
    if (e.mesh.userData.hitRadius > maxHitR) maxHitR = e.mesh.userData.hitRadius;

    // Repel — velocity set each frame by tower, decays smoothly out of range
    if (e.repelX !== 0 || e.repelZ !== 0) {
      e.mesh.position.x += e.repelX * sdt;
      e.mesh.position.z += e.repelZ * sdt;
      e.repelX *= 0.95;
      e.repelZ *= 0.95;
      if (Math.abs(e.repelX) < 0.001) e.repelX = 0;
      if (Math.abs(e.repelZ) < 0.001) e.repelZ = 0;
    }

    // --- Heading: home on HK every frame (ROUND 4 ROOT CAUSE) ---
    // The old code integrated the wobble as a heading RATE:
    //   moveAngle += sin(gameTime * wobbleSpeed + phase) * wobbleAmp * dt
    // Integrating a sinusoid of the GLOBAL clock gives each storm a random
    // CONSTANT heading bias (amp/w) * cos(phase at spawn) — median 0.29 rad,
    // p90 0.73 rad, max 1.5 rad — on top of the HK heading. At a 200-260
    // unit spawn range that is a 40-150 unit miss: lifecycle sim (real
    // spawn/update code, years 1-5) showed median closest approach 41-58
    // units, only 11% of storms ever reaching the centre, ~97% exiting the
    // far map edge after grazing the drain zone. The drain they did cause
    // was outpaced by the +150/s passive HSI income, so HSI rose
    // monotonically and no storm was ever seen to hit HK.
    // The fix: the heading is RECOMPUTED from the current position every
    // frame (atan2 toward the origin), and the wobble is a zero-mean
    // heading OFFSET on top of it — sin(age * wobbleSpeed + phase) * amp,
    // driven by the storm's own age, so the track still curves but its mean
    // path goes through HK. The weave fades inside 50 units so the final
    // run is straight at the centre. Once the storm closes to <12 units the
    // heading freezes (throughHK): a homing heading flips 180 deg at the
    // origin, and without the freeze the storm would U-turn and oscillate
    // on the centre, draining HSI forever, instead of flying through and
    // out the far side. A storm that only grazes the drain zone and leaves
    // it (clearedHK) steers straight outward instead of homing back in.
    e.age += sdt;
    const distNow = Math.hypot(e.x, e.z);
    if (!e.throughHK && distNow < 12) e.throughHK = true;
    if (!e.throughHK) {
      const desired = e.clearedHK ? Math.atan2(e.z, e.x) : Math.atan2(-e.z, -e.x);
      const weave = e.clearedHK ? 0
        : Math.sin(e.age * e.wobbleSpeed + e.wobblePhase) * e.wobbleAmp * Math.min(1, distNow / 50);
      e.moveAngle = desired + weave;
    }

    let spd = e.speed * sdt;
    // ROUND 5: a SPENT storm (clearedHK — it has left the drain zone, so
    // the HSI drain (gated on clearedHK in the drain block below) has
    // already stopped) leaves twice as fast. This only shortens the time
    // a giant cloud sits near HK after its pass; drain, HP and kill
    // rewards are untouched.
    if (e.clearedHK) spd *= 2;
    const slowed = e.isSlowed > 0;
    if (slowed) {
      spd *= (1 - e.slowFactor);
      e.isSlowed -= sdt;
    }

    const moveX = Math.cos(e.moveAngle);
    const moveZ = Math.sin(e.moveAngle);

    // Slowed tint on the cloud decks (freeze tower). No night
    // dimming here: these are lit materials, and their emissive lift
    // is scaled to zero at full night in the fadeMats loop below.
    if (slowed) {
      for (const am of e.armMats) am.color.setHex(0xb3e5fc);
    } else {
      for (const am of e.armMats) am.color.setHex(am.userData.baseHex ?? 0xffffff);
    }

    // ROUND 7: position before the move, for the segment throughHK guard below.
    // ROUND 10: also stored on the enemy (prevX/prevZ) — towers.js
    // acquireLaserTarget tests this same segment against the laser's
    // range circle (see there), so the values must be written before
    // the move, not just kept in locals.
    const prevX = e.x;
    const prevZ = e.z;
    e.prevX = prevX;
    e.prevZ = prevZ;
    e.mesh.position.x += moveX * spd;
    e.mesh.position.z += moveZ * spd;
    e.x = e.mesh.position.x;
    e.z = e.mesh.position.z;

    // ROUND 7 — SEGMENT throughHK GUARD: the point check above (distNow
    // < 12, before the move) can be jumped clean over when one frame
    // moves the storm ~54 units (2 s/frame x 27 u/s, now that gameStep
    // recovers the full wall gap). If the storm's movement segment passed
    // within 12 units of the centre, it crossed HK — freeze the heading
    // so it flies straight through instead of U-turning and oscillating
    // on the centre, draining HSI until the 25 s backstop.
    if (!e.throughHK && segDistToOrigin(prevX, prevZ, e.x, e.z) < 12) {
      e.throughHK = true;
    }

    const distToCenter = Math.sqrt(e.x * e.x + e.z * e.z);
    if (distToCenter < minDistToHK) minDistToHK = distToCenter;

    // Destroy decorative scenery this typhoon touches
    const hitR = e.mesh.userData.hitRadius || 1.8;
    destroySceneryNear(e.x, e.z, hitR);

    // Sea regen / land decay — typhoons recharge over sea, decay over land.
    // ROUND 3: decay was (12 + hpRatio*15) * hpScale, i.e. 12-27% of max HP
    // per second over land at ANY era — a 4 s land crossing (Pearl River
    // delta, Taiwan, the HK hills) cost 48-100% of the storm, so storms
    // dissolved before reaching HK and HSI ballooned. Decay is now
    // (4 + hpRatio*6) * hpScale, ~2-5%/s: a land crossing hurts but a storm
    // with 3x the HP (CONFIG.enemyBaseHP 300) survives it and reaches HK.
    const hpScale = 1 + state.gameTime * 0.04;
    if (isOnMap(e.x, e.z) && isSeaAt(e.x, e.z)) {
      const regenPerSec = (2 + Math.random() * 3) * hpScale;
      e.hp = Math.min(e.maxHp, e.hp + regenPerSec * sdt);
    } else {
      const decayPerSec = (4 + (e.hp / e.maxHp) * 6) * hpScale;
      e.hp -= decayPerSec * sdt;
      if (e.hp <= 0) {
        spawnBurst(e.x, 2.5, e.z, 0x4fc3f7, 8);
        removeEnemy(i);
        continue;
      }
    }

    // Size follows HP — root scale only down to 60% of spawn (the
    // round-4 rule, unchanged, so hitRadius and every gameplay radius
    // derived from it are identical to before). The visual child then
    // maps strength + HP to the diameter/height/eye contract
    // (applyVisualScale): diameter shrinks by the same 0.6..1 factor,
    // so a beaten-down storm stays in its size class while alive.
    const hpRatio = Math.max(0, e.hp / e.maxHp);
    const newScale = e.spawnScale * (0.6 + 0.4 * hpRatio);
    if (e.mesh.scale.x !== newScale) {
      e.mesh.scale.setScalar(newScale);
      e.mesh.userData.hitRadius = newScale * 1.8;
    }
    applyVisualScale(e, hpRatio);

    // HP bar — billboarded, just above the cloud top, width 28% of the
    // visual diameter clamped to 2.6..5.6 u (never wider than the
    // storm; bar geometry is 0.8 wide).
    e.hpBar.group.position.set(e.x, e.cloudTopHeight + 0.45, e.z);
    e.hpBar.group.scale.setScalar(Math.min(5.6, Math.max(2.6, e.visualDiameter * 0.28)) / 0.8);
    e.hpBar.group.quaternion.copy(camera.quaternion);
    e.hpBar.fill.scale.x = Math.max(0.01, hpRatio);
    e.hpBar.fill.position.x = -0.38 * (1 - hpRatio);
    const hpColor = hpRatio > 0.5 ? 0x66bb6a : (hpRatio > 0.25 ? 0xffa726 : 0xef5350);
    e.hpBar.fill.material.color.setHex(hpColor);

    // HSI drain while the typhoon covers HK. The trigger is the HK danger
    // radius PLUS the storm's own hit radius: a 14-unit storm starts
    // draining HSI when its leading edge reaches the HK zone, not only
    // when its centre arrives. (hitRadius was just rescaled with HP above.)
    // ROUND 11 — SEGMENT cover drain (the same throttled-sampling
    // artefact as the round-10 laser fix, same pattern): the old code
    // charged hp * rate * sdt whenever the frame-END position was in
    // the zone. In a throttled tab a storm jumps ~108 units/frame, so
    // it could cross most of the zone between sampled positions and
    // drain for only 1 frame instead of ~6 s — and the 45-unit
    // proximity drain in game.js could be jumped over entirely (sim:
    // only 34% of throttled storms ever sampled inside it, vs 100% at
    // full rate; per-storm drain ~255 vs ~350). The charge is now the
    // time the movement segment (prevX/prevZ -> x/z, recorded above)
    // actually spent inside the zone: frac * sdt. A storm that only
    // clips the edge drains for the clip; one that jumps the whole
    // zone still drains for its crossing. At full rate the segment is
    // ~0.45 units, frac is 0/1, so this is a no-op there (sim: full-rate
    // outcomes identical with the segment drain on or off). passedHK
    // is set on segment touch; clearedHK when the frame-end position
    // has left the zone, as before.
    const zoneR = CONFIG.islandRadius + e.mesh.userData.hitRadius;
    const zoneIn = segCircleTimeIn(prevX, prevZ, e.x, e.z, zoneR);
    if (zoneIn.frac > 0) {
      if (!e.passedHK) {
        e.passedHK = true;
        if (!e.sirenPlayed) {
          e.sirenPlayed = true;
          playSiren();
        }
      }
      if (!e.clearedHK && e.passedHK) {
        const hsiDrain = e.hp * CONFIG.hsiDrainPerHp * sdt * zoneIn.frac;
        state.hsi -= hsiDrain;
        if (state.hsi <= 0) {
          state.hsi = 0;
          gameOver();
        }
      }
    }
    if (distToCenter >= zoneR && e.passedHK && !e.clearedHK) {
      e.clearedHK = true;
    }

    // ROUND 6 BACKSTOP — a storm may drain HK for at most 25 game-seconds.
    // The normal pass drains ~6 s; frozen ~12 s; frozen + repelled at the
    // clamped minimum 5 u/s ~19 s. Anything longer is a stall (the round-5
    // repel hover held a storm in the zone indefinitely — see towers.js),
    // so it stops draining and dissolves instead of sitting on HK forever.
    // This is a guard only: it never fires on any physically possible
    // slow pass, and the drain, HP and kill rewards are untouched.
    if (e.passedHK && !e.clearedHK) {
      e.inDrainSecs += sdt;
      if (e.inDrainSecs > 25) e.clearedHK = true;
    }

    // --- ROUND 5: over-HK translucency + post-crossing dissolve ---
    // ROUND-6 DIAGNOSIS (verified in the node harness, /tmp/r6-sim.mjs):
    // the state machine was never broken in game-time — median drain-zone
    // dwell is 6.1 s, clearedHK fires for ~90% of storms that enter the
    // zone, and storms dissolve ~2 s after clearing. The live "storm over
    // HK for 6 years" was three things stacking: (a) the CONVEYOR BELT —
    // spawn interval ~0.7 s vs ~6 s zone transit, so up to 11 storms are
    // in the zone at once and HK is covered ~75% of the time by SUCCESSIVE
    // storms, each at 0.55 clarity layering to opaque; (b) the THROTTLED
    // TAB — enemy movement runs on game.js's dt, clamped to 0.05 s/frame,
    // while years run on wall clock, so at ~0.5-5 fps one 6-game-second
    // pass spans several game-years in real time (fixed by gameStep
    // above); (c) the COUNTER — the HUD's "Typhoons dissipated" reads
    // state.enemiesKilled, which counts laser kills ONLY, so it showed 0
    // while dozens of storms dissolved normally (now counted in
    // removeEnemy as state.enemiesDissipated). The fixes here: a stronger
    // fade (0.55 -> 0.35 in the zone, 0.45 -> 0.30 past the centre) so
    // overlapping storms stay translucent, and the 25 s drain backstop
    // above. The drain itself (gated on clearedHK above), HP, damage and
    // kill rewards are untouched by this block.
    //   * Inside the drain zone the whole storm fades to 0.35 clarity, so
    //     the island shows through it while it drains (visual only).
    //   * Once the centre has passed HK (throughHK) it fades to 0.30.
    //   * Once it has cleared the zone (drain over) it dissolves to 0
    //     and despawns instead of drifting on at full size.
    if (e.clearedHK && !e.dissolving) e.dissolving = true;
    const overHK = distToCenter < CONFIG.islandRadius + e.mesh.userData.hitRadius;
    let clarityTarget = 1;
    if (e.dissolving) clarityTarget = 0;
    else if (e.throughHK) clarityTarget = 0.30;
    else if (overHK) clarityTarget = 0.35;
    e.clarity += (clarityTarget - e.clarity) * Math.min(1, sdt * 1.5);
    for (const f of e.fadeMats) {
      f.mat.opacity = f.base * e.clarity;
      // Night (see setTyphoonNightF): lit fadeMats follow the
      // moonlight and need no colour scaling — scaling them would
      // double-dim (lights AND colour). Only two things scale here:
      // (a) the rain PointsMaterial, dimmed by nightRain; (b) the
      // daytime emissive lift on the cloud decks, scaled
      // to zero at full night. The emissive base is captured lazily on
      // the first frame (emissive is set once at spawn and never
      // mutated elsewhere), so the per-frame write is idempotent at
      // any nightF. baseColor is only read for the rain points.
      if (f.baseColor === undefined) {
        f.baseColor = f.mat.color ? f.mat.color.clone() : null;
        f.baseEmissive = f.mat.emissiveIntensity !== undefined ? f.mat.emissiveIntensity : 0;
        f.baseEmissiveHex = f.mat.emissive ? f.mat.emissive.getHex() : 0;
      }
      if (f.mat.isPointsMaterial && f.baseColor) {
        f.mat.color.copy(f.baseColor).multiplyScalar(nightRain);
      } else if (f.mat.emissive && f.baseEmissiveHex !== 0) {
        f.mat.emissiveIntensity = f.baseEmissive * nightEmissive;
      }
    }
    e.hpBar.group.visible = e.clarity > 0.05;
    if (e.dissolving && e.clarity < 0.03) {
      removeEnemy(i);
      continue;
    }

    // --- Storm animation ---
    // Differential rotation: each deck turns counterclockwise
    // (positive rotation.y) at its own rate — core/eyewall fastest
    // (0.150 rad/s), mid bands 0.090, outer rainbands 0.050 — plus a
    // subtle vertical undulation per deck, so rotation and inter-
    // layer shear are clearly visible over a 6-10 s clip without
    // Catherine-wheel spin. The
    // root group itself no longer rotates. Opacity/emissive for every
    // layer material is driven by the fadeMats loop above (clarity +
    // night), so nothing here touches material state.
    const spinScale = slowed ? 0.5 : 1;
    for (const layer of e.layers) {
      layer.mesh.rotation.y += dt * layer.spin * spinScale;
      layer.mesh.position.y = layer.baseY +
        Math.sin(state.gameTime * 0.45 + layer.bobPhase + e.wobblePhase) * layer.bobAmp;
    }
    // Rain curtain: fall + swirl, recycled in place (no allocation).
    // Local y is in cloud-top units, so world fall speed is divided
    // by the current cloud-top height; swirl is differential (inner
    // rain laps outer) and matches the layers' rotation direction.
    const rain = e.mesh.userData.rain;
    const rainData = e.mesh.userData.rainData;
    if (rain && rainData) {
      const pos = rain.geometry.attributes.position;
      const arr = pos.array;
      const fallScale = dt / Math.max(0.5, e.cloudTopHeight);
      for (let k = 0; k < rainData.length; k++) {
        const rd = rainData[k];
        let y = arr[k * 3 + 1] - rd.speed * fallScale;
        if (y < 0.02) y = rd.top;
        rd.angle += dt * rd.swirl * spinScale;
        arr[k * 3] = Math.cos(rd.angle) * rd.radius;
        arr[k * 3 + 1] = y;
        arr[k * 3 + 2] = Math.sin(rd.angle) * rd.radius;
      }
      pos.needsUpdate = true;
    }

    // --- Lightning: occasional flash + delayed thunder ---
    e.lightningTimer -= sdt;
    if (e.lightningTimer <= 0) {
      e.lightningTimer = (state.quality === 'low' ? 9 : 5) + Math.random() * 9;
      lightningFlash(1.2 + Math.random());
      const flashEl = document.getElementById('flashOverlay');
      if (flashEl) {
        flashEl.classList.remove('active');
        void flashEl.offsetWidth;
        flashEl.classList.add('active');
      }
      const distToCam = Math.hypot(e.x - camera.position.x, e.z - camera.position.z);
      playThunder(Math.min(1.2, distToCam * 0.03), Math.max(0.15, 0.6 - distToCam * 0.012));
    }

    if (isBeyondDespawnBounds(e.x, e.z)) {
      removeEnemy(i);
      continue;
    }
  }

  // Storm mood: darkens as typhoons approach / multiply (lerped in game.js).
  // The approach radius grows with the biggest live storm: a large storm
  // darkens the sky when its edge nears HK, not only when its centre does.
  const count = enemies.length;
  let mood = 0;
  if (count > 0) {
    const moodR = 14 + maxHitR;
    mood = Math.min(1, 0.2 + count * 0.07 + (minDistToHK < moodR ? (moodR - minDistToHK) / moodR * 0.55 : 0));
  }
  state._stormMoodTarget = mood;

  // HK danger overlay — red border flash when typhoon covers HK.
  // ROUND 8: the envelope is driven HERE, by the game's own update loop
  // on wall-clock time — NOT by a one-shot CSS animation (rounds 5-7).
  // The old mechanism (style.css `dangerSettle`: opacity 1 for 2 s, then
  // 0.22 `forwards`) could only restart on a hide -> show cycle, and the
  // conveyor keeps HK covered ~97% of a 12-min session (spawns ~1.1 s
  // apart vs ~6.4 s zone transit), so a coverage gap — the only restart
  // — occurs ~once per game: the strong edge existed for 2 s ONCE per
  // game (~17 s in) and the overlay then sat at 0.22 x 0.50 x 0.5-0.85
  // = 0.06-0.09 effective red, invisible in screenshots (node harness
  // /tmp/vig-sim.mjs, real constants; at 2 s/frame exactly ONE sampled
  // frame per game could ever show it). So the loop below re-fires the
  // strong state on every fresh arrival episode AND at most every 8 s
  // while a siege continues, and holds it 2.5 s — longer than one 2 s
  // frame interval, so >=1 sampled frame always lands inside the hold.
  // The class at frame time IS the state: nothing for a throttled
  // renderer to skip, and the flash state is steady (no pulse) so every
  // screenshot inside the window sees the same full-strength edge.
  // Step-down is kept: after the hold the class drops to 'settled'
  // (faint shimmer) until the next re-fire. No reset export is needed:
  // the first post-restart arrival is >=17 s after startGame (10 s
  // waveInitDelay + ~7-10 s travel), so the 8 s re-fire throttle has
  // always expired by then and a fresh flash fires.
  const dangerEl = document.getElementById('dangerOverlay');
  if (dangerEl) {
    const anyOverHK = enemies.some(e => e.alive && !e.clearedHK && e.passedHK);
    if (anyOverHK) {
      const now = performance.now();
      if (!_dangerWasOver || now - _dangerLastFlashStart > 8000) {
        _dangerFlashUntil = now + 2500;
        _dangerLastFlashStart = now;
      }
      const flashing = now < _dangerFlashUntil;
      dangerEl.className = (flashing ? 'flash' : 'settled') + (state.hsi < 1500 ? ' critical' : '');
      _dangerWasOver = true;
    } else {
      dangerEl.className = 'hidden';
      _dangerWasOver = false;
    }
  }
}

export function removeEnemy(index) {
  const e = enemies[index];
  if (!e) return;
  // ROUND 6: count every storm that leaves the board as "dissipated" —
  // laser kill, land decay, post-crossing dissolve, map-edge exit. The
  // HUD's "Typhoons dissipated" previously read state.enemiesKilled,
  // which only counts laser kills (damageEnemy below), so it showed 0
  // even while dozens of storms transited and dissolved normally.
  // (Reset in game.js startGame; the HUD lines in ui.js read this field —
  // see the round-6 integration spec.)
  state.enemiesDissipated = (state.enemiesDissipated || 0) + 1;
  scene.remove(e.mesh);
  e.mesh.traverse(child => {
    if (child.isInstancedMesh) child.dispose(); // instance buffers, if any
    if (child.material) {
      if (Array.isArray(child.material)) {
        child.material.forEach(m => { if (!sharedEnemyMats.has(m)) m.dispose(); });
      } else if (!sharedEnemyMats.has(child.material)) {
        child.material.dispose();
      }
    }
    if (child.geometry && !sharedEnemyGeoms.has(child.geometry)) child.geometry.dispose();
  });
  if (e.hpBar) {
    scene.remove(e.hpBar.group);
    if (e.hpBar.fill.material) e.hpBar.fill.material.dispose();
  }
  e.alive = false;
  state.enemyCount--;
  enemies.splice(index, 1);
}

export function damageEnemy(enemy, damage) {
  if (!enemy || !enemy.alive) return;
  enemy.hp -= damage;
  if (enemy.hp <= 0) {
    state.hsi += CONFIG.killRewardHSI;
    state.enemiesKilled++;
    // ROUND 7 — laser kills only: damageEnemy is called ONLY from
    // fireLaser (towers.js), never from freeze / repel / land decay /
    // post-crossing dissolve / map-edge exit, so this counts exactly the
    // storms the lasers destroyed. Read by the persistent HUD "Laser
    // kills" counter (ui.js) and the game-over / win stat strings.
    state.laserKills++;
    spawnExplosion(enemy.x, 2.5, enemy.z, 0xffab00);
    playExplosionSound();
    playHitSound();
    const idx = enemies.indexOf(enemy);
    if (idx !== -1) removeEnemy(idx);
  }
}

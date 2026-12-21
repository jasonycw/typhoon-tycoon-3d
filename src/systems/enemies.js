import * as THREE from 'three';
import { scene, camera } from '../core/three-setup.js';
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

// ==================== ROUND 16 TYPHOON VISUAL ====================
// Satellite-like spiral cloud system (audit sections 10-13), replacing
// the round 3-15 stack of ring decks, satellite planes, open cylinder
// walls, funnel tubes and torus bands that read as a brown transparent
// tower/disc ~20 u tall.
//
// SCALE CONTRACT (visual only — no gameplay number changes):
//   strength t = (hp / baseHpAtSpawn - 0.4) / 1.2, in [0,1] over the
//     existing 0.4x..1.6x spawn-HP variety.
//   Full-HP visual diameter  D0 = 14 + 20t        (14..34 u)
//   Full-HP cloud-top height H0 = 1.2 + 1.2t      (1.2..2.4 u above sea)
//   Full-HP eye diameter     E0 = D0 * (0.14 - 0.03t)  (1.96..3.74 u)
//   As HP falls the diameter uses the SAME shrink factor as the old
//   visual/hit radius, f = 0.6 + 0.4*hpRatio, so D = D0*f; height
//   eases less, H = H0*(0.8 + 0.2*hpRatio); the eye collapses a
//   little faster than the shield, E = E0*(0.55 + 0.45*hpRatio).
// Gameplay radii are deliberately NOT derived from D: the root group
// keeps the exact old scale (spawnScale 3.3..8.7, shrinking by f) and
// hitRadius = rootScale * 1.8 (5.94..15.66 u at full HP), so the HSI
// cover-drain zone (CONFIG.islandRadius + hitRadius), scenery
// destruction, storm mood and laser segment acquisition are bit-for-bit
// what they were. For reference D is 1.09x..1.18x the hit diameter
// (2*hitRadius) at full HP, and the 45 u proximity-drain effect radius
// (CONFIG.hsiTyphoonEffectRadius) is unchanged and much larger than
// either. The visual child group counter-scales the root transform so
// the cloud system itself is built in normalised space: local radius
// 1 = D/2, local y 0..1 = sea level..cloud top. Root y stays 2.3 (the
// old group origin); the visual child offsets by -2.3/rootScale so
// local y=0 sits on the sea.
//
// FORM: one displaced spiral cloud shield (polar-grid disc, alpha-
// shaped spiral bands with real gaps, bright eyewall, dark eye hole
// in the texture), a lower greyer rainband layer turning more slowly,
// flattened cloud puffs instanced along the spiral arms in two
// differentially-rotating layers (inner faster than outer) plus an
// eyewall puff ring, a dark eye-well disc below the eyewall, a points
// rain curtain under the shield, and a soft shadow disc on the sea.
// No cylinder wall, no funnel, no stacked hard rings/discs.
// Rotation rates are 0.065..0.20 rad/s by layer (periods 31..97 s):
// in an 8 s clip the shield turns ~46 degrees and the layers visibly
// shear past each other, without Catherine-wheel spin (the old group
// alone spun at 0.6 rad/s on top of deck spins up to 1.6 rad/s).
//
// LIGHTING (audit section 11): every cloud part is a lit material
// (Lambert shield/lower/eye/shadow, Standard puffs) so sun and
// moonlight shade it like the terrain; the texture albedo carries the
// white/grey banding and darker blue-grey gap shading, and the
// displaced shield normals give the moon-side/shaded-side split at
// night. Emissive is only a small daytime lift (0.10..0.22) scaled by
// (1 - nightF) in updateEnemies, reaching zero at full night
// (window.__typhoonNightF behaviour preserved via setTyphoonNightF).
// The rain PointsMaterial has no lit equivalent, so its colour is
// dimmed to 25% at full night, as before. HP bars stay unlit UI.
//
// PERFORMANCE: shared geometries/textures/material templates; per
// storm only material clones (for the over-HK clarity fade) and one
// rain BufferGeometry are created. Puffs are 3 InstancedMeshes.
// Draw calls per storm: 8 cloud/rain/shadow + 2 HP bar = 10, down
// from ~52 at high quality (5 decks + 3 faces + 26 puffs + funnel +
// inner funnel + 3 bands + eye + eyewall torus + eyewall wall + eye
// well + cloud wall + shadow + 4 arm tubes + rain + 2 HP bar).
// No per-frame allocation in the animation path.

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

// Spiral arm phases (map-polar angle, atan2(z,x), clockwise-positive
// seen from above with x east / z south). Arms wind outward with
// phi = phase + theta, r = ARM_R0 * exp(ARM_B * theta): the outer end
// lags clockwise behind the inner end, trailing the counterclockwise
// rotation (positive rotation.y) like a northern-hemisphere cyclone.
const ARM_PHASES = [0.2, 1.55, 2.9, 4.15, 5.45];
const ARM_R0 = 0.14;
const ARM_B = 0.32;

// Cloud-top profile in normalised units (local y, 1 = cloud top):
// dark eye depression, eyewall peak at r~0.17, central-overcast dome
// falling to the rainband rim.
function cloudProfile(r) {
  const dome = 0.89 - 0.44 * smoothstep(0.18, 1.0, r);
  const eyewall = 0.10 * Math.exp(-Math.pow((r - 0.17) / 0.06, 2));
  const eyeDip = 0.36 * Math.exp(-Math.pow(r / 0.09, 2));
  return dome + eyewall - eyeDip;
}
function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Polar-grid disc in the XZ plane (radius 1), displaced by the cloud
// profile plus a spiral ridge and gentle noise, with planar UVs for
// the spiral texture. Rings concentrate toward the eye.
function createCloudDiscGeometry(rings, sectors, heightScale, ridgeAmp) {
  const positions = [];
  const uvs = [];
  const indices = [];
  // Centre vertex.
  positions.push(0, cloudProfile(0) * heightScale, 0);
  uvs.push(0.5, 0.5);
  for (let i = 1; i <= rings; i++) {
    const r = Math.pow(i / rings, 1.3);
    for (let j = 0; j < sectors; j++) {
      const phi = (j / sectors) * Math.PI * 2;
      const x = Math.cos(phi) * r;
      const z = Math.sin(phi) * r;
      let y = cloudProfile(r);
      // Spiral ridge aligned with the texture/puff arms (phase of the
      // 5-arm pattern), fading in outside the central overcast.
      const ridgePhase = 5 * (phi - Math.log(Math.max(r, ARM_R0) / ARM_R0) / ARM_B);
      y += ridgeAmp * Math.sin(ridgePhase) *
        smoothstep(0.16, 0.45, r) * (1 - 0.5 * smoothstep(0.85, 1.0, r));
      y += 0.012 * Math.sin(11 * x + 7 * z) * Math.sin(9 * z - 13 * x);
      positions.push(x, y * heightScale, z);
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

// Procedural satellite spiral texture. Canvas angle is the mirror of
// map-polar angle (flipY + planar UV, see createCloudDiscGeometry),
// so arms are drawn at angle = -(phase + theta) to land on the same
// world spiral as the puff instances. Albedo only: white/grey bands,
// blue-grey shaded gaps, transparent gaps between bands; scene
// lighting does the sun/moon shading.
function createSpiralTexture(size, opts) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const rng = mulberry32(opts.seed);
  ctx.clearRect(0, 0, size, size);

  const puff = (x, y, rad, rgb, alpha) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(0.65, `rgba(${rgb},${alpha * 0.55})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  };

  // Faint cirrus wash so gaps are veiled, not hard cut-outs.
  const wash = ctx.createRadialGradient(c, c, size * 0.05, c, c, c);
  wash.addColorStop(0, `rgba(232,238,244,${opts.wash})`);
  wash.addColorStop(0.7, `rgba(222,230,238,${opts.wash * 0.5})`);
  wash.addColorStop(1, 'rgba(222,230,238,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, size, size);

  // Shaded gap spirals between the bands (blue-grey, under everything).
  if (opts.gaps) {
    ctx.lineCap = 'round';
    for (let a = 0; a < ARM_PHASES.length; a++) {
      const phase = ARM_PHASES[a] + Math.PI / ARM_PHASES.length;
      for (let s = 0; s < 56; s++) {
        const theta = (s / 56) * 5.6;
        const r = ARM_R0 * Math.exp(ARM_B * theta);
        if (r > 0.92) break;
        const ang = -(phase + theta);
        const x = c + Math.cos(ang) * r * c;
        const y = c + Math.sin(ang) * r * c;
        const fade = (1 - smoothstep(0.55, 0.92, r)) * smoothstep(0.16, 0.3, r);
        puff(x, y, size * (0.035 + 0.05 * r), '86,104,128', 0.16 * fade);
      }
    }
  }

  // Central dense overcast (main shield only): mottled puffs out to
  // r~0.42, leaving the eye to be punched below.
  if (opts.central > 0) {
    const n = Math.round(300 * opts.central);
    for (let i = 0; i < n; i++) {
      const r = 0.10 + 0.34 * Math.sqrt(rng());
      const ang = rng() * Math.PI * 2;
      const x = c + Math.cos(ang) * r * c;
      const y = c + Math.sin(ang) * r * c;
      const rad = size * (0.022 + rng() * 0.038);
      const shade = rng();
      const rgb = shade < 0.55 ? '255,255,255' : shade < 0.85 ? '238,243,247' : '205,216,228';
      puff(x, y, rad, rgb, 0.16 + rng() * 0.16);
    }
  }

  // Spiral rainbands: soft puffs along each arm, with breaks so the
  // bands read as separated cloud streets, not solid spokes. A slate
  // shadow copy offset down-sun gives each band a shaded edge.
  for (let a = 0; a < ARM_PHASES.length; a++) {
    const phase = ARM_PHASES[a] + opts.phaseShift;
    const strength = opts.armStrength[a % opts.armStrength.length];
    for (let s = 0; s <= 90; s++) {
      const theta = (s / 90) * 6.0;
      const r = ARM_R0 * Math.exp(ARM_B * theta);
      if (r > 0.99) break;
      // Band breaks: periodic + random skips, more frequent outside.
      if (Math.sin(theta * 2.3 + a * 2.1) > 0.86) continue;
      if (rng() < 0.10 + 0.18 * r) continue;
      const ang = -(phase + theta) + (rng() - 0.5) * 0.10;
      const rr = r * (0.94 + rng() * 0.12);
      const x = c + Math.cos(ang) * rr * c;
      const y = c + Math.sin(ang) * rr * c;
      const rad = size * (0.020 + 0.052 * r) * (0.75 + rng() * 0.6);
      const envelope = Math.sin(Math.PI * Math.min(1, 0.12 + theta / 6.4));
      const alpha = opts.bandAlpha * strength * (0.35 + 0.65 * envelope);
      puff(x + size * 0.008, y + size * 0.011, rad * 1.05, '110,128,150', alpha * 0.35);
      const shade = rng();
      const rgb = shade < 0.5 ? opts.bright : shade < 0.85 ? opts.mid : opts.grey;
      puff(x, y, rad, rgb, alpha * (0.55 + rng() * 0.45));
    }
  }

  if (opts.eyewall) {
    // Bright eyewall ring around the eye hole.
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = size * 0.045;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.086, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = size * 0.026;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.082, 0, Math.PI * 2);
    ctx.stroke();
    // Mottled eyewall puffs so the ring is cloud, not a drawn circle.
    for (let i = 0; i < 90; i++) {
      const ang = rng() * Math.PI * 2;
      const r = 0.082 + (rng() - 0.5) * 0.035;
      puff(c + Math.cos(ang) * r * size, c + Math.sin(ang) * r * size,
        size * (0.016 + rng() * 0.02), '255,255,255', 0.35 + rng() * 0.4);
    }
  }

  // Punch the eye hole (radius ~0.145 local, a touch wider than the
  // largest eye so the eye-well disc + eyewall puffs define the eye),
  // then veil it with a dark interior so the hole is never sea-bright
  // if the well disc is edge-on.
  ctx.globalCompositeOperation = 'destination-out';
  const hole = ctx.createRadialGradient(c, c, 0, c, c, size * 0.078);
  hole.addColorStop(0, 'rgba(0,0,0,1)');
  hole.addColorStop(0.82, 'rgba(0,0,0,1)');
  hole.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hole;
  ctx.fillRect(0, 0, size, size);
  // Outer rim fade: bands dissolve into cirrus at the shield edge.
  const rim = ctx.createRadialGradient(c, c, size * 0.40, c, c, c);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(0.82, 'rgba(0,0,0,0.25)');
  rim.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = rim;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  if (opts.eyewall) {
    const eyeIn = ctx.createRadialGradient(c, c, 0, c, c, size * 0.072);
    eyeIn.addColorStop(0, 'rgba(10,22,38,0.88)');
    eyeIn.addColorStop(0.75, 'rgba(16,34,54,0.72)');
    eyeIn.addColorStop(1, 'rgba(24,44,68,0)');
    ctx.fillStyle = eyeIn;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const shieldTexture = createSpiralTexture(1024, {
  seed: 1601, wash: 0.20, gaps: true, central: 1, phaseShift: 0,
  armStrength: [1, 0.75, 0.95, 0.65, 0.85], bandAlpha: 0.62,
  bright: '255,255,255', mid: '240,245,249', grey: '208,219,230',
  eyewall: true
});
const lowerTexture = createSpiralTexture(512, {
  seed: 1602, wash: 0.10, gaps: false, central: 0, phaseShift: 0.55,
  armStrength: [0.8, 1, 0.7, 0.9, 0.65], bandAlpha: 0.5,
  bright: '226,233,240', mid: '205,216,228', grey: '172,188,205',
  eyewall: false
});

// Dark eye well: radial gradient disc sitting below the eyewall.
function createEyeTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(5,12,24,1)');
  g.addColorStop(0.62, 'rgba(10,24,42,1)');
  g.addColorStop(0.88, 'rgba(28,48,72,0.95)');
  g.addColorStop(1, 'rgba(44,66,92,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const eyeTexture = createEyeTexture();

// Soft round sprite for rain points (the old square points read as
// confetti at the default camera).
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

// Soft storm shadow on the sea under the shield.
function createStormShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 2, c, c, c);
  g.addColorStop(0, 'rgba(8,18,30,0.80)');
  g.addColorStop(0.55, 'rgba(8,18,30,0.48)');
  g.addColorStop(0.85, 'rgba(8,18,30,0.16)');
  g.addColorStop(1, 'rgba(8,18,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const stormShadowTexture = createStormShadowTexture();

// Shared geometries (normalised space, see scale contract above).
const shieldGeom = createCloudDiscGeometry(30, 96, 1.0, 0.045);
const lowerGeom = createCloudDiscGeometry(20, 72, 0.52, 0.06);
const puffGeom = new THREE.SphereGeometry(1, 11, 8);
const eyeGeom = new THREE.CircleGeometry(1, 40);
const stormShadowGeom = new THREE.CircleGeometry(1, 48);
const hpBarBgGeom = new THREE.BoxGeometry(0.8, 0.05, 0.06);
const hpBarFillGeom = new THREE.BoxGeometry(0.76, 0.05, 0.05);

// Shared material templates; per-storm clones fade with clarity.
const shieldMatShared = new THREE.MeshLambertMaterial({
  map: shieldTexture, transparent: true, opacity: 0.97,
  side: THREE.DoubleSide, depthWrite: false,
  emissive: 0xdfe8f2, emissiveIntensity: 0.16
});
const lowerMatShared = new THREE.MeshLambertMaterial({
  map: lowerTexture, color: 0xd7e0ea, transparent: true, opacity: 0.58,
  side: THREE.DoubleSide, depthWrite: false,
  emissive: 0xdfe8f2, emissiveIntensity: 0.10
});
const puffMatShared = new THREE.MeshStandardMaterial({
  color: 0xffffff, roughness: 1, metalness: 0,
  emissive: 0xdfe8f2, emissiveIntensity: 0.22,
  transparent: true, depthWrite: true
});
const eyeMatShared = new THREE.MeshLambertMaterial({
  map: eyeTexture, transparent: true, opacity: 0.98,
  side: THREE.DoubleSide, depthWrite: true
});
const stormShadowMat = new THREE.MeshLambertMaterial({
  map: stormShadowTexture, transparent: true, opacity: 0.42,
  depthWrite: false, side: THREE.DoubleSide
});
const hpBarBgMat = new THREE.MeshBasicMaterial({ color: 0x222222, depthTest: false, depthWrite: false });

export const sharedEnemyGeoms = new Set([shieldGeom, lowerGeom, puffGeom, eyeGeom, stormShadowGeom, hpBarBgGeom, hpBarFillGeom]);
export const sharedEnemyMats = new Set([shieldMatShared, lowerMatShared, puffMatShared, eyeMatShared, stormShadowMat, hpBarBgMat]);

// Flattened puff instances merged into the spiral bands / eyewall.
// Local puff y-radius is ~1.3x its x-radius because the visual group
// scales y by cloud-top height (1.2..2.4) but x/z by storm radius
// (7..17): in world units the puffs come out flattened stratiform
// lumps (height ~0.2x width), not spheres.
function buildPuffLayer(count, kind, mat, rng) {
  const mesh = new THREE.InstancedMesh(puffGeom, mat, count);
  mesh.frustumCulled = false;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    let r, phi, a, y;
    if (kind === 'eyewall') {
      phi = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.12;
      r = 0.165 + (rng() - 0.5) * 0.016;
      a = 0.042 + rng() * 0.014;
      y = 0.895 + (rng() - 0.5) * 0.035;
    } else {
      const arm = Math.floor(rng() * ARM_PHASES.length);
      const theta = kind === 'inner'
        ? 0.25 + rng() * 4.2
        : 3.7 + rng() * 2.3;
      r = ARM_R0 * Math.exp(ARM_B * theta) * (0.93 + rng() * 0.14);
      phi = ARM_PHASES[arm] + theta + (rng() - 0.5) * 0.22;
      a = kind === 'inner'
        ? 0.030 + 0.045 * r + rng() * 0.018
        : 0.045 + 0.038 * r + rng() * 0.020;
      a = Math.min(a, 0.088);
      r = Math.min(r, 0.99 - a);
      y = cloudProfile(r) - a * 0.55;
    }
    const b = a * (1.15 + rng() * 0.35);
    const elong = 1.35 + rng() * 0.5;
    // Elongate along the spiral tangent (radial + ~68 degrees for
    // ARM_B=0.32); eyewall puffs elongate tangentially around the eye.
    const tangent = phi + (kind === 'eyewall' ? Math.PI / 2 : 1.20);
    eul.set(0, -tangent, 0);
    q.setFromEuler(eul);
    pos.set(Math.cos(phi) * r, y, Math.sin(phi) * r);
    scl.set(a * elong, b, a);
    m.compose(pos, q, scl);
    mesh.setMatrixAt(i, m);
    const shade = 0.88 + rng() * 0.12;
    col.setRGB(shade, shade * (0.985 + rng() * 0.015), Math.min(1, shade * 1.02));
    mesh.setColorAt(i, col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

// Apply the visual scale contract for the storm's current HP. Writes
// userData.visualDiameter / cloudTopHeight / eyeDiameter (world
// units) for the runtime bounds audit, and mirrors them on the enemy.
function applyVisualScale(e, hpRatio) {
  const t = e.strengthT;
  const d0 = 14 + 20 * t;
  const diameter = d0 * (0.6 + 0.4 * hpRatio);
  const cloudTop = (1.2 + 1.2 * t) * (0.8 + 0.2 * hpRatio);
  const eye = d0 * (0.14 - 0.03 * t) * (0.55 + 0.45 * hpRatio);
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
  // Shadow disc at fixed world height above the (round-16, <=0.06 u
  // crest) sea; local y is in cloud-top units, world y = H * localY.
  if (ud.shadowDisc) ud.shadowDisc.position.y = 0.15 / cloudTop;
  // Eye well disc: geometry radius 1 in its local XY plane, so the
  // local radius is eyeDiameter / diameter (normalised radius 1 =
  // diameter/2). Eyewall ring was built for a nominal 0.125 ratio.
  if (ud.eyeWell) {
    const s = eye / diameter;
    ud.eyeWell.scale.set(s, s, 1);
  }
  if (ud.eyewallRing) {
    const s = (eye / diameter) / 0.125;
    ud.eyewallRing.scale.set(s, 1, s);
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
  // the round-16 diameter/height contract.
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

  // Soft shadow on the sea (does not rotate).
  const shadowMat = cloneMat(stormShadowMat, 0.42);
  const shadowDisc = new THREE.Mesh(stormShadowGeom, shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.renderOrder = 1;
  shadowDisc.frustumCulled = false;
  visualGroup.add(shadowDisc);
  typhoonGroup.userData.shadowDisc = shadowDisc;

  // Lower rainband layer: greyer, flatter, wider, slowest rotation.
  const lowerMat = cloneMat(lowerMatShared, 0.58);
  const lowerLayer = new THREE.Mesh(lowerGeom, lowerMat);
  addLayer(lowerLayer, 0.065, 0.006, 2);

  // Dark eye well below the eyewall.
  const eyeMat = cloneMat(eyeMatShared, 0.98);
  const eyeWell = new THREE.Mesh(eyeGeom, eyeMat);
  eyeWell.rotation.x = -Math.PI / 2;
  eyeWell.position.y = 0.56;
  eyeWell.renderOrder = 3;
  eyeWell.frustumCulled = false;
  visualGroup.add(eyeWell);
  typhoonGroup.userData.eyeWell = eyeWell;

  // Rain curtain: points falling + swirling under the shield.
  const rainCount = Math.round((lowQ ? PRESENTATION.rainPerStormLow : PRESENTATION.rainPerStormHigh) * 1.5);
  const rainPositions = new Float32Array(rainCount * 3);
  const rainData = [];
  for (let i = 0; i < rainCount; i++) {
    const angle = rng() * Math.PI * 2;
    const radius = 0.16 + 0.79 * Math.pow(rng(), 0.7);
    const top = 0.58 - 0.28 * radius;
    const y = 0.02 + rng() * top;
    rainPositions[i * 3] = Math.cos(angle) * radius;
    rainPositions[i * 3 + 1] = y;
    rainPositions[i * 3 + 2] = Math.sin(angle) * radius;
    rainData.push({
      angle, radius, top,
      speed: 2.4 + rng() * 2.6, // world u/s, converted in update
      swirl: 0.10 + 0.17 * (1 - radius) // inner rain laps outer
    });
  }
  const rainBufferGeom = new THREE.BufferGeometry();
  rainBufferGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 0xa9cbe8, size: 0.16, map: rainSprite, transparent: true,
    opacity: 0.55, depthWrite: false, sizeAttenuation: true
  });
  rainMat._bop = 0.55;
  allTyphoonMats.push(rainMat);
  fadeMats.push({ mat: rainMat, base: 0.55 });
  const rain = new THREE.Points(rainBufferGeom, rainMat);
  rain.renderOrder = 4;
  rain.frustumCulled = false;
  visualGroup.add(rain);

  // Instanced puff bands: inner turns faster than outer (differential
  // rotation); eyewall ring fastest, as in a real cyclone.
  const innerPuffMat = cloneMat(puffMatShared, 1);
  const innerPuffs = buildPuffLayer(lowQ ? 34 : 54, 'inner', innerPuffMat, rng);
  addLayer(innerPuffs, 0.125, 0.010, 5);

  const outerPuffMat = cloneMat(puffMatShared, 1);
  outerPuffMat.color.setHex(0xeef3f8);
  const outerPuffs = buildPuffLayer(lowQ ? 40 : 64, 'outer', outerPuffMat, rng);
  addLayer(outerPuffs, 0.080, 0.008, 5);

  const eyewallMat = cloneMat(puffMatShared, 1);
  const eyewallRing = buildPuffLayer(lowQ ? 22 : 30, 'eyewall', eyewallMat, rng);
  addLayer(eyewallRing, 0.20, 0.006, 6);
  typhoonGroup.userData.eyewallRing = eyewallRing;

  // Main spiral cloud shield on top, softening/merging the puffs.
  const shieldMat = cloneMat(shieldMatShared, 0.97);
  const shield = new THREE.Mesh(shieldGeom, shieldMat);
  shield.scale.set(0.97, 1, 0.97);
  addLayer(shield, 0.100, 0.008, 7);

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
    eyewallMat,
    funnelMat: lowerMat, // compat alias: the funnel is gone (round 16)
    armMats: [shieldMat, innerPuffMat, outerPuffMat],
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
  // cloud top and never wider than the storm: width is 32% of the
  // visual diameter clamped to 3.2..7.5 u (bar geometry is 0.8 wide).
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(x, enemy.cloudTopHeight + 0.6, z);
  hpBarGroup.scale.setScalar(Math.min(7.5, Math.max(3.2, enemy.visualDiameter * 0.32)) / 0.8);
  hpBarGroup.renderOrder = 10;
  const hpBg = new THREE.Mesh(hpBarBgGeom, hpBarBgMat);
  hpBg.renderOrder = 10;
  hpBarGroup.add(hpBg);
  const hpFill = new THREE.Mesh(hpBarFillGeom, new THREE.MeshBasicMaterial({ color: 0x66bb6a, depthTest: false, depthWrite: false }));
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
  // What remains is the small daytime emissive lift on shield / lower
  // layer / puffs, scaled to zero at full night, and the rain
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

    // Slowed tint on the shield + puff bands (freeze tower). No night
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
    // maps strength + HP to the round-16 diameter/height/eye contract
    // (applyVisualScale): diameter shrinks by the same 0.6..1 factor,
    // so a beaten-down storm stays in its size class while alive.
    const hpRatio = Math.max(0, e.hp / e.maxHp);
    const newScale = e.spawnScale * (0.6 + 0.4 * hpRatio);
    if (e.mesh.scale.x !== newScale) {
      e.mesh.scale.setScalar(newScale);
      e.mesh.userData.hitRadius = newScale * 1.8;
    }
    applyVisualScale(e, hpRatio);

    // HP bar — billboarded, just above the cloud top, width 32% of the
    // visual diameter clamped to 3.2..7.5 u (never wider than the
    // storm; bar geometry is 0.8 wide).
    e.hpBar.group.position.set(e.x, e.cloudTopHeight + 0.6, e.z);
    e.hpBar.group.scale.setScalar(Math.min(7.5, Math.max(3.2, e.visualDiameter * 0.32)) / 0.8);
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
      // daytime emissive lift on shield / lower layer / puffs, scaled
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

    // --- Storm animation (round 16) ---
    // Differential rotation: each layer turns counterclockwise
    // (positive rotation.y) at its own rate — eyewall fastest, lower
    // rainbands slowest — plus a subtle vertical undulation per layer.
    // Rates are 0.065..0.20 rad/s, so rotation and shear are clearly
    // visible over a 6-10 s clip without Catherine-wheel spin. The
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
  // The approach radius grows with the biggest live storm: a 14-unit storm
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
    if (child.isInstancedMesh) child.dispose(); // instance buffers (round 16 puffs)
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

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

// ROUND 14 — night lighting (see the puffMats comment above): _nightF
// is 0 by day, 1 at full night, driven every frame by sky.js
// setEnvironment() (the existing per-frame env fan-out — seasons.js owns
// the cycle, sky.js owns the lights, so the call lives there rather than
// adding a seasons -> enemies edge). updateEnemies reads it once per
// frame (nightRain / nightEmissive, below) and applies it to every storm
// material. The Lambert storm parts need no call here at all — they
// follow the moonlight through the lights.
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

// ==================== SHARED TYPHOON RESOURCES ====================
const textureLoader = new THREE.TextureLoader();
const typhoonSpriteTexture = textureLoader.load('assets/typhoon.png');

// ==================== CANVAS SPIRAL TEXTURE ====================
// Procedural satellite-style typhoon texture, generated ONCE at module load:
// thick high-contrast spiral arms separated by DARK gap spirals, a bright
// eyewall ring and a dark eye hole. Shared by every storm; the plane
// carrying it spins with the decks.
//
// ROUND 3 (readability at a ~120-unit camera): the old 512 canvas drew
// white arms on a white body, so at play distance the storm was a pale
// smudge. The arms are now ~2x wider with a dark slate gap spiral between
// neighbouring arms, the body is dimmer so the gaps read, and the canvas
// is 1024 px so the texture stays crisp when the disc spans 25+ units.
function createSpiralCloudTexture() {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);

  // Soft cloudy body: radial falloff so the disc fades into transparency.
  // Dimmer than round 2 (0.62 centre) so the dark gaps and white arms
  // have something to contrast against.
  const body = ctx.createRadialGradient(cx, cy, 40, cx, cy, 500);
  body.addColorStop(0, 'rgba(255,255,255,0.62)');
  body.addColorStop(0.55, 'rgba(238,242,246,0.42)');
  body.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, size, size);

  // 6 logarithmic spiral arms, drawn as tapered soft-edged strokes.
  // r = 80 * exp(0.232 * theta), theta 0..2.4PI -> radius 80px..~460px.
  const armCount = 6;
  const spiralK = 0.232;
  const maxTheta = Math.PI * 2.4;
  const armPaths = [];
  for (let a = 0; a < armCount; a++) {
    const startAngle = (a / armCount) * Math.PI * 2 + 0.35 * a;
    const points = [];
    const steps = 64;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const theta = t * maxTheta;
      const r = 80 * Math.exp(spiralK * theta);
      const ang = startAngle + theta;
      points.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r, t });
    }
    armPaths.push(points);
  }

  // DARK gap spirals, offset half a step between the arms: a dark slate
  // stroke under everything, so each white arm is edged by a dark gap.
  // This is what makes the spiral read as a spiral at 100+ units instead
  // of a white blob.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const points of armPaths) {
    const gapOffset = Math.PI / armCount;
    for (let s = 0; s < points.length - 1; s++) {
      const p0 = points[s];
      const p1 = points[s + 1];
      // Recompute the gap point: same radius, angle shifted by half a step.
      const r0 = Math.hypot(p0.x - cx, p0.y - cy);
      const r1 = Math.hypot(p1.x - cx, p1.y - cy);
      const a0 = Math.atan2(p0.y - cy, p0.x - cx) + gapOffset;
      const a1 = Math.atan2(p1.y - cy, p1.x - cx) + gapOffset;
      const w = (120 - 80 * p0.t); // 120px -> 40px
      // ROUND 4: fade the gaps out over the last 20% of the arm (t > 0.8):
      // out there the cloudy body has faded to ~transparent, so a
      // full-strength dark stroke showed as a detached navy bar floating
      // outside the cloud disc instead of a gap between arms.
      const gapAlpha = p0.t < 0.8 ? 0.5 : 0.5 * (1 - (p0.t - 0.8) / 0.2);
      ctx.strokeStyle = `rgba(28,44,62,${gapAlpha})`;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
      ctx.lineTo(cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1);
      ctx.stroke();
    }
  }

  for (const points of armPaths) {
    // Wide soft under-stroke, then a brighter tapered core stroke.
    // Widths are ~2x the round-2 values (canvas is 1024 now): the arms
    // are thick bands, not thin lines.
    for (const pass of [
      { width: 2.2, alpha: 0.4, blur: 60 },
      { width: 1.5, alpha: 1.0, blur: 24 }
    ]) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = pass.blur;
      for (let s = 0; s < points.length - 1; s++) {
        const p0 = points[s];
        const p1 = points[s + 1];
        const w = (148 - 108 * p0.t) * pass.width; // tapers 148px -> 40px (x pass)
        ctx.strokeStyle = `rgba(255,255,255,${pass.alpha})`;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }
    // Cloud puffs along the arm for texture.
    for (let s = 4; s < points.length; s += 5) {
      const p = points[s];
      const pr = 68 - 48 * p.t;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, pr);
      g.addColorStop(0, 'rgba(255,255,255,0.7)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.shadowBlur = 0;

  // Bright white eyewall ring (radius ~124px) around the eye.
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.shadowColor = 'rgba(255,255,255,1)';
  ctx.shadowBlur = 28;
  ctx.lineWidth = 72;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 28;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.stroke();

  // Dark eye hole (radius ~54px — small, so the bright eyewall dominates).
  const eyeGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 54);
  eyeGrad.addColorStop(0, '#000000');
  eyeGrad.addColorStop(0.75, '#06101f');
  eyeGrad.addColorStop(1, '#0a1826');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 54, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
const spiralCloudTexture = createSpiralCloudTexture();

// ROUND 5 — SOFT WHITE CLOUD (the round-4 puffs read as brown/grey rocks):
// the diagnosis is in the material/lighting path, not the colours — the
// three base colours were already near-white. (1) flatShading on
// IcosahedronGeometry(1,1) gives every triangular face one uniform shade:
// 80 hard facets = rock. (2) MeshLambertMaterial is pure cosine diffuse,
// so each facet is either sunlit warm-white (warm sun 0xffd9a8, 2.4, from
// three-setup.js) or lit only by the hemisphere GROUND colour (0x3d5a3a
// green-brown, 0.85) + dim ambient — the shadow-side facets render dark
// olive-brown-grey, and ACES tone mapping (exposure 1.15) crushes that
// low end further toward brown/grey. (3) At night / in a storm, sky.js
// applyLighting() dims the sun to 0.12, hemi to 0.22, ambient to 0.18, so
// the Lambert puffs go near-black. The fix: smooth-shaded spheres (real
// normals, no facets) in MeshStandardMaterial, roughness 1, with a white
// emissive lift (0.5) that survives night and storm — the lit side stays
// white, the shaded side stays pale grey, never brown, never black.
// Per-storm CLONES of these templates are made in spawnEnemy (below) so
// the whole storm can fade over HK; the templates themselves are never
// attached to a mesh.
//
// ROUND 14 — the storm is LIT BY the moonlight now (Jason, round 13:
// "do NOT just dim the typhoons harder — night must stay playable;
// moonlight is still light"). The round-13 fix (unlit parts at 30%,
// emissive at 15%) left clouds at ~0.27 linear over a ~0.01-0.03 night
// sea — still glowing, and flat: the same brightness from every angle,
// on the shaded side as on the moon side. The cause was structural, not
// a wrong factor: MeshBasicMaterial ignores the lights entirely, and a
// fixed emissive is a constant addition whatever the night does. So:
//   * every formerly Basic storm part (decks, satellite/spiral faces,
//     funnel + inner funnel + bands, eye + eyewall torus + eye well,
//     storm shadow disc) is now MeshLambertMaterial — lit by the same
//     moonlight directional (0.5, from the moon's direction) + hemi
//     (0.55) + ambient (0.38) + fill (0.35) as the terrain and the
//     buildings. No colour scaling is applied to them any more (the
//     fadeMats loop no longer touches Lambert colours — scaling them
//     would double-dim: lights AND colour).
//   * the fixed emissive lifts (puffs 0.5, eyewall wall 0.5, cloud wall
//     0.45, rainband arms 0.25) now scale by (1 - nightF): full lift by
//     day, ~0 at full night. Measured in the node harness (/tmp/r14):
//     a moon-facing puff top renders at screen luminance ~0.64-0.74
//     (bright moonlit cloud, as it should be) while its shaded side
//     drops to ~0.12-0.20 (was a flat ~0.30 emissive floor from every
//     angle), and a deck top to ~0.58-0.63 (was 0.70 flat) — i.e. the
//     storm now has real moon shading and sits in the same lighting as
//     the terrain (deck:terrain ~3.9x screen, the white-cloud vs
//     dark-land albedo ratio, same as by day), instead of a constant.
//   * the one exception is the rain PointsMaterial (no lit equivalent):
//     its colour is dimmed to 25% at full night (nightRain, below).
//     HP bars stay Basic on purpose — they are UI, like the HUD.
//   * window.__typhoonNightF still reads 0 by day, 1 at night.
const puffMats = [0xffffff, 0xf2f6fa, 0xe6edf4].map(color =>
  new THREE.MeshStandardMaterial({
    color, roughness: 1, metalness: 0,
    emissive: 0xdfe8f2, emissiveIntensity: 0.5
  }));

// Dark storm shadow: a radial-gradient disc that sits on the sea under the
// storm (world y ~0.55, above the +0.32 wave crests) and grounds the huge
// cloud shield — the darkened storm base. Shared texture; one mesh per
// storm, parented to the typhoon group and counter-scaled every frame so
// it stays at fixed world height/radius while the group scales with HP.
function createStormShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, size / 2);
  g.addColorStop(0, 'rgba(8,18,30,0.85)');
  g.addColorStop(0.55, 'rgba(8,18,30,0.55)');
  g.addColorStop(0.85, 'rgba(8,18,30,0.18)');
  g.addColorStop(1, 'rgba(8,18,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const stormShadowTexture = createStormShadowTexture();
const stormShadowGeom = new THREE.CircleGeometry(1, 48);
const stormShadowMat = new THREE.MeshLambertMaterial({
  map: stormShadowTexture, transparent: true, opacity: 0.5,
  depthWrite: false, side: THREE.DoubleSide
});
// Tall cloud wall: a translucent open cylinder hugging the deck cone, so
// the storm has a real vertical face from low angles instead of a stack
// of flat discs. ROUND 5: opacity 0.55 -> 0.70 and a white emissive lift
// (0.45), same brown/grey diagnosis as the puffs — a Lambert wall with no
// emissive goes dark slate on its shaded side and in storms, which read
// as a dark band around the storm. With the lift it stays a bright, soft,
// continuous wall. Per-storm clones are made in spawnEnemy (below) so the
// wall can fade with the storm over HK.
const wallGeom = new THREE.CylinderGeometry(1.45, 1.6, 2.0, 48, 1, true);
const wallMatShared = new THREE.MeshLambertMaterial({
  color: 0xe9eff5, transparent: true, opacity: 0.7,
  side: THREE.DoubleSide, depthWrite: false,
  emissive: 0xdfe8f2, emissiveIntensity: 0.45
});
const hpBarBgMat = new THREE.MeshBasicMaterial({ color: 0x222222, depthTest: false, depthWrite: false });
const hpBarBgGeom = new THREE.BoxGeometry(0.8, 0.05, 0.06);
const hpBarFillGeom = new THREE.BoxGeometry(0.76, 0.05, 0.05);

// Stacked spiral cloud decks (shared geometry, per-storm materials)
// ROUND 3 SCALE: the local geometry is unchanged (max deck outer radius
// 1.6), but the group scale is now 1.5..8.7 instead of 0.4..1.5, so the
// visual radius is 1.6 * scale = 2.4..13.9 world units: a full-strength
// storm spans ~28 units across, ~2.5x Hong Kong Island (~11 long) and an
// order of magnitude bigger than the round-2 max of 2.4. Deck heights
// 0..2.1 local become 0..18.3 world — a genuinely tall storm.
const deckGeoms = [
  new THREE.RingGeometry(0.3, 1.6, 64),
  new THREE.RingGeometry(0.28, 1.38, 56),
  new THREE.RingGeometry(0.24, 1.12, 48),
  new THREE.RingGeometry(0.2, 0.84, 40),
  new THREE.RingGeometry(0.18, 0.56, 32)
];
const funnelGeom = new THREE.CylinderGeometry(1.2, 0.32, 3.4, 48, 1, true);
const innerFunnelGeom = new THREE.CylinderGeometry(0.7, 0.18, 3.4, 32, 1, true);
const funnelBandGeom = new THREE.TorusGeometry(0.62, 0.07, 6, 24);
const eyeGeom = new THREE.CircleGeometry(0.20, 24);
const eyewallGeom = new THREE.TorusGeometry(0.32, 0.20, 12, 40);
// ROUND 4: the eyewall is now a TALL wall (was a 0.55-high stub): 1.5 local
// high -> up to ~13 world units at full scale, a towering ring around a
// 1.4-deep eye well (was 0.55). The eye reads as a hole from above AND as
// a wall from the side.
const eyewallWallGeom = new THREE.CylinderGeometry(0.34, 0.46, 1.5, 32, 1, true);
const eyeWellGeom = new THREE.CylinderGeometry(0.20, 0.20, 1.4, 20, 1, true);
const texPlaneGeom = new THREE.PlaneGeometry(3.4, 3.4);
const puffGeom = new THREE.SphereGeometry(1, 16, 12); // ROUND 5: smooth
// sphere, not the flat-shaded icosahedron — see the puffMats comment above.
const rainGeom = new THREE.SphereGeometry(0.02, 4, 4);

const deckMatShared = new THREE.MeshLambertMaterial({
  color: 0xf2f4f6, transparent: true, opacity: 0.5,
  side: THREE.DoubleSide, depthWrite: false
});

export const sharedEnemyGeoms = new Set([...deckGeoms, funnelGeom, innerFunnelGeom, funnelBandGeom, eyeGeom, eyewallGeom, eyewallWallGeom, eyeWellGeom, texPlaneGeom, puffGeom, rainGeom, hpBarBgGeom, hpBarFillGeom, wallGeom, stormShadowGeom]);
export const sharedEnemyMats = new Set([deckMatShared, hpBarBgMat, wallMatShared, stormShadowMat, ...puffMats]);

// Keep the storm shadow disc at fixed world height while its parent group
// scales with HP: the disc's world radius already tracks the visual radius
// (its local scale 1.84 x group scale), but its local height must be
// counter-scaled so its world y stays 0.55 (group origin is at y 2.3).
function updateShadowDisc(typhoonGroup) {
  const disc = typhoonGroup.userData.shadowDisc;
  if (!disc) return;
  disc.position.y = (0.55 - 2.3) / typhoonGroup.scale.x;
}

// ==================== VOLUMETRIC 3D TYPHOON ====================
export function spawnEnemy() {
  const { x, z } = getOceanSpawnPoint();

  const baseHp = CONFIG.enemyBaseHP + state.gameTime * CONFIG.enemyHpGrowthPerSec;
  const hp = Math.round(baseHp * (0.4 + Math.random() * 1.2)); // 40%-160% size variety

  const typhoonGroup = new THREE.Group();
  typhoonGroup.position.set(x, 2.3, z);
  // ROUND 3 SCALE (see the deckGeoms comment): group scale 1.5..8.7
  // (was 0.4..1.5). hp/(base) is the 0.4..1.6 spawn variety factor, so a
  // 1.6x-HP storm spawns at 8.7 (visual radius 13.9) and a 0.4x one at 3.3
  // (radius 5.3). Scale shrinks toward 60% of spawn (never to 1.5) as the
  // storm loses HP — a dying storm visibly collapses but stays in its
  // intended size class (see updateEnemies). Stored as spawnScale so the
  // per-frame rescale in updateEnemies never pops back to a default.
  const initScale = 1.5 + (hp / (CONFIG.enemyBaseHP + state.gameTime * CONFIG.enemyHpGrowthPerSec)) * 4.5;
  typhoonGroup.scale.setScalar(initScale);
  typhoonGroup.userData.hitRadius = initScale * 1.8;

  const allTyphoonMats = [];
  const decks = [];
  // ROUND 5 — over-HK translucency: { mat, base } for every per-storm
  // material whose opacity is STATIC (animated ones — funnel, eyewall
  // torus, rainband arms — multiply by e.clarity in their own per-frame
  // lines in updateEnemies instead). updateEnemies sets
  // mat.opacity = base * e.clarity every frame, so the whole storm fades
  // as one over HK and dissolves after crossing. Opaque parts (puff
  // clones, eyewall wall, eye well) are created transparent:true with
  // depthWrite:true, so at clarity 1 they look exactly as before.
  const fadeMats = [];

  // --- 5 stacked spiral cloud decks, each tilted slightly and rotating at
  //     its own speed (differential rotation, like a real cyclone).
  //     Domed heights (0..2.1 local) make the storm a tall 3D tower at the
  //     round-3 scale: 0..18.3 world units at full size. Opacities 0.6..0.85
  //     layer clearly; lower decks are blue-grey. ---
  const deckHeights = [0, 0.5, 1.0, 1.55, 2.1];
  const deckOpacities = [0.6, 0.66, 0.72, 0.78, 0.85];
  const deckColors = [0xdde6ee, 0xe6edf3, 0xeef3f7, 0xf4f8fb, 0xffffff];
  for (let i = 0; i < deckGeoms.length; i++) {
    const mat = deckMatShared.clone();
    mat.opacity = deckOpacities[i];
    mat.color.setHex(deckColors[i]);
    mat._bop = deckOpacities[i];
    allTyphoonMats.push(mat);
    fadeMats.push({ mat, base: deckOpacities[i] });
    const deck = new THREE.Mesh(deckGeoms[i], mat);
    deck.rotation.x = -Math.PI / 2 + (Math.random() - 0.5) * 0.06;
    deck.position.y = deckHeights[i];
    deck.userData.spin = (1.6 - i * 0.22) * (Math.random() < 0.5 ? 1 : 1);
    typhoonGroup.add(deck);
    decks.push(deck);
  }

  // --- Satellite faces: the REAL typhoon.png is the storm's main face now.
  //     ROUND 4 ROOT CAUSE: the PNG was used at opacity 0.5 with ADDITIVE
  //     blending — additive white over a bright golden-hour sea adds almost
  //     nothing, so the only genuine satellite image in the game was
  //     invisible. It is now NORMAL blending at 0.95 opacity: dense, and
  //     its own transparent eye hole (measured: alpha ~0 at the centre,
  //     ~170-187 in the cloud annulus) lets the dark eye below show
  //     through. Two more faces stack under it at different heights and
  //     spin at different rates, so the storm is a layered 3D tower, not
  //     one flat disc: the procedural spiral (arms + dark gaps + bright
  //     eyewall) at 2.14, and a second, dimmer satellite face at 1.05.
  //     The PNG's white mass softens the arms in the core while the rim
  //     arms stick out beyond its edge (the PNG blob ends at ~87% of the
  //     plane) — the same dense-core / banded-rim structure a real
  //     satellite image has. All three are in `decks` so they spin with
  //     differential rotation. ---
  const faceMat = new THREE.MeshLambertMaterial({
    map: typhoonSpriteTexture, transparent: true, opacity: 0.95,
    side: THREE.DoubleSide, depthWrite: false
  });
  faceMat._bop = 0.95;
  allTyphoonMats.push(faceMat);
  fadeMats.push({ mat: faceMat, base: 0.95 });
  const facePlane = new THREE.Mesh(texPlaneGeom, faceMat);
  facePlane.rotation.x = -Math.PI / 2;
  facePlane.position.y = 2.30;
  facePlane.userData.spin = 1.5;
  typhoonGroup.add(facePlane);
  decks.push(facePlane);

  const spiralMat = new THREE.MeshLambertMaterial({
    map: spiralCloudTexture, transparent: true, opacity: 0.9,
    side: THREE.DoubleSide, depthWrite: false
  });
  spiralMat._bop = 0.9;
  allTyphoonMats.push(spiralMat);
  fadeMats.push({ mat: spiralMat, base: 0.9 });
  const spiralPlane = new THREE.Mesh(texPlaneGeom, spiralMat);
  spiralPlane.rotation.x = -Math.PI / 2;
  spiralPlane.position.y = 2.14;
  spiralPlane.userData.spin = 1.35;
  typhoonGroup.add(spiralPlane);
  decks.push(spiralPlane);

  // Second satellite face halfway up the stack: the storm reads as layered
  // cloud from low angles, not one flat disc. Spins the other way.
  const midFaceMat = new THREE.MeshLambertMaterial({
    map: typhoonSpriteTexture, transparent: true, opacity: 0.5,
    side: THREE.DoubleSide, depthWrite: false
  });
  midFaceMat._bop = 0.5;
  allTyphoonMats.push(midFaceMat);
  fadeMats.push({ mat: midFaceMat, base: 0.5 });
  const midFace = new THREE.Mesh(texPlaneGeom, midFaceMat);
  midFace.rotation.x = -Math.PI / 2;
  midFace.position.y = 1.05;
  midFace.userData.spin = -0.9;
  typhoonGroup.add(midFace);
  decks.push(midFace);

  // --- Volumetric cloud puffs (ROUND 4 geometry, ROUND 5 material): solid
  //     smooth-shaded Standard spheres placed ALONG the 6 spiral arms
  //     (angle winds with radius, like the canvas spiral), at heights
  //     0.25..2.1, so the arms rise out of the deck as 3D ridges of cloud.
  //     Flattened (sy x 0.55) like real stratiform cloud lumps; sizes
  //     0.28..0.55 local -> 2.4..4.8 world units at full scale. Direct
  //     children of the group and orbited by the particle loop in
  //     updateEnemies — the group itself also rotates, so inner puffs lap
  //     the outer ones (differential rotation). Radii + sizes cap at
  //     ~1.8 local, inside the storm shadow disc.
  //     ROUND 5: per-storm CLONES of the shared puff templates (transparent
  //     + depthWrite, base opacity 1), so the puffs fade with the rest of
  //     the storm over HK instead of staying opaque lumps over a faded
  //     deck. Clones are NOT in sharedEnemyMats, so removeEnemy's traverse
  //     disposes them with the storm.
  const particleData = [];
  const puffMatsStorm = puffMats.map(m => {
    const c = m.clone();
    c.transparent = true;
    c.depthWrite = true;
    c._bop = 1;
    allTyphoonMats.push(c);
    fadeMats.push({ mat: c, base: 1 });
    return c;
  });
  const puffCount = state.quality === 'low' ? 16 : 26;
  for (let i = 0; i < puffCount; i++) {
    const r = 0.35 + Math.random() * 0.9;
    const arm = Math.floor(Math.random() * 6);
    const theta = (arm / 6) * Math.PI * 2 + Math.log(r / 0.32) / 0.55 + (Math.random() - 0.5) * 0.5;
    const s = 0.28 + Math.random() * 0.27;
    const puff = new THREE.Mesh(puffGeom, puffMatsStorm[Math.floor(Math.random() * puffMatsStorm.length)]);
    puff.scale.set(s, s * 0.55, s);
    puff.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    puff.position.set(Math.cos(theta) * r, 0.25 + Math.random() * 1.85, Math.sin(theta) * r);
    typhoonGroup.add(puff);
    particleData.push({ mesh: puff, angle: theta, radius: r, speed: 0.8 + Math.random() * 1.4 });
  }

  // --- Vortex funnel: the visible column from cloud deck down to the sea ---
  //     ROUND 4: opacity 0.22 -> 0.38 (the old column was a ghost), plus a
  //     darker, narrower inner core so the column reads as a twisting
  //     vortex with depth, not a single translucent tube.
  const funnelMat = new THREE.MeshLambertMaterial({
    color: 0xdfe8f0, transparent: true, opacity: 0.38,
    side: THREE.DoubleSide, depthWrite: false
  });
  allTyphoonMats.push(funnelMat);
  const funnel = new THREE.Mesh(funnelGeom, funnelMat);
  funnel.position.y = -0.7; // funnel spans -2.4..1.0 local; at full scale the
  // visible part runs from the sea surface up into the cloud base (~11 world)
  typhoonGroup.add(funnel);

  const innerFunnelMat = new THREE.MeshLambertMaterial({
    color: 0xb9c8d8, transparent: true, opacity: 0.30,
    side: THREE.DoubleSide, depthWrite: false
  });
  innerFunnelMat._bop = 0.30;
  allTyphoonMats.push(innerFunnelMat);
  fadeMats.push({ mat: innerFunnelMat, base: 0.30 });
  const innerFunnel = new THREE.Mesh(innerFunnelGeom, innerFunnelMat);
  innerFunnel.position.y = -0.7;
  typhoonGroup.add(innerFunnel);

  // Spiral band rings hugging the funnel give the column visible twist.
  const bandMat = new THREE.MeshLambertMaterial({ color: 0xe8eef4, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
  bandMat._bop = 0.3;
  allTyphoonMats.push(bandMat);
  fadeMats.push({ mat: bandMat, base: 0.3 });
  for (let i = 0; i < 3; i++) {
    const band = new THREE.Mesh(funnelBandGeom, bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = -1.5 + i * 0.7;
    band.scale.setScalar(1 - i * 0.18);
    funnel.add(band);
  }

  // --- Dark eye well + TALL bright eyewall (ROUND 4) ---
  //     Round 3 laid the eye flat on the top deck (a 0.2-radius disc at
  //     2.12) — from any angle but straight above it was invisible. The
  //     eye is now a real WELL: a dark disc at the bottom (y 0.92) inside
  //     a 1.4-deep dark cylinder, ringed by a TALL eyewall — an opaque
  //     white Lambert cylinder 1.5 local high (up to ~13 world units at
  //     full scale) that catches the sun on one side and shades on the
  //     other, so the eye reads as a hole from above AND as a towering
  //     wall from the side. The bright torus caps the wall at the cloud
  //     top and still pulses with storm intensity (updateEnemies).
  const eyeMat = new THREE.MeshLambertMaterial({
    color: 0x0d1b2e, transparent: true, opacity: 0.95, side: THREE.DoubleSide
  });
  eyeMat._bop = 0.95;
  allTyphoonMats.push(eyeMat);
  fadeMats.push({ mat: eyeMat, base: 0.95 });
  const eye = new THREE.Mesh(eyeGeom, eyeMat);
  eye.rotation.x = -Math.PI / 2;
  eye.position.y = 0.92;
  typhoonGroup.add(eye);

  const eyewallMat = new THREE.MeshLambertMaterial({
    color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false
  });
  allTyphoonMats.push(eyewallMat);
  const eyewall = new THREE.Mesh(eyewallGeom, eyewallMat);
  eyewall.rotation.x = Math.PI / 2;
  eyewall.position.y = 2.32;
  typhoonGroup.add(eyewall);

  // Opaque Lambert eyewall: solid, sunlit on one side, shaded on the other.
  // ROUND 5: white emissive lift (0.5) — same brown/grey diagnosis as the
  // puffs: without it the shaded side reads as a dark band around the eye.
  // transparent:true + depthWrite:true so it can fade with the storm over
  // HK while still occluding like a solid wall at clarity 1.
  const eyewallWallMat = new THREE.MeshLambertMaterial({
    color: 0xffffff, side: THREE.DoubleSide,
    emissive: 0xe8eef4, emissiveIntensity: 0.5,
    transparent: true, depthWrite: true
  });
  eyewallWallMat._bop = 1;
  allTyphoonMats.push(eyewallWallMat);
  fadeMats.push({ mat: eyewallWallMat, base: 1 });
  const eyewallWall = new THREE.Mesh(eyewallWallGeom, eyewallWallMat);
  eyewallWall.position.y = 1.55; // spans 0.80–2.30
  typhoonGroup.add(eyewallWall);
  const eyeWellMat = new THREE.MeshLambertMaterial({ color: 0x0a1626, side: THREE.DoubleSide, transparent: true, depthWrite: true });
  eyeWellMat._bop = 1;
  allTyphoonMats.push(eyeWellMat);
  fadeMats.push({ mat: eyeWellMat, base: 1 });
  const eyeWell = new THREE.Mesh(eyeWellGeom, eyeWellMat);
  eyeWell.position.y = 1.60; // spans 0.90–2.30, hidden inside the cloud stack
  typhoonGroup.add(eyeWell);

  // --- Tall cloud wall + dark storm base ---
  // The wall is a translucent open cylinder hugging the deck cone
  // (local radius 1.45..1.6, height 2.0 -> up to ~14 x 17 world units):
  // the storm's vertical face from low angles. The shadow disc is the
  // darkened base on the sea; it is a child of the group, so its world
  // radius (1.84 local x group scale) tracks the visual radius x 1.15
  // automatically — only its height needs counter-scaling (see
  // updateShadowDisc) so it stays at world y 0.55, above the +0.32 wave
  // crests, while the group scales with HP.
  // ROUND 5: per-storm clone of the shared wall (see wallMatShared) so it
  // fades with the storm over HK instead of staying a dark band over a
  // faded deck. Clone is NOT in sharedEnemyMats, so removeEnemy's
  // traverse disposes it with the storm.
  const wallMat = wallMatShared.clone();
  wallMat._bop = 0.7;
  allTyphoonMats.push(wallMat);
  fadeMats.push({ mat: wallMat, base: 0.7 });
  const wall = new THREE.Mesh(wallGeom, wallMat);
  wall.position.y = 1.05; // spans 0.05..2.05 local
  typhoonGroup.add(wall);
  // ROUND 5: per-storm clone of the shared shadow disc, same reason — the
  // dark disc on the sea under the storm must fade with it, or the island
  // stays blacked out under a translucent storm.
  const shadowDiscMat = stormShadowMat.clone();
  shadowDiscMat._bop = 0.5;
  allTyphoonMats.push(shadowDiscMat);
  fadeMats.push({ mat: shadowDiscMat, base: 0.5 });
  const shadowDisc = new THREE.Mesh(stormShadowGeom, shadowDiscMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.scale.setScalar(1.84); // world radius = visual radius x 1.15
  shadowDisc.renderOrder = -1; // draw before the other transparent storm parts
  typhoonGroup.add(shadowDisc);
  typhoonGroup.userData.shadowDisc = shadowDisc;
  updateShadowDisc(typhoonGroup);

  // --- Spiral rainbands (ROUND 4): 4 asymmetric logarithmic-spiral TUBES
  //     that CLIMB from the deck edge into the core (y 0.3 at r 1.5, up to
  //     y 2.0 near the eye), not flat arcs pasted on the top deck. A tube
  //     is a real 3D ridge with a lit top and shaded side (Lambert), so
  //     the bands read as raised cloud ridges from the default camera.
  //     4 meshes replace the old 52 torus segments. Children of the group,
  //     so the group's rotation carries them around the storm.
  //     (Tube centreline r = a·exp(b·θ), θ 0..2.3π: r 0.3 -> ~1.5.)
  const armMats = [];
  const armConfigs = [
    { startAngle: 0.0, a: 0.30, b: 0.22, opacity: 0.75, tube: 0.075 },
    { startAngle: Math.PI * 0.72, a: 0.31, b: 0.19, opacity: 0.6, tube: 0.06 },
    { startAngle: Math.PI * 1.35, a: 0.28, b: 0.24, opacity: 0.8, tube: 0.085 },
    { startAngle: Math.PI * 1.88, a: 0.30, b: 0.21, opacity: 0.65, tube: 0.07 }
  ];
  for (const cfg of armConfigs) {
    const pts = [];
    const steps = 24;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const theta = t * Math.PI * 2.3;
      const radius = cfg.a * Math.exp(cfg.b * theta);
      const angle = cfg.startAngle + theta;
      // Climb: outer tip near the deck base, inner end up at the cloud top.
      const y = 0.3 + ((1.5 - radius) / 1.2) * 1.7;
      pts.push(new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const aMat = new THREE.MeshLambertMaterial({
      color: 0xfafafa, transparent: true, opacity: cfg.opacity,
      side: THREE.DoubleSide, depthWrite: false,
      emissive: 0xffffff, emissiveIntensity: 0.25 // ROUND 5: same
      // brown/grey lift as the puffs — thin Lambert tubes go slate in storms
    });
    armMats.push(aMat);
    allTyphoonMats.push(aMat);
    aMat._bop = cfg.opacity;
    const band = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, cfg.tube, 6, false), aMat);
    typhoonGroup.add(band);
  }

  // --- Rain curtain: instanced points falling + swirling under the deck ---
  // 1.5x the configured count: denser rain curtain for the taller storm.
  // Rain spans the FULL local stack (-2.2..2.2, i.e. sea to cloud top at
  // any group scale); the round-2 range (-2.2..0.2) left the rain as a thin
  // band at the sea once the storm grew 8x taller.
  const rainCount = Math.round((state.quality === 'low' ? PRESENTATION.rainPerStormLow : PRESENTATION.rainPerStormHigh) * 1.5);
  const rainPositions = new Float32Array(rainCount * 3);
  const rainData = [];
  for (let i = 0; i < rainCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.3 + Math.random() * 1.9;
    const y = -2.2 + Math.random() * 4.4;
    rainPositions[i * 3] = Math.cos(a) * r;
    rainPositions[i * 3 + 1] = y;
    rainPositions[i * 3 + 2] = Math.sin(a) * r;
    rainData.push({ angle: a, radius: r, speed: 2.2 + Math.random() * 2.4, swirl: 0.9 + Math.random() * 1.1 });
  }
  const rainBufferGeom = new THREE.BufferGeometry();
  rainBufferGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 0x9fc8e8, size: 0.15, transparent: true, opacity: 0.9,
    depthWrite: false, sizeAttenuation: true
  });
  rainMat._bop = 0.9;
  allTyphoonMats.push(rainMat);
  fadeMats.push({ mat: rainMat, base: 0.9 });
  const rain = new THREE.Points(rainBufferGeom, rainMat);
  typhoonGroup.add(rain);

  // Puffs orbit via the particle loop in updateEnemies (particleData was
  // built with the volumetric puffs above).
  typhoonGroup.userData.particles = particleData;
  typhoonGroup.userData.decks = decks;
  typhoonGroup.userData.funnel = funnel;
  typhoonGroup.userData.rain = rain;
  typhoonGroup.userData.rainData = rainData;

  scene.add(typhoonGroup);

  // Health bar — billboarded to camera, always readable. Positioned above
  // the cloud top (2.3 + 2.6 x scale) and scaled with the storm (0.5 +
  // 0.8 x scale), so it stays proportional to a 28-unit storm instead of
  // a 0.8-unit speck on it. updateEnemies keeps both in sync every frame.
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(x, 2.3 + 2.6 * initScale, z);
  hpBarGroup.scale.setScalar(0.5 + initScale * 0.8);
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

  const enemy = {
    mesh: typhoonGroup,
    eyewallMat,
    funnelMat,
    armMats,
    allTyphoonMats,
    fadeMats, // ROUND 5: { mat, base } list, faded by e.clarity (below)
    clarity: 1, // ROUND 5: 1 = full storm, lower = see-through over HK
    dissolving: false, // ROUND 5: true once clearedHK — storm fades out
    decks,
    spawnScale: initScale, // full-HP group scale; updateEnemies shrinks toward 60% of this as HP falls
    hpBar: { group: hpBarGroup, bg: hpBg, fill: hpFill },
    x, z,
    prevX: x, // ROUND 10: position before this frame's move (set in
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
    // ROUND 4: wobble amp 0.2..0.6 is now a bounded heading OFFSET (see
    // updateEnemies), not a rate: the track still curves, but the offset is
    // zero-mean around the homing heading, so the storm weaves around the
    // direct line to HK instead of wandering off it.
    wobbleAmp: 0.2 + Math.random() * 0.4,
    age: 0, // seconds since spawn; drives the wobble phase (not gameTime,
    // so the offset is zero-mean from the storm's own spawn, not biased
    // by the global clock phase at spawn)
    throughHK: false, // set once the storm closes to <12 units: from there
    // the heading is frozen so it flies straight through HK and out the
    // far side (a homing heading flips 180 deg at the origin and the
    // storm would U-turn and oscillate on the centre, draining forever)
    inDrainSecs: 0 // ROUND 6: game-seconds spent draining over HK (backstop
    // in updateEnemies: a storm may drain for at most 25 s, whatever stalls it)
  };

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
  // clarity, lightning) uses sdt; pure visuals (deck spin, rain, puffs)
  // keep dt.
  const sdt = gameStep(dt);
  // ROUND 14 — night factors (setTyphoonNightF above): the storm's
  // Lambert parts need NO colour scaling — they follow the moonlight
  // like everything else (see the puffMats comment). What remains is
  // the emissive lifts (puffs / eyewall wall / cloud wall / rainband
  // arms), which now go to ~0 at full night instead of 15%, and the
  // rain PointsMaterial, which has no lit equivalent — its colour is
  // dimmed to 25% at full night (thin blue streaks, tiny screen area).
  // Computed once per frame, not per storm.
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

    // ROUND 14 — no night dimming here: the arms are Lambert, lit by
    // the moonlight (their emissive lift is dimmed in the per-frame
    // armMats lines below). The slowed tint is still applied.
    if (slowed) {
      for (const am of e.armMats) am.color.setHex(0xb3e5fc);
    } else {
      for (const am of e.armMats) am.color.setHex(0xfafafa);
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

    // Size follows HP — but only down to 60% of the spawn scale (ROUND 4).
    // The old formula, 1.5 + (spawnScale - 1.5) * hpRatio, collapsed a storm
    // toward scale 1.5 (visual radius 2.4) as it took damage: measured in
    // the node harness, a spawn-7.9 storm fell to scale 3.1 (radius 5.0)
    // at 25% HP and 2.1 (radius 3.4) at 10% HP, and a single laser shrank
    // a spawn-4.2 storm from radius 10.6 to 5.5 in 3 s. The storm a player
    // is actually looking at — the one under fire, closing on HK — rendered
    // at a fraction of its intended size, which is why live verification
    // kept seeing ~30-40 px discs "no bigger than Hong Kong Island" even
    // though the spawn scale (3.3..8.7, radius 5.3..13.9) was applied
    // correctly. The storm still visibly shrinks as it is beaten down
    // (40% smaller at 0 HP), but it stays in its intended size class
    // while alive: spawn-8.7 is 6.1 at 25% HP (radius 9.7), not 3.1.
    const hpRatio = Math.max(0, e.hp / e.maxHp);
    const newScale = e.spawnScale * (0.6 + 0.4 * hpRatio);
    if (e.mesh.scale.x !== newScale) {
      e.mesh.scale.setScalar(newScale);
      e.mesh.userData.hitRadius = newScale * 1.8;
    }
    updateShadowDisc(e.mesh);

    // HP bar position — billboard to camera, scaled with the storm.
    e.hpBar.group.position.set(e.x, 2.3 + 2.6 * e.mesh.scale.x, e.z);
    e.hpBar.group.scale.setScalar(0.5 + e.mesh.scale.x * 0.8);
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
      // ROUND 14 — night (see setTyphoonNightF): the Lambert / Standard
      // fadeMats are lit by the moonlight and need no colour scaling —
      // scaling them would double-dim (lights AND colour). Only two
      // things still scale here: (a) the rain PointsMaterial, which has
      // no lit equivalent, so its colour is dimmed by nightRain; (b)
      // the emissive lifts on the Standard / Lambert mats whose
      // emissive colour is non-black (puffs, eyewall wall, cloud wall),
      // which go to ~0 at full night. The emissive base is captured
      // lazily on the first frame — every fadeMat colour / emissive is
      // set once at spawn and never mutated elsewhere (armMats are not
      // fadeMats; their colour is set in the slowed block above) — so
      // the capture is the true day value, and the per-frame write is
      // idempotent at any nightF.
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

    // --- 3D storm animation ---
    // Decks rotate counterclockwise at different speeds (differential rotation)
    for (const deck of e.decks) {
      deck.rotation.z += dt * deck.userData.spin * (slowed ? 0.5 : 1);
    }
    e.mesh.rotation.y += dt * 0.6;
    // Funnel wobbles and spins faster than the decks
    const funnel = e.mesh.userData.funnel;
    if (funnel) {
      funnel.rotation.y += dt * 3.2;
      funnel.rotation.z = Math.sin(state.gameTime * 1.3 + e.wobblePhase) * 0.05;
    }
    // Eyewall pulses with storm intensity
    e.eyewallMat.opacity = 0.9 * (0.4 + hpRatio * 0.6) * (0.9 + Math.sin(state.gameTime * 4) * 0.1) * e.clarity;
    e.funnelMat.opacity = 0.38 * (0.3 + hpRatio * 0.7) * e.clarity;
    // Round 14 — the torus + funnel are Lambert now (see spawnEnemy),
    // lit by the moonlight, so no colour dim is applied here (their
    // colours are the spawn-time constants, white / 0xdfe8f0).
    for (const am of e.armMats) {
      am.opacity = (am._bop || 0.2) * (0.3 + hpRatio * 0.7) * e.clarity;
      // Round 14 — night: the rainband arms are Lambert with a 0.25
      // emissive lift (set at spawn); the lift now goes to ~0 at full
      // night (nightEmissive = 1 - nightF), so the bands are lit by
      // the moonlight like the puffs.
      am.emissiveIntensity = 0.25 * nightEmissive;
    }
    // Wind streak particles orbit (differential: inner faster)
    if (e.mesh.userData.particles) {
      for (const pd of e.mesh.userData.particles) {
        pd.angle += dt * pd.speed * (slowed ? 0.5 : 1);
        pd.mesh.position.x = Math.cos(pd.angle) * pd.radius;
        pd.mesh.position.z = Math.sin(pd.angle) * pd.radius;
      }
    }
    // Rain curtain: fall + swirl, recycled in place (no allocation)
    const rain = e.mesh.userData.rain;
    const rainData = e.mesh.userData.rainData;
    if (rain && rainData) {
      const pos = rain.geometry.attributes.position;
      const arr = pos.array;
      for (let k = 0; k < rainData.length; k++) {
        const rd = rainData[k];
        let y = arr[k * 3 + 1] - rd.speed * dt;
        if (y < -2.2) y = 2.2; // recycle to the cloud top (full-stack range)
        rd.angle += dt * rd.swirl;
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

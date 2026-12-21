import * as THREE from 'three';
import { towers, buildings } from './towers.js';
import { getStructConfig } from '../core/state.js';

// ==================== NIGHT LIGHTS (round 16) ====================
// Night readability (audit §11): structures stay readable under
// moonlight by silhouette; emissive is reserved for windows, lamps
// and accents — never whole glowing bodies or discs. Per structure:
//   1. a small accent glow sprite (0.32 u; round 17 shrank it from
//      0.8 u after the live check read them as huge glowing balls)
//      just above the structure's centre — a position marker, not a
//      halo that swallows the building;
//   2. a warm ground light pool at 0.72x the config footprint
//      radius, low opacity;
//   3. an emissive boost of the structure's own static lit windows
//      (window strips, atrium glass, clock faces, CheungKong window
//      texture). Materials animated per frame in towers.js (beacons,
//      cores, mast/antenna lights, dish core, freeze crystal) are
//      excluded so the boost never fights their blink/pulse.
// Round 20: against the darkened blue night terrain these were
// nearly invisible (marker opacity 0.22, pool 0.09, windows x2.2),
// so all three are raised — marker 0.32 u at 0.34, pool 0.72x
// footprint at 0.14, lit windows x2.6 at full night — warm points
// and windows carrying the read, still far below the round-13
// glowing discs. Day is untouched (opacities 0, boost x1).
// Round 22: warm lights still faint at the round-21 midpoint, so
// brightness rises again without size doing the work — marker
// colour x1.35 at 0.58 opacity (0.40 u), pool colour x1.15 at
// 0.27 (same 0.85x footprint), lit windows x4.2 at full night.
// Points and windows, not glow balls or discs.
// Round 23: still faint live — brightness up again, size held
// (marker stays 0.40 u, pool stays 0.85x footprint): marker colour
// x1.7 at 0.68 opacity, pool colour x1.45 at 0.34, lit windows
// x5.4 at full night. fog:false on marker/pool so distance fog
// stops washing the warm points toward blue (same culprit as the
// city points in seasons.js). Day untouched (opacity 0, boost x1).
// Round 25: windows x6.4 and marker colour x2.0 at 0.75 opacity,
// marker size held at 0.40 u and the ground pool held — stronger
// points/windows, no bigger balls or discs.
// Round 26: warm read still faint live — windows x8.0, marker
// colour x2.5 at 0.85 opacity (size still 0.40 u), pool colour
// x1.9 at 0.42 opacity (footprint still 0.85x). Day untouched.
// The round-13 version used a 2.6 u sprite at 0.85 opacity and a
// 4.0 u diameter pool — at the rebuilt 1.6-2.4 u structure scale that
// is a glowing disc bigger than the building. Markers attach lazily,
// once per structure; sprite materials are per structure, the pool
// material/geometry are shared and the pool is scaled per footprint.
const MARKER_COLORS = {
  LaserTower: 0x4fc3f7, FreezeTower: 0x81d4fa, RepelTower: 0xff8a65,
  PowerPlant: 0x66bb6a, NuclearPlant: 0x00e676, University: 0xffd54f,
  ResearchCenter: 0x4fc3f7, CheungKong: 0xffd54f
};
const SEA_BUILT = new Set(['LaserTower', 'FreezeTower', 'RepelTower']);
// userData keys whose materials updateTowers animates every frame.
const ANIMATED_KEYS = ['mastLight', 'beacon', 'core', 'antennaLight', 'dishCore', 'frostMat'];

let _glowTex = null;
let _poolMat = null;
const _poolGeom = new THREE.CircleGeometry(1, 28); // unit radius, scaled to cfg.radius
const _markerMats = []; // per-structure sprite materials (opacity driven per frame)
const _emissiveBoosts = []; // { mat, base } — static emissive mats, brightened at night
const _seenMats = new Set(); // shared mats (e.g. window strips) boosted once

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.35)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function initNightLights() {
  if (_glowTex) return;
  _glowTex = makeGlowTexture();
  _poolMat = new THREE.MeshBasicMaterial({
    map: _glowTex, color: new THREE.Color(0xffb84d).multiplyScalar(1.9), transparent: true, opacity: 0, fog: false, // round 26: warmer pool, same footprint, no fog wash
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
}

function ensureNightMarkers(s) {
  if (s._nightInit || !_glowTex) return;
  s._nightInit = true;
  const color = MARKER_COLORS[s.type] ?? 0xffc46b;
  const centerY = s.mesh.userData.centerOffset ? s.mesh.userData.centerOffset.y : 0.95;
  const radius = getStructConfig(s.type)?.radius ?? 0.9;

  const spriteMat = new THREE.SpriteMaterial({
    map: _glowTex, color: new THREE.Color(color).multiplyScalar(2.5), transparent: true, opacity: 0, fog: false, // round 26: brighter point, same size
    depthWrite: false, blending: THREE.AdditiveBlending
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'nightMarker';
  sprite.position.set(0, centerY + 0.35, 0);
  sprite.scale.setScalar(0.40); // round 22: 0.38 -> 0.40, visible point not a ball
  sprite.renderOrder = 5;
  s.mesh.add(sprite);
  _markerMats.push(spriteMat);

  const pool = new THREE.Mesh(_poolGeom, _poolMat);
  pool.name = 'nightPool';
  pool.rotation.x = -Math.PI / 2;
  // Sea towers: just above the deck (top 0.20). Land: on the ground.
  pool.position.y = SEA_BUILT.has(s.type) ? 0.22 : 0.05;
  pool.scale.setScalar(radius * 0.85); // round 21: 0.72x -> 0.85x footprint
  pool.renderOrder = 4;
  s.mesh.add(pool);

  // Static emissive boost (see the header): skip anything animated.
  const skip = new Set();
  for (const k of ANIMATED_KEYS) {
    const v = s.mesh.userData[k];
    if (!v) continue;
    if (v.isMesh) skip.add(v.material);
    else if (v.isMaterial) skip.add(v);
    else if (Array.isArray(v)) for (const m of v) if (m && m.isMesh) skip.add(m.material);
  }
  s.mesh.traverse((c) => {
    if (!c.isMesh || c.name === 'nightPool') return;
    const mats = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of mats) {
      // Skip unlit mats and mats whose emissive is black (every
      // Standard material HAS an .emissive Color — default black).
      if (!m || !m.emissive || m.emissive.getHex() === 0x000000 || m.emissiveIntensity <= 0) continue;
      if (skip.has(m) || _seenMats.has(m)) continue;
      _seenMats.add(m);
      _emissiveBoosts.push({ mat: m, base: m.emissiveIntensity });
    }
  });
}

/** Per-frame night update (called from updateSeasons with nightF 0..1). */
export function updateNightLights(nightF) {
  if (!_glowTex) return; // initNightLights not called yet
  for (const s of towers) ensureNightMarkers(s);
  for (const s of buildings) ensureNightMarkers(s);
  for (const m of _markerMats) m.opacity = nightF * 0.85; // round 26: was 0.75
  _poolMat.opacity = nightF * 0.42; // round 26: was 0.34
  for (const b of _emissiveBoosts) b.mat.emissiveIntensity = b.base * (1 + nightF * 7.0); // round 26: windows x6.4 -> x8.0 at full night; x1 by day
}

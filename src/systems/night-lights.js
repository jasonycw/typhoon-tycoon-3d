import * as THREE from 'three';
import { towers, buildings } from './towers.js';

// ==================== NIGHT LIGHTS (round 13) ====================
//
// Jason, round 13: at night you cannot see what was built — the towers'
// and buildings' bodies are MeshStandardMaterial with no (or tiny)
// emissive, so once the sun goes down they go dark except for a few
// small emissive bits (bridge windows, beacons, cores), and there is
// nothing marking a structure's position from the Region camera.
//
// This module (imported from seasons.js, which drives day/night) gives
// every placed structure three night treatments, all driven by one
// nightF per frame — no per-frame traversal of the scene, no edits to
// towers.js (read-only this round):
//   1. a glow SPRITE above the structure (type-coloured, additive) —
//      the marker that reads from the Region camera;
//   2. a warm GROUND LIGHT POOL under it — towers sit on water, so the
//      pool floats just above the deck (local y 0.44, above the pontoon
//      top 0.34); buildings sit on land, so it lies on the ground
//      (local y 0.06, the group origin is already at ground height);
//   3. an emissive BOOST of the structure's own static lit windows —
//      bridge window bands, PowerPlant window strips, University
//      windows + clock faces, ResearchCenter atrium glass, the
//      CheungKong lit-window texture (shared material: boosted once for
//      all of them). Materials that updateTowers animates every frame
//      (mast lights, beacons, cores, antenna lights, dish cores, the
//      freeze crystal material) are EXCLUDED: boosting those would fight
//      the animation and be overwritten the next frame anyway.
// Markers are attached lazily, once per structure, the first frame the
// structure is seen (structures are never removed, so no cleanup is
// needed). The sprite + pool materials are shared where the colour is
// shared (one pool material, one sprite material per type); only
// opacities change per frame, so the per-frame cost is a few dozen
// scalar writes.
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
const _poolGeom = new THREE.CircleGeometry(2.0, 24);
const _markerMats = []; // per-type sprite materials (opacity driven per frame)
const _emissiveBoosts = []; // { mat, base } — static emissive mats, brightened at night
const _seenMats = new Set(); // shared mats (e.g. the CheungKong window texture) boosted once

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function initNightLights() {
  if (_glowTex) return;
  _glowTex = makeGlowTexture();
  _poolMat = new THREE.MeshBasicMaterial({
    map: _glowTex, color: 0xffc46b, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
}

function ensureNightMarkers(s) {
  if (s._nightInit || !_glowTex) return;
  s._nightInit = true;
  const color = MARKER_COLORS[s.type] ?? 0xffc46b;
  const centerY = s.mesh.userData.centerOffset ? s.mesh.userData.centerOffset.y : 1.2;

  const spriteMat = new THREE.SpriteMaterial({
    map: _glowTex, color, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.name = 'nightMarker';
  sprite.position.set(0, centerY + 1.0, 0);
  sprite.scale.setScalar(2.6);
  sprite.renderOrder = 5;
  s.mesh.add(sprite);
  _markerMats.push(spriteMat);

  const pool = new THREE.Mesh(_poolGeom, _poolMat);
  pool.name = 'nightPool';
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = SEA_BUILT.has(s.type) ? 0.44 : 0.06;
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
    if (!c.isMesh) return;
    const mats = Array.isArray(c.material) ? c.material : [c.material];
    for (const m of mats) {
      // Skip unlit mats and mats whose emissive is black (every
      // Standard material HAS an .emissive Color — default black — so
      // the emissiveIntensity check alone would collect all the shared
      // body materials too; boosting a black emissive is a no-op, but
      // there is no reason to track them).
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
  for (const m of _markerMats) m.opacity = nightF * 0.85;
  _poolMat.opacity = nightF * 0.30;
  for (const b of _emissiveBoosts) b.mat.emissiveIntensity = b.base * (1 + nightF * 1.5);
}

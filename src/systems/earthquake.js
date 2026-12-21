import * as THREE from 'three';
import { scene, camera, renderer } from '../core/three-setup.js';
import { CONFIG } from '../core/config.js';
import { getStructConfig, isStructureUnlocked, state } from '../core/state.js';
import { buildings, towers, sharedTowerGeoms, sharedTowerMats } from './towers.js';
import { effects, spawnBurst, spawnEffect } from './effects.js';
import { gridCells } from '../world/map.js';
import { playEarthquakeSound } from './audio.js';

// ==================== EARTHQUAKE SYSTEM ====================
// From Year 5, earthquakes strike land with a 3-8s red warning zone, then
// destroy buildings inside the blast radius and shake the screen.

const EARTHQUAKE_START_YEAR = 5;
const MAX_ACTIVE_QUAKES = 4;

export function syncTechAfterBuildingChange() {
  state.universityCount = buildings.filter(b => b.type === 'University').length;
  state.researchCenterCount = buildings.filter(b => b.type === 'ResearchCenter').length;
  state.hasUniversity = state.universityCount > 0;
  state.hasResearchCenter = state.researchCenterCount > 0;
  state.hasCheungKong = buildings.some(b => b.type === 'CheungKong');

  const repelConfig = getStructConfig('RepelTower');
  if (repelConfig) {
    const repelRange = repelConfig.range + (state.hasCheungKong ? (repelConfig.repelRangeBoost || 0) : 0);
    for (const tower of towers) {
      if (tower.type === 'RepelTower') tower.range = repelRange;
    }
  }

  const gatedTypes = ['FreezeTower', 'ResearchCenter', 'RepelTower', 'NuclearPlant', 'CheungKong'];
  for (const type of gatedTypes) {
    const btn = document.querySelector(`.build-btn[data-type="${type}"]`);
    if (!btn) continue;
    btn.classList.toggle('disabled', !isStructureUnlocked(type));
  }

  if (state.selectedType && !isStructureUnlocked(state.selectedType)) {
    state.selectedType = null;
    document.querySelectorAll('.build-btn').forEach(btn => btn.classList.remove('selected'));
    document.getElementById('cancelBtn').classList.add('hidden');
    const status = document.getElementById('statusMsg');
    if (status) {
      status.textContent = 'Selected structure is locked again — rebuild required tech first.';
      status.style.color = '#ff5252';
    }
  }
}

function getLandCells() {
  return gridCells.filter(c => c && c.isLand && !c.occupied);
}

function randomQuakePosition() {
  // Any unoccupied land cell in the WHOLE region (the grid covers all land
  // from the mainland to Taiwan), so quakes strike wherever buildings exist
  // — not just Hong Kong. 2D original targeted HK +/-300 px (+/-135 units);
  // the region grid generalises that to the full map.
  const landCells = getLandCells();
  if (landCells.length > 0) {
    const cell = landCells[Math.floor(Math.random() * landCells.length)];
    return { x: cell.wx, z: cell.wz };
  }
  const r = CONFIG.islandRadius * (0.8 + Math.random() * 0.2);
  const a = Math.random() * Math.PI * 2;
  return { x: Math.cos(a) * r, z: Math.sin(a) * r };
}

// Warning zone: the blast radius (20-25 u) is gameplay information,
// so the ring's outer edge is EXACTLY that radius and never pulses
// beyond it — urgency is shown by opacity, not by growing the circle
// past the area it will actually destroy.
// Thin ring (band 0.14 u) + translucent fill (opacity 0.07-0.13), no
// additive blending (it washed out to a solid disc over bright land).
// depthTest off: this is a UI warning overlay, and a flat circle at
// y=0.1 would otherwise be buried by any hillside inside the zone.
function createQuakeCircle(x, z, radius) {
  const fillGeom = new THREE.CircleGeometry(radius, 64);
  const fillMat = new THREE.MeshBasicMaterial({
    color: 0xff1744, transparent: true, opacity: 0.05,
    side: THREE.DoubleSide, depthWrite: false, depthTest: false
  });
  const fill = new THREE.Mesh(fillGeom, fillMat);
  fill.rotation.x = -Math.PI / 2;
  fill.position.set(x, 0.10, z);
  fill.renderOrder = 24;
  scene.add(fill);

  const ringGeom = new THREE.RingGeometry(radius - 0.14, radius, 96);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff5252, transparent: true, opacity: 0.65,
    side: THREE.DoubleSide, depthWrite: false, depthTest: false
  });
  const ring = new THREE.Mesh(ringGeom, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, 0.11, z);
  ring.renderOrder = 25;
  scene.add(ring);

  return { inner: fill, innerMat: fillMat, outer: ring, outerMat: ringMat };
}

const _screenVec = new THREE.Vector3();
function worldToScreen(wx, wy, wz) {
  _screenVec.set(wx, wy, wz).project(camera);
  return {
    x: (_screenVec.x * 0.5 + 0.5) * window.innerWidth,
    y: (-_screenVec.y * 0.5 + 0.5) * window.innerHeight
  };
}

function createCountdownLabel() {
  const el = document.createElement('div');
  el.className = 'quake-countdown hidden';
  document.body.appendChild(el);
  return el;
}

function showCountdownLabel(el, x, z, text) {
  if (!el) return;
  if (text === null) {
    el.classList.add('hidden');
    return;
  }
  const screen = worldToScreen(x, 0.8, z);
  el.textContent = text;
  el.style.left = screen.x + 'px';
  el.style.top = (screen.y - 10) + 'px';
  el.classList.remove('hidden');
}

function getMaxSimultaneousQuakes(year) {
  if (year < EARTHQUAKE_START_YEAR) return 0;
  if (year <= 7) return 1;
  if (year <= 12) return 2;
  if (year <= 16) return 3;
  return MAX_ACTIVE_QUAKES;
}

function getQuakeSpawnCooldown(year) {
  if (year < EARTHQUAKE_START_YEAR) return Infinity;
  if (year <= 7) return 40 + Math.random() * 30;
  if (year <= 12) return 25 + Math.random() * 25;
  if (year <= 16) return 15 + Math.random() * 20;
  return 8 + Math.random() * 15;
}

const _debrisGeom = new THREE.BoxGeometry(0.04, 0.04, 0.04);
function destroyBuilding(building) {
  const { wx, wz, type, mesh } = building;
  spawnBurst(wx, 0.35, wz, 0xff6d00, 11, 1.25);
  spawnBurst(wx, 0.35, wz, 0xff1744, 6, 1.1);
  spawnEffect(wx, 0.5, wz, 0xffab00, 0.6);
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2;
    const spd = 0.65 + Math.random() * 1.1;
    const mat = new THREE.MeshBasicMaterial({ color: 0xff6d00, transparent: true, opacity: 1 });
    const debris = new THREE.Mesh(_debrisGeom, mat);
    debris.position.set(wx, 0.35, wz);
    scene.add(debris);
    effects.push({
      mesh: debris, mat, life: 0.8, maxLife: 0.8, geom: null,
      _baseScale: 1,
      _vx: Math.cos(a) * spd, _vz: Math.sin(a) * spd,
      _vy: 0.8 + Math.random() * 1.3, _burst: true
    });
  }
  scene.remove(mesh);
  mesh.traverse(c => {
    // Structures are built from shared geometries/materials (towers.js)
    // and may carry night-lights markers — dispose only per-structure
    // resources, never the shared set other structures still use.
    if (c.name === 'nightMarker' || c.name === 'nightPool') return;
    if (c.material) {
      const mats = Array.isArray(c.material) ? c.material : [c.material];
      for (const m of mats) if (!sharedTowerMats.has(m)) m.dispose();
    }
    if (c.geometry && !sharedTowerGeoms.has(c.geometry)) c.geometry.dispose();
  });
  if (building.cell) building.cell.occupied = null;
  const idx = buildings.indexOf(building);
  if (idx !== -1) {
    const cfg = CONFIG.structures[type];
    if (cfg) {
      if (cfg.power > 0) state.powerQuota -= cfg.power;
      else state.powerUsed -= cfg.power;
    }
    buildings.splice(idx, 1);
  }
  syncTechAfterBuildingChange();
}

function triggerShockwave() {
  const sw = document.getElementById('shockwave');
  if (sw) {
    sw.classList.remove('active');
    void sw.offsetWidth;
    sw.classList.add('active');
    setTimeout(() => sw.classList.remove('active'), 1000);
  }
  state.shake = Math.min(0.9, state.shake + 0.5);
  const canvas = renderer.domElement;
  canvas.classList.remove('quake-shake');
  void canvas.offsetWidth;
  canvas.classList.add('quake-shake');
  setTimeout(() => canvas.classList.remove('quake-shake'), 900);
}

// ==================== STATE ====================
const activeQuakes = [];
let quakeSpawnTimer = 60;

export function updateEarthquakes(dt) {
  if (state.phase !== 'playing') return;
  const year = state.year;

  if (year < EARTHQUAKE_START_YEAR || year === 0) {
    cleanupAllQuakes();
    return;
  }

  const maxActive = getMaxSimultaneousQuakes(year);

  for (let i = activeQuakes.length - 1; i >= 0; i--) {
    const q = activeQuakes[i];
    q.countdown -= dt;

    if (q.countdown > 0) {
      const displayText = Math.ceil(q.countdown).toString();
      // Opacity pulse only — the ring stays at exactly the blast radius.
      const urgency = 1 - Math.min(1, q.countdown / q.maxCountdown);
      // R18 cap: fill <= 0.09, ring <= 0.75 (was 0.13 / 0.90) so the
      // warning never washes out the frame; radius unchanged/exact.
      q.meshes.innerMat.opacity = 0.04 + urgency * 0.05;
      q.meshes.outerMat.opacity = 0.45 + urgency * 0.30;
      if (q.countdown < 2) {
        const blink = 0.6 + Math.sin(q.elapsed * 20) * 0.4;
        q.meshes.innerMat.opacity *= blink;
        q.meshes.outerMat.opacity *= blink;
      }
      showCountdownLabel(q.label, q.x, q.z, displayText);
    }

    if (q.countdown <= 0 && !q.fired) {
      q.fired = true;
      playEarthquakeSound();
      triggerShockwave();
      const radius = q.radius;
      for (let bi = buildings.length - 1; bi >= 0; bi--) {
        const b = buildings[bi];
        const dist = Math.hypot(b.wx - q.x, b.wz - q.z);
        if (dist <= radius) destroyBuilding(b);
      }
      q.meshes.innerMat.color.setHex(0xffffff);
      q.meshes.innerMat.opacity = 0.18;
      q.meshes.outerMat.color.setHex(0xffffff);
      q.meshes.outerMat.opacity = 0.60;
    }

    q.elapsed += dt;

    if (q.countdown < -1.5) {
      showCountdownLabel(q.label, q.x, q.z, null);
      removeCountdownLabel(q);
      scene.remove(q.meshes.inner);
      q.meshes.innerMat.dispose();
      q.meshes.inner.geometry.dispose();
      scene.remove(q.meshes.outer);
      q.meshes.outerMat.dispose();
      q.meshes.outer.geometry.dispose();
      activeQuakes.splice(i, 1);
    }
  }

  quakeSpawnTimer -= dt;
  if (quakeSpawnTimer <= 0 && activeQuakes.length < maxActive) {
    const spawnChance = activeQuakes.length / maxActive;
    if (Math.random() > spawnChance) {
      spawnEarthquake(year);
    }
    quakeSpawnTimer = getQuakeSpawnCooldown(year);
  }
}

function spawnEarthquake(year) {
  const pos = randomQuakePosition();
  // Blast radius 20-25 units (mean 22.5): the 2D original's radius 50 px x
  // 0.45 units/px. Same proportion of the HK danger radius as the original
  // (50/165 = 30%). Was 2-4.5 units on the old 30-unit map.
  const radius = 20 + Math.random() * 5;
  const countdown = 3 + Math.random() * 5;
  const meshes = createQuakeCircle(pos.x, pos.z, radius);
  activeQuakes.push({
    x: pos.x, z: pos.z, radius, countdown, maxCountdown: countdown,
    elapsed: 0, fired: false, label: createCountdownLabel(), meshes
  });
}

function removeCountdownLabel(q) {
  if (q.label) {
    q.label.remove();
    q.label = null;
  }
}

function cleanupAllQuakes() {
  for (const q of activeQuakes) {
    showCountdownLabel(q.label, q.x, q.z, null);
    removeCountdownLabel(q);
    scene.remove(q.meshes.inner);
    q.meshes.innerMat.dispose();
    q.meshes.inner.geometry.dispose();
    scene.remove(q.meshes.outer);
    q.meshes.outerMat.dispose();
    q.meshes.outer.geometry.dispose();
  }
  activeQuakes.length = 0;
}

export function resetEarthquakes() {
  cleanupAllQuakes();
  quakeSpawnTimer = 60;
}

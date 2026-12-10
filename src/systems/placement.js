import * as THREE from 'three';
import { scene, camera, renderer } from '../core/three-setup.js';
import { state, getStructConfig, meetsRequirements, isStructureUnlocked } from '../core/state.js';
import {
  gridCells, isOnMap, isSeaAt, groundHeight, getTerrainMesh,
  GRID_CELL, GRID_NX, GRID_NZ, WORLD_MIN_X, WORLD_MIN_Z
} from '../world/map.js';
import { removeSceneryAt } from './scenery.js';
import { towers, buildings, createTowerMesh, createBuildingMesh, updatePower } from './towers.js';
import { spawnEffect } from './effects.js';
import { setStatus, updateUI } from './ui.js';
import { playBuildSound } from './audio.js';

// ==================== INPUT HANDLING ====================
// Click vs drag: OrbitControls owns left-drag orbit, so a placement click is
// a pointerdown/up pair that barely moved and was quick. Works for mouse,
// touch tap, and pen alike.
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let downPos = null;
let downTime = 0;

// Rectangular grid over the whole region (world/map.js contract):
// GRID_CELL = 4, GRID_NX = 108, GRID_NZ = 68, row-major index = ix*GRID_NZ+iz,
// ix = floor((wx - WORLD_MIN_X) / GRID_CELL). Placement works on any
// land/sea cell in the region, not just the old +/-7-cell harbour square.
export function getGridCell(worldX, worldZ) {
  const ix = Math.floor((worldX - WORLD_MIN_X) / GRID_CELL);
  const iz = Math.floor((worldZ - WORLD_MIN_Z) / GRID_CELL);
  if (ix < 0 || ix >= GRID_NX || iz < 0 || iz >= GRID_NZ) return null;
  return gridCells[ix * GRID_NZ + iz] || null;
}

function getPointerWorld(event) {
  mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  // Water plane (y=0): the visible surface over the sea, and the
  // fallback for any ray that hits no terrain. Its distance along the
  // ray is needed for the nearest-surface comparison below.
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const planePoint = new THREE.Vector3();
  const hasPlane = raycaster.ray.intersectPlane(plane, planePoint) !== null;
  const planeDist = hasPlane ? raycaster.ray.origin.distanceTo(planePoint) : Infinity;
  // Terrain hit across the WHOLE region, nearest first. ROUND 6: the old
  // code raycast ONLY the fine local patch (+-20 units, map.js
  // createMap), so every click beyond it fell through to the y=0 plane:
  // the ghost and the placed structure landed h/tan(depression) away
  // from the cursor — mean 9.8 u (max 63 u) from the default camera,
  // 3.7 u from Region — and 12% of far-land clicks from the default
  // camera landed off-map and were rejected, so far-inland clicks
  // "did not build". The coarse regional strips in map.js cover the
  // whole 432 x 270 region (four strips around the patch, same height
  // function), so they are raycast second when the patch misses. The
  // strips are one merged ~138k-triangle mesh: ~6 ms per raycast when
  // the patch misses (measured, /tmp/r6-airport/bench.mjs), so it only
  // runs on that path — the common near-HK case still costs ~0.02 ms.
  let terrainHit = null;
  const terrain = getTerrainMesh();
  if (terrain) {
    const hits = raycaster.intersectObject(terrain, false);
    if (hits.length > 0) terrainHit = hits[0];
  }
  if (!terrainHit) {
    const distant = getDistantTerrainMesh();
    if (distant) {
      const hits = raycaster.intersectObject(distant, false);
      if (hits.length > 0) terrainHit = hits[0];
    }
  }
  // Nearest visible surface wins. Land (terrain above y=0) is nearer
  // than the water plane, so it wins; the seabed (terrain below y=0) is
  // always farther than the plane, so sea clicks keep the exact plane
  // point instead of a seabed point displaced ~0.6-1.4 u along the ray.
  // (The old code returned the seabed hit for near-HK sea clicks too —
  // a ~0.4 u error that this comparison also fixes.)
  if (terrainHit && terrainHit.distance < planeDist) return terrainHit.point;
  if (hasPlane) return planePoint;
  return null; // ray points at the sky: no ground point at all
}

/** The coarse regional terrain strips (map.js createMap, name
 *  'terrain-distant'): the whole region outside the +-20 local patch.
 *  Cached after the first lookup; re-looked-up while null so a call
 *  before createMap() has run does not pin a null forever. */
let distantTerrainMesh = null;
function getDistantTerrainMesh() {
  if (!distantTerrainMesh) distantTerrainMesh = scene.getObjectByName('terrain-distant');
  return distantTerrainMesh;
}

// ==================== COLLISION / OVERLAP CHECK ====================
export function checkPlacementOverlap(wx, wz, type) {
  const cfg = getStructConfig(type);
  if (!cfg || !cfg.radius) return false;
  for (const s of [...towers, ...buildings]) {
    const otherCfg = getStructConfig(s.type);
    if (!otherCfg || !otherCfg.radius) continue;
    const dist = Math.hypot(s.wx - wx, s.wz - wz);
    if (dist < cfg.radius + otherCfg.radius) return true;
  }
  return false;
}

export function isPlacementValid(wx, wz, type) {
  const cfg = getStructConfig(type);
  if (!cfg) return false;
  if (state.hsi < cfg.cost) return false;
  if (!meetsRequirements(type)) return false;
  if (!isOnMap(wx, wz)) return false;
  const onLand = cfg.builtOn === 'land';
  const isSea = isSeaAt(wx, wz);
  if (onLand && isSea) return false;
  if (!onLand && !isSea) return false;
  const cell = getGridCell(wx, wz);
  if (cell?.occupied) return false;
  if (checkPlacementOverlap(wx, wz, type)) return false;
  return true;
}

// ==================== STRUCTURE PLACEMENT ====================
export function placeStructure(wx, wz, type, opts = {}) {
  const cfg = getStructConfig(type);
  if (!cfg) return false;

  if (!opts.free && !isPlacementValid(wx, wz, type)) {
    if (state.hsi < cfg.cost) {
      setStatus(`Not enough HSI! Need ${cfg.cost}`, '#ff5252');
    } else if (!meetsRequirements(type)) {
      setStatus(`Requires: ${cfg.req}`, '#ff5252');
    } else if (!isOnMap(wx, wz)) {
      setStatus('Cannot build outside the map area!', '#ff5252');
    } else {
      const onLand = cfg.builtOn === 'land';
      const isSea = isSeaAt(wx, wz);
      if (onLand && isSea) setStatus('Buildings must be built on land!', '#ff5252');
      else if (!onLand && !isSea) setStatus('Towers must be built on the sea!', '#ff5252');
      else setStatus('Too close to another structure!', '#ff5252');
    }
    return false;
  }

  const isTower = cfg.builtOn === 'sea';
  const yPos = isTower ? 0.05 : Math.max(groundHeight(wx, wz), 0.05);

  removeSceneryAt(wx, wz);
  if (!opts.free) state.hsi -= cfg.cost;

  const mesh = isTower ? createTowerMesh(type) : createBuildingMesh(type);
  mesh.position.set(wx, yPos, wz);
  mesh.scale.setScalar(0.01); // start tiny for construction animation
  scene.add(mesh);

  if (cfg.power > 0) state.powerQuota += cfg.power;
  else state.powerUsed += cfg.power;

  const cell = getGridCell(wx, wz);
  const structure = {
    type,
    mesh,
    wx,
    wz,
    online: false, // set true after construction completes
    cooldown: 0,
    target: null,
    cell,
    constructing: true,
    constructStartTime: state.gameTime,
    ...(isTower ? { range: cfg.range + (type === 'RepelTower' && state.hasCheungKong ? (getStructConfig('RepelTower').repelRangeBoost || 0) : 0) } : {})
  };
  if (cell) cell.occupied = structure;

  if (isTower) {
    towers.push(structure);
  } else {
    buildings.push(structure);
    if (type === 'University') {
      state.hasUniversity = true;
      state.universityCount++;
      unlockStructure('FreezeTower');
      unlockStructure('ResearchCenter');
      setStatus('University built! Freeze Tower unlocked!', '#69f0ae');
    }
    if (type === 'ResearchCenter') {
      state.hasResearchCenter = true;
      state.researchCenterCount++;
      unlockStructure('RepelTower');
      unlockStructure('NuclearPlant');
      unlockStructure('CheungKong');
      setStatus('Research Center built! Repel Tower & Nuclear Plant unlocked!', '#69f0ae');
    }
    if (type === 'CheungKong') {
      state.hasCheungKong = true;
      const boost = getStructConfig('RepelTower').repelRangeBoost || 0;
      for (const t of towers) {
        if (t.type === 'RepelTower') t.range += boost;
      }
      setStatus('CheungKong HQ built! Repel Tower upgraded, HSI income doubled!', '#69f0ae');
    }
  }

  spawnEffect(wx, yPos + 0.4, wz, cfg.color || 0xffffff, 0.5);
  updatePower();
  playBuildSound();
  updateUI();
  return true;
}

function unlockStructure(type) {
  const btn = document.querySelector(`.build-btn[data-type="${type}"]`);
  if (btn) btn.classList.remove('disabled');
}

/** Starter building: one free Power Plant on the land cell NEAREST the Hong
 *  Kong centre (0,0) — land cells are sorted by distance to the centre, so
 *  the plant lands on the closest buildable land, not the first cell in
 *  grid order. (Whole-region grid: ~2400 land cells; sorted once at start.) */
export function placeDefaultBuildings() {
  const homeCells = gridCells.filter(c => c.isLand);
  homeCells.sort((a, b) => (a.wx * a.wx + a.wz * a.wz) - (b.wx * b.wx + b.wz * b.wz));
  for (const cell of homeCells) {
    if (placeStructure(cell.wx, cell.wz, 'PowerPlant', { free: true })) return;
  }
}

// ==================== PREVIEW GHOST + RANGE RING ====================
let previewGhost = null;
let previewValid = false;
let previewLastType = null;
let previewGhostRadius = 0; // cfg.radius of the ghost's structure (for min-screen-size scaling)
let previewRangeRing = null; // the ghost's true-scale tower range ring (never rescaled)
let rangeRing = null;
let rangeRingTimer = 0;
let rangeRingBaseOpacity = 0.55;

/** ROUND 8 — minimum screen size for the ghost: at Region (~550 units
 *  out) a true-scale Power Plant footprint is ~6 px and invisible under
 *  the cursor, even though placement itself works. Scale ONLY the
 *  footprint core (footprint + outline ring) up so its on-screen
 *  diameter is at least GHOST_MIN_PX; the tower range ring is true
 *  scale by definition (it shows real coverage) and is never scaled.
 *  Scale is >= 1 (never shrinks a close-up ghost) and capped at 12x.
 *  Called from updatePreview (on pointer move) and from updatePlacement
 *  every frame (so zooming without moving the pointer stays correct).
 *  Round 8: was 36 px / cap 8x — live at Region the ghost was "very
 *  small and pale": a Laser Tower (r 0.8, core 1.8 u = 4.3 px at
 *  Region) hit the 8x cap and only reached 34 px, and every child was
 *  flattened to 0.4 opacity by updatePreview, so the outline ring
 *  (built at 0.15) never read as an outline. Now 48 px / cap 12x,
 *  per-child base opacities (footprint 0.65, ring 0.9, range ring 0.6),
 *  a 0.35-wide ring band, and the ghost floats 0.12-0.18 above the
 *  surface instead of 0.04-0.08 (at 550 u the old 0.04-0.08 offsets
 *  are below depth-buffer resolution, so the ghost z-fought the
 *  terrain — part of the "pale"). At the default camera (121 u) the
 *  ghost is 48 px for every structure type — visible but a
 *  translucent cursor, not a wall: footprint opacity 0.65 green/red.
 *  ROUND 9 — the crescent: the flat disc is positioned at the SINGLE
 *  centre height (updatePreview: groundHeight at the cursor) with the
 *  children only 0.12/0.18 above it, but rescalePreviewGhost() blows
 *  the footprint up ~8.6x at Region (Power Plant: ring outer radius
 *  1.175 u -> 10.1 u). Across that scaled disc the Guangzhou terrain
 *  rises 1.9-2.9 u above the centre (measured against the real
 *  groundHeight, /tmp/ghostcheck/check.mjs: centre 1.47, max 3.33 at
 *  (-55,-55); 2.47-2.90 u at offset hover points) — 10-16x the 0.18
 *  raise — so the whole uphill sector of the ring sinks below the
 *  surface and only the downhill arc stays visible: a green crescent.
 *  The unscaled footprint is fine (rise 0.02 u), so the round-8
 *  scaling itself created the clipping: the bigger the disc, the more
 *  slope it spans. Fix (this round): the ghost is raised to the
 *  HIGHEST sampled terrain under its SCALED footprint + 0.35
 *  clearance, recomputed in rescalePreviewGhost() (so zooming without
 *  moving the pointer stays correct), and the ghost materials skip the
 *  depth test (renderOrder 999) so no residual mesh-vs-analytic
 *  mismatch or intervening ridge at the oblique Region angle can eat
 *  a sector. Cost of the lift at Region is ~0.5 px (0.35 u vertical
 *  subtends ~0.5 px at 550 u); at close range the scaled footprint is
 *  small, so the lift there is ~0.35 u too. Sea ghosts stay at y=0 —
 *  the water plane is flat, there is no slope to clip on. */
const GHOST_MIN_PX = 48;
const GHOST_MAX_SCALE = 12;
/** Clearance above the highest terrain sampled under the ghost's
 *  scaled footprint (round 9): covers the coarse distant mesh's
 *  interpolation error vs analytic groundHeight (~0.2 u worst case
 *  on the 13-unit relief octave) plus margin. */
const GHOST_CLEARANCE = 0.35;
/** Ring of terrain samples (round 9): 8 azimuths x 2 radii + centre. */
const GHOST_SAMPLES = 8;
function ghostBaseHeight(cx, cz, extent) {
  let maxH = groundHeight(cx, cz);
  for (const frac of [0.55, 1]) {
    for (let i = 0; i < GHOST_SAMPLES; i++) {
      const a = (i / GHOST_SAMPLES) * Math.PI * 2;
      const h = groundHeight(cx + Math.cos(a) * frac * extent, cz + Math.sin(a) * frac * extent);
      if (h > maxH) maxH = h;
    }
  }
  return maxH + GHOST_CLEARANCE;
}
function rescalePreviewGhost() {
  if (!previewGhost || !previewGhost.visible || previewGhostRadius <= 0) return;
  const dist = camera.position.distanceTo(previewGhost.position);
  if (dist <= 0) return;
  const pxPerUnit = window.innerHeight / (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  // Visual extent of the core: the outline ring's outer diameter (2r + 0.35).
  const corePx = (2 * previewGhostRadius + 0.35) * pxPerUnit;
  const s = Math.min(GHOST_MAX_SCALE, Math.max(1, GHOST_MIN_PX / corePx));
  previewGhost.children.forEach(child => {
    if (child !== previewRangeRing) child.scale.setScalar(s);
  });
  // ROUND 9: conform the ghost's height to the SCALED footprint. The
  // outline ring's outer radius ((r + 0.175) * s) is the largest child
  // extent (footprint box half-diagonal 0.85*r*s, tower cylinder
  // 0.8*r*s), so sampling out to it covers every child. Land only:
  // sea ghosts sit on the flat y=0 water plane.
  if (previewGhost.userData.isLand) {
    const extent = (previewGhostRadius + 0.175) * s;
    previewGhost.position.y = ghostBaseHeight(previewGhost.position.x, previewGhost.position.z, extent);
  }
}

function buildPreviewGhost(type) {
  const cfg = getStructConfig(type);
  if (!cfg) return null;
  const group = new THREE.Group();
  const isTower = cfg.builtOn === 'sea';
  const r = cfg.radius || 0.8;
  group.userData.isLand = !isTower; // round 9: rescalePreviewGhost() raises land ghosts to the highest terrain under the scaled footprint

  // ROUND 9: the ghost is a UI preview, not world geometry — its
  // materials skip the depth test (renderOrder 999) so terrain can
  // never occlude part of it. The terrain-conforming raise in
  // rescalePreviewGhost() keeps it physically above the ground, so
  // this only guards the residual cases (mesh-vs-analytic mismatch,
  // a ridge between the Region camera and the disc's far edge); it
  // does not make the ghost float through hills at close range.
  const footprint = new THREE.Mesh(
    isTower
      ? new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.06, 16)
      : new THREE.BoxGeometry(r * 1.2, 0.06, r * 1.2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65, depthWrite: false, depthTest: false })
  );
  footprint.position.y = 0.12; // round 8: 0.04 -> 0.12 (depth separation at Region distance)
  footprint.userData.baseOpacity = 0.65;
  footprint.renderOrder = 999;
  group.add(footprint);

  // Thick footprint ring (band 0.35 wide — round 8: was 0.2) sitting on
  // the surface. Its base opacity (0.9) is stored per child: the old
  // updatePreview flattened every child to the same 0.4/0.2, so the
  // ring never read as an outline.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(r - 0.175, r + 0.175, 32),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, depthTest: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.18; // round 8: 0.08 -> 0.18 (depth separation at Region distance)
  ring.userData.baseOpacity = 0.9;
  ring.renderOrder = 999;
  group.add(ring);

  // Range ring for towers — thick band (~0.24 wide) showing exactly what the tower will cover
  if (isTower && cfg.range) {
    const rr = new THREE.Mesh(
      new THREE.RingGeometry(cfg.range - 0.12, cfg.range + 0.12, 64),
      new THREE.MeshBasicMaterial({ color: 0x8ff4ff, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, depthTest: false })
    );
    rr.rotation.x = -Math.PI / 2;
    rr.position.y = 0.18; // round 8: 0.08 -> 0.18 (depth separation at Region distance)
    rr.userData.baseOpacity = 0.6;
    rr.renderOrder = 999;
    group.add(rr);
    previewRangeRing = rr; // true scale — rescalePreviewGhost() skips it
  }

  group.visible = false;
  scene.add(group);
  previewGhostRadius = r;
  return group;
}

function disposePreviewGhost() {
  if (!previewGhost) return;
  scene.remove(previewGhost);
  previewGhost.traverse(child => {
    if (child.material) {
      if (Array.isArray(child.material)) child.material.forEach(m => { m.dispose(); });
      else child.material.dispose();
    }
    if (child.geometry) child.geometry.dispose();
  });
  previewGhost = null;
  previewRangeRing = null;
  previewGhostRadius = 0;
}

export function clearPreviewGhost() {
  disposePreviewGhost();
  previewLastType = null;
  previewValid = false;
}

function updatePreview(event) {
  if (!state.selectedType || state.phase !== 'playing') {
    if (previewGhost) previewGhost.visible = false;
    return;
  }
  if (previewLastType !== state.selectedType) {
    disposePreviewGhost();
    previewGhost = buildPreviewGhost(state.selectedType);
    previewLastType = state.selectedType;
  }
  if (!previewGhost) return;
  const world = getPointerWorld(event);
  if (!world) { previewGhost.visible = false; return; }
  const cfg = getStructConfig(state.selectedType);
  if (!cfg) { previewGhost.visible = false; return; }
  // Ghost sits ON the surface: land at terrain height, sea at the waterline (0).
  // Round 9: for land this centre height is only the starting point —
  // rescalePreviewGhost() (below) re-raises the group to the highest
  // terrain under the SCALED footprint + 0.35, so the disc cannot clip
  // into a slope; sea ghosts stay at y=0 (flat water plane).
  const yPos = cfg.builtOn === 'land' ? Math.max(groundHeight(world.x, world.z), 0.05) : 0;
  previewGhost.position.set(world.x, yPos, world.z);
  previewGhost.visible = true;
  rescalePreviewGhost(); // minimum screen size (see above)
  const valid = isPlacementValid(world.x, world.z, state.selectedType);
  const tintColor = valid ? 0x69f0ae : 0xff1744;
  previewGhost.children.forEach(child => {
    if (child.isMesh && child.material) {
      child.material.color.setHex(tintColor);
      // Round 8: per-child base opacity (stored in userData at build),
      // halved when invalid — the old flat 0.4/0.2 wiped out the
      // ring's outline opacity and the range ring's own opacity.
      const base = child.userData.baseOpacity ?? 0.4;
      child.material.opacity = valid ? base : base * 0.5;
    }
  });
  previewValid = valid;
}

/** Show a tower's range ring for a few seconds (when inspecting a tower). */
export function showRangeRing(wx, wz, range) {
  hideRangeRing();
  rangeRingBaseOpacity = 0.55;
  rangeRing = new THREE.Mesh(
    new THREE.RingGeometry(range - 0.12, range + 0.12, 64),
    new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: rangeRingBaseOpacity, side: THREE.DoubleSide, depthWrite: false })
  );
  rangeRing.rotation.x = -Math.PI / 2;
  // Grounded: terrain height + 0.08 on land, 0.08 on the sea (towers sit on water)
  const gy = groundHeight(wx, wz);
  rangeRing.position.set(wx, gy > 0 ? gy + 0.08 : 0.08, wz);
  scene.add(rangeRing);
  rangeRingTimer = 3;
}

function hideRangeRing() {
  if (!rangeRing) return;
  scene.remove(rangeRing);
  rangeRing.material.dispose();
  rangeRing.geometry.dispose();
  rangeRing = null;
  rangeRingTimer = 0;
}

export function updatePlacement(dt) {
  // Keep the ghost at minimum screen size while the camera moves
  // (zooming without moving the pointer does not fire pointermove).
  rescalePreviewGhost();
  if (rangeRingTimer > 0) {
    rangeRingTimer -= dt;
    // Pulse the ring opacity (no per-frame allocations)
    if (rangeRing) {
      rangeRing.material.opacity = rangeRingBaseOpacity * (0.7 + 0.3 * Math.sin(state.gameTime * 4));
    }
    if (rangeRingTimer <= 0) hideRangeRing();
  }
}

function handleMapClick(event) {
  if (state.phase !== 'playing') return;
  const world = getPointerWorld(event);
  if (!world) return; // clicked the sky: no ground point
  if (state.selectedType) {
    const placedType = state.selectedType;
    if (placeStructure(world.x, world.z, placedType)) {
      setStatus(`${getStructConfig(placedType).title} built!`, '#69f0ae');
      selectStructure(null);
    }
    return;
  }
  // No selection: tapping a tower inspects it (range ring + stats)
  let best = null;
  let bestDist = 1.6;
  for (const t of towers) {
    const d = Math.hypot(t.wx - world.x, t.wz - world.z);
    if (d < bestDist) { bestDist = d; best = t; }
  }
  if (best) {
    const cfg = getStructConfig(best.type);
    showRangeRing(best.wx, best.wz, best.range);
    setStatus(`${cfg.title} — Range ${best.range} · ${best.online ? 'Online' : 'Offline'}`, '#8ff4ff');
  }
}

// ==================== STRUCTURE SELECTION ====================
export function selectStructure(type) {
  document.querySelectorAll('.build-btn').forEach(b => { b.classList.remove('selected'); });

  if (!type) {
    state.selectedType = null;
    document.getElementById('cancelBtn').classList.add('hidden');
    clearPreviewGhost();
    return;
  }

  const cfg = getStructConfig(type);
  if (!cfg) return;

  if (!isStructureUnlocked(type)) {
    state.selectedType = null;
    clearPreviewGhost();
    setStatus(`${cfg.title} is locked! Build required tech first.`, '#ff5252');
    return;
  }

  state.selectedType = type;
  document.getElementById('cancelBtn').classList.remove('hidden');
  const btn = document.querySelector(`.build-btn[data-type="${type}"]`);
  if (btn) btn.classList.add('selected');

  const area = cfg.builtOn === 'land' ? 'land (island)' : 'sea (water)';
  setStatus(
    `Placing ${cfg.title} (Cost: ${cfg.cost} HSI, Power: ${cfg.power > 0 ? '+' : ''}${cfg.power}) on ${area}`,
    '#8ff4ff'
  );
}

// ==================== DOM LISTENERS ====================
renderer.domElement.addEventListener('pointerdown', (e) => {
  downPos = { x: e.clientX, y: e.clientY };
  downTime = performance.now();
  updatePreview(e);
});
renderer.domElement.addEventListener('pointermove', updatePreview);
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downPos) return;
  const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  const elapsed = performance.now() - downTime;
  downPos = null;
  if (moved < 7 && elapsed < 400) handleMapClick(e);
});

document.addEventListener('keydown', (e) => {
  if (state.phase === 'menu' && e.key === 'Enter') {
    import('./game.js').then(m => m.startGame()).catch(() => {});
    return;
  }
  if (state.phase !== 'playing') return;
  const keyMap = {
    '1': 'PowerPlant', '2': 'LaserTower', '3': 'FreezeTower', '4': 'RepelTower',
    'q': 'NuclearPlant', 'Q': 'NuclearPlant',
    'w': 'University', 'W': 'University',
    'e': 'ResearchCenter', 'E': 'ResearchCenter',
    'r': 'CheungKong', 'R': 'CheungKong',
    'Escape': null
  };
  const type = keyMap[e.key];
  if (type !== undefined) {
    selectStructure(type);
    e.preventDefault();
  }
});

function positionTooltip(cx, cy) {
  const tip = document.getElementById('tooltip');
  const offsetX = 16;
  const rect = tip.getBoundingClientRect();
  let left = Math.min(cx + offsetX, window.innerWidth - rect.width - 8);
  left = Math.max(8, left);
  let top = cy - rect.height - 8;
  if (top < 8) top = cy + 24;
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

document.querySelectorAll('.build-btn[data-type]').forEach(btn => {
  btn.addEventListener('click', () => selectStructure(btn.dataset.type));
  btn.addEventListener('mouseenter', (e) => {
    const tip = document.getElementById('tooltip');
    const type = btn.dataset.type;
    const cfg = getStructConfig(type);
    if (!cfg) return;
    document.getElementById('tooltip-title').textContent = cfg.title;
    document.getElementById('tooltip-desc').textContent = btn.dataset.desc || '';
    const powerStr = cfg.power > 0
      ? `<span class="power-pos">+${cfg.power} Power</span>`
      : `<span class="power-neg">${cfg.power} Power</span>`;
    const costStr = `<span class="cost">${cfg.cost} HSI</span>`;
    const reqStr = cfg.req ? ` <span class="req">Requires: ${cfg.req}</span>` : '';
    document.getElementById('tooltip-stats').innerHTML = `${costStr} · ${powerStr}${reqStr}`;
    tip.classList.remove('hidden');
    positionTooltip(e.clientX, e.clientY);
  });
  btn.addEventListener('mousemove', (e) => positionTooltip(e.clientX, e.clientY));
  btn.addEventListener('mouseleave', () => document.getElementById('tooltip').classList.add('hidden'));
});

document.getElementById('cancelBtn').addEventListener('click', () => selectStructure(null));

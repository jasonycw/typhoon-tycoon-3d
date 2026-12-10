import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { CONFIG } from '../core/config.js';
import { state } from '../core/state.js';
import { terrainHeight, groundHeight, isSeaAt } from '../world/map.js';
import { effects } from './effects.js';
import { playBuildingDestroySound, playTreeDestroySound } from './audio.js';

// ==================== SCENERY: SKYLINE, TREES, BOATS ====================
// Skyline: individual boxes sharing 3 window-textured materials (lit windows
// glow at dusk via emissiveMap). Distant city skylines: one InstancedMesh.
// Trees: two InstancedMeshes (trunk + crown) so hundreds of trees cost two
// draw calls; destruction scales one instance to zero and regrowth scales it
// back up. Boats: a few hull+cabin groups bobbing on the harbour.

export const sceneryGroup = new THREE.Group();
scene.add(sceneryGroup);
export const scenery = []; // { type, worldX, worldZ, alive, ... } — mirrors 2.5D API
export const destroyedSpots = [];
export const growingTrees = [];
const REGROW_COOLDOWN = 5;
const REGROW_CHANCE_PER_SEC = 0.15;

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

// ---------- window texture (canvas-generated, shared by all skyline glass) ----------
function makeWindowTexture() {
  const cvs = document.createElement('canvas');
  cvs.width = 64;
  cvs.height = 128;
  const ctx = cvs.getContext('2d');
  ctx.fillStyle = '#20262e';
  ctx.fillRect(0, 0, 64, 128);
  for (let y = 6; y < 122; y += 10) {
    for (let x = 6; x < 58; x += 10) {
      const lit = Math.random() < 0.45;
      ctx.fillStyle = lit ? (Math.random() < 0.7 ? '#ffd98a' : '#bfe6ff') : '#39424e';
      ctx.fillRect(x, y, 6, 6);
    }
  }
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const windowTex = makeWindowTexture();
const skylineMats = [
  new THREE.MeshStandardMaterial({ color: 0x3a4a5a, roughness: 0.35, metalness: 0.55, emissive: 0xffffff, emissiveMap: windowTex, emissiveIntensity: 0.55, map: windowTex }),
  new THREE.MeshStandardMaterial({ color: 0x2c3844, roughness: 0.4, metalness: 0.5, emissive: 0xffffff, emissiveMap: windowTex, emissiveIntensity: 0.5, map: windowTex }),
  new THREE.MeshStandardMaterial({ color: 0x54423a, roughness: 0.5, metalness: 0.35, emissive: 0xffffff, emissiveMap: windowTex, emissiveIntensity: 0.5, map: windowTex })
];
const boxGeom = new THREE.BoxGeometry(1, 1, 1);

// ---------- trees (instanced) ----------
const TREE_MAX = 220;
let trunkMesh = null;
let crownMesh = null;
const treeData = []; // { x, z, y, s, alive, growT }
let treeCount = 0;

function makeTreeInstances() {
  // Trees at near-real map scale: small (~0.3-0.6 units tall), many of them.
  const trunkGeom = new THREE.CylinderGeometry(0.04, 0.06, 0.375, 5);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5d4037, roughness: 0.9 });
  trunkMesh = new THREE.InstancedMesh(trunkGeom, trunkMat, TREE_MAX);
  trunkMesh.castShadow = true;
  trunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const crownGeom = new THREE.ConeGeometry(0.32, 0.75, 7);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f7d3a, roughness: 0.85 });
  crownMesh = new THREE.InstancedMesh(crownGeom, crownMat, TREE_MAX);
  crownMesh.castShadow = true;
  crownMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // Hide all instances initially (zero scale)
  _q.identity();
  _s.setScalar(0);
  for (let i = 0; i < TREE_MAX; i++) {
    _v.set(0, -10, 0);
    _m.compose(_v, _q, _s);
    trunkMesh.setMatrixAt(i, _m);
    crownMesh.setMatrixAt(i, _m);
  }
  sceneryGroup.add(trunkMesh);
  sceneryGroup.add(crownMesh);
}

function setTreeMatrix(i, scale) {
  const t = treeData[i];
  if (!t) return;
  _q.identity();
  _s.setScalar(scale);
  _v.set(t.x, t.y + 0.1875 * scale, t.z);
  _m.compose(_v, _q, _s);
  trunkMesh.setMatrixAt(i, _m);
  _v.set(t.x, t.y + 0.7125 * scale, t.z);
  _m.compose(_v, _q, _s);
  crownMesh.setMatrixAt(i, _m);
  trunkMesh.instanceMatrix.needsUpdate = true;
  crownMesh.instanceMatrix.needsUpdate = true;
}

function isValidTreeSpot(wx, wz) {
  if (isSeaAt(wx, wz)) return false;
  const h = terrainHeight(wx, wz);
  if (h > 0.75) return false; // too steep / high for trees
  // Keep the harbour skyline strips clear of trees.
  if (Math.abs(wx) < 6 && wz > 1.6 && wz < 4.5) return false; // HK Island north shore
  if (Math.abs(wx) < 4 && wz > -2.7 && wz < 0.1) return false; // Kowloon south shore
  for (let i = 0; i < treeCount; i++) {
    const t = treeData[i];
    if (t && t.alive && Math.hypot(t.x - wx, t.z - wz) < 0.55) return false;
  }
  return true;
}

export function spawnTree(wx, wz, withGrowth) {
  if (treeCount >= TREE_MAX) return;
  const i = treeCount++;
  const y = Math.max(groundHeight(wx, wz), 0.05);
  const s = 0.7 + Math.random() * 0.7;
  treeData[i] = { x: wx, z: wz, y, s, alive: true, growT: withGrowth ? 0 : 1 };
  setTreeMatrix(i, withGrowth ? 0.01 : s);
  scenery.push({ type: 'tree', parts: [], worldX: wx, worldZ: wz, alive: true, treeIndex: i });
  if (withGrowth) growingTrees.push({ treeIndex: i, age: 0, maxAge: 0.7 });
}

// ---------- skyline ----------
function placeSkyline() {
  // Hong Kong skyline along the harbour shores only, at real map scale:
  // small (mostly 0.3-0.5 units tall, a few to 0.8) and numerous, in two
  // shoreline bands — HK Island north shore (z 1.9..4.2) and Kowloon south
  // shore (z -2.4..-0.2). Note: 0.9 spacing caps at ~21 towers on strips
  // this thin, so 0.65 spacing is used to reach the ~50-tower target.
  const spots = [];
  let attempts = 0;
  while (spots.length < 50 && attempts < 8000) {
    attempts++;
    const hk = Math.random() < 0.55;
    const wx = hk ? -5.5 + Math.random() * 11 : -3.5 + Math.random() * 7;
    const wz = hk ? 1.9 + Math.random() * 2.3 : -2.4 + Math.random() * 2.2;
    if (isSeaAt(wx, wz)) continue;
    if (terrainHeight(wx, wz) > 0.6) continue; // keep off the peaks
    let ok = true;
    for (const s of spots) {
      if (Math.hypot(s.x - wx, s.z - wz) < 0.65) { ok = false; break; }
    }
    if (!ok) continue;
    spots.push({ x: wx, z: wz });
  }
  for (const s of spots) {
    const h = 0.3 + Math.random() * Math.random() * 0.5; // mostly 0.3-0.5, a few to 0.8
    const w = 0.28 + Math.random() * 0.22;
    const d = 0.28 + Math.random() * 0.22;
    const mesh = new THREE.Mesh(boxGeom, skylineMats[Math.floor(Math.random() * skylineMats.length)]);
    const y = Math.max(groundHeight(s.x, s.z), 0.05);
    mesh.scale.set(w, h, d);
    mesh.position.set(s.x, y + h / 2, s.z);
    mesh.rotation.y = (Math.random() - 0.5) * 0.3;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    sceneryGroup.add(mesh);
    scenery.push({ type: 'building', parts: [mesh], worldX: s.x, worldZ: s.z, alive: true, height: h });
    // Rooftop beacon on the tallest towers
    if (h > 0.7 && Math.random() < 0.6) {
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.05, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xff1744 })
      );
      beacon.position.set(s.x, y + h + 0.08, s.z);
      sceneryGroup.add(beacon);
      scenery[scenery.length - 1].parts.push(beacon);
    }
  }
}

// ---------- distant skylines (Shenzhen, Guangzhou, Zhuhai/Macau, Taipei) ----------
// High-rises in every visible region, at real map scale: tiny (0.15-0.45
// units) and numerous, one InstancedMesh for all of them. They are pure
// geography, not destructible scenery, so they are NOT added to `scenery`.
// City centres were picked off the original map's land (verified in the
// build notes): Shenzhen just north of the border, Guangzhou north-west
// up the Pearl River, Zhuhai/Macau on the estuary's west bank, Taipei on
// Taiwan's north coast (with one tall Taipei-101-like tower).
const DISTANT_CITIES = [
  // cx, cz, rx, rz, count
  [0, -12, 12, 6, 120], // Shenzhen
  [-55, -55, 10, 10, 80], // Guangzhou
  [-31, 2, 9, 7, 60], // Zhuhai / Macau
  [257, -70, 5, 14, 100] // Taipei
];

function placeDistantSkylines() {
  const total = DISTANT_CITIES.reduce((n, c) => n + c[4], 0);
  const inst = new THREE.InstancedMesh(boxGeom, skylineMats[0], total);
  inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  let placed = 0;
  for (let ci = 0; ci < DISTANT_CITIES.length; ci++) {
    const [cx, cz, rx, rz, count] = DISTANT_CITIES[ci];
    const spots = [];
    let attempts = 0;
    while (spots.length < count && attempts < 3000) {
      attempts++;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random());
      const wx = cx + Math.cos(a) * rr * rx;
      const wz = cz + Math.sin(a) * rr * rz;
      if (isSeaAt(wx, wz)) continue;
      if (terrainHeight(wx, wz) > 1.2) continue; // towers follow the hillsides
      let ok = true;
      for (const s of spots) {
        if (Math.hypot(s.x - wx, s.z - wz) < 0.55) { ok = false; break; }
      }
      if (!ok) continue;
      spots.push({ x: wx, z: wz });
    }
    for (let si = 0; si < spots.length && placed < total; si++) {
      const s = spots[si];
      // Taipei 101: the first Taipei tower stands out, taller than the rest.
      const is101 = ci === 3 && si === 0;
      const h = is101 ? 0.9 : 0.15 + Math.random() * Math.random() * 0.3;
      const w = is101 ? 0.5 : 0.2 + Math.random() * 0.15;
      const d = is101 ? 0.5 : 0.2 + Math.random() * 0.15;
      const y = Math.max(groundHeight(s.x, s.z), 0.05);
      _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.6);
      _s.set(w, h, d);
      _v.set(s.x, y + h / 2, s.z);
      _m.compose(_v, _q, _s);
      inst.setMatrixAt(placed++, _m);
    }
  }
  inst.count = placed;
  inst.instanceMatrix.needsUpdate = true;
  sceneryGroup.add(inst);
}

// ---------- harbour boats ----------
// A few small ferries bobbing on the harbour water near (0,0). Simple hull
// + cabin boxes, animated in updateScenery (no per-frame allocations).
const boats = [];
let boatTime = 0;

function placeBoats() {
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.6, metalness: 0.3 });
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.5, metalness: 0.1 });
  const candidates = [
    [-2.5, 0.8], [1.5, 0.6], [3.5, 1.2], [-1, 1.6], [2.5, -0.6], [-4, 0.4]
  ];
  for (const [x, z] of candidates) {
    if (!isSeaAt(x, z)) continue; // only on open harbour water
    const g = new THREE.Group();
    const hull = new THREE.Mesh(boxGeom, hullMat);
    hull.scale.set(0.9, 0.18, 0.35);
    hull.position.y = 0.09;
    g.add(hull);
    const cabin = new THREE.Mesh(boxGeom, cabinMat);
    cabin.scale.set(0.4, 0.22, 0.28);
    cabin.position.y = 0.29;
    g.add(cabin);
    g.position.set(x, 0.06, z);
    g.rotation.y = Math.random() * Math.PI * 2;
    sceneryGroup.add(g);
    boats.push({ group: g, phase: Math.random() * Math.PI * 2, baseY: 0.06 });
  }
}

export function setupScenery() {
  makeTreeInstances();
  placeSkyline();
  placeDistantSkylines();
  placeBoats();
  // (No fake mountain ring any more: the extended regional terrain and its
  // mainland hills are the backdrop now.)
  // Trees scattered across all land
  let placed = 0;
  for (let attempt = 0; attempt < 1400 && placed < 170; attempt++) {
    const wx = (Math.random() - 0.5) * 26;
    const wz = (Math.random() - 0.5) * 26;
    if (isValidTreeSpot(wx, wz)) {
      spawnTree(wx, wz, false);
      placed++;
    }
  }
}

/** Per-frame scenery animation: growing trees + boats + window glow. */
export function updateScenery(dt) {
  boatTime += dt;
  for (const b of boats) {
    b.group.position.y = b.baseY + Math.sin(boatTime * 1.1 + b.phase) * 0.045;
    b.group.rotation.z = Math.sin(boatTime * 0.9 + b.phase) * 0.04;
    b.group.rotation.x = Math.cos(boatTime * 0.8 + b.phase) * 0.025;
  }
  for (let i = growingTrees.length - 1; i >= 0; i--) {
    const gt = growingTrees[i];
    gt.age += dt;
    const t = Math.min(1, gt.age / gt.maxAge);
    const scale = (1 - Math.pow(1 - t, 3)) + Math.sin(t * Math.PI * 2) * (1 - t) * 0.15;
    const rec = treeData[gt.treeIndex];
    if (rec) setTreeMatrix(gt.treeIndex, Math.max(0.01, rec.s * scale));
    if (t >= 1) {
      if (rec) setTreeMatrix(gt.treeIndex, rec.s);
      growingTrees.splice(i, 1);
    }
  }
  // Windows brighten as the sky darkens (storm mood 0..1)
  const glow = 0.45 + state.stormMood * 0.85;
  for (const m of skylineMats) m.emissiveIntensity = glow;
}

export function updateTreeRegrowth(dt) {
  for (const ds of destroyedSpots) ds.age += dt;
  for (let i = destroyedSpots.length - 1; i >= 0; i--) {
    const ds = destroyedSpots[i];
    if (ds.age > REGROW_COOLDOWN + 10) { destroyedSpots.splice(i, 1); continue; }
    if (ds.age > REGROW_COOLDOWN && Math.random() < REGROW_CHANCE_PER_SEC * dt) {
      const jx = ds.x + (Math.random() - 0.5) * 1.2;
      const jz = ds.z + (Math.random() - 0.5) * 1.2;
      if (isValidTreeSpot(jx, jz)) {
        spawnTree(jx, jz, true);
        destroyedSpots.splice(i, 1);
      }
    }
  }
}

export function clearTreeRegrowth() {
  destroyedSpots.length = 0;
  growingTrees.length = 0;
}

/** Rebuild the city + forest after a game restart (new random skyline). */
export function resetScenery() {
  for (const s of scenery) {
    if (s.type === 'building') {
      for (const part of s.parts) sceneryGroup.remove(part);
    }
  }
  scenery.length = 0;
  destroyedSpots.length = 0;
  growingTrees.length = 0;
  for (let i = 0; i < treeCount; i++) {
    const t = treeData[i];
    if (!t) continue;
    t.alive = true;
    setTreeMatrix(i, t.s);
    scenery.push({ type: 'tree', parts: [], worldX: t.x, worldZ: t.z, alive: true, treeIndex: i });
  }
  placeSkyline();
}

function spawnLeafBurst(x, y, z) {
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const sp = 1.5 + Math.random() * 2.5;
    const g = new THREE.SphereGeometry(0.04, 3, 3);
    const m = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x66bb6a : 0x4caf50, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    effects.push({ mesh, mat: m, life: 0.7, maxLife: 0.7, geom: g, _vx: Math.cos(a) * sp, _vz: Math.sin(a) * sp, _vy: 2 + Math.random() * 2, _burst: true });
  }
}

/** Destroy scenery within radius of a typhoon — buildings explode, trees fly. */
export function destroySceneryNear(wx, wz, radius) {
  const radiusSq = radius * radius;
  let treeHit = 0;
  let buildingHit = 0;
  for (let i = scenery.length - 1; i >= 0; i--) {
    const s = scenery[i];
    if (!s.alive) continue;
    const dx = s.worldX - wx;
    const dz = s.worldZ - wz;
    if (dx * dx + dz * dz >= radiusSq) continue;
    s.alive = false;
    if (s.type === 'tree') {
      treeHit++;
      destroyedSpots.push({ x: s.worldX, z: s.worldZ, age: 0 });
      const rec = treeData[s.treeIndex];
      if (rec) { rec.alive = false; setTreeMatrix(s.treeIndex, 0.01); }
      spawnLeafBurst(s.worldX, 0.6, s.worldZ);
      // Flying trunk + crown debris (same 0.75x scale as the live trees)
      for (let k = 0; k < 2; k++) {
        const g = k === 0 ? new THREE.CylinderGeometry(0.04, 0.05, 0.34, 5) : new THREE.ConeGeometry(0.3, 0.68, 6);
        const m = new THREE.MeshBasicMaterial({ color: k === 0 ? 0x5d4037 : 0x2f7d3a, transparent: true, opacity: 1 });
        const mesh = new THREE.Mesh(g, m);
        mesh.position.set(s.worldX, 0.6, s.worldZ);
        scene.add(mesh);
        const a = Math.random() * Math.PI * 2;
        effects.push({ mesh, mat: m, life: 1.4, maxLife: 1.4, geom: g, _tornado: true, _spin: (Math.random() - 0.5) * 8, _upSpeed: 3 + Math.random() * 3, _vx: Math.cos(a) * 2, _vz: Math.sin(a) * 2 });
      }
    } else {
      buildingHit++;
      for (const part of s.parts) sceneryGroup.remove(part);
      // Smoke flash + concrete debris
      const flashG = new THREE.SphereGeometry(0.5, 8, 8);
      const flashM = new THREE.MeshBasicMaterial({ color: 0xff8a65, transparent: true, opacity: 0.9 });
      const flash = new THREE.Mesh(flashG, flashM);
      flash.position.set(s.worldX, 0.8, s.worldZ);
      scene.add(flash);
      effects.push({ mesh: flash, mat: flashM, life: 0.4, maxLife: 0.4, geom: flashG, _explosionFlash: true });
      for (let k = 0; k < 10; k++) {
        const angle = (k / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
        const speed = 2 + Math.random() * 4;
        const dGeom = k % 3 === 0 ? new THREE.BoxGeometry(0.08, 0.08, 0.08) : new THREE.SphereGeometry(0.05 + Math.random() * 0.05, 4, 4);
        const dMat = new THREE.MeshBasicMaterial({ color: k % 2 === 0 ? 0x90a4ae : 0x607d8b, transparent: true, opacity: 1 });
        const dMesh = new THREE.Mesh(dGeom, dMat);
        dMesh.position.set(s.worldX, 0.5 + Math.random() * 0.4, s.worldZ);
        scene.add(dMesh);
        effects.push({ mesh: dMesh, mat: dMat, life: 0.9, maxLife: 0.9, geom: dGeom, _vx: Math.cos(angle) * speed, _vz: Math.sin(angle) * speed, _vy: 2 + Math.random() * 3, _burst: true, _tumbleX: (Math.random() - 0.5) * 10, _tumbleY: (Math.random() - 0.5) * 10 });
      }
    }
    scenery.splice(i, 1);
  }
  if (treeHit > 0) playTreeDestroySound();
  if (buildingHit > 0) playBuildingDestroySound();
}

/** Silently remove scenery at a position (placement clears the spot). */
export function removeSceneryAt(wx, wz) {
  for (let i = scenery.length - 1; i >= 0; i--) {
    const s = scenery[i];
    if (!s.alive || Math.hypot(s.worldX - wx, s.worldZ - wz) >= 0.6) continue;
    s.alive = false;
    if (s.type === 'tree') {
      const rec = treeData[s.treeIndex];
      if (rec) { rec.alive = false; setTreeMatrix(s.treeIndex, 0.01); }
    } else {
      for (const part of s.parts) sceneryGroup.remove(part);
    }
    scenery.splice(i, 1);
  }
}

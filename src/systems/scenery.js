import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { CONFIG } from '../core/config.js';
import { state } from '../core/state.js';
import { terrainHeight, groundHeight, isSeaAt } from '../world/map.js';
import { effects } from './effects.js';
import { playBuildingDestroySound, playTreeDestroySound } from './audio.js';

// ==================== SCENERY: SKYLINE, TREES, HOUSES, FARMLAND, BOATS ====================
// Hong Kong skyline: individual boxes sharing 3 window-textured materials
// (lit windows glow at dusk via emissiveMap). Distant city skylines: one
// InstancedMesh PER CITY, each with its own window texture, facade tint and
// height distribution, so Shenzhen / Guangzhou / Zhuhai-Macau / Taipei each
// read as a different skyline. Trees: three distinct types (broadleaf round
// canopy, conifer layered cones, palm slender trunk + flat fronds), each type
// its own InstancedMesh pair/trio, so hundreds of trees cost a handful of
// draw calls; destruction scales one instance to zero and regrowth scales it
// back up. Houses: one instanced box for walls + two instanced roof shapes
// (gabled prism, pyramid hip roof) with per-instance wall/roof colours.
// Farmland: instanced flat patches in varied greens/browns. Boats: a few
// hull+cabin groups bobbing on the harbour.
//
// DIAGNOSIS NOTE (round 2, 2026-12-10): this file generates NO mountain,
// rock or pyramid decoration — the round-1 "no fake mountain ring" claim is
// true. The only cone geometries here are tree crowns (small, green, near
// Hong Kong) and transient tree-debris effects. The grey low-poly pyramids
// seen live at the region edges come from src/world/map.js, NOT this file:
// the HILLS Gaussian bumps (HEAD map.js lines 79-88, applied in
// terrainHeight() ~lines 234-243) rendered by the coarse 1.5-unit distant
// terrain mesh (createMap() ~lines 399-409) with the flat grey-green
// map-texture.png and distance fog. The far-north hill at (-45,-95, amp
// 0.70) sits near the north mesh edge with its sun-shaded side to the
// camera, which reads as a giant dark floating pyramid. That file belongs
// to the terrain agent — see the round-2 report. (Also note: the terrain
// agent's uncommitted map.js work adds fbm relief up to ~2.45 in Taiwan
// with grey summit vertex colours; if committed as-is against the same
// 1.5-unit mesh it will make the grey pyramids worse, not better.)

export const sceneryGroup = new THREE.Group();
scene.add(sceneryGroup);
export const scenery = []; // { type, worldX, worldZ, alive, ... } — mirrors 2.5D API
export const destroyedSpots = [];
export const growingTrees = [];
const REGROW_COOLDOWN = 5;
const REGROW_CHANCE_PER_SEC = 0.15;

// Placement report (filled by setupScenery; read by the harness / report).
export const sceneryCounts = {
  trees: { broadleaf: 0, conifer: 0, palm: 0, total: 0 },
  treesByRegion: {},
  houses: 0,
  housesByCluster: {},
  farms: 0,
  cities: {},
  hkSkyline: 0
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();

// ---------- adaptive placement: fit caps to the LOCAL height field ----------
// The terrain agent's regional relief (ridged noise, mainland base ~1.0
// rising inland, Taiwan peaks ~5) makes absolute height caps brittle —
// yesterday's "lowland" is today's plateau. So every placement rule below
// fits its cap to the height distribution sampled in its own area: cities
// sit on the lower 65% of their ellipse, villages on the lower 70% of
// their neighbourhood, farms on the lower 45% of their box, trees keep off
// only the highest crests. If the terrain changes again, these adapt.
function sampleLandHeights(cx, cz, rx, rz, n = 240) {
  const hs = [];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const rr = Math.sqrt(Math.random());
    const x = cx + Math.cos(a) * rr * rx;
    const z = cz + Math.sin(a) * rr * rz;
    if (isSeaAt(x, z)) continue;
    hs.push(terrainHeight(x, z));
  }
  hs.sort((p, q) => p - q);
  return hs;
}

function percentile(sorted, f) {
  if (!sorted.length) return 1.2;
  return sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
}

// ---------- window textures (canvas-generated, shared per city) ----------
function makeWindowTexture({ litRatio = 0.45, warmRatio = 0.7, base = '#20262e', unlit = '#39424e' } = {}) {
  const cvs = document.createElement('canvas');
  cvs.width = 64;
  cvs.height = 128;
  const ctx = cvs.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 128);
  for (let y = 6; y < 122; y += 10) {
    for (let x = 6; x < 58; x += 10) {
      const lit = Math.random() < litRatio;
      ctx.fillStyle = lit ? (Math.random() < warmRatio ? '#ffd98a' : '#bfe6ff') : unlit;
      ctx.fillRect(x, y, 6, 6);
    }
  }
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGlassMaterial(tex, color, roughness, metalness, emissiveIntensity) {
  return new THREE.MeshStandardMaterial({
    color, roughness, metalness,
    emissive: 0xffffff, emissiveMap: tex, emissiveIntensity, map: tex
  });
}

// Hong Kong harbour skyline keeps the original three facade materials.
const windowTex = makeWindowTexture();
const skylineMats = [
  makeGlassMaterial(windowTex, 0x3a4a5a, 0.35, 0.55, 0.55),
  makeGlassMaterial(windowTex, 0x2c3844, 0.4, 0.5, 0.5),
  makeGlassMaterial(windowTex, 0x54423a, 0.5, 0.35, 0.5)
];
const boxGeom = new THREE.BoxGeometry(1, 1, 1);

// ---------- trees (instanced, three distinct types) ----------
// Broadleaf: round canopy sphere on a short trunk (lowland, most common).
// Conifer: two stacked cones on a short trunk (hillsides, darker green).
// Palm: tall slender trunk + wide flat frond cone (coastal lowland).
// Cones use 8 radial segments and squat proportions so they read as trees,
// not pyramids, even at distance; conifers grow in forest clusters on
// slopes, never as lone sentinels on bare summits (scatterTreesInBox keeps
// trees off each box's highest crests).
const TREE_KINDS = {
  broadleaf: { cap: 320, sMin: 0.7, sMax: 1.4 },
  conifer: { cap: 150, sMin: 0.8, sMax: 1.3 },
  palm: { cap: 110, sMin: 0.8, sMax: 1.3 }
};
const TREE_MAX = TREE_KINDS.broadleaf.cap + TREE_KINDS.conifer.cap + TREE_KINDS.palm.cap; // 580
const treeMeshes = {}; // kind -> { trunk, canopy|coneLow|coneHigh|fronds }
const kindCount = { broadleaf: 0, conifer: 0, palm: 0 };
const treeData = []; // { x, z, y, s, alive, growT, kind, kindIndex, rot }
let treeCount = 0;

const BROADLEAF_GREENS = [0x2f7d3a, 0x388e3c, 0x43a047, 0x2e7d32, 0x558b2f, 0x1b5e20];
const CONIFER_GREENS = [0x1e5c2e, 0x2e7d32, 0x1b4d24, 0x33691e, 0x244d2a];
const PALM_GREENS = [0x66bb6a, 0x7cb342, 0x9ccc65, 0x558b2f];

function hideInstances(mesh, count) {
  _q.identity();
  _s.setScalar(0);
  for (let i = 0; i < count; i++) {
    _v.set(0, -10, 0);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(i, _m);
  }
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
}

function makeTreeInstances() {
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5d4037, roughness: 0.9 });
  // Broadleaf
  const bTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.04, 0.06, 0.375, 5), trunkMat, TREE_KINDS.broadleaf.cap);
  const bCanopy = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.32, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.broadleaf.cap);
  // Conifer
  const cTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 5), trunkMat, TREE_KINDS.conifer.cap);
  const cLow = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.30, 0.62, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.conifer.cap);
  const cHigh = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.20, 0.50, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.conifer.cap);
  // Palm
  const pTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.045, 0.6, 5), trunkMat, TREE_KINDS.palm.cap);
  const pFronds = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.42, 0.20, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.palm.cap);
  treeMeshes.broadleaf = { trunk: bTrunk, canopy: bCanopy };
  treeMeshes.conifer = { trunk: cTrunk, coneLow: cLow, coneHigh: cHigh };
  treeMeshes.palm = { trunk: pTrunk, fronds: pFronds };
  for (const kind of Object.keys(treeMeshes)) {
    for (const mesh of Object.values(treeMeshes[kind])) {
      mesh.castShadow = true;
      hideInstances(mesh, TREE_KINDS[kind].cap);
      sceneryGroup.add(mesh);
    }
  }
}

function setTreeMatrix(i, scale) {
  const t = treeData[i];
  if (!t) return;
  _q.setFromAxisAngle(_up, t.rot);
  _s.setScalar(scale);
  const meshes = treeMeshes[t.kind];
  if (t.kind === 'broadleaf') {
    _v.set(t.x, t.y + 0.1875 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.trunk.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.60 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.canopy.setMatrixAt(t.kindIndex, _m);
    meshes.trunk.instanceMatrix.needsUpdate = true;
    meshes.canopy.instanceMatrix.needsUpdate = true;
  } else if (t.kind === 'conifer') {
    _v.set(t.x, t.y + 0.15 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.trunk.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.55 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.coneLow.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.95 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.coneHigh.setMatrixAt(t.kindIndex, _m);
    meshes.trunk.instanceMatrix.needsUpdate = true;
    meshes.coneLow.instanceMatrix.needsUpdate = true;
    meshes.coneHigh.instanceMatrix.needsUpdate = true;
  } else { // palm
    _v.set(t.x, t.y + 0.30 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.trunk.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.66 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.fronds.setMatrixAt(t.kindIndex, _m);
    meshes.trunk.instanceMatrix.needsUpdate = true;
    meshes.fronds.instanceMatrix.needsUpdate = true;
  }
}

function pickTreeKind(h) {
  // Hillsides -> conifer, coastal lowland -> palm, everything else broadleaf.
  let kind = 'broadleaf';
  if (h > 0.55) kind = 'conifer';
  else if (h < 0.22) kind = 'palm';
  if (kindCount[kind] >= TREE_KINDS[kind].cap) {
    kind = 'broadleaf';
    if (kindCount.broadleaf >= TREE_KINDS.broadleaf.cap) {
      if (kindCount.conifer < TREE_KINDS.conifer.cap) kind = 'conifer';
      else if (kindCount.palm < TREE_KINDS.palm.cap) kind = 'palm';
      else return null;
    }
  }
  return kind;
}

function isValidTreeSpot(wx, wz, maxH = 1.0) {
  if (isSeaAt(wx, wz)) return false;
  const h = terrainHeight(wx, wz);
  if (h > maxH) return false; // too steep / high for trees; keeps lone trees off bare summits
  // Keep the harbour skyline strips clear of trees.
  if (Math.abs(wx) < 6 && wz > 1.6 && wz < 4.5) return false; // HK Island north shore
  if (Math.abs(wx) < 4 && wz > -2.7 && wz < 0.1) return false; // Kowloon south shore
  for (let i = 0; i < treeCount; i++) {
    const t = treeData[i];
    if (t && t.alive) {
      const dx = t.x - wx;
      const dz = t.z - wz;
      if (dx * dx + dz * dz < 0.55 * 0.55) return false;
    }
  }
  for (let i = 0; i < houseCount; i++) {
    const hd = houseData[i];
    if (hd) {
      const dx = hd.x - wx;
      const dz = hd.z - wz;
      if (dx * dx + dz * dz < 0.7 * 0.7) return false; // keep trees out of villages
    }
  }
  return true;
}

export function spawnTree(wx, wz, withGrowth, kindHint) {
  if (treeCount >= TREE_MAX) return;
  let kind = null;
  // Scatter passes a region-fitted kind (see scatterTreesInBox); regrowth
  // calls without a hint and falls back to the absolute-height rule, which
  // is correct near Hong Kong where regrowth happens.
  if (kindHint && TREE_KINDS[kindHint] && kindCount[kindHint] < TREE_KINDS[kindHint].cap) kind = kindHint;
  if (!kind) kind = pickTreeKind(terrainHeight(wx, wz));
  if (!kind) return;
  const kindIndex = kindCount[kind]++;
  const i = treeCount++;
  const y = Math.max(groundHeight(wx, wz), 0.05);
  const k = TREE_KINDS[kind];
  const s = k.sMin + Math.random() * (k.sMax - k.sMin);
  treeData[i] = { x: wx, z: wz, y, s, alive: true, growT: withGrowth ? 0 : 1, kind, kindIndex, rot: Math.random() * Math.PI * 2 };
  // Per-instance canopy colour (varied greens per type).
  const meshes = treeMeshes[kind];
  if (kind === 'broadleaf') {
    _c.setHex(BROADLEAF_GREENS[Math.floor(Math.random() * BROADLEAF_GREENS.length)]);
    meshes.canopy.setColorAt(kindIndex, _c);
    meshes.canopy.instanceColor.needsUpdate = true;
  } else if (kind === 'conifer') {
    _c.setHex(CONIFER_GREENS[Math.floor(Math.random() * CONIFER_GREENS.length)]);
    meshes.coneLow.setColorAt(kindIndex, _c);
    meshes.coneLow.instanceColor.needsUpdate = true;
    _c.setHex(CONIFER_GREENS[Math.floor(Math.random() * CONIFER_GREENS.length)]);
    meshes.coneHigh.setColorAt(kindIndex, _c);
    meshes.coneHigh.instanceColor.needsUpdate = true;
  } else {
    _c.setHex(PALM_GREENS[Math.floor(Math.random() * PALM_GREENS.length)]);
    meshes.fronds.setColorAt(kindIndex, _c);
    meshes.fronds.instanceColor.needsUpdate = true;
  }
  setTreeMatrix(i, withGrowth ? 0.01 : s);
  scenery.push({ type: 'tree', parts: [], worldX: wx, worldZ: wz, alive: true, treeIndex: i });
  sceneryCounts.trees[kind]++;
  sceneryCounts.trees.total++;
  if (withGrowth) growingTrees.push({ treeIndex: i, age: 0, maxAge: 0.7 });
}

// Rejection-sample trees inside one box. Thresholds are fitted to THIS
// box's own height distribution (sampled first): the lowest 12% of the
// land reads as coastal lowland (palms), the highest ground from the 65th
// percentile up reads as hillside (conifers), the rest is broadleaf; only
// the top 8% of crests are excluded (palm belts use the lowest 20% only).
// This keeps the forest mix right whatever the terrain relief is.
function scatterTreesInBox(x0, x1, z0, z1, target, attempts, onlyLowland, regionName) {
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const hs = sampleLandHeights(cx, cz, (x1 - x0) / 2, (z1 - z0) / 2);
  const capH = percentile(hs, onlyLowland ? 0.20 : 0.92);
  const palmH = percentile(hs, 0.12);
  const coniferH = percentile(hs, 0.65);
  let placed = 0;
  for (let attempt = 0; attempt < attempts && placed < target && treeCount < TREE_MAX; attempt++) {
    const wx = x0 + Math.random() * (x1 - x0);
    const wz = z0 + Math.random() * (z1 - z0);
    if (!isValidTreeSpot(wx, wz, capH)) continue;
    const h = terrainHeight(wx, wz);
    let kindHint;
    if (onlyLowland) kindHint = 'palm';
    else if (h <= palmH) kindHint = 'palm';
    else if (h >= coniferH) kindHint = 'conifer';
    else kindHint = 'broadleaf';
    spawnTree(wx, wz, false, kindHint);
    placed++;
  }
  sceneryCounts.treesByRegion[regionName] = placed;
  return placed;
}

// ---------- Hong Kong skyline (harbour shores, destructible) ----------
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
  sceneryCounts.hkSkyline = spots.length;
}

// ---------- distant skylines: one character per city ----------
// High-rises in every visible region, at real map scale: tiny and numerous,
// one InstancedMesh per city with its own window texture, facade tint and
// height distribution. They are pure geography, not destructible scenery,
// so they are NOT added to `scenery`.
// City centres were picked off the original map's land (verified in the
// build notes): Shenzhen just north of the border, Guangzhou north-west
// up the Pearl River, Zhuhai/Macau on the estuary's west bank, Taipei on
// Taiwan's north coast (with a tiered Taipei-101-like tower).
const DISTANT_CITIES = [
  // name, cx, cz, rx, rz, count, hMin, hMax, wMin, wMax, facade, tex opts
  { name: 'Shenzhen', cx: 0, cz: -12, rx: 12, rz: 6, count: 120, hMin: 0.20, hMax: 0.55, wMin: 0.20, wMax: 0.38,
    color: 0x3d4c5e, rough: 0.3, metal: 0.6, tex: { litRatio: 0.55, warmRatio: 0.15 } }, // dense, tallest, cool blue glass
  { name: 'Guangzhou', cx: -55, cz: -55, rx: 10, rz: 10, count: 80, hMin: 0.15, hMax: 0.42, wMin: 0.22, wMax: 0.42,
    color: 0x54483c, rough: 0.5, metal: 0.35, tex: { litRatio: 0.4, warmRatio: 0.85 } }, // broader footprints, warm beige
  { name: 'Zhuhai', cx: -31, cz: 2, rx: 9, rz: 7, count: 60, hMin: 0.12, hMax: 0.30, wMin: 0.20, wMax: 0.36,
    color: 0x6a7076, rough: 0.45, metal: 0.45, tex: { litRatio: 0.35, warmRatio: 0.5, base: '#2a3138' } }, // low, pale resort white
  { name: 'Taipei', cx: 257, cz: -70, rx: 5, rz: 14, count: 100, hMin: 0.15, hMax: 0.45, wMin: 0.20, wMax: 0.36,
    color: 0x424e5c, rough: 0.4, metal: 0.5, tex: { litRatio: 0.5, warmRatio: 0.4 } } // mid-rise grey-blue, linear north-coast strip
];
const cityMats = DISTANT_CITIES.map((c) => makeGlassMaterial(makeWindowTexture(c.tex), c.color, c.rough, c.metal, 0.5));
const taipeiMat = cityMats[3];
// Every glass material brightens as the sky darkens (storm mood 0..1).
const glowMats = [...skylineMats, ...cityMats];

function placeDistantSkylines() {
  for (let ci = 0; ci < DISTANT_CITIES.length; ci++) {
    const city = DISTANT_CITIES[ci];
    const inst = new THREE.InstancedMesh(boxGeom, cityMats[ci], city.count);
    inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    // Towers sit on the lower 65% of the city's own terrain, so a city on
    // a high plateau (Guangzhou) still gets its skyline while the tallest
    // ridge crests (Taiwan) stay clear.
    const capH = percentile(sampleLandHeights(city.cx, city.cz, city.rx, city.rz), 0.65);
    city.capH = capH;
    const spots = [];
    let attempts = 0;
    while (spots.length < city.count && attempts < 3000) {
      attempts++;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random());
      const wx = city.cx + Math.cos(a) * rr * city.rx;
      const wz = city.cz + Math.sin(a) * rr * city.rz;
      if (isSeaAt(wx, wz)) continue;
      if (terrainHeight(wx, wz) > capH) continue; // towers follow the lowland
      let ok = true;
      for (const s of spots) {
        if (Math.hypot(s.x - wx, s.z - wz) < 0.55) { ok = false; break; }
      }
      if (!ok) continue;
      spots.push({ x: wx, z: wz });
    }
    let placed = 0;
    for (let si = 0; si < spots.length && placed < city.count; si++) {
      const s = spots[si];
      const h = city.hMin + Math.random() * Math.random() * (city.hMax - city.hMin);
      const w = city.wMin + Math.random() * (city.wMax - city.wMin);
      const d = city.wMin + Math.random() * (city.wMax - city.wMin);
      const y = Math.max(groundHeight(s.x, s.z), 0.05);
      _q.setFromAxisAngle(_up, (Math.random() - 0.5) * 0.6);
      _s.set(w, h, d);
      _v.set(s.x, y + h / 2, s.z);
      _m.compose(_v, _q, _s);
      inst.setMatrixAt(placed++, _m);
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    sceneryGroup.add(inst);
    sceneryCounts.cities[city.name] = placed;
  }
  placeTaipei101();
}

// Taipei 101: a tiered, tapered tower (stacked 4-sided frustums + spire),
// the tallest single landmark on the map. Pure geography, not in `scenery`.
function placeTaipei101() {
  const capH = DISTANT_CITIES[3].capH ?? 1.2;
  let spot = null;
  for (let a = 0; a < 500 && !spot; a++) {
    const x = 257 + (Math.random() - 0.5) * 6;
    const z = -70 + (Math.random() - 0.5) * 16;
    if (isSeaAt(x, z) || terrainHeight(x, z) > capH) continue;
    spot = { x, z };
  }
  if (!spot) return;
  const y = Math.max(groundHeight(spot.x, spot.z), 0.05);
  const g = new THREE.Group();
  const tiers = [
    { w: 0.52, h: 0.30 }, { w: 0.44, h: 0.24 }, { w: 0.36, h: 0.20 }, { w: 0.28, h: 0.16 }
  ];
  let ty = 0;
  for (const t of tiers) {
    const rBottom = t.w / Math.SQRT2; // 4-seg cylinder radius -> square side w
    const geom = new THREE.CylinderGeometry(rBottom * 0.82, rBottom, t.h, 4, 1);
    geom.rotateY(Math.PI / 4); // square faces to the axes
    const mesh = new THREE.Mesh(geom, taipeiMat);
    mesh.position.y = ty + t.h / 2;
    mesh.castShadow = true;
    g.add(mesh);
    ty += t.h;
  }
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.04, 0.30, 6), taipeiMat);
  spire.position.y = ty + 0.15;
  g.add(spire);
  g.position.set(spot.x, y, spot.z);
  g.rotation.y = Math.random() * Math.PI;
  sceneryGroup.add(g);
  sceneryCounts.cities['Taipei101'] = 1;
}

// ---------- houses and towns (instanced) ----------
// Walls: one instanced box, per-instance wall colour. Roofs: two instanced
// shapes — a gabled prism and a pyramid (hip) roof — per-instance roof
// colour; flat-roof houses get no roof instance. Houses within 16 units of
// Hong Kong (Lantau / outlying islands / NT villages) are destructible
// scenery (type 'building', houseIndex); inland Guangdong towns are pure
// geography, like the distant skylines.
const HOUSE_MAX = 340;
const PRISM_MAX = 200;
const PYRAMID_MAX = 140;
const houseData = []; // { x, z, y, w, d, h, roofH, roof, rot, alive, inScenery, baseIndex, roofIndex }
let houseCount = 0;
let prismCount = 0;
let pyramidCount = 0;
let houseBaseMesh = null;
let roofPrismMesh = null;
let roofPyramidMesh = null;

const WALL_COLOURS = [0xf5f0e6, 0xffffff, 0xf2e3c6, 0xd8d3c8, 0xe8c39e, 0xcfd8dc];
const ROOF_COLOURS = [0xb5533c, 0x8d3b2f, 0x5d4037, 0x37474f, 0x6d7c8a, 0x7a5c3e];

const HOUSE_CLUSTERS = [
  // cx, cz, r, n — inland Guangdong towns
  { cx: -40, cz: -30, r: 4, n: 28 },
  { cx: -70, cz: -15, r: 4, n: 26 },
  { cx: -50, cz: 20, r: 4, n: 24 },
  { cx: -95, cz: -55, r: 5, n: 26 },
  { cx: -25, cz: -50, r: 4, n: 22 },
  { cx: -110, cz: 10, r: 5, n: 24 },
  { cx: -100, cz: 20, r: 4, n: 20 },
  { cx: -60, cz: -70, r: 4, n: 20 },
  { cx: -135, cz: -30, r: 5, n: 20 },
  { cx: -40, cz: 9, r: 4, n: 12 }, // Zhuhai outskirts (clear of the tower cluster)
  // Lantau / outlying islands / New Territories villages (near HK)
  { cx: -9.5, cz: 2.5, r: 2, n: 12 }, // Lantau
  { cx: -2.5, cz: 7.5, r: 1.5, n: 8 }, // Lamma
  { cx: 7.5, cz: -3, r: 2, n: 10 }, // Sai Kung
  { cx: 9.5, cz: 1.5, r: 1, n: 5 },
  { cx: -6.5, cz: -5.5, r: 1, n: 5 },
  { cx: 4.5, cz: 8, r: 1, n: 5 },
  { cx: 0.5, cz: -7.5, r: 3.5, n: 14 }, // NT villages
  { cx: 5, cz: -9, r: 2, n: 8 }
];

function makeHouseInstances() {
  houseBaseMesh = new THREE.InstancedMesh(
    boxGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
    HOUSE_MAX);
  houseBaseMesh.castShadow = true;
  houseBaseMesh.receiveShadow = true;
  hideInstances(houseBaseMesh, HOUSE_MAX);
  // Gabled prism: 3-sided cylinder laid on its side, apex up. After the two
  // rotations the triangle spans x in [-0.433, 0.433] (base width 0.866),
  // y in [-0.25, 0.5] (height 0.75, base at -0.25), z in [-0.5, 0.5].
  const prismGeom = new THREE.CylinderGeometry(0.5, 0.5, 1, 3, 1);
  prismGeom.rotateX(Math.PI / 2);
  prismGeom.rotateZ(Math.PI);
  roofPrismMesh = new THREE.InstancedMesh(
    prismGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    PRISM_MAX);
  roofPrismMesh.castShadow = true;
  hideInstances(roofPrismMesh, PRISM_MAX);
  // Pyramid (hip) roof: 4-sided cone, rotated so the square base aligns to
  // the axes; base side 0.7071, y in [-0.5, 0.5].
  const pyramidGeom = new THREE.ConeGeometry(0.5, 1, 4);
  pyramidGeom.rotateY(Math.PI / 4);
  roofPyramidMesh = new THREE.InstancedMesh(
    pyramidGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    PYRAMID_MAX);
  roofPyramidMesh.castShadow = true;
  hideInstances(roofPyramidMesh, PYRAMID_MAX);
  sceneryGroup.add(houseBaseMesh);
  sceneryGroup.add(roofPrismMesh);
  sceneryGroup.add(roofPyramidMesh);
}

function roofMeshFor(hd) {
  if (hd.roof === 'prism') return roofPrismMesh;
  if (hd.roof === 'pyramid') return roofPyramidMesh;
  return null;
}

function setHouseMatrix(i, scale) {
  const hd = houseData[i];
  if (!hd) return;
  _q.setFromAxisAngle(_up, hd.rot);
  if (scale <= 0.01) {
    _s.setScalar(0);
    _v.set(0, -10, 0);
    _m.compose(_v, _q, _s);
    houseBaseMesh.setMatrixAt(hd.baseIndex, _m);
    const rm = roofMeshFor(hd);
    if (rm) rm.setMatrixAt(hd.roofIndex, _m);
  } else {
    _s.set(hd.w * scale, hd.h * scale, hd.d * scale);
    _v.set(hd.x, hd.y + (hd.h * scale) / 2, hd.z);
    _m.compose(_v, _q, _s);
    houseBaseMesh.setMatrixAt(hd.baseIndex, _m);
    const rm = roofMeshFor(hd);
    if (rm) {
      if (hd.roof === 'prism') {
        _s.set((hd.w * 1.06 / 0.866) * scale, (hd.roofH / 0.75) * scale, hd.d * 1.06 * scale);
        _v.set(hd.x, hd.y + hd.h * scale + (hd.roofH * scale) / 3, hd.z);
      } else { // pyramid
        _s.set((hd.w * 1.06 / 0.7071) * scale, hd.roofH * scale, (hd.d * 1.06 / 0.7071) * scale);
        _v.set(hd.x, hd.y + hd.h * scale + (hd.roofH * scale) / 2, hd.z);
      }
      _m.compose(_v, _q, _s);
      rm.setMatrixAt(hd.roofIndex, _m);
    }
  }
  houseBaseMesh.instanceMatrix.needsUpdate = true;
  roofPrismMesh.instanceMatrix.needsUpdate = true;
  roofPyramidMesh.instanceMatrix.needsUpdate = true;
}

function isValidHouseSpot(wx, wz, maxH = 0.55) {
  if (isSeaAt(wx, wz)) return false;
  if (terrainHeight(wx, wz) > maxH) return false; // villages stay on the lower ground
  if (Math.abs(wx) < 6 && wz > 1.6 && wz < 4.5) return false; // HK Island north shore
  if (Math.abs(wx) < 4 && wz > -2.7 && wz < 0.1) return false; // Kowloon south shore
  for (let i = 0; i < houseCount; i++) {
    const hd = houseData[i];
    if (hd) {
      const dx = hd.x - wx;
      const dz = hd.z - wz;
      if (dx * dx + dz * dz < 0.8 * 0.8) return false;
    }
  }
  return true;
}

function spawnHouse(wx, wz) {
  if (houseCount >= HOUSE_MAX) return;
  let roofRoll = Math.random();
  let roof = roofRoll < 0.45 ? 'prism' : roofRoll < 0.8 ? 'pyramid' : 'flat';
  // Never overflow a roof mesh: fall back to the other shape, then flat.
  if (roof === 'prism' && prismCount >= PRISM_MAX) roof = 'pyramid';
  if (roof === 'pyramid' && pyramidCount >= PYRAMID_MAX) roof = 'flat';
  const i = houseCount++;
  const y = Math.max(groundHeight(wx, wz), 0.05);
  const hd = {
    x: wx, z: wz, y,
    w: 0.35 + Math.random() * 0.25,
    d: 0.35 + Math.random() * 0.25,
    h: 0.18 + Math.random() * 0.17,
    roofH: 0.10 + Math.random() * 0.10,
    roof, rot: Math.random() * Math.PI,
    alive: true,
    inScenery: Math.hypot(wx, wz) < 16,
    baseIndex: i,
    roofIndex: roof === 'prism' ? prismCount++ : roof === 'pyramid' ? pyramidCount++ : -1
  };
  houseData[i] = hd;
  _c.setHex(WALL_COLOURS[Math.floor(Math.random() * WALL_COLOURS.length)]);
  houseBaseMesh.setColorAt(i, _c);
  houseBaseMesh.instanceColor.needsUpdate = true;
  const rm = roofMeshFor(hd);
  if (rm) {
    _c.setHex(ROOF_COLOURS[Math.floor(Math.random() * ROOF_COLOURS.length)]);
    rm.setColorAt(hd.roofIndex, _c);
    rm.instanceColor.needsUpdate = true;
  }
  setHouseMatrix(i, 1);
  if (hd.inScenery) {
    scenery.push({ type: 'building', parts: [], worldX: wx, worldZ: wz, alive: true, houseIndex: i, height: hd.h });
  }
  sceneryCounts.houses++;
}

function placeHouses() {
  for (const cl of HOUSE_CLUSTERS) {
    // Villages sit on the lower 70% of their own neighbourhood's terrain,
    // so a town on a high plateau still forms while ridge crests stay clear.
    // (Sampled at the cluster's own radius: sampling wider would bias the
    // cap below a cluster that sits on a local rise.)
    const capH = Math.max(0.3, percentile(sampleLandHeights(cl.cx, cl.cz, cl.r, cl.r), 0.7));
    let placedInCluster = 0;
    for (let attempt = 0; attempt < cl.n * 60 && placedInCluster < cl.n && houseCount < HOUSE_MAX; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * cl.r;
      const wx = cl.cx + Math.cos(a) * rr;
      const wz = cl.cz + Math.sin(a) * rr;
      if (!isValidHouseSpot(wx, wz, capH)) continue;
      spawnHouse(wx, wz);
      placedInCluster++;
    }
    sceneryCounts.housesByCluster[`${cl.cx},${cl.cz}`] = placedInCluster;
  }
}

// ---------- farmland (instanced flat patches) ----------
// Thin coloured rectangles following the terrain in the Guangdong lowlands
// and the New Territories: greens for crops, browns for ploughed / fallow
// fields. Pure geography, not in `scenery`.
const FARM_MAX = 150;
const FARM_COLOURS = [0x7da05c, 0x8fae6b, 0x6b8e4e, 0x9c7d4f, 0xa8905a, 0xb5a05e, 0x5f7f45, 0x8a6d3b];
let farmMesh = null;
let farmCount = 0;
const farmData = []; // { x, z } — spacing records for placeFarmland

function makeFarmlandInstances() {
  farmMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.02, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
    FARM_MAX);
  farmMesh.receiveShadow = true;
  hideInstances(farmMesh, FARM_MAX);
  sceneryGroup.add(farmMesh);
}

function placeFarmland() {
  const boxes = [
    { x0: -140, x1: -18, z0: -90, z1: 55 }, // Guangdong lowlands
    { x0: -10, x1: 10, z0: -13, z1: -3 } // New Territories
  ];
  // Fields sit on the lower 45% of each box's own terrain, so they follow
  // the flat lowland whatever the regional relief is.
  const caps = boxes.map((b) => percentile(
    sampleLandHeights((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, (b.x1 - b.x0) / 2, (b.z1 - b.z0) / 2), 0.45));
  let placed = 0;
  for (let attempt = 0; attempt < 4000 && placed < FARM_MAX; attempt++) {
    const bi = Math.floor(Math.random() * boxes.length);
    const b = boxes[bi];
    const wx = b.x0 + Math.random() * (b.x1 - b.x0);
    const wz = b.z0 + Math.random() * (b.z1 - b.z0);
    if (isSeaAt(wx, wz)) continue;
    const h = terrainHeight(wx, wz);
    if (h > caps[bi]) continue; // flat lowland only, so patches sit on the ground
    let ok = true;
    for (let i = 0; i < houseCount; i++) {
      const hd = houseData[i];
      if (hd) {
        const dx = hd.x - wx;
        const dz = hd.z - wz;
        if (dx * dx + dz * dz < 1.2 * 1.2) { ok = false; break; }
      }
    }
    if (!ok) continue;
    for (let i = 0; i < farmCount; i++) {
      const f = farmData[i];
      const dx = f.x - wx;
      const dz = f.z - wz;
      if (dx * dx + dz * dz < 1.6 * 1.6) { ok = false; break; }
    }
    if (!ok) continue;
    const y = Math.max(groundHeight(wx, wz), 0.05);
    _q.setFromAxisAngle(_up, Math.random() * Math.PI);
    _s.set(1.5 + Math.random() * 2.5, 1, 1.0 + Math.random() * 1.5);
    _v.set(wx, y + 0.02, wz);
    _m.compose(_v, _q, _s);
    farmMesh.setMatrixAt(farmCount, _m);
    _c.setHex(FARM_COLOURS[Math.floor(Math.random() * FARM_COLOURS.length)]);
    farmMesh.setColorAt(farmCount, _c);
    farmMesh.instanceColor.needsUpdate = true;
    farmData[farmCount] = { x: wx, z: wz };
    farmCount++;
    placed++;
  }
  farmMesh.instanceMatrix.needsUpdate = true;
  sceneryCounts.farms = placed;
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
  makeHouseInstances();
  makeFarmlandInstances();
  placeHouses();
  placeFarmland();
  placeSkyline();
  placeDistantSkylines();
  placeBoats();
  // Trees scattered across all land: Hong Kong + New Territories first
  // (near the play area, so typhoons can destroy them and regrowth can be
  // seen), then Guangdong forests, Taiwan slopes, and coastal palm belts.
  scatterTreesInBox(-13, 13, -13, 13, 150, 1600, false, 'Hong Kong / NT');
  scatterTreesInBox(-150, -15, -95, 50, 220, 7000, false, 'Guangdong forests');
  scatterTreesInBox(243, 263, -95, -40, 60, 2500, false, 'Taiwan slopes');
  scatterTreesInBox(-14, 14, -14, 14, 25, 1200, true, 'HK coast palms');
  scatterTreesInBox(-150, -10, -90, 55, 40, 2500, true, 'Guangdong coast palms');
  scatterTreesInBox(243, 263, -95, -40, 15, 800, true, 'Taiwan coast palms');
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
  // Windows brighten as the sky darkens (storm mood 0..1), in Hong Kong and
  // in every distant city.
  const glow = 0.45 + state.stormMood * 0.85;
  for (const m of glowMats) m.emissiveIntensity = glow;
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
  // Restore near-Hong-Kong houses destroyed during the game.
  for (let i = 0; i < houseCount; i++) {
    const hd = houseData[i];
    if (!hd || !hd.inScenery) continue;
    hd.alive = true;
    setHouseMatrix(i, 1);
    scenery.push({ type: 'building', parts: [], worldX: hd.x, worldZ: hd.z, alive: true, houseIndex: i, height: hd.h });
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
      if (s.houseIndex !== undefined) {
        // Instanced house: scale its wall + roof instances to zero.
        const rec = houseData[s.houseIndex];
        if (rec) { rec.alive = false; setHouseMatrix(s.houseIndex, 0.01); }
      } else {
        for (const part of s.parts) sceneryGroup.remove(part);
      }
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
    } else if (s.houseIndex !== undefined) {
      const rec = houseData[s.houseIndex];
      if (rec) { rec.alive = false; setHouseMatrix(s.houseIndex, 0.01); }
    } else {
      for (const part of s.parts) sceneryGroup.remove(part);
    }
    scenery.splice(i, 1);
  }
}

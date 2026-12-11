import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scene } from '../core/three-setup.js';
import { CONFIG } from '../core/config.js';
import { state } from '../core/state.js';
import { terrainHeight, groundHeight, isSeaAt, WORLD_MIN_X, WORLD_MAX_X, WORLD_MIN_Z, WORLD_MAX_Z } from '../world/map.js';
import { effects } from './effects.js';
import { playBuildingDestroySound, playTreeDestroySound } from './audio.js';

// ==================== SCENERY: SKYLINE, TREES, HOUSES, FARMLAND, BOATS ====================
// Hong Kong skyline: individual boxes sharing 3 window-textured materials
// (lit windows glow at dusk via emissiveMap). Distant city skylines: one
// InstancedMesh PER CITY, each with its own solid facade tint and height
// distribution, so Shenzhen / Guangzhou / Zhuhai-Macau / Taipei each
// read as a different skyline — plus one extra landmark type per city
// (Shenzhen tapered towers, Guangzhou ribbon-window slabs, Zhuhai pale
// villas). Trees: six distinct species (broadleaf round canopy, conifer
// layered cones, palm slender trunk + flat fronds, willow drooping canopy,
// umbrella flat-top acacia, bamboo clump), each its own InstancedMesh
// pair/trio/quad, so hundreds of trees cost a handful of draw calls;
// destruction scales one instance to zero and regrowth scales it back up.
// Houses: one instanced box for walls + four instanced roof shapes
// (gabled prism, pyramid hip, barrel vault, shed slab) plus rooftop
// clutter on flat roofs, with per-instance wall/roof colours, in three
// forms (house, shophouse, longhouse) and four village layouts (street,
// courtyard, disc, scatter). Farmland: instanced flat patches in varied
// greens/golds — crop rectangles, round paddy discs, Pearl Delta fish
// ponds. Boats: a few hull+cabin groups bobbing on the harbour.
//
// DIAGNOSIS NOTE (round 2, 2026-12-10): this file generates NO mountain,
// rock or pyramid decoration — the round-1 "no fake mountain ring" claim is
// true. The only cone geometries here are tree crowns (small, green, near
// Hong Kong) and transient tree-debris effects. The grey low-poly pyramids
// seen live at the region edges come from src/world/map.js, NOT this file:
// the old HILLS Gaussian bumps rendered by the coarse 1.5-unit distant
// terrain mesh. Round 3 replaced those with ridged-noise relief inside
// maskHeight() (amplitude ~7.5 mainland, ~17 Taiwan) plus a reworked
// elevation colour ramp, so the ranges are real terrain, not decoration.
//
// ROUND 3 (2026-12-10) — inland variety: six tree species (broadleaf,
// conifer, palm, willow, flat-top umbrella acacia, bamboo clump), five
// house roof shapes (gabled prism, pyramid hip, barrel vault, shed slab,
// flat with rooftop clutter), three house forms (house, shophouse,
// longhouse), four village layouts (disc, street, courtyard, scatter),
// farmland in three types (crop rectangles, round paddies, Pearl Delta
// fish ponds), and three extra city building types (Shenzhen tapered
// towers, Guangzhou strip-window slabs, Zhuhai low villas) on top of the
// four per-city skylines. Per-region mixes differ: Guangdong towns are
// street/courtyard villages with shophouses, NT villages are courtyards,
// Lantau/Lamma/Sai Kung are scattered farmsteads, Taiwan settlements are
// linear coastal streets with barrel/shed roofs. Everything stays
// instanced (one InstancedMesh per asset type); see the counts in
// sceneryCounts.

// ROUND 6 (2026-12-10) — close-up satellite feel: the round-4 "de-cone
// trees" fix was real (this file has no ConeGeometry for trees — the only
// cone here is the pyramid hip roof, line ~783) but the live close-up
// still read as low-poly green cones: the conifer is two stacked
// SHRINKING spheres (r 0.30 low, r 0.20 high), i.e. a stepped triangle
// silhouette, and every canopy is a saturated game-green (0x43a047 etc.)
// against muted satellite terrain. Round 6: conifer becomes three
// overlapping similar-radius blobs offset sideways (a lumpy mass, no
// triangle); the umbrella disc becomes a flattened sphere (the 8-sided
// flat cylinder read as an octagon/diamond from above); palm fronds dome
// up instead of a flat disc; all tree/farm/house colours are muted to
// sit WITH the satellite palette (olive/dark greens, grey-browns,
// desaturated straw — no bright gold 0xd9b64a fields, no brick-red roofs,
// no peach walls); farm patches shrink ~25%. Same instanced meshes and
// counts (conifer +1 InstancedMesh), same placement, no systems deleted.

export const sceneryGroup = new THREE.Group();
scene.add(sceneryGroup);
export const scenery = []; // { type, worldX, worldZ, alive, ... } — mirrors 2.5D API
export const destroyedSpots = [];
export const growingTrees = [];
const REGROW_COOLDOWN = 5;
const REGROW_CHANCE_PER_SEC = 0.15;

// Placement report (filled by setupScenery; read by the harness / report).
export const sceneryCounts = {
  trees: { broadleaf: 0, conifer: 0, palm: 0, willow: 0, umbrella: 0, bamboo: 0, total: 0 },
  treesByRegion: {},
  houses: 0,
  housesByCluster: {},
  houseForms: {},
  roofs: {},
  clutter: 0,
  farms: 0,
  farmsByType: {},
  cities: {},
  hkSkyline: 0
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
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

// ---------- window textures (canvas-generated, Hong Kong skyline only;
// the distant cities use solid facades — see makeFacadeMaterial) ----------
function makeWindowTexture({ litRatio = 0.45, warmRatio = 0.7, base = '#20262e', unlit = '#39424e' } = {}) {
  const cvs = document.createElement('canvas');
  cvs.width = 64;
  cvs.height = 128;
  const ctx = cvs.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 128);
  // Grid of square windows, ~45% lit (warm / cool mix).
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

// Distant-city facades: SOLID, no window texture, no emissive. At region
// distance a 0.2-0.5-unit tower is 1-2 px, so the window texture is pure
// noise — but the glass material's emissiveMap made the whole facade glow
// (emissive up to 1.3 under the storm ramp) while metalness 0.5-0.6 with
// no env map killed the diffuse, so the towers read as semi-transparent
// glowing cubes (round-3 live report). Solid facades read as buildings;
// night lighting comes from the city-lights points in seasons.js.
// Metalness is capped at 0.3 for the same reason (no env map to reflect).
function makeFacadeMaterial(color, roughness, metalness) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: Math.min(metalness, 0.3) });
}

// Hong Kong harbour skyline keeps the original three facade materials.
const windowTex = makeWindowTexture();
const skylineMats = [
  makeGlassMaterial(windowTex, 0x3a4a5a, 0.35, 0.55, 0.55),
  makeGlassMaterial(windowTex, 0x2c3844, 0.4, 0.5, 0.5),
  makeGlassMaterial(windowTex, 0x54423a, 0.5, 0.35, 0.5)
];
const boxGeom = new THREE.BoxGeometry(1, 1, 1);

// ---------- trees (instanced, six distinct species) ----------
// Broadleaf: round canopy sphere on a short trunk (lowland, most common).
// Conifer: THREE overlapping similar-radius foliage blobs, offset
// sideways (round 6: the old two stacked SHRINKING spheres — r 0.30 low,
// r 0.20 high — silhouetted as a stepped triangle, i.e. a cone, at close
// range; three lumpy blobs of near-equal width read as a pine mass, not
// a triangle).
// Palm: tall slender trunk + wide gently domed foliage blob (coastal lowland).
// Willow: tall trunk + wide drooping canopy (flattened ellipsoid hung low,
// yellow-green — water margins, riverbanks, pond edges).
// Umbrella: tall trunk + flattened-sphere canopy (round 6: the old 8-sided
// flat cylinder read as a hard octagon/diamond from above; a squashed
// sphere is a soft canopy mass).
// Bamboo: one instanced clump of three thin tall stalks, slightly tilted
// (moist valley bottoms; reads as a grove, not a single trunk).
// Crowns are SPHERES / BLOBS, never cones: a cone silhouettes as a
// triangle, and its trunk is sub-pixel at play distance, so cone crowns
// read as green triangles floating in the air (round-3 live report).
// Squashed foliage spheres still read as a pine / palm crown from any
// distance, and the willow / umbrella / broadleaf crowns were spheres or
// discs already. Conifers grow in forest clusters on slopes, never as
// lone sentinels on bare summits (scatterTreesInBox keeps trees off each
// box's highest crests).
// COLOURS (round 6): every palette below is muted olive / dark green —
// satellite imagery is desaturated, and the old bright game-greens
// (0x43a047, 0x66bb6a, 0x9ccc65, 0xaed581) fought the terrain texture at
// close range instead of sitting in it.
const TREE_KINDS = {
  broadleaf: { cap: 250, sMin: 0.7, sMax: 1.4 },
  conifer: { cap: 130, sMin: 0.8, sMax: 1.3 },
  palm: { cap: 100, sMin: 0.8, sMax: 1.3 },
  willow: { cap: 50, sMin: 0.8, sMax: 1.3 },
  umbrella: { cap: 50, sMin: 0.8, sMax: 1.3 },
  bamboo: { cap: 40, sMin: 0.8, sMax: 1.3 }
};
const TREE_MAX = Object.values(TREE_KINDS).reduce((s, k) => s + k.cap, 0); // 610
const treeMeshes = {}; // kind -> { trunk, canopy|foliageLow|foliageHigh|fronds|disc|stalks }
const kindCount = { broadleaf: 0, conifer: 0, palm: 0, willow: 0, umbrella: 0, bamboo: 0 };
const treeData = []; // { x, z, y, s, alive, growT, kind, kindIndex, rot }
let treeCount = 0;

const BROADLEAF_GREENS = [0x3a6b35, 0x46683a, 0x4d7040, 0x33592e, 0x5a6b3a, 0x2a4a26];
const CONIFER_GREENS = [0x24492c, 0x2f5233, 0x223f27, 0x3d5a2e, 0x2c4630];
const PALM_GREENS = [0x5d7a48, 0x6b7f45, 0x7d8a52, 0x55663a];
const WILLOW_GREENS = [0x7d8a4e, 0x86945a, 0x6f7f45, 0x93a05f, 0x5f7040];
const UMBRELLA_GREENS = [0x55663a, 0x5f7040, 0x3d5a2e, 0x6f7f45];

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
  // Broadleaf (10x7 segments: the old 8x6 facets read as low-poly at close range).
  const bTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.04, 0.06, 0.375, 5), trunkMat, TREE_KINDS.broadleaf.cap);
  const bCanopy = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.32, 10, 7),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.broadleaf.cap);
  // Conifer: three overlapping similar-radius blobs, offset sideways —
  // a lumpy pine mass, NOT a stepped triangle (see the note above).
  const cTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 5), trunkMat, TREE_KINDS.conifer.cap);
  const cLowGeom = new THREE.SphereGeometry(0.30, 10, 7);
  cLowGeom.scale(1, 0.85, 1);
  const cLow = new THREE.InstancedMesh(
    cLowGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.conifer.cap);
  const cMidGeom = new THREE.SphereGeometry(0.27, 10, 7);
  cMidGeom.scale(1, 0.9, 1);
  const cMid = new THREE.InstancedMesh(
    cMidGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.conifer.cap);
  const cHighGeom = new THREE.SphereGeometry(0.23, 10, 7);
  cHighGeom.scale(1, 0.9, 1);
  const cHigh = new THREE.InstancedMesh(
    cHighGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.conifer.cap);
  // Palm: tall slender trunk + gently domed foliage blob (the old
  // 0.28-squash read as a flat disc from above).
  const pTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.045, 0.6, 5), trunkMat, TREE_KINDS.palm.cap);
  const pFrondGeom = new THREE.SphereGeometry(0.42, 10, 7);
  pFrondGeom.scale(1, 0.45, 1);
  const pFronds = new THREE.InstancedMesh(
    pFrondGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.palm.cap);
  // Willow: tall trunk + wide drooping canopy (sphere squashed flat, baked
  // into the geometry so the per-instance scale stays uniform).
  const wTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.04, 0.06, 0.5, 5), trunkMat, TREE_KINDS.willow.cap);
  const willowCanopyGeom = new THREE.SphereGeometry(0.34, 10, 7);
  willowCanopyGeom.scale(1.3, 0.55, 1.3);
  const wCanopy = new THREE.InstancedMesh(
    willowCanopyGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.willow.cap);
  // Umbrella acacia: tall trunk + flattened-sphere canopy (a silhouette
  // no other tree here has; the old 8-sided flat cylinder read as a hard
  // octagon/diamond from above).
  const uTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.055, 0.55, 5), trunkMat, TREE_KINDS.umbrella.cap);
  const uDiscGeom = new THREE.SphereGeometry(0.46, 10, 6);
  uDiscGeom.scale(1, 0.22, 1);
  const uDisc = new THREE.InstancedMesh(
    uDiscGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), TREE_KINDS.umbrella.cap);
  // Bamboo: one instanced clump of three thin stalks, slightly offset and
  // tilted, merged into a single geometry (one draw call per clump set).
  const bambooStalks = [];
  for (const [ox, oz, tilt] of [[0, 0, 0], [0.10, 0.05, 0.09], [-0.08, 0.08, -0.07]]) {
    const stalk = new THREE.CylinderGeometry(0.018, 0.026, 1.15, 5);
    stalk.rotateZ(tilt);
    stalk.translate(ox, 0, oz);
    bambooStalks.push(stalk);
  }
  const bambooGeom = mergeGeometries(bambooStalks);
  const bStalks = new THREE.InstancedMesh(
    bambooGeom,
    new THREE.MeshStandardMaterial({ color: 0x4f6338, roughness: 0.85 }), TREE_KINDS.bamboo.cap);
  treeMeshes.broadleaf = { trunk: bTrunk, canopy: bCanopy };
  treeMeshes.conifer = { trunk: cTrunk, foliageLow: cLow, foliageMid: cMid, foliageHigh: cHigh };
  treeMeshes.palm = { trunk: pTrunk, fronds: pFronds };
  treeMeshes.willow = { trunk: wTrunk, canopy: wCanopy };
  treeMeshes.umbrella = { trunk: uTrunk, disc: uDisc };
  treeMeshes.bamboo = { stalks: bStalks };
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
    // Three overlapping blobs, offset sideways so the silhouette is a
    // lumpy mass, not a triangle (round 6 — see makeTreeInstances).
    _v.set(t.x, t.y + 0.15 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.trunk.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.50 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.foliageLow.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x + 0.09 * scale, t.y + 0.78 * scale, t.z - 0.04 * scale);
    _m.compose(_v, _q, _s);
    meshes.foliageMid.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x - 0.07 * scale, t.y + 1.00 * scale, t.z + 0.05 * scale);
    _m.compose(_v, _q, _s);
    meshes.foliageHigh.setMatrixAt(t.kindIndex, _m);
    meshes.trunk.instanceMatrix.needsUpdate = true;
    meshes.foliageLow.instanceMatrix.needsUpdate = true;
    meshes.foliageMid.instanceMatrix.needsUpdate = true;
    meshes.foliageHigh.instanceMatrix.needsUpdate = true;
  } else if (t.kind === 'willow') {
    _v.set(t.x, t.y + 0.25 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.trunk.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.55 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.canopy.setMatrixAt(t.kindIndex, _m);
    meshes.trunk.instanceMatrix.needsUpdate = true;
    meshes.canopy.instanceMatrix.needsUpdate = true;
  } else if (t.kind === 'umbrella') {
    _v.set(t.x, t.y + 0.275 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.trunk.setMatrixAt(t.kindIndex, _m);
    _v.set(t.x, t.y + 0.58 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.disc.setMatrixAt(t.kindIndex, _m);
    meshes.trunk.instanceMatrix.needsUpdate = true;
    meshes.disc.instanceMatrix.needsUpdate = true;
  } else if (t.kind === 'bamboo') {
    _v.set(t.x, t.y + 0.575 * scale, t.z);
    _m.compose(_v, _q, _s);
    meshes.stalks.setMatrixAt(t.kindIndex, _m);
    meshes.stalks.instanceMatrix.needsUpdate = true;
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
  // Preference lists per height band (first kind with spare capacity wins):
  // hillsides -> conifer, coastal lowland -> palm / willow, mid ground ->
  // broadleaf with bamboo in the moist hollows and umbrella acacia in the
  // dry clearings. Absolute heights are only used for regrowth near Hong
  // Kong (where they are correct) and as a fallback when a scatter hint's
  // kind is full.
  const prefs = h > 0.55
    ? ['conifer', 'umbrella', 'broadleaf', 'bamboo', 'willow', 'palm']
    : h < 0.22
      ? ['palm', 'willow', 'broadleaf', 'bamboo', 'umbrella', 'conifer']
      : ['broadleaf', 'umbrella', 'bamboo', 'willow', 'conifer', 'palm'];
  for (const kind of prefs) {
    if (kindCount[kind] < TREE_KINDS[kind].cap) return kind;
  }
  return null;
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

// ---------- rendered-mesh height (round 14) ----------
// ROUND-14 ROOT CAUSE (floating trees at ?shot=hk): spawnTree grounded
// each tree on groundHeight() — the ANALYTIC height field — but the
// surface the player sees is the terrain MESH, a piecewise-linear
// interpolation of that same field sampled on a grid (0.4-unit steps
// inside the +-20 local patch, 1.5-unit steps outside). On convex ground
// (the Gaussian peak/blob summits around Hong Kong) the analytic value
// at a point between vertices sits ABOVE the interpolated mesh surface,
// so the trunk base floats: measured against the real mesh (node replay
// of buildGridGeometry's sampling + triangulation,
// /tmp/treemeasure/measure.mjs), 6.3% of tree-eligible spots in the HK
// box float >0.02 u (max 0.126 u; 0.175 u at Victoria Peak — ~19 px at
// the ?shot=hk camera), 32.5% of spots within 2 u of Victoria Peak.
// Concave ground sinks trees instead (invisible). The fix is to ground
// trees on the mesh surface itself: meshGroundHeight() replicates
// buildGridGeometry (map.js) exactly — same vertex axes (local 0.4,
// regional 1.5, shared edges), same max(h, -0.6) vertex clamp, same
// per-quad triangle diagonal (a,c,b) / (b,c,d) — so the tree base lands
// on the rendered surface to float precision (after-fix error 0.0000 u
// on the same sample; see /tmp/treemeasure/verify.mjs). Houses, the
// skyline and the distant cities sample the same analytic height and
// share the error, but no floating was reported for them and they are
// out of this round's scope; the function is exported for that follow-up.
// BEGIN meshGroundHeight (extracted verbatim by /tmp/treemeasure/verify.mjs)
const MESH_LOCAL_HALF = 20;
function meshAxisCoords(min, max, step) {
  const n = Math.round((max - min) / step);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(min + (i * (max - min)) / n);
  pts.push(max);
  return pts;
}
const _meshLocalX = meshAxisCoords(-MESH_LOCAL_HALF, MESH_LOCAL_HALF, 0.4);
const _meshLocalZ = meshAxisCoords(-MESH_LOCAL_HALF, MESH_LOCAL_HALF, 0.4);
const _meshWestX = meshAxisCoords(WORLD_MIN_X, -MESH_LOCAL_HALF, 1.5);
const _meshEastX = meshAxisCoords(MESH_LOCAL_HALF, WORLD_MAX_X, 1.5);
const _meshAllX = [..._meshWestX.slice(0, -1), ..._meshLocalX, ..._meshEastX.slice(1)];
const _meshWestZ = meshAxisCoords(WORLD_MIN_Z, -MESH_LOCAL_HALF, 1.5);
const _meshEastZ = meshAxisCoords(MESH_LOCAL_HALF, WORLD_MAX_Z, 1.5);
const _meshAllZ = [..._meshWestZ.slice(0, -1), ..._meshLocalZ, ..._meshEastZ.slice(1)];

function _meshBracket(axis, v) {
  if (v <= axis[0]) return 0;
  if (v >= axis[axis.length - 1]) return axis.length - 2;
  let lo = 0;
  let hi = axis.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (axis[m] <= v) lo = m; else hi = m;
  }
  return lo;
}

/** Height of the RENDERED terrain mesh at (x, z): the same vertices
 *  buildGridGeometry (map.js) builds — max(terrainHeight, -0.6) on the
 *  local 0.4-step patch inside +-20, the 1.5-step regional strips
 *  outside (shared edge vertices), triangulated (a,c,b) / (b,c,d) per
 *  quad. Identical to the mesh at its vertices (verified to 1e-15) and
 *  to the mesh surface between them, so scenery grounded on it sits on
 *  the visible ground instead of floating above it. */
export function meshGroundHeight(x, z) {
  let X, Z;
  if (Math.abs(x) <= MESH_LOCAL_HALF && Math.abs(z) <= MESH_LOCAL_HALF) {
    X = _meshLocalX; Z = _meshLocalZ;
  } else if (Math.abs(z) <= MESH_LOCAL_HALF) {
    X = x < 0 ? _meshWestX : _meshEastX; Z = _meshLocalZ;
  } else {
    X = _meshAllX; Z = _meshAllZ;
  }
  const i = _meshBracket(X, x);
  const j = _meshBracket(Z, z);
  const x0 = X[i], x1 = X[i + 1], z0 = Z[j], z1 = Z[j + 1];
  const u = (x - x0) / (x1 - x0);
  const v = (z - z0) / (z1 - z0);
  const ha = Math.max(terrainHeight(x0, z0), -0.6);
  const hb = Math.max(terrainHeight(x1, z0), -0.6);
  const hc = Math.max(terrainHeight(x0, z1), -0.6);
  const hd = Math.max(terrainHeight(x1, z1), -0.6);
  if (u + v <= 1) return ha + u * (hb - ha) + v * (hc - ha);
  return hb + (u + v - 1) * (hd - hb) + (1 - u) * (hc - hb);
}
// END meshGroundHeight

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
  // ROUND 14 — ground on the RENDERED mesh surface (meshGroundHeight),
  // not the analytic field: groundHeight() sits up to 0.17 u above the
  // interpolated mesh on convex ground (see the note above
  // meshGroundHeight), which read live as trees floating at ?shot=hk.
  const y = Math.max(meshGroundHeight(wx, wz), 0.05);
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
    meshes.foliageLow.setColorAt(kindIndex, _c);
    meshes.foliageLow.instanceColor.needsUpdate = true;
    _c.setHex(CONIFER_GREENS[Math.floor(Math.random() * CONIFER_GREENS.length)]);
    meshes.foliageMid.setColorAt(kindIndex, _c);
    meshes.foliageMid.instanceColor.needsUpdate = true;
    _c.setHex(CONIFER_GREENS[Math.floor(Math.random() * CONIFER_GREENS.length)]);
    meshes.foliageHigh.setColorAt(kindIndex, _c);
    meshes.foliageHigh.instanceColor.needsUpdate = true;
  } else if (kind === 'willow') {
    _c.setHex(WILLOW_GREENS[Math.floor(Math.random() * WILLOW_GREENS.length)]);
    meshes.canopy.setColorAt(kindIndex, _c);
    meshes.canopy.instanceColor.needsUpdate = true;
  } else if (kind === 'umbrella') {
    _c.setHex(UMBRELLA_GREENS[Math.floor(Math.random() * UMBRELLA_GREENS.length)]);
    meshes.disc.setColorAt(kindIndex, _c);
    meshes.disc.instanceColor.needsUpdate = true;
  } else if (kind === 'bamboo') {
    // Stalks share one fixed green material — no per-instance colour.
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
// land reads as coastal lowland (palms and willows on the water margins),
// the highest ground from the 65th percentile up reads as hillside
// (conifers, with umbrella acacia in the dry clearings), the mid ground is
// broadleaf with bamboo in the moist hollows; only the top 8% of crests
// are excluded (palm belts use the lowest 20% only). This keeps the forest
// mix right whatever the terrain relief is.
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
    else if (h <= palmH) kindHint = Math.random() < 0.55 ? 'palm' : 'willow';
    else if (h >= coniferH) kindHint = Math.random() < 0.85 ? 'conifer' : 'umbrella';
    else {
      const roll = Math.random();
      kindHint = roll < 0.65 ? 'broadleaf' : roll < 0.85 ? 'bamboo' : 'umbrella';
    }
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
// one InstancedMesh per city with its own solid facade tint and height
// distribution. They are pure geography, not destructible scenery,
// so they are NOT added to `scenery`.
// City centres were picked off the original map's land (verified in the
// build notes): Shenzhen just north of the border, Guangzhou north-west
// up the Pearl River, Zhuhai/Macau on the estuary's west bank, Taipei on
// Taiwan's north coast (with a tiered Taipei-101-like tower).
const DISTANT_CITIES = [
  // name, cx, cz, rx, rz, count, hMin, hMax, wMin, wMax, facade, rough, metal
  { name: 'Shenzhen', cx: 0, cz: -12, rx: 12, rz: 6, count: 120, hMin: 0.20, hMax: 0.55, wMin: 0.20, wMax: 0.38,
    color: 0x424e57, rough: 0.3, metal: 0.6 }, // dense, tallest, muted blue-grey glass
  { name: 'Guangzhou', cx: -55, cz: -55, rx: 10, rz: 10, count: 80, hMin: 0.15, hMax: 0.42, wMin: 0.22, wMax: 0.42,
    color: 0x54483c, rough: 0.5, metal: 0.35 }, // broader footprints, warm beige
  { name: 'Zhuhai', cx: -31, cz: 2, rx: 9, rz: 7, count: 60, hMin: 0.12, hMax: 0.30, wMin: 0.20, wMax: 0.36,
    color: 0x6a7076, rough: 0.45, metal: 0.45 }, // low, pale resort white
  { name: 'Taipei', cx: 257, cz: -70, rx: 5, rz: 14, count: 100, hMin: 0.15, hMax: 0.45, wMin: 0.20, wMax: 0.36,
    color: 0x424e5c, rough: 0.4, metal: 0.5 } // mid-rise grey-blue, linear north-coast strip
];
const cityMats = DISTANT_CITIES.map((c) => makeFacadeMaterial(c.color, c.rough, c.metal));
const taipeiMat = cityMats[3];
// Extra landmark materials: Guangzhou ribbon-window slabs, Zhuhai pale villas.
// Solid facades like the city towers (see makeFacadeMaterial).
const slabMat = makeFacadeMaterial(0x54483c, 0.5, 0.35);
const villaMat = makeFacadeMaterial(0x9aa5ad, 0.6, 0.2);
// Only the Hong Kong skyline glass brightens as the sky darkens (storm
// mood 0..1). The distant cities are solid facades and stay out of the
// storm ramp — that ramp is what made them glow.
const glowMats = [...skylineMats];

// Extra landmark types, one per city — genuinely different geometry, not a
// recolour of the box towers: Shenzhen tapered 4-sided towers (taller than
// the box towers), Guangzhou wide strip-window slabs (w >> d, ribbon
// windows), Zhuhai low pale villas (wide, flat, sparse windows). Taipei
// already has its 101 landmark, so it gets no extra.
const CITY_EXTRAS = [
  { name: 'Shenzhen tapered', kind: 'tapered', count: 20, hMin: 0.50, hMax: 0.95, wMin: 0.30, wMax: 0.50, gap: 0.9 },
  { name: 'Guangzhou slab', kind: 'slab', count: 20, hMin: 0.25, hMax: 0.50, wMin: 0.50, wMax: 0.85, dMin: 0.20, dMax: 0.30, gap: 0.9 },
  { name: 'Zhuhai villa', kind: 'villa', count: 20, hMin: 0.08, hMax: 0.16, wMin: 0.45, wMax: 0.75, dMin: 0.30, dMax: 0.50, gap: 0.8 },
  null
];
// Tapered tower: 4-sided frustum, square faces to the axes (like the
// Taipei 101 tiers). Radius 0.5 -> square side ~0.707 at the base.
const taperedGeom = new THREE.CylinderGeometry(0.35, 0.5, 1, 4, 1);
taperedGeom.rotateY(Math.PI / 4);

function sampleCitySpots(city, count, minGap, avoid = []) {
  const spots = [];
  let attempts = 0;
  while (spots.length < count && attempts < 3000) {
    attempts++;
    const a = Math.random() * Math.PI * 2;
    const rr = Math.sqrt(Math.random());
    const wx = city.cx + Math.cos(a) * rr * city.rx;
    const wz = city.cz + Math.sin(a) * rr * city.rz;
    if (isSeaAt(wx, wz)) continue;
    if (terrainHeight(wx, wz) > city.capH) continue; // towers follow the lowland
    let ok = true;
    for (const s of spots) {
      if (Math.hypot(s.x - wx, s.z - wz) < minGap) { ok = false; break; }
    }
    if (ok) {
      for (const s of avoid) {
        if (Math.hypot(s.x - wx, s.z - wz) < minGap) { ok = false; break; }
      }
    }
    if (!ok) continue;
    spots.push({ x: wx, z: wz });
  }
  return spots;
}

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
    const spots = sampleCitySpots(city, city.count, 0.55);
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
    // The city's extra landmark type, on its own InstancedMesh.
    const extra = CITY_EXTRAS[ci];
    if (extra) placeCityExtra(city, extra, spots);
  }
  placeTaipei101();
}

function placeCityExtra(city, extra, avoid) {
  const geom = extra.kind === 'tapered' ? taperedGeom : boxGeom;
  const mat = extra.kind === 'tapered' ? cityMats[DISTANT_CITIES.indexOf(city)]
    : extra.kind === 'slab' ? slabMat : villaMat;
  const inst = new THREE.InstancedMesh(geom, mat, extra.count);
  inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  const spots = sampleCitySpots(city, extra.count, extra.gap, avoid);
  let placed = 0;
  for (const s of spots) {
    const h = extra.hMin + Math.random() * (extra.hMax - extra.hMin);
    const w = extra.wMin + Math.random() * (extra.wMax - extra.wMin);
    const d = extra.dMin !== undefined
      ? extra.dMin + Math.random() * (extra.dMax - extra.dMin)
      : w;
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
  sceneryCounts.cities[extra.name] = placed;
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
// Walls: one instanced box, per-instance wall colour. Roofs: four instanced
// shapes — a gabled prism, a pyramid (hip) roof, a barrel vault (half
// cylinder) and a tilted shed slab — per-instance roof colour; flat-roof
// houses get no roof instance but may get a rooftop clutter box (water
// tank / AC unit). Three forms share the wall box: plain house, tall
// narrow shophouse (2-storey), long low longhouse. Four village layouts:
// 'street' (houses along one axis), 'courtyard' (rings around shared
// yards), 'disc' (uniform), 'scatter' (isolated farmsteads, wider
// spacing). Houses within 16 units of Hong Kong (Lantau / outlying
// islands / NT villages) are destructible scenery (type 'building',
// houseIndex); inland Guangdong towns and Taiwan settlements are pure
// geography, like the distant skylines.
const HOUSE_MAX = 380;
const ROOF_MAX = { prism: 150, pyramid: 120, barrel: 100, shed: 70 };
const CLUTTER_MAX = 60;
const houseData = []; // { x, z, y, w, d, h, roofH, roof, form, rot, alive, inScenery, baseIndex, roofIndex, clutterIndex }
let houseCount = 0;
const roofCount = { prism: 0, pyramid: 0, barrel: 0, shed: 0 };
let clutterCount = 0;
let houseBaseMesh = null;
let roofPrismMesh = null;
let roofPyramidMesh = null;
let roofBarrelMesh = null;
let roofShedMesh = null;
let roofClutterMesh = null;

// Wall / roof colours (round 6): muted grey-browns and desaturated
// off-whites that sit in the satellite palette — the old set had bright
// peach 0xffe0b2 / 0xe8c39e walls and saturated brick-red 0xb5533c /
// 0x8d3b2f / 0xa0522d roofs, which read as flat coloured diamonds and
// rectangles at close range.
const WALL_COLOURS = [0xd9d2c2, 0xd8d5cc, 0xcdbfa0, 0xd8d3c8, 0xbfae96, 0xb9c0c2, 0xc4b394, 0xc9b8a3, 0x9aa4a8, 0xc9b394];
const ROOF_COLOURS = [0x7a4a3c, 0x6b4238, 0x5d4037, 0x37474f, 0x5f6b72, 0x6b5a44, 0x46543c, 0x3d5560, 0x74523a];

const HOUSE_CLUSTERS = [
  // Inland Guangdong towns — street villages (houses along one axis) and
  // courtyard villages (rings of houses around a shared yard).
  { cx: -40, cz: -30, r: 4, n: 28, layout: 'street', angle: 0.5, kind: 'town' },
  { cx: -70, cz: -15, r: 4, n: 26, layout: 'courtyard', subs: [[-1.5, 0.5], [1.5, -0.5], [0, 1.6]], kind: 'town' },
  { cx: -50, cz: 20, r: 4, n: 24, layout: 'street', angle: -0.3, kind: 'town' },
  { cx: -95, cz: -55, r: 5, n: 26, layout: 'street', angle: 1.1, kind: 'town' },
  { cx: -25, cz: -50, r: 4, n: 22, layout: 'courtyard', subs: [[-1, -1], [1.2, 1], [0.5, -1.8]], kind: 'town' },
  { cx: -110, cz: 10, r: 5, n: 24, layout: 'street', angle: 0.2, kind: 'town' },
  { cx: -100, cz: 20, r: 4, n: 20, layout: 'courtyard', subs: [[0, 0], [2, 1.5], [-1.8, 1]], kind: 'town' },
  { cx: -60, cz: -70, r: 4, n: 20, layout: 'street', angle: 0.9, kind: 'town' },
  { cx: -135, cz: -30, r: 5, n: 20, layout: 'street', angle: -0.8, kind: 'town' },
  { cx: -40, cz: 9, r: 4, n: 12, layout: 'street', angle: 0.0, kind: 'town' }, // Zhuhai outskirts (clear of the tower cluster)
  { cx: -85, cz: -80, r: 4, n: 14, layout: 'courtyard', subs: [[-1, 0.5], [1, -1], [1.5, 1.2]], kind: 'town' },
  { cx: -120, cz: -45, r: 4, n: 14, layout: 'street', angle: 0.6, kind: 'town' },
  { cx: -85, cz: 26, r: 4, n: 12, layout: 'street', angle: -0.5, kind: 'town' }, // south coast (verified land; the old (-30,35) spot is sea)
  // Taiwan settlements — linear coastal streets (west coast, north tip) and
  // a scattered east-coast hamlet. Taiwan is a diagonal strip: the north
  // tip is at the east (x~259, z~-72), so the north street sits there.
  { cx: 250, cz: -58, r: 3, n: 12, layout: 'street', angle: 1.4, kind: 'town' },
  { cx: 259, cz: -72, r: 3, n: 10, layout: 'street', angle: 0.2, kind: 'town' },
  { cx: 247, cz: -42, r: 2.5, n: 8, layout: 'scatter', kind: 'village' },
  // Lantau / outlying islands / New Territories villages (near HK)
  { cx: -9.5, cz: 2.5, r: 2, n: 12, layout: 'scatter', kind: 'village' }, // Lantau
  { cx: -2.5, cz: 7.5, r: 1.5, n: 8, layout: 'scatter', kind: 'village' }, // Lamma
  { cx: 7.5, cz: -3, r: 2, n: 10, layout: 'scatter', kind: 'village' }, // Sai Kung
  { cx: 9.5, cz: 1.5, r: 1, n: 5, layout: 'scatter', kind: 'village' },
  { cx: -6.5, cz: -5.5, r: 1, n: 5, layout: 'scatter', kind: 'village' },
  { cx: 4.5, cz: 8, r: 1, n: 5, layout: 'scatter', kind: 'village' },
  { cx: 0.5, cz: -7.5, r: 3.5, n: 14, layout: 'courtyard', subs: [[-1.5, -1], [1.5, 1], [0, 1.8]], kind: 'village' }, // NT villages
  { cx: 5, cz: -9, r: 2, n: 8, layout: 'courtyard', subs: [[0, 0], [1.8, -1]], kind: 'village' }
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
    ROOF_MAX.prism);
  roofPrismMesh.castShadow = true;
  hideInstances(roofPrismMesh, ROOF_MAX.prism);
  // Pyramid (hip) roof: 4-sided cone, rotated so the square base aligns to
  // the axes; base side 0.7071, y in [-0.5, 0.5].
  const pyramidGeom = new THREE.ConeGeometry(0.5, 1, 4);
  pyramidGeom.rotateY(Math.PI / 4);
  roofPyramidMesh = new THREE.InstancedMesh(
    pyramidGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    ROOF_MAX.pyramid);
  roofPyramidMesh.castShadow = true;
  hideInstances(roofPyramidMesh, ROOF_MAX.pyramid);
  // Barrel (vault) roof: half-cylinder, dome up. Cylinder theta 0..PI,
  // then rotateX(PI/2) + rotateZ(PI/2) puts the flat side down and the
  // curve up: y in [0, 0.5], x/z in [-0.5, 0.5], closed half-disc ends.
  const barrelGeom = new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1, false, 0, Math.PI);
  barrelGeom.rotateX(Math.PI / 2);
  barrelGeom.rotateZ(Math.PI / 2);
  roofBarrelMesh = new THREE.InstancedMesh(
    barrelGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    ROOF_MAX.barrel);
  roofBarrelMesh.castShadow = true;
  hideInstances(roofBarrelMesh, ROOF_MAX.barrel);
  // Shed roof: a thin slab (reuses the unit box), tilted ~16 deg in
  // setHouseMatrix so one eave sits higher than the other.
  roofShedMesh = new THREE.InstancedMesh(
    boxGeom,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    ROOF_MAX.shed);
  roofShedMesh.castShadow = true;
  hideInstances(roofShedMesh, ROOF_MAX.shed);
  // Rooftop clutter (water tank / AC box) for flat-roof houses.
  roofClutterMesh = new THREE.InstancedMesh(
    boxGeom,
    new THREE.MeshStandardMaterial({ color: 0x8d9aa5, roughness: 0.7, metalness: 0.3 }),
    CLUTTER_MAX);
  roofClutterMesh.castShadow = true;
  hideInstances(roofClutterMesh, CLUTTER_MAX);
  sceneryGroup.add(houseBaseMesh);
  sceneryGroup.add(roofPrismMesh);
  sceneryGroup.add(roofPyramidMesh);
  sceneryGroup.add(roofBarrelMesh);
  sceneryGroup.add(roofShedMesh);
  sceneryGroup.add(roofClutterMesh);
}

function roofMeshFor(hd) {
  if (hd.roof === 'prism') return roofPrismMesh;
  if (hd.roof === 'pyramid') return roofPyramidMesh;
  if (hd.roof === 'barrel') return roofBarrelMesh;
  if (hd.roof === 'shed') return roofShedMesh;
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
    if (hd.clutterIndex >= 0) roofClutterMesh.setMatrixAt(hd.clutterIndex, _m);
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
        _m.compose(_v, _q, _s);
      } else if (hd.roof === 'pyramid') {
        _s.set((hd.w * 1.06 / 0.7071) * scale, hd.roofH * scale, (hd.d * 1.06 / 0.7071) * scale);
        _v.set(hd.x, hd.y + hd.h * scale + (hd.roofH * scale) / 2, hd.z);
        _m.compose(_v, _q, _s);
      } else if (hd.roof === 'barrel') {
        // Barrel geometry: y in [0, 0.5], x/z in [-0.5, 0.5].
        _s.set(hd.w * 1.06 * scale, (hd.roofH / 0.5) * scale, hd.d * 1.06 * scale);
        _v.set(hd.x, hd.y + hd.h * scale, hd.z);
        _m.compose(_v, _q, _s);
      } else { // shed: thin slab tilted ~16 deg around the local Z axis
        _q2.setFromAxisAngle(_up, hd.rot);
        _q.setFromAxisAngle(_zAxis, 0.28);
        _q2.multiply(_q);
        _s.set(hd.w * 1.08 * scale, 0.05 * scale, hd.d * 1.08 * scale);
        _v.set(hd.x, hd.y + hd.h * scale + (hd.roofH * scale) / 2, hd.z);
        _m.compose(_v, _q2, _s);
      }
      rm.setMatrixAt(hd.roofIndex, _m);
    }
    if (hd.clutterIndex >= 0) {
      // Small tank/AC box on the flat roof, offset from the centre.
      _q.setFromAxisAngle(_up, hd.rot);
      _s.set(0.12 * scale, 0.10 * scale, 0.12 * scale);
      _v.set(hd.x + hd.w * 0.18, hd.y + hd.h * scale + 0.05 * scale, hd.z + hd.d * 0.15);
      _m.compose(_v, _q, _s);
      roofClutterMesh.setMatrixAt(hd.clutterIndex, _m);
    }
  }
  houseBaseMesh.instanceMatrix.needsUpdate = true;
  roofPrismMesh.instanceMatrix.needsUpdate = true;
  roofPyramidMesh.instanceMatrix.needsUpdate = true;
  roofBarrelMesh.instanceMatrix.needsUpdate = true;
  roofShedMesh.instanceMatrix.needsUpdate = true;
  roofClutterMesh.instanceMatrix.needsUpdate = true;
}

function isValidHouseSpot(wx, wz, maxH = 0.55, spacing = 0.8) {
  if (isSeaAt(wx, wz)) return false;
  if (terrainHeight(wx, wz) > maxH) return false; // villages stay on the lower ground
  if (Math.abs(wx) < 6 && wz > 1.6 && wz < 4.5) return false; // HK Island north shore
  if (Math.abs(wx) < 4 && wz > -2.7 && wz < 0.1) return false; // Kowloon south shore
  for (let i = 0; i < houseCount; i++) {
    const hd = houseData[i];
    if (hd) {
      const dx = hd.x - wx;
      const dz = hd.z - wz;
      if (dx * dx + dz * dz < spacing * spacing) return false;
    }
  }
  return true;
}

function spawnHouse(wx, wz, clusterKind = 'town') {
  if (houseCount >= HOUSE_MAX) return;
  // Roof: five shapes; if the rolled shape's mesh is full, fall back down
  // the list, then flat. Pyramid (hip) roofs read as diamonds from above,
  // so they are the minority (16%, down from 23% in round 6).
  const roofRoll = Math.random();
  let roof = roofRoll < 0.36 ? 'prism' : roofRoll < 0.52 ? 'pyramid'
    : roofRoll < 0.76 ? 'barrel' : roofRoll < 0.89 ? 'shed' : 'flat';
  const roofOrder = ['prism', 'pyramid', 'barrel', 'shed', 'flat'];
  if (roof !== 'flat' && roofCount[roof] >= ROOF_MAX[roof]) {
    roof = roofOrder.find((r) => r === 'flat' || roofCount[r] < ROOF_MAX[r]);
  }
  // Form: towns get shophouses (tall narrow, 2-storey) and longhouses;
  // villages get mostly longhouses and plain houses.
  const formRoll = Math.random();
  let form = 'house';
  if (clusterKind === 'town') form = formRoll < 0.25 ? 'shophouse' : formRoll < 0.40 ? 'longhouse' : 'house';
  else form = formRoll < 0.08 ? 'shophouse' : formRoll < 0.33 ? 'longhouse' : 'house';
  const dims = form === 'shophouse'
    ? { w: 0.30 + Math.random() * 0.12, d: 0.30 + Math.random() * 0.12, h: 0.35 + Math.random() * 0.17 }
    : form === 'longhouse'
      ? { w: 0.60 + Math.random() * 0.30, d: 0.30 + Math.random() * 0.12, h: 0.16 + Math.random() * 0.10 }
      : { w: 0.35 + Math.random() * 0.25, d: 0.35 + Math.random() * 0.25, h: 0.18 + Math.random() * 0.17 };
  const i = houseCount++;
  const y = Math.max(groundHeight(wx, wz), 0.05);
  const hd = {
    x: wx, z: wz, y,
    ...dims,
    roofH: 0.10 + Math.random() * 0.10,
    roof, form, rot: Math.random() * Math.PI,
    alive: true,
    inScenery: Math.hypot(wx, wz) < 16,
    baseIndex: i,
    roofIndex: roof === 'flat' ? -1 : roofCount[roof]++,
    clutterIndex: -1
  };
  // Flat roofs get a rooftop clutter box (water tank / AC unit).
  if (roof === 'flat' && clutterCount < CLUTTER_MAX && Math.random() < 0.7) {
    hd.clutterIndex = clutterCount++;
    sceneryCounts.clutter++;
  }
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
  sceneryCounts.houseForms[form] = (sceneryCounts.houseForms[form] || 0) + 1;
  sceneryCounts.roofs[roof] = (sceneryCounts.roofs[roof] || 0) + 1;
}

/** One candidate position for a cluster, by its layout: 'street' walks a
 *  line through the centre (with lateral jitter), 'courtyard' rings one of
 *  the cluster's shared yards, 'scatter'/'disc' fill the disc uniformly. */
function clusterCandidate(cl) {
  if (cl.layout === 'street') {
    // A street runs 1.4x the nominal radius each way, in two parallel rows
    // ~2.6 units apart, so a street village can actually fit its houses
    // (a single 2r line at 0.8 spacing caps at ~2r/0.8 houses per row).
    const t = (Math.random() * 2 - 1) * cl.r * 1.4;
    const j = (Math.random() * 2 - 1) * 0.9 + (Math.random() < 0.5 ? (Math.random() < 0.5 ? -1.3 : 1.3) : 0);
    const ax = Math.cos(cl.angle || 0);
    const az = Math.sin(cl.angle || 0);
    return [cl.cx + ax * t - az * j, cl.cz + az * t + ax * j];
  }
  if (cl.layout === 'courtyard') {
    const sub = cl.subs[Math.floor(Math.random() * cl.subs.length)];
    const a = Math.random() * Math.PI * 2;
    const rr = 1.0 + Math.random() * 1.4;
    return [cl.cx + sub[0] + Math.cos(a) * rr, cl.cz + sub[1] + Math.sin(a) * rr];
  }
  const a = Math.random() * Math.PI * 2;
  const rr = Math.sqrt(Math.random()) * cl.r;
  return [cl.cx + Math.cos(a) * rr, cl.cz + Math.sin(a) * rr];
}

function placeHouses() {
  for (const cl of HOUSE_CLUSTERS) {
    // Villages sit on the lower 70% of their own neighbourhood's terrain,
    // so a town on a high plateau still forms while ridge crests stay clear.
    // (Sampled at the cluster's own radius: sampling wider would bias the
    // cap below a cluster that sits on a local rise.)
    const capH = Math.max(0.3, percentile(sampleLandHeights(cl.cx, cl.cz, cl.r, cl.r), 0.7));
    // Scattered farmsteads keep a wider berth than street/courtyard houses.
    const spacing = cl.layout === 'scatter' ? 1.2 : 0.8;
    let placedInCluster = 0;
    for (let attempt = 0; attempt < cl.n * 60 && placedInCluster < cl.n && houseCount < HOUSE_MAX; attempt++) {
      const [wx, wz] = clusterCandidate(cl);
      if (!isValidHouseSpot(wx, wz, capH, spacing)) continue;
      spawnHouse(wx, wz, cl.kind || 'town');
      placedInCluster++;
    }
    sceneryCounts.housesByCluster[`${cl.cx},${cl.cz}`] = placedInCluster;
  }
}

// ---------- farmland (instanced flat patches) ----------
// Three types following the terrain in the Guangdong lowlands and the New
// Territories: crop rectangles in varied greens/golds, round paddy discs,
// and blue-grey fish ponds in the Pearl River Delta (a signature of that
// landscape). Pure geography, not in `scenery`.
const FARM_RECT_MAX = 150;
const FARM_DISC_MAX = 30;
const POND_MAX = 30;
// Farm colours (round 6): muted olive / straw / grey-brown that sit in
// the satellite palette — the old set's bright golds (0xd9b64a, 0xc9a227,
// 0xe0c060) and saturated greens made every field a flat coloured
// rectangle at close range. Patches are also ~25% smaller (see
// placeFarmland); counts unchanged, so the lowlands stay farmed.
const FARM_COLOURS = [0x6d7f4e, 0x7d8a58, 0x5d7046, 0x8a7a52, 0x9c8a5e, 0xa08c58, 0x55683e, 0x7d6b45, 0xa8935a, 0x9c8a52, 0xb09a62];
const POND_COLOURS = [0x5a6f76, 0x64807e, 0x52666e, 0x6f8a90];
let farmMesh = null;
let farmDiscMesh = null;
let pondMesh = null;
let farmCount = 0;
let farmDiscCount = 0;
let pondCount = 0;

function makeFarmlandInstances() {
  farmMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.02, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
    FARM_RECT_MAX);
  farmMesh.receiveShadow = true;
  hideInstances(farmMesh, FARM_RECT_MAX);
  sceneryGroup.add(farmMesh);
  // Round paddy: flat disc, radius 0.5.
  farmDiscMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.02, 12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
    FARM_DISC_MAX);
  farmDiscMesh.receiveShadow = true;
  hideInstances(farmDiscMesh, FARM_DISC_MAX);
  sceneryGroup.add(farmDiscMesh);
  // Fish pond: flat rectangle in blue-grey.
  pondMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.02, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.1 }),
    POND_MAX);
  pondMesh.receiveShadow = true;
  hideInstances(pondMesh, POND_MAX);
  sceneryGroup.add(pondMesh);
}

// Place `target` flat patches of one mesh inside the given boxes. Fields
// sit on the lower `pct` of each box's own terrain, so they follow the
// flat lowland whatever the regional relief is; patches keep clear of
// houses and of each other. `size` is [wMin, wMax, dMin, dMax] in world
// units (for discs w == d == diameter).
function placeFarmPatches(mesh, target, boxes, pct, colours, size, minGap, typeName) {
  const caps = boxes.map((b) => percentile(
    sampleLandHeights((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, (b.x1 - b.x0) / 2, (b.z1 - b.z0) / 2), pct));
  const placedAt = [];
  let placed = 0;
  for (let attempt = 0; attempt < 4000 && placed < target; attempt++) {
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
    for (const f of placedAt) {
      const dx = f.x - wx;
      const dz = f.z - wz;
      if (dx * dx + dz * dz < minGap * minGap) { ok = false; break; }
    }
    if (!ok) continue;
    const y = Math.max(groundHeight(wx, wz), 0.05);
    _q.setFromAxisAngle(_up, Math.random() * Math.PI);
    _s.set(size[0] + Math.random() * (size[1] - size[0]), 1, size[2] + Math.random() * (size[3] - size[2]));
    _v.set(wx, y + 0.02, wz);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(placed, _m);
    _c.setHex(colours[Math.floor(Math.random() * colours.length)]);
    mesh.setColorAt(placed, _c);
    mesh.instanceColor.needsUpdate = true;
    placedAt.push({ x: wx, z: wz });
    placed++;
  }
  mesh.instanceMatrix.needsUpdate = true;
  sceneryCounts.farmsByType[typeName] = placed;
  sceneryCounts.farms += placed;
  return placed;
}

function placeFarmland() {
  const lowlandBoxes = [
    { x0: -140, x1: -18, z0: -90, z1: 55 }, // Guangdong lowlands
    { x0: -10, x1: 10, z0: -13, z1: -3 } // New Territories
  ];
  farmCount = placeFarmPatches(farmMesh, FARM_RECT_MAX, lowlandBoxes, 0.45,
    FARM_COLOURS, [1.2, 3.0, 0.9, 2.0], 1.6, 'rect');
  farmDiscCount = placeFarmPatches(farmDiscMesh, FARM_DISC_MAX, lowlandBoxes, 0.45,
    FARM_COLOURS, [1.3, 2.2, 1.3, 2.2], 2.0, 'disc');
  // Fish ponds hug the lowest ground around the Pearl River estuary.
  pondCount = placeFarmPatches(pondMesh, POND_MAX,
    [{ x0: -60, x1: -10, z0: -5, z1: 30 }], 0.30,
    POND_COLOURS, [1.2, 2.4, 0.9, 1.7], 1.8, 'pond');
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
  // Windows brighten as the sky darkens (storm mood 0..1), in Hong Kong.
  // Capped at 0.75: the old 1.3 peak made the whole skyline blow out into
  // glowing cubes in a storm.
  const glow = Math.min(0.75, 0.45 + state.stormMood * 0.85);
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
    const m = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x5d7a48 : 0x4a6b3c, transparent: true, opacity: 1 });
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
      // Flying trunk + crown debris (same 0.75x scale as the live trees).
      // The crown piece is a small dark tumbling chunk, NOT a cone: the
      // old bright-green cone read as a green triangle floating in the
      // air (round-3 live report) — a cone silhouette IS a triangle, and
      // at play distance that is all it is.
      for (let k = 0; k < 2; k++) {
        const g = k === 0 ? new THREE.CylinderGeometry(0.04, 0.05, 0.34, 5) : new THREE.SphereGeometry(0.09, 4, 3);
        const m = new THREE.MeshBasicMaterial({ color: k === 0 ? 0x5d4037 : 0x1e4d24, transparent: true, opacity: 1 });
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

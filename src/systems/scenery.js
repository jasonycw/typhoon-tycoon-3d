import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scene, camera, controls } from '../core/three-setup.js';
import { state } from '../core/state.js';
import { terrainHeight, WORLD_MIN_X, WORLD_MAX_X, WORLD_MIN_Z, WORLD_MAX_Z } from '../world/map.js';
import { effects } from './effects.js';
import { playBuildingDestroySound, playTreeDestroySound } from './audio.js';

// ==================== SCENERY (ROUND 16 REBUILD) ====================
// Scale contract (asset-audit-round16.md sections 1, 7, 8, 11-13):
//   Hong Kong core 1.2 km/unit, whole region 3.7 km/unit, one x4
//   vertical exaggeration for every solid asset. Individual houses /
//   trees / ferries are sub-pixel at Default/Region, so this file
//   AGGREGATES: city blocks, village clusters, grove canopy masses and
//   subdivided field systems, each aggregate still sized plausibly for
//   what it represents. Micro-detail (roof plant, trunks, hedgerows,
//   roof caps) fades out with camera distance before it can read as
//   coloured confetti; far views read as muted urban/vegetation
//   texture plus emissive windows / city-light points at night.
//   Harbour boats are NOT duplicated here: landmarks.js owns the
//   moving harbour craft (true-scale ferries/workboats + wakes), so
//   the old 0.9-1.2 u kilometre boats in this file are deleted.
//   Every placement samples meshGroundHeight() — the height of the
//   RENDERED terrain mesh — never the analytic field alone, so
//   nothing floats or sinks on slopes. Farm/pond geometry is built
//   subdivided in world space with every vertex on that mesh.
//
// Instance dimension ranges (for the bounds audit; a whole
// InstancedMesh Box3 is the aggregate extent, not one instance):
//   HK block podium footprint 0.035-0.09 u, total height 0.12-0.60 u
//     (few harbour-centre towers 0.60-0.75 u); ICC 1.61 u, IFC 1.38 u.
//   Regional block footprint 0.03-0.08 u, height 0.03-0.22 u.
//   Taipei 101 podium 0.035 u, shaft ~0.018 u, total 0.549 u.
//   Village cluster 0.05-0.12 u across; core height <=0.05 u,
//     regional height <=0.025 u (sub-houses are row aggregates).
//   Field system 0.08-0.25 u across, lift 0.002-0.006 u.
//   Grove core 0.06-0.16 u across / 0.04-0.09 u high; regional
//     0.04-0.12 u across / 0.015-0.04 u high.

export const sceneryGroup = new THREE.Group();
sceneryGroup.name = 'asset-scenery';
scene.add(sceneryGroup);
export const scenery = []; // { type, worldX, worldZ, alive, ... } — mirrors 2.5D API
export const destroyedSpots = [];
export const growingTrees = [];
const REGROW_COOLDOWN = 5;
const REGROW_CHANCE_PER_SEC = 0.15;

export const sceneryCounts = {
  trees: { broadleaf: 0, conifer: 0, palm: 0, willow: 0, umbrella: 0, bamboo: 0, total: 0 },
  treesByRegion: {},
  groves: { core: 0, regional: 0 },
  houses: 0,
  housesByCluster: {},
  houseForms: {},
  roofs: {},
  clutter: 0,
  villages: 0,
  farms: 0,
  farmsByType: {},
  cities: {},
  hkSkyline: 0,
  instances: 0,
  drawCallsApprox: 0
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------- rendered-mesh height (round 14, kept + corner cache) ----------
// meshGroundHeight replicates buildGridGeometry (map.js): same vertex
// axes (local 0.4 steps inside +-20, regional 1.5 steps outside, shared
// edges), same max(h, -0.6) vertex clamp, same per-quad diagonal
// (a,c,b) / (b,c,d). If map.js changes its grid steps this must change
// with it. Corner heights are cached (exact same values) because
// Round 16 samples tens of thousands of placements / farm vertices.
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

const _cornerCache = new Map();
function _cornerHeight(x, z) {
  const key = `${x.toFixed(4)},${z.toFixed(4)}`;
  let h = _cornerCache.get(key);
  if (h === undefined) {
    if (_cornerCache.size > 80000) _cornerCache.clear();
    h = Math.max(terrainHeight(x, z), -0.6);
    _cornerCache.set(key, h);
  }
  return h;
}

/** Height of the RENDERED terrain mesh at (x, z). See note above. */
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
  const ha = _cornerHeight(x0, z0);
  const hb = _cornerHeight(x1, z0);
  const hc = _cornerHeight(x0, z1);
  const hd = _cornerHeight(x1, z1);
  if (u + v <= 1) return ha + u * (hb - ha) + v * (hc - ha);
  return hb + (u + v - 1) * (hd - hb) + (1 - u) * (hc - hb);
}

// Land test on the visible mesh (LAND_EPS in map.js is 0.06 on the
// analytic field; the mesh value is what the player sees).
const LAND_Y = 0.06;
function groundY(x, z) { return meshGroundHeight(x, z); }

function sampleLandHeights(cx, cz, rx, rz, n = 240) {
  const hs = [];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const rr = Math.sqrt(Math.random());
    const x = cx + Math.cos(a) * rr * rx;
    const z = cz + Math.sin(a) * rr * rz;
    const h = groundY(x, z);
    if (h > LAND_Y) hs.push(h);
  }
  hs.sort((p, q) => p - q);
  return hs;
}

function percentile(sorted, f) {
  if (!sorted.length) return 1.2;
  return sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
}

// ---------- canvas textures ----------
function canvasTex(w, h, draw) {
  const cvs = document.createElement('canvas');
  cvs.width = w; cvs.height = h;
  draw(cvs.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Facade tile = 8 window bays x 8 floors. Diffuse + emissive canvases
// are drawn in the same pass so lit windows line up; the emissive map
// is black except lit windows, so night glow is windows only, never a
// glowing solid box. Per-instance repeat (aFacade attribute) scales
// the tile by the block's real bay/floor count.
function makeFacadeTextures() {
  const lit = [];
  for (let i = 0; i < 64; i++) lit.push(Math.random());
  const diffuse = canvasTex(256, 256, (ctx) => {
    ctx.fillStyle = '#8b939c'; ctx.fillRect(0, 0, 256, 256);
    for (let fy = 0; fy < 8; fy++) {
      for (let bx = 0; bx < 8; bx++) {
        const x = bx * 32, y = fy * 32, r = lit[fy * 8 + bx];
        ctx.fillStyle = r < 0.38 ? '#6d6250' : (r < 0.72 ? '#46525e' : '#596670');
        ctx.fillRect(x + 5, y + 6, 22, 20);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(x + 5, y + 6, 22, 4);
      }
      ctx.fillStyle = 'rgba(40,46,54,0.55)';
      ctx.fillRect(0, fy * 32 + 29, 256, 3); // floor slab line
    }
  });
  const emissive = canvasTex(256, 256, (ctx) => {
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 256, 256);
    for (let fy = 0; fy < 8; fy++) {
      for (let bx = 0; bx < 8; bx++) {
        const r = lit[fy * 8 + bx];
        if (r >= 0.38) continue;
        ctx.fillStyle = r < 0.27 ? '#ffd98a' : '#bfe0f2';
        ctx.fillRect(bx * 32 + 5, fy * 32 + 6, 22, 20);
      }
    }
  });
  return { diffuse, emissive };
}
const facadeTex = makeFacadeTextures();
const podiumTex = canvasTex(256, 64, (ctx) => {
  ctx.fillStyle = '#7d7a72'; ctx.fillRect(0, 0, 256, 64);
  for (let bx = 0; bx < 8; bx++) {
    ctx.fillStyle = bx % 3 === 0 ? '#8a7a58' : '#3f4a52';
    ctx.fillRect(bx * 32 + 4, 18, 24, 40); // storefront glazing
  }
  ctx.fillStyle = '#5c5a54'; ctx.fillRect(0, 0, 256, 12); // signage band
});
const wallTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#d6cfbe'; ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(120,110,92,0.18)' : 'rgba(255,252,240,0.16)';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
  }
  ctx.fillStyle = '#4a4f52';
  ctx.fillRect(18, 34, 22, 28); ctx.fillRect(84, 34, 22, 28); // windows
  ctx.fillStyle = '#5d5044'; ctx.fillRect(54, 72, 20, 56); // door
  ctx.fillStyle = 'rgba(90,82,68,0.5)'; ctx.fillRect(0, 64, 128, 3);
});
const roofTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#8a7a6c'; ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 10) {
    ctx.fillStyle = 'rgba(52,42,34,0.55)'; ctx.fillRect(0, y, 128, 2);
    for (let x = (y % 20 === 0 ? 0 : 8); x < 128; x += 16) {
      ctx.fillStyle = 'rgba(52,42,34,0.35)'; ctx.fillRect(x, y, 2, 10);
    }
  }
});
const canopyTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#c2cbb4'; ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2600; i++) {
    const r = Math.random();
    ctx.fillStyle = r < 0.4 ? 'rgba(52,76,40,0.5)' : r < 0.75 ? 'rgba(96,122,70,0.45)' : 'rgba(150,164,110,0.4)';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
  }
});

// Lit facade material. Instanced variant reads aFacade = (repeatX,
// repeatY, seedOffset) so window size follows floors/bays per block.
const glowMats = [];
function makeFacadeMaterial({ instanced = false, tint = 0xffffff, roughness = 0.55 } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: tint, roughness, metalness: 0.18,
    map: facadeTex.diffuse,
    emissive: 0xffffff, emissiveMap: facadeTex.emissive, emissiveIntensity: 0.25
  });
  if (instanced) {
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = 'attribute vec3 aFacade;\nvarying vec3 vFacade;\n' +
        shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vFacade = aFacade;');
      shader.fragmentShader = 'varying vec3 vFacade;\n' + shader.fragmentShader
        .replace('#include <map_fragment>',
          'vec2 facadeUv = vMapUv * vFacade.xy + vec2(vFacade.z, 0.0);\n diffuseColor *= texture2D( map, facadeUv );')
        .replace('#include <emissivemap_fragment>',
          'totalEmissiveRadiance *= texture2D( emissiveMap, facadeUv ).rgb;');
    };
    mat.customProgramCacheKey = () => 'scenery-facade-instanced';
  }
  glowMats.push(mat);
  return mat;
}

const boxGeom = new THREE.BoxGeometry(1, 1, 1);

function hideInstances(mesh, count) {
  _q.identity(); _s.setScalar(0); _v.set(0, -10, 0);
  _m.compose(_v, _q, _s);
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, _m);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; // instances span the region; bounds would cull wrongly
}

// Instanced box mesh with per-instance facade repeat attribute.
function makeBlockMesh(cap, name, tint) {
  const geom = boxGeom.clone();
  const facade = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  facade.setUsage(THREE.StaticDrawUsage);
  geom.setAttribute('aFacade', facade);
  const mesh = new THREE.InstancedMesh(geom, makeFacadeMaterial({ instanced: true, tint }), cap);
  mesh.name = name;
  hideInstances(mesh, cap);
  return mesh;
}

function setBlock(mesh, i, x, yBase, z, w, h, d, rot, floors, tintHex) {
  _q.setFromAxisAngle(_up, rot);
  _s.set(w, h, d);
  _v.set(x, yBase + h / 2, z);
  _m.compose(_v, _q, _s);
  mesh.setMatrixAt(i, _m);
  const attr = mesh.geometry.getAttribute('aFacade');
  // Tile = 8 bays x 8 floors; bay ~0.011 u of footprint, floor from
  // the caller (real floor count at the local scale).
  attr.setXYZ(i, clamp(w / 0.088, 0.5, 1.6), clamp(floors / 8, 0.6, 9), Math.random());
  _c.setHex(tintHex);
  mesh.setColorAt(i, _c);
}

function finishInstanced(mesh, count) {
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const attr = mesh.geometry.getAttribute('aFacade');
  if (attr) attr.needsUpdate = true;
  sceneryCounts.instances += count;
  sceneryCounts.drawCallsApprox += 1;
}

// Muted urban palette — glass/concrete, no saturated confetti.
const URBAN_TINTS = [0xaeb6bc, 0x9fb0ba, 0xb8b2a4, 0x93a3ad, 0xa8a294, 0x8d9aa4, 0xb2aca0, 0x9aa8a2];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---------- Hong Kong skyline (dense instanced blocks, destructible) ----------
const HK_MAX = 3000;
const hkGroup = new THREE.Group();
hkGroup.name = 'asset-hk-skyline';
sceneryGroup.add(hkGroup);
let hkTowerMesh = null, hkPodiumMesh = null, hkRoofMesh = null;
const hkData = []; // {x,z,y,w,d,h,podiumH,rot,alive}
const landmarkGroups = []; // ICC / IFC groups (toggle visible on destroy/reset)
const beaconPositions = []; // tall-tower roof points (night cue)
const cityLightPositions = []; // subset of block tops (far night texture)

function makeRoofDetailGeometry() {
  // Unit roof: slab + offset plant box + small tank. Instance scale
  // (towerW, roofH, towerD); fades out beyond ~90 u camera distance.
  const slab = new THREE.BoxGeometry(1.02, 0.22, 1.02); slab.translate(0, 0.11, 0);
  const plant = new THREE.BoxGeometry(0.42, 0.78, 0.36); plant.translate(-0.16, 0.61, 0.1);
  const tank = new THREE.CylinderGeometry(0.13, 0.13, 0.6, 7); tank.translate(0.28, 0.52, -0.22);
  return mergeGeometries([slab, plant, tank]);
}
const roofDetailMat = new THREE.MeshStandardMaterial({
  color: 0x6e7276, roughness: 0.9, transparent: true
});
const detailFadeMats = []; // {mat, near, far, meshes:[...]}

function setHKMatrix(i, scale) {
  const b = hkData[i];
  if (!b) return;
  _q.setFromAxisAngle(_up, b.rot);
  if (scale <= 0.01) {
    _s.setScalar(0); _v.set(0, -10, 0); _m.compose(_v, _q, _s);
    hkTowerMesh.setMatrixAt(i, _m);
    hkPodiumMesh.setMatrixAt(i, _m);
    hkRoofMesh.setMatrixAt(i, _m);
  } else {
    const tw = b.w * b.inset, td = b.d * b.inset;
    const towerH = Math.max(0.02, b.h - b.podiumH - b.roofH);
    _s.set(tw * scale, towerH * scale, td * scale);
    _v.set(b.x, b.y + (b.podiumH + towerH / 2) * scale, b.z);
    _m.compose(_v, _q, _s); hkTowerMesh.setMatrixAt(i, _m);
    if (b.podiumH > 0) {
      _s.set(b.w * scale, b.podiumH * scale, b.d * scale);
      _v.set(b.x, b.y + (b.podiumH / 2) * scale, b.z);
    } else { _s.setScalar(0); _v.set(0, -10, 0); }
    _m.compose(_v, _q, _s); hkPodiumMesh.setMatrixAt(i, _m);
    _s.set(tw * scale, b.roofH * scale, td * scale);
    _v.set(b.x, b.y + (b.h - b.roofH) * scale, b.z);
    _m.compose(_v, _q, _s); hkRoofMesh.setMatrixAt(i, _m);
  }
  hkTowerMesh.instanceMatrix.needsUpdate = true;
  hkPodiumMesh.instanceMatrix.needsUpdate = true;
  hkRoofMesh.instanceMatrix.needsUpdate = true;
}

function placeSkyline() {
  hkTowerMesh = makeBlockMesh(HK_MAX, 'asset-hk-skyline-towers', 0xffffff);
  hkTowerMesh.castShadow = true; hkTowerMesh.receiveShadow = true;
  hkPodiumMesh = new THREE.InstancedMesh(boxGeom.clone(),
    new THREE.MeshStandardMaterial({ color: 0xb0aa9c, roughness: 0.85, map: podiumTex }), HK_MAX);
  hkPodiumMesh.name = 'asset-hk-skyline-podiums';
  hideInstances(hkPodiumMesh, HK_MAX);
  hkPodiumMesh.receiveShadow = true;
  hkRoofMesh = new THREE.InstancedMesh(makeRoofDetailGeometry(), roofDetailMat, HK_MAX);
  hkRoofMesh.name = 'asset-hk-skyline-roofs';
  hideInstances(hkRoofMesh, HK_MAX);
  hkGroup.add(hkTowerMesh, hkPodiumMesh, hkRoofMesh);
  detailFadeMats.push({ mat: roofDetailMat, near: 55, far: 95, meshes: [hkRoofMesh] });

  // Urban zones on a jittered street grid (step 0.105 u = 126 m core):
  // HK Island north shore, Kowloon peninsula, NT new towns. Density
  // and height fall off from the harbour / zone centre and with
  // terrain height, so the Peak and ridges stay green.
  const zones = [
    { x0: -6.2, x1: 6.8, z0: 1.75, z1: 4.7, angle: -0.12, cx: 0, cz: 2.2, rx: 6.5, rz: 1.6, dens: 0.92, hBoost: 1 },
    { x0: -4.6, x1: 5.2, z0: -6.2, z1: -0.15, angle: 0.05, cx: 0.2, cz: -1.4, rx: 4.6, rz: 3.2, dens: 0.85, hBoost: 0.92 },
    { x0: -7.6, x1: -5.2, z0: -7.2, z1: -4.8, angle: 0.3, cx: -6.4, cz: -6, rx: 1.3, rz: 1.3, dens: 0.7, hBoost: 0.55 }, // Tsuen Wan side
    { x0: -1.2, x1: 1.6, z0: -9.2, z1: -6.6, angle: -0.2, cx: 0.2, cz: -7.9, rx: 1.5, rz: 1.4, dens: 0.7, hBoost: 0.55 }, // Sha Tin side
    { x0: 3.8, x1: 6.2, z0: -10.2, z1: -7.8, angle: 0.15, cx: 5, cz: -9, rx: 1.3, rz: 1.3, dens: 0.65, hBoost: 0.5 } // Tseung Kwan O side
  ];
  let placed = 0;
  for (const zn of zones) {
    for (let gx = zn.x0; gx <= zn.x1 && placed < HK_MAX; gx += 0.105) {
      for (let gz = zn.z0; gz <= zn.z1 && placed < HK_MAX; gz += 0.105) {
        const x = gx + rand(-0.022, 0.022);
        const z = gz + rand(-0.022, 0.022);
        const rn = Math.hypot((x - zn.cx) / zn.rx, (z - zn.cz) / zn.rz);
        const dens = zn.dens * clamp(1.15 - rn * rn * 0.85, 0.04, 1);
        if (Math.random() > dens) continue;
        const y = groundY(x, z);
        if (y <= LAND_Y || y > 0.85) continue; // land only, off the peaks
        if (y > 0.45 && Math.random() > 0.9 - y) continue; // thin out on steep hillsides
        const centre = clamp(1.1 - rn, 0.15, 1);
        let h = 0.12 + 0.48 * Math.pow(Math.random(), 2.1) * centre * zn.hBoost;
        if (Math.random() < 0.016 * centre) h = rand(0.60, 0.75); // few taller offices
        h = clamp(h, 0.12, 0.75);
        const w = rand(0.035, 0.09);
        const d = rand(0.035, 0.09);
        const hasPodium = Math.random() < 0.65;
        const b = {
          x, z, y: y - 0.012, w, d, h,
          podiumH: hasPodium ? rand(0.025, 0.05) : 0,
          inset: hasPodium ? rand(0.78, 0.92) : 1,
          roofH: rand(0.016, 0.028),
          rot: zn.angle + rand(-0.07, 0.07),
          alive: true
        };
        hkData[placed] = b;
        // Floors at core scale: h u = h*1200/4 m real, ~3 m/floor.
        setBlock(hkTowerMesh, placed, x, b.y + b.podiumH, z,
          w * b.inset, Math.max(0.02, h - b.podiumH - b.roofH), d * b.inset,
          b.rot, (h * 300) / 3, pick(URBAN_TINTS));
        _c.setHex(pick([0xb8b2a2, 0xa9a294, 0xc0b8a6, 0x9d968a]));
        hkPodiumMesh.setColorAt(placed, _c);
        setHKMatrix(placed, 1);
        scenery.push({ type: 'building', parts: [], worldX: x, worldZ: z, alive: true, hkIndex: placed, height: h });
        if (h > 0.58) beaconPositions.push(x, y + h + 0.012, z);
        if (placed % 3 === 0) cityLightPositions.push(x, y + h * rand(0.5, 0.95), z);
        placed++;
      }
    }
  }
  finishInstanced(hkTowerMesh, placed);
  finishInstanced(hkPodiumMesh, placed);
  finishInstanced(hkRoofMesh, placed);
  sceneryCounts.hkSkyline = placed;
  placeHKILandmarks();
}

// ICC / IFC-class landmarks: tapered/stepped silhouettes at audit
// heights (ICC 484 m -> 1.61 u, IFC 415 m -> 1.38 u at core x4).
function findLandSpot(cx, cz, maxR) {
  for (let r = 0; r <= maxR; r += 0.12) {
    for (let a = 0; a < 12; a++) {
      const x = cx + Math.cos((a / 12) * Math.PI * 2) * r;
      const z = cz + Math.sin((a / 12) * Math.PI * 2) * r;
      const y = groundY(x, z);
      if (y > LAND_Y && y < 0.6) return { x, z, y };
    }
  }
  return null;
}

function taperedTower(name, spot, totalH, baseW, topRatio, segments, crownH, tint) {
  const g = new THREE.Group();
  g.name = name;
  const mat = makeFacadeMaterial({ tint, roughness: 0.4 });
  mat.map = facadeTex.diffuse.clone();
  mat.map.needsUpdate = true;
  mat.map.repeat.set(1.2, totalH * 100 / 8); // ~100 floors tile repeat
  mat.emissiveMap = facadeTex.emissive.clone();
  mat.emissiveMap.needsUpdate = true;
  mat.emissiveMap.repeat.copy(mat.map.repeat);
  const shaftH = totalH - crownH;
  let y = 0;
  for (let i = 0; i < segments; i++) {
    const f0 = i / segments, f1 = (i + 1) / segments;
    const w0 = baseW * (1 - (1 - topRatio) * f0);
    const w1 = baseW * (1 - (1 - topRatio) * f1);
    const segH = shaftH / segments;
    const geom = new THREE.CylinderGeometry(w1 / Math.SQRT2, w0 / Math.SQRT2, segH, 4, 1);
    geom.rotateY(Math.PI / 4);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.y = y + segH / 2;
    mesh.castShadow = true;
    g.add(mesh);
    y += segH;
  }
  // Crown: stepped cap + beacon (emissive point only).
  const cap = new THREE.Mesh(new THREE.BoxGeometry(baseW * topRatio * 0.8, crownH, baseW * topRatio * 0.8), mat);
  cap.position.y = y + crownH / 2;
  g.add(cap);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff4455 }));
  beacon.position.y = totalH + 0.01;
  g.add(beacon);
  g.position.set(spot.x, spot.y - 0.012, spot.z);
  hkGroup.add(g);
  landmarkGroups.push(g);
  scenery.push({
    type: 'building', parts: [g], worldX: spot.x, worldZ: spot.z,
    alive: true, landmarkGroup: g, height: totalH
  });
  beaconPositions.push(spot.x, spot.y + totalH + 0.012, spot.z);
  sceneryCounts.drawCallsApprox += segments + 2;
  return g;
}

function placeHKILandmarks() {
  const iccSpot = findLandSpot(-2.5, -0.55, 1.2); // West Kowloon waterfront
  if (iccSpot) taperedTower('asset-hk-icc', iccSpot, 1.61, 0.064, 0.68, 5, 0.07, 0xaFC4d2);
  const ifcSpot = findLandSpot(-0.25, 2.05, 1.2); // Central waterfront
  if (ifcSpot) taperedTower('asset-hk-ifc', ifcSpot, 1.38, 0.06, 0.55, 5, 0.1, 0xb9c8cf);
}

// ---------- regional cities (Shenzhen / Guangzhou / Zhuhai / Taipei) ----------
// Aggregate blocks 0.03-0.08 u footprint, 0.03-0.22 u high, density
// and height falling off from each centre. Pure geography (not in
// `scenery`), like before. City-light points (seasons.js) plus the
// emissive facade windows carry the night read.
const DISTANT_CITIES = [
  { name: 'Shenzhen', cx: 0, cz: -12, rx: 12, rz: 6, cap: 4200, step: 0.085, dens: 0.26, hMax: 0.22, angle: 0.08, tint: 0xa7b6bf },
  { name: 'Guangzhou', cx: -55, cz: -55, rx: 10, rz: 10, cap: 2600, step: 0.11, dens: 0.17, hMax: 0.20, angle: -0.15, tint: 0xb3aa9a },
  { name: 'Zhuhai', cx: -31, cz: 2, rx: 9, rz: 7, cap: 1700, step: 0.11, dens: 0.19, hMax: 0.13, angle: 0.2, tint: 0xb6bcba },
  { name: 'Taipei', cx: 257, cz: -70, rx: 5, rz: 14, cap: 2200, step: 0.11, dens: 0.27, hMax: 0.18, angle: 0.35, tint: 0xa9b4bc }
];
const cityRoofMat = new THREE.MeshStandardMaterial({
  color: 0x707678, roughness: 0.92, transparent: true
});

function placeDistantSkylines() {
  const roofMeshes = [];
  for (const city of DISTANT_CITIES) {
    const capH = percentile(sampleLandHeights(city.cx, city.cz, city.rx, city.rz), 0.65);
    const cityTints = [0, -0.04, 0.04, -0.08].map((l) =>
      new THREE.Color(city.tint).offsetHSL(0, 0, l).getHex());
    const mesh = makeBlockMesh(city.cap, `asset-city-${city.name.toLowerCase()}`, 0xffffff);
    const roof = new THREE.InstancedMesh(boxGeom.clone(), cityRoofMat, city.cap);
    roof.name = `asset-city-${city.name.toLowerCase()}-roof`;
    hideInstances(roof, city.cap);
    roofMeshes.push(roof);
    let placed = 0;
    for (let gx = city.cx - city.rx; gx <= city.cx + city.rx && placed < city.cap; gx += city.step) {
      for (let gz = city.cz - city.rz; gz <= city.cz + city.rz && placed < city.cap; gz += city.step) {
        const x = gx + rand(-city.step * 0.22, city.step * 0.22);
        const z = gz + rand(-city.step * 0.22, city.step * 0.22);
        const rn = Math.hypot((x - city.cx) / city.rx, (z - city.cz) / city.rz);
        if (rn > 1) continue;
        const dens = city.dens * Math.pow(clamp(1.12 - rn * rn, 0, 1), 1.4);
        if (Math.random() > dens) continue;
        const y = groundY(x, z);
        if (y <= LAND_Y || y > capH) continue;
        const centre = clamp(1.05 - rn, 0.12, 1);
        let h = clamp(0.03 + (city.hMax - 0.03) * Math.pow(Math.random(), 1.7) * (0.3 + 0.7 * centre), 0.03, 0.22);
        if (Math.random() < 0.012 * centre) h = rand(city.hMax * 0.78, city.hMax); // centre landmarks
        const w = rand(0.03, 0.08);
        const d = rand(0.03, 0.08);
        const rot = city.angle + rand(-0.09, 0.09);
        // Floors at regional scale: h u = h*3700/4 m real, ~3 m/floor.
        setBlock(mesh, placed, x, y - 0.01, z, w, h, d, rot, (h * 925) / 3, pick(cityTints));
        _q.setFromAxisAngle(_up, rot);
        _s.set(w * 0.94, 0.006, d * 0.94);
        _v.set(x, y - 0.01 + h + 0.003, z);
        _m.compose(_v, _q, _s);
        roof.setMatrixAt(placed, _m);
        if (placed % 6 === 0) cityLightPositions.push(x, y + h * rand(0.5, 0.95), z);
        placed++;
      }
    }
    finishInstanced(mesh, placed);
    finishInstanced(roof, placed);
    sceneryGroup.add(mesh, roof);
    sceneryCounts.cities[city.name] = placed;
  }
  detailFadeMats.push({ mat: cityRoofMat, near: 70, far: 130, meshes: roofMeshes });
  placeTaipei101();
}

// Taipei 101: podium <=0.035 u, shaft ~0.018 u, total 0.549 u
// (508 m at regional x4). Eight flared stacked modules + spire;
// module detail is a handful of meshes, visible at close LOD and
// a thin silhouette from Region — never a kilometre-wide tower.
function placeTaipei101() {
  const spot = findLandSpot(257, -70, 3) || { x: 257, z: -70, y: Math.max(groundY(257, -70), 0.07) };
  const g = new THREE.Group();
  g.name = 'asset-taipei101';
  const mat = makeFacadeMaterial({ tint: 0xaebfc6, roughness: 0.45 });
  mat.map = facadeTex.diffuse.clone(); mat.map.needsUpdate = true;
  mat.map.repeat.set(0.7, 9);
  mat.emissiveMap = facadeTex.emissive.clone(); mat.emissiveMap.needsUpdate = true;
  mat.emissiveMap.repeat.copy(mat.map.repeat);
  const podium = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.035), mat);
  podium.position.y = 0.0175;
  g.add(podium);
  let y = 0.035;
  const moduleH = (0.50 - y) / 8;
  for (let i = 0; i < 8; i++) {
    // Each module flares outward toward its top (bamboo-segment read).
    const wBot = 0.0165, wTop = 0.0195;
    const geom = new THREE.CylinderGeometry(wTop / Math.SQRT2, wBot / Math.SQRT2, moduleH, 4, 1);
    geom.rotateY(Math.PI / 4);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.y = y + moduleH / 2;
    g.add(mesh);
    y += moduleH;
  }
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.02, 0.014), mat);
  cap.position.y = y + 0.01; g.add(cap); y += 0.02;
  const spireH = 0.549 - y;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.0008, 0.0035, spireH, 6), mat);
  spire.position.y = y + spireH / 2;
  g.add(spire);
  g.position.set(spot.x, spot.y - 0.008, spot.z);
  g.rotation.y = 0.4;
  sceneryGroup.add(g);
  sceneryCounts.cities.Taipei101 = 1;
  sceneryCounts.drawCallsApprox += 11;
}

// ---------- villages (aggregate clusters of row-houses) ----------
// One cluster = 0.05-0.12 u across: 2-3 rows of sub-houses (each a
// row aggregate, not one dwelling) with a lane gap between rows.
// Wall box + roof prism are two InstancedMeshes for every village on
// the map. Core clusters (near HK) are destructible scenery as one
// entry per cluster; regional clusters are pure geography.
const HOUSE_MAX = 5200;
const villageGroup = new THREE.Group();
villageGroup.name = 'asset-villages';
sceneryGroup.add(villageGroup);
let houseWallMesh = null, houseRoofMesh = null;
const houseData = []; // {x,z,y,w,d,h,roofH,rot,alive}
let houseCount = 0;
const villageClusters = []; // {x,z,y,core,alive,houseIndices:[]}

const WALL_TINTS = [0xe2dccb, 0xd8d2c2, 0xcfc4ae, 0xdcd8cc, 0xc6bba6, 0xbcc2c0];
const ROOF_TINTS = [0x8a6f5c, 0x776557, 0x6b5a4c, 0x5f6a6e, 0x7d6a52, 0x66705c];

const SETTLEMENTS = [
  // Inland Guangdong towns / Taiwan settlements (regional scale).
  { cx: -40, cz: -30, r: 4, n: 26 }, { cx: -70, cz: -15, r: 4, n: 24 },
  { cx: -50, cz: 20, r: 4, n: 22 }, { cx: -95, cz: -55, r: 5, n: 24 },
  { cx: -25, cz: -50, r: 4, n: 20 }, { cx: -110, cz: 10, r: 5, n: 22 },
  { cx: -100, cz: 20, r: 4, n: 18 }, { cx: -60, cz: -70, r: 4, n: 18 },
  { cx: -135, cz: -30, r: 5, n: 18 }, { cx: -40, cz: 9, r: 4, n: 11 },
  { cx: -85, cz: -80, r: 4, n: 13 }, { cx: -120, cz: -45, r: 4, n: 13 },
  { cx: -85, cz: 26, r: 4, n: 11 },
  { cx: 250, cz: -58, r: 3, n: 11 }, { cx: 259, cz: -72, r: 3, n: 9 },
  { cx: 247, cz: -42, r: 2.5, n: 8 },
  // Lantau / outlying islands / New Territories (core scale).
  { cx: -9.5, cz: 2.5, r: 2, n: 12 }, { cx: -2.5, cz: 7.5, r: 1.5, n: 8 },
  { cx: 7.5, cz: -3, r: 2, n: 10 }, { cx: 9.5, cz: 1.5, r: 1, n: 5 },
  { cx: -8.5, cz: -6.5, r: 1, n: 5 }, { cx: 4.5, cz: 8, r: 1, n: 5 }, // Tung Chung side (old -6.5,-5.5 is sea)
  { cx: 0.5, cz: -7.5, r: 3.5, n: 14 }, { cx: 5, cz: -9, r: 2, n: 8 }
];

function makeVillageInstances() {
  houseWallMesh = new THREE.InstancedMesh(boxGeom.clone(),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, map: wallTex }), HOUSE_MAX);
  houseWallMesh.name = 'asset-villages-walls';
  hideInstances(houseWallMesh, HOUSE_MAX);
  // Gabled prism roof: 3-sided cylinder, apex up. After rotations the
  // triangle spans x [-0.433,0.433], y [-0.25,0.5], z [-0.5,0.5].
  const prism = new THREE.CylinderGeometry(0.5, 0.5, 1, 3, 1);
  prism.rotateX(Math.PI / 2);
  prism.rotateZ(Math.PI);
  houseRoofMesh = new THREE.InstancedMesh(prism,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, map: roofTex }), HOUSE_MAX);
  houseRoofMesh.name = 'asset-villages-roofs';
  hideInstances(houseRoofMesh, HOUSE_MAX);
  villageGroup.add(houseWallMesh, houseRoofMesh);
}

function setHouseMatrix(i, scale) {
  const hd = houseData[i];
  if (!hd) return;
  _q.setFromAxisAngle(_up, hd.rot);
  if (scale <= 0.01) {
    _s.setScalar(0); _v.set(0, -10, 0); _m.compose(_v, _q, _s);
    houseWallMesh.setMatrixAt(i, _m);
    houseRoofMesh.setMatrixAt(i, _m);
  } else {
    _s.set(hd.w * scale, hd.h * scale, hd.d * scale);
    _v.set(hd.x, hd.y + (hd.h * scale) / 2, hd.z);
    _m.compose(_v, _q, _s);
    houseWallMesh.setMatrixAt(i, _m);
    _s.set((hd.w * 1.08 / 0.866) * scale, (hd.roofH / 0.75) * scale, hd.d * 1.08 * scale);
    _v.set(hd.x, hd.y + hd.h * scale + (hd.roofH * scale) / 3, hd.z);
    _m.compose(_v, _q, _s);
    houseRoofMesh.setMatrixAt(i, _m);
  }
  houseWallMesh.instanceMatrix.needsUpdate = true;
  houseRoofMesh.instanceMatrix.needsUpdate = true;
}

function spawnVillageCluster(cx, cz, core, angle) {
  const across = rand(0.05, 0.12);
  const rows = Math.random() < 0.45 ? 3 : 2;
  const perRow = 3 + Math.floor(Math.random() * 3); // 3-5
  const lane = across * 0.16;
  const rowDepth = (across - lane * (rows - 1)) / rows;
  const houseW = (across / perRow) * rand(0.78, 0.92);
  const maxTotalH = core ? rand(0.025, 0.05) : rand(0.01, 0.025);
  const cosA = Math.cos(angle), sinA = Math.sin(angle);
  const indices = [];
  for (let rI = 0; rI < rows; rI++) {
    const localZ = -across / 2 + rowDepth / 2 + rI * (rowDepth + lane);
    for (let cI = 0; cI < perRow; cI++) {
      if (houseCount >= HOUSE_MAX) break;
      if (Math.random() < 0.12) continue; // gaps in the row
      const localX = -across / 2 + (across / perRow) * (cI + 0.5) + rand(-0.004, 0.004);
      const x = cx + localX * cosA - localZ * sinA;
      const z = cz + localX * sinA + localZ * cosA;
      const y = groundY(x, z);
      if (y <= LAND_Y) continue;
      const totalH = maxTotalH * rand(0.72, 1);
      const roofH = totalH * rand(0.3, 0.42);
      const i = houseCount++;
      houseData[i] = {
        x, z, y: y - 0.006, w: houseW, d: rowDepth * rand(0.85, 1),
        h: totalH - roofH, roofH, rot: angle + rand(-0.05, 0.05), alive: true
      };
      _c.setHex(pick(WALL_TINTS)); houseWallMesh.setColorAt(i, _c);
      _c.setHex(pick(ROOF_TINTS)); houseRoofMesh.setColorAt(i, _c);
      setHouseMatrix(i, 1);
      indices.push(i);
      sceneryCounts.houses++;
    }
  }
  if (!indices.length) return;
  const cluster = { x: cx, z: cz, y: groundY(cx, cz), core, alive: true, houseIndices: indices };
  const ci = villageClusters.length;
  villageClusters.push(cluster);
  sceneryCounts.villages++;
  if (core) {
    scenery.push({
      type: 'building', parts: [], worldX: cx, worldZ: cz, alive: true,
      villageIndex: ci, height: maxTotalH
    });
  }
}

function placeVillages() {
  for (const st of SETTLEMENTS) {
    const core = Math.hypot(st.cx, st.cz) < 16;
    const capH = Math.max(0.3, percentile(sampleLandHeights(st.cx, st.cz, st.r, st.r), 0.7));
    const angle = Math.random() * Math.PI;
    let placed = 0;
    for (let attempt = 0; attempt < st.n * 80 && placed < st.n; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * st.r;
      const x = st.cx + Math.cos(a) * rr;
      const z = st.cz + Math.sin(a) * rr;
      const y = groundY(x, z);
      if (y <= LAND_Y || y > capH) continue;
      if (Math.abs(x) < 6.5 && z > 1.6 && z < 4.8) continue; // HK skyline strips
      if (Math.abs(x) < 5 && z > -6.4 && z < 0.1) continue;
      let ok = true;
      for (const vc of villageClusters) {
        const dx = vc.x - x, dz = vc.z - z;
        if (dx * dx + dz * dz < 0.16 * 0.16) { ok = false; break; }
      }
      if (!ok) continue;
      spawnVillageCluster(x, z, core, angle + rand(-0.35, 0.35));
      placed++;
    }
    sceneryCounts.housesByCluster[`${st.cx},${st.cz}`] = placed;
  }
  finishInstanced(houseWallMesh, houseCount);
  finishInstanced(houseRoofMesh, houseCount);
}

// ---------- farms / fields / ponds (terrain-conforming merged) ----------
// Each field system (0.08-0.25 u across) is subdivided strips/parcels
// built in world space; every vertex sits on meshGroundHeight + a
// 0.002-0.006 u lift, so fields drape slopes instead of floating as
// cards. Hedgerow + irrigation lines are a separate merged mesh that
// fades at distance. Ponds are irregular conforming polygons.
const farmGroup = new THREE.Group();
farmGroup.name = 'asset-farms';
sceneryGroup.add(farmGroup);
const CROP_COLOURS = [0x6d7f4e, 0x7d8a58, 0x5d7046, 0x8a7a52, 0x9c8a5e, 0x55683e, 0x7d6b45, 0x87915c, 0x6b7a4a];
const POND_COLOURS = [0x5a6f76, 0x64807e, 0x52666e, 0x6f8a90];

function makeGeomBuilder() {
  return { pos: [], col: [], idx: [], n: 0 };
}
function builderVertex(b, x, y, z, color, jitter) {
  b.pos.push(x, y, z);
  const j = 1 + (Math.random() - 0.5) * jitter;
  b.col.push(Math.min(1, color.r * j), Math.min(1, color.g * j), Math.min(1, color.b * j));
  return b.n++;
}
// Subdivided quad patch draped on the terrain mesh. Corners are
// world XZ; lift is height above the mesh surface.
function drapeQuad(b, x00, z00, x10, z10, x01, z01, x11, z11, segX, segZ, lift, color) {
  const base = b.n;
  for (let j = 0; j <= segZ; j++) {
    for (let i = 0; i <= segX; i++) {
      const u = i / segX, v = j / segZ;
      const x = (x00 * (1 - u) + x10 * u) * (1 - v) + (x01 * (1 - u) + x11 * u) * v;
      const z = (z00 * (1 - u) + z10 * u) * (1 - v) + (z01 * (1 - u) + z11 * u) * v;
      builderVertex(b, x, groundY(x, z) + lift, z, color, 0.1);
    }
  }
  for (let j = 0; j < segZ; j++) {
    for (let i = 0; i < segX; i++) {
      const a = base + j * (segX + 1) + i;
      const c = a + segX + 1;
      b.idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
}
function builderMesh(b, material, name) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  geom.setIndex(b.idx);
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  sceneryCounts.drawCallsApprox += 1;
  return mesh;
}

function placeFarmland() {
  const fields = makeGeomBuilder();
  const hedges = makeGeomBuilder();
  const ponds = makeGeomBuilder();
  const boxes = [
    { x0: -140, x1: -18, z0: -90, z1: 55, target: 430, pct: 0.45 }, // Guangdong lowlands
    { x0: -60, x1: -10, z0: -5, z1: 30, target: 150, pct: 0.32 }, // Pearl Delta ponds/fields
    { x0: -10, x1: 10, z0: -13, z1: -3, target: 70, pct: 0.45 }, // New Territories
    { x0: 243, x1: 260, z0: -80, z1: -40, target: 80, pct: 0.4 } // Taiwan west plain
  ];
  const placedAt = [];
  let systems = 0, strips = 0, pondCount = 0;
  const col = new THREE.Color();
  for (const box of boxes) {
    const capH = percentile(sampleLandHeights(
      (box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2,
      (box.x1 - box.x0) / 2, (box.z1 - box.z0) / 2), box.pct);
    let placed = 0;
    for (let attempt = 0; attempt < box.target * 60 && placed < box.target; attempt++) {
      const cx = rand(box.x0, box.x1);
      const cz = rand(box.z0, box.z1);
      const y = groundY(cx, cz);
      if (y <= LAND_Y || y > capH) continue;
      if (Math.abs(cx) < 6.8 && cz > -6.5 && cz < 4.9) continue; // HK urban zones
      if (Math.hypot(cx + 6.4, cz + 6) < 1.4 || Math.hypot(cx - 0.2, cz + 7.9) < 1.4 ||
          Math.hypot(cx - 5, cz + 9) < 1.4) continue; // NT new towns
      let ok = true;
      for (const p of placedAt) {
        const dx = p.x - cx, dz = p.z - cz;
        if (dx * dx + dz * dz < 0.34 * 0.34) { ok = false; break; }
      }
      if (!ok) continue;
      for (const vc of villageClusters) {
        const dx = vc.x - cx, dz = vc.z - cz;
        if (dx * dx + dz * dz < 0.22 * 0.22) { ok = false; break; }
      }
      if (!ok) continue;
      placedAt.push({ x: cx, z: cz });
      placed++; systems++;
      const across = rand(0.08, 0.25);
      const depth = across * rand(0.55, 1);
      const ang = Math.random() * Math.PI;
      const cosA = Math.cos(ang), sinA = Math.sin(ang);
      const toWorld = (lx, lz) => [cx + lx * cosA - lz * sinA, cz + lx * sinA + lz * cosA];
      const cols = 3 + Math.floor(Math.random() * 4); // 3-6 strips
      const rows = 1 + Math.floor(Math.random() * 3); // 1-3 parcel rows
      const lift = rand(0.0025, 0.005);
      for (let ci = 0; ci < cols; ci++) {
        for (let ri = 0; ri < rows; ri++) {
          const gap = 0.0035;
          const lx0 = -across / 2 + (across / cols) * ci + gap;
          const lx1 = -across / 2 + (across / cols) * (ci + 1) - gap;
          const lz0 = -depth / 2 + (depth / rows) * ri + gap;
          const lz1 = -depth / 2 + (depth / rows) * (ri + 1) - gap;
          const [ax, az] = toWorld(lx0, lz0);
          const [bx, bz] = toWorld(lx1, lz0);
          const [cxp, czp] = toWorld(lx0, lz1);
          const [dxp, dzp] = toWorld(lx1, lz1);
          if (groundY(ax, az) <= LAND_Y || groundY(dxp, dzp) <= LAND_Y) continue;
          col.setHex(pick(CROP_COLOURS));
          drapeQuad(fields, ax, az, bx, bz, cxp, czp, dxp, dzp, 2, 2, lift, col);
          strips++;
        }
      }
      // Hedgerow along the long edges + one irrigation line across.
      col.setHex(0x44543a);
      for (const lz of [-depth / 2, depth / 2]) {
        const [ax, az] = toWorld(-across / 2, lz - 0.003);
        const [bx, bz] = toWorld(across / 2, lz - 0.003);
        const [cxp, czp] = toWorld(-across / 2, lz + 0.003);
        const [dxp, dzp] = toWorld(across / 2, lz + 0.003);
        drapeQuad(hedges, ax, az, bx, bz, cxp, czp, dxp, dzp, 4, 1, 0.006, col);
      }
      col.setHex(0x7d9296);
      {
        const [ax, az] = toWorld(-across / 2, -0.0025);
        const [bx, bz] = toWorld(across / 2, -0.0025);
        const [cxp, czp] = toWorld(-across / 2, 0.0025);
        const [dxp, dzp] = toWorld(across / 2, 0.0025);
        drapeQuad(hedges, ax, az, bx, bz, cxp, czp, dxp, dzp, 4, 1, 0.004, col);
      }
      // Irregular pond inside ~35% of systems: jittered polygon fan,
      // centre + ring, every vertex draped on the mesh.
      if (Math.random() < 0.35) {
        const pr = across * rand(0.16, 0.28);
        const [pcx, pcz] = toWorld(rand(-across / 4, across / 4), rand(-depth / 4, depth / 4));
        if (groundY(pcx, pcz) > LAND_Y) {
          col.setHex(pick(POND_COLOURS));
          const centreIdx = builderVertex(ponds, pcx, groundY(pcx, pcz) + 0.0045, pcz, col, 0.04);
          const ring = [];
          const nSeg = 9;
          for (let i = 0; i < nSeg; i++) {
            const a = (i / nSeg) * Math.PI * 2;
            const rr = pr * rand(0.65, 1.15);
            const x = pcx + Math.cos(a) * rr;
            const z = pcz + Math.sin(a) * rr * 0.75;
            ring.push(builderVertex(ponds, x, groundY(x, z) + 0.0045, z, col, 0.04));
          }
          for (let i = 0; i < nSeg; i++) {
            ponds.idx.push(centreIdx, ring[(i + 1) % nSeg], ring[i]);
          }
          pondCount++;
        }
      }
    }
  }
  const fieldMesh = builderMesh(fields,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 }), 'asset-farms-fields');
  const hedgeMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, transparent: true
  });
  const hedgeMesh = builderMesh(hedges, hedgeMat, 'asset-farms-hedgerows');
  const pondMesh = builderMesh(ponds,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.08 }),
    'asset-farms-ponds');
  farmGroup.add(fieldMesh, hedgeMesh, pondMesh);
  detailFadeMats.push({ mat: hedgeMat, near: 120, far: 220, meshes: [hedgeMesh] });
  sceneryCounts.farms = systems;
  sceneryCounts.farmsByType = { systems, strips, ponds: pondCount };
}

// ---------- groves (merged irregular canopy masses) ----------
// One instance = a grove, not a tree: 5-7 noise-displaced flattened
// icosahedron blobs merged into one geometry (unit diameter/height),
// vertex-coloured, speckle-textured, flat-shaded. Core groves use
// detail-1 blobs, regional detail-0. A merged trunk cluster is a
// separate instanced mesh that fades out beyond ~80 u (trunks are
// sub-pixel past that; the canopy mass carries the read).
const GROVE_CORE_MAX = 900;
const GROVE_REG_MAX = 2100;
const TREE_KINDS = ['broadleaf', 'conifer', 'palm', 'willow', 'umbrella', 'bamboo'];
const groveGroup = new THREE.Group();
groveGroup.name = 'asset-groves';
sceneryGroup.add(groveGroup);
let groveCoreMesh = null, groveRegMesh = null, trunkMesh = null;
const treeData = []; // {x,z,y,w,h,core,kind,kindIndex,alive,growT,rot}
let treeCount = 0;
let groveCoreCount = 0, groveRegCount = 0;
const trunkMat = new THREE.MeshStandardMaterial({
  color: 0x5a4636, roughness: 0.95, transparent: true
});

function hashNoise(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function makeCanopyGeometry(detail, seed, nBlobs = 6) {
  const blobs = [];
  const greens = [0x4d7040, 0x3f6338, 0x5a7a46, 0x46683a, 0x68804c, 0x37592f];
  for (let i = 0; i < nBlobs; i++) {
    const a = (i / nBlobs) * Math.PI * 2 + seed;
    const ringR = i === 0 ? 0 : rand(0.18, 0.3);
    const bx = Math.cos(a) * ringR;
    const bz = Math.sin(a) * ringR;
    const by = i === 0 ? 0.62 : rand(0.38, 0.58);
    const br = i === 0 ? 0.34 : rand(0.22, 0.3);
    const geom = new THREE.IcosahedronGeometry(br, detail);
    const pos = geom.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(greens[i % greens.length]);
    for (let v = 0; v < pos.count; v++) {
      let x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      // Displacement keyed on rounded position so duplicated vertices
      // of the non-indexed polyhedron move together (no cracks).
      const n = 0.82 + hashNoise(
        Math.round((x + bx) * 40) + seed * 10,
        Math.round((y + by) * 40),
        Math.round((z + bz) * 40)) * 0.36;
      x *= n; z *= n; y *= n * 0.72; // flattened canopy mass
      pos.setXYZ(v, x + bx, y + by, z + bz);
      const shade = 0.82 + hashNoise(v, i, seed) * 0.36;
      colors[v * 3] = Math.min(1, base.r * shade * 1.25);
      colors[v * 3 + 1] = Math.min(1, base.g * shade * 1.25);
      colors[v * 3 + 2] = Math.min(1, base.b * shade * 1.25);
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();
    blobs.push(geom);
  }
  const merged = mergeGeometries(blobs);
  // Normalise to unit footprint/height (y 0..1) for instance scaling.
  merged.computeBoundingBox();
  const bb = merged.boundingBox;
  const sx = 1 / Math.max(0.001, bb.max.x - bb.min.x);
  const sy = 1 / Math.max(0.001, bb.max.y - bb.min.y);
  const sz = 1 / Math.max(0.001, bb.max.z - bb.min.z);
  merged.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  merged.scale(sx, sy, sz);
  return merged;
}

function makeTrunkGeometry() {
  const parts = [];
  for (const [ox, oz, tilt] of [[0, 0, 0.04], [0.16, 0.08, -0.09], [-0.14, 0.1, 0.11], [0.05, -0.15, -0.05]]) {
    const t = new THREE.CylinderGeometry(0.016, 0.03, 0.5, 5);
    t.rotateZ(tilt);
    t.translate(ox, 0.25, oz);
    parts.push(t);
  }
  return mergeGeometries(parts);
}

function makeGroveInstances() {
  const canopyMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: canopyTex, roughness: 0.95, flatShading: true
  });
  groveCoreMesh = new THREE.InstancedMesh(makeCanopyGeometry(1, 1.7, 5), canopyMat, GROVE_CORE_MAX);
  groveCoreMesh.name = 'asset-groves-core';
  hideInstances(groveCoreMesh, GROVE_CORE_MAX);
  groveCoreMesh.castShadow = true;
  groveRegMesh = new THREE.InstancedMesh(makeCanopyGeometry(0, 4.3), canopyMat, GROVE_REG_MAX);
  groveRegMesh.name = 'asset-groves-regional';
  hideInstances(groveRegMesh, GROVE_REG_MAX);
  trunkMesh = new THREE.InstancedMesh(makeTrunkGeometry(), trunkMat, GROVE_CORE_MAX);
  trunkMesh.name = 'asset-groves-trunks';
  hideInstances(trunkMesh, GROVE_CORE_MAX);
  groveGroup.add(groveCoreMesh, groveRegMesh, trunkMesh);
  detailFadeMats.push({ mat: trunkMat, near: 45, far: 85, meshes: [trunkMesh] });
}

function setTreeMatrix(i, scale) {
  const t = treeData[i];
  if (!t) return;
  _q.setFromAxisAngle(_up, t.rot);
  const mesh = t.core ? groveCoreMesh : groveRegMesh;
  if (scale <= 0.01) {
    _s.setScalar(0); _v.set(0, -10, 0); _m.compose(_v, _q, _s);
    mesh.setMatrixAt(t.kindIndex, _m);
    if (t.core) trunkMesh.setMatrixAt(t.kindIndex, _m);
  } else {
    _s.set(t.w * scale, t.h * scale, t.w * t.depth * scale);
    _v.set(t.x, t.y, t.z);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(t.kindIndex, _m);
    if (t.core) {
      _s.set(t.w * scale, t.h * scale, t.w * t.depth * scale);
      _m.compose(_v, _q, _s);
      trunkMesh.setMatrixAt(t.kindIndex, _m);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (t.core) trunkMesh.instanceMatrix.needsUpdate = true;
}

function pickTreeKind(h) {
  if (h > 0.9) return Math.random() < 0.8 ? 'conifer' : 'umbrella';
  if (h < 0.22) return Math.random() < 0.55 ? 'palm' : 'willow';
  const r = Math.random();
  return r < 0.62 ? 'broadleaf' : r < 0.82 ? 'bamboo' : 'umbrella';
}

function isValidTreeSpot(wx, wz, maxH = 2.2) {
  const y = groundY(wx, wz);
  if (y <= LAND_Y || y > maxH) return false;
  if (Math.abs(wx) < 6.8 && wz > 1.6 && wz < 4.9) return false; // HK Island urban strip
  if (Math.abs(wx) < 5.2 && wz > -6.5 && wz < 0.1) return false; // Kowloon urban strip
  for (const vc of villageClusters) {
    const dx = vc.x - wx, dz = vc.z - wz;
    if (dx * dx + dz * dz < 0.1 * 0.1) return false;
  }
  return true;
}

export function spawnTree(wx, wz, withGrowth, kindHint) {
  const core = Math.abs(wx) < 16 && Math.abs(wz) < 16;
  if (core && groveCoreCount >= GROVE_CORE_MAX) return;
  if (!core && groveRegCount >= GROVE_REG_MAX) return;
  const kind = (kindHint && TREE_KINDS.includes(kindHint))
    ? kindHint : pickTreeKind(groundY(wx, wz));
  const kindIndex = core ? groveCoreCount++ : groveRegCount++;
  const i = treeCount++;
  const w = core ? rand(0.06, 0.16) : rand(0.04, 0.12);
  const h = core ? rand(0.04, 0.09) : rand(0.015, 0.04);
  treeData[i] = {
    x: wx, z: wz, y: groundY(wx, wz) - 0.008, w, h,
    depth: rand(0.75, 1.0), core, kind, kindIndex,
    alive: true, growT: withGrowth ? 0 : 1, rot: Math.random() * Math.PI * 2
  };
  const mesh = core ? groveCoreMesh : groveRegMesh;
  // Near-white tint variation over the baked vertex greens.
  const tint = rand(0.82, 1.08);
  _c.setRGB(tint * rand(0.92, 1), tint, tint * rand(0.88, 0.98));
  mesh.setColorAt(kindIndex, _c);
  mesh.instanceColor.needsUpdate = true;
  setTreeMatrix(i, withGrowth ? 0.01 : 1);
  scenery.push({ type: 'tree', parts: [], worldX: wx, worldZ: wz, alive: true, treeIndex: i });
  sceneryCounts.trees[kind]++;
  sceneryCounts.trees.total++;
  if (core) sceneryCounts.groves.core++; else sceneryCounts.groves.regional++;
  if (withGrowth) growingTrees.push({ treeIndex: i, age: 0, maxAge: 0.7 });
}

// Scatter groves in a box; thresholds fitted to the box's own height
// distribution. A spatial hash keeps canopy masses from stacking on
// one spot while still allowing forest overlap at the edges.
function scatterTreesInBox(x0, x1, z0, z1, target, attempts, onlyLowland, regionName) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const hs = sampleLandHeights(cx, cz, (x1 - x0) / 2, (z1 - z0) / 2);
  const capH = percentile(hs, onlyLowland ? 0.2 : 0.94);
  const palmH = percentile(hs, 0.12);
  const coniferH = percentile(hs, 0.68);
  const spacing = (Math.abs(cx) < 16 && Math.abs(cz) < 16) ? 0.13 : 0.09;
  const hash = new Map();
  const cell = spacing;
  let placed = 0;
  for (let attempt = 0; attempt < attempts && placed < target; attempt++) {
    const wx = rand(x0, x1);
    const wz = rand(z0, z1);
    if (!isValidTreeSpot(wx, wz, capH)) continue;
    const hx = Math.floor(wx / cell), hz = Math.floor(wz / cell);
    let ok = true;
    for (let a = -1; a <= 1 && ok; a++) {
      for (let b = -1; b <= 1 && ok; b++) {
        const pts = hash.get(`${hx + a},${hz + b}`);
        if (!pts) continue;
        for (const p of pts) {
          const dx = p[0] - wx, dz = p[1] - wz;
          if (dx * dx + dz * dz < spacing * spacing) { ok = false; break; }
        }
      }
    }
    if (!ok) continue;
    const key = `${hx},${hz}`;
    if (!hash.has(key)) hash.set(key, []);
    hash.get(key).push([wx, wz]);
    const h = groundY(wx, wz);
    let kindHint;
    if (onlyLowland) kindHint = 'palm';
    else if (h <= palmH) kindHint = Math.random() < 0.55 ? 'palm' : 'willow';
    else if (h >= coniferH) kindHint = Math.random() < 0.85 ? 'conifer' : 'umbrella';
    else {
      const roll = Math.random();
      kindHint = roll < 0.62 ? 'broadleaf' : roll < 0.82 ? 'bamboo' : 'umbrella';
    }
    const before = treeCount;
    spawnTree(wx, wz, false, kindHint);
    if (treeCount > before) placed++;
  }
  sceneryCounts.treesByRegion[regionName] = (sceneryCounts.treesByRegion[regionName] || 0) + placed;
  return placed;
}

// ---------- night points (beacons + city-light texture) ----------
// Emissive is windows/lights only. These Points are the far-LOD
// night read (urban texture from Default/Region); opacity follows
// night factor + storm mood in updateScenery. No per-frame work.
let beaconMat = null, cityLightMat = null;
function makePoints(positions, color, size, name) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color, size, sizeAttenuation: false, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geom, mat);
  points.name = name;
  points.frustumCulled = false;
  sceneryGroup.add(points);
  sceneryCounts.drawCallsApprox += 1;
  return mat;
}

let _seasonHud = null; // lazy: static import would cycle scenery->seasons->sky->enemies->scenery
export function setupScenery() {
  import('./seasons.js')
    .then((m) => { _seasonHud = m.getSeasonHudState(); })
    .catch(() => { _seasonHud = null; });
  makeGroveInstances();
  makeVillageInstances();
  placeSkyline(); // HK blocks + ICC/IFC
  placeDistantSkylines(); // regional cities + Taipei 101
  placeVillages();
  placeFarmland();
  // Groves last so they avoid village clusters. Denser than the old
  // 610 lollipop trees because each instance is now a canopy mass
  // that textures the land instead of standing as a toy.
  scatterTreesInBox(-14, 14, -14, 14, 650, 14000, false, 'Hong Kong / NT');
  scatterTreesInBox(-150, -15, -95, 50, 1150, 26000, false, 'Guangdong forests');
  scatterTreesInBox(243, 263, -95, -40, 420, 9000, false, 'Taiwan slopes');
  scatterTreesInBox(-14, 14, -14, 14, 90, 4000, true, 'HK coast palms');
  scatterTreesInBox(-150, -10, -90, 55, 160, 7000, true, 'Guangdong coast palms');
  scatterTreesInBox(243, 263, -95, -40, 60, 3000, true, 'Taiwan coast palms');
  finishInstanced(groveCoreMesh, groveCoreCount);
  finishInstanced(groveRegMesh, groveRegCount);
  finishInstanced(trunkMesh, groveCoreCount);
  beaconMat = makePoints(beaconPositions, 0xff5566, 3, 'asset-hk-beacons');
  cityLightMat = makePoints(cityLightPositions, 0xffd9a0, 2, 'asset-city-lights');
}

// LOD fade + night emissive. Camera distance is the only input;
// detail layers fade before they become confetti, massing stays.
let _lodTimer = 1; // force first update
export function updateScenery(dt) {
  for (let i = growingTrees.length - 1; i >= 0; i--) {
    const gt = growingTrees[i];
    gt.age += dt;
    const t = Math.min(1, gt.age / gt.maxAge);
    const scale = (1 - Math.pow(1 - t, 3)) + Math.sin(t * Math.PI * 2) * (1 - t) * 0.15;
    if (treeData[gt.treeIndex]) setTreeMatrix(gt.treeIndex, Math.max(0.01, scale));
    if (t >= 1) {
      if (treeData[gt.treeIndex]) setTreeMatrix(gt.treeIndex, 1);
      growingTrees.splice(i, 1);
    }
  }
  _lodTimer += dt;
  if (_lodTimer < 0.2) return;
  _lodTimer = 0;
  const dist = camera.position.distanceTo(controls.target);
  for (const d of detailFadeMats) {
    const f = clamp((d.far - dist) / Math.max(1, d.far - d.near), 0, 1);
    d.mat.opacity = f;
    const vis = f > 0.02;
    for (const mesh of d.meshes) mesh.visible = vis;
  }
  const nightF = (_seasonHud && _seasonHud.nightF) || 0;
  const glow = clamp(0.14 + nightF * 0.8 + state.stormMood * 0.3, 0.14, 1.1);
  for (const m of glowMats) m.emissiveIntensity = glow;
  if (beaconMat) beaconMat.opacity = clamp(0.25 + nightF * 0.75, 0, 1);
  if (cityLightMat) cityLightMat.opacity = clamp(nightF * 0.85 + state.stormMood * 0.2, 0, 0.9);
}

export function updateTreeRegrowth(dt) {
  for (const ds of destroyedSpots) ds.age += dt;
  for (let i = destroyedSpots.length - 1; i >= 0; i--) {
    const ds = destroyedSpots[i];
    if (ds.age > REGROW_COOLDOWN + 10) { destroyedSpots.splice(i, 1); continue; }
    if (ds.age > REGROW_COOLDOWN && Math.random() < REGROW_CHANCE_PER_SEC * dt) {
      const jx = ds.x + (Math.random() - 0.5) * 0.5;
      const jz = ds.z + (Math.random() - 0.5) * 0.5;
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

/** Restore the city + forest after a game restart. */
export function resetScenery() {
  scenery.length = 0;
  destroyedSpots.length = 0;
  growingTrees.length = 0;
  for (let i = 0; i < hkData.length; i++) {
    const b = hkData[i];
    if (!b) continue;
    b.alive = true;
    setHKMatrix(i, 1);
    scenery.push({ type: 'building', parts: [], worldX: b.x, worldZ: b.z, alive: true, hkIndex: i, height: b.h });
  }
  for (const g of landmarkGroups) {
    g.visible = true;
    scenery.push({
      type: 'building', parts: [g], worldX: g.position.x, worldZ: g.position.z,
      alive: true, landmarkGroup: g, height: g.name === 'asset-hk-icc' ? 1.61 : 1.38
    });
  }
  for (let ci = 0; ci < villageClusters.length; ci++) {
    const vc = villageClusters[ci];
    if (!vc.core) continue;
    vc.alive = true;
    for (const hi of vc.houseIndices) {
      houseData[hi].alive = true;
      setHouseMatrix(hi, 1);
    }
    scenery.push({
      type: 'building', parts: [], worldX: vc.x, worldZ: vc.z, alive: true,
      villageIndex: ci, height: 0.04
    });
  }
  for (let i = 0; i < treeCount; i++) {
    const t = treeData[i];
    if (!t) continue;
    t.alive = true;
    setTreeMatrix(i, 1);
    scenery.push({ type: 'tree', parts: [], worldX: t.x, worldZ: t.z, alive: true, treeIndex: i });
  }
}

function spawnLeafBurst(x, y, z) {
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const sp = 0.4 + Math.random() * 0.8;
    const g = new THREE.SphereGeometry(0.016, 3, 3);
    const m = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x5d7a48 : 0x4a6b3c, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    effects.push({ mesh, mat: m, life: 0.7, maxLife: 0.7, geom: g, _vx: Math.cos(a) * sp, _vz: Math.sin(a) * sp, _vy: 0.6 + Math.random() * 0.8, _burst: true });
  }
}

function hideSceneryEntry(s) {
  if (s.type === 'tree') {
    const rec = treeData[s.treeIndex];
    if (rec) { rec.alive = false; setTreeMatrix(s.treeIndex, 0.01); }
  } else if (s.hkIndex !== undefined) {
    const rec = hkData[s.hkIndex];
    if (rec) { rec.alive = false; setHKMatrix(s.hkIndex, 0.01); }
  } else if (s.villageIndex !== undefined) {
    const vc = villageClusters[s.villageIndex];
    if (vc) {
      vc.alive = false;
      for (const hi of vc.houseIndices) {
        houseData[hi].alive = false;
        setHouseMatrix(hi, 0.01);
      }
    }
  } else if (s.landmarkGroup) {
    s.landmarkGroup.visible = false;
  } else {
    for (const part of s.parts) part.visible = false;
  }
}

/** Destroy scenery within radius of a typhoon — buildings explode, groves fly.
 *  Effect spawns are capped per call: a storm crossing dense blocks
 *  destroys every instance in radius but only animates a sample. */
export function destroySceneryNear(wx, wz, radius) {
  const radiusSq = radius * radius;
  let treeHit = 0, buildingHit = 0, treeFx = 0, buildingFx = 0;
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
      const topY = rec ? rec.y + rec.h : 0.2;
      hideSceneryEntry(s);
      if (treeFx < 8) {
        treeFx++;
        spawnLeafBurst(s.worldX, topY, s.worldZ);
        for (let k = 0; k < 2; k++) {
          const g = k === 0
            ? new THREE.CylinderGeometry(0.008, 0.012, 0.07, 5)
            : new THREE.SphereGeometry(0.03, 4, 3);
          const m = new THREE.MeshBasicMaterial({ color: k === 0 ? 0x5d4037 : 0x2e5230, transparent: true, opacity: 1 });
          const mesh = new THREE.Mesh(g, m);
          mesh.position.set(s.worldX, topY, s.worldZ);
          scene.add(mesh);
          const a = Math.random() * Math.PI * 2;
          effects.push({ mesh, mat: m, life: 1.2, maxLife: 1.2, geom: g, _tornado: true, _spin: (Math.random() - 0.5) * 8, _upSpeed: 1 + Math.random() * 1.2, _vx: Math.cos(a) * 0.7, _vz: Math.sin(a) * 0.7 });
        }
      }
    } else {
      buildingHit++;
      hideSceneryEntry(s);
      if (buildingFx < 8) {
        buildingFx++;
        const baseY = Math.max(groundY(s.worldX, s.worldZ), 0.05);
        const flashR = clamp((s.height || 0.2) * 0.35, 0.05, 0.3);
        const flashG = new THREE.SphereGeometry(flashR, 8, 8);
        const flashM = new THREE.MeshBasicMaterial({ color: 0xff8a65, transparent: true, opacity: 0.85 });
        const flash = new THREE.Mesh(flashG, flashM);
        flash.position.set(s.worldX, baseY + (s.height || 0.2) * 0.5, s.worldZ);
        scene.add(flash);
        effects.push({ mesh: flash, mat: flashM, life: 0.4, maxLife: 0.4, geom: flashG, _explosionFlash: true });
        for (let k = 0; k < 6; k++) {
          const angle = (k / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
          const speed = 0.5 + Math.random() * 1.1;
          const dGeom = new THREE.BoxGeometry(0.018, 0.018, 0.018);
          const dMat = new THREE.MeshBasicMaterial({ color: k % 2 === 0 ? 0x90a4ae : 0x607d8b, transparent: true, opacity: 1 });
          const dMesh = new THREE.Mesh(dGeom, dMat);
          dMesh.position.set(s.worldX, baseY + 0.05 + Math.random() * 0.12, s.worldZ);
          scene.add(dMesh);
          effects.push({ mesh: dMesh, mat: dMat, life: 0.9, maxLife: 0.9, geom: dGeom, _vx: Math.cos(angle) * speed, _vz: Math.sin(angle) * speed, _vy: 0.7 + Math.random() * 1, _burst: true, _tumbleX: (Math.random() - 0.5) * 10, _tumbleY: (Math.random() - 0.5) * 10 });
        }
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
    hideSceneryEntry(s);
    scenery.splice(i, 1);
  }
}

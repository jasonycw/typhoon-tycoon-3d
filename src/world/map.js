import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { MAP_MASK_W, MAP_MASK_H, MAP_MASK_B64 } from '../../assets/map-mask.js';

// ==================== REAL-MAP TERRAIN ====================
// The ground is the ORIGINAL Typhoon Tycoon map (TyphoonTycoon/img/map.png):
// greenish-grey mainland fills the north and west, Hong Kong is the small
// yellow patch in the centre-south, Taiwan is the sliver at the eastern
// edge, dark-blue sea to the south and east.
//
// How it is used:
//  * assets/map.png         — verbatim copy of the original map (see README)
//  * assets/map-texture.png — the map with the Hong Kong harbour and channels
//    repainted sea-blue where the analytic HK height field says water, so the
//    ground texture agrees with the playable height field
//  * assets/map-mask.js     — 480x300 land/sea bitmask derived from the map;
//    terrainHeight() samples it, so gameplay (land vs sea, grid cells,
//    placement) follows exactly the coastline the mesh shows.
//
// World mapping (uniform scale, yellow-patch centroid -> world origin):
//   0.45 world units per map pixel; patch centroid (376.9, 233.9) is (0, 0).
//   Plane: x in [-169.6, +262.4], z in [-105.3, +164.7] (432 x 270 units).
//   Playable area stays 30 units (CONFIG.mapSize); the scenery world is
//   bigger. Hong Kong detail (Victoria Harbour, Kowloon peninsula, the
//   islands) comes from an analytic blob field blended in over the map
//   within ~14 units of the centre — the regional map cannot resolve a
//   1 km-wide harbour, so the harbour is carved analytically and the
//   texture is repainted to match.
//
// Layout (world units, centre = Hong Kong, +x east, +z south):
//   Hong Kong Island — long thin east-west strip SOUTH of the harbour
//   Victoria Harbour — open water between the island's north shore (z~2.3)
//                      and Kowloon's south tip (z~-0.2); the centre (0,0)
//                      is water, where the HSI drain radius is centred
//   Kowloon          — peninsula pointing south, joined to the NT at its north
//   New Territories  — large mass to the north, merging into Shenzhen
//   Mainland China   — Shenzhen just north of the border, Guangdong coast
//                      continuing north-west, Zhuhai / Pearl River estuary
//                      to the west (the wide water channel at x~-20..-10)
//   Lantau / Lamma / Sai Kung — as in the analytic field below
//   Taiwan           — distant island silhouette at the eastern edge,
//                      world x ~+245..+262 (the map is cut off there)

export const WORLD_MIN_X = -169.6;
export const WORLD_MAX_X = 262.4;
export const WORLD_MIN_Z = -105.3;
export const WORLD_MAX_Z = 164.7;
const MAP_PX = 376.9; // patch centroid, px -> world (0,0)
const MAP_PY = 233.9;
const MAP_SCALE = 0.45; // world units per map pixel
const MASK_CELL = 0.9; // world units per mask cell (432/480, 270/300)

// Analytic Hong Kong detail (blended in near the centre, weight 1 inside
// r=10, fading to the map mask by r=14).
const BLOBS = [
  // cx, cz, rx, rz, amp
  [0.0, 3.5, 5.5, 1.2, 1.00], // Hong Kong Island (long E-W strip, thin N-S)
  [0.0, -1.7, 2.2, 1.6, 0.85], // Kowloon peninsula (points south)
  [0.5, -7.5, 5.0, 4.0, 1.00], // New Territories
  [-9.5, 2.5, 2.6, 2.2, 0.90], // Lantau
  [-2.5, 7.5, 1.5, 1.3, 0.80], // Lamma
  [7.5, -3.0, 2.4, 2.2, 0.90], // Sai Kung peninsula
  [9.5, 1.5, 1.0, 0.9, 0.70], // eastern islet
  [-6.5, -5.5, 1.2, 1.0, 0.70], // western islet
  [4.5, 8.0, 1.0, 0.9, 0.65] // southern islet
];

const PEAKS = [
  // cx, cz, radius, amp — mountain summits on top of the blobs
  [-1.5, 3.5, 0.9, 0.80], // Victoria Peak
  [0.5, -7.5, 1.2, 0.90], // Tai Mo Shan
  [0.5, -2.8, 0.8, 0.50], // Lion Rock
  [-9.5, 2.5, 0.9, 0.80], // Lantau Peak
  [7.5, -3.0, 1.0, 0.60] // Sai Kung peak
];

// Broad, low mainland hills (real-scale relief far from Hong Kong).
// Land-masked and only outside r=15, so they never touch the play area.
const HILLS = [
  // cx, cz, rx, rz, amp
  [-60, -60, 20, 15, 0.55],
  [-100, -40, 25, 18, 0.80],
  [20, -75, 18, 14, 0.60],
  [-45, -95, 22, 16, 0.70],
  [252, -45, 7, 35, 0.90], // Taiwan central ridge
  [-120, 30, 20, 15, 0.50]
];

const SEA = 0.32; // height-field value below which is water
const LAND_EPS = 0.06; // terrainHeight() above this counts as land

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ---------- map mask (bit = 1 means SEA) + distance transforms ----------
const _maskBytes = (() => {
  const bin = atob(MAP_MASK_B64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
})();

function maskBit(col, row) {
  if (col < 0) col = 0;
  else if (col >= MAP_MASK_W) col = MAP_MASK_W - 1;
  if (row < 0) row = 0;
  else if (row >= MAP_MASK_H) row = MAP_MASK_H - 1;
  const i = row * MAP_MASK_W + col;
  return (_maskBytes[i >> 3] >> (7 - (i & 7))) & 1;
}

/** Distance (cells) to the nearest sea cell (0 on sea) / land cell. */
function chamferDistance(seaIsZero) {
  const W = MAP_MASK_W;
  const H = MAP_MASK_H;
  const d = new Float32Array(W * H);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const isSea = maskBit(c, r) === 1;
      d[r * W + c] = (seaIsZero ? isSea : !isSea) ? 0 : Infinity;
    }
  }
  const SQRT2 = Math.SQRT2;
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < H; r++) {
      const rStart = pass === 0 ? r : H - 1 - r;
      for (let c = 0; c < W; c++) {
        const cc = pass === 0 ? c : W - 1 - c;
        const i = rStart * W + cc;
        const dc = pass === 0 ? -1 : 1;
        const dr = pass === 0 ? -1 : 1;
        let best = d[i];
        if (cc + dc >= 0 && cc + dc < W) best = Math.min(best, d[i + dc] + 1);
        if (rStart + dr >= 0 && rStart + dr < H) {
          best = Math.min(best, d[i + dr * W] + 1);
          if (cc + dc >= 0 && cc + dc < W) best = Math.min(best, d[i + dr * W + dc] + SQRT2);
          if (cc - dc >= 0 && cc - dc < W) best = Math.min(best, d[i + dr * W - dc] + SQRT2);
        }
        d[i] = best;
      }
    }
  }
  return d;
}

const distToSea = chamferDistance(true); // 0 on sea cells, grows inland
const distToLand = chamferDistance(false); // 0 on land cells, grows offshore

function sampleBilinear(grid, x, z) {
  const fx = (x - WORLD_MIN_X) / MASK_CELL - 0.5;
  const fz = (z - WORLD_MIN_Z) / MASK_CELL - 0.5;
  const x0 = Math.max(0, Math.min(MAP_MASK_W - 2, Math.floor(fx)));
  const z0 = Math.max(0, Math.min(MAP_MASK_H - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const tz = Math.max(0, Math.min(1, fz - z0));
  const i00 = z0 * MAP_MASK_W + x0;
  const i10 = i00 + 1;
  const i01 = i00 + MAP_MASK_W;
  const i11 = i01 + 1;
  const a = grid[i00] * (1 - tx) + grid[i10] * tx;
  const b = grid[i01] * (1 - tx) + grid[i11] * tx;
  return a * (1 - tz) + b * tz;
}

/** 0 = sea, 1 = land, fractional on the coastline (bilinear over the mask). */
function sampleMaskLand(x, z) {
  const fx = (x - WORLD_MIN_X) / MASK_CELL - 0.5;
  const fz = (z - WORLD_MIN_Z) / MASK_CELL - 0.5;
  const x0 = Math.max(0, Math.min(MAP_MASK_W - 2, Math.floor(fx)));
  const z0 = Math.max(0, Math.min(MAP_MASK_H - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const tz = Math.max(0, Math.min(1, fz - z0));
  let sea = 0;
  for (let dz = 0; dz <= 1; dz++) {
    for (let dx = 0; dx <= 1; dx++) {
      const w = (dx === 0 ? 1 - tx : tx) * (dz === 0 ? 1 - tz : tz);
      sea += w * maskBit(x0 + dx, z0 + dz);
    }
  }
  return 1 - sea;
}

/** Height from the regional map alone: gentle beach ramp on land, seabed offshore. */
function maskHeight(x, z) {
  const landness = sampleMaskLand(x, z);
  if (landness > 0.5) {
    const dSea = sampleBilinear(distToSea, x, z) * MASK_CELL;
    return 0.10 + 0.30 * smoothstep(0, 3, dSea);
  }
  const dLand = sampleBilinear(distToLand, x, z) * MASK_CELL;
  return -0.60 + 0.45 * smoothstep(0, 2, dLand);
}

/** Analytic Hong Kong height field (blobs + peaks, before sea offset). */
function blobHeight(x, z) {
  let h = 0;
  for (let i = 0; i < BLOBS.length; i++) {
    const b = BLOBS[i];
    const dx = (x - b[0]) / b[2];
    const dz = (z - b[1]) / b[3];
    const d2 = dx * dx + dz * dz;
    if (d2 < 9) h += b[4] * Math.exp(-d2);
  }
  for (let i = 0; i < PEAKS.length; i++) {
    const p = PEAKS[i];
    const dx = (x - p[0]) / p[2];
    const dz = (z - p[1]) / p[2];
    const d2 = dx * dx + dz * dz;
    if (d2 < 9) h += p[3] * Math.exp(-d2);
  }
  return h - SEA;
}

/** Distance from a point to a line segment (for the skyline strips). */
function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (pz - az) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Raw height-field value (before sea-level offset). */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const w = 1 - smoothstep(10, 14, r); // 1 near HK, 0 out on the regional map
  let h = w * blobHeight(x, z) + (1 - w) * maskHeight(x, z);
  // Broad mainland / Taiwan relief, land only, well outside the play area.
  if (r > 15) {
    const landness = sampleMaskLand(x, z);
    const lf = smoothstep(0.4, 0.6, landness);
    if (lf > 0) {
      for (let i = 0; i < HILLS.length; i++) {
        const hl = HILLS[i];
        const dx = (x - hl[0]) / hl[2];
        const dz = (z - hl[1]) / hl[3];
        const d2 = dx * dx + dz * dz;
        if (d2 < 9) h += hl[4] * Math.exp(-d2) * lf;
      }
    }
  }
  // Gentle flattening along the two skyline shoreline strips only, so towers
  // sit on level ground. Masked to land: it can never fill the harbour.
  const landMask = smoothstep(LAND_EPS, 0.15, h);
  const dHK = distToSegment(x, z, -5.5, 2.6, 5.5, 2.6); // HK Island north shore
  const dKL = distToSegment(x, z, -3.5, -1.2, 3.5, -1.2); // Kowloon south shore
  const flat = Math.max(1 - smoothstep(0.4, 1.1, dHK), 1 - smoothstep(0.4, 1.1, dKL));
  const f = flat * landMask;
  if (f > 0) h = h * (1 - f) + 0.22 * f;
  return h;
}

/** Rendered ground height: terrain above water, seabed below it. */
export function groundHeight(x, z) {
  return Math.max(terrainHeight(x, z), -0.6);
}

/** True when the point is water (towers go here, buildings do not). */
export function isSeaAt(wx, wz) {
  return terrainHeight(wx, wz) < LAND_EPS;
}

/** Check if a world position falls inside the playable map bounds. */
export function isOnMap(wx, wz) {
  const half = CONFIG.mapSize / 2;
  return wx >= -half && wx <= half && wz >= -half && wz <= half;
}

// Grid cells (invisible — placement logic only), classified from the height field.
export const gridCells = [];
export const cellHalf = CONFIG.cellSize / 2;
export const halfCells = 7; // -7 to +7

export const MAP_PLANE_SIZE = CONFIG.mapSize;
export const MAP_OFFSET_X = 0;
export const MAP_OFFSET_Z = 0;

let terrainMesh = null;
export function getTerrainMesh() { return terrainMesh; }

// ==================== TERRAIN MESH ====================
// One material textured with the (corrected) original map; the mesh is built
// in pieces: a fine local patch over the playable area (also the raycast
// target for placement) plus four coarse strips covering the rest of the
// regional map. Shared edge vertices sample the same height function, so
// the pieces meet without gaps.
let terrainMat = null;

function axisCoords(min, max, step) {
  const n = Math.round((max - min) / step);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(min + (i * (max - min)) / n);
  pts.push(max);
  return pts;
}

function buildGridGeometry(xs, zs) {
  const nx = xs.length;
  const nz = zs.length;
  const positions = new Float32Array(nx * nz * 3);
  const uvs = new Float32Array(nx * nz * 2);
  let p = 0;
  let u = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i];
      const z = zs[j];
      const h = terrainHeight(x, z);
      positions[p++] = x;
      positions[p++] = Math.max(h, -0.6);
      positions[p++] = z;
      uvs[u++] = Math.max(0, Math.min(1, (MAP_PX + x / MAP_SCALE) / 960));
      uvs[u++] = Math.max(0, Math.min(1, 1 - (MAP_PY + z / MAP_SCALE) / 600));
    }
  }
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeVertexNormals();
  return geom;
}

function mergeGeometries(geoms) {
  let vCount = 0;
  let iCount = 0;
  for (const g of geoms) {
    vCount += g.attributes.position.count;
    iCount += g.index.count;
  }
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const indices = new Uint32Array(iCount);
  let vOff = 0;
  let iOff = 0;
  for (const g of geoms) {
    const n = g.attributes.position.count;
    positions.set(g.attributes.position.array, vOff * 3);
    normals.set(g.attributes.normal.array, vOff * 3);
    uvs.set(g.attributes.uv.array, vOff * 2);
    const src = g.index.array;
    for (let i = 0; i < src.length; i++) indices[iOff + i] = src[i] + vOff;
    vOff += n;
    iOff += src.length;
    g.dispose();
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  return geom;
}

export function createMap(scene) {
  // Ground texture: the corrected original map. If it fails to load, fall
  // back to a flat muted green-grey so the terrain still reads as land.
  terrainMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  const tex = new THREE.TextureLoader().load(
    'assets/map-texture.png',
    (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      terrainMat.map = t;
      terrainMat.needsUpdate = true;
    },
    undefined,
    () => { terrainMat.color.setHex(0x5a6b62); }
  );

  // Fine local patch: +-20 units at 0.4 steps (raycast target for placement).
  const LOCAL_HALF = 20;
  const localXs = axisCoords(-LOCAL_HALF, LOCAL_HALF, 0.4);
  const localZs = axisCoords(-LOCAL_HALF, LOCAL_HALF, 0.4);
  terrainMesh = new THREE.Mesh(buildGridGeometry(localXs, localZs), terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'terrain';
  scene.add(terrainMesh);

  // Coarse regional strips around the local patch (1.5-unit steps). The
  // strips share the local patch's edge sample points exactly (combined
  // axis), so the pieces meet without cracks.
  const far = 1.5;
  const westX = axisCoords(WORLD_MIN_X, -LOCAL_HALF, far);
  const eastX = axisCoords(LOCAL_HALF, WORLD_MAX_X, far);
  const allX = [...westX.slice(0, -1), ...localXs, ...eastX.slice(1)];
  const strips = [
    buildGridGeometry(allX, axisCoords(WORLD_MIN_Z, -LOCAL_HALF, far)), // north (mainland)
    buildGridGeometry(allX, axisCoords(LOCAL_HALF, WORLD_MAX_Z, far)), // south (open sea)
    buildGridGeometry(westX, localZs), // west (estuary + mainland)
    buildGridGeometry(eastX, localZs) // east (sea + Taiwan)
  ];
  const distant = new THREE.Mesh(mergeGeometries(strips), terrainMat);
  distant.name = 'terrain-distant';
  scene.add(distant);

  // Concentric danger-zone rings around Hong Kong (from the original game)
  const RING_RADII = [3, 5, 7, 9.5];
  for (let i = 0; i < RING_RADII.length; i++) {
    const r = RING_RADII[i];
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r - 0.05, r + 0.05, 64),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.10 + i * 0.03,
        side: THREE.DoubleSide, depthWrite: false
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    scene.add(ring);
  }

  // Glowing HK target marker at the centre
  const targetGlow = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.32, 0.06, 16),
    new THREE.MeshBasicMaterial({ color: 0xff5722 })
  );
  targetGlow.position.set(0, 0.12, 0);
  scene.add(targetGlow);
  const targetRing = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.68, 48),
    new THREE.MeshBasicMaterial({
      color: 0xff7043, transparent: true, opacity: 0.55,
      side: THREE.DoubleSide, depthWrite: false
    })
  );
  targetRing.rotation.x = -Math.PI / 2;
  targetRing.position.y = 0.07;
  targetRing.name = 'hkTargetRing';
  scene.add(targetRing);

  // Initialise grid cells from the height field
  for (let cx = -halfCells; cx <= halfCells; cx++) {
    for (let cz = -halfCells; cz <= halfCells; cz++) {
      const wx = cx * CONFIG.cellSize;
      const wz = cz * CONFIG.cellSize;
      gridCells.push({ cx, cz, wx, wz, isLand: !isSeaAt(wx, wz), occupied: null });
    }
  }
}

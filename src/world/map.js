import * as THREE from 'three';
import { CONFIG } from '../core/config.js';

// ==================== PROCEDURAL HONG KONG TERRAIN ====================
// The island is defined by one analytic height function. Gameplay (land vs
// sea, grid cells, placement, typhoon regen/decay) and the visible terrain
// mesh both read this same function, so what you see is what you can build on.
//
// Layout (world units, centre = Hong Kong, +x east, +z south):
//   main island  — Hong Kong Island + Kowloon merged through the centre,
//                  so the playable landmass surrounds the HK target point
//   New Territories — large mass to the north
//   Lantau       — separate island to the west, across a water channel
//   Lamma        — small island to the south
//   eastern islets — a few small islands in the east

const BLOBS = [
  // cx, cz, rx, rz, amp
  [0.0, 0.3, 4.4, 3.4, 1.00], // main island
  [0.5, -5.0, 4.6, 3.0, 1.10], // New Territories
  [-7.0, 0.8, 2.0, 2.0, 0.90], // Lantau
  [-2.5, 6.2, 1.5, 1.3, 0.80], // Lamma
  [5.8, -2.0, 2.4, 2.2, 0.90], // Sai Kung / eastern hills
  [6.6, 3.2, 1.2, 1.0, 0.70], // eastern islet
  [-7.6, -3.6, 1.4, 1.1, 0.70], // western islet
  [3.4, 5.6, 1.1, 0.9, 0.65] // southern islet
];

const PEAKS = [
  // cx, cz, radius, amp — mountain summits on top of the blobs
  [-1.8, 2.6, 0.9, 0.85], // Victoria Peak
  [0.5, -5.2, 1.2, 0.90], // Tai Mo Shan
  [0.8, -2.6, 0.8, 0.55], // Lion Rock
  [-7.0, 0.8, 0.9, 0.80], // Lantau Peak
  [5.8, -2.0, 1.0, 0.60] // eastern peak
];

const SEA = 0.32; // height-field value below which is water
const LAND_EPS = 0.06; // terrainHeight() above this counts as land

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Raw height-field value (before sea-level offset). */
export function terrainHeight(x, z) {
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
  h -= SEA;
  // Flatten the city core around the centre so buildings sit on level ground.
  const dc = Math.hypot(x - 0.2, z - 0.2);
  const flat = 1 - smoothstep(1.4, 2.8, dc);
  if (flat > 0) h = h * (1 - flat) + 0.22 * flat;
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
function terrainColor(h, x, z) {
  // h is the height-field value; y = max(h, -0.6)
  if (h < -0.25) return [0x1d4e63, 0x2e6f8e]; // deep seabed -> shallow
  if (h < 0.02) return [0xc2b280, 0x9db98a]; // beach sand -> wet sand
  if (h < 0.10) return [0x7da05c, 0x8aa864]; // low grass
  const dc = Math.hypot(x - 0.2, z - 0.2);
  if (dc < 2.6 && h < 0.35) return [0x8a8f96, 0x7d838c]; // urban grey in the city core
  if (h < 0.55) return [0x5d8a48, 0x6b9a52]; // hillside green
  if (h < 0.9) return [0x6f7d6a, 0x7d8a72]; // high scrub
  return [0x8a8d90, 0x9aa0a3]; // rocky summits
}

function lerpColor(c1, c2, t, out) {
  out[0] = c1[0] + (c2[0] - c1[0]) * t;
  out[1] = c1[1] + (c2[1] - c1[1]) * t;
  out[2] = c1[2] + (c2[2] - c1[2]) * t;
  return out;
}

export function createMap(scene) {
  const SIZE = 38;
  const SEG = 128;
  const geom = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geom.rotateX(-Math.PI / 2);
  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  const tmp = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = terrainHeight(x, z);
    const y = Math.max(h, -0.6);
    pos.setY(i, y);
    // Blend the two palette stops with a little noise so the ground is not flat-shaded.
    const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    const frac = n - Math.floor(n);
    const [cA, cB] = terrainColor(h, x, z);
    col.setHex(cA).lerp(new THREE.Color(cB), 0.35 + frac * 0.3);
    lerpColor([col.r, col.g, col.b], [col.r, col.g, col.b], 0, tmp);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  terrainMesh = new THREE.Mesh(geom, mat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'terrain';
  scene.add(terrainMesh);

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

import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { groundHeight } from '../world/map.js';

// ==================== REGIONAL LANDMARKS (scenery only) ====================
// Hong Kong–Zhuhai–Macau Bridge, Kwai Chung container port, Chek Lap Kok
// airport, moving boats/ferries and a circling plane. No gameplay effect.
// Placement is grounded in the real height field: bridge pylons and quay
// sit on groundHeight(), the airport is a reclaimed platform in the sea
// north of Lantau, boats stay on sea waypoints (probed from terrainHeight).
//
//   Bridge line   (-11, 2) -> (-58, 6): crosses the Pearl River estuary
//                 channel (sea x ~-22..-10) then viaducts over Zhuhai.
//   Port          quay at (-2, -5), cranes along x ~-3.4, containers on
//                 the land east of the quay.
//   Airport       reclaimed platform centred (-10.5, -0.5), runway E-W,
//                 terminal + control tower on the platform's south edge.
//   Boats         harbour loop z 1.2..2.2, x -5..5; estuary loop
//                 x -19..-15, z 0..4.
//   Plane         holding circle around the airport, radius 9, altitude
//                 2.5 (south, on approach) .. 7 (north).

export let landmarksGroup = null;

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();

// Shared geometries — one unit box / cylinder, scaled per part.
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  sphere: new THREE.SphereGeometry(1, 8, 8),
  cone: new THREE.ConeGeometry(1, 1, 6)
};

const M = {
  concrete: new THREE.MeshStandardMaterial({ color: 0x9aa5ad, roughness: 0.9, metalness: 0.05 }),
  deckGrey: new THREE.MeshStandardMaterial({ color: 0x607d8b, roughness: 0.6, metalness: 0.4 }),
  white: new THREE.MeshStandardMaterial({ color: 0xeceff1, roughness: 0.5, metalness: 0.2 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.5, metalness: 0.6 }),
  steelLight: new THREE.MeshStandardMaterial({ color: 0x90a4ae, roughness: 0.4, metalness: 0.7 }),
  asphalt: new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.95, metalness: 0 }),
  runwayMark: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  glass: new THREE.MeshStandardMaterial({ color: 0x4fc3f7, emissive: 0x4fc3f7, emissiveIntensity: 0.5, roughness: 0.2, metalness: 0.4 }),
  hullBlue: new THREE.MeshStandardMaterial({ color: 0x1565c0, roughness: 0.6, metalness: 0.3 }),
  hullRed: new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.6, metalness: 0.3 }),
  hullWhite: new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.5, metalness: 0.2 }),
  cable: new THREE.MeshStandardMaterial({ color: 0xcfd8dc, roughness: 0.4, metalness: 0.8 }),
  craneYellow: new THREE.MeshStandardMaterial({ color: 0xffb300, roughness: 0.55, metalness: 0.35 }),
  craneOrange: new THREE.MeshStandardMaterial({ color: 0xef6c00, roughness: 0.55, metalness: 0.35 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xfff9c4, emissive: 0xffee58, emissiveIntensity: 1.6 })
};
const containerMats = [0xe53935, 0x1e88e5, 0x43a047, 0xfb8c00, 0x8e24aa].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.25 })
);

function box(w, h, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(G.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  (parent || landmarksGroup).add(m);
  return m;
}

function cyl(r, h, mat, x, y, z, parent, seg = 10) {
  const m = new THREE.Mesh(seg === 6 ? G.cyl6 : G.cyl, mat);
  m.scale.set(r, h, r);
  m.position.set(x, y, z);
  (parent || landmarksGroup).add(m);
  return m;
}

/** Thin strut between two points (bridge cables, crane legs, masts). */
function strut(from, to, r, mat, parent) {
  _dir.copy(to).sub(from);
  const len = _dir.length();
  if (len < 0.01) return null;
  const m = new THREE.Mesh(G.cyl, mat);
  m.scale.set(r, len, r);
  _mid.copy(from).add(to).multiplyScalar(0.5);
  m.position.copy(_mid);
  m.quaternion.setFromUnitVectors(_up, _dir.normalize());
  (parent || landmarksGroup).add(m);
  return m;
}

const _v = new THREE.Vector3();
function lerp2(ax, az, bx, bz, t, out) {
  out.set(ax + (bx - ax) * t, 0, az + (bz - az) * t);
  return out;
}

// ==================== HZMB BRIDGE ====================
function buildBridge() {
  const ax = -11, az = 2, bx = -58, bz = 6;
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const angle = Math.atan2(dx, dz); // box depth axis -> line direction
  const deckY = 1.1;
  // Deck: one long thin box + edge rails
  const deck = box(1.5, 0.18, len, M.deckGrey, (ax + bx) / 2, deckY, (az + bz) / 2);
  deck.rotation.y = angle;
  const railL = box(0.06, 0.22, len, M.steelLight, 0, 0, 0);
  railL.position.set((ax + bx) / 2 - Math.cos(angle) * 0.72, deckY + 0.2, (az + bz) / 2 + Math.sin(angle) * 0.72);
  railL.rotation.y = angle;
  const railR = box(0.06, 0.22, len, M.steelLight, 0, 0, 0);
  railR.position.set((ax + bx) / 2 + Math.cos(angle) * 0.72, deckY + 0.2, (az + bz) / 2 - Math.sin(angle) * 0.72);
  railR.rotation.y = angle;
  // Pylons every ~5 units, grounded on groundHeight() (seabed -0.6 / land 0.4)
  const pylon = new THREE.Vector3();
  for (let d = 1.5; d < len - 1; d += 5) {
    const t = d / len;
    lerp2(ax, az, bx, bz, t, pylon);
    const baseY = groundHeight(pylon.x, pylon.z);
    const h = deckY - baseY;
    cyl(0.33, h, M.concrete, pylon.x, baseY + h / 2, pylon.z);
  }
  // Cable-stayed main span over the estuary channel (t ~0.18 and ~0.30)
  const spanTops = [];
  for (const t of [0.18, 0.3]) {
    lerp2(ax, az, bx, bz, t, pylon);
    const baseY = groundHeight(pylon.x, pylon.z);
    const topY = deckY + 5.2;
    cyl(0.36, topY - baseY, M.white, pylon.x, baseY + (topY - baseY) / 2, pylon.z);
    spanTops.push(new THREE.Vector3(pylon.x, topY, pylon.z));
  }
  // Fan cables from each pylon top to deck points either side
  const deckPt = new THREE.Vector3();
  for (let i = 0; i < spanTops.length; i++) {
    const top = spanTops[i];
    const t0 = i === 0 ? 0.18 : 0.3;
    for (const dt of [-0.075, -0.04, 0.04, 0.075]) {
      lerp2(ax, az, bx, bz, Math.max(0.02, Math.min(0.98, t0 + dt)), deckPt);
      deckPt.y = deckY;
      strut(top, deckPt, 0.03, M.cable);
    }
  }
  // Deck lamps
  for (let d = 3; d < len - 1; d += 6) {
    const t = d / len;
    lerp2(ax, az, bx, bz, t, pylon);
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.09);
    lamp.position.set(pylon.x, deckY + 0.35, pylon.z);
    landmarksGroup.add(lamp);
  }
}

// ==================== CONTAINER PORT ====================
function buildPort() {
  // Quay slab on the coast at (-2, -5)
  const quayY = Math.max(groundHeight(-2, -5), 0.05);
  box(4.5, 0.3, 3.2, M.concrete, -2, quayY + 0.15, -5);
  // 3 gantry cranes along the quay edge (x ~-3.6), booms reaching over the water
  for (let i = 0; i < 3; i++) {
    const cz = -7 + i * 2;
    const mat = i === 1 ? M.craneOrange : M.craneYellow;
    // Legs
    for (const [lx, lz] of [[-3.9, cz - 0.7], [-3.9, cz + 0.7], [-2.9, cz - 0.7], [-2.9, cz + 0.7]]) {
      box(0.18, 2.2, 0.18, mat, lx, quayY + 0.3 + 1.1, lz);
    }
    // Top beam + boom over the water (-x) + back reach
    box(0.3, 0.3, 1.9, mat, -3.4, quayY + 2.6, cz);
    const boom = box(0.22, 0.22, 2.6, mat, -5.2, quayY + 2.75, cz);
    boom.rotation.x = 0.18;
    box(0.22, 0.22, 1.2, mat, -2.2, quayY + 2.6, cz);
    // Operator cabin + trolley
    box(0.5, 0.4, 0.5, M.white, -4.4, quayY + 2.35, cz);
    box(0.3, 0.25, 0.3, M.steelDark, -4.9, quayY + 2.5, cz);
  }
  // Stacked colourful containers in rows on the quay
  const rows = [
    { x: -1.2, z: -6.6, n: 4, h: 2 }, { x: -1.2, z: -5.6, n: 4, h: 1 },
    { x: -1.2, z: -4.4, n: 3, h: 2 }, { x: -0.2, z: -6.4, n: 3, h: 3 },
    { x: -0.2, z: -4.6, n: 3, h: 1 }
  ];
  let ci = 0;
  for (const row of rows) {
    for (let i = 0; i < row.n; i++) {
      const stackH = 1 + (ci % row.h);
      for (let s = 0; s < stackH; s++) {
        const m = box(0.9, 0.32, 0.32, containerMats[ci % containerMats.length],
          row.x + i * 1.0, quayY + 0.3 + 0.16 + s * 0.34, row.z);
        m.rotation.y = (ci % 2 === 0) ? 0 : 0.02;
      }
      ci++;
    }
  }
}

// ==================== AIRPORT (Chek Lap Kok) ====================
function buildAirport() {
  const cx = -10.5, cz = -0.5;
  // Reclaimed-land platform in the sea north of Lantau
  box(8.5, 0.25, 3.2, M.concrete, cx, 0.12, cz);
  // Runway strip (E-W) + centre-line dashes
  box(7.2, 0.06, 1.0, M.asphalt, cx, 0.28, cz - 0.4);
  for (let i = 0; i < 7; i++) {
    box(0.5, 0.02, 0.08, M.runwayMark, cx - 3 + i * 1.0, 0.32, cz - 0.4);
  }
  // Terminal building with glass front + control tower
  box(2.2, 0.8, 1.2, M.white, cx, 0.65, cz + 1.0);
  box(2.0, 0.35, 0.06, M.glass, cx, 0.7, cz + 1.62);
  box(2.3, 0.08, 1.3, M.steelDark, cx, 1.09, cz + 1.0);
  cyl(0.26, 1.6, M.white, cx + 1.9, 1.05, cz + 1.0);
  cyl(0.36, 0.4, M.glass, cx + 1.9, 2.0, cz + 1.0);
  cyl(0.03, 0.5, M.steelLight, cx + 1.9, 2.4, cz + 1.0);
  const towerLamp = new THREE.Mesh(G.sphere, M.lamp);
  towerLamp.scale.setScalar(0.08);
  towerLamp.position.set(cx + 1.9, 2.68, cz + 1.0);
  landmarksGroup.add(towerLamp);
  // Parked plane at the terminal
  const parked = makePlane(M.hullWhite, 1);
  parked.position.set(cx - 2.2, 0.32, cz + 0.9);
  parked.rotation.y = Math.PI / 2;
  landmarksGroup.add(parked);
}

// ==================== BOATS & PLANE ====================
function makeBoat(mat, len = 1.2) {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(G.box, mat);
  hull.scale.set(len, 0.22, 0.45);
  hull.position.y = 0.11;
  g.add(hull);
  const bow = new THREE.Mesh(G.cone, mat);
  bow.rotation.z = -Math.PI / 2;
  bow.rotation.y = Math.PI / 2;
  bow.scale.set(0.45, len * 0.35, 0.22);
  bow.position.set(len / 2 + 0.12, 0.11, 0);
  g.add(bow);
  const cabin = new THREE.Mesh(G.box, M.hullWhite);
  cabin.scale.set(len * 0.45, 0.26, 0.34);
  cabin.position.set(-len * 0.1, 0.35, 0);
  g.add(cabin);
  const mast = new THREE.Mesh(G.cyl6, M.steelDark);
  mast.scale.set(0.02, 0.5, 0.02);
  mast.position.set(-len * 0.1, 0.7, 0);
  g.add(mast);
  return g;
}

function makePlane(mat, scale = 1) {
  const g = new THREE.Group();
  const fus = new THREE.Mesh(G.cyl, mat);
  fus.rotation.z = Math.PI / 2;
  fus.scale.set(0.22 * scale, 1.6 * scale, 0.22 * scale);
  g.add(fus);
  const nose = new THREE.Mesh(G.cone, mat);
  nose.rotation.z = -Math.PI / 2;
  nose.scale.set(0.22 * scale, 0.4 * scale, 0.22 * scale);
  nose.position.x = 1.0 * scale;
  g.add(nose);
  const wing = new THREE.Mesh(G.box, mat);
  wing.scale.set(0.5 * scale, 0.05 * scale, 2.2 * scale);
  wing.position.set(0.1 * scale, 0, 0);
  g.add(wing);
  const tail = new THREE.Mesh(G.box, mat);
  tail.scale.set(0.4 * scale, 0.05 * scale, 0.9 * scale);
  tail.position.set(-0.7 * scale, 0.08 * scale, 0);
  g.add(tail);
  const fin = new THREE.Mesh(G.box, mat);
  fin.scale.set(0.35 * scale, 0.45 * scale, 0.05 * scale);
  fin.position.set(-0.7 * scale, 0.25 * scale, 0);
  g.add(fin);
  return g;
}

const boats = [];
let plane = null;
let planeAngle = 0;
let clock = 0;

function addBoat(mat, len, points, speed, phase) {
  const mesh = makeBoat(mat, len);
  mesh.position.set(points[0][0], 0, points[0][1]);
  landmarksGroup.add(mesh);
  boats.push({ mesh, points, seg: 0, t: phase, speed });
}

export function initLandmarks() {
  if (landmarksGroup) scene.remove(landmarksGroup);
  boats.length = 0;
  plane = null;
  clock = 0;
  planeAngle = Math.random() * Math.PI * 2;

  landmarksGroup = new THREE.Group();
  landmarksGroup.name = 'landmarks';
  scene.add(landmarksGroup);

  buildBridge();
  buildPort();
  buildAirport();

  // Ferries shuttling across Victoria Harbour
  addBoat(M.hullWhite, 1.7, [[-5, 1.2], [5, 1.2], [5, 2.2], [-5, 2.2]], 0.55, 0);
  addBoat(M.hullBlue, 1.5, [[5, 2.2], [-5, 2.2], [-5, 1.2], [5, 1.2]], 0.5, 0.5);
  // Cargo boats in the Pearl River estuary
  addBoat(M.hullRed, 1.9, [[-15, 0], [-19, 0], [-19, 4], [-15, 4]], 0.4, 0.2);
  addBoat(M.hullBlue, 1.4, [[-19, 4], [-15, 4], [-15, 0], [-19, 0]], 0.45, 0.7);
  // Speedboat circling south of Hong Kong Island
  addBoat(M.hullWhite, 1.0, [[2, 5.5], [6, 4.5], [6, 7], [2, 7]], 0.9, 0.1);

  // Airliner on a holding / approach pattern around the airport
  plane = makePlane(M.hullWhite, 1.4);
  plane.rotation.order = 'YXZ'; // yaw, then bank into the turn
  const lamp = new THREE.Mesh(G.sphere, M.lamp);
  lamp.scale.setScalar(0.12);
  lamp.position.set(0, 0.25, 0);
  plane.add(lamp);
  landmarksGroup.add(plane);

  landmarksGroup.traverse((c) => { if (c.isMesh) c.castShadow = true; });
}

export function updateLandmarks(dt) {
  if (!landmarksGroup) return;
  clock += dt;

  // Boats: follow their waypoint loops, heading into the direction of travel
  for (const b of boats) {
    const pts = b.points;
    const a = pts[b.seg];
    const c = pts[(b.seg + 1) % pts.length];
    const segLen = Math.hypot(c[0] - a[0], c[1] - a[1]);
    b.t += (b.speed * dt) / segLen;
    if (b.t >= 1) {
      b.t = 0;
      b.seg = (b.seg + 1) % pts.length;
    }
    const nx = a[0] + (c[0] - a[0]) * b.t;
    const nz = a[1] + (c[1] - a[1]) * b.t;
    b.mesh.position.set(nx, 0.02 + Math.sin(clock * 1.5 + nx) * 0.03, nz);
    b.mesh.rotation.y = Math.atan2(c[0] - a[0], c[1] - a[1]) - Math.PI / 2;
    b.mesh.rotation.z = Math.sin(clock * 1.8 + nz) * 0.02;
  }

  // Plane: elliptical holding circle, low (2.5) on the south approach leg,
  // climbing to 7 on the north leg, banked into the turn
  if (plane) {
    planeAngle += dt * 0.11;
    const cx = -10.5, cz = -0.5;
    const rx = 9, rz = 7;
    const px = cx + Math.cos(planeAngle) * rx;
    const pz = cz + Math.sin(planeAngle) * rz;
    const h = 4.75 + Math.sin(planeAngle) * 2.25; // 2.5 south .. 7.0 north
    plane.position.set(px, h, pz);
    // Forward is +X: yaw = atan2(-vz, vx) of the velocity (-sin·rx, cos·rz)
    const heading = Math.atan2(-Math.cos(planeAngle) * rz, -Math.sin(planeAngle) * rx);
    plane.rotation.y = heading;
    plane.rotation.z = 0.35; // bank into the turn
  }

  // Lamp glow pulse (shared lamp material)
  M.lamp.emissiveIntensity = 1.4 + Math.sin(clock * 3) * 0.5;
}

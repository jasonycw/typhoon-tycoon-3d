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
//   Bridge — the real HZMB is NOT Y-shaped: one sea crossing from the Hong
//     Kong boundary crossing (HKBCF, artificial island east of the airport)
//     to ONE shared western terminus island in Gongbei Bay (Zhuhai port on
//     its north half, Macau port on its south half), then link roads on
//     land to Zhuhai (NW) and Macau (S). Verified against HZMB sources:
//     total 55 km, main bridge 29.6 km (22.9 km bridge + 6.7 km immersed
//     tunnel on the eastern section, near the airport, for the shipping
//     channel and the airport height limit), three cable-stayed bridges.
//     In-game (the original map compresses the estuary ~2.3x, so the
//     crossing is shorter than real at game scale): HKBCF (-5.6,-1.4) --
//     [6.7 km immersed tunnel, no deck, portal markers] --> west
//     artificial island (-11,-0.2) -- bridge 16.6 u (~20 km) --> terminus
//     island (-25,8.8, on the mask's Zhuhai coast) -- short link-road
//     stubs to Zhuhai (-28.5,7.2) and Macau (-30,12).
//   Port          quay at (-2, -5), cranes along x ~-3.4, containers on
//                 the land east of the quay.
//   Airport       reclaimed platform centred (-8.5, -1.8) in the sea north
//                 of Lantau (mask land cluster x -9..-6, z -1..0), TWO
//                 parallel runways 3.2 u (~3,800 m) on 071/251 deg true
//                 (ENE-WSW, rotation 0.332 rad), 1.5 u apart, terminal
//                 between them + control tower. (Real HKIA has had a
//                 third runway since Nov 2024; the game keeps the classic
//                 two-runway layout from the brief.)
//   Boats         harbour loop z 1.2..2.2, x -5..5; estuary loop
//                 x -19..-15, z 0..4 (passes under the bridge deck).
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
// One sea crossing + shared terminus island + two short link-road stubs
// (see the header comment for the real geography). A deck segment is
// built from pylons grounded on groundHeight(), a deck slab with rails,
// lamps, and optionally cable-stayed pylons with fan cables.
const BRIDGE_DECK_Y = 1.1;

function buildDeck(ax, az, bx, bz, cableStayTs) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const angle = Math.atan2(dx, dz); // box depth axis -> line direction
  const deckY = BRIDGE_DECK_Y;
  const midX = (ax + bx) / 2, midZ = (az + bz) / 2;
  // Deck: one long thin box + edge rails
  const deck = box(1.5, 0.18, len, M.deckGrey, midX, deckY, midZ);
  deck.rotation.y = angle;
  const railL = box(0.06, 0.22, len, M.steelLight, 0, 0, 0);
  railL.position.set(midX - Math.cos(angle) * 0.72, deckY + 0.2, midZ + Math.sin(angle) * 0.72);
  railL.rotation.y = angle;
  const railR = box(0.06, 0.22, len, M.steelLight, 0, 0, 0);
  railR.position.set(midX + Math.cos(angle) * 0.72, deckY + 0.2, midZ - Math.sin(angle) * 0.72);
  railR.rotation.y = angle;
  // Pylons every ~5 units, grounded on groundHeight() (seabed -0.6 / land 0.4)
  const pylon = new THREE.Vector3();
  for (let d = 1.5; d < len - 1; d += 5) {
    const t = d / len;
    lerp2(ax, az, bx, bz, t, pylon);
    const baseY = groundHeight(pylon.x, pylon.z);
    const h = deckY - baseY;
    if (h > 0.05) cyl(0.33, h, M.concrete, pylon.x, baseY + h / 2, pylon.z);
  }
  // Cable-stayed spans: tall white pylon + fan cables to the deck either side
  const spanTops = [];
  for (const t of cableStayTs) {
    lerp2(ax, az, bx, bz, t, pylon);
    const baseY = groundHeight(pylon.x, pylon.z);
    const topY = deckY + 5.2;
    cyl(0.36, topY - baseY, M.white, pylon.x, baseY + (topY - baseY) / 2, pylon.z);
    spanTops.push({ top: new THREE.Vector3(pylon.x, topY, pylon.z), t });
  }
  const deckPt = new THREE.Vector3();
  for (const { top, t: t0 } of spanTops) {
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
  return len;
}

function buildBridge() {
  // HKBCF — Hong Kong boundary-crossing artificial island, east of the
  // airport platform, in the sea (terrainHeight -0.25 there).
  box(1.8, 0.3, 1.4, M.concrete, -5.6, 0.15, -1.4);
  box(1.1, 0.5, 0.8, M.white, -5.6, 0.55, -1.4); // boundary-crossing building
  box(1.2, 0.08, 0.9, M.steelDark, -5.6, 0.84, -1.4);
  // Short stub deck joining HKBCF to the airport platform's east edge.
  buildDeck(-5.6, -1.4, -6.4, -1.5, []);
  // Immersed tunnel (real: 6.7 km, eastern section, under the shipping
  // channel south of the airport): deliberately NO deck — the road dives
  // at HKBCF and resurfaces at the western artificial island. Portal
  // markers at both ends so the gap reads as a tunnel, not a broken bridge.
  for (const [px, pz] of [[-5.9, -1.3], [-10.7, -0.3]]) {
    box(0.5, 0.7, 0.9, M.concrete, px, 0.35, pz);
    box(0.56, 0.12, 0.96, M.steelDark, px, 0.75, pz);
  }
  // Western artificial island (tunnel -> bridge transition), in the sea
  // just NW of Lantau (terrainHeight -0.22 there).
  box(1.6, 0.3, 1.2, M.concrete, -11, 0.15, -0.2);
  // Main bridge: western artificial island -> Zhuhai-Macau terminus island.
  // 16.6 units (~20 km at game scale; the real western bridge section is
  // 22.9 km). Three cable-stayed spans, as on the real main bridge.
  buildDeck(-11, -0.2, -25, 8.8, [0.3, 0.55, 0.8]);
  // Terminus island — ONE shared island (real: ~1,930 x 930 m, Zhuhai port
  // north half, Macau port south half), on the mask's Zhuhai coast.
  // Slab rides slightly above the coastal terrain (0.26..0.6 there).
  box(2.6, 0.35, 2.2, M.concrete, -25, 0.5, 8.8);
  box(1.6, 0.6, 0.8, M.white, -25, 1.05, 8.35); // Zhuhai port (north half)
  box(1.6, 0.3, 0.8, M.glass, -25, 1.1, 8.35);
  box(1.6, 0.6, 0.8, M.white, -25, 1.05, 9.25); // Macau port (south half)
  box(1.6, 0.3, 0.8, M.glass, -25, 1.1, 9.25);
  box(2.7, 0.08, 2.3, M.steelDark, -25, 1.39, 8.8);
  // Link-road stubs on land (real Zhuhai Link Road 13.4 km; in-game they
  // run a few units into Zhuhai / Macau and stop — the rest is off-map).
  // Kept short so the 1.1 deck clears the rising inland terrain.
  buildDeck(-25, 8.8, -28.5, 7.2, []); // to Zhuhai / Gongbei (NW)
  buildDeck(-25, 8.8, -30, 12, []); // to Macau (S)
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
// Real HKIA: reclaimed island north of Lantau, two parallel runways
// 07L/25R + 07R/25L, each 3,800 m, on 071/251 deg true (ENE-WSW).
// At 1.2 km/unit: runway 3.2 units, heading 19 deg north of east ->
// rotation.y = 0.332 rad. Runway separation 1.5 units (real ~1.6 km).
// Platform centre (-8.5, -1.8): the mask's island cluster north of
// Lantau (x -9..-6, z -1..0), moved a touch north so a real sea channel
// (~0.6 u) stays open between the platform and Lantau's north shore;
// the whole footprint is sea in the height field (terrainHeight
// -0.10..-0.30, verified). Runway strips are drawn wide (0.45 u; the
// real 60 m width would be 0.05 u and invisible) — a readability
// exaggeration, like the peaks' vertical x4.
const AIRPORT_CENTRE = { x: -8.5, z: -1.8 };
const RUNWAY_ANGLE = 0.332; // 071 deg true: 19 deg north of east
const RUNWAY_LEN = 3.2; // 3,800 m at 1.2 km/unit
const RUNWAY_SEP = 1.5;

/** One runway: asphalt strip + threshold bars + centreline dashes,
 *  in a group rotated to the real runway heading. */
function buildRunway(cx, cz) {
  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  g.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(g);
  const strip = new THREE.Mesh(G.box, M.asphalt);
  strip.scale.set(RUNWAY_LEN, 0.06, 0.45);
  strip.position.y = 0.32;
  g.add(strip);
  // Threshold bars at both ends (4 bars each)
  for (const end of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(G.box, M.runwayMark);
      bar.scale.set(0.08, 0.02, 0.3);
      bar.position.set(end * (RUNWAY_LEN / 2 - 0.25), 0.36, -0.15 + i * 0.1);
      g.add(bar);
    }
  }
  // Centreline dashes
  for (let i = 0; i < 7; i++) {
    const dash = new THREE.Mesh(G.box, M.runwayMark);
    dash.scale.set(0.4, 0.02, 0.07);
    dash.position.set(-1.2 + i * 0.4, 0.36, 0);
    g.add(dash);
  }
  // Edge lights
  for (let i = 0; i < 8; i++) {
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(G.sphere, M.lamp);
      lamp.scale.setScalar(0.06);
      lamp.position.set(-1.4 + i * 0.4, 0.36, side * 0.26);
      g.add(lamp);
    }
  }
  return g;
}

function buildAirport() {
  const cx = AIRPORT_CENTRE.x, cz = AIRPORT_CENTRE.z;
  // Reclaimed-land platform in the sea north of Lantau (top y = 0.30,
  // clear of the seabed at -0.10..-0.30 underneath).
  box(4.6, 0.3, 2.6, M.concrete, cx, 0.15, cz);
  // Two parallel runways, offset perpendicular to the runway axis.
  // Axis u = (cos19, -sin19) = (0.946, -0.326); south perpendicular
  // (0.326, 0.946), so the north runway is centre - 0.75 * perp.
  const px = 0.326, pz = 0.946;
  buildRunway(cx - 0.75 * px, cz - 0.75 * pz); // north runway 07L/25R
  buildRunway(cx + 0.75 * px, cz + 0.75 * pz); // south runway 07R/25L
  // Terminal building between the runways, aligned to the runway heading,
  // with a glass front + control tower at its east end.
  const term = new THREE.Group();
  term.position.set(cx, 0, cz);
  term.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(term);
  const hall = new THREE.Mesh(G.box, M.white);
  hall.scale.set(1.8, 0.8, 0.7);
  hall.position.y = 0.7;
  term.add(hall);
  const glass = new THREE.Mesh(G.box, M.glass);
  glass.scale.set(1.6, 0.35, 0.06);
  glass.position.set(0, 0.75, 0.38);
  term.add(glass);
  const roof = new THREE.Mesh(G.box, M.steelDark);
  roof.scale.set(1.9, 0.08, 0.8);
  roof.position.y = 1.14;
  term.add(roof);
  // Control tower: shaft + glass cab + antenna + beacon, east of terminal.
  const tx = cx + 1.35 * 0.946, tz = cz - 1.35 * 0.326;
  cyl(0.26, 1.6, M.white, tx, 1.1, tz);
  cyl(0.36, 0.4, M.glass, tx, 2.05, tz);
  cyl(0.03, 0.5, M.steelLight, tx, 2.45, tz);
  const towerLamp = new THREE.Mesh(G.sphere, M.lamp);
  towerLamp.scale.setScalar(0.08);
  towerLamp.position.set(tx, 2.73, tz);
  landmarksGroup.add(towerLamp);
  // Parked plane at the terminal's west end, between the runways.
  const parked = makePlane(M.hullWhite, 0.45);
  parked.position.set(cx - 1.6 * 0.946, 0.32, cz + 1.6 * 0.326);
  parked.rotation.y = RUNWAY_ANGLE;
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
    const cx = AIRPORT_CENTRE.x, cz = AIRPORT_CENTRE.z;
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

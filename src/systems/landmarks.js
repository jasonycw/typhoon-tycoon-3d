import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scene, camera } from '../core/three-setup.js';
import { groundHeight } from '../world/map.js';

// ==================== REGIONAL LANDMARKS (scenery only) ====================
// ROUND 16 REBUILD (asset audit sections 1-6, 11-13). Scale contract:
// Hong Kong core 1.2 km/unit, vertical exaggeration x4 (same as terrain).
//   HZMB deck 0.028 wide, surface y 0.16, towers 0.36/0.50/0.42 above sea,
//   tunnel islands 0.42x0.20, HKBCF 0.38x0.20, terminus 0.55x0.28, island
//   tops 0.035, portals 0.045x0.045.
//   Chek Lap Kok shaped island 5.0x2.6, top 0.03, three runways
//   3.17x0.05 (north/centre sep 0.58, centre/south sep 1.17, span 1.75),
//   Y terminal 0.85 overall, roof ~0.10 above island, tower 0.23.
//   Port quay aggregate 2.2x0.55, top 0.025; STS cranes 0.25 high,
//   outreach 0.054, backreach 0.021, span 0.025; yard blocks 0.08x0.025,
//   h 0.02-0.035; berthed ship 0.30x0.044, stack top ~0.14.
//   Airliner 0.058 long / 0.054 span / tail top 0.062 above ground,
//   parked and flying alike; flight arc 1.7-3.3 high. Ferries/workboats
//   0.028-0.040 long. Ocean crest is now <= ~0.06 (sky.js), so these
//   heights no longer need storm-clearance floors.
// Readability minimums (audit 1.5, documented): cables/piers/markings/
// nav lights use 0.002-0.008 geometry; parent dimensions stay true.
// LOD: detail groups (deck dashes/lamps, airport markings/lights/jet
// bridges, port trolley detail) hide beyond a camera distance; massing,
// cables, wakes, contrail and nav-light glows are the distance cues.
// Runtime bounds-audit names: asset-hzmb, asset-airport, asset-port,
// asset-ship, asset-ferry, asset-flying-plane, asset-parked-plane.
// Glow sprites / wakes / contrail live OUTSIDE the named groups so Box3
// measures the asset, not its screen-space cue. No gameplay effect.

export let landmarksGroup = null;

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _glowPos = new THREE.Vector3();

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  sphere: new THREE.SphereGeometry(1, 8, 8),
  cone: new THREE.ConeGeometry(1, 1, 8)
};

function canvasTexture(draw, w = 256, h = 256) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
// Muted container-row texture for aggregate yard blocks / ship stacks:
// corrugated rows in desaturated shipping colours, never saturated sticks.
const containerTex = canvasTexture((ctx, w, h) => {
  const cols = ['#7a4a3a', '#4a6070', '#5a6e52', '#8a7350', '#5d5a6e', '#74655a'];
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    ctx.fillStyle = cols[r % cols.length];
    ctx.fillRect(0, (r * h) / rows, w, h / rows);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (let x = 0; x < w; x += 10) ctx.fillRect(x, (r * h) / rows, 2, h / rows);
    ctx.fillRect(0, (r * h) / rows, w, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(0, (r * h) / rows + 3, w, 2);
  }
});
const roofTex = canvasTexture((ctx, w, h) => {
  ctx.fillStyle = '#b8bcc0'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(70,80,90,0.35)';
  for (let x = 0; x < w; x += 16) ctx.fillRect(x, 0, 2, h);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  for (let x = 8; x < w; x += 16) ctx.fillRect(x, 0, 3, h);
});
const facadeTex = canvasTexture((ctx, w, h) => {
  ctx.fillStyle = '#8d979e'; ctx.fillRect(0, 0, w, h);
  for (let y = 8; y < h - 8; y += 18) {
    for (let x = 6; x < w - 6; x += 14) {
      ctx.fillStyle = (x + y) % 3 === 0 ? '#c8b98a' : '#46545e';
      ctx.fillRect(x, y, 9, 11);
    }
  }
});

const std = (color, roughness = 0.85, metalness = 0.05, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const flat = (color, roughness = 0.95, extra = {}) =>
  std(color, roughness, 0, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, ...extra });

const M = {
  concrete: std(0x9aa0a2, 0.92),
  concretePale: std(0xb4b6ae, 0.95),
  seawall: std(0x7d7f78, 0.95),
  deck: std(0x5d6a70, 0.8, 0.15),
  asphalt: flat(0x2c3134),
  taxiway: flat(0x3a4043),
  apron: flat(0x8f9290),
  apronDark: flat(0x767b78),
  grass: flat(0x6d7f52),
  grassDry: flat(0x8a8f5e),
  sand: flat(0xb3a67f),
  white: std(0xdfe3e4, 0.6, 0.1),
  steel: std(0x8a979e, 0.45, 0.55),
  steelDark: std(0x424c52, 0.55, 0.45),
  cable: std(0xc3cbce, 0.4, 0.7),
  craneTeal: std(0x5f7d7c, 0.6, 0.3),
  craneWhite: std(0xc9cdca, 0.6, 0.25),
  craneAccent: std(0x9a6a4e, 0.65, 0.2),
  roof: std(0xffffff, 0.55, 0.25, { map: roofTex }),
  facade: std(0xffffff, 0.8, 0.05, { map: facadeTex }),
  // Lit glass; emissive is the window glow only, kept low.
  glass: std(0x3d5462, 0.25, 0.4, { emissive: 0xffc98a, emissiveIntensity: 0.22 }),
  tunnelMouth: new THREE.MeshBasicMaterial({ color: 0x0b0d0e }),
  markWhite: flat(0xe8e8e2),
  markYellow: flat(0xc9a83c),
  lamp: std(0xfff2c0, 0.4, 0, { emissive: 0xffdf8a, emissiveIntensity: 1.8 }),
  navRed: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a2a).multiplyScalar(2) }),
  navGreen: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2aff5a).multiplyScalar(2) }),
  navWhite: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(2) }),
  livery: std(0x1f6b4a, 0.5, 0.2),
  hullDark: std(0x33424c, 0.65, 0.3),
  hullRust: std(0x7a4a3a, 0.75, 0.2),
  hullWhite: std(0xe4e6e2, 0.55, 0.15),
  yard: std(0xffffff, 0.8, 0.15, { map: containerTex }),
  wake: new THREE.MeshBasicMaterial({
    color: 0xdfeef2, transparent: true, opacity: 0.16,
    depthWrite: false, side: THREE.DoubleSide
  })
};

// ---------- small builders ----------
function box(w, h, d, mat, x, y, z, parent, ry = 0) {
  const m = new THREE.Mesh(G.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.rotation.y = ry;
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
/** Tapered cylinder between two points (tower legs, masts). */
function strutMesh(a, b, r0, r1, mat, parent) {
  _dir.copy(b).sub(a);
  const len = _dir.length();
  const geom = new THREE.CylinderGeometry(r1, r0, len, 8);
  const m = new THREE.Mesh(geom, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(_up, _dir.normalize());
  (parent || landmarksGroup).add(m);
  return m;
}
/** Box beam from (ax,az) to (bx,bz) in plan, base y0, height h, width w. */
function beam(ax, az, bx, bz, w, y0, h, mat, parent) {
  const len = Math.hypot(bx - ax, bz - az);
  return box(len, h, w, mat, (ax + bx) / 2, y0 + h / 2, (az + bz) / 2,
    parent, -Math.atan2(bz - az, bx - ax));
}
/** Flat polygon (points [x,z]) at height y. */
function flatShape(points, y, mat, parent) {
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i === 0 ? s.moveTo(x, -z) : s.lineTo(x, -z)));
  s.closePath();
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s), mat);
  m.geometry.rotateX(-Math.PI / 2);
  m.position.y = y;
  m.userData.noShadow = true;
  (parent || landmarksGroup).add(m);
  return m;
}
/** Extruded plan polygon from baseY up by depth (islands, quay, hulls). */
function extrudeShape(points, baseY, depth, mat, parent) {
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i === 0 ? s.moveTo(x, -z) : s.lineTo(x, -z)));
  s.closePath();
  const geom = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geom, mat);
  m.position.y = baseY;
  (parent || landmarksGroup).add(m);
  return m;
}
/** Elongated rounded/teardrop outline, length x width, centred origin. */
function teardrop(len, wid, taper = 0.22, n = 28) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const cx = Math.cos(t);
    pts.push([cx * len / 2, Math.sin(t) * wid / 2 * (1 - taper * cx)]);
  }
  return pts;
}
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Instanced collector: one draw call per geometry/material pair. */
class Inst {
  constructor(geom, mat) { this.geom = geom; this.mat = mat; this.items = []; }
  add(x, y, z, sx, sy, sz, ry = 0, color = null) {
    this.items.push({ p: [x, y, z], s: [sx, sy, sz], ry, quat: null, color });
  }
  addStrut(a, b, r) {
    _dir.copy(b).sub(a);
    const len = _dir.length();
    if (len < 1e-5) return;
    const quat = new THREE.Quaternion().setFromUnitVectors(_up, _dir.normalize());
    this.items.push({
      p: [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2],
      s: [r, len, r], ry: 0, quat, color: null
    });
  }
  build(parent, name) {
    if (!this.items.length) return null;
    const mesh = new THREE.InstancedMesh(this.geom, this.mat, this.items.length);
    this.items.forEach((it, i) => {
      _dummy.position.set(it.p[0], it.p[1], it.p[2]);
      _dummy.scale.set(it.s[0], it.s[1], it.s[2]);
      if (it.quat) _dummy.quaternion.copy(it.quat);
      else _dummy.quaternion.setFromAxisAngle(_up, it.ry);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (name) mesh.name = name;
    parent.add(mesh);
    return mesh;
  }
}

/** Merge transformed unit-geometry parts grouped by material. */
function mergedParts(parts, parent, name) {
  const byMat = new Map();
  for (const part of parts) {
    // ExtrudeGeometry is non-indexed, Box/Cylinder indexed:
    // mergeGeometries refuses to mix them, so normalise first.
    const geom = part.geom.index ? part.geom.toNonIndexed() : part.geom.clone();
    _dummy.position.set(...(part.p || [0, 0, 0]));
    _dummy.scale.set(...(part.s || [1, 1, 1]));
    _dummy.rotation.set(...(part.r || [0, 0, 0]));
    _dummy.updateMatrix();
    geom.applyMatrix4(_dummy.matrix);
    if (!byMat.has(part.mat)) byMat.set(part.mat, []);
    byMat.get(part.mat).push(geom);
  }
  const group = new THREE.Group();
  if (name) group.name = name;
  for (const [mat, geoms] of byMat) {
    group.add(new THREE.Mesh(geoms.length === 1 ? geoms[0] : mergeGeometries(geoms), mat));
  }
  parent.add(group);
  return group;
}

// Detail LOD registry: {obj, centre, radius, maxDist} toggled in update.
const detailLods = [];
function registerDetail(obj, cx, cy, cz, radius, maxDist) {
  detailLods.push({ obj, centre: new THREE.Vector3(cx, cy, cz), radius, maxDist });
}

// ==================== HZMB BRIDGE ====================
const DECK_Y = 0.16;      // deck surface above sea (~48 m at x4)
const DECK_W = 0.028;     // 33.1 m
const ISLAND_TOP = 0.035; // artificial-island top above sea
const HKBCF = [-5.7, -1.8];
const WEST_ISLE = [-11.8, -2.3];
const TERMINUS = [-26.2, 11.5];

// Collectors shared across all deck segments (world space).
let pierInst, pierBeamInst, cableInst, lampInst, lampPostInst, dashInst;

function buildDeck(parent, ax, az, bx, bz, y0 = DECK_Y, y1 = DECK_Y, towers = []) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const ux = dx / len, uz = dz / len;      // along-deck unit
  const latX = -uz, latZ = ux;             // lateral unit
  const angle = Math.atan2(dx, dz);        // box depth axis -> line dir
  const yAt = (t) => y0 + (y1 - y0) * t;
  const pt = (t, lat, y) => new THREE.Vector3(
    ax + dx * t + latX * lat, y, az + dz * t + latZ * lat);

  // Deck slab (thickness 0.012) + edge barriers, pitched on ramps.
  const pitch = Math.atan2(y1 - y0, len);
  for (const [w, h, lat, dy, mat] of [
    [DECK_W, 0.012, 0, -0.006, M.deck],
    [0.003, 0.005, -0.0125, 0.0025, M.concretePale],
    [0.003, 0.005, 0.0125, 0.0025, M.concretePale]
  ]) {
    const m = box(w, h, len, mat,
      (ax + bx) / 2 + latX * lat, (y0 + y1) / 2 + dy, (az + bz) / 2 + latZ * lat, parent);
    m.rotation.order = 'YXZ';
    m.rotation.y = angle;
    m.rotation.x = -pitch;
  }
  // Piers: instanced pairs every 0.18 u with a crossbeam, grounded on
  // the height field; skipped where land already reaches the deck.
  for (let d = 0.09; d < len - 0.04; d += 0.18) {
    const t = d / len;
    const cx = ax + dx * t, cz = az + dz * t;
    const baseY = groundHeight(cx, cz);
    const topY = yAt(t) - 0.012;
    if (topY - baseY < 0.03) continue;
    for (const side of [-1, 1]) {
      pierInst.add(cx + latX * 0.009 * side, (baseY + topY) / 2,
        cz + latZ * 0.009 * side, 0.0035, topY - baseY, 0.0035);
    }
    pierBeamInst.add(cx, topY - 0.003, cz, 0.03, 0.006, 0.008, angle);
  }
  // Lane dashes + lamps (detail LOD collectors).
  for (let d = 0.06; d < len - 0.03; d += 0.12) {
    const t = d / len;
    dashInst.add(ax + dx * t, yAt(t) + 0.0012, az + dz * t,
      0.0025, 0.0012, 0.035, angle);
  }
  let lampSide = 1;
  for (let d = 0.18; d < len - 0.05; d += 0.36) {
    const t = d / len;
    lampSide = -lampSide;
    const p = pt(t, 0.011 * lampSide, yAt(t));
    lampPostInst.add(p.x, p.y + 0.009, p.z, 0.0012, 0.018, 0.0012);
    lampInst.add(p.x, p.y + 0.019, p.z, 0.0035, 0.0035, 0.0035);
  }
  // Cable-stayed towers: differentiated forms/heights (audit section 3).
  for (const tower of towers) {
    const { t, height, form } = tower;
    const base = pt(t, 0, 0);
    const groundY = Math.min(groundHeight(base.x, base.z), 0);
    const deckY = yAt(t);
    const topY = height; // above sea
    const fan = (anchorLat, anchorY, stations, deckLat) => {
      const a = pt(t, anchorLat, anchorY);
      for (const s of stations) {
        const tt = t + (s / len);
        if (tt < 0.01 || tt > 0.99) continue;
        cableInst.addStrut(a, pt(tt, deckLat, yAt(tt) + 0.004), 0.0016);
      }
    };
    if (form === 'sail') {
      // Single inclined central mast, asymmetric fan (Jianghai sail).
      const foot = pt(t, 0, groundY);
      const top = pt(t, 0, topY); top.x -= ux * 0.05; top.z -= uz * 0.05;
      strutMesh(foot, top, 0.007, 0.0035, M.white, parent);
      for (const f of [0.55, 0.72, 0.88, 1.0]) {
        const ay = deckY + (topY - deckY) * f;
        fan(0, ay, [0.14 + 0.13 * f, -(0.10 + 0.08 * f)], 0.012);
        fan(0, ay, [0.14 + 0.13 * f, -(0.10 + 0.08 * f)], -0.012);
      }
    } else {
      // Twin edge columns; 'dolphin' converges to a fin, 'knot' stays
      // parallel with cross-bracing between the columns.
      for (const side of [-1, 1]) {
        const foot = pt(t, 0.017 * side, groundY);
        const topLat = form === 'dolphin' ? 0.004 * side : 0.017 * side;
        const top = pt(t, topLat, topY);
        strutMesh(foot, top, 0.0055, 0.0032, M.white, parent);
        for (const f of [0.5, 0.68, 0.85, 1.0]) {
          const ay = deckY + (topY - deckY) * f;
          const aLat = 0.017 * side + (topLat - 0.017 * side) * f;
          fan(aLat, ay, [0.16 + 0.16 * f, -(0.16 + 0.16 * f)], 0.012 * side);
        }
      }
      for (const f of [0.25, 0.55, 0.85]) {
        const y = deckY + (topY - deckY) * f;
        const lat = form === 'dolphin' ? 0.017 - 0.013 * f : 0.017;
        cableInst.addStrut(pt(t, -lat, y), pt(t, lat, y), 0.0028);
        if (form === 'knot') {
          const y2 = deckY + (topY - deckY) * Math.min(1, f + 0.3);
          cableInst.addStrut(pt(t, -lat, y), pt(t, lat, y2), 0.002);
          cableInst.addStrut(pt(t, lat, y), pt(t, -lat, y2), 0.002);
        }
      }
      if (form === 'dolphin') {
        // Fin cap above the converging columns.
        const fin = box(0.004, 0.05, 0.09, M.white, base.x, topY + 0.015, base.z, parent);
        fin.rotation.y = angle;
      }
    }
    // Tower-top aviation lamp (emissive dot, distance cue).
    lampInst.add(base.x, topY + (form === 'dolphin' ? 0.045 : 0.006), base.z, 0.004, 0.004, 0.004);
  }
  return len;
}

/** Shaped artificial island: seawall body, pale top, grass patches,
 *  road loop. Returns top y. Terminus sits on field land (terrain
 *  bench ~0.27), so its top is grounded on terrain instead of buried
 *  under it; the two sea islands use the audit top 0.035. */
function buildIsland(parent, cx, cz, len, wid, rotY, grounded = false) {
  const top = grounded ? Math.max(ISLAND_TOP, groundHeight(cx, cz) + 0.005) : ISLAND_TOP;
  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  g.rotation.y = rotY;
  parent.add(g);
  extrudeShape(teardrop(len, wid), -0.055, top + 0.055, M.seawall, g);
  extrudeShape(teardrop(len * 0.94, wid * 0.9), top - 0.004, 0.005, M.concretePale, g);
  flatShape(teardrop(len * 0.55, wid * 0.55, 0.3), top + 0.002, M.grass, g)
    .position.x = -len * 0.14;
  // Road loop: flat ring following the island outline.
  const ringPts = teardrop(len * 0.8, wid * 0.72);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.86, 1.0, 40), M.asphalt);
  ring.geometry.rotateX(-Math.PI / 2);
  ring.scale.set(len * 0.42, 1, wid * 0.42);
  ring.position.y = top + 0.0025;
  ring.userData.noShadow = true;
  g.add(ring);
  void ringPts;
  return { group: g, top };
}

/** Tunnel portal: 0.045 wide x 0.045 high incl. frame, dark mouth,
 *  wing walls, lamps. Local +Z faces out of the tunnel. */
function buildPortal(parent, px, pz, baseY, rotY) {
  const g = new THREE.Group();
  g.position.set(px, baseY, pz);
  g.rotation.y = rotY;
  parent.add(g);
  for (const side of [-1, 1]) {
    box(0.007, 0.045, 0.03, M.concrete, side * 0.019, 0.0225, 0, g);
    const wing = box(0.004, 0.03, 0.05, M.concrete, side * 0.03, 0.015, 0.012, g);
    wing.rotation.y = side * 0.5;
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.003);
    lamp.position.set(side * 0.019, 0.048, 0.01);
    g.add(lamp);
  }
  box(0.045, 0.008, 0.03, M.concrete, 0, 0.041, 0, g);
  box(0.046, 0.003, 0.032, M.craneAccent, 0, 0.0465, 0, g);
  box(0.031, 0.037, 0.004, M.tunnelMouth, 0, 0.0185, 0.014, g);
  // Road throat running into the mouth.
  box(DECK_W, 0.002, 0.09, M.asphalt, 0, 0.001, 0.05, g);
  return g;
}

function islandBuilding(parent, x, z, w, d, h, top) {
  box(w, h, d, M.facade, x, top + h / 2, z, parent);
  box(w * 0.7, h * 0.55, 0.004, M.glass, x, top + h * 0.45, z + d / 2 + 0.001, parent);
  box(w + 0.012, 0.006, d + 0.012, M.roof, x, top + h + 0.003, z, parent);
}

function buildBridge() {
  const g = new THREE.Group();
  g.name = 'asset-hzmb';
  g.userData.boundsNote = 'deck w 0.028 y 0.16; towers maxY 0.36/0.50/0.42; islands 0.42x0.20/0.38x0.20/0.55x0.28 top 0.035 (terminus terrain-grounded); portals 0.045x0.045';
  landmarksGroup.add(g);
  pierInst = new Inst(G.cyl, M.concrete);
  pierBeamInst = new Inst(G.box, M.concrete);
  cableInst = new Inst(G.cyl6, M.cable);
  lampInst = new Inst(G.sphere, M.lamp);
  lampPostInst = new Inst(G.cyl6, M.steelDark);
  dashInst = new Inst(G.box, M.markWhite);

  const tunnelAngle = Math.atan2(WEST_ISLE[0] - HKBCF[0], WEST_ISLE[1] - HKBCF[1]);
  const bridgeAngle = Math.atan2(TERMINUS[0] - WEST_ISLE[0], TERMINUS[1] - WEST_ISLE[1]);

  // HKBCF island + boundary-crossing building.
  const hk = buildIsland(g, HKBCF[0], HKBCF[1], 0.38, 0.20, tunnelAngle + Math.PI / 2);
  islandBuilding(hk.group, 0.05, 0, 0.16, 0.085, 0.038, hk.top);
  // Western tunnel island + operations building.
  const west = buildIsland(g, WEST_ISLE[0], WEST_ISLE[1], 0.42, 0.20, tunnelAngle + Math.PI / 2);
  islandBuilding(west.group, -0.06, 0, 0.10, 0.06, 0.026, west.top);
  // Terminus island (grounded on coastal terrain) + Zhuhai/Macau ports.
  const term = buildIsland(g, TERMINUS[0], TERMINUS[1], 0.55, 0.28, bridgeAngle + Math.PI / 2, true);
  islandBuilding(term.group, 0, -0.07, 0.19, 0.09, 0.042, term.top);
  islandBuilding(term.group, 0, 0.07, 0.19, 0.09, 0.042, term.top);

  // Tunnel portals on the facing island edges (road dives between them;
  // deliberately no deck over the immersed tunnel).
  const tdx = WEST_ISLE[0] - HKBCF[0], tdz = WEST_ISLE[1] - HKBCF[1];
  const tLen = Math.hypot(tdx, tdz), tux = tdx / tLen, tuz = tdz / tLen;
  buildPortal(g, HKBCF[0] + tux * 0.17, HKBCF[1] + tuz * 0.17, hk.top,
    Math.atan2(tux, tuz));
  buildPortal(g, WEST_ISLE[0] - tux * 0.19, WEST_ISLE[1] - tuz * 0.19, west.top,
    Math.atan2(tux, tuz) + Math.PI);
  // Short ramps from island tops up to deck height at the portals' backs
  // are the road throats; the sea crossing itself is tunnel here.

  // HKBCF -> airport link ramp (deck 0.16 down to airfield level).
  buildDeck(g, HKBCF[0], HKBCF[1], -6.25, -5.1, DECK_Y, 0.045);
  // Main bridge: west island -> terminus approach, three differentiated
  // cable-stayed towers (knot 0.42, sail 0.50, dolphin 0.36 above sea),
  // then a landfall ramp onto the terminus island top.
  const approach = [TERMINUS[0] + 0.55, TERMINUS[1] - 0.5];
  buildDeck(g, WEST_ISLE[0], WEST_ISLE[1], approach[0], approach[1], DECK_Y, DECK_Y, [
    { t: 0.28, height: 0.42, form: 'knot' },
    { t: 0.52, height: 0.50, form: 'sail' },
    { t: 0.76, height: 0.36, form: 'dolphin' }
  ]);
  buildDeck(g, approach[0], approach[1], TERMINUS[0], TERMINUS[1],
    DECK_Y, term.top + 0.004);
  // Link-road stubs onto Zhuhai / Macau land, ramped to terrain.
  buildDeck(g, TERMINUS[0], TERMINUS[1], -28.2, 9.5,
    term.top + 0.004, Math.max(groundHeight(-28.2, 9.5), 0) + 0.02);
  buildDeck(g, TERMINUS[0], TERMINUS[1], -31.0, 14.3,
    term.top + 0.004, Math.max(groundHeight(-31.0, 14.3), 0) + 0.02);

  pierInst.build(g, 'hzmb-piers');
  pierBeamInst.build(g, 'hzmb-pier-beams');
  cableInst.build(g, 'hzmb-cables');
  const detail = new THREE.Group();
  detail.name = 'hzmb-detail';
  g.add(detail);
  dashInst.build(detail, 'hzmb-dashes');
  lampPostInst.build(detail, 'hzmb-lamp-posts');
  lampInst.build(detail, 'hzmb-lamps');
  registerDetail(detail, -16, 0.2, 4.5, 11, 55);
  return g;
}

// ==================== AIRPORT (Chek Lap Kok) ====================
// Centre nudged 0.18 SE from the round-13 anchor so the larger shaped
// 5.0x2.6 three-runway island stays off the Tuen Mun coast smear
// (max terrain in footprint ~0.0). Local +X = runway axis (071 deg),
// local +Z = south. Island width is asymmetric (north edge -1.0,
// south edge +1.6) following the reclaimed footprint.
const AIRPORT_CENTRE = { x: -8.3, z: -4.25 };
const RUNWAY_ANGLE = 0.332;
const RUNWAY_LEN = 3.17;
const RUNWAY_W = 0.05;
const RUNWAY_V = [-0.88, -0.30, 0.87]; // north / centre / south
const AIRFIELD_TOP = 0.03;

function airportWorld(u, v, y) {
  const ax = Math.cos(RUNWAY_ANGLE), az = -Math.sin(RUNWAY_ANGLE);
  const px = Math.sin(RUNWAY_ANGLE), pz = Math.cos(RUNWAY_ANGLE);
  return [AIRPORT_CENTRE.x + u * ax + v * px, y, AIRPORT_CENTRE.z + u * az + v * pz];
}

function buildAirport() {
  const g = new THREE.Group();
  g.name = 'asset-airport';
  g.userData.boundsNote = 'island 5.0x2.6 top 0.03; runways 3x 3.17x0.05 span 1.75; terminal 0.85 roof ~0.10 above island; tower 0.23';
  g.position.set(AIRPORT_CENTRE.x, 0, AIRPORT_CENTRE.z);
  g.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(g);

  // Shaped island: tapered ends, asymmetric width, seawall edge.
  const outline = [];
  const N = 36;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    const u = Math.cos(t) * 2.5;
    const taper = 1 - 0.52 * Math.pow(Math.abs(u) / 2.5, 2);
    const v = Math.sin(t) >= 0
      ? Math.sin(t) * 1.6 * taper + 0.3 * (1 - taper)
      : Math.sin(t) * 1.0 * taper + 0.3 * (1 - taper);
    outline.push([u, v]);
  }
  extrudeShape(outline, -0.055, AIRFIELD_TOP + 0.055, M.seawall, g);
  const topOutline = outline.map(([u, v]) => [u * 0.985, 0.3 + (v - 0.3) * 0.97]);
  extrudeShape(topOutline, AIRFIELD_TOP - 0.004, 0.005, M.concretePale, g);

  // Ground zones: grass between runways, concrete aprons.
  flatShape([[-2.2, -1.0], [2.2, -1.0], [2.35, -0.62], [-2.35, -0.62]], 0.032, M.grass, g);
  flatShape([[-2.3, -0.12], [2.3, -0.12], [2.3, 0.68], [-2.3, 0.68]], 0.032, M.grassDry, g);
  flatShape([[-1.5, 1.02], [1.7, 1.02], [1.9, 1.5], [-1.3, 1.5]], 0.032, M.grass, g);
  flatShape([[-0.75, -0.02], [0.85, -0.02], [0.95, 0.78], [-0.65, 0.78]], 0.033, M.apron, g);
  flatShape([[-0.55, -0.72], [0.45, -0.72], [0.5, -0.44], [-0.5, -0.44]], 0.033, M.apronDark, g);

  const detail = new THREE.Group();
  detail.name = 'airport-detail';
  g.add(detail);
  const markInst = new Inst(G.box, M.markWhite);
  const yellowInst = new Inst(G.box, M.markYellow);
  const lightInst = new Inst(G.sphere, M.lamp);

  // Taxiways: flat ribbons parallel to runways + connectors, yellow
  // centrelines in detail LOD.
  for (const v of [-0.58, 0.62]) {
    box(3.3, 0.003, 0.035, M.taxiway, 0, 0.0335, v, g);
    for (let u = -1.55; u <= 1.55; u += 0.16) {
      yellowInst.add(u, 0.0355, v, 0.07, 0.0012, 0.003);
    }
  }
  for (const u of [-1.45, -0.7, 0.1, 0.85, 1.5]) {
    box(0.035, 0.003, 1.75, M.taxiway, u, 0.0335, 0, g);
    for (let v = -0.8; v <= 0.8; v += 0.16) {
      yellowInst.add(u, 0.0355, v, 0.003, 0.0012, 0.07);
    }
  }

  // Three runways: flat asphalt, threshold/touchdown/centreline/edge
  // markings instanced, edge lights instanced (detail LOD).
  for (const v of RUNWAY_V) {
    box(RUNWAY_LEN, 0.004, RUNWAY_W, M.asphalt, 0, 0.034, v, g);
    for (const end of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        markInst.add(end * (RUNWAY_LEN / 2 - 0.045), 0.0365,
          v - 0.018 + i * 0.0072, 0.055, 0.0012, 0.0035);
      }
      for (const dv of [-0.011, 0.011]) {
        markInst.add(end * (RUNWAY_LEN / 2 - 0.28), 0.0365, v + dv,
          0.09, 0.0012, 0.006);
        markInst.add(end * (RUNWAY_LEN / 2 - 0.48), 0.0365, v + dv,
          0.06, 0.0012, 0.006);
      }
    }
    for (let u = -1.35; u <= 1.35; u += 0.27) {
      markInst.add(u, 0.0365, v, 0.11, 0.0012, 0.004);
    }
    for (const side of [-1, 1]) {
      markInst.add(0, 0.0365, v + side * 0.021, RUNWAY_LEN - 0.06, 0.0012, 0.0025);
      for (let u = -1.5; u <= 1.5; u += 0.25) {
        lightInst.add(u, 0.038, v + side * 0.032, 0.0022, 0.0022, 0.0022);
      }
    }
  }

  // ---- Terminal complex: Y-shaped roof massing, 0.85 overall ----
  // Spine east-west, two arms diverging west; segmented curved-look
  // roof strips over glass walls. Roof ~0.10 above island top.
  const term = new THREE.Group();
  term.name = 'airport-terminal';
  g.add(term);
  const roofSeg = (ax, az, bx, bz, w) => {
    const segs = 3;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 0.92) / segs;
      const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0;
      const x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
      beam(x0, z0, x1, z1, w, AIRFIELD_TOP, 0.075, M.glass, term);
      beam(x0, z0, x1, z1, w + 0.018, AIRFIELD_TOP + 0.075, 0.016, M.roof, term);
      beam(x0, z0, x1, z1, w * 0.4, AIRFIELD_TOP + 0.091, 0.006, M.glass, term);
    }
  };
  roofSeg(-0.08, 0.30, 0.44, 0.30, 0.13);   // spine
  roofSeg(-0.08, 0.30, -0.42, 0.06, 0.10);  // NW arm
  roofSeg(-0.08, 0.30, -0.42, 0.55, 0.10);  // SW arm
  // Concourse fingers south from the spine + satellite/midfield massing.
  for (const u of [-0.02, 0.18, 0.38]) {
    beam(u, 0.36, u, 0.58, 0.045, AIRFIELD_TOP, 0.045, M.glass, term);
    beam(u, 0.36, u, 0.58, 0.058, AIRFIELD_TOP + 0.045, 0.010, M.roof, term);
  }
  beam(-0.42, -0.58, 0.30, -0.58, 0.055, AIRFIELD_TOP, 0.04, M.glass, term);
  beam(-0.42, -0.58, 0.30, -0.58, 0.068, AIRFIELD_TOP + 0.04, 0.009, M.roof, term);
  box(0.16, 0.035, 0.07, M.facade, 0.62, AIRFIELD_TOP + 0.0175, 0.32, term);
  box(0.17, 0.006, 0.08, M.roof, 0.62, AIRFIELD_TOP + 0.038, 0.32, term);
  // Landside road + car-park aggregate marks south of terminal.
  box(0.9, 0.003, 0.035, M.taxiway, 0.05, 0.0335, 0.72, g);
  flatShape([[-0.3, 0.76], [0.45, 0.76], [0.45, 0.84], [-0.3, 0.84]], 0.0325, M.apronDark, g);

  // Control tower 0.23 high: tapered shaft, cab, antenna, beacon.
  const tower = new THREE.Group();
  tower.position.set(0.58, AIRFIELD_TOP, -0.02);
  g.add(tower);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.011, 0.185, 10), M.white);
  shaft.position.y = 0.0925;
  tower.add(shaft);
  cyl(0.014, 0.02, M.glass, 0, 0.195, 0, tower);
  cyl(0.016, 0.005, M.steelDark, 0, 0.2075, 0, tower);
  cyl(0.0012, 0.02, M.steel, 0, 0.22, 0, tower, 6);
  const beacon = new THREE.Mesh(G.sphere, M.lamp);
  beacon.scale.setScalar(0.0035);
  beacon.position.y = 0.232;
  tower.add(beacon);

  // Jet bridges + stand lead-in lines (detail LOD, instanced).
  const jetInst = new Inst(G.box, M.white);
  const stands = [
    // [u, v, localYaw, jetFromU, jetFromV]
    [-0.02, 0.68, Math.PI / 2, -0.02, 0.58],
    [0.18, 0.68, Math.PI / 2, 0.18, 0.58],
    [0.38, 0.68, Math.PI / 2, 0.38, 0.58],
    [-0.30, 0.02, -0.6, -0.34, 0.10],
    [-0.30, 0.62, 0.6, -0.34, 0.52],
    [-0.05, -0.46, Math.PI / 2, -0.05, -0.55]
  ];
  for (const [u, v, , ju, jv] of stands) {
    const mx = (u + ju) / 2, mz = (v + jv) / 2;
    const len = Math.hypot(u - ju, v - jv);
    jetInst.add(mx, AIRFIELD_TOP + 0.028, mz, len, 0.012, 0.008,
      -Math.atan2(v - jv, u - ju));
    jetInst.add(u, AIRFIELD_TOP + 0.024, v, 0.016, 0.02, 0.012);
    for (let s = -0.05; s <= 0.05; s += 0.025) {
      yellowInst.add(u + s, 0.0355, v, 0.012, 0.0012, 0.003);
    }
  }
  // Service-vehicle aggregate dots on apron roads (detail only).
  const rand = seeded(1601);
  const vehicleInst = new Inst(G.box, M.white);
  const vehicleCols = [0xd8d8d2, 0xb8a888, 0x7d8a92, 0xa88a6a].map((c) => new THREE.Color(c));
  for (let i = 0; i < 26; i++) {
    vehicleInst.add(-0.6 + rand() * 1.3, 0.037, 0.08 + rand() * 0.6,
      0.012, 0.006, 0.005, rand() * Math.PI, vehicleCols[i % 4]);
  }

  markInst.build(detail, 'runway-markings');
  yellowInst.build(detail, 'taxiway-markings');
  lightInst.build(detail, 'runway-edge-lights');
  jetInst.build(detail, 'jet-bridges');
  vehicleInst.build(detail, 'service-vehicles');
  registerDetail(detail, AIRPORT_CENTRE.x, 0.05, AIRPORT_CENTRE.z, 2.5, 45);
  return stands;
}

// ==================== CONTAINER PORT ====================
// Quay aggregate 2.2 (N-S) x 0.55, top 0.025, centred on the Kwai
// Chung shoreline so the reclaimed quay sits in the water west of the
// coast smear. Cranes along the west (water) edge, yard blocks east.
const PORT_CENTRE = { x: -3.62, z: -4.75 };
const QUAY_TOP = 0.025;

function buildPort() {
  const g = new THREE.Group();
  g.name = 'asset-port';
  g.userData.boundsNote = 'quay 2.2x0.55 top 0.025 (boom outreach extends x to -0.316 local); cranes h 0.25 outreach 0.054; yard blocks 0.08x0.025';
  g.position.set(PORT_CENTRE.x, 0, PORT_CENTRE.z);
  landmarksGroup.add(g);

  // Shaped quay: straight berth edge west, east edge cut back at the
  // north end where the coast rises.
  extrudeShape([
    [-0.275, -1.1], [0.05, -1.1], [0.275, -0.55], [0.275, 1.1], [-0.275, 1.1]
  ], -0.055, QUAY_TOP + 0.055, M.seawall, g);
  extrudeShape([
    [-0.265, -1.08], [0.04, -1.08], [0.265, -0.55], [0.265, 1.08], [-0.265, 1.08]
  ], QUAY_TOP - 0.004, 0.005, M.concrete, g);
  // Berth edge stripe, crane rails, yard roads.
  box(0.012, 0.003, 2.16, M.markYellow, -0.255, QUAY_TOP + 0.002, 0, g);
  for (const rx of [-0.262, -0.237]) {
    box(0.004, 0.003, 2.1, M.steelDark, rx, QUAY_TOP + 0.002, 0, g);
  }
  for (const rz of [-0.72, -0.24, 0.24, 0.72]) {
    box(0.42, 0.0025, 0.035, M.taxiway, 0.03, QUAY_TOP + 0.0015, rz, g);
  }

  // ---- STS cranes: 0.25 high, outreach 0.054, backreach 0.021,
  // span 0.025. Lattice collected into instanced struts per material.
  const tealStruts = new Inst(G.cyl6, M.craneTeal);
  const whiteStruts = new Inst(G.cyl6, M.craneWhite);
  const detail = new THREE.Group();
  detail.name = 'port-detail';
  g.add(detail);
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const craneZ = [-0.84, -0.42, 0, 0.42, 0.84];
  for (const cz of craneZ) {
    const legX = [-0.262, -0.237];       // waterside / landside (span 0.025)
    const legZ = [cz - 0.016, cz + 0.016];
    const boomY = QUAY_TOP + 0.175;
    const topY = QUAY_TOP + 0.25;
    for (const lx of legX) {
      for (const lz of legZ) {
        tealStruts.addStrut(V3(lx, QUAY_TOP, lz), V3(lx, boomY, lz), 0.0028);
      }
    }
    // Portal bracing on both leg frames + sill beams.
    for (const lx of legX) {
      tealStruts.addStrut(V3(lx, QUAY_TOP + 0.01, legZ[0]), V3(lx, boomY, legZ[1]), 0.0016);
      tealStruts.addStrut(V3(lx, QUAY_TOP + 0.01, legZ[1]), V3(lx, boomY, legZ[0]), 0.0016);
      tealStruts.addStrut(V3(lx, boomY, legZ[0]), V3(lx, boomY, legZ[1]), 0.0022);
    }
    for (const lz of legZ) {
      tealStruts.addStrut(V3(legX[0], boomY, lz), V3(legX[1], boomY, lz), 0.0022);
      // A-frame tower legs to apex.
      whiteStruts.addStrut(V3(legX[0], boomY, lz), V3(-0.25, topY, cz), 0.0024);
      whiteStruts.addStrut(V3(legX[1], boomY, lz), V3(-0.25, topY, cz), 0.0024);
    }
    // Boom lattice: outreach to x -0.316 (0.054 west of waterside leg),
    // backreach to x -0.216 (0.021 east of landside leg).
    const boomTipX = -0.316, backX = -0.216;
    for (const dz of [-0.008, 0.008]) {
      whiteStruts.addStrut(V3(boomTipX, boomY, cz + dz), V3(backX, boomY, cz + dz), 0.002);
      whiteStruts.addStrut(V3(boomTipX, boomY + 0.016, cz + dz),
        V3(backX, boomY + 0.016, cz + dz), 0.0016);
      for (let i = 0; i < 8; i++) {
        const x0 = boomTipX + (backX - boomTipX) * (i / 8);
        const x1 = boomTipX + (backX - boomTipX) * ((i + 1) / 8);
        whiteStruts.addStrut(V3(x0, boomY, cz + dz), V3(x1, boomY + 0.016, cz + dz), 0.0011);
      }
    }
    // Tie rods apex -> boom tip / backreach end.
    for (const dz of [-0.008, 0.008]) {
      whiteStruts.addStrut(V3(-0.25, topY, cz), V3(boomTipX + 0.004, boomY + 0.016, cz + dz), 0.0012);
      whiteStruts.addStrut(V3(-0.25, topY, cz), V3(backX - 0.004, boomY + 0.016, cz + dz), 0.0012);
    }
    // Machinery house, operator cab, trolley + spreader over the ship.
    box(0.035, 0.02, 0.03, M.craneWhite, -0.228, boomY + 0.026, cz, g);
    box(0.012, 0.01, 0.012, M.glass, -0.282, boomY - 0.012, cz, detail);
    box(0.014, 0.006, 0.016, M.craneAccent, -0.30, boomY - 0.004, cz, detail);
    for (const dz of [-0.006, 0.006]) {
      tealStruts.addStrut(V3(-0.30, boomY - 0.007, cz + dz),
        V3(-0.30, QUAY_TOP + 0.115, cz + dz), 0.0009);
    }
    box(0.012, 0.004, 0.02, M.craneAccent, -0.30, QUAY_TOP + 0.112, cz, detail);
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.003);
    lamp.position.set(-0.25, topY + 0.004, cz);
    detail.add(lamp);
  }
  tealStruts.build(g, 'sts-crane-teal');
  whiteStruts.build(g, 'sts-crane-white');

  // Container yard: aggregate blocks 0.08x0.025, h 0.02-0.035,
  // textured rows, muted instance tints. One instanced draw call.
  const yardInst = new Inst(G.box, M.yard);
  const rand = seeded(2407);
  const tints = [0xcfc4b8, 0xb8c2c8, 0xc2c8b4, 0xd0bcb0, 0xbfb8cc]
    .map((c) => new THREE.Color(c));
  let yi = 0;
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 4; col++) {
      if (rand() < 0.14) continue;
      const h = 0.02 + rand() * 0.015;
      yardInst.add(-0.10 + col * 0.105, QUAY_TOP + h / 2, -0.92 + row * 0.30,
        0.08, h, 0.025, 0, tints[yi++ % tints.length]);
      if (rand() < 0.5) {
        const h2 = 0.02 + rand() * 0.012;
        yardInst.add(-0.10 + col * 0.105, QUAY_TOP + h2 / 2, -0.92 + row * 0.30 + 0.045,
          0.08, h2, 0.025, 0, tints[yi++ % tints.length]);
      }
    }
  }
  yardInst.build(g, 'container-yard');
  // Yard light masts (detail).
  const mastInst = new Inst(G.cyl6, M.steelDark);
  const yardLampInst = new Inst(G.sphere, M.lamp);
  for (const mz of [-0.9, -0.3, 0.3, 0.9]) {
    mastInst.add(0.22, QUAY_TOP + 0.035, mz, 0.0015, 0.07, 0.0015);
    yardLampInst.add(0.22, QUAY_TOP + 0.072, mz, 0.0035, 0.0035, 0.0035);
  }
  mastInst.build(detail, 'yard-masts');
  yardLampInst.build(detail, 'yard-lamps');
  registerDetail(detail, PORT_CENTRE.x, 0.1, PORT_CENTRE.z, 1.1, 45);
  return g;
}

/** Berthed container ship 0.30 long, 0.044 beam, shaped bow/stern,
 *  container stacks, accommodation + funnel. Sibling of asset-port so
 *  the quay bounds stay the audit aggregate. */
function buildShip() {
  const g = new THREE.Group();
  g.name = 'asset-ship';
  g.userData.boundsNote = 'ship 0.30 long x 0.045 beam; stack top ~0.14, funnel top 0.155';
  g.position.set(PORT_CENTRE.x - 0.30, 0, PORT_CENTRE.z + 0.05);
  landmarksGroup.add(g);
  // Hull plan (length along Z, bow north): extruded from below water.
  const hullPts = [
    [-0.022, 0.13], [-0.022, -0.07], [-0.014, -0.13], [0, -0.15],
    [0.014, -0.13], [0.022, -0.07], [0.022, 0.13], [0.016, 0.15], [-0.016, 0.15]
  ];
  extrudeShape(hullPts, -0.015, 0.06, M.hullDark, g);          // deck y 0.045
  extrudeShape(hullPts.map(([x, z]) => [x * 1.02, z]), -0.012, 0.014, M.hullRust, g);
  // Container stacks on deck (aggregate textured blocks).
  const stackInst = new Inst(G.box, M.yard);
  const rand = seeded(907);
  const tints = [0xcfc4b8, 0xb8c2c8, 0xc2c8b4, 0xd0bcb0].map((c) => new THREE.Color(c));
  let si = 0;
  for (let bay = 0; bay < 6; bay++) {
    const h = 0.055 + rand() * 0.04; // stack top 0.10-0.14
    stackInst.add(0, 0.045 + h / 2, -0.105 + bay * 0.037,
      0.036, h, 0.032, 0, tints[si++ % tints.length]);
  }
  stackInst.build(g, 'ship-stacks');
  // Accommodation block + funnel at the stern.
  box(0.034, 0.085, 0.028, M.hullWhite, 0, 0.045 + 0.0425, 0.125, g);
  box(0.036, 0.012, 0.03, M.glass, 0, 0.118, 0.125, g);
  box(0.016, 0.03, 0.014, M.livery, 0, 0.14, 0.14, g);
  const mast = new THREE.Mesh(G.cyl6, M.steelDark);
  mast.scale.set(0.0015, 0.05, 0.0015);
  mast.position.set(0, 0.07, -0.135);
  g.add(mast);
  for (const [mat, x, z] of [[M.navRed, -0.02, -0.1], [M.navGreen, 0.02, -0.1]]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(0.0025);
    light.position.set(x, 0.055, z);
    g.add(light);
  }
  return g;
}

// ==================== AIRCRAFT (true scale) ====================
// One model, parked and flying: length 0.058, span 0.054, fin top
// 0.062 above ground when parked. Forward +X, origin at fuselage
// centre (0.030 above ground parked). Parts merged by material.
function wingGeom(halfSpan, rootLE, rootTE, tipLE, tipTE, sign, thickness) {
  const s = new THREE.Shape();
  s.moveTo(rootLE, 0);
  s.lineTo(rootTE, 0);
  s.lineTo(tipTE, sign * halfSpan);
  s.lineTo(tipLE, sign * halfSpan);
  s.closePath();
  const geom = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2); // shape +Y (span) -> -Z, thickness -> +Y
  geom.translate(0, -thickness / 2, 0);
  return geom;
}

function makePlane(parked = false) {
  const parts = [];
  const add = (geom, mat, p, s, r) => parts.push({ geom, mat, p, s, r });
  // Fuselage: constant section + tapered nose + upswept tail cone.
  add(new THREE.CylinderGeometry(0.0048, 0.0048, 0.038, 10), M.hullWhite,
    [0, 0, 0], [1, 1, 1], [0, 0, Math.PI / 2]);
  add(new THREE.CylinderGeometry(0.0012, 0.0048, 0.010, 10), M.hullWhite,
    [0.024, -0.0005, 0], [1, 1, 1], [0, 0, -Math.PI / 2]);
  add(new THREE.CylinderGeometry(0.0016, 0.0048, 0.010, 10), M.hullWhite,
    [-0.024, 0.0015, 0], [1, 1, 1], [0, 0, Math.PI / 2 - 0.18]);
  add(G.box, M.steelDark, [0.020, 0.0032, 0], [0.006, 0.0022, 0.006], [0, 0, -0.35]);
  for (const side of [-1, 1]) {
    add(G.box, M.livery, [0.001, 0.0005, side * 0.0047], [0.040, 0.0016, 0.0008]);
    // Swept tapered wing, slight dihedral via winglet; engine + pylon.
    add(wingGeom(0.027, 0.009, -0.007, -0.009, -0.014, side, 0.0012),
      M.hullWhite, [0.001, -0.002, 0]);
    add(G.box, M.livery, [-0.0115, 0.002, side * 0.0258], [0.005, 0.007, 0.0012],
      [side * -0.2, 0, 0]);
    add(new THREE.CylinderGeometry(0.0023, 0.0023, 0.008, 8), M.hullWhite,
      [0.004, -0.0055, side * 0.011], [1, 1, 1], [0, 0, Math.PI / 2]);
    add(new THREE.CylinderGeometry(0.0019, 0.0019, 0.0012, 8), M.steelDark,
      [0.0082, -0.0055, side * 0.011], [1, 1, 1], [0, 0, Math.PI / 2]);
    add(G.box, M.hullWhite, [0.003, -0.0032, side * 0.011], [0.004, 0.003, 0.0016]);
    // Tailplane.
    add(wingGeom(0.0095, 0.004, -0.003, -0.004, -0.007, side, 0.001),
      M.hullWhite, [-0.024, 0.003, 0]);
  }
  // Vertical fin in livery green; top at +0.032 (0.062 above ground).
  const finShape = new THREE.Shape();
  finShape.moveTo(0.006, 0);
  finShape.lineTo(-0.006, 0);
  finShape.lineTo(-0.009, 0.027);
  finShape.lineTo(-0.003, 0.027);
  finShape.closePath();
  const finGeom = new THREE.ExtrudeGeometry(finShape, { depth: 0.0016, bevelEnabled: false });
  finGeom.translate(0, 0, -0.0008);
  add(finGeom, M.livery, [-0.020, 0.003, 0]);
  if (parked) {
    for (const [gx, gz] of [[0.018, 0], [-0.002, 0.006], [-0.002, -0.006]]) {
      add(G.cyl6, M.steelDark, [gx, -0.016, gz], [0.0009, 0.02, 0.0009]);
      add(G.sphere, M.steelDark, [gx, -0.027, gz], [0.0022, 0.0022, 0.0022]);
    }
  }
  const g = new THREE.Group();
  mergedParts(parts, g);
  // Navigation lights: readability-minimum spheres; the visible cue at
  // distance is the constant-screen-size glow sprite (attachNavGlow).
  for (const [mat, x, y, z] of [
    [M.navRed, -0.0115, 0.001, -0.0255],
    [M.navGreen, -0.0115, 0.001, 0.0255],
    [M.navWhite, -0.0275, 0.003, 0]
  ]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(0.0016);
    light.position.set(x, y, z);
    g.add(light);
  }
  return g;
}

// ---------- Navigation-light glow sprites ----------
// Additive billboards sized per frame to a constant screen size, faded
// by camera distance so a true-scale plane does not smear the default
// view: flying 3.5/3 px visible inside ~35-70 u (airport/HK views),
// parked 2.5 px inside 15-30 u. Sprites sit on the wrapper group,
// outside the named asset group, so bounds audits measure the plane.
let _navGlowTex = null;
function navGlowTexture() {
  if (_navGlowTex) return _navGlowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.7)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.15)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  _navGlowTex = new THREE.CanvasTexture(c);
  _navGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _navGlowTex;
}
const planeGlows = [];
const NAV_GLOW_DEFS = [
  { color: 0xff2a2a, x: -0.0115, y: 0.001, z: -0.0255, key: 'wing' },
  { color: 0x2aff5a, x: -0.0115, y: 0.001, z: 0.0255, key: 'wing' },
  { color: 0xffffff, x: -0.0275, y: 0.003, z: 0, key: 'strobe' }
];
function attachNavGlow(wrapper, { wingtipPx, strobePx, fadeNear, fadeFar }) {
  const tex = navGlowTexture();
  const items = NAV_GLOW_DEFS.map((d) => {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: new THREE.Color(d.color).multiplyScalar(2),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
      fog: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(d.x, d.y, d.z);
    sprite.scale.setScalar(0.001);
    sprite.renderOrder = 10;
    wrapper.add(sprite);
    return { sprite, mat, targetPx: d.key === 'strobe' ? strobePx : wingtipPx, isWhite: d.key === 'strobe' };
  });
  planeGlows.push({ group: wrapper, items, fadeNear, fadeFar });
}

// ==================== VESSELS ====================
// Ferries/workboats 0.028-0.040 long: shaped hull, cabin, mast, nav
// lights; readability from wake + movement + lights, not hull size.
function makeVessel(len, hullMat, cabinMat = M.hullWhite) {
  const wrapper = new THREE.Group();
  const g = new THREE.Group();
  wrapper.add(g);
  const beamW = len * 0.26;
  const hullPts = [
    [-len / 2, -beamW / 2], [len * 0.28, -beamW / 2], [len / 2, 0],
    [len * 0.28, beamW / 2], [-len / 2, beamW / 2]
  ];
  extrudeShape(hullPts, -0.004, 0.009, hullMat, g);
  box(len * 0.52, 0.008, beamW * 0.78, cabinMat, -len * 0.08, 0.009, 0, g);
  box(len * 0.54, 0.003, beamW * 0.82, M.glass, -len * 0.08, 0.0115, 0, g);
  box(len * 0.56, 0.002, beamW * 0.86, M.steelDark, -len * 0.08, 0.014, 0, g);
  const mast = new THREE.Mesh(G.cyl6, M.steelDark);
  mast.scale.set(0.0008, 0.016, 0.0008);
  mast.position.set(len * 0.12, 0.02, 0);
  g.add(mast);
  for (const [mat, x, y, z] of [
    [M.navRed, len * 0.2, 0.008, -beamW / 2],
    [M.navGreen, len * 0.2, 0.008, beamW / 2],
    [M.navWhite, len * 0.12, 0.029, 0]
  ]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(0.0016);
    light.position.set(x, y, z);
    g.add(light);
  }
  // Wake: flat fading V behind the stern (outside the named group).
  const wake = flatShape(
    [[-len / 2, 0], [-len * 2.6, -len * 0.42], [-len * 2.6, len * 0.42]],
    0.0035, M.wake, wrapper);
  wake.renderOrder = 2;
  return { wrapper, hull: g };
}

const boats = [];
let plane = null;        // wrapper (position/rotation/glows)
let planeAngle = 0;
let clock = 0;
let contrail = null;
let contrailPos = null;
let contrailTimer = 0;
const CONTRAIL_POINTS = 42;

function addBoat(len, hullMat, points, speed, phase, name = null) {
  const { wrapper, hull } = makeVessel(len, hullMat);
  if (name) { hull.name = name; hull.userData.boundsNote = 'ferry 0.034 long; wake excluded (sibling)'; }
  wrapper.position.set(points[0][0], 0, points[0][1]);
  landmarksGroup.add(wrapper);
  boats.push({ mesh: wrapper, points, seg: 0, t: phase, speed });
}

export function initLandmarks() {
  if (landmarksGroup) scene.remove(landmarksGroup);
  boats.length = 0;
  planeGlows.length = 0;
  detailLods.length = 0;
  plane = null;
  contrail = null;
  clock = 0;
  planeAngle = Math.random() * Math.PI * 2;

  landmarksGroup = new THREE.Group();
  landmarksGroup.name = 'landmarks';
  scene.add(landmarksGroup);

  buildBridge();
  const stands = buildAirport();
  buildPort();
  buildShip();

  // Parked aircraft at terminal/midfield stands, same true scale.
  // Wrappers live outside asset-airport (glow sprites would pollute
  // its bounds); positions computed from airport-local stand coords.
  stands.forEach(([u, v, localYaw], i) => {
    const wrapper = new THREE.Group();
    const [wx, , wz] = airportWorld(u, v, 0);
    wrapper.position.set(wx, AIRFIELD_TOP + 0.030, wz);
    wrapper.rotation.y = RUNWAY_ANGLE + localYaw;
    const model = makePlane(true);
    if (i === 0) { model.name = 'asset-parked-plane'; model.userData.boundsNote = 'plane 0.058 long x 0.054 span; fin top 0.062 above apron; glow excluded (wrapper)'; }
    wrapper.add(model);
    attachNavGlow(wrapper, { wingtipPx: 2.5, strobePx: 2.5, fadeNear: 15, fadeFar: 30 });
    landmarksGroup.add(wrapper);
  });

  // Ferries across Victoria Harbour, workboats in the estuary (passing
  // under the 0.16 deck), a workboat south of Hong Kong Island.
  addBoat(0.034, M.hullWhite, [[-5, 1.2], [5, 1.2], [5, 2.2], [-5, 2.2]], 0.16, 0, 'asset-ferry');
  addBoat(0.032, M.livery, [[5, 2.2], [-5, 2.2], [-5, 1.2], [5, 1.2]], 0.15, 0.5);
  addBoat(0.040, M.hullRust, [[-15, 0], [-19, 0], [-19, 4], [-15, 4]], 0.13, 0.2);
  addBoat(0.028, M.hullDark, [[-19, 4], [-15, 4], [-15, 0], [-19, 0]], 0.14, 0.7);
  addBoat(0.028, M.hullWhite, [[2, 5.5], [6, 4.5], [6, 7], [2, 7]], 0.20, 0.1);

  // Flying airliner on an arrival/departure arc around Chek Lap Kok:
  // ellipse aligned to the runway heading, height 1.7-3.3.
  plane = new THREE.Group();
  plane.rotation.order = 'YXZ';
  const flying = makePlane(false);
  flying.name = 'asset-flying-plane';
  flying.userData.boundsNote = 'plane 0.058 long x 0.054 span; arc h 1.7-3.3; glow/contrail excluded (wrapper/sibling)';
  plane.add(flying);
  attachNavGlow(plane, { wingtipPx: 3.5, strobePx: 3, fadeNear: 35, fadeFar: 70 });
  landmarksGroup.add(plane);

  // Contrail: preallocated line trail, shifted in update (no alloc).
  contrailPos = new Float32Array(CONTRAIL_POINTS * 3);
  const contrailGeom = new THREE.BufferGeometry();
  contrailGeom.setAttribute('position', new THREE.BufferAttribute(contrailPos, 3));
  contrail = new THREE.Line(contrailGeom, new THREE.LineBasicMaterial({
    color: 0xe8f0f2, transparent: true, opacity: 0.32, depthWrite: false
  }));
  contrail.frustumCulled = false;
  contrail.renderOrder = 3;
  landmarksGroup.add(contrail);
  updatePlane(0, true);

  landmarksGroup.traverse((c) => {
    if (c.isMesh && !c.userData.noShadow) c.castShadow = true;
  });
}

function updatePlane(dt, snap = false) {
  if (!plane) return;
  if (!snap) planeAngle += dt * 0.07;
  const a = planeAngle;
  // Ellipse in airport-local axes, centre NW of the airfield.
  const cu = -0.4, cv = -1.9, ru = 3.1, rv = 1.75;
  const u = cu + Math.cos(a) * ru;
  const v = cv + Math.sin(a) * rv;
  const h = 2.5 + Math.sin(a + 0.9) * 0.8; // 1.7 .. 3.3
  const [wx, , wz] = airportWorld(u, v, 0);
  plane.position.set(wx, h, wz);
  // Velocity in local axes -> world, for heading/pitch/bank.
  const du = -Math.sin(a) * ru, dv = Math.cos(a) * rv;
  const dh = Math.cos(a + 0.9) * 0.8;
  const ax = Math.cos(RUNWAY_ANGLE), az = -Math.sin(RUNWAY_ANGLE);
  const px = Math.sin(RUNWAY_ANGLE), pz = Math.cos(RUNWAY_ANGLE);
  const vx = du * ax + dv * px, vz = du * az + dv * pz;
  plane.rotation.y = Math.atan2(-vz, vx);
  plane.rotation.z = Math.atan2(dh, Math.hypot(du, dv)); // pitch
  plane.rotation.x = 0.32; // bank into the turn
  if (snap && contrailPos) {
    for (let i = 0; i < CONTRAIL_POINTS; i++) {
      contrailPos[i * 3] = wx;
      contrailPos[i * 3 + 1] = h;
      contrailPos[i * 3 + 2] = wz;
    }
    contrail.geometry.attributes.position.needsUpdate = true;
  }
}

export function updateLandmarks(dt) {
  if (!landmarksGroup) return;
  clock += dt;

  // Vessels follow waypoint loops; gentle bob within the reduced sea.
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
    b.mesh.position.set(nx, 0.002 + Math.sin(clock * 1.4 + nx * 2) * 0.003, nz);
    b.mesh.rotation.y = Math.atan2(-(c[1] - a[1]), c[0] - a[0]);
    b.mesh.rotation.z = Math.sin(clock * 1.1 + nz) * 0.015;
  }

  updatePlane(dt);
  // Contrail trail: shift history every 0.18 s, head at the tail.
  if (contrail && plane) {
    contrailTimer += dt;
    if (contrailTimer > 0.18) {
      contrailTimer = 0;
      contrailPos.copyWithin(3, 0, (CONTRAIL_POINTS - 1) * 3);
      contrailPos[0] = plane.position.x;
      contrailPos[1] = plane.position.y;
      contrailPos[2] = plane.position.z;
      contrail.geometry.attributes.position.needsUpdate = true;
    }
  }

  // Nav-light glows: constant screen size, distance fade, strobe pulse.
  for (const rec of planeGlows) {
    rec.group.getWorldPosition(_glowPos);
    const d = camera.position.distanceTo(_glowPos);
    const fade = d <= rec.fadeNear ? 1 : d >= rec.fadeFar ? 0
      : 1 - (d - rec.fadeNear) / (rec.fadeFar - rec.fadeNear);
    const worldPerPx = (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)))
      / (window.innerHeight || 959);
    for (const it of rec.items) {
      const s = Math.max(it.targetPx * worldPerPx, 0.001);
      it.sprite.scale.set(s, s, 1);
      it.mat.opacity = fade * (it.isWhite ? 0.65 + 0.35 * Math.sin(clock * 5) : 1);
    }
  }

  // Detail LOD by camera distance (massing always visible).
  for (const lod of detailLods) {
    lod.obj.visible =
      camera.position.distanceTo(lod.centre) - lod.radius < lod.maxDist;
  }

  M.lamp.emissiveIntensity = 1.7 + Math.sin(clock * 3) * 0.35;
}

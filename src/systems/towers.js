import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { state, getStructConfig } from '../core/state.js';
import { enemies, damageEnemy } from './enemies.js';
import { effects, spawnBurst, spawnLaserBeam, spawnLaserMuzzle, spawnLaserImpact, spawnImpactRing, spawnShockwaveRing, spawnSmoke, laserAimY, LASER_HEAD_Y } from './effects.js';
import { playLaserSound, startFreezeSound, stopFreezeSound, playRepelSound, playPowerDownSound, playPowerUpSound } from './audio.js';
import { setStatus } from './ui.js';
import { groundHeight } from '../world/map.js';

export const towers = [];
export const buildings = [];
window.__towers = towers;
window.__buildings = buildings;

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _v1 = new THREE.Vector3();

// Visual scale contract (ROUND 16, audit §9): playable structures are
// gameplay icons at ONE consistent scale. Config radii are 0.8 (sea
// towers) / 1.0 (Power, University, Research) / 1.2 (Nuclear,
// CheungKong), so visual footprint diameters are 1.6-2.4 u and typical
// heights 1.8-2.1 u; CheungKong HQ is the landmark exception at ~3.2 u.
// No plinth slabs, no white octagon decks: muted metal / concrete /
// glass bodies with a single accent colour per type. Gameplay numbers
// (cost, power, range, damage, radius) live in config.js, untouched.
//   LaserTower   platform dia 1.70, turret 0.45 wide, barrels 0.55 long,
//                head centre y = 1.28, total height ~1.83
//   FreezeTower  platform dia 1.70, crystal centre y = 1.22, total ~1.80
//   RepelTower   platform dia 1.70, dish dia 1.24, head y = 1.18, ~1.78
//   PowerPlant   footprint 1.91 x 1.66, stack top ~2.00
//   NuclearPlant footprint 2.28 x 1.76, cooling towers 1.88 tall
//   University   footprint 1.82 x 1.46, clock spire top ~2.14
//   Research     footprint 1.81 x 1.58, mast top ~1.94
//   CheungKong   footprint 1.85 x 1.85, beacon top ~3.20
// Muzzle / beam-origin heights are exported from effects.js
// (LASER_HEAD_Y) or kept as the constants below so mesh and effects
// can never drift apart again.
const FREEZE_CRYSTAL_Y = 1.22;
const REPEL_HEAD_Y = 1.18;
const LASER_BARREL_Z = 0.42; // barrel centre ahead of turret centre

// ==================== SHARED GEOMETRIES & MATERIALS ====================
// Every structure is built from these shared unit geometries, scaled
// per mesh, plus a few profile geometries (cooling tower, dishes,
// crystal, roof prism). NOTE: game.js animates construction via
// mesh.scale 0.01 -> 1, so structures are sized by geometry, never by
// group.scale. Shared materials are static (never animated per
// instance); the few animated accents (beacons, cores, mast lights)
// get a fresh material per structure so their blink phase can differ.
function prismGeometry(w, h, d) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(0, h);
  shape.lineTo(w / 2, 0);
  shape.lineTo(-w / 2, 0);
  const geom = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geom.translate(0, 0, -d / 2);
  return geom;
}

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 16), // unit dia, unit height
  cyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  sphere: new THREE.SphereGeometry(0.5, 12, 10), // unit dia
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  // Sea-tower floating platform: dia 1.70 deck on a tapered hull.
  platform: new THREE.CylinderGeometry(0.85, 0.78, 0.20, 20),
  platformDeck: new THREE.CylinderGeometry(0.78, 0.78, 0.06, 20),
  hullTaper: new THREE.CylinderGeometry(0.60, 0.38, 0.26, 14),
  rim: new THREE.TorusGeometry(0.85, 0.025, 6, 36),
  // Laser turret
  laserBarrel: new THREE.CylinderGeometry(0.045, 0.055, 0.55, 8),
  // Freeze crystal cluster
  freezeCrystal: new THREE.OctahedronGeometry(0.40),
  freezeShard: new THREE.OctahedronGeometry(0.16),
  freezeRing: new THREE.TorusGeometry(0.58, 0.025, 6, 36),
  freezeHalo: new THREE.TorusGeometry(0.68, 0.018, 6, 36),
  // Repel dish (open cone, dia 1.24) + pedestal rings
  repelDish: new THREE.CylinderGeometry(0.62, 0.12, 0.28, 24, 1, true),
  repelRing: new THREE.TorusGeometry(1, 0.022, 6, 40),
  // Nuclear cooling tower lathe: base r 0.52, waist r 0.38, top r 0.40,
  // height 1.85 — the hyperboloid silhouette is the recognisable part.
  nukeTower: (() => {
    const pts = [
      new THREE.Vector2(0.52, 0), new THREE.Vector2(0.44, 0.55),
      new THREE.Vector2(0.38, 1.15), new THREE.Vector2(0.40, 1.85)
    ];
    return new THREE.LatheGeometry(pts, 24);
  })(),
  nukeRim: new THREE.TorusGeometry(0.40, 0.03, 6, 28),
  nukeTopDisc: new THREE.CircleGeometry(0.38, 24),
  nukeGlow: new THREE.TorusGeometry(0.54, 0.02, 6, 32),
  dome: new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
  uniRoof: prismGeometry(1.80, 0.34, 1.12),
  clockFace: new THREE.CircleGeometry(0.13, 16),
  crownRing: new THREE.TorusGeometry(0.48, 0.025, 6, 32),
  // Research radio dish (lathe, dia 0.96)
  researchDish: (() => {
    const pts = [
      new THREE.Vector2(0.05, -0.07), new THREE.Vector2(0.20, -0.045),
      new THREE.Vector2(0.34, 0.02), new THREE.Vector2(0.48, 0.12)
    ];
    return new THREE.LatheGeometry(pts, 24);
  })()
};
const unitCylinderGeom = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const repelPulseGeom = new THREE.TorusGeometry(0.3, 0.035, 8, 32);
// Thin flat ring (0.992-1.0 of unit radius) scaled to the repel range:
// the visible boundary of the deflection zone, drawn on the water. Its
// outer edge is EXACTLY the gameplay range; band is 0.36 u at range 45.
const repelRangeGeom = new THREE.RingGeometry(0.992, 1.0, 96);
export const sharedTowerGeoms = new Set([...Object.values(G), unitCylinderGeom, repelPulseGeom, repelRangeGeom]);

const M = {
  hullDark: new THREE.MeshStandardMaterial({ color: 0x2b343a, roughness: 0.65, metalness: 0.35 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x5d6d75, roughness: 0.45, metalness: 0.6 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x39444b, roughness: 0.55, metalness: 0.55 }),
  steelLight: new THREE.MeshStandardMaterial({ color: 0x8b9aa2, roughness: 0.45, metalness: 0.6 }),
  deckGrey: new THREE.MeshStandardMaterial({ color: 0x46525a, roughness: 0.7, metalness: 0.35 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0x8a949a, roughness: 0.9, metalness: 0.05 }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x5f6a70, roughness: 0.9, metalness: 0.05 }),
  brick: new THREE.MeshStandardMaterial({ color: 0x7d5a4e, roughness: 0.9, metalness: 0.02 }),
  roofBrown: new THREE.MeshStandardMaterial({ color: 0x54403a, roughness: 0.9, metalness: 0.02 }),
  pale: new THREE.MeshStandardMaterial({ color: 0xaeb8bc, roughness: 0.7, metalness: 0.1 }),
  nukeWall: new THREE.MeshStandardMaterial({ color: 0x9aa7ad, roughness: 0.8, metalness: 0.1, side: THREE.DoubleSide }),
  nukeDark: new THREE.MeshStandardMaterial({ color: 0x141c22, roughness: 0.95, metalness: 0.05, side: THREE.DoubleSide }),
  gold: new THREE.MeshStandardMaterial({ color: 0xb08d3e, roughness: 0.4, metalness: 0.8 }),
  teal: new THREE.MeshStandardMaterial({ color: 0x2e6f66, roughness: 0.55, metalness: 0.35 }),
  hallGreen: new THREE.MeshStandardMaterial({ color: 0x4c6b52, roughness: 0.75, metalness: 0.1 }),
  hallGreen2: new THREE.MeshStandardMaterial({ color: 0x5d7d5f, roughness: 0.75, metalness: 0.1 }),
  labGrey: new THREE.MeshStandardMaterial({ color: 0x707e88, roughness: 0.65, metalness: 0.3 }),
  stackRed: new THREE.MeshStandardMaterial({ color: 0x9c4a42, roughness: 0.8, metalness: 0.05 }),
  // Lit windows: warm, modest emissive — night-lights.js boosts these
  // at night; by day they must not turn the building into a lamp.
  windowWarm: new THREE.MeshStandardMaterial({ color: 0xd8c49a, emissive: 0xffc978, emissiveIntensity: 0.45, roughness: 0.4 }),
  glassCyan: new THREE.MeshStandardMaterial({ color: 0x3d6b7a, emissive: 0x2e7d99, emissiveIntensity: 0.35, transparent: true, opacity: 0.85, roughness: 0.25, metalness: 0.4 }),
  accentLaser: new THREE.MeshStandardMaterial({ color: 0x2e7d99, emissive: 0x2e9dc4, emissiveIntensity: 0.55, roughness: 0.4, metalness: 0.5 }),
  accentFreeze: new THREE.MeshStandardMaterial({ color: 0x6fa8bf, emissive: 0x4f9dc4, emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.3 }),
  accentRepel: new THREE.MeshStandardMaterial({ color: 0xa85f33, emissive: 0xc46a24, emissiveIntensity: 0.5, roughness: 0.45, metalness: 0.5 }),
  accentUni: new THREE.MeshStandardMaterial({ color: 0x5e4a7d, roughness: 0.7, metalness: 0.1 }),
  dishPale: new THREE.MeshStandardMaterial({ color: 0xaeb8bc, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }),
  clockFace: new THREE.MeshStandardMaterial({ color: 0xe8ddc4, emissive: 0xffe9b0, emissiveIntensity: 0.4, roughness: 0.5 })
};
export const sharedTowerMats = new Set(Object.values(M));

function emissiveMat(color, intensity = 1.2) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4 });
}

// Small builders over the shared unit geometries. Sizes are full
// extents (width/height/depth or diameter), positions are centres.
function addBox(parent, mat, w, h, d, x, y, z) {
  const m = new THREE.Mesh(G.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function addCyl(parent, mat, dia, h, x, y, z) {
  const m = new THREE.Mesh(G.cyl, mat);
  m.scale.set(dia, h, dia);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function addSphere(parent, mat, dia, x, y, z) {
  const m = new THREE.Mesh(G.sphere, mat);
  m.scale.setScalar(dia);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function addTorusFlat(parent, mat, geom, x, y, z) {
  const m = new THREE.Mesh(geom, mat);
  m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

// Lit-window texture for the CheungKong tower: one shared texture,
// used as both map and emissiveMap so windows glow at dusk. The base
// emissive is deliberately low (0.35): the tower is dark glass with
// lit windows, not a glowing slab; night-lights boosts it after dark.
function createTowerWindowTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b2833';
  ctx.fillRect(0, 0, w, h);
  const cols = 8;
  const rows = 20;
  const cw = w / cols;
  const ch = h / rows;
  const lit = ['#ffca7a', '#ffe9b0', '#9fd8ff', '#fff3c4'];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 3;
      const y = r * ch + 3;
      if (Math.random() < 0.55) {
        ctx.fillStyle = lit[Math.floor(Math.random() * lit.length)];
        ctx.globalAlpha = 0.7 + Math.random() * 0.3;
      } else {
        ctx.fillStyle = '#0d151d';
        ctx.globalAlpha = 1;
      }
      ctx.fillRect(x, y, cw - 6, ch - 6);
    }
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const towerWindowTex = createTowerWindowTexture();
const towerWindowMat = new THREE.MeshStandardMaterial({
  map: towerWindowTex, emissiveMap: towerWindowTex, emissive: 0xffffff,
  emissiveIntensity: 0.35, roughness: 0.4, metalness: 0.5
});
sharedTowerMats.add(towerWindowMat);

// Compact floating platform shared by the three sea towers: dia 1.70
// deck (config footprint dia 1.6, +6%), tapered hull below the
// waterline, one thin accent rim — no octagon slab.
function makeSeaPlatform(accentMat) {
  const group = new THREE.Group();
  const hull = new THREE.Mesh(G.hullTaper, M.hullDark);
  hull.position.y = -0.10; // spans -0.23..0.03, below the waterline
  group.add(hull);
  const platform = new THREE.Mesh(G.platform, M.steelDark);
  platform.position.y = 0.04; // spans -0.06..0.14
  group.add(platform);
  const deck = new THREE.Mesh(G.platformDeck, M.deckGrey);
  deck.position.y = 0.17; // top at 0.20
  group.add(deck);
  addTorusFlat(group, accentMat, G.rim, 0, 0.14, 0);
  return group;
}

// ==================== TOWER MESHES ====================
export function createTowerMesh(type) {
  const group = new THREE.Group();
  group.name = `structure-${type}`;

  if (type === 'LaserTower') {
    group.add(makeSeaPlatform(M.accentLaser));
    // Stern cabin with a lit window band, behind the pedestal.
    addBox(group, M.steel, 0.62, 0.42, 0.36, 0, 0.41, -0.52);
    addBox(group, M.windowWarm, 0.54, 0.10, 0.02, 0, 0.48, -0.33);
    // Short stern mast + blinking light (animated material).
    addCyl(group, M.steelLight, 0.05, 0.90, -0.60, 0.65, -0.42);
    const mastLight = addSphere(group, emissiveMat(0xff5252, 1.8), 0.08, -0.60, 1.12, -0.42);
    group.userData.mastLight = mastLight;
    // Pedestal + collar the turret yoke stands on.
    addCyl(group, M.steelDark, 0.72, 0.62, 0, 0.51, 0); // top 0.82
    addCyl(group, M.accentLaser, 0.80, 0.07, 0, 0.855, 0);
    addBox(group, M.steelDark, 0.08, 0.36, 0.40, -0.27, 1.04, 0);
    addBox(group, M.steelDark, 0.08, 0.36, 0.40, 0.27, 1.04, 0);
    // Rotating turret head, 0.45 wide; centre y = LASER_HEAD_Y (1.28).
    const head = new THREE.Group();
    head.position.y = 1.28;
    addBox(head, M.steel, 0.45, 0.36, 0.55, 0, 0, 0);
    addBox(head, M.steelDark, 0.30, 0.10, 0.34, 0, 0.23, -0.06); // sight housing
    const core = addSphere(head, emissiveMat(0xffd54f, 1.5), 0.17, 0, 0.02, 0.27);
    const barrels = [];
    for (const sx of [-0.12, 0.12]) {
      const barrel = new THREE.Mesh(G.laserBarrel, M.accentLaser);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(sx, 0.03, LASER_BARREL_Z); // tip 0.695 ahead
      head.add(barrel);
      barrels.push(barrel);
    }
    // Spinning radar bar + blinking beacon; beacon top ~1.83.
    const radar = new THREE.Group();
    radar.position.y = 0.34;
    addBox(radar, M.steelLight, 0.52, 0.04, 0.10, 0, 0, 0);
    addBox(radar, M.steelDark, 0.05, 0.14, 0.05, 0, 0.08, 0);
    head.add(radar);
    const beacon = addSphere(head, emissiveMat(0xff5252, 1.8), 0.09, 0, 0.50, 0);
    group.add(head);
    group.userData.turret = head;
    group.userData.barrels = barrels;
    group.userData.recoil = 0;
    group.userData.radar = radar;
    group.userData.beacon = beacon;
    group.userData.core = core;
    group.userData.centerOffset = new THREE.Vector3(0, 0.9, 0);
  } else if (type === 'FreezeTower') {
    group.add(makeSeaPlatform(M.accentFreeze));
    addCyl(group, M.steelDark, 0.92, 0.38, 0, 0.39, 0); // pedestal, top 0.58
    addTorusFlat(group, M.accentFreeze, G.freezeRing, 0, 0.60, 0)
      .scale.setScalar(0.80); // collar ring r 0.46
    // Three ice spikes on the deck — the frozen-platform read.
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const spike = new THREE.Mesh(G.cone, M.accentFreeze);
      spike.scale.set(0.18, 0.55, 0.18);
      spike.position.set(Math.cos(a) * 0.58, 0.47, Math.sin(a) * 0.58);
      spike.rotation.z = -Math.cos(a) * 0.18;
      spike.rotation.x = Math.sin(a) * 0.18;
      group.add(spike);
    }
    // Spinning crystal cluster; centre y = FREEZE_CRYSTAL_Y, tip ~1.80.
    const frostMat = new THREE.MeshStandardMaterial({
      color: 0x7fb8cc, emissive: 0x3d8fb5, emissiveIntensity: 0.55,
      roughness: 0.2, metalness: 0.25
    });
    const crystal = new THREE.Group();
    crystal.position.y = FREEZE_CRYSTAL_Y;
    const main = new THREE.Mesh(G.freezeCrystal, frostMat);
    main.scale.set(1, 1.45, 1); // spans 0.64..1.80
    crystal.add(main);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const shard = new THREE.Mesh(G.freezeShard, frostMat);
      shard.scale.set(1, 1.5, 1);
      shard.position.set(Math.cos(a) * 0.38, i % 2 === 0 ? 0.16 : -0.16, Math.sin(a) * 0.38);
      shard.rotation.set(i * 0.7, a, 0.4);
      crystal.add(shard);
    }
    group.add(crystal);
    // Two thin orbiting rings, inside the platform footprint.
    const iceRing = new THREE.Group();
    iceRing.position.y = FREEZE_CRYSTAL_Y;
    const ring = new THREE.Mesh(G.freezeRing, M.accentFreeze);
    ring.rotation.x = Math.PI / 2;
    iceRing.add(ring);
    const halo = new THREE.Mesh(G.freezeHalo, M.accentFreeze);
    halo.rotation.x = Math.PI / 2 + 0.55;
    iceRing.add(halo);
    group.add(iceRing);
    group.userData.body = crystal;
    group.userData.iceRing = iceRing;
    group.userData.frostMat = frostMat;
    group.userData.centerOffset = new THREE.Vector3(0, 0.95, 0);
  } else if (type === 'RepelTower') {
    group.add(makeSeaPlatform(M.accentRepel));
    addCyl(group, M.steelDark, 0.80, 0.55, 0, 0.475, 0); // pedestal, top 0.75
    addBox(group, M.steel, 0.44, 0.30, 0.34, 0.42, 0.35, -0.42); // equipment cabinet
    addBox(group, M.windowWarm, 0.36, 0.08, 0.02, 0.42, 0.42, -0.24);
    // Side mast + blinking light; mast top ~1.78 is the silhouette peak.
    addCyl(group, M.steelLight, 0.05, 1.55, -0.58, 0.98, -0.40);
    const antennaLight = addSphere(group, emissiveMat(0xff8a3d, 1.8), 0.09, -0.58, 1.78, -0.40);
    group.userData.antennaLight = antennaLight;
    // Rotating dish head; centre y = REPEL_HEAD_Y, dish dia 1.24.
    const head = new THREE.Group();
    head.position.y = REPEL_HEAD_Y;
    const dish = new THREE.Mesh(G.repelDish, new THREE.MeshStandardMaterial({
      color: 0xb59a6b, emissive: 0x8a5a1e, emissiveIntensity: 0.25,
      metalness: 0.6, roughness: 0.4, side: THREE.DoubleSide
    }));
    dish.rotation.x = Math.PI / 3.0;
    head.add(dish);
    const orb = addSphere(head, emissiveMat(0xff7a2e, 1.5), 0.28, 0, 0.10, 0.10);
    const feed = addCyl(head, M.steelLight, 0.035, 0.42, 0, 0.24, 0.22);
    feed.rotation.x = Math.PI / 3.0;
    group.add(head);
    group.userData.atField = head;
    group.userData.dishCore = orb;
    // Two thin field rings around the pedestal.
    const rings = [];
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(G.repelRing, M.accentRepel);
      r.scale.setScalar(i === 0 ? 0.52 : 0.64);
      r.position.y = 0.55 + i * 0.32;
      r.rotation.x = Math.PI / 2 + (i === 0 ? 0.12 : -0.18);
      group.add(r);
      rings.push(r);
    }
    group.userData.rings = rings;
    group.userData.centerOffset = new THREE.Vector3(0, 0.9, 0);
    // Deflection-zone boundary on the water: outer edge exactly at the
    // tower's gameplay range (scaled in updateTowers, so the CheungKong
    // +10 boost shows). Thin ring, no filled disc.
    const rangeRing = new THREE.Mesh(
      repelRangeGeom,
      new THREE.MeshBasicMaterial({ color: 0xff8a3d, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })
    );
    rangeRing.name = 'repelRangeRing';
    rangeRing.userData.excludeFromBounds = true; // UI ring at gameplay range, not structure geometry
    rangeRing.rotation.x = -Math.PI / 2;
    rangeRing.position.y = 0.06;
    rangeRing.renderOrder = 3;
    group.add(rangeRing);
    group.userData.repelRangeRing = rangeRing;
  }

  group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  return group;
}

// ==================== BUILDING MESHES ====================
export function createBuildingMesh(type) {
  const group = new THREE.Group();
  group.name = `structure-${type}`;

  if (type === 'PowerPlant') {
    // Two turbine halls + banded stack. Footprint 1.91 x 1.66 (config
    // dia 2.0), stack top ~2.0. No plinth slab.
    addBox(group, M.hallGreen, 1.55, 0.72, 1.05, -0.18, 0.36, -0.25);
    addBox(group, M.steelDark, 1.62, 0.07, 1.12, -0.18, 0.755, -0.25);
    addBox(group, M.hallGreen2, 0.95, 0.55, 0.80, 0.48, 0.275, 0.48);
    addBox(group, M.steelDark, 1.00, 0.06, 0.85, 0.48, 0.58, 0.48);
    addBox(group, M.windowWarm, 1.30, 0.10, 0.02, -0.18, 0.52, 0.285);
    addBox(group, M.windowWarm, 1.30, 0.10, 0.02, -0.18, 0.28, 0.285);
    addBox(group, M.windowWarm, 0.72, 0.09, 0.02, 0.48, 0.38, 0.89);
    // Roof pipe run + vents.
    const pipe = addCyl(group, M.steelLight, 0.14, 1.10, -0.30, 0.86, -0.45);
    pipe.rotation.z = Math.PI / 2;
    addBox(group, M.steelDark, 0.22, 0.16, 0.22, 0.25, 0.87, -0.10);
    // Three short chimneys on the main hall roof, tops ~1.60.
    const chimneyXZ = [[-0.72, -0.55], [-0.18, -0.55], [0.36, -0.55]];
    for (const [x, z] of chimneyXZ) addCyl(group, M.concreteDark, 0.20, 0.82, x, 1.19, z);
    // Tall banded stack beside the halls, top 1.95 + beacon.
    addCyl(group, M.stackRed, 0.26, 1.95, 0.72, 0.975, -0.58);
    addCyl(group, M.pale, 0.28, 0.18, 0.72, 1.55, -0.58);
    addCyl(group, M.pale, 0.28, 0.18, 0.72, 1.85, -0.58);
    const beacons = [addSphere(group, emissiveMat(0xff5252, 1.8), 0.09, 0.72, 2.00, -0.58)];
    group.userData.beacons = beacons;
    group.userData.smokePositions = [
      ...chimneyXZ.map(([x, z]) => new THREE.Vector3(x, 1.62, z)),
      new THREE.Vector3(0.72, 1.98, -0.58)
    ];
    group.userData.hasSmoke = true;
    group.userData.centerOffset = new THREE.Vector3(0, 0.95, 0);
  } else if (type === 'NuclearPlant') {
    // Twin hyperboloid cooling towers (1.88 tall) + reactor hall with
    // dome. Footprint 2.28 x 1.76 (config dia 2.4).
    const glowRings = [];
    for (const sx of [-0.62, 0.62]) {
      const tower = new THREE.Mesh(G.nukeTower, M.nukeWall);
      tower.position.set(sx, 0.03, -0.28); // top 1.88
      group.add(tower);
      addTorusFlat(group, M.steelLight, G.nukeRim, sx, 1.88, -0.28);
      const topDisc = new THREE.Mesh(G.nukeTopDisc, M.nukeDark);
      topDisc.rotation.x = -Math.PI / 2;
      topDisc.position.set(sx, 1.86, -0.28);
      group.add(topDisc);
      const glow = new THREE.Mesh(G.nukeGlow, new THREE.MeshBasicMaterial({
        color: 0x2ee6a8, transparent: true, opacity: 0.35, depthWrite: false
      }));
      glow.rotation.x = Math.PI / 2;
      glow.position.set(sx, 0.07, -0.28);
      group.add(glow);
      glowRings.push(glow);
    }
    group.userData.glowRings = glowRings;
    addBox(group, M.labGrey, 1.05, 0.62, 0.75, 0, 0.31, 0.58);
    addBox(group, M.windowWarm, 0.85, 0.09, 0.02, 0, 0.42, 0.965);
    const dome = new THREE.Mesh(G.dome, M.teal);
    dome.scale.setScalar(0.68); // dia 0.68, top ~0.96
    dome.position.set(0, 0.62, 0.58);
    group.add(dome);
    addCyl(group, M.steelLight, 0.06, 0.30, 0, 1.05, 0.58);
    group.userData.smokePositions = [
      new THREE.Vector3(-0.62, 1.92, -0.28),
      new THREE.Vector3(0.62, 1.92, -0.28)
    ];
    group.userData.hasSmoke = true;
    group.userData.smokeChance = 0.8;
    group.userData.centerOffset = new THREE.Vector3(0, 0.95, 0);
  } else if (type === 'University') {
    // Brick hall, pitched roof, portico, clock tower + spire.
    // Footprint 1.82 x 1.46 (config dia 2.0), spire top ~2.14.
    addBox(group, M.brick, 1.70, 0.78, 1.05, -0.08, 0.39, -0.18);
    const roof = new THREE.Mesh(G.uniRoof, M.roofBrown);
    roof.position.set(-0.08, 0.78, -0.18); // ridge top 1.12
    group.add(roof);
    addBox(group, M.windowWarm, 1.40, 0.11, 0.02, -0.18, 0.56, 0.355);
    addBox(group, M.windowWarm, 1.40, 0.11, 0.02, -0.18, 0.30, 0.355);
    // Portico: 4 columns, pediment, steps.
    for (let i = 0; i < 4; i++) {
      addCyl(group, M.pale, 0.09, 0.62, -0.52 + i * 0.30, 0.31, 0.48);
    }
    addBox(group, M.pale, 1.15, 0.10, 0.28, -0.07, 0.68, 0.48);
    addBox(group, M.concrete, 1.20, 0.07, 0.34, -0.07, 0.035, 0.55);
    // Clock tower at the front-right corner + spire.
    addBox(group, M.brick, 0.42, 1.55, 0.42, 0.68, 0.775, 0.42);
    addBox(group, M.accentUni, 0.46, 0.08, 0.46, 0.68, 1.58, 0.42);
    const faceFront = new THREE.Mesh(G.clockFace, M.clockFace);
    faceFront.position.set(0.68, 1.32, 0.635);
    group.add(faceFront);
    const faceSide = new THREE.Mesh(G.clockFace, M.clockFace);
    faceSide.position.set(0.895, 1.32, 0.42);
    faceSide.rotation.y = Math.PI / 2;
    group.add(faceSide);
    const spire = new THREE.Mesh(G.cone, M.roofBrown);
    spire.scale.set(0.60, 0.52, 0.60);
    spire.position.set(0.68, 1.88, 0.42); // top 2.14
    group.add(spire);
    addSphere(group, M.gold, 0.07, 0.68, 2.16, 0.42);
    // Two small flags on the roof ridge.
    const flags = [];
    const flagMats = [M.accentUni, M.gold];
    for (let i = 0; i < 2; i++) {
      const px = i === 0 ? -0.62 : 0.18;
      addCyl(group, M.steelLight, 0.035, 0.42, px, 1.28, -0.18);
      const flag = addBox(group, flagMats[i], 0.22, 0.13, 0.015, px + 0.12, 1.42, -0.18);
      flags.push(flag);
    }
    group.userData.flags = flags;
    group.userData.centerOffset = new THREE.Vector3(0, 1.0, 0);
  } else if (type === 'ResearchCenter') {
    // Lab block, glass atrium, rotating radio dish (dia 0.96), mast.
    // Footprint 1.81 x 1.58 (config dia 2.0), mast top ~1.94.
    addBox(group, M.labGrey, 1.55, 0.80, 1.25, -0.10, 0.40, -0.15);
    addBox(group, M.steelDark, 1.62, 0.06, 1.32, -0.10, 0.83, -0.15);
    addBox(group, M.glassCyan, 0.85, 0.58, 0.30, -0.10, 0.32, 0.62);
    addBox(group, M.windowWarm, 1.30, 0.09, 0.02, -0.10, 0.62, 0.485);
    addBox(group, M.labGrey, 0.75, 0.42, 0.70, -0.42, 1.07, -0.35);
    addBox(group, M.steelDark, 0.20, 0.14, 0.20, 0.28, 0.93, -0.55); // roof vent
    // Rotating dish on the roof.
    addCyl(group, M.steelLight, 0.10, 0.28, 0.42, 0.99, 0.28);
    const dishGroup = new THREE.Group();
    dishGroup.position.set(0.42, 1.14, 0.28);
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.x = 0.6;
    dishGroup.add(tiltGroup);
    tiltGroup.add(new THREE.Mesh(G.researchDish, M.dishPale));
    addCyl(tiltGroup, M.steelLight, 0.03, 0.24, 0, 0.12, 0);
    group.add(dishGroup);
    group.userData.dish = dishGroup;
    // Antenna mast + blinking light.
    addCyl(group, M.steelLight, 0.05, 1.05, 0.72, 1.38, -0.62); // top 1.90
    const antennaLight = addSphere(group, emissiveMat(0xff5252, 1.8), 0.09, 0.72, 1.94, -0.62);
    group.userData.antennaLight = antennaLight;
    group.userData.centerOffset = new THREE.Vector3(0, 0.95, 0);
  } else if (type === 'CheungKong') {
    // Stepped dark-glass HQ, lit windows, gold crown. Footprint
    // 1.85 x 1.85 (config dia 2.4), beacon top ~3.20.
    addBox(group, M.steelDark, 1.85, 0.28, 1.85, 0, 0.14, 0); // podium
    addBox(group, M.gold, 0.80, 0.06, 0.42, 0, 0.32, 0.98); // entrance canopy
    const sections = [
      { h: 0.72, w: 1.35 }, { h: 0.68, w: 1.18 },
      { h: 0.64, w: 1.00 }, { h: 0.56, w: 0.82 }
    ];
    let y = 0.28;
    for (const sec of sections) {
      addBox(group, towerWindowMat, sec.w, sec.h, sec.w, 0, y + sec.h / 2, 0);
      y += sec.h;
      addBox(group, M.steelLight, sec.w + 0.05, 0.045, sec.w + 0.05, 0, y, 0); // setback ledge
    }
    // y = 2.88 at the top section roof.
    addBox(group, M.steelDark, 0.88, 0.12, 0.88, 0, 2.94, 0); // crown
    const crownRing = new THREE.Mesh(
      G.crownRing,
      new THREE.MeshBasicMaterial({ color: 0xd8b45e, transparent: true, opacity: 0.75 })
    );
    crownRing.rotation.x = Math.PI / 2;
    crownRing.position.y = 3.02;
    group.add(crownRing);
    addCyl(group, M.steelLight, 0.035, 0.16, 0, 3.08, 0);
    const beacon = addSphere(group, emissiveMat(0xff5252, 1.8), 0.08, 0, 3.16, 0);
    group.userData.beacon = beacon;
    group.userData.centerOffset = new THREE.Vector3(0, 1.55, 0);
  }

  group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  return group;
}

// ==================== COMBAT ====================
// ROUND 6 — wall-clock game step for laser cooldowns, same rule as
// enemies.js gameStep (see there for the full reasoning): game.js's dt is
// clamped to 0.05 s/frame, so in a throttled tab cooldowns would run on
// clamped time while storms (now wall-paced) cross in real seconds — the
// laser would fire fewer shots per pass than at full rate. Engages only
// below ~17 fps (wall gap > 0.06 s); at 60 fps returns dt unchanged.
//
// ROUND 7 — the recovery cap is now 5.0 s, not 1.0 s, and updateTowers
// fires CATCH-UP shots (see below). The 1.0 s cap was the throttled-tab
// DPS collapse: at the verification browser's ~2 s/frame the year timer
// advances 2 wall-seconds per frame while the cooldown only ever
// recovered 1.0, AND the loop fired at most once per frame — so the
// laser managed 1 shot per 2 wall-seconds (0.5 shots per game-second)
// against 2 shots per game-second at full rate, i.e. a quarter of its
// full-rate shots-per-year. Sim (/tmp/r7-sim.mjs, throttled mode):
// 1 laser, before fix — 42 beams in the whole game, 5 kills, game over
// year 6, reproducing the live year 6-7 collapses exactly; after fix —
// 677 beams, 37 kills, game over year 15. The > 5 s re-anchor above is
// the real hitch guard, so the 1.0 cap only ever discarded real time in
// a sustained slow tab. At full rate nothing changes: sdt is dt, the
// catch-up loop fires exactly one shot, and the cap never engages.
let _lastTowerWall = -1;
function towerStep(dt) {
  const now = performance.now();
  let wdt = -1;
  if (_lastTowerWall >= 0) wdt = (now - _lastTowerWall) / 1000;
  _lastTowerWall = now;
  if (wdt < 0 || wdt > 5) return dt; // first frame / after pause: no catch-up
  if (wdt <= 0.06) return dt; // full-rate tab: use the game's dt exactly
  return Math.min(wdt * (state.timeScale || 1), 5.0); // throttled: recover real time
}

// Distance from a point (px, pz) to the segment (x1,z1)->(x2,z2).
// ROUND 10 — same shape as enemies.js segDistToOrigin (which tests a
// movement segment against the 12-unit HK circle), but against an
// arbitrary tower position: used by acquireLaserTarget below.
function segDistToPoint(x1, z1, x2, z2, px, pz) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (pz - z1) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cz = z1 + t * dz;
  return Math.hypot(cx - px, cz - pz);
}

// Weakest storm in range — the round-6 targeting rule (see updateTowers).
// Factored out so the round-7 catch-up burst can re-acquire after a
// mid-burst kill instead of firing at a corpse.
//
// ROUND 10 — SEGMENT ACQUISITION (the round-9 "Laser kills 0" root
// cause): the range test used to look ONLY at the storm's frame-end
// position. In a throttled tab a storm moves ~108 world units per frame
// (2 s/frame x 27 u/s x 2x) while the laser's range circle is 135 units
// across, so a storm can jump clean over the circle between sampled
// positions and the laser never acquires it at all — no shots, no kills,
// even while beams visibly hit the storms that DID get sampled. The
// round-9 live game (1 laser on the south sea, 9 min at 2x, Year 20)
// is exactly this: the increment path (damageEnemy -> state.laserKills),
// the catch-up burst (fireLaser per shot) and the HUD change-check were
// all verified intact, and the faithful node sim (/tmp/r10-sim.mjs)
// shows a 1-laser build SHOULD kill ~1-3 storms/year in years 1-5 at a
// good south-sea / SE-lane spot — but at a bad south-sea spot (e.g.
// SW (-100,110)) and ~3 s/frame the same sim gives 0 kills in all 5
// seeds (only ~6 beams in the whole game: the laser almost never had a
// sampled target in range). So the counter was faithful; the laser was
// starved of engagements by point sampling. The fix tests the storm's
// whole movement segment (prevX/prevZ -> x/z, written by updateEnemies
// every frame) against the range circle, exactly like the round-7
// throughHK segment guard tests a segment against HK. A storm counts as
// in range if its segment came within range during the frame, even if
// neither endpoint was sampled inside it. At full rate the segment is
// ~0.45 units, so this is a no-op there (sim: full-rate kills unchanged,
// e.g. SE lane 64 -> 62, south (0,60) 84 -> 85 over 5 seeds); in a
// throttled tab it restores engagement — sim (/tmp/r10-sim-grid1.mjs):
// SW (-100,110) at 3 s/frame goes 0 -> 8-13 kills/game with 2-4 kills
// in years 1-3 every seed, and the SE lane (55,55) gives 3-8 kills in
// years 1-3 at 2/3/4 s/frame. KNOWN COST, accepted: the burst loop is
// untouched, so a segment-acquired storm can still eat the frame's full
// catch-up/alpha burst (up to 10 shots) for a crossing that only
// clipped the circle — throttled kills/year run above full-rate (SE
// lane ~2.5/yr vs ~1.6/yr). A dwell-capped burst was tried and REJECTED:
// it halves full-rate kills (SE 64 -> 21, south 84 -> 39), i.e. it
// removes the shipped idle-backlog alpha burst the round-6/7 balance
// validation rests on. The throttled game is already far easier than
// full-rate for a separate reason (updateYears spawns at most 1 storm
// per frame, so throttled years contain ~40% fewer storms — also why
// round-9 HSI ballooned to ~20k and the game was won trivially); that
// spawn under-count is out of scope for this round and is flagged for
// the parent, not fixed here. fireLaser still aims at the storm's
// CURRENT position, so a segment-acquired storm that has already left
// the circle draws a longer-than-range beam for that frame — it was in
// range during the frame, and the shot is owed.
function acquireLaserTarget(t) {
  let best = null;
  let lowHp = Infinity;
  const rangeSq = t.range * t.range;
  for (const e of enemies) {
    if (!e.alive) continue;
    const dx = e.x - t.wx;
    const dz = e.z - t.wz;
    let inRange = dx * dx + dz * dz < rangeSq;
    if (!inRange) {
      const px = e.prevX ?? e.x;
      const pz = e.prevZ ?? e.z;
      inRange = segDistToPoint(px, pz, e.x, e.z, t.wx, t.wz) < t.range;
    }
    if (inRange && e.hp < lowHp) {
      lowHp = e.hp;
      best = e;
    }
  }
  return best;
}

function fireLaser(tower) {
  const target = tower.target;
  if (!target || !target.alive) return;
  // Aim into the cloud mass (laserAimY), not at the group's sea-level
  // origin. Muzzle at the turret head height (LASER_HEAD_Y = 1.28);
  // barrel tip 0.70 ahead of the head centre.
  const ty = laserAimY(target);
  _dir.set(target.x - tower.wx, ty - LASER_HEAD_Y, target.z - tower.wz);
  const muzzle = _v1.copy(_dir).normalize().multiplyScalar(0.70);
  const mx = tower.wx + muzzle.x;
  const my = LASER_HEAD_Y + muzzle.y;
  const mz = tower.wz + muzzle.z;
  spawnLaserBeam(mx, my, mz, target.x, ty, target.z, 0xffeb3b);
  spawnLaserMuzzle(tower, target);
  playLaserSound();
  if (tower.mesh.userData.barrels) {
    tower.mesh.userData.recoil = 1;
  }
  const cfg = getStructConfig('LaserTower');
  let dmg = cfg.damage;
  if (state.universityCount > 0) dmg += state.universityCount * 5;
  if (state.researchCenterCount > 0) dmg += state.researchCenterCount * 3;
  damageEnemy(target, dmg);
  // Bright impact, visible at a 120-unit camera: big amber flash + white
  // core + expanding ring (depthTest false, so it reads inside the cloud)
  // + sparks, and smoke puffs at the hit point in the cloud mass.
  spawnLaserImpact(target.x, ty, target.z, tower.wx, tower.wz);
  spawnSmoke(target.x, ty, target.z, 4);
}

export function updateTowers(dt) {
  // ROUND 6: sdt is the wall-clock game step (same rule as enemies.js
  // gameStep — see there): laser cooldowns must keep up with wall-paced
  // storm movement, or a throttled tab fires fewer shots per storm pass
  // than a full-rate one. Only the cooldown uses it; animations keep dt.
  const sdt = towerStep(dt);
  for (const t of towers) {
    // Floating bob on the harbour swell
    if (!t.constructing) {
      t.mesh.position.y = 0.05 + Math.sin(state.gameTime * 1.2 + t.wx * 2.1 + t.wz * 1.7) * 0.045;
    }
    // Mast light blink (Laser Tower hull)
    if (t.mesh.userData.mastLight) {
      t.mesh.userData.mastLight.material.emissiveIntensity = 1.4 + Math.sin(state.gameTime * 6 + t.wx * 3.1) * 1.3;
    }
    // Laser hero animation: spinning radar, blinking beacon, pulsing core
    if (t.mesh.userData.radar) t.mesh.userData.radar.rotation.y += dt * 3.5;
    if (t.mesh.userData.beacon) {
      t.mesh.userData.beacon.material.emissiveIntensity = 1.2 + Math.sin(state.gameTime * 5 + t.wx) * 1.1;
    }
    if (t.mesh.userData.core) {
      const p = 1 + Math.sin(state.gameTime * 6) * 0.15;
      t.mesh.userData.core.scale.setScalar(p);
    }
    if (!t.online) continue;
    t.cooldown -= sdt;

    // ROUND 6 TARGETING — lasers shoot the WEAKEST storm in range, not
    // the nearest. Nearest-targeting retargets onto every new arrival (a
    // fresh storm is always nearer than the one under fire), so 50 DPS
    // spread over ~7-11 storms at once and nothing ever died (live:
    // 0/97 kills; instrumented year-1: one laser dealt 175/150/75 damage
    // to three storms and killed none). Weakest-first focuses fire until
    // the target dies or leaves range, so a single laser kills the small
    // storms and a 4-laser build kills a majority early (sim-validated,
    // /tmp/r6-sim.mjs: 1 laser ~15%, 4 lasers ~64% over years 1-10).
    // Freeze/Repel keep nearest: their job is controlling the closest
    // threat, not finishing kills.
    let nearest = null;
    if (t.type === 'LaserTower') {
      nearest = acquireLaserTarget(t);
    } else {
      let nearDistSq = t.range * t.range;
      for (const e of enemies) {
        if (!e.alive) continue;
        const dx = e.x - t.wx;
        const dz = e.z - t.wz;
        const distSq = dx * dx + dz * dz;
        if (distSq < nearDistSq) {
          nearDistSq = distSq;
          nearest = e;
        }
      }
    }
    t.target = nearest;

    // Turret aim (yaw toward target) + recoil decay
    if (t.mesh.userData.turret && nearest) {
      const dx = nearest.x - t.wx;
      const dz = nearest.z - t.wz;
      t.mesh.userData.turret.rotation.y = Math.atan2(dx, dz);
    }
    if (t.mesh.userData.recoil > 0) {
      t.mesh.userData.recoil = Math.max(0, t.mesh.userData.recoil - dt * 6);
      for (const b of t.mesh.userData.barrels || []) {
        b.position.z = LASER_BARREL_Z - t.mesh.userData.recoil * 0.12;
      }
    }

    if (t.type === 'FreezeTower' && t.mesh.userData.body) {
      t.mesh.userData.body.rotation.y += dt * 1.5;
      if (t.mesh.userData.iceRing) t.mesh.userData.iceRing.rotation.z += dt * 2;
      if (t.mesh.userData.frostMat) {
        t.mesh.userData.frostMat.emissiveIntensity = 0.55 + Math.sin(state.gameTime * 3) * 0.25;
      }
    }
    if (t.type === 'RepelTower' && t.mesh.userData.rings) {
      for (const r of t.mesh.userData.rings) r.rotation.z += dt * 2;
      if (t.mesh.userData.dishCore) {
        const p = 1 + Math.sin(state.gameTime * 5) * 0.18;
        t.mesh.userData.dishCore.scale.setScalar(p);
      }
      if (t.mesh.userData.antennaLight) {
        t.mesh.userData.antennaLight.material.emissiveIntensity = 1.2 + Math.sin(state.gameTime * 4 + t.wz) * 1.1;
      }
      // ROUND 13 — the deflection-zone ring on the water, scaled to the
      // tower's actual range (so the CheungKong +10 shows) and breathing
      // gently so it reads without shouting.
      if (t.mesh.userData.repelRangeRing) {
        const ring = t.mesh.userData.repelRangeRing;
        ring.scale.setScalar(t.range);
        ring.material.opacity = 0.30 + Math.sin(state.gameTime * 2 + t.wx) * 0.10;
      }
    }

    if (t.type === 'FreezeTower') {
      if (nearest) {
        if (!t._hadFreezeTarget) { t._hadFreezeTarget = true; startFreezeSound(t); }
        nearest.isSlowed = 2.0;
        nearest.slowFactor = 0.5;
        updateFreezeBeam(t, nearest, dt);
      } else {
        if (t._hadFreezeTarget) { t._hadFreezeTarget = false; stopFreezeSound(t); }
        removeTowerBeam(t);
      }
      continue;
    }

    if (t.type === 'RepelTower') {
      // ROUND 13 — push EVERY storm in range (was: the nearest one only),
      // and push it AROUND the tower, not just back along its approach
      // line. The old code was radial-only: a storm on a head-on approach
      // stalled at the 45-unit shell, crept forward at ~5-9 u/s for 4-7 s,
      // then slipped through on one side — it read as a traffic jam, not
      // a deflection, and a second storm in range was ignored entirely.
      // The new push splits the force F into radial (0.95F, away from the
      // tower) + tangential (0.31F; 0.95^2 + 0.31^2 = 1, so |push| = F
      // exactly). The tangential direction is the storm's own lateral
      // drift around the tower — its HK-heading's component perpendicular
      // to the radial — so the storm is steered onto the side it is
      // already passing on, and its track visibly bows ~30-38 units
      // around the ring instead of stalling in front of it (faithful sim,
      // /tmp/r13-repel-sim3.mjs: 40 seeds x 3 lanes, spatial bow >15u in
      // 40/40, landfall delayed 1.3-2.2 s, zone dwell 3.2-4.3 s).
      // HONEST LIMIT, verified in the same sim: closest approach to HK
      // is ~0.7-0.9u in EVERY mode (none / old / new) — updateEnemies
      // re-aims each storm at HK every frame and the weave fades inside
      // 50u, so any storm that clears the ring homes straight into the
      // centre. No velocity push capped below storm speed can make a
      // storm MISS HK; that would need enemies.js heading changes (a
      // repel wall, which round 6 deliberately rejected) and is out of
      // scope for this file. What repel buys is the visible diversion
      // around the ring + the delay, i.e. laser time.
      // The ROUND 6 cap is unchanged, and the split STRENGTHENS its
      // guarantee: the tangential part never opposes the HK-heading (it
      // is aligned with the heading's lateral component, so its dot with
      // the heading is >= 0), and the radial part opposes at most 0.95F
      // <= 0.95 * (speed - 5), so the storm always keeps >= ~6 u/s
      // toward HK and can never hover-drain inside the zone.
      const repelConfig = getStructConfig('RepelTower');
      for (const e of enemies) {
        if (!e.alive) continue;
        const dx = e.x - t.wx;
        const dz = e.z - t.wz;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0 || dist >= t.range) continue;
        // ROUND 6 — the push can never exceed the storm's own speed
        // minus 5 u/s (see the guarantee above). The freeze slow counts
        // — a frozen storm's effective speed is halved.
        const effSpeed = e.isSlowed > 0
          ? e.speed * (1 - e.slowFactor)
          : e.speed;
        const F = Math.min(
          repelConfig.repelForce + (state.hasCheungKong ? repelConfig.repelForceBoost : 0),
          Math.max(0, effSpeed - 5)
        );
        const rx = dx / dist;
        const rz = dz / dist;
        // Homing heading (unit, toward HK) — same atan2(-z, -x) as
        // enemies.js; its component perpendicular to the radial is the
        // direction the storm is already sliding around the tower.
        const hd = Math.hypot(e.x, e.z) || 1;
        const hx = -e.x / hd;
        const hz = -e.z / hd;
        const along = hx * rx + hz * rz;
        let px = hx - along * rx;
        let pz = hz - along * rz;
        const pl = Math.hypot(px, pz);
        if (pl > 0.01) { px /= pl; pz /= pl; } else { px = -rz; pz = rx; }
        e.repelX = rx * 0.95 * F + px * 0.3122 * F;
        e.repelZ = rz * 0.95 * F + pz * 0.3122 * F;
      }
      if (nearest) {
        if (!t._hadRepelTarget) { t._hadRepelTarget = true; playRepelSound(); }
        const dx = nearest.x - t.wx;
        const dz = nearest.z - t.wz;
        if (t.mesh.userData.atField) t.mesh.userData.atField.rotation.y = Math.atan2(dx, dz);
        updateRepelPulse(t, nearest, dt);
      } else {
        t._hadRepelTarget = false;
        removeTowerBeam(t);
      }
      continue;
    }

    if (nearest && t.cooldown <= 0) {
      // ROUND 7 — CATCH-UP FIRE (see towerStep above): one frame can span
      // several attack intervals in a throttled tab, so fire once per
      // interval elapsed instead of once per frame, or DPS collapses to
      // 1 shot per frame (0.5 shots/game-second at 2 s/frame vs 2.0 at
      // full rate). The cooldown remainder is preserved across the burst,
      // so the long-run rate is exactly attackInterval per shot at any
      // frame rate; at 60 fps sdt < interval, so this fires exactly one
      // shot, identical to before. Bounded at 10 shots — the 5 s
      // re-anchor in towerStep means at most 10 intervals can ever be
      // owed (5.0 / 0.5); the fallback below guards a future shorter
      // interval. A kill mid-burst re-acquires the weakest storm still
      // in range for the next shot.
      const interval = getStructConfig(t.type).attackInterval;
      let shots = 0;
      while (nearest && t.cooldown <= 0 && shots < 10) {
        t.cooldown += interval;
        fireLaser(t);
        shots++;
        if (nearest && !nearest.alive) {
          nearest = acquireLaserTarget(t);
          t.target = nearest;
        }
      }
      if (shots === 10 && t.cooldown <= 0) t.cooldown = interval;
    }
  }
}

// ==================== TOWER ATTACK VISUALS ====================
// ROUND 16 effect scale (audit §9): freeze beam core dia 0.09, glow dia
// 0.22; repel pulse rings grow to radius 0.45 / 0.54; the repel wave is
// a thin fading ring whose final radius is EXACTLY the gameplay range
// (spawnShockwaveRing final radius = 2.4 x scale). Beam origins match
// the rebuilt mesh heights (crystal 1.22, dish 1.18) and targets sit at
// laserAimY, inside the cloud mass. No per-frame allocations: module
// temps only; last-beam endpoints are allocated once per tower.
const _beamStart = new THREE.Vector3();
const _beamEnd = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

function updateFreezeBeam(tower, target, dt) {
  const wx = tower.wx, wz = tower.wz;
  const ty = laserAimY(target);
  _beamStart.set(wx, FREEZE_CRYSTAL_Y, wz);
  _beamEnd.set(target.x, ty, target.z);
  if (_beamEnd.distanceTo(_beamStart) < 0.1) return;

  if (!tower._freezeLastStart) {
    tower._freezeLastStart = new THREE.Vector3();
    tower._freezeLastEnd = new THREE.Vector3();
  }

  if (tower._beamGroup) {
    for (const child of tower._beamGroup.children) {
      if (child.isLine) {
        const pos = child.geometry.attributes.position;
        pos.setXYZ(0, _beamStart.x, _beamStart.y, _beamStart.z);
        pos.setXYZ(1, _beamEnd.x, _beamEnd.y, _beamEnd.z);
        pos.needsUpdate = true;
      } else if (child.userData?.freezeTube) {
        updateBeamTube(child, _beamStart, _beamEnd);
      }
    }
    tower._freezeTrailTimer = (tower._freezeTrailTimer || 0) - dt;
    if (tower._freezeTrailTimer <= 0) {
      spawnFreezeAfterimage(tower._freezeLastStart, tower._freezeLastEnd);
      tower._freezeTrailTimer = 0.08;
    }
    // Frost impact at the target, throttled like the trail timer.
    tower._frostTimer = (tower._frostTimer || 0) - dt;
    if (tower._frostTimer <= 0) {
      spawnBurst(target.x, ty, target.z, 0xb3e5fc, 8, 1.4);
      spawnImpactRing(target.x, ty, target.z, wx, wz, 0x7dd3fc, 1);
      tower._frostTimer = 0.15;
    }
    tower._freezeLastStart.copy(_beamStart);
    tower._freezeLastEnd.copy(_beamEnd);
    return;
  }

  const group = new THREE.Group();
  scene.add(group);
  group.add(makeBeamLine(_beamStart, _beamEnd, 0xc8ffff, 0.9));
  group.add(makeBeamTube(_beamStart, _beamEnd, 0.045, 0x35c4e8, 0.55)); // core dia 0.09
  group.add(makeBeamTube(_beamStart, _beamEnd, 0.11, 0x7dd3fc, 0.16)); // glow dia 0.22
  tower._freezeLastStart.copy(_beamStart);
  tower._freezeLastEnd.copy(_beamEnd);
  tower._freezeTrailTimer = 0.08;
  tower._frostTimer = 0.15;
  tower._beamGroup = group;
}

function makeBeamLine(start, end, color, opacity) {
  const geom = new THREE.BufferGeometry().setFromPoints([start, end]);
  const mat = new THREE.LineBasicMaterial({
    color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const line = new THREE.Line(geom, mat);
  line.renderOrder = 20;
  return line;
}

function makeBeamTube(start, end, radius, color, opacity) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const mesh = new THREE.Mesh(unitCylinderGeom, mat);
  mesh.userData.freezeTube = true;
  mesh.userData.radius = radius;
  mesh.renderOrder = 20;
  updateBeamTube(mesh, start, end);
  return mesh;
}

function updateBeamTube(mesh, start, end) {
  _dir.copy(end).sub(start);
  const len = _dir.length();
  if (len < 0.1) return;
  mesh.position.copy(start).addScaledVector(_dir, 0.5);
  const radius = mesh.userData.radius ?? 1;
  mesh.scale.set(radius, len, radius);
  mesh.quaternion.setFromUnitVectors(_up, _dir.normalize());
}

function spawnFreezeAfterimage(start, end) {
  const tube = makeBeamTube(start, end, 0.035, 0x35c4e8, 0.22);
  scene.add(tube);
  effects.push({ mesh: tube, mat: tube.material, life: 0.5, maxLife: 0.5, geom: null, _laserBeam: true, _baseOpacity: 0.22 });
}

function updateRepelPulse(tower, target, dt) {
  // Expanding wave from the tower, one every ~1.4 s while a target is
  // in range: a thin ring growing to exactly the gameplay range, so
  // the deflection zone reads even between pulses. It never exceeds
  // the range (final radius = 2.4 x range/2.4).
  tower._repelWaveTimer = (tower._repelWaveTimer || 0) - dt;
  if (tower._repelWaveTimer <= 0) {
    tower._repelWaveTimer = 1.4;
    spawnShockwaveRing(tower.wx, 0.25, tower.wz, 0xff8a3d, tower.range / 2.4);
  }
  tower._repelPulseTimer = (tower._repelPulseTimer || 0) - dt;
  if (tower._repelPulseTimer > 0) return;
  tower._repelPulseTimer = 0.13;

  const ty = laserAimY(target);
  _beamStart.set(tower.wx, REPEL_HEAD_Y, tower.wz);
  _beamEnd.set(target.x, ty, target.z);
  _dir.copy(_beamEnd).sub(_beamStart);
  const len = _dir.length();
  if (len < 0.1) return;
  _dir.normalize();
  // Fast pulse ring + slower trailing ring, both travelling to the
  // target; radii stay at structure scale (see effects.js _repelRing).
  spawnRepelRing(_beamStart, _dir, len, 0.42, 0xff8a3d, 0.8, false);
  spawnRepelRing(_beamStart, _dir, len, 0.7, 0xffb74d, 0.45, true);
  // Impact at the target, throttled.
  tower._repelImpactTimer = (tower._repelImpactTimer || 0) - dt;
  if (tower._repelImpactTimer <= 0) {
    tower._repelImpactTimer = 0.26;
    spawnBurst(target.x, ty, target.z, 0xffb74d, 7, 1.4);
    spawnImpactRing(target.x, ty, target.z, tower.wx, tower.wz, 0xff8a3d, 1);
  }
}

function spawnRepelRing(start, dirNorm, len, life, color, opacity, slow) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const ring = new THREE.Mesh(repelPulseGeom, mat);
  ring.position.copy(start).addScaledVector(dirNorm, 0.35);
  ring.quaternion.setFromUnitVectors(_zAxis, dirNorm);
  ring.renderOrder = 20;
  scene.add(ring);
  const speed = len / life;
  effects.push({
    mesh: ring, mat, geom: null, life, maxLife: life,
    _repelRing: true, _repelSlow: slow, _baseOpacity: opacity,
    _vx: dirNorm.x * speed, _vy: dirNorm.y * speed, _vz: dirNorm.z * speed
  });
}

export function removeTowerBeam(tower) {
  if (tower._beamGroup) {
    scene.remove(tower._beamGroup);
    tower._beamGroup.traverse(child => {
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach(m => { m.dispose(); });
        else child.material.dispose();
      }
      // Beam tubes share unitCylinderGeom — never dispose shared geometry.
      if (child.geometry && !sharedTowerGeoms.has(child.geometry)) child.geometry.dispose();
    });
    tower._beamGroup = null;
  }
  tower._repelPulseTimer = 0;
  tower._repelWaveTimer = 0;
  tower._hadFreezeTarget = false;
  tower._hadRepelTarget = false;
  stopFreezeSound(tower);
}

// ==================== POWER UPDATE ====================
export function updatePower() {
  const available = state.powerQuota + state.powerUsed;
  const isOverload = available < 0;

  if (isOverload && !state.powerOutage) {
    state.powerOutage = true;
    for (const t of towers) {
      t.online = false;
      removeTowerBeam(t);
    }
    setStatus('POWER OUTAGE — Build more Power Plants!', '#ff5252');
    document.getElementById('powerOverlay').classList.remove('hidden');
    document.getElementById('powerOverlay').classList.add('active');
    document.getElementById('powerTip').classList.remove('hidden');
    playPowerDownSound();
  } else if (!isOverload && state.powerOutage) {
    state.powerOutage = false;
    for (const t of towers) t.online = !t.constructing;
    setStatus('Power restored!', '#69f0ae');
    document.getElementById('powerOverlay').classList.remove('active');
    document.getElementById('powerOverlay').classList.add('hidden');
    document.getElementById('powerTip').classList.add('hidden');
    playPowerUpSound();
  }

  const fill = document.getElementById('batteryFill');
  const text = document.getElementById('powerText');
  const maxPower = Math.max(state.powerQuota, Math.abs(state.powerUsed), 1);
  const ratio = Math.max(0, Math.min(1, available / maxPower));
  fill.style.width = (ratio * 100) + '%';
  fill.classList.toggle('overload', isOverload);
  fill.classList.toggle('low', !isOverload && ratio < 0.3);
  text.textContent = `${Math.round(available)} / ${state.powerQuota}`;
}

// ==================== BUILDING ANIMATION ====================
export function updateBuildings(dt) {
  for (const b of buildings) {
    if (!state.powerOutage && b.mesh.userData.dish) {
      b.mesh.userData.dish.rotation.y += dt * 0.6;
    }
  }
  const t = state.gameTime;
  for (const b of buildings) {
    if (b.constructing) continue;
    const ud = b.mesh.userData;
    // University flags wave
    if (ud.flags) {
      for (let i = 0; i < ud.flags.length; i++) {
        ud.flags[i].rotation.y = Math.sin(t * 2.2 + i * 1.7 + b.wx) * 0.35;
      }
    }
    if (state.powerOutage) continue;
    // Blinking beacons (Power Plant stacks, CheungKong crown)
    if (ud.beacons) {
      for (let i = 0; i < ud.beacons.length; i++) {
        const m = ud.beacons[i].material;
        if (m.emissive) m.emissiveIntensity = 1.3 + Math.sin(t * 4 + i * 2.1 + b.wx) * 1.2;
      }
    }
    if (ud.beacon) {
      const m = ud.beacon.material;
      if (m.emissive) m.emissiveIntensity = 1.3 + Math.sin(t * 4 + b.wx) * 1.2;
    }
    if (ud.antennaLight) {
      const m = ud.antennaLight.material;
      if (m.emissive) m.emissiveIntensity = 1.3 + Math.sin(t * 5 + b.wz) * 1.2;
    }
    // Nuclear green glow rings pulse
    if (ud.glowRings) {
      for (let i = 0; i < ud.glowRings.length; i++) {
        ud.glowRings[i].material.opacity = 0.32 + Math.sin(t * 2 + i * 1.3) * 0.14;
      }
    }
  }
  // Chimney smoke (skipped while constructing / in outage)
  for (const b of buildings) {
    if (b.constructing || state.powerOutage) continue;
    if (!b.mesh.userData.hasSmoke || !b.mesh.userData.smokePositions) continue;
    b._smokeTimer = (b._smokeTimer || 0) + dt;
    if (b._smokeTimer > 0.14) {
      b._smokeTimer = 0;
      const baseY = b.mesh.position.y;
      const chance = b.mesh.userData.smokeChance ?? 0.5;
      for (const sp of b.mesh.userData.smokePositions) {
        if (Math.random() < chance) {
          spawnSmoke(b.wx + sp.x, baseY + sp.y, b.wz + sp.z, 1);
        }
      }
    }
  }
}

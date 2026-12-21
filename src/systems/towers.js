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

// Visual scale contract (vertical exaggeration x1.5): playable
// structures stay deliberately enlarged icons, but must not dominate
// the smaller city/terrain at the default view. Target footprint
// ~1.35-1.55 u, height ~0.95-1.25 u; CheungKong is the one landmark
// exception at ~1.7 u. Muted realistic materials, no black slab bases,
// no saturated red stacks; night identification comes from small
// emissive windows/accents and the moonlit silhouette, never from
// glowing balls. Gameplay numbers (cost, power, range, damage,
// config radius) live in config.js, untouched — the config radius is
// the placement/collision radius and is now deliberately >= the mesh.
//   LaserTower   platform dia 1.40, turret 0.38 wide, barrels 0.44 long,
//                head centre y = 0.67 (R18 scale), total height ~0.99
//   FreezeTower  platform dia 1.40, crystal centre y = 0.78, total ~1.19
//   RepelTower   platform dia 1.40, dish dia 0.90, head y = 0.76, ~1.20
//   PowerPlant   footprint 1.51 x 1.31, chimney top ~1.12
//   NuclearPlant footprint 1.48 x 1.25, cooling towers 1.18 tall
//   University   footprint 1.52 x 1.29, clock spire top ~1.26
//   Research     footprint 1.42 x 1.20, mast top ~1.19
//   CheungKong   footprint 1.30 x 1.35, beacon top ~1.73
// Muzzle / beam-origin heights are exported from effects.js
// (LASER_HEAD_Y) or kept as the constants below so mesh and effects
// can never drift apart again.
const FREEZE_CRYSTAL_Y = 0.64; // 0.78 x R18 tower visual scale 0.82
const REPEL_HEAD_Y = 0.62; // 0.76 x 0.82
const LASER_BARREL_Z = 0.34; // barrel centre ahead of turret centre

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
  // Sea-tower floating platform: dia 1.40 deck on a tapered hull.
  platform: new THREE.CylinderGeometry(0.70, 0.64, 0.16, 20),
  platformDeck: new THREE.CylinderGeometry(0.64, 0.64, 0.05, 20),
  hullTaper: new THREE.CylinderGeometry(0.50, 0.32, 0.22, 14),
  rim: new THREE.TorusGeometry(0.70, 0.018, 6, 36),
  // Laser turret barrels
  laserBarrel: new THREE.CylinderGeometry(0.035, 0.045, 0.44, 8),
  // Freeze crystal cluster
  freezeCrystal: new THREE.OctahedronGeometry(0.30),
  freezeShard: new THREE.OctahedronGeometry(0.12),
  freezeRing: new THREE.TorusGeometry(0.46, 0.020, 6, 36),
  freezeHalo: new THREE.TorusGeometry(0.54, 0.014, 6, 36),
  // Repel dish (open cone, dia 0.90) + pedestal rings
  repelDish: new THREE.CylinderGeometry(0.45, 0.09, 0.20, 24, 1, true),
  repelRing: new THREE.TorusGeometry(1, 0.018, 6, 40),
  // Nuclear cooling tower lathe: base r 0.34, waist r 0.25, top r 0.27,
  // height 1.18 — the hyperboloid silhouette is the recognisable part.
  nukeTower: (() => {
    const pts = [
      new THREE.Vector2(0.34, 0), new THREE.Vector2(0.29, 0.35),
      new THREE.Vector2(0.25, 0.75), new THREE.Vector2(0.27, 1.18)
    ];
    return new THREE.LatheGeometry(pts, 24);
  })(),
  nukeRim: new THREE.TorusGeometry(0.27, 0.022, 6, 28),
  nukeTopDisc: new THREE.CircleGeometry(0.25, 24),
  nukeGlow: new THREE.TorusGeometry(0.36, 0.012, 6, 32),
  dome: new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
  uniRoof: prismGeometry(1.38, 0.24, 0.88),
  clockFace: new THREE.CircleGeometry(0.09, 16),
  crownRing: new THREE.TorusGeometry(0.34, 0.018, 6, 32),
  // Research radio dish (lathe, dia 0.96, scaled 0.75 at the mesh)
  researchDish: (() => {
    const pts = [
      new THREE.Vector2(0.05, -0.07), new THREE.Vector2(0.20, -0.045),
      new THREE.Vector2(0.34, 0.02), new THREE.Vector2(0.48, 0.12)
    ];
    return new THREE.LatheGeometry(pts, 24);
  })()
};
const unitCylinderGeom = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const repelPulseGeom = new THREE.TorusGeometry(0.24, 0.028, 8, 32);
// Thin flat ring (0.994-1.0 of unit radius) scaled to the repel range:
// the visible boundary of the deflection zone, drawn on the water. Its
// outer edge is EXACTLY the gameplay range (45, or 55 with CheungKong);
// band is 0.27 u at range 45.
const repelRangeGeom = new THREE.RingGeometry(0.997, 1.0, 96); // band 0.135 u at range 45, outer edge exact
export const sharedTowerGeoms = new Set([...Object.values(G), unitCylinderGeom, repelPulseGeom, repelRangeGeom]);

const M = {
  hullDark: new THREE.MeshStandardMaterial({ color: 0x3d4a52, roughness: 0.65, metalness: 0.35 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x72828b, roughness: 0.45, metalness: 0.6 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x4a565e, roughness: 0.55, metalness: 0.55 }),
  steelLight: new THREE.MeshStandardMaterial({ color: 0x9aa8af, roughness: 0.45, metalness: 0.6 }),
  deckGrey: new THREE.MeshStandardMaterial({ color: 0x5a686f, roughness: 0.7, metalness: 0.35 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0x9aa3a8, roughness: 0.9, metalness: 0.05 }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x727e84, roughness: 0.9, metalness: 0.05 }),
  brick: new THREE.MeshStandardMaterial({ color: 0x8a6a5c, roughness: 0.9, metalness: 0.02 }),
  roofBrown: new THREE.MeshStandardMaterial({ color: 0x66524a, roughness: 0.9, metalness: 0.02 }),
  pale: new THREE.MeshStandardMaterial({ color: 0xbdc6c9, roughness: 0.7, metalness: 0.1 }),
  nukeWall: new THREE.MeshStandardMaterial({ color: 0xaab6bb, roughness: 0.8, metalness: 0.1, side: THREE.DoubleSide }),
  nukeDark: new THREE.MeshStandardMaterial({ color: 0x2c383f, roughness: 0.95, metalness: 0.05, side: THREE.DoubleSide }),
  gold: new THREE.MeshStandardMaterial({ color: 0xb08d3e, roughness: 0.4, metalness: 0.8 }),
  teal: new THREE.MeshStandardMaterial({ color: 0x3d7d72, roughness: 0.55, metalness: 0.35 }),
  hallGreen: new THREE.MeshStandardMaterial({ color: 0x7d8b7f, roughness: 0.8, metalness: 0.1 }),
  hallGreen2: new THREE.MeshStandardMaterial({ color: 0x8b9a8a, roughness: 0.8, metalness: 0.1 }),
  labGrey: new THREE.MeshStandardMaterial({ color: 0x828f98, roughness: 0.65, metalness: 0.3 }),
  // Chimneys are pale concrete with one desaturated rust band — never
  // a saturated red stack dominating the city.
  stackPale: new THREE.MeshStandardMaterial({ color: 0xb3aea2, roughness: 0.85, metalness: 0.05 }),
  stackBand: new THREE.MeshStandardMaterial({ color: 0x9a6a5e, roughness: 0.85, metalness: 0.05 }),
  hedge: new THREE.MeshStandardMaterial({ color: 0x55684f, roughness: 0.95, metalness: 0.0 }),
  // Lit windows: warm, modest emissive — night-lights.js boosts these
  // at night; by day they must not turn the building into a lamp.
  windowWarm: new THREE.MeshStandardMaterial({ color: 0xd8c49a, emissive: 0xffc978, emissiveIntensity: 0.30, roughness: 0.4 }),
  glassCyan: new THREE.MeshStandardMaterial({ color: 0x4d7d8c, emissive: 0x2e7d99, emissiveIntensity: 0.22, transparent: true, opacity: 0.85, roughness: 0.25, metalness: 0.4 }),
  accentLaser: new THREE.MeshStandardMaterial({ color: 0x3d8aa8, emissive: 0x2e9dc4, emissiveIntensity: 0.22, roughness: 0.4, metalness: 0.5 }),
  accentFreeze: new THREE.MeshStandardMaterial({ color: 0x7fb4c9, emissive: 0x4f9dc4, emissiveIntensity: 0.32, roughness: 0.3, metalness: 0.3 }),
  accentRepel: new THREE.MeshStandardMaterial({ color: 0xb06f42, emissive: 0xc46a24, emissiveIntensity: 0.32, roughness: 0.45, metalness: 0.5 }),
  accentUni: new THREE.MeshStandardMaterial({ color: 0x6b5a8a, roughness: 0.7, metalness: 0.1 }),
  dishPale: new THREE.MeshStandardMaterial({ color: 0xbdc6c9, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }),
  clockFace: new THREE.MeshStandardMaterial({ color: 0xe8ddc4, emissive: 0xffe9b0, emissiveIntensity: 0.28, roughness: 0.5 })
};
export const sharedTowerMats = new Set(Object.values(M));

function emissiveMat(color, intensity = 0.9) {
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
// emissive is deliberately low (0.22): the tower is dark glass with
// lit windows, not a glowing slab; night-lights boosts it after dark.
function createTowerWindowTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2c3a44';
  ctx.fillRect(0, 0, w, h);
  const cols = 6;
  const rows = 14;
  const cw = w / cols;
  const ch = h / rows;
  const lit = ['#ffca7a', '#ffe9b0', '#9fd8ff', '#fff3c4'];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 3;
      const y = r * ch + 3;
      if (Math.random() < 0.38) {
        ctx.fillStyle = lit[Math.floor(Math.random() * lit.length)];
        ctx.globalAlpha = 0.7 + Math.random() * 0.3;
      } else {
        ctx.fillStyle = '#1e2a33';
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
  emissiveIntensity: 0.22, roughness: 0.4, metalness: 0.5
});
sharedTowerMats.add(towerWindowMat);

// Compact floating platform shared by the three sea towers: dia 1.40
// deck, tapered hull below the waterline, one thin accent rim — no
// octagon slab, no black base.
function makeSeaPlatform(accentMat) {
  const group = new THREE.Group();
  const hull = new THREE.Mesh(G.hullTaper, M.hullDark);
  hull.position.y = -0.08; // spans -0.19..0.03, below the waterline
  group.add(hull);
  const platform = new THREE.Mesh(G.platform, M.steelDark);
  platform.position.y = 0.03; // spans -0.05..0.11
  group.add(platform);
  const deck = new THREE.Mesh(G.platformDeck, M.deckGrey);
  deck.position.y = 0.135; // top at 0.16
  group.add(deck);
  addTorusFlat(group, accentMat, G.rim, 0, 0.11, 0);
  return group;
}

// ROUND 18 — structures still dominated the city at R17 sizes, and the
// starter PowerPlant dwarfed downtown. Meshes are built at R17 size
// then wrapped in an inner group at a per-type visual scale (outer
// group scale is owned by the construction animation in game.js).
// Footprints/heights: towers x0.82 (platform dia 1.15, laser top
// ~0.99, head y 0.67), PowerPlant x0.72 (1.09x0.94, chimney top 0.81),
// Nuclear/University/Research x0.80, CheungKong x0.85 (top ~1.47).
// Gameplay radius/range/placement are config values, untouched; the
// repel range ring stays on the OUTER group so its radius stays exact.
const VISUAL_SCALE = {
  LaserTower: 0.82, FreezeTower: 0.82, RepelTower: 0.82,
  PowerPlant: 0.72, NuclearPlant: 0.80, University: 0.80,
  ResearchCenter: 0.80, CheungKong: 0.85
};
function applyVisualScale(group, type) {
  const s = VISUAL_SCALE[type] ?? 1;
  if (s === 1) return group;
  const inner = new THREE.Group();
  inner.name = `structure-${type}-visual`;
  inner.scale.setScalar(s);
  const keepOut = group.userData.repelRangeRing || null;
  for (const child of [...group.children]) {
    if (child !== keepOut) inner.add(child);
  }
  group.add(inner);
  if (group.userData.centerOffset) group.userData.centerOffset.multiplyScalar(s);
  if (group.userData.smokePositions) {
    for (const p of group.userData.smokePositions) p.multiplyScalar(s);
  }
  group.userData.visualScale = s;
  return group;
}

// ==================== TOWER MESHES ====================
export function createTowerMesh(type) {
  const group = new THREE.Group();
  group.name = `structure-${type}`;

  if (type === 'LaserTower') {
    group.add(makeSeaPlatform(M.accentLaser));
    // Stern cabin with a lit window band, behind the pedestal.
    addBox(group, M.steel, 0.50, 0.34, 0.30, 0, 0.33, -0.42);
    addBox(group, M.windowWarm, 0.42, 0.08, 0.02, 0, 0.39, -0.265);
    // Short stern mast + small blinking light (animated material).
    addCyl(group, M.steelLight, 0.04, 0.62, -0.48, 0.47, -0.34);
    const mastLight = addSphere(group, emissiveMat(0xff5252, 1.0), 0.055, -0.48, 0.80, -0.34);
    group.userData.mastLight = mastLight;
    // Pedestal + collar the turret yoke stands on.
    addCyl(group, M.steelDark, 0.56, 0.46, 0, 0.39, 0); // top 0.62
    addCyl(group, M.accentLaser, 0.62, 0.06, 0, 0.65, 0);
    addBox(group, M.steelDark, 0.07, 0.28, 0.32, -0.22, 0.78, 0);
    addBox(group, M.steelDark, 0.07, 0.28, 0.32, 0.22, 0.78, 0);
    // Rotating turret head, 0.38 wide; centre y = LASER_HEAD_Y (0.82).
    const head = new THREE.Group();
    head.position.y = 0.82;
    addBox(head, M.steel, 0.38, 0.30, 0.46, 0, 0, 0);
    addBox(head, M.steelDark, 0.24, 0.08, 0.28, 0, 0.19, -0.05); // sight housing
    const core = addSphere(head, emissiveMat(0xffd54f, 0.9), 0.13, 0, 0.02, 0.22);
    core.userData.baseDia = 0.13; // pulse scales around this, never to dia 1
    const barrels = [];
    for (const sx of [-0.10, 0.10]) {
      const barrel = new THREE.Mesh(G.laserBarrel, M.accentLaser);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(sx, 0.03, LASER_BARREL_Z); // tip 0.56 ahead
      head.add(barrel);
      barrels.push(barrel);
    }
    // Spinning radar bar + small beacon; beacon top ~1.21.
    const radar = new THREE.Group();
    radar.position.y = 0.27;
    addBox(radar, M.steelLight, 0.42, 0.035, 0.08, 0, 0, 0);
    addBox(radar, M.steelDark, 0.04, 0.10, 0.04, 0, 0.06, 0);
    head.add(radar);
    const beacon = addSphere(head, emissiveMat(0xff5252, 1.0), 0.06, 0, 0.36, 0);
    group.add(head);
    group.userData.turret = head;
    group.userData.barrels = barrels;
    group.userData.recoil = 0;
    group.userData.radar = radar;
    group.userData.beacon = beacon;
    group.userData.core = core;
    group.userData.centerOffset = new THREE.Vector3(0, 0.58, 0);
  } else if (type === 'FreezeTower') {
    group.add(makeSeaPlatform(M.accentFreeze));
    addCyl(group, M.steelDark, 0.72, 0.28, 0, 0.30, 0); // pedestal, top 0.44
    addTorusFlat(group, M.accentFreeze, G.freezeRing, 0, 0.46, 0)
      .scale.setScalar(0.80); // collar ring r 0.37
    // Three ice spikes on the deck — the frozen-platform read.
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const spike = new THREE.Mesh(G.cone, M.accentFreeze);
      spike.scale.set(0.14, 0.42, 0.14);
      spike.position.set(Math.cos(a) * 0.46, 0.37, Math.sin(a) * 0.46);
      spike.rotation.z = -Math.cos(a) * 0.18;
      spike.rotation.x = Math.sin(a) * 0.18;
      group.add(spike);
    }
    // Spinning crystal cluster; centre y = FREEZE_CRYSTAL_Y, tip ~1.19.
    const frostMat = new THREE.MeshStandardMaterial({
      color: 0x8fc2d4, emissive: 0x3d8fb5, emissiveIntensity: 0.38,
      roughness: 0.2, metalness: 0.25
    });
    const crystal = new THREE.Group();
    crystal.position.y = FREEZE_CRYSTAL_Y;
    const main = new THREE.Mesh(G.freezeCrystal, frostMat);
    main.scale.set(1, 1.35, 1); // spans 0.38..1.19
    crystal.add(main);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const shard = new THREE.Mesh(G.freezeShard, frostMat);
      shard.scale.set(1, 1.5, 1);
      shard.position.set(Math.cos(a) * 0.28, i % 2 === 0 ? 0.12 : -0.12, Math.sin(a) * 0.28);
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
    group.userData.centerOffset = new THREE.Vector3(0, 0.60, 0);
  } else if (type === 'RepelTower') {
    group.add(makeSeaPlatform(M.accentRepel));
    addCyl(group, M.steelDark, 0.62, 0.42, 0, 0.37, 0); // pedestal, top 0.58
    addBox(group, M.steel, 0.36, 0.24, 0.28, 0.34, 0.28, -0.34); // equipment cabinet
    addBox(group, M.windowWarm, 0.28, 0.06, 0.02, 0.34, 0.34, -0.195);
    // Side mast + small blinking light; mast top ~1.11 is the peak.
    addCyl(group, M.steelLight, 0.04, 0.92, -0.46, 0.62, -0.32);
    const antennaLight = addSphere(group, emissiveMat(0xff8a3d, 1.0), 0.06, -0.46, 1.10, -0.32);
    group.userData.antennaLight = antennaLight;
    // Rotating dish head; centre y = REPEL_HEAD_Y, dish dia 0.90
    // (tilted rim top ~1.20).
    const head = new THREE.Group();
    head.position.y = REPEL_HEAD_Y;
    const dish = new THREE.Mesh(G.repelDish, new THREE.MeshStandardMaterial({
      color: 0xbfae8d, emissive: 0x8a5a1e, emissiveIntensity: 0.15,
      metalness: 0.6, roughness: 0.4, side: THREE.DoubleSide
    }));
    dish.rotation.x = Math.PI / 3.0;
    head.add(dish);
    const orb = addSphere(head, emissiveMat(0xff7a2e, 0.9), 0.20, 0, 0.08, 0.08);
    orb.userData.baseDia = 0.20; // pulse scales around this, never to dia 1
    const feed = addCyl(head, M.steelLight, 0.03, 0.34, 0, 0.19, 0.18);
    feed.rotation.x = Math.PI / 3.0;
    group.add(head);
    group.userData.atField = head;
    group.userData.dishCore = orb;
    // Two thin field rings around the pedestal.
    const rings = [];
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(G.repelRing, M.accentRepel);
      r.scale.setScalar(i === 0 ? 0.40 : 0.50);
      r.position.y = 0.42 + i * 0.24;
      r.rotation.x = Math.PI / 2 + (i === 0 ? 0.12 : -0.18);
      group.add(r);
      rings.push(r);
    }
    group.userData.rings = rings;
    group.userData.centerOffset = new THREE.Vector3(0, 0.58, 0);
    // Deflection-zone boundary on the water: outer edge exactly at the
    // tower's gameplay range (scaled in updateTowers, so the CheungKong
    // +10 boost shows: 45 -> 55). Thin ring, no filled disc.
    const rangeRing = new THREE.Mesh(
      repelRangeGeom,
      new THREE.MeshBasicMaterial({ color: 0xff8a3d, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
    );
    rangeRing.name = 'repelRangeRing';
    rangeRing.userData.excludeFromBounds = true; // UI ring at gameplay range, not structure geometry
    rangeRing.rotation.x = -Math.PI / 2;
    rangeRing.position.y = 0.05;
    rangeRing.renderOrder = 3;
    group.add(rangeRing);
    group.userData.repelRangeRing = rangeRing;
  }

  applyVisualScale(group, type);
  group.traverse((c) => { if (c.isMesh && c !== group.userData.repelRangeRing) c.castShadow = true; });
  return group;
}

// ==================== BUILDING MESHES ====================
export function createBuildingMesh(type) {
  const group = new THREE.Group();
  group.name = `structure-${type}`;

  if (type === 'PowerPlant') {
    // Industrial massing, not a monument: two low turbine halls in
    // muted sage/grey, a transformer yard, and two short pale-concrete
    // chimneys with one desaturated band each. Footprint 1.51 x 1.31,
    // chimney top ~1.12. No plinth slab, no black base, no red stack.
    addBox(group, M.hallGreen, 1.18, 0.48, 0.78, -0.14, 0.24, -0.18);
    addBox(group, M.concreteDark, 1.24, 0.05, 0.84, -0.14, 0.505, -0.18);
    addBox(group, M.hallGreen2, 0.72, 0.38, 0.62, 0.36, 0.19, 0.38);
    addBox(group, M.concreteDark, 0.78, 0.05, 0.68, 0.36, 0.405, 0.38);
    addBox(group, M.windowWarm, 0.98, 0.08, 0.02, -0.14, 0.34, 0.215);
    addBox(group, M.windowWarm, 0.98, 0.08, 0.02, -0.14, 0.16, 0.215);
    addBox(group, M.windowWarm, 0.54, 0.07, 0.02, 0.36, 0.27, 0.695);
    // Transformer yard front-left: three finned tanks + insulator posts.
    for (let i = 0; i < 3; i++) {
      const tx = -0.58 + i * 0.30;
      addBox(group, M.steelDark, 0.20, 0.22, 0.24, tx, 0.11, 0.48);
      addCyl(group, M.pale, 0.045, 0.14, tx, 0.29, 0.48);
    }
    // Horizontal fuel tank beside the main hall, axis along z.
    const tank = addCyl(group, M.steelLight, 0.26, 0.62, 0.58, 0.16, -0.29);
    tank.rotation.x = Math.PI / 2;
    // Roof pipe run + vent.
    const pipe = addCyl(group, M.steelLight, 0.10, 0.85, -0.24, 0.60, -0.34);
    pipe.rotation.z = Math.PI / 2;
    addBox(group, M.steelDark, 0.18, 0.12, 0.18, 0.18, 0.59, -0.05);
    // Two short, thin chimneys on the main hall roof.
    const chimneys = [
      { x: -0.52, z: -0.42, dia: 0.15, top: 1.12 },
      { x: -0.06, z: -0.42, dia: 0.13, top: 1.02 }
    ];
    for (const c of chimneys) {
      const h = c.top - 0.50;
      addCyl(group, M.stackPale, c.dia, h, c.x, 0.50 + h / 2, c.z);
      addCyl(group, M.stackBand, c.dia + 0.015, 0.09, c.x, c.top - 0.10, c.z);
    }
    const beacons = [addSphere(group, emissiveMat(0xff5252, 1.0), 0.05, -0.52, 1.15, -0.42)];
    group.userData.beacons = beacons;
    group.userData.smokePositions = chimneys.map(c => new THREE.Vector3(c.x, c.top + 0.02, c.z));
    group.userData.hasSmoke = true;
    group.userData.centerOffset = new THREE.Vector3(0, 0.55, 0);
  } else if (type === 'NuclearPlant') {
    // Twin hyperboloid cooling towers (1.18 tall) behind an auxiliary
    // hall and a distinct containment cylinder + dome. Footprint
    // 1.48 x 1.25.
    const glowRings = [];
    for (const sx of [-0.40, 0.40]) {
      const tower = new THREE.Mesh(G.nukeTower, M.nukeWall);
      tower.position.set(sx, 0.02, -0.22); // top 1.20
      group.add(tower);
      addTorusFlat(group, M.steelLight, G.nukeRim, sx, 1.20, -0.22);
      const topDisc = new THREE.Mesh(G.nukeTopDisc, M.nukeDark);
      topDisc.rotation.x = -Math.PI / 2;
      topDisc.position.set(sx, 1.185, -0.22);
      group.add(topDisc);
      const glow = new THREE.Mesh(G.nukeGlow, new THREE.MeshBasicMaterial({
        color: 0x2ee6a8, transparent: true, opacity: 0.22, depthWrite: false
      }));
      glow.rotation.x = Math.PI / 2;
      glow.position.set(sx, 0.05, -0.22);
      group.add(glow);
      glowRings.push(glow);
    }
    group.userData.glowRings = glowRings;
    // Auxiliary hall, front-left.
    addBox(group, M.labGrey, 0.70, 0.34, 0.50, -0.38, 0.17, 0.42);
    addBox(group, M.concreteDark, 0.74, 0.04, 0.54, -0.38, 0.36, 0.42);
    addBox(group, M.windowWarm, 0.54, 0.07, 0.02, -0.38, 0.24, 0.675);
    // Containment: cylinder + hemispherical dome, front-right.
    addCyl(group, M.concrete, 0.56, 0.48, 0.38, 0.24, 0.38);
    const dome = new THREE.Mesh(G.dome, M.teal);
    dome.scale.setScalar(0.56); // dia 0.56, top ~0.76
    dome.position.set(0.38, 0.48, 0.38);
    group.add(dome);
    addCyl(group, M.steelLight, 0.045, 0.16, 0.38, 0.82, 0.38);
    group.userData.smokePositions = [
      new THREE.Vector3(-0.40, 1.23, -0.22),
      new THREE.Vector3(0.40, 1.23, -0.22)
    ];
    group.userData.hasSmoke = true;
    group.userData.smokeChance = 0.8;
    group.userData.centerOffset = new THREE.Vector3(0, 0.60, 0);
  } else if (type === 'University') {
    // Brick hall, pitched roof, portico, clock tower + spire, small
    // campus quad (hedges + path). Footprint 1.52 x 1.29, spire ~1.26.
    addBox(group, M.brick, 1.30, 0.52, 0.80, -0.08, 0.26, -0.16);
    const roof = new THREE.Mesh(G.uniRoof, M.roofBrown);
    roof.position.set(-0.08, 0.52, -0.16); // ridge top 0.76
    group.add(roof);
    addBox(group, M.windowWarm, 1.05, 0.09, 0.02, -0.16, 0.38, 0.245);
    addBox(group, M.windowWarm, 1.05, 0.09, 0.02, -0.16, 0.18, 0.245);
    // Portico: 4 columns, pediment, steps.
    for (let i = 0; i < 4; i++) {
      addCyl(group, M.pale, 0.07, 0.44, -0.42 + i * 0.24, 0.22, 0.36);
    }
    addBox(group, M.pale, 0.92, 0.08, 0.22, -0.06, 0.48, 0.36);
    addBox(group, M.concrete, 0.96, 0.06, 0.28, -0.06, 0.03, 0.42);
    // Campus quad: path + two low hedges flanking the steps.
    addBox(group, M.pale, 0.30, 0.02, 0.34, -0.06, 0.01, 0.52);
    addBox(group, M.hedge, 0.34, 0.10, 0.16, -0.52, 0.05, 0.46);
    addBox(group, M.hedge, 0.20, 0.10, 0.16, 0.28, 0.05, 0.50);
    // Clock tower at the front-right corner + spire.
    addBox(group, M.brick, 0.34, 0.88, 0.34, 0.52, 0.44, 0.30);
    addBox(group, M.accentUni, 0.38, 0.06, 0.38, 0.52, 0.91, 0.30);
    const faceFront = new THREE.Mesh(G.clockFace, M.clockFace);
    faceFront.position.set(0.52, 0.70, 0.475);
    group.add(faceFront);
    const faceSide = new THREE.Mesh(G.clockFace, M.clockFace);
    faceSide.position.set(0.695, 0.70, 0.30);
    faceSide.rotation.y = Math.PI / 2;
    group.add(faceSide);
    const spire = new THREE.Mesh(G.cone, M.roofBrown);
    spire.scale.set(0.46, 0.28, 0.46);
    spire.position.set(0.52, 1.08, 0.30); // top 1.22
    group.add(spire);
    addSphere(group, M.gold, 0.05, 0.52, 1.23, 0.30);
    // Two small flags on the roof ridge.
    const flags = [];
    const flagMats = [M.accentUni, M.gold];
    for (let i = 0; i < 2; i++) {
      const px = i === 0 ? -0.50 : 0.08;
      addCyl(group, M.steelLight, 0.028, 0.30, px, 0.86, -0.16);
      const flag = addBox(group, flagMats[i], 0.16, 0.09, 0.012, px + 0.09, 0.96, -0.16);
      flags.push(flag);
    }
    group.userData.flags = flags;
    group.userData.centerOffset = new THREE.Vector3(0, 0.58, 0);
  } else if (type === 'ResearchCenter') {
    // Lab block, glass atrium, rotating radio dish (dia 0.72), mast.
    // Footprint 1.39 x 1.20, mast top ~1.16.
    addBox(group, M.labGrey, 1.22, 0.56, 0.95, -0.08, 0.28, -0.12);
    addBox(group, M.concreteDark, 1.28, 0.05, 1.00, -0.08, 0.585, -0.12);
    addBox(group, M.glassCyan, 0.68, 0.42, 0.24, -0.12, 0.21, 0.46);
    addBox(group, M.windowWarm, 1.00, 0.07, 0.02, -0.08, 0.44, 0.365);
    addBox(group, M.labGrey, 0.58, 0.30, 0.52, -0.32, 0.74, -0.28);
    addBox(group, M.steelDark, 0.16, 0.11, 0.16, 0.20, 0.66, -0.42); // roof vent
    // Rotating dish on the roof.
    addCyl(group, M.steelLight, 0.08, 0.20, 0.34, 0.69, 0.18);
    const dishGroup = new THREE.Group();
    dishGroup.position.set(0.34, 0.80, 0.18);
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.x = 0.6;
    dishGroup.add(tiltGroup);
    const dishMesh = new THREE.Mesh(G.researchDish, M.dishPale);
    dishMesh.scale.setScalar(0.75); // dia 0.72
    tiltGroup.add(dishMesh);
    addCyl(tiltGroup, M.steelLight, 0.025, 0.18, 0, 0.09, 0);
    group.add(dishGroup);
    group.userData.dish = dishGroup;
    // Antenna mast + small blinking light.
    addCyl(group, M.steelLight, 0.04, 0.55, 0.58, 0.86, -0.48); // top 1.13
    const antennaLight = addSphere(group, emissiveMat(0xff5252, 1.0), 0.06, 0.58, 1.16, -0.48);
    group.userData.antennaLight = antennaLight;
    group.userData.centerOffset = new THREE.Vector3(0, 0.58, 0);
  } else if (type === 'CheungKong') {
    // Stepped slate-glass HQ, sparse lit windows, gold crown ring.
    // Footprint 1.30 x 1.35, beacon top ~1.73 — tallest, but no longer
    // a 3.2 u slab over the city.
    addBox(group, M.concrete, 1.30, 0.16, 1.30, 0, 0.08, 0); // podium
    addBox(group, M.gold, 0.62, 0.04, 0.24, 0, 0.20, 0.58); // entrance canopy
    const sections = [
      { h: 0.38, w: 1.02 }, { h: 0.36, w: 0.90 },
      { h: 0.34, w: 0.78 }, { h: 0.30, w: 0.66 }
    ];
    let y = 0.16;
    for (const sec of sections) {
      addBox(group, towerWindowMat, sec.w, sec.h, sec.w, 0, y + sec.h / 2, 0);
      y += sec.h;
      addBox(group, M.steelLight, sec.w + 0.04, 0.035, sec.w + 0.04, 0, y, 0); // setback ledge
    }
    // y = 1.54 at the top section roof.
    addBox(group, M.steelDark, 0.70, 0.09, 0.70, 0, 1.585, 0); // crown
    const crownRing = new THREE.Mesh(
      G.crownRing,
      new THREE.MeshBasicMaterial({ color: 0xd8b45e, transparent: true, opacity: 0.6 })
    );
    crownRing.rotation.x = Math.PI / 2;
    crownRing.position.y = 1.65;
    group.add(crownRing);
    addCyl(group, M.steelLight, 0.028, 0.10, 0, 1.65, 0);
    const beacon = addSphere(group, emissiveMat(0xff5252, 1.0), 0.055, 0, 1.70, 0);
    group.userData.beacon = beacon;
    group.userData.centerOffset = new THREE.Vector3(0, 0.85, 0);
  }

  applyVisualScale(group, type);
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
  // origin. Muzzle at the turret head height (LASER_HEAD_Y = 0.82);
  // barrel tip 0.56 ahead of the head centre.
  const ty = laserAimY(target);
  _dir.set(target.x - tower.wx, ty - LASER_HEAD_Y, target.z - tower.wz);
  const muzzle = _v1.copy(_dir).normalize().multiplyScalar(0.46); // barrel tip at R18 scale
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
  spawnSmoke(target.x, ty, target.z, 3);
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
      t.mesh.userData.mastLight.material.emissiveIntensity = 0.9 + Math.sin(state.gameTime * 6 + t.wx * 3.1) * 0.5;
    }
    // Laser hero animation: spinning radar, blinking beacon, pulsing core
    if (t.mesh.userData.radar) t.mesh.userData.radar.rotation.y += dt * 3.5;
    if (t.mesh.userData.beacon) {
      t.mesh.userData.beacon.material.emissiveIntensity = 0.85 + Math.sin(state.gameTime * 5 + t.wx) * 0.45;
    }
    if (t.mesh.userData.core) {
      // Pulse around the core's real diameter (0.13) — scaling to ~1
      // here was the dia-1 glowing ball that swallowed the turret.
      const p = 1 + Math.sin(state.gameTime * 6) * 0.15;
      t.mesh.userData.core.scale.setScalar((t.mesh.userData.core.userData.baseDia ?? 0.13) * p);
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
        b.position.z = LASER_BARREL_Z - t.mesh.userData.recoil * 0.08;
      }
    }

    if (t.type === 'FreezeTower' && t.mesh.userData.body) {
      t.mesh.userData.body.rotation.y += dt * 1.5;
      if (t.mesh.userData.iceRing) t.mesh.userData.iceRing.rotation.z += dt * 2;
      if (t.mesh.userData.frostMat) {
        t.mesh.userData.frostMat.emissiveIntensity = 0.38 + Math.sin(state.gameTime * 3) * 0.14;
      }
    }
    if (t.type === 'RepelTower' && t.mesh.userData.rings) {
      for (const r of t.mesh.userData.rings) r.rotation.z += dt * 2;
      if (t.mesh.userData.dishCore) {
        // Pulse around the orb's real diameter (0.20), never to dia 1.
        const p = 1 + Math.sin(state.gameTime * 5) * 0.18;
        t.mesh.userData.dishCore.scale.setScalar((t.mesh.userData.dishCore.userData.baseDia ?? 0.20) * p);
      }
      if (t.mesh.userData.antennaLight) {
        t.mesh.userData.antennaLight.material.emissiveIntensity = 0.85 + Math.sin(state.gameTime * 4 + t.wz) * 0.45;
      }
      // ROUND 13 — the deflection-zone ring on the water, scaled to the
      // tower's actual range (so the CheungKong +10 shows) and breathing
      // gently so it reads without shouting.
      if (t.mesh.userData.repelRangeRing) {
        // ROUND 18: ring only when relevant — fades in while a storm is
        // inside or approaching the zone (nearest within 1.6x range),
        // invisible in normal views (R17's permanent arcs crossed the
        // airport/sea unexplained). Radius stays exactly t.range.
        const ring = t.mesh.userData.repelRangeRing;
        ring.scale.setScalar(t.range);
        let nearD = Infinity;
        for (const e of enemies) {
          if (!e.alive) continue;
          const d = Math.hypot(e.x - t.wx, e.z - t.wz);
          if (d < nearD) nearD = d;
        }
        const target = nearD < t.range ? 0.16
          : nearD < t.range * 1.6 ? 0.07 : 0;
        const cur = ring.material.opacity;
        const next = cur + (target - cur) * Math.min(1, dt * 3);
        ring.material.opacity = next;
        ring.visible = next > 0.004;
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
// Effect scale matched to the smaller structures: freeze beam core
// dia 0.076, glow dia 0.18; repel pulse rings grow to outer radius
// ~0.36 / ~0.46; the repel wave is a thin fading ring whose final
// radius is EXACTLY the gameplay range (45, or 55 with CheungKong;
// spawnShockwaveRing final radius = 2.4 x scale). Beam origins match
// the mesh heights (crystal 0.78, dish 0.76) and targets sit at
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
      spawnBurst(target.x, ty, target.z, 0xb3e5fc, 7, 1.1);
      spawnImpactRing(target.x, ty, target.z, wx, wz, 0x7dd3fc, 0.85);
      tower._frostTimer = 0.15;
    }
    tower._freezeLastStart.copy(_beamStart);
    tower._freezeLastEnd.copy(_beamEnd);
    return;
  }

  const group = new THREE.Group();
  scene.add(group);
  group.add(makeBeamLine(_beamStart, _beamEnd, 0xc8ffff, 0.9));
  group.add(makeBeamTube(_beamStart, _beamEnd, 0.042, 0x35c4e8, 0.6)); // core dia 0.084
  group.add(makeBeamTube(_beamStart, _beamEnd, 0.095, 0x7dd3fc, 0.15)); // glow dia 0.19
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
  const tube = makeBeamTube(start, end, 0.028, 0x35c4e8, 0.22);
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
    spawnShockwaveRing(tower.wx, 0.18, tower.wz, 0xff8a3d, tower.range / 2.4);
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
    spawnBurst(target.x, ty, target.z, 0xffb74d, 6, 1.1);
    spawnImpactRing(target.x, ty, target.z, tower.wx, tower.wz, 0xff8a3d, 0.85);
  }
}

function spawnRepelRing(start, dirNorm, len, life, color, opacity, slow) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const ring = new THREE.Mesh(repelPulseGeom, mat);
  ring.position.copy(start).addScaledVector(dirNorm, 0.28);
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
        if (m.emissive) m.emissiveIntensity = 0.85 + Math.sin(t * 4 + i * 2.1 + b.wx) * 0.45;
      }
    }
    if (ud.beacon) {
      const m = ud.beacon.material;
      if (m.emissive) m.emissiveIntensity = 0.85 + Math.sin(t * 4 + b.wx) * 0.45;
    }
    if (ud.antennaLight) {
      const m = ud.antennaLight.material;
      if (m.emissive) m.emissiveIntensity = 0.85 + Math.sin(t * 5 + b.wz) * 0.45;
    }
    // Nuclear green glow rings pulse
    if (ud.glowRings) {
      for (let i = 0; i < ud.glowRings.length; i++) {
        ud.glowRings[i].material.opacity = 0.22 + Math.sin(t * 2 + i * 1.3) * 0.09;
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

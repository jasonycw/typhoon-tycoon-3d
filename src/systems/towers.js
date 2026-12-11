import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { state, getStructConfig } from '../core/state.js';
import { enemies, damageEnemy } from './enemies.js';
import { effects, spawnBurst, spawnLaserBeam, spawnLaserMuzzle, spawnLaserImpact, spawnImpactRing, spawnShockwaveRing, spawnSmoke, laserAimY } from './effects.js';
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

// Visual heights (gameplay radii/range/damage live in config.js and are untouched):
//   LaserTower  turret head y = 2.0 (muzzle math in fireLaser / spawnLaserMuzzle uses 2.0)
//   FreezeTower crystal centre y = 2.0 (freeze beam starts there)
//   RepelTower  dish head y = 2.3 (repel pulses start there)

// ==================== SHARED GEOMETRIES & MATERIALS ====================
// Geometries are created once and reused by every structure of that type.
// Dimensions are VISUAL ONLY. NOTE: game.js animates construction via
// mesh.scale 0.01 -> 1, so structures are enlarged here by bigger geometry,
// never by group.scale.
const G = {
  // Laser boat
  pontoon: new THREE.CylinderGeometry(1.3, 1.45, 0.34, 8),
  pontoonRim: new THREE.TorusGeometry(1.3, 0.07, 8, 24),
  hull: new THREE.CylinderGeometry(1.15, 0.8, 0.5, 8),
  hullStripe: new THREE.TorusGeometry(1.02, 0.045, 8, 24),
  deck: new THREE.CylinderGeometry(1.2, 1.2, 0.08, 8),
  bowWedge: new THREE.ConeGeometry(0.85, 0.55, 4),
  railPost: new THREE.CylinderGeometry(0.02, 0.02, 0.34, 4),
  railRing: new THREE.TorusGeometry(1.14, 0.02, 6, 24),
  mastPole: new THREE.CylinderGeometry(0.035, 0.05, 2.6, 6),
  mastLight: new THREE.SphereGeometry(0.08, 8, 8),
  laserBase: new THREE.CylinderGeometry(0.75, 0.95, 0.85, 8),
  laserBridge: new THREE.BoxGeometry(0.9, 0.42, 0.7),
  laserBridgeWin: new THREE.BoxGeometry(0.92, 0.14, 0.5),
  laserHead: new THREE.BoxGeometry(0.75, 0.5, 0.9),
  laserSight: new THREE.BoxGeometry(0.2, 0.3, 0.3),
  laserBarrel: new THREE.CylinderGeometry(0.09, 0.12, 1.1, 8),
  laserCore: new THREE.SphereGeometry(0.19, 10, 10),
  radarBar: new THREE.BoxGeometry(0.95, 0.06, 0.14),
  radarFin: new THREE.BoxGeometry(0.08, 0.3, 0.08),
  beaconBall: new THREE.SphereGeometry(0.09, 8, 8),
  // Freeze
  freezeBase: new THREE.CylinderGeometry(0.8, 0.95, 0.5, 8),
  freezePlatform: new THREE.CylinderGeometry(0.95, 1.05, 0.18, 6),
  freezeCrystal: new THREE.OctahedronGeometry(0.8),
  freezeShard: new THREE.OctahedronGeometry(0.38),
  freezeSpike: new THREE.ConeGeometry(0.13, 1.3, 6),
  freezeRing: new THREE.TorusGeometry(1.0, 0.07, 8, 32),
  freezeHalo: new THREE.TorusGeometry(1.28, 0.04, 8, 32),
  frostDisc: new THREE.CircleGeometry(1.05, 24),
  // Repel
  repelBase: new THREE.CylinderGeometry(0.95, 1.05, 0.5, 8),
  repelPole: new THREE.CylinderGeometry(0.1, 0.15, 1.0, 6),
  repelDish: new THREE.CylinderGeometry(0.14, 1.05, 0.55, 20, 1, true),
  repelOrb: new THREE.SphereGeometry(0.3, 12, 12),
  repelFeed: new THREE.CylinderGeometry(0.02, 0.02, 0.7, 4),
  repelAntenna: new THREE.CylinderGeometry(0.025, 0.04, 2.4, 6),
  repelSideAntenna: new THREE.CylinderGeometry(0.02, 0.03, 0.85, 4),
  repelRing: new THREE.TorusGeometry(1, 0.05, 8, 32),
  // Nuclear twin cooling towers (lathe profile shared by both towers)
  nukeTower: (() => {
    const pts = [
      new THREE.Vector2(0.95, 0), new THREE.Vector2(0.82, 0.8),
      new THREE.Vector2(0.78, 1.5), new THREE.Vector2(0.72, 2.3)
    ];
    return new THREE.LatheGeometry(pts, 28);
  })(),
  nukeRim: new THREE.TorusGeometry(0.72, 0.05, 8, 28),
  nukeGlow: new THREE.TorusGeometry(0.98, 0.05, 8, 28),
  nukeTopDisc: new THREE.CircleGeometry(0.7, 24),
  nukeDome: new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)
};
const unitCylinderGeom = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const repelPulseGeom = new THREE.TorusGeometry(0.3, 0.035, 8, 32);
// ROUND 13 — thin flat ring (0.99-1.0 of unit radius) scaled to the repel
// range: the visible boundary of the deflection zone, drawn on the water.
const repelRangeGeom = new THREE.RingGeometry(0.99, 1.0, 64);
export const sharedTowerGeoms = new Set([...Object.values(G), unitCylinderGeom, repelPulseGeom, repelRangeGeom]);

// Shared static materials (never animated per-instance, so sharing is safe).
const M = {
  hullDark: new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.6, metalness: 0.4 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x607d8b, roughness: 0.35, metalness: 0.7 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.5, metalness: 0.6 }),
  steelLight: new THREE.MeshStandardMaterial({ color: 0x90a4ae, roughness: 0.4, metalness: 0.7 }),
  deckGrey: new THREE.MeshStandardMaterial({ color: 0x455a64, roughness: 0.6, metalness: 0.4 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0x8d9aa5, roughness: 0.9, metalness: 0.05 }),
  brick: new THREE.MeshStandardMaterial({ color: 0x8d6e63, roughness: 0.85, metalness: 0.05 }),
  roofBrown: new THREE.MeshStandardMaterial({ color: 0x6d4c41, roughness: 0.9, metalness: 0.05 }),
  white: new THREE.MeshStandardMaterial({ color: 0xeceff1, roughness: 0.5, metalness: 0.2 }),
  nukeWall: new THREE.MeshStandardMaterial({ color: 0xcfd8dc, roughness: 0.7, metalness: 0.25, side: THREE.DoubleSide }),
  nukeDark: new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.85, metalness: 0.15, side: THREE.DoubleSide }),
  gold: new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.3, metalness: 0.9 }),
  teal: new THREE.MeshStandardMaterial({ color: 0x00897b, roughness: 0.4, metalness: 0.5 })
};

function std(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.45, ...opts });
}

function emissiveMat(color, intensity = 1.2) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity });
}

// Lit-window canvas texture for the CheungKong skyscraper: one shared texture,
// used as both map and emissiveMap so the windows glow at dusk.
function createTowerWindowTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#18242f';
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
      if (Math.random() < 0.62) {
        ctx.fillStyle = lit[Math.floor(Math.random() * lit.length)];
        ctx.globalAlpha = 0.75 + Math.random() * 0.25;
      } else {
        ctx.fillStyle = '#0b1218';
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
  emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.6
});

function makePontoon(accentColor) {
  const group = new THREE.Group();
  const base = new THREE.Mesh(G.pontoon, M.hullDark);
  base.position.y = 0.17; // spans 0.0–0.34: sits on the waterline
  group.add(base);
  const rim = new THREE.Mesh(G.pontoonRim, emissiveMat(accentColor, 0.7));
  rim.position.y = 0.34;
  rim.rotation.x = Math.PI / 2;
  group.add(rim);
  return group;
}

// Boat hull below the pontoon so the Laser Tower reads as a vessel, not a
// hovering disc. Hull bottom sits slightly below the waterline (y < 0).
// Bow wedge at +z gives the footprint an elongated boat shape from above.
function makeLaserHull(accentColor) {
  const group = new THREE.Group();
  const hull = new THREE.Mesh(G.hull, M.hullDark);
  hull.position.y = -0.12; // spans -0.37–0.13
  group.add(hull);
  const stripe = new THREE.Mesh(G.hullStripe, emissiveMat(accentColor, 0.7));
  stripe.position.y = -0.12;
  stripe.rotation.x = Math.PI / 2;
  group.add(stripe);
  const bow = new THREE.Mesh(G.bowWedge, M.hullDark);
  bow.rotation.x = Math.PI / 2;
  // Local Y is the cone axis (-> world +Z, the bow point); local Z becomes
  // world Y, so squash it flat and stretch it forward: a low pointed nose.
  bow.scale.set(1, 1.5, 0.35);
  bow.position.set(0, 0.15, 1.45);
  group.add(bow);
  const deck = new THREE.Mesh(G.deck, M.deckGrey);
  deck.position.y = 0.38; // spans 0.34–0.42, caps the pontoon
  group.add(deck);
  // Deck railings: 8 posts + a ring rail, so the deck reads from the side.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const post = new THREE.Mesh(G.railPost, M.steelLight);
    post.position.set(Math.cos(a) * 1.14, 0.59, Math.sin(a) * 1.14);
    group.add(post);
  }
  const rail = new THREE.Mesh(G.railRing, M.steelLight);
  rail.position.y = 0.76;
  rail.rotation.x = Math.PI / 2;
  group.add(rail);
  // Tall stern mast with a blinking light — the tower's vertical silhouette.
  const mast = new THREE.Mesh(G.mastPole, M.steelLight);
  mast.position.set(-0.95, 1.7, -0.5); // spans 0.4–3.0
  group.add(mast);
  const light = new THREE.Mesh(G.mastLight, emissiveMat(0xff1744, 2));
  light.position.set(-0.95, 3.05, -0.5);
  group.add(light);
  group.userData.mastLight = light;
  return group;
}

// ==================== TOWER MESHES ====================
export function createTowerMesh(type) {
  const group = new THREE.Group();
  const cfg = getStructConfig(type);

  if (type === 'LaserTower') {
    // Total height ~3.1 (hull -0.37 … mast light 3.05); boat footprint ~2.9 long.
    const hullGroup = makeLaserHull(0x4fc3f7);
    group.add(hullGroup);
    group.userData.mastLight = hullGroup.userData.mastLight;
    group.add(makePontoon(0x4fc3f7));
    // Armoured base + bridge block with a lit window band
    const base = new THREE.Mesh(G.laserBase, M.deckGrey);
    base.position.y = 0.85; // spans 0.42–1.27
    group.add(base);
    const bridge = new THREE.Mesh(G.laserBridge, M.steel);
    bridge.position.set(0, 1.48, -0.35); // spans 1.27–1.69
    group.add(bridge);
    const bridgeWin = new THREE.Mesh(
      G.laserBridgeWin,
      new THREE.MeshStandardMaterial({ color: 0xfff9c4, emissive: 0xffeb3b, emissiveIntensity: 0.8 })
    );
    bridgeWin.position.set(0, 1.52, -0.35);
    group.add(bridgeWin);
    // Rotating turret head with twin barrels that aim + recoil.
    // Head centre y = 2.0 — muzzle math in fireLaser / spawnLaserMuzzle uses 2.0.
    const head = new THREE.Group();
    head.position.y = 2.0; // head box spans 1.75–2.25
    const headBox = new THREE.Mesh(G.laserHead, M.steel);
    head.add(headBox);
    const sight = new THREE.Mesh(G.laserSight, M.steelDark);
    sight.position.set(0, 0.4, -0.15); // top of head ~2.4
    head.add(sight);
    const core = new THREE.Mesh(G.laserCore, emissiveMat(0xffeb3b, 1.4));
    core.position.set(0, 0.08, 0.18);
    head.add(core);
    const barrels = [];
    for (const sx of [-0.19, 0.19]) {
      const barrel = new THREE.Mesh(G.laserBarrel, std(0x4fc3f7, { emissive: 0x4fc3f7, emissiveIntensity: 0.5, metalness: 0.8, roughness: 0.2 }));
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(sx, 0.03, 0.72); // tip ~1.27 ahead of head centre
      head.add(barrel);
      barrels.push(barrel);
    }
    // Spinning radar bar + blinking beacon on top of the head
    const radar = new THREE.Group();
    radar.position.y = 0.55;
    const bar = new THREE.Mesh(G.radarBar, M.white);
    radar.add(bar);
    const fin = new THREE.Mesh(G.radarFin, M.steelDark);
    fin.position.y = 0.16;
    radar.add(fin);
    head.add(radar);
    const beacon = new THREE.Mesh(G.beaconBall, emissiveMat(0xff1744, 2));
    beacon.position.y = 0.78; // ~2.78 world
    head.add(beacon);
    group.add(head);
    group.userData.turret = head;
    group.userData.barrels = barrels;
    group.userData.recoil = 0;
    group.userData.radar = radar;
    group.userData.beacon = beacon;
    group.userData.core = core;
    group.userData.centerOffset = new THREE.Vector3(0, 1.4, 0);
  } else if (type === 'FreezeTower') {
    // Total height ~3.0: hex platform, ice spikes, spinning crystal cluster,
    // main ring + tilted halo. From above: a hexagonal star of ice.
    group.add(makePontoon(0x81d4fa));
    const base = new THREE.Mesh(G.freezeBase, M.steelDark);
    base.position.y = 0.6; // spans 0.35–0.85
    group.add(base);
    const platform = new THREE.Mesh(G.freezePlatform, std(0x90a4ae, { roughness: 0.4, metalness: 0.5 }));
    platform.position.y = 0.94; // spans 0.85–1.03
    group.add(platform);
    // Three tall ice spikes around the platform — vertical read + star footprint
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const spike = new THREE.Mesh(
        G.freezeSpike,
        new THREE.MeshStandardMaterial({ color: 0xb3e5fc, emissive: 0x4fc3f7, emissiveIntensity: 0.4, roughness: 0.15, metalness: 0.3 })
      );
      spike.position.set(Math.cos(a) * 0.8, 1.6, Math.sin(a) * 0.8);
      spike.rotation.z = -Math.cos(a) * 0.22;
      spike.rotation.x = Math.sin(a) * 0.22;
      group.add(spike);
    }
    // Frost glow disc on the platform
    const frostDisc = new THREE.Mesh(
      G.frostDisc,
      new THREE.MeshBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
    );
    frostDisc.rotation.x = -Math.PI / 2;
    frostDisc.position.y = 1.04;
    group.add(frostDisc);
    // Spinning multi-facet crystal cluster, centre y = 2.0 (freeze beam starts there)
    const frostMat = new THREE.MeshStandardMaterial({ color: 0x81d4fa, emissive: 0x4fc3f7, emissiveIntensity: 0.6, roughness: 0.15, metalness: 0.4 });
    const crystal = new THREE.Group();
    crystal.position.y = 2.0;
    const main = new THREE.Mesh(G.freezeCrystal, frostMat);
    crystal.add(main);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const shard = new THREE.Mesh(G.freezeShard, frostMat);
      shard.position.set(Math.cos(a) * 0.55, (i % 2 === 0 ? 0.35 : -0.35), Math.sin(a) * 0.55);
      shard.rotation.set(i * 0.7, a, 0.4);
      crystal.add(shard);
    }
    const topShard = new THREE.Mesh(G.freezeShard, frostMat);
    topShard.position.y = 0.95; // tip ~3.0
    topShard.scale.setScalar(0.8);
    crystal.add(topShard);
    group.add(crystal);
    // Main ring + tilted halo ring, spinning together
    const iceRing = new THREE.Group();
    iceRing.position.y = 2.0;
    const ring = new THREE.Mesh(
      G.freezeRing,
      new THREE.MeshBasicMaterial({ color: 0xb3e5fc, transparent: true, opacity: 0.75 })
    );
    ring.rotation.x = Math.PI / 2;
    iceRing.add(ring);
    const halo = new THREE.Mesh(
      G.freezeHalo,
      new THREE.MeshBasicMaterial({ color: 0x81d4fa, transparent: true, opacity: 0.55 })
    );
    halo.rotation.x = Math.PI / 2 + 0.6;
    iceRing.add(halo);
    group.add(iceRing);
    group.userData.body = crystal;
    group.userData.iceRing = iceRing;
    group.userData.frostMat = frostMat;
    group.userData.centerOffset = new THREE.Vector3(0, 1.6, 0);
  } else if (type === 'RepelTower') {
    // Total height ~3.3: big tracking dish + orange core, 3 rotating rings,
    // tall antenna mast. From above: a large dish circle with a glowing core.
    group.add(makePontoon(0xff8a65));
    const base = new THREE.Mesh(G.repelBase, M.steelDark);
    base.position.y = 0.6; // spans 0.35–0.85
    group.add(base);
    const pole = new THREE.Mesh(G.repelPole, M.steelLight);
    pole.position.y = 1.35; // spans 0.85–1.85
    group.add(pole);
    // Tall antenna mast beside the dish — vertical silhouette + blinking tip
    const antenna = new THREE.Mesh(G.repelAntenna, M.steelLight);
    antenna.position.set(-0.72, 2.05, -0.55); // spans 0.85–3.25
    group.add(antenna);
    const antennaLight = new THREE.Mesh(G.beaconBall, emissiveMat(0xff8a00, 2));
    antennaLight.position.set(-0.72, 3.3, -0.55);
    group.add(antennaLight);
    // Four angled side antennae around the base — cross footprint from above
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const sa = new THREE.Mesh(G.repelSideAntenna, M.steelLight);
      sa.position.set(Math.cos(a) * 0.85, 1.2, Math.sin(a) * 0.85);
      sa.rotation.z = -Math.cos(a) * 0.5;
      sa.rotation.x = Math.sin(a) * 0.5;
      group.add(sa);
    }
    // Rotating dish head that faces its target; head centre y = 2.3
    const head = new THREE.Group();
    head.position.y = 2.3;
    const dish = new THREE.Mesh(
      G.repelDish,
      new THREE.MeshStandardMaterial({ color: 0xffd54f, emissive: 0xff8a00, emissiveIntensity: 0.35, metalness: 0.7, roughness: 0.3, side: THREE.DoubleSide })
    );
    dish.rotation.x = Math.PI / 3.2;
    head.add(dish);
    const orb = new THREE.Mesh(G.repelOrb, emissiveMat(0xff6d00, 1.6));
    orb.position.y = 0.2;
    head.add(orb);
    const feed = new THREE.Mesh(G.repelFeed, M.steelLight);
    feed.position.y = 0.55;
    feed.rotation.x = Math.PI / 3.2;
    head.add(feed);
    const feedTip = new THREE.Mesh(G.beaconBall, emissiveMat(0xffe082, 1.5));
    feedTip.scale.setScalar(0.7);
    feedTip.position.set(0, 0.72, 0.42);
    head.add(feedTip);
    group.add(head);
    group.userData.atField = head;
    group.userData.dishCore = orb;
    group.userData.antennaLight = antennaLight;
    const rings = [];
    const ringRadii = [0.65, 0.9, 1.15];
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(
        G.repelRing,
        new THREE.MeshBasicMaterial({ color: 0xffab40, transparent: true, opacity: 0.6 - i * 0.15 })
      );
      r.scale.setScalar(ringRadii[i]);
      r.position.y = 0.95 + i * 0.42;
      r.rotation.x = Math.PI / 2 + i * 0.25;
      group.add(r);
      rings.push(r);
    }
    group.userData.rings = rings;
    group.userData.centerOffset = new THREE.Vector3(0, 1.5, 0);
    // ROUND 13 — the deflection zone, drawn on the water: a thin orange
    // ring at the repel range (scaled to t.range in updateTowers, so the
    // CheungKong +10 boost shows). Pulsing opacity; the expanding wave in
    // updateRepelPulse is the second half of the same signal.
    const rangeRing = new THREE.Mesh(
      repelRangeGeom,
      new THREE.MeshBasicMaterial({ color: 0xff8a00, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false })
    );
    rangeRing.rotation.x = -Math.PI / 2;
    rangeRing.position.y = 0.15;
    group.add(rangeRing);
    group.userData.repelRangeRing = rangeRing;
  }

  group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  return group;
}

// ==================== BUILDING MESHES ====================
export function createBuildingMesh(type) {
  const group = new THREE.Group();

  if (type === 'PowerPlant') {
    // Multi-building complex: main hall + second hall + annex, 4 chimneys +
    // 1 tall banded stack with beacons. Footprint ~3.0 x 2.4, height ~2.5.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.18, 2.4), M.concrete);
    plinth.position.y = 0.09;
    group.add(plinth);
    const hallMat = std(0x66bb6a, { roughness: 0.6, metalness: 0.1 });
    const hall = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.1, 1.6), hallMat);
    hall.position.set(-0.4, 0.73, 0);
    group.add(hall);
    const hallRoof = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.1, 1.66), M.steelDark);
    hallRoof.position.set(-0.4, 1.33, 0);
    group.add(hallRoof);
    const hall2 = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.85, 1.2), std(0x43a047, { roughness: 0.6, metalness: 0.1 }));
    hall2.position.set(0.85, 0.6, -0.35);
    group.add(hall2);
    const hall2Roof = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.09, 1.26), M.steelDark);
    hall2Roof.position.set(0.85, 1.07, -0.35);
    group.add(hall2Roof);
    const annex = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.6, 0.9), std(0x81c784, { roughness: 0.65, metalness: 0.1 }));
    annex.position.set(0.8, 0.48, 0.6);
    group.add(annex);
    // Lit window strips on the halls
    const winMat = new THREE.MeshStandardMaterial({ color: 0xfff9c4, emissive: 0xffee58, emissiveIntensity: 0.7 });
    for (const [x, y, z, w] of [[-0.4, 0.95, 0.81, 1.6], [-0.4, 0.6, 0.81, 1.6], [0.85, 0.75, 0.26, 1.0]]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, 0.03), winMat);
      strip.position.set(x, y, z);
      group.add(strip);
    }
    // Roof cooling pipes
    const pipeMat = std(0x78909c, { roughness: 0.9 });
    for (const [x, z] of [[-0.9, 0.2], [-0.2, -0.4]]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.1, 8), pipeMat);
      pipe.rotation.z = Math.PI / 2;
      pipe.position.set(x, 1.45, z);
      group.add(pipe);
    }
    // 4 chimneys on the main hall roof + 1 tall banded stack
    const chimneyGeom = new THREE.CylinderGeometry(0.13, 0.2, 1.0, 8);
    const chimneyPositions = [[-1.15, 1.35, -0.5], [-0.15, 1.35, -0.5], [-1.15, 1.35, 0.5], [-0.15, 1.35, 0.5]];
    for (const pos of chimneyPositions) {
      const pipe = new THREE.Mesh(chimneyGeom, pipeMat);
      pipe.position.set(pos[0], pos[1] + 0.5, pos[2]); // spans 1.35–2.35
      group.add(pipe);
    }
    const stackBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.4, 8), new THREE.MeshStandardMaterial({ color: 0xef5350, roughness: 0.8 }));
    stackBase.position.set(0.85, 1.8, -0.35); // spans 1.1–2.5
    group.add(stackBase);
    const stackBand = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.25, 8), M.white);
    stackBand.position.set(0.85, 2.1, -0.35);
    group.add(stackBand);
    const beacons = [];
    for (const [x, y, z] of [[0.85, 2.56, -0.35], [-1.15, 2.42, -0.5]]) {
      const b = new THREE.Mesh(G.beaconBall, emissiveMat(0xff5252, 2));
      b.position.set(x, y, z);
      group.add(b);
      beacons.push(b);
    }
    group.userData.beacons = beacons;
    group.userData.smokePositions = [
      ...chimneyPositions.map(p => new THREE.Vector3(p[0], p[1] + 1.0, p[2])),
      new THREE.Vector3(0.85, 2.55, -0.35)
    ];
    group.userData.hasSmoke = true;
    group.userData.centerOffset = new THREE.Vector3(0, 0.9, 0);
  } else if (type === 'NuclearPlant') {
    // TWIN cooling towers + reactor building with dome + green glow rings.
    // Footprint ~3.2 x 2.0, towers 2.3 tall.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.15, 2.0), M.concrete);
    plinth.position.y = 0.075;
    group.add(plinth);
    const glowRings = [];
    for (const sx of [-0.95, 0.95]) {
      const tower = new THREE.Mesh(G.nukeTower, M.nukeWall);
      tower.position.set(sx, 0.15, -0.15); // spans 0.15–2.45
      group.add(tower);
      const inner = new THREE.Mesh(G.nukeTower, M.nukeDark);
      inner.scale.setScalar(0.96);
      inner.position.set(sx, 0.16, -0.15);
      group.add(inner);
      const rim = new THREE.Mesh(G.nukeRim, M.steelLight);
      rim.position.set(sx, 2.45, -0.15);
      rim.rotation.x = Math.PI / 2;
      group.add(rim);
      const topDisc = new THREE.Mesh(
        G.nukeTopDisc,
        new THREE.MeshBasicMaterial({ color: 0x0a1826, side: THREE.DoubleSide })
      );
      topDisc.rotation.x = -Math.PI / 2;
      topDisc.position.set(sx, 2.44, -0.15);
      group.add(topDisc);
      const glow = new THREE.Mesh(
        G.nukeGlow,
        new THREE.MeshBasicMaterial({ color: 0x00e676, transparent: true, opacity: 0.55 })
      );
      glow.position.set(sx, 0.2, -0.15);
      glow.rotation.x = Math.PI / 2;
      group.add(glow);
      glowRings.push(glow);
    }
    group.userData.glowRings = glowRings;
    // Reactor building between the towers, with a dome
    const reactor = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.1), std(0x78909c, { roughness: 0.6, metalness: 0.3 }));
    reactor.position.set(0, 0.6, 0.55);
    group.add(reactor);
    const dome = new THREE.Mesh(G.nukeDome, M.teal);
    dome.position.set(0, 1.05, 0.55);
    group.add(dome);
    const domeTip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6), M.steelLight);
    domeTip.position.set(0, 1.65, 0.55);
    group.add(domeTip);
    // Vapour wisps from both tower tops (2 points each)
    group.userData.smokePositions = [
      new THREE.Vector3(-0.95, 2.5, -0.15),
      new THREE.Vector3(-0.65, 2.5, 0.1),
      new THREE.Vector3(0.95, 2.5, -0.15),
      new THREE.Vector3(0.65, 2.5, 0.1)
    ];
    group.userData.hasSmoke = true;
    group.userData.smokeChance = 0.8;
    group.userData.centerOffset = new THREE.Vector3(0, 1.1, 0);
  } else if (type === 'University') {
    // Main hall + clock tower + dome + flags. Footprint ~2.8 x 2.2, spire ~2.85.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.15, 2.2), M.concrete);
    plinth.position.y = 0.075;
    group.add(plinth);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 1.55), M.brick);
    body.position.y = 0.7; // spans 0.15–1.25
    group.add(body);
    const windowMat = new THREE.MeshStandardMaterial({ color: 0xffe0b2, emissive: 0xffe0b2, emissiveIntensity: 0.35 });
    const windowGeom = new THREE.BoxGeometry(0.13, 0.17, 0.02);
    for (let side = -1; side <= 1; side += 2) {
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 4; col++) {
          const w = new THREE.Mesh(windowGeom, windowMat);
          w.position.set(-0.7 + col * 0.46, 0.47 + row * 0.34, side * 0.78);
          group.add(w);
        }
      }
    }
    // Front portico: 4 columns + pediment + steps
    const colGeom = new THREE.CylinderGeometry(0.07, 0.08, 0.7, 8);
    for (let i = 0; i < 4; i++) {
      const col = new THREE.Mesh(colGeom, M.white);
      col.position.set(-0.75 + i * 0.5, 0.5, 0.92);
      group.add(col);
    }
    const pediment = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 0.3), M.white);
    pediment.position.set(0, 0.92, 0.92);
    group.add(pediment);
    const steps = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 0.5), M.concrete);
    steps.position.set(0, 0.21, 1.0);
    group.add(steps);
    // Pitched roof
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-1.15, 0);
    roofShape.lineTo(0, 0.5);
    roofShape.lineTo(1.15, 0);
    roofShape.lineTo(-1.15, 0);
    const roofMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roofShape, { depth: 1.6, bevelEnabled: false }),
      M.roofBrown
    );
    roofMesh.position.set(0, 1.25, -0.8);
    group.add(roofMesh);
    // Dome on the roof centre-left + finial
    const dome = new THREE.Mesh(G.nukeDome, M.gold);
    dome.scale.setScalar(0.9);
    dome.position.set(-0.45, 1.55, 0);
    group.add(dome);
    const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 6), M.gold);
    finial.position.set(-0.45, 2.1, 0);
    group.add(finial);
    // Clock tower + spire at the right end
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.15, 0.45), M.brick);
    towerBase.position.set(0.72, 1.82, 0); // spans 1.25–2.4
    group.add(towerBase);
    const clockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 });
    for (const [x, z, ry] of [[0.95, 0, Math.PI / 2], [0.72, 0.23, 0]]) {
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.12, 12), clockMat);
      face.position.set(x, 2.2, z);
      face.rotation.y = ry;
      group.add(face);
    }
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.45, 6), M.roofBrown);
    spire.position.set(0.72, 2.62, 0); // top ~2.85
    group.add(spire);
    // Two waving flags on the roof
    const flags = [];
    const flagMat = new THREE.MeshStandardMaterial({ color: 0x7e57c2, side: THREE.DoubleSide, roughness: 0.8 });
    const flagMat2 = new THREE.MeshStandardMaterial({ color: 0xffd54f, side: THREE.DoubleSide, roughness: 0.8 });
    const poleGeom = new THREE.CylinderGeometry(0.02, 0.02, 0.7, 4);
    const flagGeom = new THREE.PlaneGeometry(0.3, 0.18);
    for (let i = 0; i < 2; i++) {
      const px = i === 0 ? -0.95 : 0.15;
      const pole = new THREE.Mesh(poleGeom, M.steelLight);
      pole.position.set(px, 1.9, -0.55);
      group.add(pole);
      const flag = new THREE.Mesh(flagGeom, i === 0 ? flagMat : flagMat2);
      flag.position.set(px + 0.16, 2.14, -0.55);
      group.add(flag);
      flags.push(flag);
    }
    group.userData.flags = flags;
    group.userData.centerOffset = new THREE.Vector3(0, 1.0, 0);
  } else if (type === 'ResearchCenter') {
    // Main lab + glass atrium + rotating radio dish + antenna mast with
    // blinking light. Footprint 2.0 x 2.0, mast ~2.7.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.15, 2.2), M.concrete);
    plinth.position.y = 0.075;
    group.add(plinth);
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.05, 1.9), std(0x90a4ae, { roughness: 0.6, metalness: 0.3 }));
    body.position.y = 0.675; // spans 0.15–1.2
    group.add(body);
    const windowMat = new THREE.MeshStandardMaterial({ color: 0xb0bec5, emissive: 0x4fc3f7, emissiveIntensity: 0.25 });
    const windowGeom = new THREE.BoxGeometry(0.17, 0.13, 0.02);
    for (let side = -1; side <= 1; side += 2) {
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          const w = new THREE.Mesh(windowGeom, windowMat);
          w.position.set(-0.46 + col * 0.46, 0.47 + row * 0.38, side * 0.96);
          group.add(w);
        }
      }
    }
    // Glass atrium on the front face
    const atrium = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.7, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x4fc3f7, emissive: 0x4fc3f7, emissiveIntensity: 0.45, transparent: true, opacity: 0.75, roughness: 0.2, metalness: 0.4 })
    );
    atrium.position.set(0, 0.55, 1.05);
    group.add(atrium);
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.09, 1.98), M.steelDark);
    roofSlab.position.y = 1.24;
    group.add(roofSlab);
    // Second lab block on the roof
    const block2 = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.9), std(0x78909c, { roughness: 0.6, metalness: 0.3 }));
    block2.position.set(-0.45, 1.55, -0.45);
    group.add(block2);
    // Roof vents
    const ventGeom = new THREE.BoxGeometry(0.25, 0.18, 0.25);
    for (const [x, z] of [[0.55, 0.5], [0.55, -0.55]]) {
      const vent = new THREE.Mesh(ventGeom, M.steelDark);
      vent.position.set(x, 1.37, z);
      group.add(vent);
    }
    // Main rotating radio dish
    const dishPole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.45, 6), M.steelLight);
    dishPole.position.set(0.45, 1.5, 0.45);
    group.add(dishPole);
    const dishGroup = new THREE.Group();
    dishGroup.position.set(0.45, 1.78, 0.45);
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.x = 0.6;
    dishGroup.add(tiltGroup);
    const dishProfile = [
      new THREE.Vector2(0.07, -0.09),
      new THREE.Vector2(0.22, -0.06),
      new THREE.Vector2(0.4, 0.03),
      new THREE.Vector2(0.58, 0.15)
    ];
    tiltGroup.add(new THREE.Mesh(
      new THREE.LatheGeometry(dishProfile, 24),
      new THREE.MeshStandardMaterial({ color: 0xb0bec5, roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide })
    ));
    const dishAntenna = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 4), M.steelLight);
    dishAntenna.position.y = 0.14;
    tiltGroup.add(dishAntenna);
    group.add(dishGroup);
    group.userData.dish = dishGroup;
    // Small fixed satellite dish on the second block
    const smallDish = new THREE.Mesh(
      new THREE.LatheGeometry([
        new THREE.Vector2(0.05, -0.05),
        new THREE.Vector2(0.16, -0.03),
        new THREE.Vector2(0.3, 0.08)
      ], 16),
      new THREE.MeshStandardMaterial({ color: 0xcfd8dc, roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide })
    );
    smallDish.position.set(-0.45, 1.95, -0.45);
    smallDish.rotation.x = 0.5;
    group.add(smallDish);
    // Antenna mast with blinking light — the building's vertical silhouette
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 1.3, 6), M.steelLight);
    mast.position.set(0.75, 1.9, -0.7); // spans 1.25–2.55
    group.add(mast);
    const antennaLight = new THREE.Mesh(G.beaconBall, emissiveMat(0xff1744, 2));
    antennaLight.position.set(0.75, 2.6, -0.7);
    group.add(antennaLight);
    group.userData.antennaLight = antennaLight;
    group.userData.centerOffset = new THREE.Vector3(0, 0.9, 0);
  } else if (type === 'CheungKong') {
    // Tall stepped skyscraper with lit-window texture, corner fins, crown and
    // beacon. Footprint 1.6 x 1.6 (podium), tower ~4.6 tall.
    const podium = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 1.6), M.steelDark);
    podium.position.y = 0.175;
    group.add(podium);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.5), M.gold);
    canopy.position.set(0, 0.42, 0.85);
    group.add(canopy);
    const sections = [
      { h: 1.1, w: 1.15, y: 0.9 },
      { h: 0.95, w: 1.02, y: 1.92 },
      { h: 0.9, w: 0.88, y: 2.85 },
      { h: 0.8, w: 0.74, y: 3.7 }
    ];
    for (const sec of sections) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(sec.w, sec.h, sec.w), towerWindowMat);
      box.position.y = sec.y;
      group.add(box);
      // Setback ledge between sections
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(sec.w + 0.06, 0.06, sec.w + 0.06), M.steelLight);
      ledge.position.y = sec.y + sec.h / 2;
      group.add(ledge);
    }
    // Corner fins run the full tower height — vertical lines from above
    const finGeom = new THREE.BoxGeometry(0.07, 3.75, 0.07);
    for (const [x, z] of [[-0.58, -0.58], [0.58, -0.58], [-0.58, 0.58], [0.58, 0.58]]) {
      const fin = new THREE.Mesh(finGeom, M.gold);
      fin.position.set(x, 2.22, z);
      group.add(fin);
    }
    const totalHeight = 4.1;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.16, 0.78), M.steelLight);
    crown.position.y = totalHeight + 0.08;
    group.add(crown);
    const crownRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.035, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.8 })
    );
    crownRing.position.y = totalHeight + 0.18;
    crownRing.rotation.x = Math.PI / 2;
    group.add(crownRing);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.032, 0.3, 6), M.steelLight);
    antenna.position.y = totalHeight + 0.3;
    group.add(antenna);
    const beacon = new THREE.Mesh(G.beaconBall, emissiveMat(0xff1744, 2));
    beacon.position.y = totalHeight + 0.48; // ~4.58
    group.add(beacon);
    group.userData.beacon = beacon;
    group.userData.centerOffset = new THREE.Vector3(0, 2.0, 0);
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
  // Aim into the cloud mass (laserAimY: 2.3 + 1.2 x storm scale), not at
  // the group's sea-level origin — the beam must strike the visible storm,
  // which towers up to ~21 world units at full size. Muzzle at the head
  // height (2.0); barrel tip ~1.1 ahead of centre.
  const ty = laserAimY(target);
  _dir.set(target.x - tower.wx, ty - 2.0, target.z - tower.wz);
  const aimDist = _dir.length();
  const muzzle = _v1.copy(_dir).normalize().multiplyScalar(1.1);
  const mx = tower.wx + muzzle.x;
  const my = 2.0 + muzzle.y;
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
        b.position.z = 0.72 - t.mesh.userData.recoil * 0.25;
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
        ring.material.opacity = 0.10 + Math.sin(state.gameTime * 2 + t.wx) * 0.05;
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
function updateFreezeBeam(tower, target, dt) {
  const wx = tower.wx, wz = tower.wz;
  const start = new THREE.Vector3(wx, 2.0, wz); // crystal centre height
  const end = new THREE.Vector3(target.x, 2.3, target.z);
  if (end.distanceTo(start) < 0.1) return;

  if (tower._beamGroup) {
    for (const line of tower._beamGroup.children) {
      if (!line.isLine) continue;
      const pos = line.geometry.attributes.position;
      pos.setXYZ(0, start.x, start.y, start.z);
      pos.setXYZ(1, end.x, end.y, end.z);
      pos.needsUpdate = true;
    }
    for (const child of tower._beamGroup.children) {
      if (child.userData?.freezeTube) updateBeamTube(child, start, end);
    }
    tower._freezeTrailTimer = (tower._freezeTrailTimer || 0) - dt;
    const changed = !tower._freezeLastEnd || tower._freezeLastEnd.distanceTo(end) > 0.08;
    if (tower._freezeTrailTimer <= 0) {
      spawnFreezeAfterimage(changed ? (tower._freezeLastStart || start) : start, changed ? (tower._freezeLastEnd || end) : end);
      tower._freezeTrailTimer = 0.08;
    }
    // Frost impact at the target, throttled like the trail timer — bright
    // burst + expanding ring so the freeze reads at region scale
    tower._frostTimer = (tower._frostTimer || 0) - dt;
    if (tower._frostTimer <= 0) {
      spawnBurst(target.x, 2.3, target.z, 0xb3e5fc, 10);
      spawnImpactRing(target.x, 2.3, target.z, wx, wz, 0x7dd3fc, 1.5);
      tower._frostTimer = 0.15;
    }
    tower._freezeLastStart = start.clone();
    tower._freezeLastEnd = end.clone();
    return;
  }

  const group = new THREE.Group();
  scene.add(group);
  group.add(makeBeamLine(start, end, 0xc8ffff, 1.0, 3));
  group.add(makeBeamLine(start, end, 0x00e5ff, 0.62, 7));
  group.add(makeBeamTube(start, end, 0.12, 0x00e5ff, 0.5)); // thick cyan core
  group.add(makeBeamTube(start, end, 0.22, 0x7dd3fc, 0.18)); // outer glow
  tower._freezeLastStart = start.clone();
  tower._freezeLastEnd = end.clone();
  tower._freezeTrailTimer = 0.08;
  tower._frostTimer = 0.15;
  tower._beamGroup = group;
}

function makeBeamLine(start, end, color, opacity, lineWidth = 1) {
  const geom = new THREE.BufferGeometry().setFromPoints([start, end]);
  const mat = new THREE.LineBasicMaterial({
    color, transparent: true, opacity, linewidth: lineWidth,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  return new THREE.Line(geom, mat);
}

function makeBeamTube(start, end, radius, color, opacity) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const mesh = new THREE.Mesh(unitCylinderGeom, mat);
  mesh.userData.freezeTube = true;
  mesh.userData.radius = radius;
  updateBeamTube(mesh, start, end);
  return mesh;
}

function updateBeamTube(mesh, start, end) {
  _dir.copy(end).sub(start);
  const len = _dir.length();
  if (len < 0.1) return;
  mesh.position.copy(start).add(_dir.clone().multiplyScalar(0.5));
  const radius = mesh.userData.radius ?? 1;
  mesh.scale.set(radius, len, radius);
  mesh.quaternion.setFromUnitVectors(_up, _dir.normalize());
}

function spawnFreezeAfterimage(start, end) {
  const line = makeBeamLine(start, end, 0x8ff8ff, 0.42, 6);
  scene.add(line);
  effects.push({ mesh: line, mat: line.material, life: 0.75, maxLife: 0.75, geom: line.geometry, _laserBeam: true, _baseOpacity: 0.42 });
  const tube = makeBeamTube(start, end, 0.09, 0x00e5ff, 0.24);
  scene.add(tube);
  effects.push({ mesh: tube, mat: tube.material, life: 0.75, maxLife: 0.75, geom: null, _laserBeam: true, _baseOpacity: 0.24 });
}

function updateRepelPulse(tower, target, dt) {
  tower._repelPulseTimer = (tower._repelPulseTimer || 0) - dt;
  // ROUND 13 — expanding wave from the tower, one every ~1.4 s while a
  // target is in range: the ring grows to the full repel range, so the
  // deflection zone reads even between pulses.
  tower._repelWaveTimer = (tower._repelWaveTimer || 0) - dt;
  if (tower._repelWaveTimer <= 0) {
    tower._repelWaveTimer = 1.4;
    spawnShockwaveRing(tower.wx, 0.6, tower.wz, 0xff8a00, tower.range / 3.6);
  }
  if (tower._repelPulseTimer > 0) return;
  tower._repelPulseTimer = 0.13;

  const start = new THREE.Vector3(tower.wx, 2.3, tower.wz); // dish head height
  const end = new THREE.Vector3(target.x, 2.3, target.z);
  _dir.copy(end).sub(start);
  const len = _dir.length();
  if (len < 0.1) return;
  const dirNorm = _dir.clone().normalize();
  const life = 0.42;
  const mat = new THREE.MeshBasicMaterial({
    color: 0xff8a00, transparent: true, opacity: 0.82,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const ring = new THREE.Mesh(repelPulseGeom, mat);
  ring.position.copy(start).add(dirNorm.clone().multiplyScalar(0.35));
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirNorm);
  scene.add(ring);
  const speed = len / life;
  effects.push({
    mesh: ring, mat, geom: null, life, maxLife: life,
    _repelRing: true, _baseOpacity: 0.82,
    _vx: dirNorm.x * speed, _vy: dirNorm.y * speed, _vz: dirNorm.z * speed
  });
  // Second, slower, larger ring trailing the first pulse
  const slowLife = 0.7;
  const slowMat = new THREE.MeshBasicMaterial({
    color: 0xffb74d, transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const slowRing = new THREE.Mesh(repelPulseGeom, slowMat);
  slowRing.position.copy(start).add(dirNorm.clone().multiplyScalar(0.35));
  slowRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirNorm);
  scene.add(slowRing);
  const slowSpeed = len / slowLife;
  effects.push({
    mesh: slowRing, mat: slowMat, geom: null, life: slowLife, maxLife: slowLife,
    _repelRing: true, _repelSlow: true, _baseOpacity: 0.5,
    _vx: dirNorm.x * slowSpeed, _vy: dirNorm.y * slowSpeed, _vz: dirNorm.z * slowSpeed
  });
  // Bright impact at the target so the repel reads at region scale
  tower._repelImpactTimer = (tower._repelImpactTimer || 0) - dt;
  if (tower._repelImpactTimer <= 0) {
    tower._repelImpactTimer = 0.26;
    spawnBurst(target.x, 2.3, target.z, 0xffb74d, 8);
    spawnImpactRing(target.x, 2.3, target.z, tower.wx, tower.wz, 0xff8a00, 1.5);
  }
}

export function removeTowerBeam(tower) {
  if (tower._beamGroup) {
    scene.remove(tower._beamGroup);
    tower._beamGroup.traverse(child => {
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach(m => { m.dispose(); });
        else child.material.dispose();
      }
      if (child.geometry) child.geometry.dispose();
    });
    tower._beamGroup = null;
  }
  tower._freezeLastStart = null;
  tower._freezeLastEnd = null;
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
        ud.glowRings[i].material.opacity = 0.4 + Math.sin(t * 2 + i * 1.3) * 0.2;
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

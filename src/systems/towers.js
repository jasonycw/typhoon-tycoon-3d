import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { state, getStructConfig } from '../core/state.js';
import { enemies, damageEnemy } from './enemies.js';
import { effects, spawnBurst, spawnLaserBeam, spawnLaserMuzzle, spawnImpactRing, spawnSmoke } from './effects.js';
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

// Shared geometries — created once, reused by every structure of that type.
// Dimensions are VISUAL ONLY (gameplay radii/range in config.js are untouched).
// NOTE: game.js animates construction via mesh.scale 0.01 -> 1, so structures
// are enlarged here by bigger geometry, never by group.scale.
const G = {
  pontoon: new THREE.CylinderGeometry(1.3, 1.45, 0.34, 8),
  pontoonRim: new THREE.TorusGeometry(1.3, 0.07, 8, 24),
  hull: new THREE.CylinderGeometry(1.15, 0.8, 0.5, 8),
  hullStripe: new THREE.TorusGeometry(1.02, 0.045, 8, 24),
  deck: new THREE.CylinderGeometry(1.2, 1.2, 0.08, 8),
  mastPole: new THREE.CylinderGeometry(0.035, 0.05, 0.9, 6),
  mastLight: new THREE.SphereGeometry(0.07, 8, 8),
  laserBase: new THREE.CylinderGeometry(0.75, 0.95, 0.85, 8),
  laserHead: new THREE.BoxGeometry(0.75, 0.5, 0.9),
  laserSight: new THREE.BoxGeometry(0.2, 0.3, 0.3),
  laserBarrel: new THREE.CylinderGeometry(0.09, 0.12, 1.1, 8),
  laserCore: new THREE.SphereGeometry(0.19, 10, 10),
  freezeBase: new THREE.CylinderGeometry(0.8, 0.95, 0.5, 8),
  freezeCrystal: new THREE.OctahedronGeometry(0.75),
  freezeRing: new THREE.TorusGeometry(0.75, 0.07, 8, 24),
  repelBase: new THREE.CylinderGeometry(0.95, 1.05, 0.5, 8),
  repelPole: new THREE.CylinderGeometry(0.1, 0.15, 0.85, 6),
  repelDish: new THREE.CylinderGeometry(0.14, 0.95, 0.5, 16, 1, true),
  repelOrb: new THREE.SphereGeometry(0.28, 12, 12)
};
const unitCylinderGeom = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const repelPulseGeom = new THREE.TorusGeometry(0.3, 0.035, 8, 32);
export const sharedTowerGeoms = new Set([...Object.values(G), unitCylinderGeom, repelPulseGeom]);

function std(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.45, ...opts });
}

function makePontoon(accentColor) {
  const group = new THREE.Group();
  const base = new THREE.Mesh(G.pontoon, std(0x37474f, { roughness: 0.7, metalness: 0.3 }));
  base.position.y = 0.17; // spans 0.0–0.34: sits on the waterline
  group.add(base);
  const rim = new THREE.Mesh(G.pontoonRim, new THREE.MeshStandardMaterial({ color: accentColor, emissive: accentColor, emissiveIntensity: 0.7 }));
  rim.position.y = 0.34;
  rim.rotation.x = Math.PI / 2;
  group.add(rim);
  return group;
}

// Boat hull below the pontoon so the Laser Tower reads as a vessel, not a
// hovering disc. Hull bottom sits slightly below the waterline (y < 0).
function makeLaserHull(accentColor) {
  const group = new THREE.Group();
  const hull = new THREE.Mesh(G.hull, std(0x263238, { roughness: 0.6, metalness: 0.4 }));
  hull.position.y = -0.12; // spans -0.37–0.13
  group.add(hull);
  const stripe = new THREE.Mesh(G.hullStripe, new THREE.MeshStandardMaterial({ color: accentColor, emissive: accentColor, emissiveIntensity: 0.7 }));
  stripe.position.y = -0.12;
  stripe.rotation.x = Math.PI / 2;
  group.add(stripe);
  const deck = new THREE.Mesh(G.deck, std(0x455a64, { roughness: 0.6, metalness: 0.4 }));
  deck.position.y = 0.38; // spans 0.34–0.42, caps the pontoon
  group.add(deck);
  // Small mast with a blinking light at the stern
  const mast = new THREE.Mesh(G.mastPole, std(0x78909c, { metalness: 0.8 }));
  mast.position.set(-0.95, 0.85, -0.5); // spans 0.4–1.3
  group.add(mast);
  const light = new THREE.Mesh(G.mastLight, new THREE.MeshStandardMaterial({ color: 0xff1744, emissive: 0xff1744, emissiveIntensity: 2 }));
  light.position.set(-0.95, 1.35, -0.5);
  group.add(light);
  group.userData.mastLight = light;
  return group;
}

// ==================== TOWER MESHES ====================
export function createTowerMesh(type) {
  const group = new THREE.Group();
  const cfg = getStructConfig(type);

  if (type === 'LaserTower') {
    // Total height ~2.07 (hull -0.37 … sight 2.07); pontoon radius 1.3
    const hullGroup = makeLaserHull(0x4fc3f7);
    group.add(hullGroup);
    group.userData.mastLight = hullGroup.userData.mastLight;
    group.add(makePontoon(0x4fc3f7));
    const base = new THREE.Mesh(G.laserBase, std(0x455a64));
    base.position.y = 0.85; // spans 0.42–1.27
    group.add(base);
    // Rotating turret head with twin barrels that aim + recoil
    const head = new THREE.Group();
    head.position.y = 1.52; // head box spans 1.27–1.77
    const headBox = new THREE.Mesh(G.laserHead, std(0x607d8b, { metalness: 0.7, roughness: 0.3 }));
    head.add(headBox);
    const sight = new THREE.Mesh(G.laserSight, std(0x37474f, { metalness: 0.7, roughness: 0.3 }));
    sight.position.set(0, 0.4, -0.15); // top of tower ~2.07
    head.add(sight);
    const core = new THREE.Mesh(G.laserCore, new THREE.MeshStandardMaterial({ color: 0xffeb3b, emissive: 0xffeb3b, emissiveIntensity: 1.2 }));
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
    group.add(head);
    group.userData.turret = head;
    group.userData.barrels = barrels;
    group.userData.recoil = 0;
    group.userData.centerOffset = new THREE.Vector3(0, 1.0, 0);
  } else if (type === 'FreezeTower') {
    group.add(makePontoon(0x81d4fa));
    const base = new THREE.Mesh(G.freezeBase, std(0x37474f));
    base.position.y = 0.6; // spans 0.35–0.85
    group.add(base);
    const crystal = new THREE.Mesh(
      G.freezeCrystal,
      new THREE.MeshStandardMaterial({ color: 0x81d4fa, emissive: 0x4fc3f7, emissiveIntensity: 0.6, roughness: 0.15, metalness: 0.4 })
    );
    crystal.position.y = 1.45; // radius 0.75: spans 0.7–2.2
    group.add(crystal);
    const iceRing = new THREE.Mesh(
      G.freezeRing,
      new THREE.MeshBasicMaterial({ color: 0xb3e5fc, transparent: true, opacity: 0.75 })
    );
    iceRing.position.y = 1.45;
    iceRing.rotation.x = Math.PI / 2;
    group.add(iceRing);
    group.userData.body = crystal;
    group.userData.iceRing = iceRing;
    group.userData.centerOffset = new THREE.Vector3(0, 1.2, 0);
  } else if (type === 'RepelTower') {
    group.add(makePontoon(0xff8a65));
    const base = new THREE.Mesh(G.repelBase, std(0x37474f));
    base.position.y = 0.6; // spans 0.35–0.85
    group.add(base);
    const pole = new THREE.Mesh(G.repelPole, std(0x78909c, { metalness: 0.8 }));
    pole.position.y = 1.25; // spans 0.825–1.675
    group.add(pole);
    // Rotating dish head that faces its target
    const head = new THREE.Group();
    head.position.y = 1.85;
    const dish = new THREE.Mesh(G.repelDish, new THREE.MeshStandardMaterial({ color: 0xffd54f, emissive: 0xff8a00, emissiveIntensity: 0.35, metalness: 0.7, roughness: 0.3, side: THREE.DoubleSide }));
    dish.rotation.x = Math.PI / 3.2;
    head.add(dish);
    const orb = new THREE.Mesh(G.repelOrb, new THREE.MeshStandardMaterial({ color: 0xff6d00, emissive: 0xff6d00, emissiveIntensity: 1.4 }));
    orb.position.y = 0.2;
    head.add(orb);
    group.add(head);
    group.userData.atField = head;
    const rings = [];
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(
        new THREE.TorusGeometry(0.55 + i * 0.28, 0.05, 8, 24),
        new THREE.MeshBasicMaterial({ color: 0xffab40, transparent: true, opacity: 0.6 - i * 0.15 })
      );
      r.position.y = 0.7 + i * 0.2;
      r.rotation.x = Math.PI / 2 + i * 0.3;
      group.add(r);
      rings.push(r);
    }
    group.userData.rings = rings;
    group.userData.centerOffset = new THREE.Vector3(0, 1.2, 0);
  }

  group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  return group;
}

// ==================== BUILDING MESHES ====================
export function createBuildingMesh(type) {
  const group = new THREE.Group();

  if (type === 'PowerPlant') {
    // Body 2.0 wide x 1.1 tall; chimneys reach ~1.9
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.1, 1.6), std(0x4fc3f7, { roughness: 0.6, metalness: 0.1 }));
    body.position.y = 0.55;
    group.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.1, 1.66), std(0x37474f, { roughness: 0.8 }));
    roof.position.y = 1.15;
    group.add(roof);
    const pipeMat = std(0x78909c, { roughness: 0.9 });
    const pipeGeom = new THREE.CylinderGeometry(0.13, 0.2, 0.8, 8);
    const pipePositions = [[-0.55, 1.1, 0.35], [0.5, 1.1, 0.35], [0, 1.1, -0.5]];
    for (const pos of pipePositions) {
      const pipe = new THREE.Mesh(pipeGeom, pipeMat);
      pipe.position.set(pos[0], pos[1] + 0.4, pos[2]); // spans 1.1–1.9
      group.add(pipe);
    }
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff5252 }));
    beacon.position.set(0.85, 1.28, -0.55);
    group.add(beacon);
    group.userData.smokePositions = pipePositions.map(p => new THREE.Vector3(p[0], p[1] + 0.8, p[2]));
    group.userData.hasSmoke = true;
    group.userData.centerOffset = new THREE.Vector3(0, 0.8, 0);
  } else if (type === 'NuclearPlant') {
    const tubeHeight = 2.0;
    const outerBottomRadius = 1.3;
    const outerTopRadius = 1.0;
    const wallThickness = 0.1;
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x607d8b, roughness: 0.7, metalness: 0.3, side: THREE.DoubleSide });
    const innerWallMat = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.85, metalness: 0.15, side: THREE.DoubleSide });
    const coolingCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(outerBottomRadius, 0, 0),
      new THREE.Vector3(1.12, tubeHeight * 0.35, 0),
      new THREE.Vector3(1.03, tubeHeight * 0.7, 0),
      new THREE.Vector3(outerTopRadius, tubeHeight, 0)
    ]);
    const outerPoints = coolingCurve.getPoints(12).map(p => new THREE.Vector2(p.x, p.y));
    const innerPoints = outerPoints.map(p => new THREE.Vector2(p.x - wallThickness, p.y));
    group.add(new THREE.Mesh(new THREE.LatheGeometry(outerPoints, 40), wallMat));
    group.add(new THREE.Mesh(new THREE.LatheGeometry(innerPoints, 40), innerWallMat));
    const topRing = new THREE.Mesh(
      new THREE.RingGeometry(outerTopRadius - wallThickness, outerTopRadius, 40),
      new THREE.MeshStandardMaterial({ color: 0x78909c, roughness: 0.75, metalness: 0.25, side: THREE.DoubleSide })
    );
    topRing.rotation.x = -Math.PI / 2;
    topRing.position.y = tubeHeight + 0.002;
    group.add(topRing);
    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(outerBottomRadius + 0.02, 0.08, 8, 28), std(0x546e7a, { roughness: 0.8 }));
    baseRing.position.y = 0.08;
    baseRing.rotation.x = Math.PI / 2;
    group.add(baseRing);
    const glowRing = new THREE.Mesh(
      new THREE.TorusGeometry(outerBottomRadius - 0.18, 0.045, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0x00e676, transparent: true, opacity: 0.55 })
    );
    glowRing.position.y = 0.07;
    glowRing.rotation.x = Math.PI / 2;
    group.add(glowRing);
    group.userData.smokePositions = [
      new THREE.Vector3(0, tubeHeight + 0.05, 0),
      new THREE.Vector3(0.3, tubeHeight + 0.05, 0.16),
      new THREE.Vector3(-0.26, tubeHeight + 0.05, 0.26)
    ];
    group.userData.hasSmoke = true;
    group.userData.smokeChance = 0.8;
    group.userData.centerOffset = new THREE.Vector3(0, tubeHeight / 2, 0);
  } else if (type === 'University') {
    // Body 2.1 x 1.1; clock tower + spire reach ~2.0
    const bodyMat = std(0x8d6e63, { roughness: 0.8, metalness: 0.05 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 1.55), bodyMat);
    body.position.y = 0.55;
    group.add(body);
    const windowMat = new THREE.MeshStandardMaterial({ color: 0xffe0b2, emissive: 0xffe0b2, emissiveIntensity: 0.35 });
    const windowGeom = new THREE.BoxGeometry(0.13, 0.17, 0.02);
    for (let side = -1; side <= 1; side += 2) {
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 4; col++) {
          const w = new THREE.Mesh(windowGeom, windowMat);
          w.position.set(-0.7 + col * 0.46, 0.32 + row * 0.34, side * 0.78);
          group.add(w);
        }
      }
    }
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-1.15, 0);
    roofShape.lineTo(0, 0.5);
    roofShape.lineTo(1.15, 0);
    roofShape.lineTo(-1.15, 0);
    const roofMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roofShape, { depth: 1.6, bevelEnabled: false }),
      std(0x6d4c41, { roughness: 0.9, metalness: 0.05 })
    );
    roofMesh.position.set(0, 1.1, -0.8);
    group.add(roofMesh);
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.4), bodyMat);
    towerBase.position.set(0.7, 1.4, 0); // spans 1.1–1.7
    group.add(towerBase);
    const clockFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.11, 12),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.4 })
    );
    clockFace.position.set(0.91, 1.58, 0);
    clockFace.rotation.y = Math.PI / 2;
    group.add(clockFace);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.3, 6), std(0x5d4037, { roughness: 0.9 }));
    spire.position.set(0.7, 1.85, 0); // top ~2.0
    group.add(spire);
    group.userData.centerOffset = new THREE.Vector3(0, 0.9, 0);
  } else if (type === 'ResearchCenter') {
    // Body 1.9 x 1.05; dish reaches ~1.75
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.05, 1.9), std(0x90a4ae, { roughness: 0.6, metalness: 0.3 }));
    body.position.y = 0.525;
    group.add(body);
    const windowMat = new THREE.MeshStandardMaterial({ color: 0xb0bec5, emissive: 0x4fc3f7, emissiveIntensity: 0.25 });
    const windowGeom = new THREE.BoxGeometry(0.17, 0.13, 0.02);
    for (let side = -1; side <= 1; side += 2) {
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          const w = new THREE.Mesh(windowGeom, windowMat);
          w.position.set(-0.46 + col * 0.46, 0.32 + row * 0.38, side * 0.96);
          group.add(w);
        }
      }
    }
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.09, 1.98), std(0x546e7a, { roughness: 0.7 }));
    roofSlab.position.y = 1.09;
    group.add(roofSlab);
    const dishPole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.45, 6), std(0x78909c, { metalness: 0.7 }));
    dishPole.position.y = 1.36;
    group.add(dishPole);
    const dishGroup = new THREE.Group();
    dishGroup.position.y = 1.62;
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
    const dishAntenna = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 4), std(0xcfd8dc, { metalness: 0.9, roughness: 0.3 }));
    dishAntenna.position.y = 0.14;
    tiltGroup.add(dishAntenna);
    group.add(dishGroup);
    group.userData.dish = dishGroup;
    group.userData.centerOffset = new THREE.Vector3(0, 0.8, 0);
  } else if (type === 'CheungKong') {
    // Tall stepped skyscraper, body ~3.68 tall, beacon ~3.98
    const sections = [
      { h: 1.08, w: 1.12, y: 0.54, color: 0xb0bec5 },
      { h: 0.9, w: 1.0, y: 1.53, color: 0x90a4ae },
      { h: 0.9, w: 0.87, y: 2.43, color: 0x78909c },
      { h: 0.8, w: 0.72, y: 3.28, color: 0x607d8b }
    ];
    const windowMat = new THREE.MeshStandardMaterial({ color: 0xe0e0e0, emissive: 0xbbdefb, emissiveIntensity: 0.35 });
    for (const sec of sections) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(sec.w, sec.h, sec.w), std(sec.color, { roughness: 0.3, metalness: 0.7 }));
      box.position.y = sec.y;
      group.add(box);
      const cols = 3;
      const rows = Math.max(2, Math.floor(sec.h / 0.25));
      const spacingX = sec.w * 0.6 / cols;
      const spacingY = sec.h * 0.32;
      const startX = -spacingX * (cols - 1) / 2;
      const yBase = sec.y - sec.h / 2 + 0.13;
      for (let side = -1; side <= 1; side += 2) {
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const w = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.13, 0.02), windowMat);
            w.position.set(startX + col * spacingX, yBase + row * spacingY, side * (sec.w / 2 + 0.007));
            group.add(w);
          }
        }
      }
    }
    const totalHeight = 1.08 + 0.9 + 0.9 + 0.8;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.09, 0.76), std(0xcfd8dc, { roughness: 0.3, metalness: 0.8 }));
    roof.position.y = totalHeight + 0.045;
    group.add(roof);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.032, 0.25, 6), std(0xcfd8dc, { metalness: 0.9 }));
    antenna.position.y = totalHeight + 0.2;
    group.add(antenna);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff1744 }));
    beacon.position.y = totalHeight + 0.34;
    group.add(beacon);
    group.userData.centerOffset = new THREE.Vector3(0, 1.8, 0);
  }

  group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  return group;
}

// ==================== COMBAT ====================
function fireLaser(tower) {
  const target = tower.target;
  if (!target || !target.alive) return;
  // Muzzle at the new head height (1.52); barrel tip ~1.1 ahead of centre
  _dir.set(target.x - tower.wx, 2.3 - 1.52, target.z - tower.wz);
  const aimDist = _dir.length();
  const muzzle = _v1.copy(_dir).normalize().multiplyScalar(1.1);
  const mx = tower.wx + muzzle.x;
  const my = 1.52 + muzzle.y;
  const mz = tower.wz + muzzle.z;
  spawnLaserBeam(mx, my, mz, target.x, 2.3, target.z, 0xffeb3b);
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
  // Bright impact: mixed yellow/white burst, expanding ring, smoke puffs
  spawnBurst(target.x, 2.3, target.z, 0xffeb3b, 10);
  spawnBurst(target.x, 2.3, target.z, 0xffffff, 6);
  spawnImpactRing(target.x, 2.3, target.z, tower.wx, tower.wz, 0xffeb3b);
  spawnSmoke(target.x, 2.3, target.z, 3);
}

export function updateTowers(dt) {
  for (const t of towers) {
    // Floating bob on the harbour swell
    if (!t.constructing) {
      t.mesh.position.y = 0.05 + Math.sin(state.gameTime * 1.2 + t.wx * 2.1 + t.wz * 1.7) * 0.045;
    }
    // Mast light blink (Laser Tower hull)
    if (t.mesh.userData.mastLight) {
      t.mesh.userData.mastLight.material.emissiveIntensity = 1.4 + Math.sin(state.gameTime * 6 + t.wx * 3.1) * 1.3;
    }
    if (!t.online) continue;
    t.cooldown -= dt;

    let nearest = null;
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
    }
    if (t.type === 'RepelTower' && t.mesh.userData.rings) {
      for (const r of t.mesh.userData.rings) r.rotation.z += dt * 2;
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
      if (nearest) {
        if (!t._hadRepelTarget) { t._hadRepelTarget = true; playRepelSound(); }
        const dx = nearest.x - t.wx;
        const dz = nearest.z - t.wz;
        if (t.mesh.userData.atField) t.mesh.userData.atField.rotation.y = Math.atan2(dx, dz);
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist > 0) {
          const repelConfig = getStructConfig('RepelTower');
          const repelForce = repelConfig.repelForce + (state.hasCheungKong ? repelConfig.repelForceBoost : 0);
          nearest.repelX = (dx / dist) * repelForce;
          nearest.repelZ = (dz / dist) * repelForce;
        }
        updateRepelPulse(t, nearest, dt);
      } else {
        t._hadRepelTarget = false;
        removeTowerBeam(t);
      }
      continue;
    }

    if (nearest && t.cooldown <= 0) {
      t.cooldown = getStructConfig(t.type).attackInterval;
      fireLaser(t);
    }
  }
}

// ==================== TOWER ATTACK VISUALS ====================
function updateFreezeBeam(tower, target, dt) {
  const wx = tower.wx, wz = tower.wz;
  const start = new THREE.Vector3(wx, 1.45, wz); // crystal centre height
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
    // Frost particles at the target, throttled like the trail timer
    tower._frostTimer = (tower._frostTimer || 0) - dt;
    if (tower._frostTimer <= 0) {
      spawnBurst(target.x, 2.3, target.z, 0xb3e5fc, 6);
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
  if (tower._repelPulseTimer > 0) return;
  tower._repelPulseTimer = 0.13;

  const start = new THREE.Vector3(tower.wx, 1.85, tower.wz); // dish head height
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

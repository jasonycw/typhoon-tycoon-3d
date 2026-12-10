import * as THREE from 'three';
import { scene, camera } from '../core/three-setup.js';
import { CONFIG, PRESENTATION } from '../core/config.js';
import { state } from '../core/state.js';
import { spawnBurst, spawnExplosion } from './effects.js';
import { destroySceneryNear } from './scenery.js';
import { isSeaAt, isOnMap, MAP_PLANE_SIZE, MAP_OFFSET_X, MAP_OFFSET_Z } from '../world/map.js';
import { lightningFlash } from '../world/sky.js';
import { gameOver } from './ui.js';
import { playHitSound, playThunder, playSiren, playExplosionSound } from './audio.js';

export const enemies = [];

const SPAWN_EDGE_MARGIN = 0.8;
const DESPAWN_MAP_MARGIN = 2.0;

function randomInRange(min, max) {
  return min + Math.random() * (max - min);
}

function getOceanSpawnPoint() {
  const half = MAP_PLANE_SIZE / 2;
  const minX = MAP_OFFSET_X - half + SPAWN_EDGE_MARGIN;
  const maxX = MAP_OFFSET_X + half - SPAWN_EDGE_MARGIN;
  const minZ = MAP_OFFSET_Z - half + SPAWN_EDGE_MARGIN;
  const maxZ = MAP_OFFSET_Z + half - SPAWN_EDGE_MARGIN;

  for (let attempt = 0; attempt < 80; attempt++) {
    const side = Math.floor(Math.random() * 4);
    const point = side === 0
      ? { x: minX, z: randomInRange(minZ, maxZ) }
      : side === 1
        ? { x: maxX, z: randomInRange(minZ, maxZ) }
        : side === 2
          ? { x: randomInRange(minX, maxX), z: minZ }
          : { x: randomInRange(minX, maxX), z: maxZ };
    if (isOnMap(point.x, point.z) && isSeaAt(point.x, point.z)) return point;
  }
  return { x: maxX, z: MAP_OFFSET_Z };
}

function isBeyondDespawnBounds(x, z) {
  const half = MAP_PLANE_SIZE / 2;
  return x < MAP_OFFSET_X - half - DESPAWN_MAP_MARGIN ||
    x > MAP_OFFSET_X + half + DESPAWN_MAP_MARGIN ||
    z < MAP_OFFSET_Z - half - DESPAWN_MAP_MARGIN ||
    z > MAP_OFFSET_Z + half + DESPAWN_MAP_MARGIN;
}

// ==================== SHARED TYPHOON RESOURCES ====================
const textureLoader = new THREE.TextureLoader();
const typhoonSpriteTexture = textureLoader.load('assets/typhoon.png');

// ==================== CANVAS SPIRAL TEXTURE ====================
// Procedural satellite-style typhoon texture, generated ONCE at module load:
// logarithmic spiral rainbands, a bright eyewall ring and a dark eye hole.
// Shared by every storm; the plane carrying it spins with the decks.
function createSpiralCloudTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);

  // Soft cloudy body: radial falloff so the disc fades into transparency.
  const body = ctx.createRadialGradient(cx, cy, 20, cx, cy, 250);
  body.addColorStop(0, 'rgba(255,255,255,0.55)');
  body.addColorStop(0.55, 'rgba(240,244,248,0.38)');
  body.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, size, size);

  // 6 logarithmic spiral arms, drawn as tapered soft-edged strokes.
  // r = 40 * exp(0.232 * theta), theta 0..2.4PI -> radius 40px..~230px.
  const armCount = 6;
  const spiralK = 0.232;
  const maxTheta = Math.PI * 2.4;
  for (let a = 0; a < armCount; a++) {
    const startAngle = (a / armCount) * Math.PI * 2 + 0.35 * a;
    const points = [];
    const steps = 64;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const theta = t * maxTheta;
      const r = 40 * Math.exp(spiralK * theta);
      const ang = startAngle + theta;
      points.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r, t });
    }
    // Wide soft under-stroke, then a brighter tapered core stroke.
    for (const pass of [
      { width: 1.9, alpha: 0.22, blur: 26 },
      { width: 1.0, alpha: 0.85, blur: 14 }
    ]) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = pass.blur;
      for (let s = 0; s < points.length - 1; s++) {
        const p0 = points[s];
        const p1 = points[s + 1];
        const w = (52 - 40 * p0.t) * pass.width; // tapers 52px -> 12px
        ctx.strokeStyle = `rgba(255,255,255,${pass.alpha})`;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }
    // Cloud puffs along the arm for texture.
    for (let s = 4; s < points.length; s += 5) {
      const p = points[s];
      const pr = 26 - 18 * p.t;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, pr);
      g.addColorStop(0, 'rgba(255,255,255,0.5)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.shadowBlur = 0;

  // Bright white eyewall ring (radius ~62px) around the eye.
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.shadowColor = 'rgba(255,255,255,1)';
  ctx.shadowBlur = 14;
  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.stroke();

  // Dark eye hole (radius ~35px).
  const eyeGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 35);
  eyeGrad.addColorStop(0, '#000000');
  eyeGrad.addColorStop(0.75, '#06101f');
  eyeGrad.addColorStop(1, '#0a1826');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 35, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
const spiralCloudTexture = createSpiralCloudTexture();
const hpBarBgMat = new THREE.MeshBasicMaterial({ color: 0x222222, depthTest: false, depthWrite: false });
const hpBarBgGeom = new THREE.BoxGeometry(0.8, 0.05, 0.06);
const hpBarFillGeom = new THREE.BoxGeometry(0.76, 0.05, 0.05);

// Stacked spiral cloud decks (shared geometry, per-storm materials)
// Max deck outer radius 1.6: at max group scale 1.5 the visual radius is
// 1.6 * 1.5 = 2.4 world units, clearly smaller than the island (radius 4.5).
const deckGeoms = [
  new THREE.RingGeometry(0.3, 1.6, 64),
  new THREE.RingGeometry(0.28, 1.38, 56),
  new THREE.RingGeometry(0.24, 1.12, 48),
  new THREE.RingGeometry(0.2, 0.84, 40),
  new THREE.RingGeometry(0.18, 0.56, 32)
];
const funnelGeom = new THREE.CylinderGeometry(1.2, 0.32, 2.0, 48, 1, true);
const eyeGeom = new THREE.CircleGeometry(0.30, 24);
const eyewallGeom = new THREE.TorusGeometry(0.42, 0.12, 10, 32);
const texPlaneGeom = new THREE.PlaneGeometry(3.4, 3.4);
const rainGeom = new THREE.SphereGeometry(0.02, 4, 4);

const deckMatShared = new THREE.MeshBasicMaterial({
  color: 0xf2f4f6, transparent: true, opacity: 0.5,
  side: THREE.DoubleSide, depthWrite: false
});
const planeMatShared = new THREE.MeshBasicMaterial({
  map: typhoonSpriteTexture, transparent: true, opacity: 0.5,
  side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
});

export const sharedEnemyGeoms = new Set([...deckGeoms, funnelGeom, eyeGeom, eyewallGeom, texPlaneGeom, rainGeom, hpBarBgGeom, hpBarFillGeom]);
export const sharedEnemyMats = new Set([deckMatShared, planeMatShared, hpBarBgMat]);

// ==================== VOLUMETRIC 3D TYPHOON ====================
export function spawnEnemy() {
  const { x, z } = getOceanSpawnPoint();

  const baseHp = CONFIG.enemyBaseHP + state.gameTime * 4;
  const hp = Math.round(baseHp * (0.4 + Math.random() * 1.2)); // 40%-160% size variety

  const typhoonGroup = new THREE.Group();
  typhoonGroup.position.set(x, 2.3, z);
  const initScale = 0.4 + (hp / (CONFIG.enemyBaseHP + state.gameTime * 4)) * 1.1;
  typhoonGroup.scale.setScalar(initScale);
  typhoonGroup.userData.hitRadius = initScale * 1.8;

  const allTyphoonMats = [];
  const decks = [];

  // --- 5 stacked spiral cloud decks, each tilted slightly and rotating at
  //     its own speed (differential rotation, like a real cyclone).
  //     Domed heights (0..0.9) make the storm a 3D mound, not flat sheets.
  //     Opacities 0.5..0.8 layer clearly; lower decks are blue-grey. ---
  const deckHeights = [0, 0.22, 0.45, 0.68, 0.9];
  const deckOpacities = [0.5, 0.58, 0.66, 0.74, 0.8];
  const deckColors = [0xdde6ee, 0xe6edf3, 0xeef3f7, 0xf4f8fb, 0xffffff];
  for (let i = 0; i < deckGeoms.length; i++) {
    const mat = deckMatShared.clone();
    mat.opacity = deckOpacities[i];
    mat.color.setHex(deckColors[i]);
    allTyphoonMats.push(mat);
    const deck = new THREE.Mesh(deckGeoms[i], mat);
    deck.rotation.x = -Math.PI / 2 + (Math.random() - 0.5) * 0.06;
    deck.position.y = deckHeights[i];
    deck.userData.spin = (1.6 - i * 0.22) * (Math.random() < 0.5 ? 1 : 1);
    typhoonGroup.add(deck);
    decks.push(deck);
  }

  // --- Procedural spiral texture deck: the main satellite face of the storm.
  //     Canvas texture at opacity 0.9, NORMAL blending, on the top deck.
  //     Added to `decks` so it spins with the storm (differential rotation). ---
  const spiralMat = new THREE.MeshBasicMaterial({
    map: spiralCloudTexture, transparent: true, opacity: 0.9,
    side: THREE.DoubleSide, depthWrite: false
  });
  allTyphoonMats.push(spiralMat);
  const spiralPlane = new THREE.Mesh(texPlaneGeom, spiralMat);
  spiralPlane.rotation.x = -Math.PI / 2;
  spiralPlane.position.y = 0.94;
  spiralPlane.userData.spin = 1.5;
  typhoonGroup.add(spiralPlane);
  decks.push(spiralPlane);

  // --- Vortex funnel: the visible column from cloud deck down to the sea ---
  const funnelMat = new THREE.MeshBasicMaterial({
    color: 0xdfe8f0, transparent: true, opacity: 0.22,
    side: THREE.DoubleSide, depthWrite: false
  });
  allTyphoonMats.push(funnelMat);
  const funnel = new THREE.Mesh(funnelGeom, funnelMat);
  funnel.position.y = -1.0; // funnel spans -2.0..0 local -> world y 0.3..2.3
  typhoonGroup.add(funnel);

  // --- Dark calm eye + bright eyewall, lying FLUSH on the top deck ---
  //     (top deck y = 0.9; eye disc and eyewall sit at 0.92, nothing sticks
  //     up more than ~0.15 above the top deck at the centre)
  const eyeMat = new THREE.MeshBasicMaterial({
    color: 0x0d1b2e, transparent: true, opacity: 0.95, side: THREE.DoubleSide
  });
  allTyphoonMats.push(eyeMat);
  const eye = new THREE.Mesh(eyeGeom, eyeMat);
  eye.rotation.x = -Math.PI / 2;
  eye.position.y = 0.92;
  typhoonGroup.add(eye);

  const eyewallMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false
  });
  allTyphoonMats.push(eyewallMat);
  const eyewall = new THREE.Mesh(eyewallGeom, eyewallMat);
  eyewall.rotation.x = Math.PI / 2;
  eyewall.position.y = 0.92;
  typhoonGroup.add(eyewall);

  // --- Spiral rainbands: 4 asymmetric logarithmic-spiral arms on the top deck ---
  //     Wide (0.09-0.14), bright (0.6-0.8), sitting on the top deck (y 0.93).
  const armMats = [];
  const armConfigs = [
    { startAngle: 0.0, segments: 12, a: 0.26, b: 0.085, opacity: 0.75 },
    { startAngle: Math.PI * 0.72, segments: 16, a: 0.27, b: 0.065, opacity: 0.6 },
    { startAngle: Math.PI * 1.35, segments: 10, a: 0.24, b: 0.100, opacity: 0.8 },
    { startAngle: Math.PI * 1.88, segments: 14, a: 0.25, b: 0.075, opacity: 0.65 }
  ];
  for (const cfg of armConfigs) {
    for (let seg = 0; seg < cfg.segments; seg++) {
      const t = seg / cfg.segments;
      const theta = t * Math.PI * 2.3;
      const radius = cfg.a * Math.exp(cfg.b * theta);
      const angle = cfg.startAngle + theta;
      const segWidth = 0.09 + (1 - t) * 0.05;
      const arcLen = Math.PI * 0.38 + t * 0.22;
      const aMat = new THREE.MeshBasicMaterial({
        color: 0xfafafa, transparent: true,
        opacity: cfg.opacity * (0.55 + t * 0.45),
        side: THREE.DoubleSide, depthWrite: false
      });
      armMats.push(aMat);
      allTyphoonMats.push(aMat);
      aMat._bop = cfg.opacity * (0.55 + t * 0.45);
      const arc = new THREE.Mesh(new THREE.TorusGeometry(radius, segWidth, 4, 12, arcLen), aMat);
      arc.rotation.x = Math.PI / 2;
      arc.rotation.z = angle;
      arc.position.set(Math.cos(angle) * radius, 0.93 + seg * 0.01, Math.sin(angle) * radius);
      typhoonGroup.add(arc);
    }
  }

  // --- Satellite texture overlay (original typhoon.png) ---
  const texPlane = new THREE.Mesh(texPlaneGeom, planeMatShared);
  texPlane.rotation.x = -Math.PI / 2;
  texPlane.position.y = 0.96;
  typhoonGroup.add(texPlane);

  // --- Rain curtain: instanced points falling + swirling under the deck ---
  const rainCount = state.quality === 'low' ? PRESENTATION.rainPerStormLow : PRESENTATION.rainPerStormHigh;
  const rainPositions = new Float32Array(rainCount * 3);
  const rainData = [];
  for (let i = 0; i < rainCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.3 + Math.random() * 1.7;
    const y = -2.2 + Math.random() * 2.4;
    rainPositions[i * 3] = Math.cos(a) * r;
    rainPositions[i * 3 + 1] = y;
    rainPositions[i * 3 + 2] = Math.sin(a) * r;
    rainData.push({ angle: a, radius: r, speed: 2.2 + Math.random() * 2.4, swirl: 0.9 + Math.random() * 1.1 });
  }
  const rainBufferGeom = new THREE.BufferGeometry();
  rainBufferGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 0x9fc8e8, size: 0.11, transparent: true, opacity: 0.9,
    depthWrite: false, sizeAttenuation: true
  });
  allTyphoonMats.push(rainMat);
  const rain = new THREE.Points(rainBufferGeom, rainMat);
  typhoonGroup.add(rain);

  // --- Wind streak particles orbiting the core (differential rotation) ---
  const particleData = [];
  for (let i = 0; i < 28; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.3 + Math.random() * 1.7;
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xf2f2f2, transparent: true, opacity: 0.14 + Math.random() * 0.22, depthWrite: false
    });
    allTyphoonMats.push(pMat);
    const pMesh = new THREE.Mesh(rainGeom, pMat);
    pMesh.scale.setScalar(1 + Math.random() * 1.5);
    pMesh.position.set(Math.cos(a) * r, 0.9 + (Math.random() - 0.5) * 0.4, Math.sin(a) * r);
    typhoonGroup.add(pMesh);
    particleData.push({ mesh: pMesh, angle: a, radius: r, speed: 0.8 + Math.random() * 1.4 });
  }
  typhoonGroup.userData.particles = particleData;
  typhoonGroup.userData.decks = decks;
  typhoonGroup.userData.funnel = funnel;
  typhoonGroup.userData.rain = rain;
  typhoonGroup.userData.rainData = rainData;

  scene.add(typhoonGroup);

  // Health bar — billboarded to camera, always readable.
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(x, 4.6, z);
  hpBarGroup.renderOrder = 10;
  const hpBg = new THREE.Mesh(hpBarBgGeom, hpBarBgMat);
  hpBg.renderOrder = 10;
  hpBarGroup.add(hpBg);
  const hpFill = new THREE.Mesh(hpBarFillGeom, new THREE.MeshBasicMaterial({ color: 0x66bb6a, depthTest: false, depthWrite: false }));
  hpFill.position.z = 0.01;
  hpFill.renderOrder = 11;
  hpBarGroup.add(hpFill);
  hpBarGroup.quaternion.copy(camera.quaternion);
  scene.add(hpBarGroup);

  const enemy = {
    mesh: typhoonGroup,
    eyewallMat,
    funnelMat,
    armMats,
    allTyphoonMats,
    decks,
    hpBar: { group: hpBarGroup, bg: hpBg, fill: hpFill },
    x, z,
    hp,
    maxHp: hp,
    speed: CONFIG.enemyBaseSpeed * 0.7 + state.gameTime / 80,
    moveAngle: Math.atan2(-z, -x),
    isSlowed: 0,
    slowFactor: 0,
    repelX: 0,
    repelZ: 0,
    alive: true,
    passedHK: false,
    clearedHK: false,
    sirenPlayed: false,
    lightningTimer: 4 + Math.random() * 8,
    turnRate: 0.1 + Math.random() * 0.25,
    wobbleSpeed: 0.4 + Math.random() * 1.2,
    wobblePhase: Math.random() * Math.PI * 2,
    wobbleAmp: 0.5 + Math.random() * 1.0
  };

  enemies.push(enemy);
  state.enemyCount++;
}

export function updateEnemies(dt) {
  let minDistToHK = Infinity;
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (!e.alive) continue;

    // Repel — velocity set each frame by tower, decays smoothly out of range
    if (e.repelX !== 0 || e.repelZ !== 0) {
      e.mesh.position.x += e.repelX * dt;
      e.mesh.position.z += e.repelZ * dt;
      e.repelX *= 0.95;
      e.repelZ *= 0.95;
      if (Math.abs(e.repelX) < 0.001) e.repelX = 0;
      if (Math.abs(e.repelZ) < 0.001) e.repelZ = 0;
    }

    e.moveAngle += (Math.random() - 0.5) * e.turnRate * dt;

    if (e.clearedHK) {
      const exitAngle = Math.atan2(e.z, e.x);
      const angleDiff = e.moveAngle - exitAngle;
      const normDiff = Math.atan2(Math.sin(angleDiff), Math.cos(angleDiff));
      e.moveAngle -= normDiff * 0.3 * dt;
    }

    // Sinusoidal wobble — natural curved storm track
    const wobble = Math.sin(state.gameTime * e.wobbleSpeed + e.wobblePhase) * e.wobbleAmp;
    e.moveAngle += wobble * dt;

    let spd = e.speed * dt;
    const slowed = e.isSlowed > 0;
    if (slowed) {
      spd *= (1 - e.slowFactor);
      e.isSlowed -= dt;
    }

    const moveX = Math.cos(e.moveAngle);
    const moveZ = Math.sin(e.moveAngle);

    if (slowed) {
      for (const am of e.armMats) am.color.setHex(0xb3e5fc);
    } else {
      for (const am of e.armMats) am.color.setHex(0xfafafa);
    }

    e.mesh.position.x += moveX * spd;
    e.mesh.position.z += moveZ * spd;
    e.x = e.mesh.position.x;
    e.z = e.mesh.position.z;

    const distToCenter = Math.sqrt(e.x * e.x + e.z * e.z);
    if (distToCenter < minDistToHK) minDistToHK = distToCenter;

    // Destroy decorative scenery this typhoon touches
    const hitR = e.mesh.userData.hitRadius || 1.8;
    destroySceneryNear(e.x, e.z, hitR);

    // Sea regen / land decay — typhoons recharge over sea, decay over land
    const hpScale = 1 + state.gameTime * 0.04;
    if (isOnMap(e.x, e.z) && isSeaAt(e.x, e.z)) {
      const regenPerSec = (2 + Math.random() * 3) * hpScale;
      e.hp = Math.min(e.maxHp, e.hp + regenPerSec * dt);
    } else {
      const decayPerSec = (12 + (e.hp / e.maxHp) * 15) * hpScale;
      e.hp -= decayPerSec * dt;
      if (e.hp <= 0) {
        spawnBurst(e.x, 2.5, e.z, 0x4fc3f7, 8);
        removeEnemy(i);
        continue;
      }
    }

    // Size follows HP
    const hpRatio = Math.max(0, e.hp / e.maxHp);
    const newScale = 0.4 + (e.hp / e.maxHp) * 1.1;
    if (e.mesh.scale.x !== newScale) {
      e.mesh.scale.setScalar(newScale);
      e.mesh.userData.hitRadius = newScale * 1.8;
    }

    // HP bar position — billboard to camera
    e.hpBar.group.position.set(e.x, 2.3 + 2.6 * e.mesh.scale.x, e.z);
    e.hpBar.group.quaternion.copy(camera.quaternion);
    e.hpBar.fill.scale.x = Math.max(0.01, hpRatio);
    e.hpBar.fill.position.x = -0.38 * (1 - hpRatio);
    const hpColor = hpRatio > 0.5 ? 0x66bb6a : (hpRatio > 0.25 ? 0xffa726 : 0xef5350);
    e.hpBar.fill.material.color.setHex(hpColor);

    // HSI drain while typhoon covers HK
    if (distToCenter < CONFIG.islandRadius + 0.5) {
      if (!e.passedHK) {
        e.passedHK = true;
        if (!e.sirenPlayed) {
          e.sirenPlayed = true;
          playSiren();
        }
      }
      if (!e.clearedHK && e.passedHK) {
        const hsiDrain = e.hp * 0.01 * dt;
        state.hsi -= hsiDrain;
        if (state.hsi <= 0) {
          state.hsi = 0;
          gameOver();
        }
      }
    } else if (e.passedHK && !e.clearedHK) {
      e.clearedHK = true;
    }

    // --- 3D storm animation ---
    // Decks rotate counterclockwise at different speeds (differential rotation)
    for (const deck of e.decks) {
      deck.rotation.z += dt * deck.userData.spin * (slowed ? 0.5 : 1);
    }
    e.mesh.rotation.y += dt * 0.6;
    // Funnel wobbles and spins faster than the decks
    const funnel = e.mesh.userData.funnel;
    if (funnel) {
      funnel.rotation.y += dt * 3.2;
      funnel.rotation.z = Math.sin(state.gameTime * 1.3 + e.wobblePhase) * 0.05;
    }
    // Eyewall pulses with storm intensity
    e.eyewallMat.opacity = 0.9 * (0.4 + hpRatio * 0.6) * (0.9 + Math.sin(state.gameTime * 4) * 0.1);
    e.funnelMat.opacity = 0.22 * (0.3 + hpRatio * 0.7);
    for (const am of e.armMats) {
      am.opacity = (am._bop || 0.2) * (0.3 + hpRatio * 0.7);
    }
    // Wind streak particles orbit (differential: inner faster)
    if (e.mesh.userData.particles) {
      for (const pd of e.mesh.userData.particles) {
        pd.angle += dt * pd.speed * (slowed ? 0.5 : 1);
        pd.mesh.position.x = Math.cos(pd.angle) * pd.radius;
        pd.mesh.position.z = Math.sin(pd.angle) * pd.radius;
      }
    }
    // Rain curtain: fall + swirl, recycled in place (no allocation)
    const rain = e.mesh.userData.rain;
    const rainData = e.mesh.userData.rainData;
    if (rain && rainData) {
      const pos = rain.geometry.attributes.position;
      const arr = pos.array;
      for (let k = 0; k < rainData.length; k++) {
        const rd = rainData[k];
        let y = arr[k * 3 + 1] - rd.speed * dt;
        if (y < -2.2) y = 0.2;
        rd.angle += dt * rd.swirl;
        arr[k * 3] = Math.cos(rd.angle) * rd.radius;
        arr[k * 3 + 1] = y;
        arr[k * 3 + 2] = Math.sin(rd.angle) * rd.radius;
      }
      pos.needsUpdate = true;
    }

    // --- Lightning: occasional flash + delayed thunder ---
    e.lightningTimer -= dt;
    if (e.lightningTimer <= 0) {
      e.lightningTimer = (state.quality === 'low' ? 9 : 5) + Math.random() * 9;
      lightningFlash(1.2 + Math.random());
      const flashEl = document.getElementById('flashOverlay');
      if (flashEl) {
        flashEl.classList.remove('active');
        void flashEl.offsetWidth;
        flashEl.classList.add('active');
      }
      const distToCam = Math.hypot(e.x - camera.position.x, e.z - camera.position.z);
      playThunder(Math.min(1.2, distToCam * 0.03), Math.max(0.15, 0.6 - distToCam * 0.012));
    }

    if (isBeyondDespawnBounds(e.x, e.z)) {
      removeEnemy(i);
      continue;
    }
  }

  // Storm mood: darkens as typhoons approach / multiply (lerped in game.js)
  const count = enemies.length;
  let mood = 0;
  if (count > 0) {
    mood = Math.min(1, 0.2 + count * 0.07 + (minDistToHK < 14 ? (14 - minDistToHK) / 14 * 0.55 : 0));
  }
  state._stormMoodTarget = mood;

  // HK danger overlay — red border flash when typhoon covers HK
  const dangerEl = document.getElementById('dangerOverlay');
  if (dangerEl) {
    const anyOverHK = enemies.some(e => e.alive && !e.clearedHK && e.passedHK);
    if (anyOverHK) {
      dangerEl.classList.remove('hidden');
      dangerEl.className = state.hsi < 1500 ? 'critical' : 'active';
    } else {
      dangerEl.className = 'hidden';
    }
  }
}

export function removeEnemy(index) {
  const e = enemies[index];
  if (!e) return;
  scene.remove(e.mesh);
  e.mesh.traverse(child => {
    if (child.material) {
      if (Array.isArray(child.material)) {
        child.material.forEach(m => { if (!sharedEnemyMats.has(m)) m.dispose(); });
      } else if (!sharedEnemyMats.has(child.material)) {
        child.material.dispose();
      }
    }
    if (child.geometry && !sharedEnemyGeoms.has(child.geometry)) child.geometry.dispose();
  });
  if (e.hpBar) {
    scene.remove(e.hpBar.group);
    if (e.hpBar.fill.material) e.hpBar.fill.material.dispose();
  }
  e.alive = false;
  state.enemyCount--;
  enemies.splice(index, 1);
}

export function damageEnemy(enemy, damage) {
  if (!enemy || !enemy.alive) return;
  enemy.hp -= damage;
  if (enemy.hp <= 0) {
    state.hsi += CONFIG.killRewardHSI;
    state.enemiesKilled++;
    spawnExplosion(enemy.x, 2.5, enemy.z, 0xffab00);
    playExplosionSound();
    playHitSound();
    const idx = enemies.indexOf(enemy);
    if (idx !== -1) removeEnemy(idx);
  }
}

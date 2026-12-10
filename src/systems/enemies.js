import * as THREE from 'three';
import { scene, camera } from '../core/three-setup.js';
import { CONFIG, PRESENTATION } from '../core/config.js';
import { state } from '../core/state.js';
import { spawnBurst, spawnExplosion } from './effects.js';
import { destroySceneryNear } from './scenery.js';
import { isSeaAt, isOnMap, MAP_PLANE_SIZE, MAP_PLANE_DEPTH, MAP_OFFSET_X, MAP_OFFSET_Z } from '../world/map.js';
import { lightningFlash } from '../world/sky.js';
import { gameOver } from './ui.js';
import { playHitSound, playThunder, playSiren, playExplosionSound } from './audio.js';

export const enemies = [];

// Debug handle for live inspection (window.__enemies).
window.__enemies = enemies;

const SPAWN_EDGE_MARGIN = 0.8;
const DESPAWN_MAP_MARGIN = 2.0;

function randomInRange(min, max) {
  return min + Math.random() * (max - min);
}

// Spawn at the SEA edges of the 432 x 270 region (centre 46.4, 29.7):
// east edge (open sea; the sea check filters out Taiwan, z ~-86..-2),
// south edge (open sea), and the west edge's only sea band (z 94..106,
// the South China Sea south-west of the Pearl River estuary mouth — the
// rest of the west edge is mainland, verified against the map mask).
// Travel to HK: east 9.7 s, south 6.1 s, west band ~7.2 s at base speed.
function getOceanSpawnPoint() {
  const halfW = MAP_PLANE_SIZE / 2;
  const halfD = MAP_PLANE_DEPTH / 2;
  const minX = MAP_OFFSET_X - halfW + SPAWN_EDGE_MARGIN;
  const maxX = MAP_OFFSET_X + halfW - SPAWN_EDGE_MARGIN;
  const minZ = MAP_OFFSET_Z - halfD + SPAWN_EDGE_MARGIN;
  const maxZ = MAP_OFFSET_Z + halfD - SPAWN_EDGE_MARGIN;

  for (let attempt = 0; attempt < 80; attempt++) {
    const side = Math.floor(Math.random() * 3);
    const point = side === 0
      ? { x: maxX, z: randomInRange(minZ, maxZ) } // east edge
      : side === 1
        ? { x: randomInRange(minX, maxX), z: maxZ } // south edge
        : { x: minX, z: randomInRange(94, 106) }; // west edge, estuary sea band
    if (isOnMap(point.x, point.z) && isSeaAt(point.x, point.z)) return point;
  }
  return { x: maxX, z: MAP_OFFSET_Z };
}

function isBeyondDespawnBounds(x, z) {
  const halfW = MAP_PLANE_SIZE / 2;
  const halfD = MAP_PLANE_DEPTH / 2;
  return x < MAP_OFFSET_X - halfW - DESPAWN_MAP_MARGIN ||
    x > MAP_OFFSET_X + halfW + DESPAWN_MAP_MARGIN ||
    z < MAP_OFFSET_Z - halfD - DESPAWN_MAP_MARGIN ||
    z > MAP_OFFSET_Z + halfD + DESPAWN_MAP_MARGIN;
}

// ==================== SHARED TYPHOON RESOURCES ====================
const textureLoader = new THREE.TextureLoader();
const typhoonSpriteTexture = textureLoader.load('assets/typhoon.png');

// ==================== CANVAS SPIRAL TEXTURE ====================
// Procedural satellite-style typhoon texture, generated ONCE at module load:
// thick high-contrast spiral arms separated by DARK gap spirals, a bright
// eyewall ring and a dark eye hole. Shared by every storm; the plane
// carrying it spins with the decks.
//
// ROUND 3 (readability at a ~120-unit camera): the old 512 canvas drew
// white arms on a white body, so at play distance the storm was a pale
// smudge. The arms are now ~2x wider with a dark slate gap spiral between
// neighbouring arms, the body is dimmer so the gaps read, and the canvas
// is 1024 px so the texture stays crisp when the disc spans 25+ units.
function createSpiralCloudTexture() {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);

  // Soft cloudy body: radial falloff so the disc fades into transparency.
  // Dimmer than round 2 (0.62 centre) so the dark gaps and white arms
  // have something to contrast against.
  const body = ctx.createRadialGradient(cx, cy, 40, cx, cy, 500);
  body.addColorStop(0, 'rgba(255,255,255,0.62)');
  body.addColorStop(0.55, 'rgba(238,242,246,0.42)');
  body.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, size, size);

  // 6 logarithmic spiral arms, drawn as tapered soft-edged strokes.
  // r = 80 * exp(0.232 * theta), theta 0..2.4PI -> radius 80px..~460px.
  const armCount = 6;
  const spiralK = 0.232;
  const maxTheta = Math.PI * 2.4;
  const armPaths = [];
  for (let a = 0; a < armCount; a++) {
    const startAngle = (a / armCount) * Math.PI * 2 + 0.35 * a;
    const points = [];
    const steps = 64;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const theta = t * maxTheta;
      const r = 80 * Math.exp(spiralK * theta);
      const ang = startAngle + theta;
      points.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r, t });
    }
    armPaths.push(points);
  }

  // DARK gap spirals, offset half a step between the arms: a dark slate
  // stroke under everything, so each white arm is edged by a dark gap.
  // This is what makes the spiral read as a spiral at 100+ units instead
  // of a white blob.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const points of armPaths) {
    const gapOffset = Math.PI / armCount;
    for (let s = 0; s < points.length - 1; s++) {
      const p0 = points[s];
      const p1 = points[s + 1];
      // Recompute the gap point: same radius, angle shifted by half a step.
      const r0 = Math.hypot(p0.x - cx, p0.y - cy);
      const r1 = Math.hypot(p1.x - cx, p1.y - cy);
      const a0 = Math.atan2(p0.y - cy, p0.x - cx) + gapOffset;
      const a1 = Math.atan2(p1.y - cy, p1.x - cx) + gapOffset;
      const w = (120 - 80 * p0.t); // 120px -> 40px
      ctx.strokeStyle = 'rgba(28,44,62,0.5)';
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
      ctx.lineTo(cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1);
      ctx.stroke();
    }
  }

  for (const points of armPaths) {
    // Wide soft under-stroke, then a brighter tapered core stroke.
    // Widths are ~2x the round-2 values (canvas is 1024 now): the arms
    // are thick bands, not thin lines.
    for (const pass of [
      { width: 2.2, alpha: 0.4, blur: 60 },
      { width: 1.5, alpha: 1.0, blur: 24 }
    ]) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = pass.blur;
      for (let s = 0; s < points.length - 1; s++) {
        const p0 = points[s];
        const p1 = points[s + 1];
        const w = (148 - 108 * p0.t) * pass.width; // tapers 148px -> 40px (x pass)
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
      const pr = 68 - 48 * p.t;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, pr);
      g.addColorStop(0, 'rgba(255,255,255,0.7)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.shadowBlur = 0;

  // Bright white eyewall ring (radius ~124px) around the eye.
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.shadowColor = 'rgba(255,255,255,1)';
  ctx.shadowBlur = 28;
  ctx.lineWidth = 72;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 28;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.stroke();

  // Dark eye hole (radius ~54px — small, so the bright eyewall dominates).
  const eyeGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 54);
  eyeGrad.addColorStop(0, '#000000');
  eyeGrad.addColorStop(0.75, '#06101f');
  eyeGrad.addColorStop(1, '#0a1826');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 54, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
const spiralCloudTexture = createSpiralCloudTexture();

// Soft round cloud-puff sprite texture (radial gradient blob), shared by the
// billboarded puffs that give the storm volume from low angles.
function createPuffTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.45, 'rgba(245,248,251,0.55)');
  g.addColorStop(0.75, 'rgba(240,244,248,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const puffTexture = createPuffTexture();
const puffMats = [0.5, 0.65, 0.8].map(op => new THREE.SpriteMaterial({
  map: puffTexture, color: 0xffffff, transparent: true, opacity: op, depthWrite: false
}));

// Dark storm shadow: a radial-gradient disc that sits on the sea under the
// storm (world y ~0.55, above the +0.32 wave crests) and grounds the huge
// cloud shield — the darkened storm base. Shared texture; one mesh per
// storm, parented to the typhoon group and counter-scaled every frame so
// it stays at fixed world height/radius while the group scales with HP.
function createStormShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, size / 2);
  g.addColorStop(0, 'rgba(8,18,30,0.85)');
  g.addColorStop(0.55, 'rgba(8,18,30,0.55)');
  g.addColorStop(0.85, 'rgba(8,18,30,0.18)');
  g.addColorStop(1, 'rgba(8,18,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const stormShadowTexture = createStormShadowTexture();
const stormShadowGeom = new THREE.CircleGeometry(1, 48);
const stormShadowMat = new THREE.MeshBasicMaterial({
  map: stormShadowTexture, transparent: true, opacity: 0.5,
  depthWrite: false, side: THREE.DoubleSide
});
// Tall cloud wall: a translucent open cylinder hugging the deck cone, so
// the storm has a real vertical face from low angles instead of a stack
// of flat discs. Shared material (static opacity; the funnel pulses).
const wallGeom = new THREE.CylinderGeometry(1.45, 1.6, 2.0, 48, 1, true);
const wallMatShared = new THREE.MeshBasicMaterial({
  color: 0xe9eff5, transparent: true, opacity: 0.38,
  side: THREE.DoubleSide, depthWrite: false
});
const hpBarBgMat = new THREE.MeshBasicMaterial({ color: 0x222222, depthTest: false, depthWrite: false });
const hpBarBgGeom = new THREE.BoxGeometry(0.8, 0.05, 0.06);
const hpBarFillGeom = new THREE.BoxGeometry(0.76, 0.05, 0.05);

// Stacked spiral cloud decks (shared geometry, per-storm materials)
// ROUND 3 SCALE: the local geometry is unchanged (max deck outer radius
// 1.6), but the group scale is now 1.5..8.7 instead of 0.4..1.5, so the
// visual radius is 1.6 * scale = 2.4..13.9 world units: a full-strength
// storm spans ~28 units across, ~2.5x Hong Kong Island (~11 long) and an
// order of magnitude bigger than the round-2 max of 2.4. Deck heights
// 0..2.1 local become 0..18.3 world — a genuinely tall storm.
const deckGeoms = [
  new THREE.RingGeometry(0.3, 1.6, 64),
  new THREE.RingGeometry(0.28, 1.38, 56),
  new THREE.RingGeometry(0.24, 1.12, 48),
  new THREE.RingGeometry(0.2, 0.84, 40),
  new THREE.RingGeometry(0.18, 0.56, 32)
];
const funnelGeom = new THREE.CylinderGeometry(1.2, 0.32, 3.4, 48, 1, true);
const funnelBandGeom = new THREE.TorusGeometry(0.62, 0.07, 6, 24);
const eyeGeom = new THREE.CircleGeometry(0.20, 24);
const eyewallGeom = new THREE.TorusGeometry(0.32, 0.20, 12, 40);
const eyewallWallGeom = new THREE.CylinderGeometry(0.40, 0.48, 0.55, 32, 1, true);
const eyeWellGeom = new THREE.CylinderGeometry(0.20, 0.20, 0.55, 20, 1, true);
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

export const sharedEnemyGeoms = new Set([...deckGeoms, funnelGeom, funnelBandGeom, eyeGeom, eyewallGeom, eyewallWallGeom, eyeWellGeom, texPlaneGeom, rainGeom, hpBarBgGeom, hpBarFillGeom, wallGeom, stormShadowGeom]);
export const sharedEnemyMats = new Set([deckMatShared, planeMatShared, hpBarBgMat, wallMatShared, stormShadowMat, ...puffMats]);
// THREE.Sprite shares one module-level geometry; keep removeEnemy() from
// disposing it out from under every other storm's puffs.
sharedEnemyGeoms.add(new THREE.Sprite(puffMats[0]).geometry);

// Keep the storm shadow disc at fixed world height while its parent group
// scales with HP: the disc's world radius already tracks the visual radius
// (its local scale 1.84 x group scale), but its local height must be
// counter-scaled so its world y stays 0.55 (group origin is at y 2.3).
function updateShadowDisc(typhoonGroup) {
  const disc = typhoonGroup.userData.shadowDisc;
  if (!disc) return;
  disc.position.y = (0.55 - 2.3) / typhoonGroup.scale.x;
}

// ==================== VOLUMETRIC 3D TYPHOON ====================
export function spawnEnemy() {
  const { x, z } = getOceanSpawnPoint();

  const baseHp = CONFIG.enemyBaseHP + state.gameTime * 4;
  const hp = Math.round(baseHp * (0.4 + Math.random() * 1.2)); // 40%-160% size variety

  const typhoonGroup = new THREE.Group();
  typhoonGroup.position.set(x, 2.3, z);
  // ROUND 3 SCALE (see the deckGeoms comment): group scale 1.5..8.7
  // (was 0.4..1.5). hp/(base) is the 0.4..1.6 spawn variety factor, so a
  // 1.6x-HP storm spawns at 8.7 (visual radius 13.9) and a 0.4x one at 3.3
  // (radius 5.3). Scale shrinks toward 1.5 (radius 2.4) as the storm loses
  // HP — a dying storm visibly collapses. Stored as spawnScale so the
  // per-frame rescale in updateEnemies never pops back to a default.
  const initScale = 1.5 + (hp / (CONFIG.enemyBaseHP + state.gameTime * 4)) * 4.5;
  typhoonGroup.scale.setScalar(initScale);
  typhoonGroup.userData.hitRadius = initScale * 1.8;

  const allTyphoonMats = [];
  const decks = [];

  // --- 5 stacked spiral cloud decks, each tilted slightly and rotating at
  //     its own speed (differential rotation, like a real cyclone).
  //     Domed heights (0..2.1 local) make the storm a tall 3D tower at the
  //     round-3 scale: 0..18.3 world units at full size. Opacities 0.6..0.85
  //     layer clearly; lower decks are blue-grey. ---
  const deckHeights = [0, 0.5, 1.0, 1.55, 2.1];
  const deckOpacities = [0.6, 0.66, 0.72, 0.78, 0.85];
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
  spiralPlane.position.y = 2.14;
  spiralPlane.userData.spin = 1.5;
  typhoonGroup.add(spiralPlane);
  decks.push(spiralPlane);

  // Second spiral face halfway up the stack: the storm reads as layered
  // cloud from low angles, not one flat disc.
  const midSpiralMat = new THREE.MeshBasicMaterial({
    map: spiralCloudTexture, transparent: true, opacity: 0.45,
    side: THREE.DoubleSide, depthWrite: false
  });
  allTyphoonMats.push(midSpiralMat);
  const midSpiral = new THREE.Mesh(texPlaneGeom, midSpiralMat);
  midSpiral.rotation.x = -Math.PI / 2;
  midSpiral.position.y = 1.05;
  midSpiral.userData.spin = 1.1;
  typhoonGroup.add(midSpiral);
  decks.push(midSpiral);

  // --- Billboarded cloud puffs: soft sprites at several heights/radii,
  //     parented to the spinning decks so they orbit with the storm and give
  //     it true volume from low angles. Local radii <=1.2 stay inside the
  //     deck (1.6) at any group scale; at full size the puffs are 6-9 units
  //     across. ---
  //     Deck-local coords: local XY is the ring plane, local Z is up after
  //     the deck's -90° X rotation, so (r·cos a, r·sin a, h) orbits at height h.
  const puffSlots = [
    { deck: 1, count: 3, rMin: 0.5, rMax: 1.1, h: 0.35, sMin: 0.7, sMax: 1.0 },
    { deck: 2, count: 4, rMin: 0.5, rMax: 1.2, h: 0.45, sMin: 0.8, sMax: 1.1 },
    { deck: 3, count: 4, rMin: 0.45, rMax: 1.15, h: 0.5, sMin: 0.8, sMax: 1.1 },
    { deck: 4, count: 3, rMin: 0.4, rMax: 1.0, h: 0.4, sMin: 0.7, sMax: 1.0 }
  ];
  for (const slot of puffSlots) {
    const parent = decks[slot.deck];
    for (let i = 0; i < slot.count; i++) {
      const a = (i / slot.count) * Math.PI * 2 + Math.random() * 0.8;
      const r = slot.rMin + Math.random() * (slot.rMax - slot.rMin);
      const puff = new THREE.Sprite(puffMats[Math.floor(Math.random() * puffMats.length)]);
      const s = slot.sMin + Math.random() * (slot.sMax - slot.sMin);
      puff.scale.set(s, s * 0.7, 1);
      puff.position.set(Math.cos(a) * r, Math.sin(a) * r, slot.h);
      parent.add(puff);
    }
  }

  // --- Vortex funnel: the visible column from cloud deck down to the sea ---
  const funnelMat = new THREE.MeshBasicMaterial({
    color: 0xdfe8f0, transparent: true, opacity: 0.22,
    side: THREE.DoubleSide, depthWrite: false
  });
  allTyphoonMats.push(funnelMat);
  const funnel = new THREE.Mesh(funnelGeom, funnelMat);
  funnel.position.y = -0.7; // funnel spans -2.4..1.0 local; at full scale the
  // visible part runs from the sea surface up into the cloud base (~11 world)
  typhoonGroup.add(funnel);

  // Spiral band rings hugging the funnel give the column visible twist.
  const bandMat = new THREE.MeshBasicMaterial({ color: 0xe8eef4, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
  allTyphoonMats.push(bandMat);
  for (let i = 0; i < 3; i++) {
    const band = new THREE.Mesh(funnelBandGeom, bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = -1.5 + i * 0.7;
    band.scale.setScalar(1 - i * 0.18);
    funnel.add(band);
  }

  // --- Dark calm eye + bright eyewall, lying FLUSH on the top deck ---
  //     (top deck y = 2.1; eye disc and eyewall sit at 2.12, nothing sticks
  //     up more than ~0.25 above the top deck at the centre). The eye disc
  //     is only radius 0.20 — the thick bright eyewall dominates, not the
  //     black hole.
  const eyeMat = new THREE.MeshBasicMaterial({
    color: 0x0d1b2e, transparent: true, opacity: 0.95, side: THREE.DoubleSide
  });
  allTyphoonMats.push(eyeMat);
  const eye = new THREE.Mesh(eyeGeom, eyeMat);
  eye.rotation.x = -Math.PI / 2;
  eye.position.y = 2.12;
  typhoonGroup.add(eye);

  const eyewallMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false
  });
  allTyphoonMats.push(eyewallMat);
  const eyewall = new THREE.Mesh(eyewallGeom, eyewallMat);
  eyewall.rotation.x = Math.PI / 2;
  eyewall.position.y = 2.12;
  typhoonGroup.add(eyewall);

  // Bright eyewall cylinder around the eye + a short dark well below the eye
  // disc, so the eye reads as a hole from above and from the side.
  const eyewallWallMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
  allTyphoonMats.push(eyewallWallMat);
  const eyewallWall = new THREE.Mesh(eyewallWallGeom, eyewallWallMat);
  eyewallWall.position.y = 1.95; // spans 1.67–2.22
  typhoonGroup.add(eyewallWall);
  const eyeWellMat = new THREE.MeshBasicMaterial({ color: 0x0a1626, transparent: true, opacity: 0.95, side: THREE.DoubleSide });
  allTyphoonMats.push(eyeWellMat);
  const eyeWell = new THREE.Mesh(eyeWellGeom, eyeWellMat);
  eyeWell.position.y = 1.85; // spans 1.57–2.12, hidden inside the cloud stack
  typhoonGroup.add(eyeWell);

  // --- Tall cloud wall + dark storm base ---
  // The wall is a translucent open cylinder hugging the deck cone
  // (local radius 1.45..1.6, height 2.0 -> up to ~14 x 17 world units):
  // the storm's vertical face from low angles. The shadow disc is the
  // darkened base on the sea; it is a child of the group, so its world
  // radius (1.84 local x group scale) tracks the visual radius x 1.15
  // automatically — only its height needs counter-scaling (see
  // updateShadowDisc) so it stays at world y 0.55, above the +0.32 wave
  // crests, while the group scales with HP.
  const wall = new THREE.Mesh(wallGeom, wallMatShared);
  wall.position.y = 1.05; // spans 0.05..2.05 local
  typhoonGroup.add(wall);
  const shadowDisc = new THREE.Mesh(stormShadowGeom, stormShadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.scale.setScalar(1.84); // world radius = visual radius x 1.15
  shadowDisc.renderOrder = -1; // draw before the other transparent storm parts
  typhoonGroup.add(shadowDisc);
  typhoonGroup.userData.shadowDisc = shadowDisc;
  updateShadowDisc(typhoonGroup);

  // --- Spiral rainbands: 4 asymmetric logarithmic-spiral arms on the top deck ---
  //     Wide (0.09-0.14), bright (0.6-0.8), sitting on the top deck (y 2.13).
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
      arc.position.set(Math.cos(angle) * radius, 2.13 + seg * 0.01, Math.sin(angle) * radius);
      typhoonGroup.add(arc);
    }
  }

  // --- Satellite texture overlay (original typhoon.png) ---
  const texPlane = new THREE.Mesh(texPlaneGeom, planeMatShared);
  texPlane.rotation.x = -Math.PI / 2;
  texPlane.position.y = 2.16;
  typhoonGroup.add(texPlane);

  // --- Rain curtain: instanced points falling + swirling under the deck ---
  // 1.5x the configured count: denser rain curtain for the taller storm.
  // Rain spans the FULL local stack (-2.2..2.2, i.e. sea to cloud top at
  // any group scale); the round-2 range (-2.2..0.2) left the rain as a thin
  // band at the sea once the storm grew 8x taller.
  const rainCount = Math.round((state.quality === 'low' ? PRESENTATION.rainPerStormLow : PRESENTATION.rainPerStormHigh) * 1.5);
  const rainPositions = new Float32Array(rainCount * 3);
  const rainData = [];
  for (let i = 0; i < rainCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.3 + Math.random() * 1.9;
    const y = -2.2 + Math.random() * 4.4;
    rainPositions[i * 3] = Math.cos(a) * r;
    rainPositions[i * 3 + 1] = y;
    rainPositions[i * 3 + 2] = Math.sin(a) * r;
    rainData.push({ angle: a, radius: r, speed: 2.2 + Math.random() * 2.4, swirl: 0.9 + Math.random() * 1.1 });
  }
  const rainBufferGeom = new THREE.BufferGeometry();
  rainBufferGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 0x9fc8e8, size: 0.15, transparent: true, opacity: 0.9,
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
    pMesh.position.set(Math.cos(a) * r, 0.3 + Math.random() * 1.8, Math.sin(a) * r);
    typhoonGroup.add(pMesh);
    particleData.push({ mesh: pMesh, angle: a, radius: r, speed: 0.8 + Math.random() * 1.4 });
  }
  typhoonGroup.userData.particles = particleData;
  typhoonGroup.userData.decks = decks;
  typhoonGroup.userData.funnel = funnel;
  typhoonGroup.userData.rain = rain;
  typhoonGroup.userData.rainData = rainData;

  scene.add(typhoonGroup);

  // Health bar — billboarded to camera, always readable. Positioned above
  // the cloud top (2.3 + 2.6 x scale) and scaled with the storm (0.5 +
  // 0.8 x scale), so it stays proportional to a 28-unit storm instead of
  // a 0.8-unit speck on it. updateEnemies keeps both in sync every frame.
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(x, 2.3 + 2.6 * initScale, z);
  hpBarGroup.scale.setScalar(0.5 + initScale * 0.8);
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
    spawnScale: initScale, // full-HP group scale; updateEnemies shrinks from here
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
    turnRate: 0.05 + Math.random() * 0.12,
    wobbleSpeed: 0.4 + Math.random() * 1.2,
    wobblePhase: Math.random() * Math.PI * 2,
    // ROUND 3: wobble amp halved (was 0.5..1.5). The old wobble swung the
    // heading by up to ~7 rad integrated, so storms wandered off over land
    // and decayed before ever reaching HK; the track is still curved, but
    // the storm now heads for HK instead of meandering away from it.
    wobbleAmp: 0.2 + Math.random() * 0.4
  };

  enemies.push(enemy);
  state.enemyCount++;
}

export function updateEnemies(dt) {
  let minDistToHK = Infinity;
  let maxHitR = 0;
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (!e.alive) continue;
    if (e.mesh.userData.hitRadius > maxHitR) maxHitR = e.mesh.userData.hitRadius;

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

    // Sea regen / land decay — typhoons recharge over sea, decay over land.
    // ROUND 3: decay was (12 + hpRatio*15) * hpScale, i.e. 12-27% of max HP
    // per second over land at ANY era — a 4 s land crossing (Pearl River
    // delta, Taiwan, the HK hills) cost 48-100% of the storm, so storms
    // dissolved before reaching HK and HSI ballooned. Decay is now
    // (4 + hpRatio*6) * hpScale, ~2-5%/s: a land crossing hurts but a storm
    // with 3x the HP (CONFIG.enemyBaseHP 300) survives it and reaches HK.
    const hpScale = 1 + state.gameTime * 0.04;
    if (isOnMap(e.x, e.z) && isSeaAt(e.x, e.z)) {
      const regenPerSec = (2 + Math.random() * 3) * hpScale;
      e.hp = Math.min(e.maxHp, e.hp + regenPerSec * dt);
    } else {
      const decayPerSec = (4 + (e.hp / e.maxHp) * 6) * hpScale;
      e.hp -= decayPerSec * dt;
      if (e.hp <= 0) {
        spawnBurst(e.x, 2.5, e.z, 0x4fc3f7, 8);
        removeEnemy(i);
        continue;
      }
    }

    // Size follows HP: shrinks from the spawn scale toward 1.5 (visual
    // radius 2.4) as the storm is beaten down. spawnScale anchors the top
    // so a storm never pops back up to a default size on the first frame.
    const hpRatio = Math.max(0, e.hp / e.maxHp);
    const newScale = 1.5 + (e.spawnScale - 1.5) * hpRatio;
    if (e.mesh.scale.x !== newScale) {
      e.mesh.scale.setScalar(newScale);
      e.mesh.userData.hitRadius = newScale * 1.8;
    }
    updateShadowDisc(e.mesh);

    // HP bar position — billboard to camera, scaled with the storm.
    e.hpBar.group.position.set(e.x, 2.3 + 2.6 * e.mesh.scale.x, e.z);
    e.hpBar.group.scale.setScalar(0.5 + e.mesh.scale.x * 0.8);
    e.hpBar.group.quaternion.copy(camera.quaternion);
    e.hpBar.fill.scale.x = Math.max(0.01, hpRatio);
    e.hpBar.fill.position.x = -0.38 * (1 - hpRatio);
    const hpColor = hpRatio > 0.5 ? 0x66bb6a : (hpRatio > 0.25 ? 0xffa726 : 0xef5350);
    e.hpBar.fill.material.color.setHex(hpColor);

    // HSI drain while the typhoon covers HK. The trigger is the HK danger
    // radius PLUS the storm's own hit radius: a 14-unit storm starts
    // draining HSI when its leading edge reaches the HK zone, not only
    // when its centre arrives. (hitRadius was just rescaled with HP above.)
    if (distToCenter < CONFIG.islandRadius + e.mesh.userData.hitRadius) {
      if (!e.passedHK) {
        e.passedHK = true;
        if (!e.sirenPlayed) {
          e.sirenPlayed = true;
          playSiren();
        }
      }
      if (!e.clearedHK && e.passedHK) {
        const hsiDrain = e.hp * CONFIG.hsiDrainPerHp * dt;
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
        if (y < -2.2) y = 2.2; // recycle to the cloud top (full-stack range)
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

  // Storm mood: darkens as typhoons approach / multiply (lerped in game.js).
  // The approach radius grows with the biggest live storm: a 14-unit storm
  // darkens the sky when its edge nears HK, not only when its centre does.
  const count = enemies.length;
  let mood = 0;
  if (count > 0) {
    const moodR = 14 + maxHitR;
    mood = Math.min(1, 0.2 + count * 0.07 + (minDistToHK < moodR ? (moodR - minDistToHK) / moodR * 0.55 : 0));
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

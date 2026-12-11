import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { state } from '../core/state.js';

// ==================== VISUAL EFFECTS ====================
// Pooled shared geometries; per-effect materials are disposed on expiry.
// No per-frame allocations in the hot loop beyond the small Vector3 reuse below.
// Wow dimensions (read from the default camera, now ~120 units out — the
// default was pulled back for a wider region view; the camera agent owns
// the exact number, this file designs for 120):
//   laser core tube radius 0.20 + len*0.0015 world units (0.245 at 30u,
//     0.30 at 67.5u) -> 4.7-5.8 px core at 120 units, 1.0-1.3 px at 480;
//     glow 3x the core, opacity 0.45 -> 14-17 px soft halo at 120, 3-4 px
//     at 480. ROUND 13: the old core (0.55 + len*0.008, dia 1.6-2.2u)
//     was ~as wide as Hong Kong Island itself (2.5u across, map.js) and
//     the old glow (dia 4.7-6.5u) 2-2.6x the island — the README
//     laser-action shot showed two beams wider than the island. The
//     tower's turret head is 0.75u wide and its barrels 0.18-0.24u dia, so
//     the beam is now ~2/3 of the head width (~2.5x barrel dia): it reads
//     as coming FROM the tower. Pixel budget (FOV 45, 1920x959):
//     9.58 px/u at the 120.8u default camera, 2.11 px/u at the 550u
//     region camera — the core stays ~5 px at play distance, and at
//     region distance the halo (~4 px) + impact flash (dia 12.6u, ~27 px)
//     still signal a firing tower (verified in /tmp/r13-beam-px.mjs).
//   laser beam life 0.45 s (was 0.20): ~90% duty cycle at the 0.5 s attack
//     interval, so the beam reads as near-continuous while a tower fires
//   laser impact flash: grows 0.9 -> ~6.3 units radius, life 0.35 s
//   laser impact ring: final radius ~4.2 units, depthTest false
//   muzzle flash: radius ~1.6, life 0.35 s
//   kill fireball: peaks at ~3.4 world units radius, life 0.7s
//   kill shockwave ring: expands to ~3.6 world units radius, life 0.8s
//
// ROUND 4 ROOT CAUSE (beam seen once in ~20 min, verified live; the
// spawn/lifetime path was already correct — node harness: 6 shots in 3 s,
// 89% duty cycle, core radius 0.66 at 30 units, life 0.45 s): the beam was
// ADDITIVE white (#fffde7 core, #ffeb3b glow) over a near-white storm
// (deck colours 0xf2f4f6-0xffffff, satellite face 0.95 opacity) and a
// pale sky-reflecting sea (shader sky colour 0x9dc8e0) — additive light on
// an already-bright background adds almost nothing, so the core was
// invisible wherever it crossed the storm or the bright sea. It was also
// renderOrder 0 with fog on, so the storm's own semi-opaque decks (drawn
// later in transparent back-to-front order) could paint straight over it.
// The fix: the beam is now NORMAL-blended saturated amber (0xffb300) with
// a white-hot inner core — amber reads against white cloud AND blue sea
// alike — fog off, depthTest off, renderOrder 20/21 so it draws after the
// storm decks; the additive glow stays as a halo over dark water only.
// Same treatment (fog off, renderOrder up) for the impact flash/ring and
// the muzzle flash, which share the fault: they are inside the cloud mass
// and were being overpainted by the decks.
//
// ROUND 3 ROOT CAUSE (invisible beam, verified live 18:45-19:02): the beam
// was NOT missing — fireLaser calls spawnLaserBeam on every shot BEFORE
// damageEnemy, and the floating damage numbers prove fireLaser ran, so the
// beam spawned, lived its full 0.2 s (~12 frames) and was never culled.
// It was quantitatively invisible at play distance: the old core was
// 0.12*rScale radius (0.46-0.67 units diameter), which at the 90-130 unit
// camera subtends ~5 px and at the 480-unit region overview ~1 px, the
// 0.35-opacity additive glow washed out against the bright golden-hour
// sea, and at 0.2 s life / 0.5 s interval it was absent 60% of the time.
// The fix sizes the beam in WORLD units for a 120-unit camera (above),
// stretches its life to 0.45 s, and adds a big impact flash + ring at the
// target, so the shot reads at every camera distance the game is played at.

const effectGeom = new THREE.SphereGeometry(1, 6, 6);
const burstGeom = new THREE.SphereGeometry(1, 4, 4);
const laserCoreGeom = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
const laserGlowGeom = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
const fireballGeom = new THREE.SphereGeometry(1, 12, 12);
const impactRingGeom = new THREE.TorusGeometry(0.5, 0.05, 8, 32);
const shockwaveGeom = new THREE.TorusGeometry(0.5, 0.06, 8, 48);
const smokeGeom = new THREE.SphereGeometry(1, 6, 6);
// Shared geometries — never disposed per effect (see clearEffects/updateEffects)
const _sharedGeoms = new Set([effectGeom, burstGeom, laserCoreGeom, laserGlowGeom, fireballGeom, impactRingGeom, shockwaveGeom, smokeGeom]);

export const effects = [];
export const smokeParticles = [];

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();

export function spawnEffect(x, y, z, color, duration) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
  const mesh = new THREE.Mesh(effectGeom, mat);
  mesh.scale.setScalar(0.1);
  mesh.position.set(x, y, z);
  scene.add(mesh);
  effects.push({ mesh, mat, geom: effectGeom, life: duration, maxLife: duration, _baseScale: 0.1 });
}

/** Multi-particle burst flying outward from a point.
 *  `sizeScale` multiplies the particle size (default 1 = 0.04 units, the
 *  old size — invisible at a 120-unit camera; laser impacts pass 3). */
export function spawnBurst(x, y, z, color, count, sizeScale = 1) {
  const n = count || 8;
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const speed = 1.5 + Math.random() * 3;
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(burstGeom, mat);
    mesh.scale.setScalar(0.04 * sizeScale);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    effects.push({
      mesh, mat, life: 0.5, maxLife: 0.5, geom: burstGeom, _baseScale: 0.04 * sizeScale,
      _vx: Math.cos(angle) * speed,
      _vz: Math.sin(angle) * speed,
      _vy: 0.8 + Math.random() * 1.5,
      _burst: true
    });
  }
}

/** Expanding shockwave ring lying flat on the XZ plane — the unmissable
 *  signature of a kill explosion (also reusable for big impacts). Grows from
 *  ~0.3 to ~3.6 world units radius over its life while fading out. */
export function spawnShockwaveRing(x, y, z, color = 0xffab00, scale = 1) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(shockwaveGeom, mat);
  ring.position.set(x, y, z);
  ring.rotation.x = Math.PI / 2; // torus lies flat on the XZ plane
  scene.add(ring);
  effects.push({
    mesh: ring, mat, geom: shockwaveGeom, life: 0.8, maxLife: 0.8,
    _shockwave: true, _baseOpacity: 0.9, _shockScale: scale
  });
}

/** Full kill explosion: fireball + flash + shockwave ring + burst + smoke +
 *  debris + camera shake. Sized to be unmissable from the default camera. */
export function spawnExplosion(x, y, z, color = 0xff6d00) {
  // Fireball: bright orange/yellow sphere, peaks at ~3.4 world units radius
  const ballMat = new THREE.MeshBasicMaterial({ color: 0xffb300, transparent: true, opacity: 0.95 });
  const ball = new THREE.Mesh(fireballGeom, ballMat);
  ball.scale.setScalar(0.6);
  ball.position.set(x, y, z);
  scene.add(ball);
  effects.push({ mesh: ball, mat: ballMat, life: 0.7, maxLife: 0.7, geom: fireballGeom, _fireball: true, _baseScale: 0.6, _baseOpacity: 0.95 });
  // Flash
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
  const flash = new THREE.Mesh(effectGeom, flashMat);
  flash.scale.setScalar(0.5);
  flash.position.set(x, y, z);
  scene.add(flash);
  effects.push({ mesh: flash, mat: flashMat, life: 0.4, maxLife: 0.4, geom: effectGeom, _explosionFlash: true, _baseScale: 0.5 });
  // Shockwave ring — the big expanding signature, no other file needs to change
  spawnShockwaveRing(x, y, z, 0xffd54f, 1);
  spawnShockwaveRing(x, y - 0.1, z, 0xffffff, 0.6);
  // 30 burst particles: orange / yellow / white
  spawnBurst(x, y, z, color, 16);
  spawnBurst(x, y, z, 0xffd54f, 8);
  spawnBurst(x, y, z, 0xffffff, 6);
  // Debris: 7 tumbling dark chunks
  for (let i = 0; i < 7; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 2 + Math.random() * 3;
    const mat = new THREE.MeshBasicMaterial({ color: 0x37474f, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(burstGeom, mat);
    mesh.scale.setScalar(0.09);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    effects.push({
      mesh, mat, life: 0.7, maxLife: 0.7, geom: burstGeom, _baseScale: 0.09,
      _vx: Math.cos(angle) * speed,
      _vz: Math.sin(angle) * speed,
      _vy: 2 + Math.random() * 2,
      _burst: true,
      _tumbleX: (Math.random() - 0.5) * 12,
      _tumbleY: (Math.random() - 0.5) * 12
    });
  }
  spawnSmoke(x, y + 0.4, z, 10, 2.0);
  state.shake = Math.min(0.9, state.shake + 0.45);
}

/** Smoke puffs that rise, expand and fade */
export function spawnSmoke(x, y, z, count = 3, sizeScale = 1) {
  for (let i = 0; i < count; i++) {
    const size = (0.12 + Math.random() * 0.14) * sizeScale;
    const mat = new THREE.MeshBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.5, depthWrite: false });
    const mesh = new THREE.Mesh(smokeGeom, mat);
    mesh.scale.setScalar(size);
    mesh.position.set(x + (Math.random() - 0.5) * 0.3, y + Math.random() * 0.2, z + (Math.random() - 0.5) * 0.3);
    scene.add(mesh);
    smokeParticles.push({
      mesh, mat, baseSize: size,
      vx: (Math.random() - 0.5) * 0.3, vy: 0.5 + Math.random() * 0.5, vz: (Math.random() - 0.5) * 0.3,
      life: 1.2 + Math.random(), maxLife: 2.2
    });
  }
}

/** Where a laser aims on a typhoon: into the cloud mass, not at the group's
 *  sea-level origin. The storm's visual centre rises with its scale (deck
 *  top ~2.14 x scale), so the aim height is 2.3 + 1.2 x scale — mid-lower
 *  cloud at full size (~11 world units up), just above the deck base at
 *  minimum size. Shared by fireLaser (towers.js) and spawnLaserMuzzle. */
export function laserAimY(target) {
  return 2.3 + 1.2 * (target.mesh?.scale.x || 1);
}

/** Thick glowing beam between two points (LaserTower): saturated amber
 *  core tube (NORMAL blending — reads against white cloud and blue sea
 *  alike, where the old additive white core vanished) + white-hot inner
 *  core + larger additive outer glow tube. ROUND 13 — sized to the
 *  TOWER, not the camera: core radius 0.20 + len*0.0015 (0.245 at a
 *  30-unit shot, 0.30 at max range), glow 3x wider, life 0.45 s. The
 *  round-12 beam (core 0.55 + len*0.008, dia 1.6-2.2u; glow dia
 *  4.7-6.5u) was as wide as Hong Kong Island (2.5u across) and its glow
 *  2-2.6x the island — Death-Star scale next to a 0.75u-wide turret
 *  head. The new core (dia 0.49-0.60u) is ~2/3 of the head width and
 *  ~2.5x the barrel diameter, and still 4.7-5.8 px at the 120-unit
 *  default camera (9.58 px/u at FOV 45, 1920x959). fog off, depthTest
 *  off, renderOrder 20/21: the beam draws after the storm's own
 *  semi-opaque decks instead of being overpainted by them. */
export function spawnLaserBeam(x1, y1, z1, x2, y2, z2, color) {
  const start = new THREE.Vector3(x1, y1, z1);
  const end = new THREE.Vector3(x2, y2, z2);
  _dir.copy(end).sub(start);
  const len = _dir.length();
  if (len < 0.1) return;
  const cols = color || 0xffeb3b;
  // ROUND 13 — tower-scale radii (see the header): core 0.245 at a
  // 30-unit shot, 0.30 at max range (diameter 0.49-0.60 units -> 4.7-5.8 px
  // at 120 units, 1.0-1.3 px at 480); glow 3x wider for the halo. Life
  // 0.45 s: a tower firing every 0.5 s shows a beam ~90% of the time
  // instead of a 0.2 s flicker. The old radii (0.55 + len*0.008, glow 3x)
  // made a 2.2-unit core and a 6.5-unit glow — wider than HK Island.
  const coreR = 0.20 + len * 0.0015;
  const glowR = coreR * 3.0;
  const life = 0.45;

  // Saturated amber core tube — normal blending so it cannot wash out
  // against the white storm or the bright sea (the round-3 additive
  // white core was invisible exactly there).
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xffb300, transparent: true, opacity: 0.95,
    fog: false, depthWrite: false, depthTest: false
  });
  const core = new THREE.Mesh(laserCoreGeom, coreMat);
  core.scale.set(coreR, len, coreR);
  core.position.copy(start).add(_dir.clone().multiplyScalar(0.5));
  core.quaternion.setFromUnitVectors(_up, _dir.clone().normalize());
  core.renderOrder = 20;
  scene.add(core);
  effects.push({ mesh: core, mat: coreMat, life, maxLife: life, geom: laserCoreGeom, _laserBeam: true, _baseOpacity: 0.95 });

  // White-hot inner core — the hottest part of the beam, same geometry.
  const hotMat = new THREE.MeshBasicMaterial({
    color: 0xfffde7, transparent: true, opacity: 0.98,
    fog: false, depthWrite: false, depthTest: false
  });
  const hot = new THREE.Mesh(laserCoreGeom, hotMat);
  hot.scale.set(coreR * 0.45, len, coreR * 0.45);
  hot.position.copy(core.position);
  hot.quaternion.copy(core.quaternion);
  hot.renderOrder = 21;
  scene.add(hot);
  effects.push({ mesh: hot, mat: hotMat, life, maxLife: life, geom: laserCoreGeom, _laserBeam: true, _baseOpacity: 0.98 });

  // Larger outer glow tube (additive halo — only reads over dark water,
  // the normal-blended core above carries the beam everywhere else).
  const glowMat = new THREE.MeshBasicMaterial({
    color: cols, transparent: true, opacity: 0.45,
    blending: THREE.AdditiveBlending, fog: false, depthWrite: false, depthTest: false
  });
  const glow = new THREE.Mesh(laserGlowGeom, glowMat);
  glow.scale.set(glowR, len, glowR);
  glow.position.copy(start).add(_dir.clone().multiplyScalar(0.5));
  glow.quaternion.setFromUnitVectors(_up, _dir.clone().normalize());
  glow.renderOrder = 19;
  scene.add(glow);
  effects.push({ mesh: glow, mat: glowMat, life, maxLife: life, geom: laserGlowGeom, _laserBeam: true, _baseOpacity: 0.45 });
}

/** Big laser impact at the target point, sized to read at a 120-unit
 *  camera: an amber flash that grows 0.9 -> ~6.3 units radius, a white
 *  core flash, an expanding ring (final radius ~4.2 units, depthTest
 *  false so it reads inside the cloud, not behind the decks), and sparks.
 *  Amber/white, not pure white, so it contrasts against the white cloud. */
export function spawnLaserImpact(x, y, z, fromX, fromZ, color = 0xffeb3b) {
  // fog off + renderOrder 20/21: the flash sits inside the cloud mass and
  // must draw after the storm decks, not be overpainted by them (round 4).
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.95, fog: false, depthTest: false, depthWrite: false });
  const flash = new THREE.Mesh(effectGeom, flashMat);
  flash.scale.setScalar(0.9);
  flash.position.set(x, y, z);
  flash.renderOrder = 20;
  scene.add(flash);
  effects.push({ mesh: flash, mat: flashMat, life: 0.35, maxLife: 0.35, geom: effectGeom, _explosionFlash: true, _baseScale: 0.9 });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, fog: false, depthTest: false, depthWrite: false });
  const core = new THREE.Mesh(effectGeom, coreMat);
  core.scale.setScalar(0.55);
  core.position.set(x, y, z);
  core.renderOrder = 21;
  scene.add(core);
  effects.push({ mesh: core, mat: coreMat, life: 0.25, maxLife: 0.25, geom: effectGeom, _explosionFlash: true, _baseScale: 0.55 });
  const ringMat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, fog: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(impactRingGeom, ringMat);
  ring.position.set(x, y, z);
  ring.lookAt(fromX, y, fromZ);
  ring.renderOrder = 20;
  scene.add(ring);
  effects.push({ mesh: ring, mat: ringMat, life: 0.4, maxLife: 0.4, geom: impactRingGeom, _impactRing: true, _baseOpacity: 0.9, _impactScale: 3 });
  spawnBurst(x, y, z, 0xffeb3b, 12, 3);
  spawnBurst(x, y, z, 0xffffff, 6, 3);
}

/** Expanding impact ring at a laser hit point, facing the firing tower.
 *  `scale` multiplies the final radius for region-scale readability. */
export function spawnImpactRing(x, y, z, fromX, fromZ, color = 0xffeb3b, scale = 1) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, fog: false, depthWrite: false, side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(impactRingGeom, mat);
  ring.position.set(x, y, z);
  ring.lookAt(fromX, y, fromZ);
  ring.renderOrder = 20; // draw after the storm decks (round 4, same fault as the beam)
  scene.add(ring);
  effects.push({ mesh: ring, mat, life: 0.35, maxLife: 0.35, geom: impactRingGeom, _impactRing: true, _baseOpacity: 0.9, _impactScale: scale });
}

/** Muzzle flash at the computed barrel tip position (head height 2.0).
 *  Big double flash — white core + yellow halo — so the shot's origin reads
 *  from a 120-unit camera: core radius 1.6 (was 0.75), halo 1.15 (was 0.5),
 *  life 0.35 s (was 0.28 s). Aims at laserAimY(target), the cloud mass. */
export function spawnLaserMuzzle(tower, target) {
  const dx = target.x - tower.wx;
  const dz = target.z - tower.wz;
  const dy = laserAimY(target) - 2.0;
  const aimDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (aimDist > 0.01) {
    const bx = tower.wx + 1.1 * dx / aimDist;
    const by = 2.0 + 1.1 * dy / aimDist;
    const bz = tower.wz + 1.1 * dz / aimDist;
    // Big expanding white flash (same growth pattern as the explosion flash)
    // fog off + renderOrder 20: the muzzle flash must not be fogged or
    // overpainted by the storm decks (round 4, same fault as the beam).
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, fog: false });
    const flash = new THREE.Mesh(effectGeom, flashMat);
    flash.scale.setScalar(1.6);
    flash.position.set(bx, by, bz);
    flash.renderOrder = 20;
    scene.add(flash);
    effects.push({ mesh: flash, mat: flashMat, life: 0.35, maxLife: 0.35, geom: effectGeom, _muzzleFlash: true, _baseScale: 1.6 });
    // Yellow halo flash around the white core
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xffeb3b, transparent: true, opacity: 0.9, fog: false });
    const halo = new THREE.Mesh(effectGeom, haloMat);
    halo.scale.setScalar(1.15);
    halo.position.set(bx, by, bz);
    halo.renderOrder = 20;
    scene.add(halo);
    effects.push({ mesh: halo, mat: haloMat, life: 0.3, maxLife: 0.3, geom: effectGeom, _muzzleFlash: true, _baseScale: 1.15 });
    spawnEffect(bx, by, bz, 0xffeb3b, 0.15);
    spawnEffect(bx, by, bz, 0xffffff, 0.08);
  }
}

/** Clear all active effects — safe for game restart (preserves shared geometries) */
export function clearEffects() {
  for (const e of effects) {
    scene.remove(e.mesh);
    e.mat.dispose();
    if (e.geom && !_sharedGeoms.has(e.geom)) e.geom.dispose();
  }
  effects.length = 0;
  clearSmokeParticles();
}

export function clearSmokeParticles() {
  for (const p of smokeParticles) {
    scene.remove(p.mesh);
    p.mat.dispose();
  }
  smokeParticles.length = 0;
}

export function updateEffects(dt) {
  // ROUND 7 — VISUAL DT CLAMP + SPAWN-FRAME GUARANTEE: game.js calls
  // updateEffects with the game dt, capped at 1.0 s/frame — at the
  // verification browser's ~2 s/frame a 0.45 s beam (0.35 s muzzle /
  // impact flashes, 0.7 s fireball) spawned in updateTowers was aged a
  // full 1.0 s by the updateEffects call later in the SAME frame and
  // culled before any render — beams were spawned and died unseen
  // (worker B proved the damage works; only the visuals never
  // survived to a frame). Two changes, both visual-only (no gameplay
  // state lives here):
  // (1) age/motion run on at most 0.25 s per frame — the same visual-dt
  // cap game.js already uses for boats/clouds/planes (rawDt) — so a
  // long frame can never skip an effect past its whole life;
  // (2) an effect is never aged on the frame it spawned (its _seen
  // flag is set instead), so every effect is rendered at least once at
  // full strength, however short its life. A 0.45 s beam now renders
  // in 2 frames at 2 s/frame (spawn frame + one more); at full rate
  // the clamp never engages and the skip adds at most one ~16 ms frame.
  // dt == 0 (paused/menu) still freezes everything, as before.
  dt = Math.min(dt, 0.25);
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (!e._seen) {
      e._seen = true; // spawn frame: render at full strength, age from next frame
    } else {
      e.life -= dt;
      if (e.life <= 0) {
        scene.remove(e.mesh);
        e.mat.dispose();
        if (e.geom && !_sharedGeoms.has(e.geom)) e.geom.dispose();
        effects.splice(i, 1);
        continue;
      }
    }
    const ratio = e.life / e.maxLife;
    e.mat.opacity = (e._baseOpacity ?? 1) * ratio;

    if (e._tornado) {
      e.mesh.position.x += e._vx * dt;
      e.mesh.position.z += e._vz * dt;
      e.mesh.position.y += e._upSpeed * dt;
      e._upSpeed -= 0.5 * dt;
      e.mesh.rotation.x += e._spin * dt;
      e.mesh.rotation.z += e._spin * 0.7 * dt;
      e.mesh.scale.setScalar(0.9 + ratio * 0.3);
    } else if (e._fireball) {
      // 0.6 -> ~3.4 over its life, then fades
      e.mesh.scale.setScalar((e._baseScale ?? 0.6) * (1 + (1 - ratio) * 4.6));
    } else if (e._explosionFlash) {
      e.mesh.scale.setScalar((e._baseScale ?? 0.3) * (1 + (1 - ratio) * 6));
    } else if (e._muzzleFlash) {
      // Muzzle flash: gentler growth than an explosion (x3.5, not x7) so a
      // 1.6-unit flash peaks at ~5.6 units instead of engulfing the tower.
      e.mesh.scale.setScalar((e._baseScale ?? 0.3) * (1 + (1 - ratio) * 2.5));
    } else if (e._shockwave) {
      // Flat ring grows 0.3 -> ~3.6 world units radius (times _shockScale)
      const grow = (0.6 + (1 - ratio) * 6.6) * (e._shockScale ?? 1);
      e.mesh.scale.set(grow, grow, grow);
    } else if (e._impactRing) {
      const grow = (0.4 + (1 - ratio) * 2.4) * (e._impactScale ?? 1);
      e.mesh.scale.set(grow, grow, grow);
    } else if (e._burst) {
      e.mesh.position.x += e._vx * dt;
      e.mesh.position.z += e._vz * dt;
      e.mesh.position.y += e._vy * dt;
      e._vx *= 0.96;
      e._vz *= 0.96;
      e._vy -= 2.5 * dt;
      e.mesh.scale.setScalar((e._baseScale ?? 1) * (0.8 + (1 - ratio) * 0.6));
      if (e._tumbleX) e.mesh.rotation.x += e._tumbleX * dt;
      if (e._tumbleY) e.mesh.rotation.y += e._tumbleY * dt;
    } else if (e._repelRing) {
      e.mesh.position.x += e._vx * dt;
      e.mesh.position.y += e._vy * dt;
      e.mesh.position.z += e._vz * dt;
      // Fast ring reaches ~3.0x; slow trailing ring starts bigger, reaches ~3.6x
      const grow = e._repelSlow
        ? 1.4 + (1 - ratio) * 2.2
        : 0.9 + (1 - ratio) * 2.1;
      e.mesh.scale.set(grow, grow, grow);
    } else if (!e._laserBeam) {
      e.mesh.scale.setScalar((e._baseScale ?? 1) * (1 + (1 - ratio) * 2));
    }
  }

  // Smoke particles
  for (let i = smokeParticles.length - 1; i >= 0; i--) {
    const p = smokeParticles[i];
    p.life -= dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      p.mat.dispose();
      smokeParticles.splice(i, 1);
      continue;
    }
    const ratio = p.life / p.maxLife;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.vx *= 0.97;
    p.vy *= 0.98;
    p.vz *= 0.97;
    p.mat.opacity = ratio * 0.5;
    p.mesh.scale.setScalar(p.baseSize * (0.5 + (1 - ratio) * 1.2));
  }
}

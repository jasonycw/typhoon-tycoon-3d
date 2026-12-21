import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { state } from '../core/state.js';

// ==================== VISUAL EFFECTS ====================
// ROUND 16 effect scale contract (audit §9): effects are sized to the
// STRUCTURE that fires them (footprint dia 1.6-2.4 u, turret 0.45 u),
// not to the camera. Exact radii implemented here:
//   laser core diameter 0.10-0.135 u (radius 0.05 + len*0.0001, capped
//     0.0675 at max range), white-hot centre dia ~0.045-0.06, outer
//     glow diameter 0.26 u. At the 120 u default camera (9.6 px/u) the
//     core is ~1 px inside a ~2.5 px glow; at HK view (67 px/u) 7-9 px.
//   muzzle flash peak radius 0.20 (core) / 0.28 (halo)
//   laser impact flash peak radius 0.70, white core 0.40, impact ring
//     final outer radius 0.83 (x scale argument)
//   kill fireball peak radius 1.08, flash 0.66, shockwave is a thin
//     fading ring only, final radius 2.4 x scale (kill: 2.4)
//   freeze / repel effects use the same scale (towers.js): freeze core
//     dia 0.09, repel pulse rings radius <= 0.54, repel wave ring final
//     radius exactly the gameplay range.
// Beam colour/blending lessons from rounds 3-4 still apply: NORMAL-
// blended saturated amber core (additive white washed out against the
// white storm and pale sea), fog off, depthTest off, renderOrder
// 19-21 so effects draw after the storm's semi-opaque decks instead
// of being overpainted by them. Beam life 0.45 s at a 0.5 s attack
// interval reads as near-continuous fire.
//
// Pooled shared geometries; per-effect materials are disposed on
// expiry. No per-frame allocations in updateEffects; spawn functions
// reuse module temps instead of allocating vectors.

/** Laser turret head centre height — must match the mesh in towers.js. */
export const LASER_HEAD_Y = 1.28;

const effectGeom = new THREE.SphereGeometry(1, 10, 8);
const burstGeom = new THREE.SphereGeometry(1, 6, 5);
const laserCoreGeom = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const laserGlowGeom = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const fireballGeom = new THREE.SphereGeometry(1, 14, 10);
// Impact ring: torus centre radius 0.5, tube 0.05 -> outer 0.55 at
// scale 1; updateEffects grows it to 1.5x, so final outer radius is
// 0.83 x the caller's scale.
const impactRingGeom = new THREE.TorusGeometry(0.5, 0.05, 8, 40);
// Shockwave: flat unit ring, scaled directly to its radius in
// updateEffects (final radius = 2.4 x caller scale). Two band widths:
// the kill ring (scale ~1) needs a visible band; the repel wave
// (scale = range/2.4, final radius 45-55) must stay a thin line, so
// its band is 0.6% of radius (0.27 u at range 45) instead of 4%.
const shockwaveGeom = new THREE.RingGeometry(0.96, 1.0, 56);
const shockwaveThinGeom = new THREE.RingGeometry(0.994, 1.0, 96);
const smokeGeom = new THREE.SphereGeometry(1, 8, 6);
// Shared geometries — never disposed per effect (see clearEffects/updateEffects)
const _sharedGeoms = new Set([effectGeom, burstGeom, laserCoreGeom, laserGlowGeom, fireballGeom, impactRingGeom, shockwaveGeom, shockwaveThinGeom, smokeGeom]);

export const effects = [];
export const smokeParticles = [];

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _start = new THREE.Vector3();
const _end = new THREE.Vector3();

export function spawnEffect(x, y, z, color, duration) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false });
  const mesh = new THREE.Mesh(effectGeom, mat);
  mesh.scale.setScalar(0.10);
  mesh.position.set(x, y, z);
  mesh.renderOrder = 20;
  scene.add(mesh);
  effects.push({ mesh, mat, geom: effectGeom, life: duration, maxLife: duration, _baseScale: 0.10, _baseOpacity: 1 });
}

/** Multi-particle burst flying outward from a point. Particle radius
 *  0.035 x sizeScale; speeds keep the cloud inside ~1 u of the origin
 *  over its 0.5 s life (structure scale, not a firework). */
export function spawnBurst(x, y, z, color, count, sizeScale = 1) {
  const n = count || 8;
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const speed = 0.7 + Math.random() * 1.3;
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false });
    const mesh = new THREE.Mesh(burstGeom, mat);
    mesh.scale.setScalar(0.035 * sizeScale);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 20;
    scene.add(mesh);
    effects.push({
      mesh, mat, life: 0.5, maxLife: 0.5, geom: burstGeom, _baseScale: 0.035 * sizeScale,
      _vx: Math.cos(angle) * speed,
      _vz: Math.sin(angle) * speed,
      _vy: 0.5 + Math.random() * 0.9,
      _burst: true
    });
  }
}

/** Expanding flat ring on the XZ plane — a fading ring ONLY (no filled
 *  disc, no fat torus). Final outer radius is exactly 2.4 x `scale`:
 *  kill shockwave scale 1 -> 2.4 u; repel wave passes range/2.4 so it
 *  stops exactly at the gameplay range and never beyond it. */
export function spawnShockwaveRing(x, y, z, color = 0xffab00, scale = 1) {
  const geom = scale > 3 ? shockwaveThinGeom : shockwaveGeom;
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.85,
    depthWrite: false, side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(geom, mat);
  ring.position.set(x, y, z);
  ring.rotation.x = -Math.PI / 2; // ring lies flat on the XZ plane
  ring.scale.setScalar(0.35 * scale);
  ring.renderOrder = 19;
  scene.add(ring);
  effects.push({
    mesh: ring, mat, geom, life: 0.8, maxLife: 0.8,
    _shockwave: true, _baseOpacity: 0.85, _shockScale: scale
  });
}

/** Kill explosion at structure scale: fireball peak radius 1.08,
 *  flash 0.66, thin shockwave ring to 2.4, sparks, debris, smoke.
 *  The caller (enemies.js) passes a legacy height; the rebuilt storm
 *  cloud top is 1.2-2.4 u (audit §10), so the blast is clamped into
 *  the cloud mass at y <= 1.35 instead of floating above it. */
export function spawnExplosion(x, y, z, color = 0xff6d00) {
  const cy = Math.min(y, 1.35);
  const ballMat = new THREE.MeshBasicMaterial({ color: 0xffb300, transparent: true, opacity: 0.95, depthWrite: false, fog: false });
  const ball = new THREE.Mesh(fireballGeom, ballMat);
  ball.scale.setScalar(0.45);
  ball.position.set(x, cy, z);
  ball.renderOrder = 20;
  scene.add(ball);
  effects.push({ mesh: ball, mat: ballMat, life: 0.7, maxLife: 0.7, geom: fireballGeom, _fireball: true, _baseScale: 0.45, _baseOpacity: 0.95 });
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, fog: false });
  const flash = new THREE.Mesh(effectGeom, flashMat);
  flash.scale.setScalar(0.30);
  flash.position.set(x, cy, z);
  flash.renderOrder = 21;
  scene.add(flash);
  effects.push({ mesh: flash, mat: flashMat, life: 0.4, maxLife: 0.4, geom: effectGeom, _explosionFlash: true, _baseScale: 0.30, _baseOpacity: 0.95 });
  spawnShockwaveRing(x, Math.max(0.25, cy - 0.6), z, 0xffd54f, 1);
  spawnShockwaveRing(x, Math.max(0.2, cy - 0.7), z, 0xffffff, 0.6);
  spawnBurst(x, cy, z, color, 14, 1.6);
  spawnBurst(x, cy, z, 0xffd54f, 8, 1.4);
  spawnBurst(x, cy, z, 0xffffff, 6, 1.2);
  // Debris: 7 tumbling dark chunks, structure-scale speeds.
  for (let i = 0; i < 7; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.7 + Math.random() * 1.2;
    const mat = new THREE.MeshBasicMaterial({ color: 0x37474f, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(burstGeom, mat);
    mesh.scale.setScalar(0.05);
    mesh.position.set(x, cy, z);
    scene.add(mesh);
    effects.push({
      mesh, mat, life: 0.7, maxLife: 0.7, geom: burstGeom, _baseScale: 0.05,
      _vx: Math.cos(angle) * speed,
      _vz: Math.sin(angle) * speed,
      _vy: 1.0 + Math.random() * 1.2,
      _burst: true,
      _tumbleX: (Math.random() - 0.5) * 12,
      _tumbleY: (Math.random() - 0.5) * 12
    });
  }
  spawnSmoke(x, cy + 0.25, z, 8, 1.1);
  state.shake = Math.min(0.9, state.shake + 0.45);
}

/** Smoke puffs that rise, expand and fade. Puff radius 0.08-0.16 x
 *  sizeScale, growing ~1.7x — chimney smoke at building scale. */
export function spawnSmoke(x, y, z, count = 3, sizeScale = 1) {
  for (let i = 0; i < count; i++) {
    const size = (0.08 + Math.random() * 0.08) * sizeScale;
    const mat = new THREE.MeshBasicMaterial({ color: 0x8a9296, transparent: true, opacity: 0.45, depthWrite: false });
    const mesh = new THREE.Mesh(smokeGeom, mat);
    mesh.scale.setScalar(size);
    mesh.position.set(x + (Math.random() - 0.5) * 0.16, y + Math.random() * 0.1, z + (Math.random() - 0.5) * 0.16);
    scene.add(mesh);
    smokeParticles.push({
      mesh, mat, baseSize: size,
      vx: (Math.random() - 0.5) * 0.2, vy: 0.35 + Math.random() * 0.35, vz: (Math.random() - 0.5) * 0.2,
      life: 1.2 + Math.random(), maxLife: 2.2
    });
  }
}

/** Where a tower aims on a typhoon: inside the cloud mass. The rebuilt
 *  storm (audit §10) is a shallow cloud system, top 1.2-2.4 u, so the
 *  aim height is a bounded function of storm scale — 1.0 u for a small
 *  storm rising to 1.45 u at full size — never the old 2.3 + 1.2*scale
 *  (up to ~13 u, aimed at where the transparent tower used to be).
 *  Shared by fireLaser / freeze / repel (towers.js) and the muzzle. */
export function laserAimY(target) {
  const s = target.mesh?.scale.x || 1;
  return 1.0 + Math.min(0.45, Math.max(0, (s - 1) * 0.06));
}

/** Laser beam between two points: saturated amber core (NORMAL
 *  blending), white-hot centre, thin additive glow. Core diameter
 *  0.10-0.135 u, glow diameter 0.26 u — fired BY the 0.45 u turret.
 *  fog off, depthTest off, renderOrder 19-21 (see header). */
export function spawnLaserBeam(x1, y1, z1, x2, y2, z2, color) {
  _start.set(x1, y1, z1);
  _end.set(x2, y2, z2);
  _dir.copy(_end).sub(_start);
  const len = _dir.length();
  if (len < 0.1) return;
  const cols = color || 0xffeb3b;
  const coreR = Math.min(0.0675, 0.05 + len * 0.0001);
  const glowR = 0.13;
  const life = 0.45;

  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xffb300, transparent: true, opacity: 0.95,
    fog: false, depthWrite: false, depthTest: false
  });
  const core = new THREE.Mesh(laserCoreGeom, coreMat);
  core.scale.set(coreR, len, coreR);
  core.position.copy(_start).addScaledVector(_dir, 0.5);
  core.quaternion.setFromUnitVectors(_up, _dir.normalize());
  core.renderOrder = 20;
  scene.add(core);
  effects.push({ mesh: core, mat: coreMat, life, maxLife: life, geom: laserCoreGeom, _laserBeam: true, _baseOpacity: 0.95 });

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

  const glowMat = new THREE.MeshBasicMaterial({
    color: cols, transparent: true, opacity: 0.40,
    blending: THREE.AdditiveBlending, fog: false, depthWrite: false, depthTest: false
  });
  const glow = new THREE.Mesh(laserGlowGeom, glowMat);
  glow.scale.set(glowR, len, glowR);
  glow.position.copy(core.position);
  glow.quaternion.copy(core.quaternion);
  glow.renderOrder = 19;
  scene.add(glow);
  effects.push({ mesh: glow, mat: glowMat, life, maxLife: life, geom: laserGlowGeom, _laserBeam: true, _baseOpacity: 0.40 });
}

/** Laser impact at the target point: amber flash (peak radius 0.70),
 *  white core (0.40), expanding ring (final outer radius 0.83) and
 *  sparks. Amber/white so it contrasts against the white cloud;
 *  fog off + renderOrder 20/21 so the storm decks cannot overpaint it. */
export function spawnLaserImpact(x, y, z, fromX, fromZ, color = 0xffeb3b) {
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.95, fog: false, depthTest: false, depthWrite: false });
  const flash = new THREE.Mesh(effectGeom, flashMat);
  flash.scale.setScalar(0.32);
  flash.position.set(x, y, z);
  flash.renderOrder = 20;
  scene.add(flash);
  effects.push({ mesh: flash, mat: flashMat, life: 0.35, maxLife: 0.35, geom: effectGeom, _explosionFlash: true, _baseScale: 0.32, _baseOpacity: 0.95 });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, fog: false, depthTest: false, depthWrite: false });
  const core = new THREE.Mesh(effectGeom, coreMat);
  core.scale.setScalar(0.18);
  core.position.set(x, y, z);
  core.renderOrder = 21;
  scene.add(core);
  effects.push({ mesh: core, mat: coreMat, life: 0.25, maxLife: 0.25, geom: effectGeom, _explosionFlash: true, _baseScale: 0.18, _baseOpacity: 0.95 });
  spawnImpactRing(x, y, z, fromX, fromZ, color, 1);
  spawnBurst(x, y, z, 0xffeb3b, 10, 1.6);
  spawnBurst(x, y, z, 0xffffff, 5, 1.3);
}

/** Expanding impact ring facing the firing tower. Final outer radius
 *  0.83 x `scale`. */
export function spawnImpactRing(x, y, z, fromX, fromZ, color = 0xffeb3b, scale = 1) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, fog: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(impactRingGeom, mat);
  ring.position.set(x, y, z);
  ring.lookAt(fromX, y, fromZ);
  ring.scale.setScalar(0.55 * scale);
  ring.renderOrder = 20;
  scene.add(ring);
  effects.push({ mesh: ring, mat, life: 0.35, maxLife: 0.35, geom: impactRingGeom, _impactRing: true, _baseOpacity: 0.9, _impactScale: scale });
}

/** Muzzle flash at the barrel tip (head height LASER_HEAD_Y, tip 0.70
 *  ahead of the head centre): white core peak radius 0.20, amber halo
 *  peak 0.28 — the size of the turret, not of the platform. */
export function spawnLaserMuzzle(tower, target) {
  const dx = target.x - tower.wx;
  const dz = target.z - tower.wz;
  const dy = laserAimY(target) - LASER_HEAD_Y;
  const aimDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (aimDist <= 0.01) return;
  const bx = tower.wx + 0.70 * dx / aimDist;
  const by = LASER_HEAD_Y + 0.70 * dy / aimDist;
  const bz = tower.wz + 0.70 * dz / aimDist;
  const haloMat = new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.9, fog: false, depthWrite: false });
  const halo = new THREE.Mesh(effectGeom, haloMat);
  halo.scale.setScalar(0.18);
  halo.position.set(bx, by, bz);
  halo.renderOrder = 20;
  scene.add(halo);
  effects.push({ mesh: halo, mat: haloMat, life: 0.3, maxLife: 0.3, geom: effectGeom, _muzzleFlash: true, _baseScale: 0.18, _baseOpacity: 0.9 });
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, fog: false, depthWrite: false });
  const flash = new THREE.Mesh(effectGeom, flashMat);
  flash.scale.setScalar(0.13);
  flash.position.set(bx, by, bz);
  flash.renderOrder = 21;
  scene.add(flash);
  effects.push({ mesh: flash, mat: flashMat, life: 0.35, maxLife: 0.35, geom: effectGeom, _muzzleFlash: true, _baseScale: 0.13, _baseOpacity: 0.95 });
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
  // ROUND 7 — VISUAL DT CLAMP + SPAWN-FRAME GUARANTEE (unchanged):
  // game.js calls updateEffects with the game dt, capped at 1.0 s/frame
  // — in a throttled tab a 0.45 s beam spawned in updateTowers was aged
  // a full 1.0 s by the updateEffects call later in the SAME frame and
  // culled before any render. (1) age/motion run on at most 0.25 s per
  // frame; (2) an effect is never aged on the frame it spawned, so
  // every effect renders at least once at full strength. dt == 0
  // (paused/menu) still freezes everything.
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
      // Scenery debris (scenery.js) — its scale is owned there.
      e.mesh.position.x += e._vx * dt;
      e.mesh.position.z += e._vz * dt;
      e.mesh.position.y += e._upSpeed * dt;
      e._upSpeed -= 0.5 * dt;
      e.mesh.rotation.x += e._spin * dt;
      e.mesh.rotation.z += e._spin * 0.7 * dt;
      e.mesh.scale.setScalar(0.9 + ratio * 0.3);
    } else if (e._fireball) {
      // 0.45 -> peak radius 1.08 over its life, then fades.
      e.mesh.scale.setScalar((e._baseScale ?? 0.45) * (1 + (1 - ratio) * 1.4));
    } else if (e._explosionFlash) {
      // Peak 2.2x base: laser impact 0.32 -> 0.70, kill flash 0.30 -> 0.66.
      e.mesh.scale.setScalar((e._baseScale ?? 0.3) * (1 + (1 - ratio) * 1.2));
    } else if (e._muzzleFlash) {
      // Peak 1.55x base: core 0.13 -> 0.20, halo 0.18 -> 0.28.
      e.mesh.scale.setScalar((e._baseScale ?? 0.13) * (1 + (1 - ratio) * 0.55));
    } else if (e._shockwave) {
      // Flat ring radius 0.35 -> exactly 2.4 (x caller scale).
      const grow = (0.35 + (1 - ratio) * 2.05) * (e._shockScale ?? 1);
      e.mesh.scale.set(grow, grow, grow);
    } else if (e._impactRing) {
      // Torus scale 0.55 -> 1.5 (x caller scale): outer radius
      // 0.30 -> 0.83.
      const grow = (0.55 + (1 - ratio) * 0.95) * (e._impactScale ?? 1);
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
      // Pulse ring radius (torus centre 0.3 x grow): fast 0.17 -> 0.45,
      // slow trailing ring 0.24 -> 0.54.
      const grow = e._repelSlow
        ? 0.8 + (1 - ratio) * 1.0
        : 0.55 + (1 - ratio) * 0.95;
      e.mesh.scale.set(grow, grow, grow);
    } else if (!e._laserBeam) {
      // Generic spawnEffect puff: peak 1.8x base (0.10 -> 0.18).
      e.mesh.scale.setScalar((e._baseScale ?? 1) * (1 + (1 - ratio) * 0.8));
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
    p.mat.opacity = ratio * 0.45;
    p.mesh.scale.setScalar(p.baseSize * (0.5 + (1 - ratio) * 1.2));
  }
}

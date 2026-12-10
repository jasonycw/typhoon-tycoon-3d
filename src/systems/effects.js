import * as THREE from 'three';
import { scene } from '../core/three-setup.js';
import { state } from '../core/state.js';

// ==================== VISUAL EFFECTS ====================
// Pooled shared geometries; per-effect materials are disposed on expiry.
// No per-frame allocations in the hot loop beyond the small Vector3 reuse below.
// Wow dimensions (read from the default oblique camera, 60+ unit shots):
//   laser core tube radius 0.12 -> scales with beam length (x2.8 at 60 units)
//   laser glow tube radius 0.26 -> same scaling (x2.8 at 60 units)
//   muzzle flash: radius ~0.75, life 0.28s
//   kill fireball: peaks at ~3.4 world units radius, life 0.7s
//   kill shockwave ring: expands to ~3.6 world units radius, life 0.8s

const effectGeom = new THREE.SphereGeometry(1, 6, 6);
const burstGeom = new THREE.SphereGeometry(1, 4, 4);
const laserCoreGeom = new THREE.CylinderGeometry(0.12, 0.12, 1, 10, 1, true);
const laserGlowGeom = new THREE.CylinderGeometry(0.26, 0.26, 1, 10, 1, true);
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

/** Multi-particle burst flying outward from a point */
export function spawnBurst(x, y, z, color, count) {
  const n = count || 8;
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const speed = 1.5 + Math.random() * 3;
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(burstGeom, mat);
    mesh.scale.setScalar(0.04);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    effects.push({
      mesh, mat, life: 0.5, maxLife: 0.5, geom: burstGeom, _baseScale: 0.04,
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

/** Thick glowing beam between two points (LaserTower): white-yellow core
 *  tube + larger additive outer glow tube + the original line. Tube radii
 *  scale with beam length so a 60+ unit shot still reads at region scale
 *  (radius scale 1 + len * 0.03: x2.8 at 60 units). */
export function spawnLaserBeam(x1, y1, z1, x2, y2, z2, color) {
  const start = new THREE.Vector3(x1, y1, z1);
  const end = new THREE.Vector3(x2, y2, z2);
  _dir.copy(end).sub(start);
  const len = _dir.length();
  if (len < 0.1) return;
  const cols = color || 0xffeb3b;
  const rScale = 1 + len * 0.03;

  const lineGeom = new THREE.BufferGeometry().setFromPoints([start, end]);
  const lineMat = new THREE.LineBasicMaterial({
    color: cols, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const line = new THREE.Line(lineGeom, lineMat);
  scene.add(line);
  effects.push({ mesh: line, mat: lineMat, life: 0.2, maxLife: 0.2, geom: lineGeom, _laserBeam: true, _baseOpacity: 0.95 });

  // Bright white-yellow core tube (base radius 0.12, scaled with length)
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfffde7, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const core = new THREE.Mesh(laserCoreGeom, coreMat);
  core.scale.set(rScale, len, rScale);
  core.position.copy(start).add(_dir.clone().multiplyScalar(0.5));
  core.quaternion.setFromUnitVectors(_up, _dir.clone().normalize());
  scene.add(core);
  effects.push({ mesh: core, mat: coreMat, life: 0.2, maxLife: 0.2, geom: laserCoreGeom, _laserBeam: true, _baseOpacity: 0.95 });

  // Larger outer glow tube (base radius 0.26, scaled with length)
  const glowMat = new THREE.MeshBasicMaterial({
    color: cols, transparent: true, opacity: 0.35,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  });
  const glow = new THREE.Mesh(laserGlowGeom, glowMat);
  glow.scale.set(rScale, len, rScale);
  glow.position.copy(start).add(_dir.clone().multiplyScalar(0.5));
  glow.quaternion.setFromUnitVectors(_up, _dir.clone().normalize());
  scene.add(glow);
  effects.push({ mesh: glow, mat: glowMat, life: 0.2, maxLife: 0.2, geom: laserGlowGeom, _laserBeam: true, _baseOpacity: 0.35 });
}

/** Expanding impact ring at a laser hit point, facing the firing tower.
 *  `scale` multiplies the final radius for region-scale readability. */
export function spawnImpactRing(x, y, z, fromX, fromZ, color = 0xffeb3b, scale = 1) {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(impactRingGeom, mat);
  ring.position.set(x, y, z);
  ring.lookAt(fromX, y, fromZ);
  scene.add(ring);
  effects.push({ mesh: ring, mat, life: 0.35, maxLife: 0.35, geom: impactRingGeom, _impactRing: true, _baseOpacity: 0.9, _impactScale: scale });
}

/** Muzzle flash at the computed barrel tip position (head height 2.0).
 *  Big double flash — white core + yellow halo — so the shot's origin reads
 *  from the default camera. */
export function spawnLaserMuzzle(tower, target) {
  const dx = target.x - tower.wx;
  const dz = target.z - tower.wz;
  const dy = 2.3 - 2.0;
  const aimDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (aimDist > 0.01) {
    const bx = tower.wx + 1.1 * dx / aimDist;
    const by = 2.0 + 1.1 * dy / aimDist;
    const bz = tower.wz + 1.1 * dz / aimDist;
    // Big expanding white flash (same growth pattern as the explosion flash)
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
    const flash = new THREE.Mesh(effectGeom, flashMat);
    flash.scale.setScalar(0.75);
    flash.position.set(bx, by, bz);
    scene.add(flash);
    effects.push({ mesh: flash, mat: flashMat, life: 0.28, maxLife: 0.28, geom: effectGeom, _explosionFlash: true, _baseScale: 0.75 });
    // Yellow halo flash around the white core
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xffeb3b, transparent: true, opacity: 0.9 });
    const halo = new THREE.Mesh(effectGeom, haloMat);
    halo.scale.setScalar(0.5);
    halo.position.set(bx, by, bz);
    scene.add(halo);
    effects.push({ mesh: halo, mat: haloMat, life: 0.22, maxLife: 0.22, geom: effectGeom, _explosionFlash: true, _baseScale: 0.5 });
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
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    e.life -= dt;
    if (e.life <= 0) {
      scene.remove(e.mesh);
      e.mat.dispose();
      if (e.geom && !_sharedGeoms.has(e.geom)) e.geom.dispose();
      effects.splice(i, 1);
      continue;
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

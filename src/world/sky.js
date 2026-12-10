import * as THREE from 'three';
import { scene, sunLight, hemiLight, ambientLight } from '../core/three-setup.js';

// ==================== SKY, HARBOUR WATER, CLOUDS, STORM MOOD ====================

let skyMat = null;
let waterMat = null;
let waterMesh = null;
const clouds = [];
const cloudGroup = new THREE.Group();
let flashLight = null;

// Colour stops: [day, storm] — lerped by storm mood 0..1
const SKY_TOP = [new THREE.Color(0x3f7fd0), new THREE.Color(0x1a2233)];
const SKY_HORIZON = [new THREE.Color(0xbfe0f2), new THREE.Color(0x4a5568)];
const FOG_COL = [new THREE.Color(0x9db8cc), new THREE.Color(0x2c3542)];
const SUN_COL = [new THREE.Color(0xffd9a8), new THREE.Color(0x8a93a8)]; // golden-hour day sun

function lerpColor(a, b, t, out) {
  out.copy(a).lerp(b, t);
  return out;
}

export function createSky(sceneRef) {
  // --- Gradient sky dome with a sun disc ---
  // Radius 1000: the region-overview camera pulls back ~480 units from the
  // centre, so a 140-unit dome would leave the camera outside the sky.
  const skyGeom = new THREE.SphereGeometry(1000, 32, 16);
  skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: SKY_TOP[0].clone() },
      horizonColor: { value: SKY_HORIZON[0].clone() },
      sunDir: { value: new THREE.Vector3(26, 14, 12).normalize() }, // golden-hour sun (matches three-setup.js)
      sunColor: { value: new THREE.Color(0xffe9c4) }
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        col += sunColor * (pow(s, 220.0) * 0.9 + pow(s, 8.0) * 0.18);
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  const sky = new THREE.Mesh(skyGeom, skyMat);
  sky.name = 'skyDome';
  sceneRef.add(sky);

  // --- Victoria Harbour: animated water shader ---
  // 80x80 around Hong Kong only (harbour + near-shore sea where towers sit).
  // The old 150x150 plane drowned the region: its opaque surface at y~0
  // covered regional land that is only 0.10-0.40 high. Outside this patch
  // the sea is the terrain mesh itself (dark-blue map texture over a
  // -0.6..0.06 seabed). Wave amplitude 0.05 -> crest +0.08, clear of the
  // lowest land (beach bench +0.25, HK shoreline strips +0.22).
  const waterGeom = new THREE.PlaneGeometry(80, 80, 64, 64);
  waterGeom.rotateX(-Math.PI / 2);
  waterMat = new THREE.ShaderMaterial({
    transparent: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(0x0d3b52) },
        uShallow: { value: new THREE.Color(0x2e7d9b) },
        uSky: { value: new THREE.Color(0x9dc8e0) },
        uSunDir: { value: new THREE.Vector3(26, 14, 12).normalize() } // golden-hour sun
      }
    ]),
    vertexShader: /* glsl */`
      #include <fog_pars_vertex>
      uniform float uTime;
      varying vec3 vPos;
      varying vec3 vNormalW;
      void main() {
        vec3 p = position;
        float w = sin(p.x * 0.55 + uTime * 1.1) * 0.5
                + sin(p.z * 0.42 - uTime * 0.8) * 0.5
                + sin((p.x + p.z) * 0.22 + uTime * 0.5) * 0.6;
        p.y += w * 0.05;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vPos = wp.xyz;
        float dx = cos(p.x * 0.55 + uTime * 1.1) * 0.55 * 0.05
                 + cos((p.x + p.z) * 0.22 + uTime * 0.5) * 0.22 * 0.05;
        float dz = cos(p.z * 0.42 - uTime * 0.8) * 0.42 * 0.05
                 + cos((p.x + p.z) * 0.22 + uTime * 0.5) * 0.22 * 0.05;
        vNormalW = normalize(vec3(-dx, 1.0, -dz));
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uSky;
      uniform vec3 uSunDir;
      varying vec3 vPos;
      varying vec3 vNormalW;
      void main() {
        vec3 V = normalize(cameraPosition - vPos);
        vec3 N = normalize(vNormalW);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        vec3 col = mix(uDeep, uShallow, 0.35 + 0.3 * sin(vPos.x * 0.35 + uTime * 0.7) * sin(vPos.z * 0.3 - uTime * 0.6));
        col = mix(col, uSky, fres * 0.55);
        float spec = pow(max(dot(reflect(-normalize(uSunDir), N), V), 0.0), 90.0);
        col += vec3(1.0, 0.95, 0.8) * spec * 0.9;
        // subtle sparkle
        float sp = sin(vPos.x * 2.1 + uTime * 2.0) * sin(vPos.z * 1.7 - uTime * 1.6);
        col += vec3(0.06) * smoothstep(0.92, 1.0, sp);
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`
  });
  waterMesh = new THREE.Mesh(waterGeom, waterMat);
  waterMesh.position.y = 0.0;
  waterMesh.receiveShadow = true;
  waterMesh.name = 'harbourWater';
  sceneRef.add(waterMesh);

  // --- Drifting clouds: clusters of flattened white spheres, spread over
  // the whole region (not just the harbour — from the 480-out overview the
  // old r<48 cluster was a speck over HK). Puffs are bigger too (3-8 units),
  // so a cloud still reads at overview distance; heights 25-45 keep them
  // above the tallest terrain (Taiwan ~5) and below the camera paths.
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.88 });
  const puffGeom = new THREE.SphereGeometry(1, 12, 8);
  for (let i = 0; i < 20; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(Math.random() * 3);
    for (let j = 0; j < puffs; j++) {
      const puff = new THREE.Mesh(puffGeom, cloudMat);
      puff.position.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 6);
      const s = 3 + Math.random() * 5;
      puff.scale.set(s, s * 0.42, s * 0.8);
      cloud.add(puff);
    }
    const angle = Math.random() * Math.PI * 2;
    const radius = 30 + Math.random() * 230;
    cloud.position.set(Math.cos(angle) * radius, 25 + Math.random() * 20, Math.sin(angle) * radius);
    cloud.userData.speed = 0.25 + Math.random() * 0.45;
    cloud.userData.radius = radius;
    cloud.userData.angle = angle;
    cloudGroup.add(cloud);
    clouds.push(cloud);
  }
  sceneRef.add(cloudGroup);

  // Lightning flash light (intensity driven by the storm system)
  flashLight = new THREE.DirectionalLight(0xcfe4ff, 0);
  flashLight.position.set(-10, 30, -6);
  sceneRef.add(flashLight);
}

/** Advance water, clouds and sky every frame. */
export function updateSky(dt, time) {
  if (waterMat) waterMat.uniforms.uTime.value = time;
  for (const c of clouds) {
    c.userData.angle += (c.userData.speed * dt) / c.userData.radius;
    c.position.x = Math.cos(c.userData.angle) * c.userData.radius;
    c.position.z = Math.sin(c.userData.angle) * c.userData.radius;
  }
}

/**
 * Day-to-dusk mood: 0 = clear day, 1 = storm dark.
 * Darkens the sun, sky, fog and hemisphere light as typhoons close in.
 */
const _tmpColor = new THREE.Color();
export function setStormMood(f) {
  const t = Math.min(1, Math.max(0, f));
  if (skyMat) {
    skyMat.uniforms.topColor.value.copy(lerpColor(SKY_TOP[0], SKY_TOP[1], t, _tmpColor));
    skyMat.uniforms.horizonColor.value.copy(lerpColor(SKY_HORIZON[0], SKY_HORIZON[1], t, _tmpColor));
    skyMat.uniforms.sunColor.value.setHex(t > 0.6 ? 0x9aa8c0 : 0xffe9c4).lerp(new THREE.Color(0x9aa8c0), t);
  }
  if (scene.fog) scene.fog.color.copy(lerpColor(FOG_COL[0], FOG_COL[1], t, _tmpColor));
  sunLight.intensity = 2.4 - t * 1.7;
  sunLight.color.copy(lerpColor(SUN_COL[0], SUN_COL[1], t, _tmpColor));
  hemiLight.intensity = 0.85 - t * 0.45;
  ambientLight.intensity = 0.35 - t * 0.15;
  if (waterMat) {
    waterMat.uniforms.uDeep.value.setHex(0x0d3b52).lerp(new THREE.Color(0x0a1c28), t);
    waterMat.uniforms.uSky.value.setHex(0x9dc8e0).lerp(new THREE.Color(0x5a6a7a), t);
  }
  // Clouds darken and lower slightly in a storm.
  cloudGroup.traverse((o) => {
    if (o.isMesh) {
      o.material.color.setHex(0xffffff).lerp(new THREE.Color(0x5d6a7d), t * 0.85);
      o.material.opacity = 0.88 - t * 0.18;
    }
  });
}

/** Brief white-blue flash for lightning; call with intensity 0..3, decays in update. */
let flashIntensity = 0;
export function lightningFlash(power) {
  flashIntensity = Math.max(flashIntensity, power);
}

export function updateLightning(dt) {
  if (!flashLight) return;
  flashIntensity = Math.max(0, flashIntensity - dt * 6);
  flashLight.intensity = flashIntensity * 2.2;
}

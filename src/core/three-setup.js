import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PRESENTATION } from './config.js';

// ==================== THREE.JS SETUP ====================
export const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, PRESENTATION.maxPixelRatioHigh));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);

export const scene = new THREE.Scene();
// The scenery world is far bigger than the 30-unit playable map (mainland
// to the north/west, Taiwan ~250 units east), so the fog and the camera
// far plane must reach it; the playable area itself stays inside fog near.
scene.fog = new THREE.Fog(0x9db8cc, 55, 380);

export const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 700);
camera.position.set(20, 16, 20);

// Orbit camera — drag to orbit, wheel / pinch to zoom, right-drag also works.
export const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.4, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 10;
controls.maxDistance = 260; // zoom out far enough to read the regional map (Taiwan ~250 east)
controls.maxPolarAngle = 1.45; // never go below the horizon
controls.minPolarAngle = 0.08;
controls.enablePan = false; // keep Hong Kong centred

// Lighting — sun + sky bounce + soft ambient. Intensities are driven by
// setStormMood() in world/sky.js as storms approach.
export const sunLight = new THREE.DirectionalLight(0xffe7c2, 2.4);
sunLight.position.set(18, 26, 10);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 80;
sunLight.shadow.camera.left = -22;
sunLight.shadow.camera.right = 22;
sunLight.shadow.camera.top = 22;
sunLight.shadow.camera.bottom = -22;
sunLight.shadow.bias = -0.0004;
sunLight.shadow.radius = 4;
scene.add(sunLight);

export const hemiLight = new THREE.HemisphereLight(0xbfd8ff, 0x3d5a3a, 0.85);
scene.add(hemiLight);

export const ambientLight = new THREE.AmbientLight(0x8899bb, 0.35);
scene.add(ambientLight);

// Warm sunset fill from the opposite side so buildings never go pitch black.
const fillLight = new THREE.DirectionalLight(0xff9a66, 0.35);
fillLight.position.set(-14, 8, -16);
scene.add(fillLight);

export const clock = new THREE.Clock();

// Debug handles
window.__scene = scene;
window.__camera = camera;
window.__controls = controls;

// ==================== RESIZE HANDLER ====================
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ==================== QUALITY ====================
export function applyQuality(quality) {
  const pr = quality === 'low' ? PRESENTATION.maxPixelRatioLow : PRESENTATION.maxPixelRatioHigh;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, pr));
  renderer.shadowMap.enabled = quality !== 'low';
  sunLight.castShadow = quality !== 'low';
  if (quality === 'low') {
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }
}

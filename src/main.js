// ==================== MAIN — STAGE 2 BOOT ====================
// Boots the true-3D Hong Kong scene: terrain, harbour, sky, skyline, trees
// and mountains. Gameplay systems (game.js, enemies, towers) land in the
// next commits and take over the loop from here.
import { scene, camera, renderer, controls, clock } from './core/three-setup.js';
import { createMap } from './world/map.js';
import { createSky, updateSky, updateLightning } from './world/sky.js';
import { setupScenery, updateScenery } from './systems/scenery.js';
import { initCameraControls, playIntro, updateCameraTween, applyShake, decayShake } from './systems/camera-controls.js';
import { state } from './core/state.js';

createMap(scene);
createSky(scene);
setupScenery();
initCameraControls();
playIntro();

document.getElementById('startBtn').addEventListener('click', () => {
  document.getElementById('overlay').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  const status = document.getElementById('statusMsg');
  if (status) status.textContent = 'Welcome to Hong Kong — the storm is coming.';
});

function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, clock.getDelta());
  updateCameraTween(dt);
  controls.update();
  updateSky(dt, clock.elapsedTime);
  updateScenery(dt);
  updateLightning(dt);
  decayShake(dt);
  applyShake();
  renderer.render(scene, camera);
}
loop();

window.__debug = { state, scene, camera };

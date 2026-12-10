import { clock, renderer, scene, camera, controls } from '../core/three-setup.js';
import { CONFIG } from '../core/config.js';
import { state } from '../core/state.js';
import { enemies, updateEnemies, sharedEnemyMats, sharedEnemyGeoms } from './enemies.js';
import { effects, updateEffects, clearEffects } from './effects.js';
import { updateScenery, updateTreeRegrowth, resetScenery } from './scenery.js';
import { updateYears } from './waves.js';
import { setStatus, updateBuildButtonStates, updateUI, gameOver, initUIControls } from './ui.js';
import { startBGM, stopBGM } from './audio.js';
import { setStormMood, updateSky, updateLightning } from '../world/sky.js';
import { initCameraControls, updateCameraTween, applyShake, decayShake } from './camera-controls.js';
import { createMap } from '../world/map.js';
import { createSky } from '../world/sky.js';
import { setupScenery } from './scenery.js';

// ==================== WORLD INIT ====================
createMap(scene);
createSky(scene);
setupScenery();
initCameraControls();
initUIControls();

// ==================== HSI UPDATE ====================
const hsiDisplayEl = document.getElementById('hsiDisplay');

function updateHSI(dt) {
  if (state.phase !== 'playing') return;

  let change = CONFIG.hsiPassiveRate * dt;
  // CheungKong bonus doubles passive income only.
  if (state.hasCheungKong) change *= 2;
  // Random fluctuation
  change += (Math.random() * (CONFIG.hsiRandomMax - CONFIG.hsiRandomMin) + CONFIG.hsiRandomMin) * dt;

  // HSI loss from nearby typhoons
  for (const e of enemies) {
    const dist = Math.sqrt(e.x * e.x + e.z * e.z);
    if (dist < CONFIG.hsiTyphoonEffectRadius) {
      const dmg = CONFIG.hsiDamagePerTyphoon * dt * (1 - dist / CONFIG.hsiTyphoonEffectRadius);
      change -= dmg;
    }
  }

  state.hsi += change;
  if (state.hsi <= 0) {
    state.hsi = 0;
    gameOver();
    return;
  }
  state.hsi = Math.max(0, state.hsi);
  const roundedHsi = Math.round(state.hsi);
  if (hsiDisplayEl.textContent !== roundedHsi.toString()) {
    hsiDisplayEl.textContent = roundedHsi;
  }
  updateBuildButtonStates();
}

// ==================== STORM MOOD ====================
function updateStormMood(dt) {
  const target = state._stormMoodTarget ?? 0;
  const next = state.stormMood + (target - state.stormMood) * Math.min(1, dt * 0.5);
  if (Math.abs(next - state.stormMood) > 0.001) {
    state.stormMood = next;
    setStormMood(next);
  }
}

// ==================== GAME LOOP ====================
function gameLoop() {
  requestAnimationFrame(gameLoop);
  const rawDt = Math.min(0.05, clock.getDelta());
  const dt = state.phase === 'playing' ? rawDt * state.timeScale : rawDt;

  updateCameraTween(rawDt);
  controls.update();

  if (state.phase === 'playing') {
    updateYears(dt);
    if (state.phase === 'playing') {
      updateEnemies(dt);
      updateHSI(dt);
      updateEffects(dt);
      updateTreeRegrowth(dt);
    } else {
      updateEffects(dt);
    }
  } else {
    updateEffects(dt);
  }

  updateScenery(rawDt);
  updateSky(rawDt, clock.elapsedTime);
  updateLightning(rawDt);
  updateStormMood(rawDt);
  decayShake(rawDt);
  applyShake();
  renderer.render(scene, camera);
}

gameLoop();

// ==================== START / RESTART ====================
export function startGame() {
  state.phase = 'playing';
  state.hsi = CONFIG.hsiInit;
  state.hsiMax = CONFIG.hsiInit;
  state.powerQuota = 0;
  state.powerUsed = 0;
  state.year = 0;
  state.enemiesKilled = 0;
  state.gameTime = 0;
  state.yearTimer = CONFIG.waveInitDelay;
  state.spawnTimer = 0;
  state.enemiesPerYear = 3;
  state.enemiesSpawnedInYear = 0;
  state.enemyCount = 0;
  state.hasUniversity = false;
  state.hasResearchCenter = false;
  state.hasCheungKong = false;
  state.universityCount = 0;
  state.researchCenterCount = 0;
  state.selectedType = null;
  state.powerOutage = false;
  state.timeScale = 1;
  state.stormMood = 0;
  state._stormMoodTarget = 0;
  setStormMood(0);

  clearEffects();

  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.hpBar) {
      scene.remove(e.hpBar.group);
      if (e.hpBar.fill?.material) e.hpBar.fill.material.dispose();
    }
    scene.remove(e.mesh);
  }
  enemies.length = 0;

  resetScenery();

  // Hide overlays, show HUD
  for (const id of ['overlay', 'gameover', 'winoverlay', 'pauseOverlay']) {
    document.getElementById(id).classList.add('hidden');
  }
  document.getElementById('hud').classList.remove('hidden');
  document.getElementById('shockwave').classList.remove('active');
  document.getElementById('powerOverlay').classList.remove('active');
  document.getElementById('powerOverlay').classList.add('hidden');
  document.getElementById('powerTip').classList.add('hidden');
  document.getElementById('pauseBtn').textContent = '⏸';
  document.getElementById('speedBtn').textContent = '1×';
  document.getElementById('speedBtn').classList.remove('active-state');
  document.getElementById('dangerOverlay').className = 'hidden';

  startBGM();
  setStatus('Game started! Build towers and defend Hong Kong!', '#69f0ae');
  updateUI();
}

document.getElementById('startBtn').addEventListener('click', startGame);
document.getElementById('restartBtn').addEventListener('click', startGame);
document.getElementById('winRestartBtn').addEventListener('click', startGame);

// ==================== DEBUG ====================
window.__debug = {
  state, enemies, effects, startGame, CONFIG
};

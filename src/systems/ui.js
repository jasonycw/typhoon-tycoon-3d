import { state, getStructConfig, isStructureUnlocked } from '../core/state.js';
import { stopBGM, playGameOverSound, playWinSound, syncAudioButtons } from './audio.js';
import { applyQuality } from '../core/three-setup.js';
import { goPreset } from './camera-controls.js';

// ==================== UI ====================
let buildButtons = null;

export function setStatus(msg, color) {
  const el = document.getElementById('statusMsg');
  if (!el) return;
  el.textContent = msg;
  el.style.color = color || '#8ff4ff';
  clearTimeout(el._timeout);
  el._timeout = setTimeout(() => {
    if (state.selectedType) {
      el.textContent = `Click on map to place ${getStructConfig(state.selectedType)?.title || ''}`;
    } else {
      el.textContent = 'Click a structure to build, then click on the map.';
    }
    el.style.color = '#8ff4ff';
  }, 3000);
}

export function updateUI() {
  document.getElementById('hsiDisplay').textContent = Math.round(state.hsi);
  document.getElementById('yearDisplay').textContent = state.year;
  document.getElementById('enemyCount').textContent = state.enemyCount;
  updateBuildButtonStates();
}

export function updateBuildButtonStates() {
  if (!buildButtons) buildButtons = document.querySelectorAll('.build-btn[data-type]');
  buildButtons.forEach(btn => {
    const type = btn.dataset.type;
    const cfg = getStructConfig(type);
    if (!cfg) return;
    const unlocked = isStructureUnlocked(type);
    const waitingForHsi = unlocked && state.hsi < cfg.cost;
    btn.classList.toggle('waiting-hsi', waitingForHsi);
    btn.title = waitingForHsi
      ? `${cfg.title} unlocked — waiting for ${cfg.cost - Math.floor(state.hsi)} more HSI`
      : '';
  });
}

function showOverlay(id) {
  for (const o of ['overlay', 'gameover', 'winoverlay', 'pauseOverlay']) {
    document.getElementById(o).classList.toggle('hidden', o !== id);
  }
  if (!id) {
    for (const o of ['overlay', 'gameover', 'winoverlay', 'pauseOverlay']) {
      document.getElementById(o).classList.add('hidden');
    }
  }
}

export function gameOver() {
  if (state.phase === 'gameover') return;
  state.phase = 'gameover';
  stopBGM();
  showOverlay('gameover');
  document.getElementById('gameoverStat').textContent =
    `Year ${state.year} | Typhoons dissipated: ${state.enemiesKilled} | Time: ${Math.floor(state.gameTime)}s`;
  playGameOverSound();
}

export function winGame() {
  if (state.phase === 'win') return;
  state.phase = 'win';
  stopBGM();
  showOverlay('winoverlay');
  document.getElementById('winStat').textContent =
    `Final year: ${state.year} | Typhoons dissipated: ${state.enemiesKilled} | Final HSI: ${Math.round(state.hsi)}`;
  playWinSound();
}

// ==================== PAUSE / SPEED / QUALITY ====================
export function togglePause() {
  if (state.phase === 'playing') {
    state.phase = 'paused';
    document.getElementById('pauseOverlay').classList.remove('hidden');
    document.getElementById('pauseBtn').textContent = '▶';
  } else if (state.phase === 'paused') {
    state.phase = 'playing';
    document.getElementById('pauseOverlay').classList.add('hidden');
    document.getElementById('pauseBtn').textContent = '⏸';
  }
}

export function toggleSpeed() {
  state.timeScale = state.timeScale === 1 ? 2 : 1;
  const btn = document.getElementById('speedBtn');
  btn.textContent = state.timeScale === 1 ? '1×' : '2×';
  btn.classList.toggle('active-state', state.timeScale === 2);
}

export function toggleQuality() {
  state.quality = state.quality === 'high' ? 'low' : 'high';
  applyQuality(state.quality);
  const btn = document.getElementById('qualityBtn');
  btn.textContent = state.quality === 'high' ? 'HD' : 'SD';
  btn.classList.toggle('active-state', state.quality === 'low');
  setStatus(state.quality === 'high' ? 'Quality: High' : 'Quality: Low (faster)', '#8ff4ff');
}

// ==================== TOP-BAR + HELP WIRING ====================
export function initUIControls() {
  document.getElementById('pauseBtn').addEventListener('click', togglePause);
  document.getElementById('resumeBtn').addEventListener('click', togglePause);
  document.getElementById('speedBtn').addEventListener('click', toggleSpeed);
  document.getElementById('qualityBtn').addEventListener('click', toggleQuality);
  document.getElementById('musicBtn').addEventListener('click', () => {
    import('./audio.js').then(m => { m.toggleBGM(); m.syncAudioButtons(); });
  });
  document.getElementById('sfxBtn').addEventListener('click', () => {
    import('./audio.js').then(m => {
      m.setSfxMuted(!state.sfxMuted);
      m.syncAudioButtons();
    });
  });
  document.getElementById('helpBtn').addEventListener('click', () => {
    document.getElementById('helpPanel').classList.remove('hidden');
  });
  document.getElementById('helpCloseBtn').addEventListener('click', () => {
    document.getElementById('helpPanel').classList.add('hidden');
  });
  document.querySelectorAll('.cam-btn[data-cam]').forEach(btn => {
    btn.addEventListener('click', () => goPreset(btn.dataset.cam));
  });
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && (state.phase === 'playing' || state.phase === 'paused')) {
      e.preventDefault();
      togglePause();
    }
  });
  syncAudioButtons();
}

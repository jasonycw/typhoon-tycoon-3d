import { state, getStructConfig, isStructureUnlocked } from '../core/state.js';
import { CONFIG, WIN_YEAR } from '../core/config.js';
import { stopBGM, playGameOverSound, playWinSound, syncAudioButtons } from './audio.js';
import { applyQuality } from '../core/three-setup.js';
import { goPreset } from './camera-controls.js';
import { getSeasonHudState } from './seasons.js';
import { WORLD_MIN_X, WORLD_MAX_X, WORLD_MIN_Z, WORLD_MAX_Z } from '../world/map.js';
import { MAP_MASK_W, MAP_MASK_H, MAP_MASK_B64 } from '../../assets/map-mask.js';

// ==================== UI ====================
// Perf rules for the HUD hot path: updateHud() runs every frame from the
// game loop but does NO per-frame DOM writes — text is only set when the
// value changed, the radar redraws at ~10 Hz, and floating numbers reuse
// a fixed pool of divs. No per-frame allocations beyond a few numbers.
let buildButtons = null;

// Cached element refs (grabbed lazily — the HUD exists in the DOM at load).
const _elCache = {};
function el(id) {
  if (!_elCache[id]) _elCache[id] = document.getElementById(id);
  return _elCache[id];
}

export function setStatus(msg, color) {
  const statusEl = el('statusMsg');
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.style.color = color || '#8ff4ff';
  clearTimeout(statusEl._timeout);
  statusEl._timeout = setTimeout(() => {
    if (state.selectedType) {
      statusEl.textContent = `Click on map to place ${getStructConfig(state.selectedType)?.title || ''}`;
    } else {
      statusEl.textContent = 'Click a structure to build, then click on the map.';
    }
    statusEl.style.color = '#8ff4ff';
  }, 3000);
}

// ---------- HSI gauge + year timeline (change-checked) ----------
const _gaugeCache = { hsi: -1, hsiMax: -1, year: -1, enemyCount: -1, powerOutage: null, laserKills: -1 };
function updateGauges() {
  const hsiRounded = Math.round(state.hsi);
  if (hsiRounded !== _gaugeCache.hsi) {
    _gaugeCache.hsi = hsiRounded;
    const hsiEl = el('hsiDisplay');
    if (hsiEl) hsiEl.textContent = hsiRounded;
  }
  const hsiMax = Math.max(1, state.hsiMax);
  if (hsiMax !== _gaugeCache.hsiMax || hsiRounded !== _gaugeCache.hsi) {
    _gaugeCache.hsiMax = hsiMax;
    const fill = el('hsiGaugeFill');
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, (state.hsi / hsiMax) * 100))}%`;
  }
  const hsiBox = el('hsiBox');
  if (hsiBox) hsiBox.classList.toggle('low', state.hsi < 1500 && state.phase === 'playing');
  if (state.year !== _gaugeCache.year) {
    _gaugeCache.year = state.year;
    const yearEl = el('yearDisplay');
    if (yearEl) yearEl.textContent = state.year;
    const tl = el('yearTimelineFill');
    if (tl) tl.style.width = `${Math.max(0, Math.min(100, (state.year / WIN_YEAR) * 100))}%`;
  }
  const enemyEl = el('enemyCount');
  if (enemyEl && state.enemyCount !== _gaugeCache.enemyCount) {
    _gaugeCache.enemyCount = state.enemyCount;
    enemyEl.textContent = state.enemyCount;
  }
  // ROUND 7 — persistent "Laser kills" counter (state.laserKills, counted
  // only on the laser-kill path in damageEnemy — not on freeze / repel /
  // land decay / dissolve / exit, which is what "Typhoons dissipated"
  // counts). The line is created lazily inside the Typhoons HUD box so
  // no index.html change is needed; it reuses the .hud-box-sub /
  // .hud-box-sub-value styles of the Year box. Persistent by design: the
  // kill toast is a 1.4 s CSS animation, so at the verification browser's
  // ~2 s/frame it is gone between frames and screenshots mostly miss it
  // — this counter is the durable record of laser kills instead.
  if (state.laserKills !== _gaugeCache.laserKills) {
    _gaugeCache.laserKills = state.laserKills;
    let killsEl = el('laserKillsValue');
    if (!killsEl) {
      const box = document.querySelector('.enemy-box');
      if (box) {
        const label = document.createElement('div');
        label.className = 'hud-box-sub';
        label.textContent = 'Laser kills';
        const value = document.createElement('div');
        value.className = 'hud-box-sub-value';
        value.id = 'laserKillsValue';
        box.appendChild(label);
        box.appendChild(value);
        killsEl = value;
      }
    }
    if (killsEl) killsEl.textContent = state.laserKills;
  }
  const powerEl = el('powerDisplay');
  if (powerEl && state.powerOutage !== _gaugeCache.powerOutage) {
    _gaugeCache.powerOutage = state.powerOutage;
    powerEl.classList.toggle('shortage', state.powerOutage);
  }
}

export function updateUI() {
  updateGauges();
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

// ---------- season + time-of-day indicator (change-checked) ----------
const _seasonCache = { season: '', phase: '', clock: '' };
function updateSeasonHud() {
  const s = getSeasonHudState();
  if (s.seasonName !== _seasonCache.season) {
    _seasonCache.season = s.seasonName;
    const iconEl = el('seasonIcon');
    const nameEl = el('seasonName');
    if (iconEl) iconEl.textContent = s.seasonIcon;
    if (nameEl) nameEl.textContent = s.seasonName;
  }
  if (s.phaseName !== _seasonCache.phase) {
    _seasonCache.phase = s.phaseName;
    const labelEl = el('timeOfDayLabel');
    const iconEl = el('timeIcon');
    if (labelEl) labelEl.textContent = s.phaseName;
    if (iconEl) iconEl.textContent = s.phaseIcon;
  }
  if (s.clockLabel !== _seasonCache.clock) {
    _seasonCache.clock = s.clockLabel;
    const clockEl = el('clockLabel');
    if (clockEl) clockEl.textContent = s.clockLabel;
  }
}

// ---------- per-frame HUD tick (throttled inside) ----------
let _hudTimer = 0;
export function updateHud(dt, enemies, towers, buildings) {
  _hudTimer += dt;
  updateGauges(); // change-checked, cheap every frame
  // Round 19: season/phase/clock runs EVERY frame, outside the
  // 10 Hz throttle. It is change-checked (DOM writes only on a
  // label change), and the throttle was the frozen-HUD bug:
  // ?shot= primes with dt = 0, so _hudTimer never reached 0.1 and
  // the HUD kept the boot default "Day 06:00" under 10:00/21:00
  // frozen lighting. Capture staging likewise syncs on the exact
  // staged frame instead of up to 6 frames late.
  updateSeasonHud();
  if (_hudTimer < 0.1) return; // radar + button states at ~10 Hz
  _hudTimer = 0;
  updateBuildButtonStates();
  updateRadar(enemies, towers, buildings);
}

// ---------- storm banner ----------
let _bannerTimeout = 0;
export function showStormBanner(text) {
  const banner = el('stormBanner');
  if (!banner) return;
  el('stormBannerText').textContent = text;
  banner.classList.remove('hidden');
  clearTimeout(_bannerTimeout);
  _bannerTimeout = setTimeout(() => banner.classList.add('hidden'), 4000);
}
export function hideStormBanner() {
  clearTimeout(_bannerTimeout);
  el('stormBanner')?.classList.add('hidden');
}

// ---------- year-transition card ----------
const YEAR_SUBS = {
  1: 'The storm season begins',
  5: 'Earthquakes join the storm — watch the red zones',
  10: 'Halfway there — hold the line',
  15: 'The final stretch — the storms only get worse',
  20: 'One last year. Survive it.'
};
let _yearCardTimeout = 0;
export function showYearCard(year) {
  const card = el('yearCard');
  if (!card) return;
  el('yearCardTitle').textContent = `YEAR ${year}`;
  el('yearCardSub').textContent = YEAR_SUBS[year] || 'Typhoons incoming — defend Hong Kong';
  card.classList.remove('hidden');
  card.style.animation = 'none';
  void card.offsetWidth; // restart the animation
  card.style.animation = '';
  clearTimeout(_yearCardTimeout);
  _yearCardTimeout = setTimeout(() => card.classList.add('hidden'), 2500);
}
export function hideYearCard() {
  clearTimeout(_yearCardTimeout);
  el('yearCard')?.classList.add('hidden');
}

// ---------- floating damage numbers / kill confirmations (pooled) ----------
const FLOATER_POOL = 12;
let _floaters = null;
let _floaterNext = 0;
function floaterPool() {
  if (_floaters) return _floaters;
  const layer = el('floaters');
  _floaters = [];
  if (!layer) return _floaters;
  for (let i = 0; i < FLOATER_POOL; i++) {
    const d = document.createElement('div');
    d.className = 'floater';
    d.style.opacity = '0';
    layer.appendChild(d);
    _floaters.push(d);
  }
  return _floaters;
}
/** Floating text at screen pixel (x, y). kind: 'dmg' | 'kill'. */
export function spawnFloater(x, y, text, kind = 'dmg') {
  const pool = floaterPool();
  if (pool.length === 0) return;
  const d = pool[_floaterNext++ % pool.length];
  d.textContent = text;
  d.className = `floater ${kind}`;
  d.style.left = `${x.toFixed(0)}px`;
  d.style.top = `${y.toFixed(0)}px`;
  d.style.animation = 'none';
  void d.offsetWidth; // restart the float-up animation
  d.style.animation = '';
}
export function showKillToast() {
  spawnFloater(
    window.innerWidth / 2, window.innerHeight * 0.36,
    `🌀 TYPHOON DISSIPATED  +${CONFIG.killRewardHSI} HSI`, 'kill'
  );
}

// ---------- radar minimap ----------
let _radarCtx = null;
let _radarBg = null;
let _sweepAngle = 0;
const RADAR_W = 168;
const RADAR_H = 112;
function radarXY(wx, wz) {
  const s = RADAR_W / (WORLD_MAX_X - WORLD_MIN_X); // px per world unit
  const usedH = (WORLD_MAX_Z - WORLD_MIN_Z) * s;
  const yOff = (RADAR_H - usedH) / 2;
  return [(wx - WORLD_MIN_X) * s, yOff + (wz - WORLD_MIN_Z) * s];
}
/** Static land/sea background from the map mask (480x300, bit=1 sea) — the
 *  authoritative coastline, finer than the 4-unit placement grid. Painted
 *  once into a canvas; initRadar draws it scaled onto the radar background. */
function radarMaskBackground() {
  const bin = atob(MAP_MASK_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const src = document.createElement('canvas');
  src.width = MAP_MASK_W;
  src.height = MAP_MASK_H;
  const sctx = src.getContext('2d');
  const img = sctx.createImageData(MAP_MASK_W, MAP_MASK_H);
  for (let i = 0; i < MAP_MASK_W * MAP_MASK_H; i++) {
    const isSea = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
    const o = i * 4;
    if (isSea) { img.data[o] = 10; img.data[o + 1] = 47; img.data[o + 2] = 71; }
    else { img.data[o] = 31; img.data[o + 1] = 107; img.data[o + 2] = 52; }
    img.data[o + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  return src;
}
function initRadar() {
  const canvas = el('radarCanvas');
  if (!canvas || _radarCtx) return;
  _radarCtx = canvas.getContext('2d');
  _radarBg = document.createElement('canvas');
  _radarBg.width = RADAR_W;
  _radarBg.height = RADAR_H;
  const bg = _radarBg.getContext('2d');
  bg.fillStyle = '#07202e';
  bg.fillRect(0, 0, RADAR_W, RADAR_H);
  // The mask covers the region exactly (same aspect as the world bounds);
  // draw it with the same vertical centring radarXY uses.
  const s = RADAR_W / (WORLD_MAX_X - WORLD_MIN_X);
  const usedH = (WORLD_MAX_Z - WORLD_MIN_Z) * s;
  bg.drawImage(radarMaskBackground(), 0, (RADAR_H - usedH) / 2, RADAR_W, usedH);
  // Hong Kong marker at the centre.
  const [hx, hy] = radarXY(0, 0);
  bg.fillStyle = '#ffd54f';
  bg.beginPath();
  bg.arc(hx, hy, 2.5, 0, Math.PI * 2);
  bg.fill();
  bg.strokeStyle = 'rgba(255, 213, 79, 0.5)';
  bg.beginPath();
  bg.arc(hx, hy, 5, 0, Math.PI * 2);
  bg.stroke();
}
/** Redraw sweep + live dots (~10 Hz, called from updateHud). Typhoons red,
 *  towers cyan, buildings green. */
export function updateRadar(enemies, towers, buildings) {
  if (!_radarCtx) initRadar();
  if (!_radarCtx) return;
  const ctx = _radarCtx;
  ctx.drawImage(_radarBg, 0, 0);
  const [hx, hy] = radarXY(0, 0);
  // Sweep: rotating beam from Hong Kong with a fading trail wedge.
  _sweepAngle += 0.55; // ~10 Hz tick -> ~0.9 rev/s
  const R = 95;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.arc(hx, hy, R, _sweepAngle - 0.5, _sweepAngle);
  ctx.closePath();
  ctx.fillStyle = 'rgba(105, 240, 174, 0.10)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx + Math.cos(_sweepAngle) * R, hy + Math.sin(_sweepAngle) * R);
  ctx.strokeStyle = 'rgba(105, 240, 174, 0.65)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  // Typhoon blips (red-orange, bright core + halo).
  if (enemies) {
    for (const e of enemies) {
      if (!e.alive) continue;
      const [px, py] = radarXY(e.x, e.z);
      ctx.fillStyle = 'rgba(255, 82, 82, 0.35)';
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff5252';
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Towers (cyan) and buildings (green).
  if (towers) {
    ctx.fillStyle = '#4fc3f7';
    for (const t of towers) {
      const [px, py] = radarXY(t.wx, t.wz);
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (buildings) {
    ctx.fillStyle = '#69f0ae';
    for (const b of buildings) {
      const [px, py] = radarXY(b.wx, b.wz);
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Minimap entry point: redraw the radar with the live arrays. game.js
 *  drives this through updateHud (throttled to ~10 Hz); call this directly
 *  if the HUD tick is ever bypassed. Never imports towers.js / enemies.js. */
export function updateMinimap(enemies, towers, buildings) {
  updateRadar(enemies, towers, buildings);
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
    `Year ${state.year} | Typhoons dissipated: ${state.enemiesDissipated} | Laser kills: ${state.laserKills} | Time: ${Math.floor(state.gameTime)}s`;
  playGameOverSound();
}

export function winGame() {
  // ROUND 10 — the old guard (`if (state.phase === 'win') return;`)
  // silently swallowed the win: waves.js pre-set phase = 'win' before
  // calling this, so the overlay/stat/sound never ran (round-9 live:
  // "Victory in 1.0s" frozen, no victory screen). The pre-set is removed
  // in waves.js, and the guard now only skips a REPEAT call when the
  // overlay is already showing — if phase is 'win' but the overlay is
  // still hidden, the win screen is (re)shown instead of dropped.
  const overlay = document.getElementById('winoverlay');
  if (state.phase === 'win' && overlay && !overlay.classList.contains('hidden')) return;
  state.phase = 'win';
  stopBGM();
  showOverlay('winoverlay');
  document.getElementById('winStat').textContent =
    `Final year: ${state.year} | Typhoons dissipated: ${state.enemiesDissipated} | Laser kills: ${state.laserKills} | Final HSI: ${Math.round(state.hsi)}`;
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
  // ROUND 13 — Cinematic is a running mode, not a one-shot flight: keep
  // its button highlighted while the orbit runs, so it reads as a toggle.
  // camera-controls.js fires 'cinematic-change' on start and on every
  // stop path (second click, another preset, drag, intro end).
  document.addEventListener('cinematic-change', (e) => {
    document.querySelectorAll('.cam-btn[data-cam="cinematic"]').forEach(b => {
      b.classList.toggle('active', !!e.detail?.active);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && (state.phase === 'playing' || state.phase === 'paused')) {
      e.preventDefault();
      togglePause();
    }
  });
  initRadar();
  syncAudioButtons();
}

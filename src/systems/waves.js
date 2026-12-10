import { CONFIG, WIN_YEAR } from '../core/config.js';
import { state } from '../core/state.js';
import { enemies, spawnEnemy } from './enemies.js';
import { setStatus, winGame } from './ui.js';
import { playYearChime } from './audio.js';

function getSpawnInterval(year) {
  return Math.max(0.3, 0.8 - year * 0.03) + Math.random() * 0.3;
}

// A year lasts long enough for its typhoons to be spawned AND mostly arrive
// at Hong Kong inside the year: spawn duration + travel allowance. Travel
// edge->HK at base speed 27 u/s is 6.1 s (south) to 9.7 s (east), so the
// allowance is 10 s. Resulting 20-year game: ~497 s (~8.3 min); see
// /tmp/balance-sim.mjs for the per-year table.
const TRAVEL_ALLOWANCE = 10; // seconds

function getYearDuration(year, enemiesPerYear) {
  const maxSpawnInterval = Math.max(0.3, 0.8 - year * 0.03) + 0.3;
  const spawnDuration = Math.max(0, enemiesPerYear - 1) * maxSpawnInterval + 0.5;
  return spawnDuration + TRAVEL_ALLOWANCE;
}

// ==================== YEAR SYSTEM ====================
export function updateYears(dt) {
  state.gameTime += dt;
  state.yearTimer -= dt;

  if (state.yearTimer <= 0) {
    // Win after surviving year WIN_YEAR (timer expires → current year is done)
    if (state.year >= WIN_YEAR) {
      state.phase = 'win';
      winGame();
      return;
    }

    state.year++;
    state.enemiesSpawnedInYear = 0;
    state.enemiesPerYear = Math.min(3 + Math.max(0, state.year - 1) * 2, 30);
    state.spawnTimer = 0;
    state.yearTimer = getYearDuration(state.year, state.enemiesPerYear);

    setStatus(`Year ${state.year} incoming!`, '#ffab40');
    playYearChime();
    document.getElementById('yearDisplay').textContent = state.year;
  }

  // Update year countdown display (remaining time until next year)
  const remainEl = document.getElementById('yearCountdownValue');
  const labelEl = document.getElementById('countdownLabel');
  const remaining = Math.max(0, state.yearTimer);
  if (state.year === 0) {
    labelEl.textContent = 'Starting';
  } else if (state.year === WIN_YEAR) {
    labelEl.textContent = 'Victory in';
  } else {
    labelEl.textContent = 'Next Year';
  }
  remainEl.textContent = remaining.toFixed(1);

  // Don't spawn enemies before first year starts
  if (state.year === 0) return;

  // Spawn enemies during year — keep spawning until all enemies are out
  if (state.enemiesSpawnedInYear < state.enemiesPerYear) {
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnEnemy();
      state.enemiesSpawnedInYear++;
      state.spawnTimer = getSpawnInterval(state.year);
    }
  }

  // Update typhoon count display
  document.getElementById('enemyCount').textContent = enemies.length;
}

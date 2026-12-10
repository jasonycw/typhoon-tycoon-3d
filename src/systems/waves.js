import { CONFIG, WIN_YEAR } from '../core/config.js';
import { state } from '../core/state.js';
import { enemies, spawnEnemy } from './enemies.js';
import { setStatus, winGame } from './ui.js';
import { playYearChime } from './audio.js';
import { getPlayingWallSeconds } from './seasons.js';

function getSpawnInterval(year) {
  // ROUND 7 — spawn-cadence relief (round 6 deliberately skipped this):
  // base 0.8 -> 1.0, floor 0.3 -> 0.5. The conveyor belt was the other
  // half of the year 6-7 collapses: at ~0.7 s between spawns vs a ~6 s
  // drain-zone transit, up to 11 storms sat in the zone at once and HK
  // was covered ~75% of the time. The relief cuts the concurrent-storm
  // peak (11 -> 9-10) and stretches each year, so there is breathing
  // room between waves and more passive income per year. Sim-verified
  // (/tmp/r7-sim.mjs, 3 seeds, full rate): 1 laser survives to year
  // 10-11 -> 11-12, 4 lasers to year 17-18 -> 19-20, and a full-tree
  // build (6 lasers + freeze + university + research) wins all 3 seeds
  // with final HSI 17.8k-19.5k vs 1.5k-11.0k without the relief.
  return Math.max(0.5, 1.0 - year * 0.03) + Math.random() * 0.3;
}

// A year lasts long enough for its typhoons to be spawned AND mostly arrive
// at Hong Kong inside the year: spawn duration + travel allowance. Travel
// edge->HK at base speed 27 u/s is 6.1 s (south) to 9.7 s (east), so the
// allowance is 10 s. Resulting 20-year game: ~574 s (~9.6 min); see
// /tmp/r7-sim.mjs for the per-year table.
const TRAVEL_ALLOWANCE = 10; // seconds

function getYearDuration(year, enemiesPerYear) {
  const maxSpawnInterval = Math.max(0.5, 1.0 - year * 0.03) + 0.3;
  const spawnDuration = Math.max(0, enemiesPerYear - 1) * maxSpawnInterval + 0.5;
  return spawnDuration + TRAVEL_ALLOWANCE;
}

// ==================== YEAR SYSTEM ====================
//
// TIMING — WALL CLOCK, NOT CLAMPED FRAME DELTA (round-5 fix): the year
// timer used to advance by the game dt from game.js — rawDt =
// min(0.05, clock.getDelta()) * effScale. That silently discards time
// whenever a frame takes longer than 50 ms, so under a throttled /
// occluded cloud-browser tab the years ran far slower than real time.
// The round-4 live playthrough measured it exactly: years 1-6 are
// 103.7 s of game time (12.64 + 14.66 + 16.56 + 18.34 + 20.00 + 21.54,
// plus a 10 s init delay = 113.7 s at 1x, 56.9 s at 2x) but took ~17 min
// of real time at 2x — a 0.056x rate, which is precisely 0.1 game-s per
// frame at ~1.8 s/frame (~0.56 fps). The day clock showed the same
// mechanism (80-90 s days = 0.56x, the 5 s/step cap at ~9 s/frame).
//
// The timer now advances from getPlayingWallSeconds() (seasons.js): the
// real seconds spent in phase 'playing' since the last frame, scaled by
// the player's 1x/2x setting. That heartbeat is accumulated by
// updateSeasons(), which runs every frame in every phase, so it freezes
// while paused (no banked time on resume) and loses nothing to frame
// gaps of any length. The spawn cadence and gameTime use the same step,
// so typhoons spawn on schedule in real time too. Two known limits:
// (a) the 0.6 s kill slow-mo (0.35x, game.js-local) is invisible here,
// so the year timer runs at full speed through it — an error of at most
// ~0.4 game-seconds per kill, negligible against a ~13-22 s year;
// (b) enemy movement itself still runs on the clamped game dt
// (enemies.js / game.js, not this file), so under a throttled tab storms
// still crawl across the map in real time even though the years now
// tick on schedule — fixing that needs the game-loop dt, which is
// read-only for this round.
//
// ROUND 6 — measured, not assumed (harness /tmp/r6-workerd/timing.mjs,
// replicating the exact code paths below and the day clock in
// seasons.js): the day clock is a true 48.0 s wall cycle at 1x AND 2x
// (it ignores timeScale by design); the ~20-28 s "day" in the round-5
// live report is the daylight half of that cycle (sun above the horizon
// 24.4 s, "Day" phase label 16.3 s), not a clock error. Year lengths in
// game-seconds are 12.64, 14.66, 16.56, 18.34, 20.00, 21.54 for years
// 1-6, 28.26 for year 12 and 27.9 for year 20 — real seconds at 1x,
// half that at 2x. The live "28.3 s at 2x in Year 12" is the year-12
// game-second duration; the countdown below now displays it as 14.1
// real seconds, ticking 1.0/s at either speed.
let _lastPlayingWall = -1; // getPlayingWallSeconds() at the last updateYears call (-1 = unanchored)

export function updateYears(dt) {
  // `dt` (game.js's clamped frame delta) is deliberately NOT used for
  // the timers: see the TIMING note above. Wall step in real seconds,
  // re-anchoring (step 0) on the first call and after a restart, when
  // getPlayingWallSeconds() resets to 0 and the diff goes negative.
  const nowWall = getPlayingWallSeconds();
  let step = 0;
  if (_lastPlayingWall >= 0 && nowWall >= _lastPlayingWall) {
    step = nowWall - _lastPlayingWall;
  }
  _lastPlayingWall = nowWall;
  // Game-seconds: 2x means the years (and spawns) run twice as fast.
  const gstep = step * (state.timeScale || 1);
  state.gameTime += gstep;
  state.yearTimer -= gstep;

  if (state.yearTimer <= 0) {
    // Win after surviving year WIN_YEAR (timer expires → current year is done)
    if (state.year >= WIN_YEAR) {
      // ROUND 10 — do NOT set state.phase = 'win' here: winGame()
      // guards on `state.phase === 'win'` and returns early, so the
      // pre-set made winGame() a no-op — the overlay, the win stat and
      // the win sound never ran, the phase froze at 'win', updateYears
      // stopped being called, and the HUD countdown froze at its last
      // displayed value ("Victory in 1.0s" in the round-9 live game).
      // winGame() itself sets the phase; it is the only caller.
      winGame();
      return;
    }

    state.year++;
    state.enemiesSpawnedInYear = 0;
    // ROUND 11 — storm-count cap 30 -> 24 (paired with
    // enemyHpGrowthPerSec 2 -> 1.5 in config.js): the late flood (30
    // storms/year from year 14) is what kills every full-rate laser
    // build even after the HP retune — sim (/tmp/r11-sim.mjs, 5 seeds,
    // spawn catch-up + segment drain): 4L FULL dies Y16-17 at cap 30
    // and wins at cap 24, 2L FULL Y13 -> Y15, while 0-tower still
    // loses Y8-10 at both rates. Total intended storms over 20 years:
    // 404 -> 359. Costs / power / HSI / kill reward are untouched.
    state.enemiesPerYear = Math.min(3 + Math.max(0, state.year - 1) * 2, 24);
    state.spawnTimer = 0;
    state.yearTimer = getYearDuration(state.year, state.enemiesPerYear);

    setStatus(`Year ${state.year} incoming!`, '#ffab40');
    playYearChime();
    document.getElementById('yearDisplay').textContent = state.year;
  }

  // Update year countdown display (remaining time until next year).
  // ROUND 6 — REAL seconds, not game-seconds: state.yearTimer is in
  // game-seconds and ticks down at timeScale per real second, so at 2x
  // it fell 2/s and a "28.3 s" reading at the start of year 12 (a
  // 28.26 game-s year) really meant ~14.1 real seconds to the year
  // turn. Dividing by timeScale makes the HUD tick 1.0/s at either
  // speed and match the actual year length in real time (year 1:
  // 12.6 s at 1x, 6.3 s at 2x; year 12: 28.3 s at 1x, 14.1 s at 2x).
  // At 1x this is unchanged. (The 0.6 s kill slow-mo is invisible to
  // the timer — it advances at full speed through it — so a kill can
  // make the countdown run up to ~0.4 game-s fast per kill at 1x
  // (~0.8 at 2x); negligible at 0.1 s display precision. See the TIMING
  // note at the top of this file.)
  const remainEl = document.getElementById('yearCountdownValue');
  const labelEl = document.getElementById('countdownLabel');
  const remaining = Math.max(0, state.yearTimer) / (state.timeScale || 1);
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

  // Spawn enemies during year — keep spawning until all enemies are out.
  // ROUND 11 — SPAWN CATCH-UP: the old code spawned at most ONE storm
  // per frame, so a throttled tab (2 s/frame at 2x = 4 game-s/frame vs
  // a ~0.7-1.3 s spawn interval) spawned ~148 storms in 20 years
  // instead of the intended 404, and passive income outpaced the
  // drain — the round-10 zero-tower win (HSI 5,664 -> 12,537) and
  // every throttled 5/5 win in the node sim (/tmp/r11-sim.mjs). The
  // timer now spends its whole step: while it is <= 0, spawn and add
  // one fresh interval per spawn, so the count matches the intended
  // cadence at any frame rate. Bounded at 12 spawns/frame — the most
  // ever owed in normal throttled play (3 s/frame at 2x = 6 game-s /
  // 0.5 s minimum interval); if a longer gap ever owes more, the timer
  // stays <= 0 and the backlog drains over the following frames
  // instead of bursting. A multi-minute gap cannot burst at all: the
  // tab auto-pause (game.js, > 5 s frame gap) freezes the heartbeat,
  // so the catch-up only ever covers normal throttled frames. At full
  // rate gstep (1/60 s) is far below the interval, so this fires
  // exactly one spawn per interval, identical to before. Performance:
  // 12 spawns is the same per-game-second rate as full rate (2/s);
  // the sim's max live-storm count at THR2 rises from ~7 to ~18-24,
  // the same population full rate already sustains (16-20).
  if (state.enemiesSpawnedInYear < state.enemiesPerYear) {
    state.spawnTimer -= gstep;
    let spawnsThisFrame = 0;
    while (state.spawnTimer <= 0 && state.enemiesSpawnedInYear < state.enemiesPerYear && spawnsThisFrame < 12) {
      spawnEnemy();
      state.enemiesSpawnedInYear++;
      state.spawnTimer += getSpawnInterval(state.year);
      spawnsThisFrame++;
    }
  }

  // Update typhoon count display
  document.getElementById('enemyCount').textContent = enemies.length;
}

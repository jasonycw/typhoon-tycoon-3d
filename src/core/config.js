// ==================== CONFIGURATION ====================
// Gameplay numbers are preserved exactly from the 2.5D remake
// (games/typhoon-tycoon/src/core/config.js) so the 3D version plays identically.
// Economy is FROZEN: HSI 5000 start, costs, power, 20 years, kill reward.
// Only distances / speeds / counts that are functions of map size change.
//
// SCALE (round 2): the playable map is the whole 432 x 270 region from the
// original 2D map (960x600 px), not the old 30-unit harbour. Scale factor
// 432/960 = 0.45 units/px. Derivation table (2D px -> 3D units):
//   Laser range    150 px ->  67.5
//   Freeze range    70 px ->  31.5
//   Repel range    100 px ->  45.0
//   HK danger radius 165 px -> 74.25
//   HSI effect radius 100 px -> 45.0
//   Typhoon speed  60 px/s  ->  27 u/s (base; see enemyBaseSpeed below)
//   Quake radius   50 px ->  22.5 (see systems/earthquake.js)
//   Quake target area HK +/-300 px -> +/-135 units (whole-region land cells)
export const WIN_YEAR = 20; // Survive this many years to win

export const CONFIG = {
  // Map — region width; depth 270 lives in the world bounds (world/map.js)
  mapSize: 432, // world units (playable area = whole region)
  cellSize: 4, // placement grid cell (matches GRID_CELL in world/map.js)
  islandRadius: 74.25, // HSI damage radius around Hong Kong centre (165 px)
  groundY: 0, // water level
  islandHeight: 0, // building placement Y is terrain height, see world/map.js

  // HSI (currency + health)
  hsiInit: 5000,
  hsiPassiveRate: 150, // per second
  hsiRandomMin: -10,
  hsiRandomMax: 10,
  hsiDamagePerTyphoon: 150,
  hsiTyphoonEffectRadius: 45, // 100 px effect radius (game.js proximity drain)
  // HSI drain per typhoon HP per second while it covers HK (enemies.js).
  // ROUND 3: 0.02 -> 0.04, AND enemyBaseHP 100 -> 300, so a leaked storm
  // drains ~6x more per second than round 2 (HP x3, rate x2). The round-2
  // leak cost (~260 early / ~465 late) was trivial against +150/s passive
  // income, which is why HSI ballooned to ~15,300 by Year 5 while storms
  // dissolved before HK. New per-leak totals (proximity drain + cover
  // drain, sim-validated — see /tmp/balance-sim.mjs): ~325 early,
  // ~580-675 late. Costs/power/20 years/HSI 5000 are unchanged.
  hsiDrainPerHp: 0.04,

  // Enemies
  // ROUND 3: enemyBaseHP 100 -> 300. A storm is now ~28 units across, so
  // it must be correspondingly tougher: at 100 HP a single laser (50 DPS)
  // killed a year-1 storm in 2 s and land decay (12-27%/s) dissolved it
  // before HK. At 300 HP a year-1 storm needs 6 s of single-laser fire
  // (2 lasers: 3 s) and survives a 2-4 s land crossing (decay is also
  // cut — see enemies.js). HP growth was +4/s of gameTime until round 6
  // (see enemyHpGrowthPerSec below).
  enemyBaseHP: 300,
  // ROUND 6: HP growth +4/s -> +2/s of gameTime. Flat laser DPS against
  // +4/s growth meant storms outgrew the laser entirely: by year 5 mean
  // HP was ~630 vs 250 damage in a 5 s engagement, and by year 10 ~1040
  // — a single laser killed 0/80 storms over years 1-10 in the node
  // harness (/tmp/r6-sim.mjs), matching live 0/97. At +2/s (year-5 mean
  // ~465, year-10 ~670, year-20 ~1300) a laser build can kill storms
  // while undefended storms still drain hard: 0-laser game over is year
  // 9 (was 8), and even a 4-laser build alone loses by year 14-15 —
  // the threat is preserved, the tower-defence loop works.
  // ROUND 11: HP growth +2/s -> +1.5/s (paired with the enemiesPerYear
  // cap 30 -> 24 in waves.js, the spawn catch-up there, and the
  // segment drain in enemies.js / game.js). At +2/s the late storms
  // (year-15 base HP ~300 + 2*~330 = ~960, year-20 ~1450) out-regen
  // and outlast two lasers: sim (/tmp/r11-sim.mjs, 5 seeds, catch-up
  // + segment drain) has 2L FULL dying Y13, 4L FULL Y16-17, FULL-build
  // Y17-19, while the same sim at +1.5/s (year-15 base ~800, year-20
  // ~1110) has 4L FULL winning 3.6-8.5k HSI, the full tech tree
  // winning 13.7-22.7k, and 0-tower still losing Y8-10 at both rates.
  // The 2-laser full-rate win is still open (2L FULL dies Y15) — no
  // HP/drain/spawn parameter closes it without flipping 1-laser
  // throttled to a win; see the round-11 report. Costs / power / HSI
  // / kill reward are untouched.
  enemyHpGrowthPerSec: 1.5,
  // In-game speed = enemyBaseSpeed*0.7 + gameTime/80 (enemies.js). Base 27 u/s
  // (2D: 60 px/s; initSpeed 1+t/2000 px/frame -> 27+0.0135t u/s) needs
  // enemyBaseSpeed = 27/0.7 = 38.6; the /80 growth (0.0125t) tracks the 2D
  // initSpeed growth. Travel edge->HK: east 9.7 s, south 6.1 s, west 6.3 s.
  enemyBaseSpeed: 38.6,
  enemyReward: 50,
  enemySpawnRadius: 16,
  enemyHitRange: 1.2,
  killRewardHSI: 80,

  // Waves
  waveInitDelay: 10, // seconds before first wave
  waveSpawnInterval: 5,

  // Structures — cost / power / unlock requirements are the original numbers.
  structures: {
    LaserTower: {
      title: 'Laser Tower', power: -3, cost: 500, range: 67.5, damage: 40,
      // ROUND 6: damage 25 -> 40 (50 -> 80 DPS). At 25 the laser's whole
      // 5 s engagement dealt 250 damage against mean storm HP 364 (yr 1)
      // to 1040 (yr 10); combined with nearest-target fire-spreading
      // (see towers.js) it killed 0/80 storms over years 1-10. At 40 a
      // focused 5 s engagement deals 400: a single laser kills ~15% of
      // storms over years 1-10, 4 lasers ~64% (sim-validated,
      // /tmp/r6-sim.mjs) — the core loop works, and the late game still
      // needs the wider tech tree (4 lasers alone lose by year 14-15).
      req: null, builtOn: 'sea', attackInterval: 0.5, color: 0x4fc3f7, radius: 0.8
    },
    FreezeTower: {
      title: 'Freeze Tower', power: -6, cost: 700, range: 31.5, damage: 0,
      req: 'University', builtOn: 'sea', slowAmount: 0.5, slowDuration: 2,
      attackInterval: 1.2, color: 0x81d4fa, radius: 0.8
    },
    RepelTower: {
      title: 'Repel Tower', power: -10, cost: 2500, range: 45, damage: 0,
      req: 'ResearchCenter', builtOn: 'sea', repelForce: 22, repelForceBoost: 13,
      // ROUND 6: repelForce 40 -> 22. At 40 the push EXCEEDED storm speed
      // (27-30 u/s), so the net velocity pointed away from HK: a storm
      // hovered at the 45-unit shell — inside the ~85-unit drain zone —
      // draining HSI forever without ever reaching the centre (verified
      // in /tmp/r6-repel.mjs: 120 s hover, min distance 36, 1,361 HSI
      // drained, never cleared). At 22 the storm always keeps >= 5 u/s
      // toward HK (towers.js also clamps the boosted force to
      // speed - 5), so repel is a delay that buys laser time, not a wall.
      // The old derivation below is superseded by that guarantee.
      // CheungKong range boost: was +1.5 on range 6.5 (23%); same proportion
      // of 45 is +10. Force boost keeps the old 3D ratio (+2 on 6 = 33%).
      repelRangeBoost: 10,
      attackInterval: 1.5, color: 0xff8a65, radius: 0.8
    },
    PowerPlant: {
      title: 'Power Plant', power: 10, cost: 1000, req: null, builtOn: 'land',
      color: 0x66bb6a, radius: 1.0
    },
    NuclearPlant: {
      title: 'Nuclear Power Plant', power: 40, cost: 5000, req: 'ResearchCenter',
      builtOn: 'land', color: 0x43a047, radius: 1.2
    },
    University: {
      title: 'University', power: -20, cost: 2500, req: null, builtOn: 'land',
      color: 0x7e57c2, radius: 1.0
    },
    ResearchCenter: {
      title: 'Research Center', power: -30, cost: 4000, req: 'University',
      builtOn: 'land', color: 0xab47bc, radius: 1.0
    },
    CheungKong: {
      title: 'CheungKong HQ', power: -50, cost: 7000, req: 'ResearchCenter',
      builtOn: 'land', color: 0xffd54f, radius: 1.2
    }
  }
};

// Repel force derivation (see /tmp/balance-sim.mjs and /tmp/r6-repel.mjs):
// ROUND 6 supersedes the round-2 model. The old model set F = 40 so the
// net velocity pointed AWAY from the tower (F - v = +13 u/s): the typhoon
// reversed and exited the 45-unit zone in ~3.5 s. What it missed is that
// the tower sits inside the ~85-unit HSI drain zone, so the "reversed"
// storm does not leave the drain — it hovers at the 45-unit shell,
// re-homes, gets pushed again, and drains HSI forever without ever
// reaching the centre (verified: 120 s hover, min distance 36 units,
// 1,361 HSI drained from one 300-HP storm, never cleared). The force is
// therefore capped BELOW storm speed: F = 22 gives net -5 u/s toward HK
// at base speed (27 u/s), so the storm always keeps >= 5 u/s of progress
// and crosses the zone in ~18 s of laser exposure instead of stalling.
// towers.js enforces the same bound against the CheungKong boost and
// late-game speeds (clamp to effective speed - 5), so no era or upgrade
// can reintroduce the hover. Ratio-scaling the old force (6 vs speed
// 0.84 = 7.1x) would give ~192 u/s, which would blast typhoons across
// the map — the old ratio was not sane, so the force comes from this
// displacement model instead.

// 3D presentation settings (do not affect gameplay balance)
export const PRESENTATION = {
  waterLevel: 0,
  terrainSize: 38, // terrain mesh spans this many world units
  terrainSegments: 128,
  maxPixelRatioHigh: 2,
  maxPixelRatioLow: 1.25,
  rainPerStormHigh: 420, // ROUND 3: 320 -> 420 — the storm is ~8x bigger,
  rainPerStormLow: 160 // so the rain curtain needs more points to stay dense
  // (x1.5 multiplier in enemies.js: 630 high / 240 low per storm).
};

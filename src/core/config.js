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
  // Was 0.01: at the old crossing time (~10.7 s) that drained ~10.7 HSI per
  // typhoon at t=0; the region-scale crossing is only ~5.5 s, so the factor
  // is doubled to 0.02 to restore the same per-typhoon totals (~11 early,
  // ~275 late at t=600 when HP is ~2500 and the crossing is 4.3 s).
  // Combined with the 45-unit effect drain (~200-250/typhoon), a leaked
  // typhoon costs ~260 early / ~410 late — noticeable, not run-ending for a
  // few leaks. See /tmp/balance-sim.mjs.
  hsiDrainPerHp: 0.02,

  // Enemies
  enemyBaseHP: 100,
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
      title: 'Laser Tower', power: -3, cost: 500, range: 67.5, damage: 25,
      req: null, builtOn: 'sea', attackInterval: 0.5, color: 0x4fc3f7, radius: 0.8
    },
    FreezeTower: {
      title: 'Freeze Tower', power: -6, cost: 700, range: 31.5, damage: 0,
      req: 'University', builtOn: 'sea', slowAmount: 0.5, slowDuration: 2,
      attackInterval: 1.2, color: 0x81d4fa, radius: 0.8
    },
    RepelTower: {
      title: 'Repel Tower', power: -10, cost: 2500, range: 45, damage: 0,
      req: 'ResearchCenter', builtOn: 'sea', repelForce: 40, repelForceBoost: 13,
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

// Repel force derivation (see /tmp/balance-sim.mjs): while a typhoon is in
// range the tower applies repel velocity F away from itself every frame, so
// net outward speed is F - v (v = 27 u/s base, 34.5 at t=600). F = 40 gives
// net +13 u/s: the typhoon reverses and exits the 45-unit zone in ~3.5 s,
// denying ~140 units of progress (~5 s of travel) per engagement, plus ~13
// units of residual drift after it leaves range (velocity decays x0.95 per
// frame). F stays above the fastest late-game speed (34.5) for all 20 years.
// Ratio-scaling the old force (6 vs speed 0.84 = 7.1x) would give ~192 u/s,
// which would blast typhoons across the map — the old ratio was not sane,
// so the force comes from this displacement model instead.

// 3D presentation settings (do not affect gameplay balance)
export const PRESENTATION = {
  waterLevel: 0,
  terrainSize: 38, // terrain mesh spans this many world units
  terrainSegments: 128,
  maxPixelRatioHigh: 2,
  maxPixelRatioLow: 1.25,
  rainPerStormHigh: 320,
  rainPerStormLow: 120
};

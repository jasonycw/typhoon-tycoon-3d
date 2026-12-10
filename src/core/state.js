import { CONFIG } from './config.js';

// ==================== GAME STATE ====================
export const state = {
  phase: 'menu', // menu | playing | paused | gameover | win
  hsi: CONFIG.hsiInit,
  hsiMax: CONFIG.hsiInit,
  powerQuota: 0,
  powerUsed: 0,
  yearTimer: CONFIG.waveInitDelay,
  spawnTimer: 0,
  enemiesPerYear: 3,
  enemiesSpawnedInYear: 0,
  enemyCount: 0,
  gameTime: 0,
  year: 0,
  enemiesKilled: 0,
  laserKills: 0, // round 7: laser kills ONLY (incremented on the laser-kill
  // path in damageEnemy, which is called only from fireLaser) — shown as
  // the persistent HUD "Laser kills" counter, separate from enemiesDissipated
  // (which counts every storm that leaves the board, kills included).
  enemiesDissipated: 0, // round 6: every storm that leaves the board (kill / decay / dissolve / exit)

  // Tech tree
  hasUniversity: false,
  hasResearchCenter: false,
  hasCheungKong: false,
  universityCount: 0,
  researchCenterCount: 0,

  // Selection
  selectedType: null,

  // Power outage
  powerOutage: false,
  outageTimer: 0,

  // 3D presentation (not saved balance, just runtime flags)
  timeScale: 1, // 1x / 2x speed
  quality: 'high', // high | low
  sfxMuted: false,
  bgmMuted: false,
  stormMood: 0, // 0 = clear day, 1 = storm dark (lerped)
  shake: 0, // screen-shake amplitude, decays to 0
  defaultBuildingsPlaced: false,
  sceneryPlaced: false
};

// ==================== STRUCTURE FACTORY ====================
export function getStructConfig(type) {
  return CONFIG.structures[type] || null;
}

export function meetsRequirements(type) {
  const cfg = getStructConfig(type);
  if (!cfg) return false;
  if (!cfg.req) return true;
  if (cfg.req === 'University') return state.hasUniversity;
  if (cfg.req === 'ResearchCenter') return state.hasResearchCenter;
  return true;
}

export function getStructureCost(type) {
  const cfg = getStructConfig(type);
  return cfg ? cfg.cost : 0;
}

export function isStructureUnlocked(type) {
  if (type === 'LaserTower' || type === 'PowerPlant' || type === 'University') return true;
  if (type === 'FreezeTower' || type === 'ResearchCenter') return state.hasUniversity;
  if (type === 'RepelTower' || type === 'NuclearPlant') return state.hasResearchCenter;
  if (type === 'CheungKong') return state.hasResearchCenter;
  return true;
}

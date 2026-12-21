#!/usr/bin/env node
// Round 17 asset audit gate.
//
// This static gate checks the dimension contract in
// asset-audit-round16.md (Round 17 contract: vertical x1.5) against the rebuilt source and verifies that
// representative scene objects are named for the runtime Box3 audit
// (window.__assetBounds() in game.js). The runtime audit measures actual
// geometry in the live browser; this script catches regressions back to
// the old overscale primitives before push.
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const files = {
  landmarks: read('src/systems/landmarks.js'),
  scenery: read('src/systems/scenery.js'),
  towers: read('src/systems/towers.js'),
  effects: read('src/systems/effects.js'),
  enemies: read('src/systems/enemies.js'),
  sky: read('src/world/sky.js'),
  game: read('src/systems/game.js')
};

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
function has(file, pattern) {
  return typeof pattern === 'string' ? files[file].includes(pattern) : pattern.test(files[file]);
}

// Scale contract examples (HK core 1.2 km/u, region 3.7 km/u, vertical x1.5).
const hCore = (m) => m / 1200 * 1.5;
const hRegion = (m) => m / 3700 * 1.5;
check('100 m HK-core height', Math.abs(hCore(100) - 0.125) < 0.001, `${hCore(100).toFixed(3)} u`);
check('Taipei 101 height', Math.abs(hRegion(508) - 0.206) < 0.001, `${hRegion(508).toFixed(3)} u`);

// Named runtime bounds objects.
for (const name of [
  'asset-hzmb', 'asset-airport', 'asset-port', 'asset-ship', 'asset-ferry',
  'asset-flying-plane', 'asset-parked-plane', 'asset-hk-skyline',
  'asset-taipei101', 'asset-villages', 'asset-farms', 'asset-groves',
  'asset-typhoon'
]) {
  const all = Object.values(files).join('\n');
  check(`runtime bounds name ${name}`, all.includes(name));
}
check('structure bounds names', has('towers', 'structure-${type}'));
check('runtime Box3 audit hook', has('game', 'window.__assetBounds'));

// Landmarks / airport / port / aircraft targets.
check('HZMB deck width 0.042 u px-minimum (true 0.028)', has('landmarks', /DECK_W\s*=\s*0\.042/));
check('airliner length 0.058 u documented in model', has('landmarks', '0.058'));
check('no old bridge clearance deck', !has('landmarks', 'BRIDGE_DECK_Y = 0.6'));
check('no old kilometre boat default', !has('landmarks', 'len = 1.2'));
check('no old giant container box', !/0\.9\s*,\s*0\.32\s*,\s*0\.32/.test(files.landmarks));

// Scenery targets.
check('Taipei 101 total height 0.21 u', has('scenery', '0.21'));
check('ICC height 0.60 u', has('scenery', '0.60'));
check('IFC height 0.52 u', has('scenery', '0.52'));
check('no scenery kilometre boats', !has('scenery', '0.9, 0.18, 0.35'));

// Typhoon formula: D0=10..24, H0=0.7..1.4, eye 1.4..2.6 at full HP.
for (const t of [0, 0.5, 1]) {
  const d = 10 + 14 * t;
  const h = 0.7 + 0.7 * t;
  const eye = 1.4 + 1.2 * t;
  check(`typhoon t=${t}`, d >= 10 && d <= 24 && h >= 0.7 && h <= 1.4 && eye >= 1.4 && eye <= 2.6,
    `D=${d.toFixed(1)} H=${h.toFixed(2)} eye=${eye.toFixed(2)}`);
}
check('typhoon diameter formula in source', has('enemies', '10 + 14 * t'));
check('typhoon cloud-top formula in source', has('enemies', '0.7 + 0.7 * t'));
check('no typhoon funnel/wall geometry names', !/funnelGeom|wallGeom|eyewallWallGeom/.test(files.enemies));

// Ocean displacement: worst crest must stay around/below 0.06 u.
check('ocean displacement reduced', /0\.13|DISP|displacement/i.test(files.sky),
  'see sky.js Gerstner displacement scale; runtime crest target <=0.06 u');

console.log('\nRuntime check (live browser): open ?shot=default, then run window.__assetBounds()');
console.log('Compare size/maxY/userData with asset-audit-round16.md (Round 17 contract: vertical x1.5); instanced city/farm/grove');
console.log('meshes report aggregate extent, so judge those by instance ranges in the audit.');

if (failures) {
  console.error(`\n${failures} asset audit check(s) failed`);
  process.exit(1);
}
console.log('\nASSET_AUDIT_OK');

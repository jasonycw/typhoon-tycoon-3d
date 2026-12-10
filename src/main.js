// ==================== MAIN — ENTRY POINT ====================
// The game loop, world init and start/restart wiring all live in
// systems/game.js (imported here for its side effects). This module only
// re-exports the debug handle and confirms the boot.
import './systems/game.js';
import { playIntro } from './systems/camera-controls.js';
import { BUILD_HASH, BUILD_LABEL } from './core/version.js';

// Build marker: window.__BUILD for debugging, plus a small version string
// on the start screen (index.html #buildVersion; the hardcoded text there
// is only a fallback if this module fails to load).
window.__BUILD = BUILD_HASH;
const buildEl = document.getElementById('buildVersion');
if (buildEl) buildEl.textContent = BUILD_LABEL;

// Cinematic intro sweep behind the start menu.
playIntro();

// ==================== MAIN — ENTRY POINT ====================
// The game loop, world init and start/restart wiring all live in
// systems/game.js (imported here for its side effects). This module only
// re-exports the debug handle and confirms the boot.
import './systems/game.js';
import { playIntro } from './systems/camera-controls.js';

// Cinematic intro sweep behind the start menu.
playIntro();

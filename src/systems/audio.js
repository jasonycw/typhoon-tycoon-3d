// ==================== AUDIO ====================
// All SFX are synthesised with WebAudio — no extra audio files needed.
// BGM is the original track reused from the 2.5D remake (assets/bgm.mp3).
// SFX route through a master gain so the SFX mute toggle works; BGM has its
// own volume control. Every function is a silent no-op when muted or when
// the AudioContext is unavailable.
import { state } from '../core/state.js';

let audioCtx = null;
let sfxGain = null;
let hitBuffer = null;

function getAudioCtx() {
  if (state.sfxMuted) return null;
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      sfxGain = audioCtx.createGain();
      sfxGain.gain.value = 0.9;
      sfxGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  } catch (e) { return null; }
}

function noiseBuffer(ctx, seconds) {
  const size = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, size, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size);
  return buf;
}

function tone({ type = 'sine', from = 440, to = null, dur = 0.3, vol = 0.3, delay = 0 }) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    if (to !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  } catch (e) { /* audio not available */ }
}

function noise({ dur = 0.3, vol = 0.3, delay = 0, filterFreq = null }) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    if (filterFreq) {
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = filterFreq;
      src.connect(filt);
      filt.connect(gain);
    } else {
      src.connect(gain);
    }
    gain.connect(sfxGain);
    src.start(t);
  } catch (e) { /* audio not available */ }
}

// Laser beam sound (high-frequency sweep)
export function playLaserSound() {
  tone({ type: 'sawtooth', from: 1200, to: 400, dur: 0.2, vol: 0.22 });
}

// Explosion sound (low boom)
export function playExplosionSound() {
  tone({ type: 'sine', from: 200, to: 40, dur: 0.5, vol: 0.35 });
  noise({ dur: 0.35, vol: 0.2, filterFreq: 900 });
}

// Hit sound (short noise burst) — buffer created once and reused
export function playHitSound() {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    if (!hitBuffer) {
      const size = ctx.sampleRate * 0.06;
      hitBuffer = ctx.createBuffer(1, size, ctx.sampleRate);
      const data = hitBuffer.getChannelData(0);
      for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size);
    }
    const src = ctx.createBufferSource();
    src.buffer = hitBuffer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
    src.connect(gain);
    gain.connect(sfxGain);
    src.start();
  } catch (e) { /* audio not available */ }
}

// Game over sound (descending tone)
export function playGameOverSound() {
  tone({ type: 'triangle', from: 400, to: 50, dur: 1.8, vol: 0.35 });
}

// Victory jingle (rising major arpeggio)
export function playWinSound() {
  [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.35, vol: 0.25, delay: i * 0.14 }));
  tone({ type: 'triangle', from: 1319, dur: 0.7, vol: 0.25, delay: 0.6 });
}

// Power outage sound — low descending hum
export function playPowerDownSound() {
  tone({ type: 'sawtooth', from: 300, to: 60, dur: 0.6, vol: 0.3 });
}

// Power restored sound — rising tone
export function playPowerUpSound() {
  tone({ type: 'triangle', from: 150, to: 600, dur: 0.5, vol: 0.3 });
}

// Building/structure placed sound — heavy thud + metal click + settle
export function playBuildSound() {
  tone({ type: 'sine', from: 180, to: 50, dur: 0.2, vol: 0.4 });
  tone({ type: 'triangle', from: 1200, to: 300, dur: 0.13, vol: 0.15, delay: 0.05 });
  noise({ dur: 0.1, vol: 0.08, delay: 0.08 });
}

// Building destroyed sound — low boom + debris rumble + metallic rattle
export function playBuildingDestroySound() {
  tone({ type: 'sine', from: 120, to: 25, dur: 0.7, vol: 0.4 });
  noise({ dur: 0.5, vol: 0.22, delay: 0.05, filterFreq: 700 });
  tone({ type: 'triangle', from: 2500, to: 200, dur: 0.4, vol: 0.07, delay: 0.1 });
}

// Tree destroyed by typhoon — wind rumble + rising whoosh + leaf rustle
export function playTreeDestroySound() {
  noise({ dur: 0.9, vol: 0.25, filterFreq: 500 });
  tone({ type: 'sine', from: 80, to: 600, dur: 0.35, vol: 0.18, delay: 0.05 });
  noise({ dur: 0.25, vol: 0.06, delay: 0.3 });
}

// Freeze tower sound — continuous icy wind + shimmer while beam is active
export function startFreezeSound(tower) {
  const ctx = getAudioCtx();
  if (!ctx || tower._freezeNodes) return;
  try {
    const t = ctx.currentTime;
    const nodes = {};
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.3, t);
    master.connect(sfxGain);
    nodes.master = master;

    const windLen = Math.floor(ctx.sampleRate * 2);
    const windBuf = ctx.createBuffer(1, windLen, ctx.sampleRate);
    const windData = windBuf.getChannelData(0);
    for (let i = 0; i < windLen; i++) windData[i] = (Math.random() * 2 - 1) * (1 - 0.3 * (i / windLen));
    const wind = ctx.createBufferSource();
    wind.buffer = windBuf;
    wind.loop = true;
    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.13, t);
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(1.5, t);
    lfoGain.gain.setValueAtTime(0.06, t);
    lfo.connect(lfoGain);
    lfoGain.connect(windGain.gain);
    wind.connect(windGain);
    windGain.connect(master);
    wind.start(t);
    lfo.start(t);
    nodes.wind = wind;
    nodes.lfo = lfo;

    const shimmerOscs = [];
    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2200 + (i === 0 ? 0 : 17), t);
      osc.frequency.linearRampToValueAtTime(1800 + (i === 0 ? 0 : 17), t + 0.15);
      gain.gain.setValueAtTime(0.0, t);
      gain.gain.linearRampToValueAtTime(0.07, t + 0.15);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      shimmerOscs.push({ osc, gain });
    }
    nodes.shimmerOscs = shimmerOscs;
    tower._freezeNodes = nodes;
  } catch (e) { /* audio not available */ }
}

export function stopFreezeSound(tower) {
  const nodes = tower._freezeNodes;
  if (!nodes) return;
  try {
    const ctx = getAudioCtx();
    const t = (ctx ? ctx.currentTime : 0) + 0.05;
    nodes.master.gain.linearRampToValueAtTime(0.001, t + 0.3);
    const stopTime = t + 0.35;
    if (nodes.wind) nodes.wind.stop(stopTime);
    if (nodes.lfo) nodes.lfo.stop(stopTime);
    if (nodes.shimmerOscs) nodes.shimmerOscs.forEach(({ osc }) => { osc.stop(stopTime); });
  } catch (e) { /* audio not available */ }
  tower._freezeNodes = null;
}

// Repel tower sound — psychic force push
export function playRepelSound() {
  tone({ type: 'sine', from: 100, to: 800, dur: 0.2, vol: 0.22 });
  tone({ type: 'triangle', from: 400, to: 60, dur: 0.38, vol: 0.22, delay: 0.12 });
  tone({ type: 'sine', from: 1200, to: 400, dur: 0.25, vol: 0.06, delay: 0.15 });
}

// Earthquake sound — deep rumble + thump + grinding
export function playEarthquakeSound() {
  tone({ type: 'sine', from: 35, to: 12, dur: 2.4, vol: 0.5 });
  tone({ type: 'triangle', from: 200, to: 30, dur: 0.3, vol: 0.5 });
  noise({ dur: 1.5, vol: 0.3, delay: 0.05, filterFreq: 300 });
  tone({ type: 'triangle', from: 180, to: 25, dur: 0.9, vol: 0.18, delay: 0.6 });
}

// Thunder — rolling low rumble after a lightning flash. `delay` scales with
// the storm's distance so near strikes crack sooner.
export function playThunder(delay = 0.4, vol = 0.5) {
  noise({ dur: 1.8, vol, delay, filterFreq: 220 });
  noise({ dur: 0.5, vol: vol * 0.8, delay, filterFreq: 1200 });
  tone({ type: 'sine', from: 70, to: 28, dur: 1.4, vol: vol * 0.6, delay });
}

// Typhoon warning siren — two-tone wail when a storm first covers Hong Kong
export function playSiren() {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, t);
    osc.frequency.linearRampToValueAtTime(880, t + 0.4);
    osc.frequency.linearRampToValueAtTime(660, t + 0.8);
    osc.frequency.linearRampToValueAtTime(880, t + 1.2);
    osc.frequency.linearRampToValueAtTime(660, t + 1.6);
    gain.gain.setValueAtTime(0.12, t);
    gain.gain.linearRampToValueAtTime(0.001, t + 1.7);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 1.7);
  } catch (e) { /* audio not available */ }
}

// Year-start chime
export function playYearChime() {
  tone({ type: 'sine', from: 880, dur: 0.25, vol: 0.15 });
  tone({ type: 'sine', from: 1175, dur: 0.35, vol: 0.15, delay: 0.12 });
}

// ==================== BGM ====================
// "Typhoon Tycoon (Final)" by Michael Clark — reused from the 2.5D remake.
const bgm = new Audio('assets/bgm.mp3');
bgm.loop = true;
bgm.volume = 0.4;
let bgmPlaying = false;

export function startBGM() {
  if (bgmPlaying || state.bgmMuted) return;
  bgm.play().then(() => {
    bgmPlaying = true;
    syncBgmButton();
  }).catch(() => { bgmPlaying = false; });
}

export function stopBGM() {
  bgm.pause();
  bgm.currentTime = 0;
  bgmPlaying = false;
  syncBgmButton();
}

export function toggleBGM() {
  if (bgmPlaying) {
    bgm.pause();
    bgmPlaying = false;
    state.bgmMuted = true;
  } else {
    state.bgmMuted = false;
    bgm.play().then(() => { bgmPlaying = true; syncBgmButton(); }).catch(() => { bgmPlaying = false; });
  }
  syncBgmButton();
}

export function setBgmMuted(muted) {
  state.bgmMuted = muted;
  if (muted) {
    bgm.pause();
    bgmPlaying = false;
  } else if (state.phase === 'playing') {
    startBGM();
  }
  syncBgmButton();
}

export function setSfxMuted(muted) {
  state.sfxMuted = muted;
  if (muted && sfxGain) sfxGain.gain.value = 0;
  else if (sfxGain) sfxGain.gain.value = 0.9;
}

function syncBgmButton() {
  const btn = document.getElementById('musicBtn');
  if (!btn) return;
  btn.textContent = bgmPlaying ? '🎵' : '🔇';
  btn.classList.toggle('off', !bgmPlaying);
}

export function syncAudioButtons() {
  syncBgmButton();
  const sfxBtn = document.getElementById('sfxBtn');
  if (sfxBtn) {
    sfxBtn.textContent = state.sfxMuted ? '🔇' : '🔊';
    sfxBtn.classList.toggle('off', state.sfxMuted);
  }
}

// XENOLITH Web Simulator — faithful port of micro:bit V2 main.py
import {
  createUSBConnection,
  ConnectionStatus,
  DeviceError,
  FlashDataError,
  ProgressStage,
} from './vendor/microbit-webusb.js';

const VOWELS = ['IY', 'IH', 'EH', 'AE', 'AA', 'AO', 'OH', 'UH', 'UW', 'ER'];
const VOICED = ['M', 'N', 'L', 'R', 'W', 'Y', 'V', 'Z'];
const CRISP = ['S', 'SH', 'F', 'TH', 'K', 'T', 'P'];

const SEED_VOCAB = ['MIYAAL', 'ZOHRUWM', 'VAASHIY'];
const MAX_VOCAB = 8;
const STORAGE_KEY = 'xenolith_vocab_v1';
const MODE_NAMES = ['MIMIC', 'HARP', 'SEISM'];

const MODE_HINTS = [
  '<strong>MIMIC:</strong> Speak or tap near the mic to ripple the tank &amp; evolve an alien phoneme word. Click LEDs to splash waves!',
  '<strong>HARP:</strong> Tilt to glide across the 5×5 Lydian-pentatonic lattice. Magnetism morphs the waveform; shadow dims &amp; lengthens decay.',
  '<strong>SEISM:</strong> Live 5-row field meter — Sound (0), Tremor (1), Magnetism (2), Light Shift (3), Thermal Pulse (4). Spikes whisper weather words.',
];

const HARP_NOTES = [
  [523, 587, 659, 740, 784],
  [392, 440, 494, 587, 659],
  [294, 330, 370, 440, 494],
  [220, 247, 294, 330, 370],
  [147, 165, 196, 220, 247],
];

// Compact 5x5 bitmap glyphs for mode-switch banner scroll
const FONT5 = {
  M: [0x11, 0x1b, 0x15, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x0e],
  C: [0x0e, 0x11, 0x10, 0x11, 0x0e],
  H: [0x11, 0x11, 0x1f, 0x11, 0x11],
  A: [0x0e, 0x11, 0x1f, 0x11, 0x11],
  R: [0x1e, 0x11, 0x1e, 0x14, 0x12],
  P: [0x1e, 0x11, 0x1e, 0x10, 0x10],
  S: [0x0f, 0x10, 0x0e, 0x01, 0x1e],
  E: [0x1f, 0x10, 0x1e, 0x10, 0x1f],
};

// Formant lookup (F1, F2 Hz) for SAM-style Web Audio vocal synthesis
const FORMANTS = {
  IY: [280, 2250], IH: [400, 1920], EH: [530, 1840], AE: [660, 1720],
  AA: [730, 1090], AO: [570, 840],  OH: [500, 900],  UH: [440, 1020],
  UW: [300, 870],  ER: [490, 1350],
  M:  [280, 900],  N:  [280, 1350], L:  [360, 1100], R:  [420, 1280],
  W:  [310, 720],  Y:  [290, 2100], V:  [340, 1150], Z:  [340, 1550],
};

const CRISP_BAND = {
  S: [4800, 2.5], SH: [2600, 2.0], F: [3600, 1.2],
  TH: [3200, 1.4], K: [2100, 2.2], T: [3400, 2.0], P: [1300, 1.5],
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function randInt(lo, hi) {
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

// --- Web Audio Synth + SAM Formant Engine ---
class AudioEngine {
  constructor() {
    this.ctx = null;
    this.noiseBuf = null;
    this.enabled = true;
    this.speakingUntil = 0;
  }

  ensure() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      const len = Math.floor(this.ctx.sampleRate * 0.5);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playFx(f0, f1, durMs, { v0 = 180, v1 = 0, wave = 'sine', fx = 'none' } = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = clamp(durMs, 30, 3000) / 1000;

    const gain = ctx.createGain();
    const g0 = clamp(v0, 0, 255) / 255 * 0.24;
    const g1 = Math.max(0.0005, clamp(v1, 0, 255) / 255 * 0.24);
    gain.gain.setValueAtTime(Math.max(0.0005, g0), now);
    gain.gain.exponentialRampToValueAtTime(g1, now + dur);
    gain.connect(ctx.destination);

    if (wave === 'noise') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(clamp(f0, 80, 4000), now);
      filt.frequency.linearRampToValueAtTime(clamp(f1, 80, 4000), now + dur);
      src.connect(filt);
      filt.connect(gain);
      src.start(now);
      src.stop(now + dur + 0.02);
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(clamp(f0, 60, 4000), now);
    osc.frequency.exponentialRampToValueAtTime(clamp(f1, 60, 4000), now + dur);

    if (fx !== 'none') {
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = fx === 'warble' ? 18 : 6.5;
      lfoGain.gain.value = fx === 'warble' ? 36 : 12;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(now);
      lfo.stop(now + dur + 0.02);
    }

    osc.connect(gain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  tokenizeSam(phrase) {
    const tokens = [];
    const parts = phrase.trim().split(/\s+/);
    for (const part of parts) {
      let i = 0;
      let wordPitch = null;
      if (part[0] === '#') {
        const m = part.match(/^#(\d+)/);
        if (m) {
          wordPitch = parseInt(m[1], 10);
          i = m[0].length;
        }
      }
      while (i < part.length) {
        const two = part.slice(i, i + 2);
        if (FORMANTS[two] || CRISP_BAND[two]) {
          tokens.push({ ph: two, p: wordPitch });
          i += 2;
        } else {
          const one = part[i];
          if (FORMANTS[one] || CRISP_BAND[one]) {
            tokens.push({ ph: one, p: wordPitch });
          }
          i += 1;
        }
      }
      tokens.push({ ph: 'PAUSE', p: wordPitch });
    }
    return tokens;
  }

  speakSam(phrase, { pitch = 64, speed = 72, mouth = 128, throat = 128, sing = false } = {}) {
    const tokens = this.tokenizeSam(phrase);
    const stepMs = clamp(Math.round(92 * (72 / clamp(speed, 35, 130))), 52, 145);
    const totalMs = Math.max(350, tokens.length * stepMs);
    this.speakingUntil = performance.now() + totalMs;

    const ctx = this.ensure();
    if (!ctx) return totalMs;

    let t = ctx.currentTime + 0.01;
    const mouthScale = clamp(mouth, 60, 220) / 128;
    const throatScale = clamp(throat, 60, 220) / 128;

    for (const tok of tokens) {
      if (tok.ph === 'PAUSE') {
        t += stepMs * 0.0007;
        continue;
      }
      const dur = (FORMANTS[tok.ph] && VOWELS.includes(tok.ph) ? stepMs * 1.25 : stepMs * 0.85) / 1000;
      const pVal = tok.p !== null ? tok.p : pitch;
      const glottalHz = sing
        ? clamp(110 + (pVal - 40) * 3.4, 95, 440)
        : clamp(82 + (pVal - 20) * 1.45, 75, 290);

      if (CRISP_BAND[tok.ph]) {
        const [freq, q] = CRISP_BAND[tok.ph];
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = freq * mouthScale;
        filt.Q.value = q;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0008, t + dur * 0.75);
        src.connect(filt);
        filt.connect(g);
        g.connect(ctx.destination);
        src.start(t);
        src.stop(t + dur * 0.8);
      } else if (FORMANTS[tok.ph]) {
        const [f1Base, f2Base] = FORMANTS[tok.ph];
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(glottalHz, t);
        if (!sing) osc.frequency.linearRampToValueAtTime(glottalHz * 0.94, t + dur);

        const f1 = ctx.createBiquadFilter();
        f1.type = 'bandpass';
        f1.frequency.value = clamp(f1Base * throatScale, 180, 1200);
        f1.Q.value = 5.5;

        const f2 = ctx.createBiquadFilter();
        f2.type = 'bandpass';
        f2.frequency.value = clamp(f2Base * mouthScale, 500, 3200);
        f2.Q.value = 6.5;

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.18, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);

        osc.connect(f1);
        osc.connect(f2);
        f1.connect(g);
        f2.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.01);
      }
      t += dur * 0.88;
    }
    return totalMs;
  }
}

// --- Simulation State ---
const uCur = new Array(25).fill(0);
const uPrev = new Array(25).fill(0);
const uNext = new Array(25).fill(0);

const state = {
  mode: 0,
  vocab: loadVocab(),
  ax: 0,
  ay: 0,
  az: -1000,
  pax: 0,
  pay: 0,
  paz: -1000,
  mag: 0,
  light: 120,
  light0: 120,
  tempC: 26,
  noiseFloor: 8,
  micVirtual: 0,
  micLive: 0,
  micMuteUntil: 0,
  scrollFrames: [],
  lastDrop: 0,
  lastHarpMs: 0,
  lastCell: [-1, -1],
  lastSeism: 0,
  darkSince: 0,
  lastDream: 0,
  invSince: 0,
  capture: null,
  liveMicActive: false,
  liveAnalyser: null,
  liveData: null,
  flipped: false,
};

const audioEng = new AudioEngine();

// DOM references
const ledEls = [];
const ledMatrixEl = document.getElementById('led-matrix');
const modeBadgeEl = document.getElementById('mode-badge');
const modeHintEl = document.getElementById('mode-hint');
const speechPillEl = document.getElementById('speech-pill');
const serialLogEl = document.getElementById('serial-log');
const vocabListEl = document.getElementById('vocab-list');
const vocabCountEl = document.getElementById('vocab-count');
const micLedEl = document.getElementById('mic-led');
const micMeterEl = document.getElementById('mic-meter-fill');
const shadowVeilEl = document.getElementById('shadow-veil');
const magAuraEl = document.getElementById('mag-aura');
const sensorSummaryEl = document.getElementById('sensor-summary');

// Build 5x5 LED grid
for (let y = 0; y < 5; y++) {
  for (let x = 0; x < 5; x++) {
    const d = document.createElement('div');
    d.className = 'led';
    d.dataset.x = String(x);
    d.dataset.y = String(y);
    ledMatrixEl.appendChild(d);
    ledEls.push(d);
  }
}

function loadVocab() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed.slice(0, MAX_VOCAB);
    }
  } catch {}
  return [...SEED_VOCAB];
}

function saveVocab() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.vocab.slice(-MAX_VOCAB)));
  } catch {}
  renderVocab();
}

function evolveVocab(word) {
  const idx = state.vocab.indexOf(word);
  if (idx !== -1) state.vocab.splice(idx, 1);
  state.vocab.push(word);
  while (state.vocab.length > MAX_VOCAB) state.vocab.shift();
  saveVocab();
}

function logSerial(line) {
  serialLogEl.textContent += (serialLogEl.textContent ? '\n' : '') + line;
  const lines = serialLogEl.textContent.split('\n');
  if (lines.length > 90) serialLogEl.textContent = lines.slice(-90).join('\n');
  serialLogEl.scrollTop = serialLogEl.scrollHeight;
}

function setLed(x, y, b) {
  const el = ledEls[y * 5 + x];
  if (b <= 0) {
    el.style.backgroundColor = '#1d1519';
    el.style.boxShadow = 'inset 0 1px 2px rgba(255,255,255,0.06)';
  } else {
    const alpha = 0.15 + (b / 9) * 0.85;
    el.style.backgroundColor = `rgba(255, ${32 + b * 6}, ${48 + b * 5}, ${alpha.toFixed(2)})`;
    el.style.boxShadow = `0 0 ${4 + b * 2}px rgba(255, 42, 60, ${(0.25 + b * 0.08).toFixed(2)})`;
  }
}

function injectWave(x, y, amp) {
  const idx = clamp(y, 0, 4) * 5 + clamp(x, 0, 4);
  uCur[idx] = clamp(uCur[idx] + amp, -120, 120);
}

function clearWave() {
  uCur.fill(0);
  uPrev.fill(0);
  uNext.fill(0);
}

function stepWave(ax, ay) {
  const tx = clamp(Math.trunc(ax / 350), -1, 1);
  const ty = clamp(Math.trunc(ay / 350), -1, 1);
  for (let y = 0; y < 5; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < 4 ? y + 1 : 4;
    const r = y * 5;
    for (let x = 0; x < 5; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < 4 ? x + 1 : 4;
      const sx = clamp(x - tx, 0, 4);
      const sy = clamp(y - ty, 0, 4);
      const nbr = uCur[r + xm] + uCur[r + xp] + uCur[ym * 5 + x] + uCur[yp * 5 + x];
      const adv = uCur[sy * 5 + sx] - uCur[r + x];
      uNext[r + x] = clamp(Math.trunc((Math.trunc(nbr / 2) - uPrev[r + x] + Math.trunc(adv / 6)) * 82 / 100), -110, 110);
    }
  }
  for (let i = 0; i < 25; i++) {
    uPrev[i] = uCur[i];
    uCur[i] = uNext[i];
  }
}

function renderWave(hx = -1, hy = -1) {
  for (let y = 0; y < 5; y++) {
    const r = y * 5;
    for (let x = 0; x < 5; x++) {
      let b = Math.min(9, Math.trunc(Math.abs(uCur[r + x]) / 7));
      if (x === hx && y === hy && b < 9) b = 9;
      setLed(x, y, b);
    }
  }
}

function queueScrollText(text) {
  const cols = [];
  for (const ch of text) {
    const rows = FONT5[ch];
    if (!rows) continue;
    for (let c = 0; c < 5; c++) {
      let colBits = 0;
      for (let r = 0; r < 5; r++) {
        if ((rows[r] >> (4 - c)) & 1) colBits |= (1 << r);
      }
      cols.push(colBits);
    }
    cols.push(0);
  }
  const frames = [];
  for (let off = -4; off < cols.length; off++) {
    const f = new Array(25).fill(0);
    for (let x = 0; x < 5; x++) {
      const col = cols[off + x] || 0;
      for (let y = 0; y < 5; y++) {
        if ((col >> y) & 1) f[y * 5 + x] = 9;
      }
    }
    frames.push(f);
  }
  state.scrollFrames = frames;
}

function buildWord(bursts, peak, durMs, ax, ay, mag, light) {
  const syl = clamp(bursts + Math.trunc(durMs / 550), 2, 4);
  const v0 = (Math.trunc(peak / 18) + Math.trunc(Math.abs(ax) / 250)) % VOWELS.length;
  const parts = [];
  for (let s = 0; s < syl; s++) {
    const c1 = (mag > 35 || (s === 0 && peak > 140))
      ? CRISP[(peak + s * 3 + mag) % CRISP.length]
      : VOICED[(Math.trunc(durMs / 40) + s * 2 + Math.trunc(Math.abs(ay) / 200)) % VOICED.length];
    parts.push(c1);
    parts.push(VOWELS[(v0 + s * 3 + Math.trunc(light / 32)) % VOWELS.length]);
    if (s === syl - 1 || (s % 2 === 1 && mag > 20)) {
      parts.push(VOICED[(peak + s + mag) % VOICED.length]);
    }
  }
  return parts.join('');
}

function speakModulated(phrase, quiet = false) {
  let mouth = clamp(128 + Math.trunc(state.ax / 14), 70, 210);
  let pitch = clamp(64 - Math.trunc(state.ay / 18) + Math.trunc(state.mag / 7), 28, 122);
  let speed = clamp(72 - (state.light < 25 ? 12 : 0) + Math.trunc(state.mag / 12), 45, 115);
  const throat = clamp(128 + Math.min(state.mag * 2, 85), 80, 215);
  if (quiet) {
    pitch = clamp(pitch - 12, 24, 95);
    speed = clamp(speed - 10, 42, 90);
  }
  const dur = audioEng.speakSam(phrase, { pitch, speed, mouth, throat, sing: false });
  state.micMuteUntil = performance.now() + dur + 350;
  flashSpeechPill(phrase, dur);
}

function flashSpeechPill(text, durMs) {
  speechPillEl.textContent = text;
  speechPillEl.classList.add('speaking');
  clearTimeout(flashSpeechPill._t);
  flashSpeechPill._t = setTimeout(() => {
    speechPillEl.textContent = 'IDLE';
    speechPillEl.classList.remove('speaking');
  }, Math.max(500, durMs));
}

function triggerSimulatedSound(peak, bursts, durMs) {
  if (state.mode === 0) {
    const start = performance.now();
    state.micVirtual = peak;
    for (let i = 0; i < bursts + 1; i++) {
      setTimeout(() => {
        injectWave(randInt(1, 3), randInt(1, 3), clamp(Math.trunc(peak / 2), 35, 100));
      }, i * 110);
    }
    setTimeout(() => { state.micVirtual = 0; }, Math.min(durMs, 450));
    const word = buildWord(bursts, peak, durMs, state.ax, state.ay, state.mag, state.light);
    evolveVocab(word);
    const phrase = (state.vocab.length >= 3 && durMs > 550)
      ? `${word} ${state.vocab[randInt(0, state.vocab.length - 2)]}`
      : word;
    logSerial(`XENOLITH MIMIC | word=${phrase} | peak=${peak} | bursts=${bursts} | mag=${state.mag} | light=${state.light} | vocab=${state.vocab.length}`);
    speakModulated(phrase, state.light < 22);
    injectWave(2, 2, 100);
  } else if (state.mode === 1) {
    state.micVirtual = peak;
    setTimeout(() => { state.micVirtual = 0; }, 220);
    injectWave(2, 2, 110);
    audioEng.playFx(523, 1046, 200, { v0: 180, wave: 'sine', fx: 'vibrato' });
  } else {
    state.micVirtual = peak;
    setTimeout(() => { state.micVirtual = 0; }, 260);
  }
}

function renderVocab() {
  vocabListEl.innerHTML = '';
  vocabCountEl.textContent = `${state.vocab.length} / ${MAX_VOCAB} words`;
  state.vocab.forEach((word, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vocab-chip' + (idx === state.vocab.length - 1 ? ' latest' : '');
    btn.textContent = word;
    btn.title = `Speak "${word}"`;
    btn.addEventListener('click', () => {
      audioEng.ensure();
      injectWave(2, 2, 95);
      logSerial(`XENOLITH SPEAK | word=${word}`);
      speakModulated(word, state.light < 25);
    });
    vocabListEl.appendChild(btn);
  });
}

function updateModeUI() {
  const name = MODE_NAMES[state.mode];
  modeBadgeEl.textContent = name;
  modeBadgeEl.className = 'mode-badge mode-' + name.toLowerCase();
  modeHintEl.innerHTML = MODE_HINTS[state.mode];
}

// --- Actions (Buttons & Gestures) ---
function pressButtonA() {
  audioEng.ensure();
  injectWave(1, 2, 95);
  injectWave(3, 2, 95);
  const w1 = state.vocab[state.vocab.length - 1];
  const w2 = state.vocab.length > 1 ? state.vocab[state.vocab.length - 2] : w1;
  const bp = clamp(72 - Math.trunc(state.ay / 22) + Math.trunc(state.mag / 6), 48, 102);
  const step = clamp(4 + Math.trunc(Math.abs(state.ax) / 250), 3, 12);
  const song = `#${bp}${w1} #${clamp(bp + step, 45, 112)}${w2}`;
  const dur = audioEng.speakSam(song, { pitch: bp, speed: 78, mouth: 135, throat: 135, sing: true });
  state.micMuteUntil = performance.now() + dur + 350;
  flashSpeechPill(song, dur);
  logSerial(`XENOLITH SING | song=${song}`);
}

function pressButtonB() {
  audioEng.ensure();
  state.mode = (state.mode + 1) % 3;
  updateModeUI();
  audioEng.playFx(330 + state.mode * 150, 660 + state.mode * 150, 180, { v0: 170, wave: 'triangle' });
  logSerial(`XENOLITH MODE | mode=${MODE_NAMES[state.mode]}`);
  queueScrollText(MODE_NAMES[state.mode]);
  clearWave();
  injectWave(2, 2, 100);
  state.lastCell = [-1, -1];
}

function touchGoldLogo() {
  audioEng.ensure();
  audioEng.playFx(190, 310, 220, { v0: 170, v1: 20, wave: 'sine', fx: 'vibrato' });
  const cnt = Math.min(3, state.vocab.length);
  const offset = Math.floor(performance.now() / 100) % state.vocab.length;
  const chosen = [];
  for (let i = 0; i < cnt; i++) {
    chosen.push(state.vocab[(offset + i * 2) % state.vocab.length]);
  }
  const poem = chosen.join(' ');
  injectWave(2, 2, 110);
  logSerial(`XENOLITH POEM | phrase=${poem}`);
  speakModulated(poem, state.light < 25);
}

function triggerShake() {
  audioEng.ensure();
  const w1 = state.vocab[randInt(0, state.vocab.length - 1)];
  const w2 = state.vocab[randInt(0, state.vocab.length - 1)];
  const hybrid = buildWord(2, (w1.length + w2.length) * 18 + 60, 450, state.ax, state.ay, state.mag + 25, state.light);
  evolveVocab(hybrid);
  for (let i = 0; i < 4; i++) injectWave(randInt(0, 4), randInt(0, 4), 85);
  audioEng.playFx(400, 1400, 240, { v0: 190, wave: 'triangle', fx: 'warble' });
  logSerial(`XENOLITH BREED | word=${hybrid} | vocab=${state.vocab.length}`);
  speakModulated(hybrid, state.light < 25);
}

function triggerRebirth() {
  audioEng.ensure();
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
  state.vocab = [...SEED_VOCAB];
  saveVocab();
  clearWave();
  injectWave(2, 2, 120);
  audioEng.playFx(220, 1240, 420, { v0: 200, wave: 'triangle', fx: 'vibrato' });
  logSerial(`XENOLITH REBIRTH | vocab=${state.vocab.length}`);
}

// --- Wiring UI Events ---
document.getElementById('btn-a').addEventListener('click', pressButtonA);
document.getElementById('btn-b').addEventListener('click', pressButtonB);
document.getElementById('btn-logo').addEventListener('click', touchGoldLogo);
document.getElementById('btn-ab').addEventListener('click', triggerRebirth);
document.getElementById('btn-shake').addEventListener('click', triggerShake);

document.getElementById('btn-clap').addEventListener('click', () => {
  audioEng.ensure();
  triggerSimulatedSound(148, 1, 180);
});
document.getElementById('btn-speak').addEventListener('click', () => {
  audioEng.ensure();
  triggerSimulatedSound(185, 3, 920);
});
document.getElementById('btn-hum').addEventListener('click', () => {
  audioEng.ensure();
  triggerSimulatedSound(96, 1, 1100);
});

document.getElementById('btn-clear-log').addEventListener('click', () => {
  serialLogEl.textContent = '';
});

const audioBtn = document.getElementById('btn-audio');
audioBtn.addEventListener('click', () => {
  audioEng.enabled = !audioEng.enabled;
  audioBtn.textContent = audioEng.enabled ? 'Audio: ON' : 'Audio: MUTED';
  audioBtn.setAttribute('aria-pressed', String(audioEng.enabled));
  if (audioEng.enabled) audioEng.ensure();
});

// Interactive 5x5 LED wave painting
let ledPointerDown = false;
function splashLedFromEvent(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (el && el.classList.contains('led')) {
    const x = parseInt(el.dataset.x, 10);
    const y = parseInt(el.dataset.y, 10);
    injectWave(x, y, 75);
    if (state.mode === 1) {
      audioEng.ensure();
      const f = HARP_NOTES[y][x];
      audioEng.playFx(f, f + state.mag / 2, 180, { v0: 130, wave: 'sine' });
    }
  }
}
ledMatrixEl.addEventListener('pointerdown', (e) => {
  audioEng.ensure();
  ledPointerDown = true;
  splashLedFromEvent(e);
});
window.addEventListener('pointermove', (e) => {
  if (ledPointerDown) splashLedFromEvent(e);
});
window.addEventListener('pointerup', () => { ledPointerDown = false; });

// 2D Tilt Pad
const tiltPad = document.getElementById('tilt-pad');
const tiltPuck = document.getElementById('tilt-puck');
let tiltDragging = false;

function setTiltFromPointer(e) {
  const rect = tiltPad.getBoundingClientRect();
  const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
  const ny = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
  state.ax = Math.round(nx * 1000);
  state.ay = Math.round(ny * 1000);
  tiltPuck.style.left = `${(nx * 0.5 + 0.5) * 100}%`;
  tiltPuck.style.top = `${(ny * 0.5 + 0.5) * 100}%`;
}

tiltPad.addEventListener('pointerdown', (e) => {
  audioEng.ensure();
  tiltDragging = true;
  tiltPad.setPointerCapture(e.pointerId);
  setTiltFromPointer(e);
});
tiltPad.addEventListener('pointermove', (e) => {
  if (tiltDragging) setTiltFromPointer(e);
});
tiltPad.addEventListener('pointerup', () => { tiltDragging = false; });

document.getElementById('btn-level').addEventListener('click', () => {
  state.ax = 0;
  state.ay = 0;
  tiltPuck.style.left = '50%';
  tiltPuck.style.top = '50%';
});

const flipBtn = document.getElementById('btn-flip');
flipBtn.addEventListener('click', () => {
  audioEng.ensure();
  state.flipped = !state.flipped;
  state.az = state.flipped ? 950 : -1000;
  state.invSince = 0;
  flipBtn.setAttribute('aria-pressed', String(state.flipped));
  flipBtn.textContent = state.flipped ? 'Upside-Down (ON)' : 'Flip Upside-Down';
});

// Sliders + hold buttons
const magSlider = document.getElementById('slider-mag');
const magVal = document.getElementById('val-mag');
function syncMag(val) {
  state.mag = clamp(parseInt(val, 10) || 0, 0, 100);
  magSlider.value = String(state.mag);
  magVal.textContent = `${state.mag} µT`;
  magAuraEl.style.opacity = String(clamp(state.mag / 90, 0, 0.95));
}
magSlider.addEventListener('input', (e) => syncMag(e.target.value));

const magHoldBtn = document.getElementById('btn-magnet');
magHoldBtn.addEventListener('pointerdown', () => { audioEng.ensure(); syncMag(78); });
magHoldBtn.addEventListener('pointerup', () => syncMag(0));
magHoldBtn.addEventListener('pointerleave', () => { if (state.mag === 78) syncMag(0); });

const lightSlider = document.getElementById('slider-light');
const lightVal = document.getElementById('val-light');
function syncLight(val) {
  state.light = clamp(parseInt(val, 10) || 0, 0, 255);
  lightSlider.value = String(state.light);
  lightVal.textContent = String(state.light);
  const darkness = clamp((200 - state.light) / 240, 0, 0.72);
  shadowVeilEl.style.background = `rgba(4, 6, 10, ${darkness.toFixed(2)})`;
}
lightSlider.addEventListener('input', (e) => syncLight(e.target.value));

const shadowBtn = document.getElementById('btn-shadow');
shadowBtn.addEventListener('pointerdown', () => { audioEng.ensure(); syncLight(5); });
shadowBtn.addEventListener('pointerup', () => syncLight(120));
shadowBtn.addEventListener('pointerleave', () => { if (state.light === 5) syncLight(120); });

const tempSlider = document.getElementById('slider-temp');
const tempVal = document.getElementById('val-temp');
tempSlider.addEventListener('input', (e) => {
  state.tempC = parseInt(e.target.value, 10) || 26;
  tempVal.textContent = `${state.tempC} °C`;
});

// Optional Live Browser Microphone
const micBtn = document.getElementById('btn-mic');
micBtn.addEventListener('click', async () => {
  audioEng.ensure();
  if (state.liveMicActive) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    logSerial('MIC INFO: Browser microphone API unavailable; use Tap/Speak/Hum triggers.');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = audioEng.ensure() || new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    state.liveAnalyser = analyser;
    state.liveData = new Uint8Array(analyser.fftSize);
    state.liveMicActive = true;
    micBtn.textContent = 'Live Mic: ON';
    micBtn.classList.add('active');
    logSerial('XENOLITH MIC | Browser live microphone enabled');
  } catch (err) {
    logSerial(`MIC INFO: ${err.message || 'Permission denied'}; use Tap/Speak/Hum triggers.`);
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'a') pressButtonA();
  else if (k === 'b') pressButtonB();
  else if (k === 'l') touchGoldLogo();
  else if (k === 's') triggerShake();
  else if (k === 'r') triggerRebirth();
  else if (e.code === 'Space') {
    e.preventDefault();
    audioEng.ensure();
    triggerSimulatedSound(180, 2, 720);
  }
});

// --- Main 35ms Hardware Loop ---
function renderSeism(micRel, jerk, mag, lshift, tempC, now) {
  const rows = [
    clamp(Math.trunc(micRel / 18), 0, 5),
    clamp(Math.trunc(jerk / 95), 0, 5),
    clamp(Math.trunc(mag / 12), 0, 5),
    clamp(Math.trunc(lshift / 14), 0, 5),
  ];
  for (let y = 0; y < 4; y++) {
    const lit = rows[y];
    for (let x = 0; x < 5; x++) {
      setLed(x, y, x < lit ? 8 : (x === 0 ? 1 : 0));
    }
  }
  const ph = Math.trunc(now / 140) % 8;
  const pulse = ph < 5 ? ph : 8 - ph;
  const tb = clamp(Math.trunc((tempC - 15) / 3), 2, 9);
  for (let x = 0; x < 5; x++) setLed(x, 4, x === pulse ? tb : 1);
}

function tick() {
  const now = performance.now();
  const jerk = Math.abs(state.ax - state.pax) + Math.abs(state.ay - state.pay) + Math.abs(state.az - state.paz);
  state.pax = state.ax;
  state.pay = state.ay;
  state.paz = state.az;

  if (state.liveMicActive && state.liveAnalyser) {
    state.liveAnalyser.getByteTimeDomainData(state.liveData);
    let sumSq = 0;
    for (let i = 0; i < state.liveData.length; i++) {
      const v = (state.liveData[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / state.liveData.length);
    state.micLive = clamp(Math.round(rms * 520), 0, 255);
  }

  const mic = Math.max(state.micVirtual, state.micLive);
  if (now > state.micMuteUntil && mic < state.noiseFloor + 18) {
    state.noiseFloor = Math.trunc((state.noiseFloor * 15 + mic) / 16);
  }
  micLedEl.classList.toggle('on', mic > state.noiseFloor + 20);
  micMeterEl.style.width = `${clamp((mic / 220) * 100, 0, 100)}%`;
  sensorSummaryEl.textContent = `ax:${state.ax} ay:${state.ay} mag:${state.mag}µT`;

  // If scrolling mode name across matrix, render next frame
  if (state.scrollFrames.length > 0) {
    const f = state.scrollFrames.shift();
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) setLed(x, y, f[y * 5 + x]);
    }
    return;
  }

  // Live microphone capture in MIMIC mode
  if (state.mode === 0 && state.liveMicActive && now > state.micMuteUntil) {
    if (!state.capture && state.micLive > state.noiseFloor + 28) {
      state.capture = { start: now, lastLoud: now, peak: state.micLive, bursts: 1, inBurst: true };
    } else if (state.capture) {
      const c = state.capture;
      if (state.micLive > c.peak) c.peak = state.micLive;
      if (state.micLive > state.noiseFloor + 24) {
        c.lastLoud = now;
        if (!c.inBurst) { c.bursts += 1; c.inBurst = true; }
        injectWave(randInt(1, 3), randInt(1, 3), clamp(Math.trunc(state.micLive / 3), 25, 95));
      } else if (state.micLive < state.noiseFloor + 12) {
        c.inBurst = false;
      }
      if (now - c.start > 2200 || now - c.lastLoud > 320) {
        const dur = Math.round(now - c.start);
        const word = buildWord(c.bursts, c.peak, dur, state.ax, state.ay, state.mag, state.light);
        evolveVocab(word);
        const phrase = (state.vocab.length >= 3 && dur > 550)
          ? `${word} ${state.vocab[randInt(0, state.vocab.length - 2)]}`
          : word;
        logSerial(`XENOLITH MIMIC | word=${phrase} | peak=${c.peak} | bursts=${c.bursts} | mag=${state.mag} | light=${state.light} | vocab=${state.vocab.length}`);
        speakModulated(phrase, state.light < 22);
        injectWave(2, 2, 100);
        state.capture = null;
      }
    }
  }

  if (state.mode === 0) {
    if (state.az > 750) {
      if (state.invSince === 0) state.invSince = now;
      else if (now - state.invSince > 850) {
        clearWave();
        injectWave(0, 0, -90);
        injectWave(4, 4, -90);
        audioEng.playFx(720, 180, 320, { v0: 180, wave: 'sawtooth', fx: 'warble' });
        speakModulated(state.vocab[0], false);
        state.invSince = now + 2500;
      }
    } else {
      state.invSince = 0;
    }

    if (state.light < 15) {
      if (state.darkSince === 0) state.darkSince = now;
      if (now - state.darkSince > 5000 && now - state.lastDream > 12000 && now > state.micMuteUntil) {
        state.lastDream = now;
        const dw = state.vocab[randInt(0, state.vocab.length - 1)];
        injectWave(2, 2, 65);
        logSerial(`XENOLITH DREAM | word=${dw}`);
        speakModulated(dw, true);
      }
    } else {
      state.darkSince = 0;
    }

    if (now - state.lastDrop > (state.mag < 25 ? 1400 : 750)) {
      state.lastDrop = now;
      injectWave(randInt(0, 4), randInt(0, 4), 55 + Math.min(state.mag, 45));
    }
    stepWave(state.ax, state.ay);
    renderWave();
  } else if (state.mode === 1) {
    const hx = clamp(Math.trunc(((state.ax + 700) * 5) / 1400), 0, 4);
    const hy = clamp(Math.trunc(((state.ay + 700) * 5) / 1400), 0, 4);
    if ((hx !== state.lastCell[0] || hy !== state.lastCell[1]) && now - state.lastHarpMs > 90) {
      state.lastCell = [hx, hy];
      state.lastHarpMs = now;
      const freq = HARP_NOTES[hy][hx];
      const wave = state.mag >= 65 ? 'sawtooth' : state.mag >= 25 ? 'triangle' : 'sine';
      const fx = state.mag >= 65 ? 'warble' : state.mag >= 25 ? 'vibrato' : 'none';
      audioEng.playFx(freq, freq + Math.trunc(state.mag / 2), clamp(420 - state.light, 150, 420), {
        v0: clamp(70 + state.light, 60, 235),
        wave,
        fx,
      });
      injectWave(hx, hy, 95);
    }
    stepWave(state.ax, state.ay);
    renderWave(hx, hy);
  } else {
    const lshift = Math.abs(state.light - state.light0);
    renderSeism(Math.max(0, mic - state.noiseFloor), jerk, state.mag, lshift, state.tempC, now);
    if (now - state.lastSeism > 2500 && now > state.micMuteUntil) {
      let ev = null;
      let val = 0;
      if (state.mag > 45) {
        ev = 'MAG'; val = state.mag;
        audioEng.playFx(620, 930, 180, { v0: 160, wave: 'triangle', fx: 'warble' });
        audioEng.speakSam('ZAAVAAR', { pitch: 78, speed: 75 });
      } else if (jerk > 550) {
        ev = 'TREMOR'; val = jerk;
        audioEng.playFx(180, 95, 220, { v0: 190, wave: 'noise' });
        audioEng.speakSam('KRUWM', { pitch: 42, speed: 70 });
      } else if (lshift > 45) {
        ev = 'LIGHT'; val = lshift;
        audioEng.playFx(440, 660, 180, { v0: 140, wave: 'sine' });
        audioEng.speakSam('LIYOH', { pitch: 86, speed: 68 });
      }
      if (ev) {
        state.lastSeism = now;
        logSerial(`XENOLITH SEISM | event=${ev} | val=${val}`);
      }
    }
  }
}

// --- WebUSB Direct Flash & Live Hardware Serial ---
const flashBtn = document.getElementById('btn-flash');
const hwSerialBtn = document.getElementById('btn-hw-serial');
const flashBannerEl = document.getElementById('flash-banner');
const flashStatusEl = document.getElementById('flash-status');
const flashProgressEl = document.getElementById('flash-progress-fill');

let usbConn = null;
let cachedHexText = null;
let serialLineBuf = '';
let isFlashing = false;

function showFlashBanner(msg, pct = 0, isError = false) {
  flashBannerEl.classList.remove('hidden');
  flashBannerEl.classList.toggle('error', isError);
  flashStatusEl.textContent = msg;
  flashProgressEl.style.width = `${clamp(pct, 0, 100)}%`;
}

document.getElementById('btn-flash-dismiss').addEventListener('click', () => {
  flashBannerEl.classList.add('hidden');
});

function updateHwButton(status) {
  if (status === ConnectionStatus.Connected) {
    hwSerialBtn.textContent = 'Hardware Connected (Disconnect)';
    hwSerialBtn.classList.add('btn-hw-connected');
  } else if (status === ConnectionStatus.Connecting) {
    hwSerialBtn.textContent = 'Connecting...';
    hwSerialBtn.classList.remove('btn-hw-connected');
  } else if (status === ConnectionStatus.Paused) {
    hwSerialBtn.textContent = 'Hardware Paused';
    hwSerialBtn.classList.remove('btn-hw-connected');
  } else {
    hwSerialBtn.textContent = 'Connect micro:bit';
    hwSerialBtn.classList.remove('btn-hw-connected');
  }
}

function ensureUsbConnection() {
  if (typeof navigator === 'undefined' || !('usb' in navigator)) {
    return null;
  }
  if (usbConn) return usbConn;
  usbConn = createUSBConnection({ pauseOnHidden: true });
  usbConn.initialize().catch(() => {});

  usbConn.addEventListener('status', ({ status }) => {
    updateHwButton(status);
  });

  usbConn.addEventListener('serialdata', ({ data }) => {
    serialLineBuf += data;
    const parts = serialLineBuf.split(/\r?\n/);
    serialLineBuf = parts.pop() || '';
    for (const line of parts) {
      const clean = line.replace(/\r/g, '').trimEnd();
      if (clean) logSerial(`[HW] ${clean}`);
    }
  });

  usbConn.addEventListener('serialreset', () => {
    if (serialLineBuf.trim()) {
      logSerial(`[HW] ${serialLineBuf.trim()}`);
      serialLineBuf = '';
    }
    logSerial('[HW] --- serial session reset ---');
  });

  usbConn.addEventListener('backgrounderror', ({ error }) => {
    logSerial(`[HW ERR] ${error?.message || 'USB connection error'}`);
  });

  return usbConn;
}

function formatUsbError(err) {
  if (err instanceof FlashDataError) return err.message;
  if (err instanceof DeviceError) {
    if (err.code === 'no-device-selected') return 'Selection cancelled — no micro:bit chosen.';
    if (err.code === 'device-in-use') {
      return 'micro:bit USB interface is busy in another tab or app (close MakeCode, Python Editor, or serial monitor and retry).';
    }
    if (err.code === 'firmware-update-required') {
      return 'micro:bit DAPLink firmware needs an update before WebUSB can flash it. Use "Download .hex" meanwhile.';
    }
    if (err.code === 'unsupported') {
      return 'WebUSB is not supported in this browser. Use Chrome, Edge, or Opera, or click "Download .hex".';
    }
    return err.message || `USB error (${err.code})`;
  }
  return err?.message || String(err);
}

async function fetchXenolithHex() {
  if (cachedHexText) return cachedHexText;
  const res = await fetch('xenolith-v2.hex');
  if (!res.ok) throw new Error(`Failed to load xenolith-v2.hex (HTTP ${res.status})`);
  cachedHexText = await res.text();
  return cachedHexText;
}

function onFlashProgress(stage, progress) {
  if (stage === ProgressStage.Initializing || stage === ProgressStage.FindingDevice) {
    showFlashBanner('Selecting BBC micro:bit over WebUSB...', 10, false);
  } else if (stage === ProgressStage.Connecting) {
    showFlashBanner('Connecting to DAPLink interface...', 20, false);
  } else if (stage === ProgressStage.PartialFlashing || stage === ProgressStage.FullFlashing) {
    const p = typeof progress === 'number' ? Math.round(20 + progress * 80) : 25;
    const label = stage === ProgressStage.PartialFlashing ? 'Partial flashing' : 'Full flashing';
    showFlashBanner(`${label} XENOLITH to micro:bit V2... ${p}%`, p, false);
  }
}

flashBtn.addEventListener('click', async () => {
  if (isFlashing) return;
  const usb = ensureUsbConnection();
  if (!usb) {
    showFlashBanner('WebUSB requires Chrome, Edge, or Opera over HTTPS. Use "Download .hex" in this browser.', 0, true);
    logSerial('WEBUSB INFO: Navigator WebUSB unavailable; use Download .hex.');
    return;
  }

  isFlashing = true;
  flashBtn.disabled = true;
  try {
    showFlashBanner('Preparing XENOLITH firmware image...', 5, false);
    const hexPromise = fetchXenolithHex();

    if (usb.status !== ConnectionStatus.Connected) {
      await usb.connect({ progress: onFlashProgress });
    }

    const ver = usb.getBoardVersion();
    if (ver !== 'V2') {
      throw new FlashDataError(`Detected micro:bit ${ver} — XENOLITH requires a micro:bit V2 (speaker, mic, touch logo).`);
    }

    const dataSource = async (boardVersion) => {
      if (boardVersion !== 'V2') {
        throw new FlashDataError(`Detected micro:bit ${boardVersion} — XENOLITH requires a micro:bit V2.`);
      }
      return await hexPromise;
    };

    await usb.flash(dataSource, { partial: true, progress: onFlashProgress });
    showFlashBanner('Flashed XENOLITH to micro:bit V2! Live hardware serial is streaming below.', 100, false);
    logSerial('WEBUSB | Flashed xenolith-v2.hex cleanly — listening on hardware serial...');
  } catch (err) {
    const isCancel = err instanceof DeviceError && err.code === 'no-device-selected';
    const msg = formatUsbError(err);
    showFlashBanner(msg, 0, !isCancel);
    logSerial(`WEBUSB ${isCancel ? 'INFO' : 'ERR'} | ${msg}`);
  } finally {
    isFlashing = false;
    flashBtn.disabled = false;
  }
});

hwSerialBtn.addEventListener('click', async () => {
  const usb = ensureUsbConnection();
  if (!usb) {
    showFlashBanner('WebUSB requires Chrome, Edge, or Opera over HTTPS.', 0, true);
    return;
  }
  try {
    if (usb.status === ConnectionStatus.Connected || usb.status === ConnectionStatus.Paused) {
      await usb.disconnect();
      logSerial('[HW] Disconnected from micro:bit.');
      showFlashBanner('Disconnected from micro:bit.', 0, false);
    } else {
      showFlashBanner('Connecting to micro:bit serial via WebUSB...', 25, false);
      await usb.connect();
      const ver = usb.getBoardVersion();
      showFlashBanner(`Connected to micro:bit ${ver} — streaming live serial below.`, 100, false);
      logSerial(`[HW] Connected to micro:bit ${ver} — streaming serial output...`);
    }
  } catch (err) {
    const isCancel = err instanceof DeviceError && err.code === 'no-device-selected';
    const msg = formatUsbError(err);
    showFlashBanner(msg, 0, !isCancel);
    logSerial(`[HW] ${msg}`);
  }
});

// Boot
renderVocab();
updateModeUI();
injectWave(2, 2, 110);
logSerial(`XENOLITH READY | mode=MIMIC | temp=${state.tempC} | light0=${state.light0} | noise0=${state.noiseFloor} | vocab=${state.vocab.length}`);
setInterval(tick, 35);

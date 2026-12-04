// Piece move sounds. Pick a set in the header's Sound menu.
// - Synthesized sets (no files): a piece hitting a board, modelled as a short contact noise exciting a few
//   damped resonances, then low-passed. Each sound is rendered once and replayed with a tiny pitch variation.
// - Lichess sets (AGPLv3+, by Enigmahack): MP3s in /assets/sounds/<set>/ (see src/assets/sounds/COPYING.md).

const KEY = 'chess-sound';

// modes: [frequency Hz, Q (higher rings longer), gain]
const SYNTH = {
  wood: {
    name: 'Soft wood',
    move: { modes: [[210, 9, 1], [470, 11, 0.7], [880, 12, 0.35], [1500, 10, 0.15]], lp: 2400, contact: 0.003, grit: 0.12 },
    capture: { modes: [[180, 9, 1], [420, 10, 0.8], [800, 12, 0.45], [1350, 10, 0.25]], lp: 3000, contact: 0.004, grit: 0.2 },
  },
  felt: {
    name: 'Felt',
    move: { modes: [[150, 6, 1], [330, 7, 0.5], [620, 6, 0.15]], lp: 1100, contact: 0.006, grit: 0.05 },
    capture: { modes: [[130, 6, 1], [300, 7, 0.6], [560, 6, 0.25]], lp: 1400, contact: 0.007, grit: 0.08 },
  },
  block: {
    name: 'Wood block',
    move: { modes: [[620, 22, 1], [1240, 18, 0.35], [2050, 14, 0.15]], lp: 4500, contact: 0.002, grit: 0.1 },
    capture: { modes: [[540, 20, 1], [1150, 18, 0.5], [1900, 14, 0.25]], lp: 5000, contact: 0.002, grit: 0.18 },
  },
  stone: {
    name: 'Stone',
    move: { modes: [[900, 30, 0.8], [2150, 34, 0.5], [3400, 30, 0.3], [300, 8, 0.6]], lp: 6000, contact: 0.0015, grit: 0.15 },
    capture: { modes: [[820, 30, 0.8], [1980, 34, 0.6], [3200, 30, 0.35], [260, 8, 0.7]], lp: 6500, contact: 0.0015, grit: 0.25 },
  },
};
const FILES = { piano: 'Lichess piano', nes: 'Lichess NES', sfx: 'Lichess SFX', futuristic: 'Lichess futuristic' };

export const SOUND_SETS = [
  ['off', 'Off'],
  ...Object.entries(SYNTH).map(([k, v]) => [k, v.name]),
  ...Object.entries(FILES),
];

function load() {
  const raw = localStorage.getItem(KEY);
  if (raw === 'off') return { set: 'off', volume: 0.7 };
  try { const s = JSON.parse(raw); if (s && SOUND_SETS.some(([k]) => k === s.set)) return { set: s.set, volume: Math.min(1, Math.max(0, +s.volume || 0)) }; } catch { /* default */ }
  return { set: 'wood', volume: 0.7 };
}
export const sound = load();
export function saveSound() { localStorage.setItem(KEY, JSON.stringify(sound)); prepare(); }

let ctx = null;
const buffers = new Map();   // `${set}/${kind}` -> AudioBuffer | Promise

// Browsers only start audio after a user gesture; unlock on the first click or key press.
function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    prepare();
  }
  if (ctx.state === 'suspended') ctx.resume();
}
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, unlock, { capture: true });

// Load or render the current set's two sounds ahead of time.
function prepare() {
  if (!ctx || sound.set === 'off') return;
  for (const kind of ['move', 'capture']) getBuffer(sound.set, kind);
}

function getBuffer(set, kind) {
  const key = `${set}/${kind}`;
  if (!buffers.has(key)) {
    const p = (SYNTH[set] ? render(SYNTH[set][kind], kind === 'capture') : fetchSound(set, kind))
      .then((b) => { buffers.set(key, b); return b; })
      .catch((e) => { console.warn('sound', key, e); buffers.delete(key); return null; });
    buffers.set(key, p);
  }
  return buffers.get(key);
}

async function fetchSound(set, kind) {
  const res = await fetch(`/assets/sounds/${set}/${kind === 'capture' ? 'Capture' : 'Move'}.mp3`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.arrayBuffer();
  return new Promise((ok, fail) => ctx.decodeAudioData(data, ok, fail));
}

// Render one impact (two for a capture: the piece lands, then knocks the taken piece) to a buffer.
async function render(p, capture) {
  const rate = ctx.sampleRate;
  const len = Math.ceil(rate * 0.35);
  const off = new OfflineAudioContext(1, len, rate);
  const out = off.createBiquadFilter();
  out.type = 'lowpass'; out.frequency.value = p.lp; out.Q.value = 0.5;
  out.connect(off.destination);
  hit(off, out, p, 0, 1);
  if (capture) hit(off, out, { ...p, modes: p.modes.map(([f, q, g]) => [f * 1.18, q * 0.8, g]) }, 0.028, 0.45);
  const buf = await off.startRendering();
  // normalize so every set plays at a similar loudness
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const k = peak ? (capture ? 0.62 : 0.5) / peak : 1;
  for (let i = 0; i < d.length; i++) d[i] *= k;
  return buf;
}

function hit(off, out, p, at, level) {
  const n = Math.ceil(off.sampleRate * (p.contact + 0.01));
  const nb = off.createBuffer(1, n, off.sampleRate);
  const d = nb.getChannelData(0);
  const contact = off.sampleRate * p.contact;
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / contact);
  const mk = () => { const s = off.createBufferSource(); s.buffer = nb; s.start(at); return s; };
  for (const [f, q, g] of p.modes) {
    const bp = off.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    const gn = off.createGain(); gn.gain.value = g * level * q;   // Q scales the gain back up
    mk().connect(bp).connect(gn).connect(out);
  }
  const grit = off.createGain(); grit.gain.value = p.grit * level;   // the dry "contact" texture
  mk().connect(grit).connect(out);
}

function playBuffer(set, kind, at = 0) {
  const b = buffers.get(`${set}/${kind}`);
  if (!b || b instanceof Promise) { getBuffer(set, kind); return; }
  const src = ctx.createBufferSource();
  src.buffer = b;
  if (SYNTH[set]) src.playbackRate.value = 0.96 + Math.random() * 0.08;   // no two clicks identical
  const g = ctx.createGain(); g.gain.value = sound.volume;
  src.connect(g).connect(ctx.destination);
  src.start(ctx.currentTime + 0.005 + at);
}

export function playMoveSound(kind) {
  if (sound.set === 'off' || !ctx || ctx.state !== 'running') return;
  if (kind === 'castle') {
    playBuffer(sound.set, 'move');
    if (SYNTH[sound.set]) playBuffer(sound.set, 'move', 0.1);   // king then rook
  } else {
    playBuffer(sound.set, kind === 'capture' ? 'capture' : 'move');
  }
}

// Wrap an Effects instance so each move's events (move, capture, castle, ...) produce one sound.
// A move's events arrive synchronously, so collect them and decide in a microtask.
export function withMoveSounds(fx) {
  const play = fx.play.bind(fx);
  let pending = null;
  fx.play = (ev) => {
    if (['move', 'capture', 'castle'].includes(ev.type)) {
      if (!pending) {
        pending = new Set();
        queueMicrotask(() => {
          const k = pending.has('castle') ? 'castle' : pending.has('capture') ? 'capture' : 'move';
          pending = null;
          playMoveSound(k);
        });
      }
      pending.add(ev.type);
    }
    return play(ev);
  };
  return fx;
}

// Preview a sound from the settings menu (waits for it to load the first time).
export async function preview(kind) {
  unlock();
  if (sound.set === 'off' || !ctx) return;
  await getBuffer(sound.set, kind === 'castle' ? 'move' : kind);
  playMoveSound(kind);
}

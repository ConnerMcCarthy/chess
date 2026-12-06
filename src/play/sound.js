// Piece move sounds. Pick a set in the header's Sound menu.
// Every set is synthesized (no files): a piece landing on a board, modelled as a short contact noise exciting a
// few damped resonances, then low-passed. All are kept muted and soft, in the style of Felt: low resonances,
// low Q (short, no ringing), a gentle low-pass and little contact grit. Each sound is rendered once and replayed
// with a tiny pitch variation.

import { renderFx, IN_USE } from './fx-sounds.js';

const KEY = 'chess-sound';

// modes: [frequency Hz, Q (higher rings longer), gain]
export const SYNTH = {
  felt: {
    name: 'Felt',
    move: { modes: [[150, 6, 1], [330, 7, 0.5], [620, 6, 0.15]], lp: 1100, contact: 0.006, grit: 0.05 },
    capture: { modes: [[130, 6, 1], [300, 7, 0.6], [560, 6, 0.25]], lp: 1400, contact: 0.007, grit: 0.08 },
  },
  velvet: {
    // deeper and softer than felt
    name: 'Velvet',
    move: { modes: [[120, 5, 1], [260, 6, 0.45], [500, 5, 0.12]], lp: 900, contact: 0.008, grit: 0.03 },
    capture: { modes: [[105, 5, 1], [240, 6, 0.55], [450, 5, 0.2]], lp: 1100, contact: 0.009, grit: 0.05 },
  },
  cork: {
    // a touch brighter, short and dry
    name: 'Cork',
    move: { modes: [[240, 5, 1], [520, 6, 0.4], [980, 5, 0.12]], lp: 1600, contact: 0.004, grit: 0.06 },
    capture: { modes: [[210, 5, 1], [470, 6, 0.5], [900, 5, 0.15]], lp: 1400, contact: 0.005, grit: 0.06 },
  },
  leather: {
    // a low, short thud
    name: 'Leather',
    move: { modes: [[170, 4, 1], [380, 5, 0.35], [760, 4, 0.1]], lp: 1300, contact: 0.005, grit: 0.08 },
    capture: { modes: [[150, 4, 1], [350, 5, 0.45], [700, 4, 0.18]], lp: 1500, contact: 0.006, grit: 0.12 },
  },
  paddedWood: {
    // wood tones, heavily damped
    name: 'Padded wood',
    move: { modes: [[200, 7, 1], [450, 8, 0.45], [840, 8, 0.15]], lp: 1500, contact: 0.005, grit: 0.05 },
    capture: { modes: [[175, 7, 1], [410, 8, 0.55], [780, 8, 0.22]], lp: 1700, contact: 0.006, grit: 0.08 },
  },
};

export const SOUND_SETS = [['off', 'Off'], ...Object.entries(SYNTH).map(([k, v]) => [k, v.name])];

function load() {
  const raw = localStorage.getItem(KEY);
  if (raw === 'off') return { set: 'off', volume: 0.7 };
  try { const s = JSON.parse(raw); if (s && SOUND_SETS.some(([k]) => k === s.set)) return { set: s.set, volume: Math.min(1, Math.max(0, +s.volume || 0)) }; } catch { /* default */ }
  // Default Velvet. A saved set that no longer exists (the old wood, block, stone and Lichess sets) falls back to it.
  let volume = 0.7;
  try { const s = JSON.parse(raw); if (s && typeof s.volume === 'number') volume = Math.min(1, Math.max(0, s.volume)); } catch { /* none */ }
  return { set: 'velvet', volume };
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
// Start sound without waiting for a click: for the Stream setup page, where a browser on the server never gets one
// (it runs with autoplay allowed). Elsewhere the browser keeps it paused until the first click, as before.
export const startSound = unlock;

// Load or render the current set's two sounds ahead of time.
function prepare() {
  if (!ctx || sound.set === 'off') return;
  for (const id of Object.keys(IN_USE)) fxBuffer(id);
  for (const kind of ['move', 'capture']) getBuffer(sound.set, kind);
}

function getBuffer(set, kind) {
  const key = `${set}/${kind}`;
  if (!buffers.has(key)) {
    const p = render(SYNTH[set][kind], kind === 'capture')
      .then((b) => { buffers.set(key, b); return b; })
      .catch((e) => { console.warn('sound', key, e); buffers.delete(key); return null; });
    buffers.set(key, p);
  }
  return buffers.get(key);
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
  src.playbackRate.value = 0.96 + Math.random() * 0.08;   // no two clicks identical
  const g = ctx.createGain(); g.gain.value = sound.volume;
  src.connect(g).connect(ctx.destination);
  src.start(ctx.currentTime + 0.005 + at);
}

export function playMoveSound(kind) {
  if (sound.set === 'off' || !ctx || ctx.state !== 'running') return;
  if (kind === 'castle') {
    playBuffer(sound.set, 'move');
    playBuffer(sound.set, 'move', 0.1);   // king then rook
  } else {
    playBuffer(sound.set, kind === 'capture' ? 'capture' : 'move');
  }
}

// Effect sounds (fx-sounds.js IN_USE): rendered once each, after the first click.
const fxBufs = new Map();   // id -> AudioBuffer | Promise
function fxBuffer(id) {
  if (!fxBufs.has(id)) {
    const r = IN_USE[id];
    const make = r.file ? fetch(r.file).then((x) => x.arrayBuffer()).then((a) => ctx.decodeAudioData(a)) : renderFx(ctx.sampleRate, r);   // a recording, or synthesized
    fxBufs.set(id, make.then((b) => (fxBufs.set(id, b), b)).catch(() => { fxBufs.delete(id); return null; }));
  }
  return fxBufs.get(id);
}
export function playFx(id) {
  if (sound.set === 'off' || !ctx || ctx.state !== 'running' || !IN_USE[id]) return;
  const b = fxBuffer(id);
  const level = IN_USE[id].file ? IN_USE[id].level ?? 1 : 1;   // synthesized sounds have their level built in
  if (b instanceof Promise) { b.then((buf) => buf && playNow(buf, level)); return; }   // first time: play once it's ready
  playNow(b, level);
}
function playNow(buf, level = 1) {
  const src = ctx.createBufferSource(); src.buffer = buf;
  const g = ctx.createGain(); g.gain.value = sound.volume * level;
  src.connect(g).connect(ctx.destination);
  src.start();
}
// Which effect plays which sound.
// (Also: the shatter on time out, the swish for en passant, Fire roar for a queen sac, the pig grunt for pigs on
// the 7th and the sword for a check: see withMoveSounds.)
const FX_SOUND = { frozen: 'ice', stalemate: 'ice', doublecheck: 'laser', zugzwang: 'chains', octopus: 'bubbles', upset: 'thunder' };

// Wrap an Effects instance so each move's events (move, capture, castle, ...) produce one sound.
// A move's events arrive synchronously, so collect them and decide in a microtask.
export function withMoveSounds(fx) {
  fx.onSound = (kind) => { if (kind === 'shatter') playFx('shatter'); };
  const play = fx.play.bind(fx);
  let pending = null, checkPending = null;
  fx.play = (ev) => {
    if (FX_SOUND[ev.type]) playFx(FX_SOUND[ev.type]);
    if (ev.type === 'doubledRooks' && ev.line === 'seventh') playFx('pig');
    // Check: the sword, unless the same move is a double check (the laser zaps play instead).
    if (ev.type === 'check' || ev.type === 'doublecheck') {
      if (!checkPending) { checkPending = new Set(); queueMicrotask(() => { const c = checkPending; checkPending = null; if (c.has('check') && !c.has('doublecheck')) playFx('check'); }); }
      checkPending.add(ev.type);
    }
    if (ev.type === 'sacrifice' && ev.piece === 'q') playFx('queenSac');
    if (['move', 'capture', 'castle'].includes(ev.type)) {
      if (!pending) {
        pending = new Set();
        queueMicrotask(() => {
          const k = pending.has('castle') ? 'castle' : pending.has('capture') ? 'capture' : 'move';
          const ep = pending.has('enPassant');
          pending = null;
          if (ep) playFx('swish'); else playMoveSound(k);   // en passant: its own sound in place of the capture
        });
      }
      pending.add(ev.type);
      if (ev.type === 'capture' && ev.epSquare) pending.add('enPassant');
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

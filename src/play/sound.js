// Piece move sounds. Pick a set in the header's Sound menu.
// Every set is synthesized (no files): a piece landing on a board, modelled as a short contact noise exciting a
// few damped resonances, then low-passed. All are kept muted and soft, in the style of Felt: low resonances,
// low Q (short, no ringing), a gentle low-pass and little contact grit. Each sound is rendered once and replayed
// with a tiny pitch variation.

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
  if (!shatterBuf) shatterBuf = renderShatter().then((b) => (shatterBuf = b)).catch(() => (shatterBuf = null));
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

// Glass shattering, for the time-out hourglass: a sharp crack, then a spray of high, quickly fading tinkles.
// Rendered once (same for every sound set) and played whenever the effect calls for it.
let shatterBuf = null;
async function renderShatter() {
  const rate = ctx.sampleRate, len = Math.ceil(rate * 1.1);
  const off = new OfflineAudioContext(1, len, rate);
  const out = off.createGain(); out.gain.value = 1; out.connect(off.destination);
  const noise = (dur, decay) => {
    const n = Math.ceil(rate * dur), b = off.createBuffer(1, n, rate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (rate * decay));
    return b;
  };
  // The crack: a bright burst of noise.
  const crack = off.createBufferSource(); crack.buffer = noise(0.25, 0.04);
  const hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
  const cg = off.createGain(); cg.gain.value = 0.9;
  crack.connect(hp).connect(cg).connect(out); crack.start(0);
  // A low thump under it.
  const thump = off.createBufferSource(); thump.buffer = noise(0.15, 0.03);
  const lp = off.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
  const tg = off.createGain(); tg.gain.value = 1.4;
  thump.connect(lp).connect(tg).connect(out); thump.start(0);
  // Shards: short ringing pings at random high pitches, thinning out.
  for (let i = 0; i < 26; i++) {
    const at = 0.01 + Math.pow(Math.random(), 1.8) * 0.75;
    const src = off.createBufferSource(); src.buffer = noise(0.02, 0.003);
    const bp = off.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2500 + Math.random() * 5500; bp.Q.value = 25 + Math.random() * 30;
    const g = off.createGain(); g.gain.value = (0.6 + Math.random() * 0.8) * (1 - at) * 12;
    src.connect(bp).connect(g).connect(out); src.start(at);
  }
  const buf = await off.startRendering();
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak) for (let i = 0; i < d.length; i++) d[i] *= 0.6 / peak;
  return buf;
}
export function playShatter() {
  if (sound.set === 'off' || !ctx || ctx.state !== 'running') return;
  if (!shatterBuf) { shatterBuf = renderShatter().then((b) => (shatterBuf = b)).catch(() => (shatterBuf = null)); return; }
  if (shatterBuf instanceof Promise) return;
  const src = ctx.createBufferSource(); src.buffer = shatterBuf;
  const g = ctx.createGain(); g.gain.value = sound.volume;
  src.connect(g).connect(ctx.destination);
  src.start();
}

// Wrap an Effects instance so each move's events (move, capture, castle, ...) produce one sound.
// A move's events arrive synchronously, so collect them and decide in a microtask.
export function withMoveSounds(fx) {
  fx.onSound = (kind) => { if (kind === 'shatter') playShatter(); };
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

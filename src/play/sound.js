// Piece move sounds. Pick a set in the header's Sound menu.
// Every set is synthesized (no files): a piece landing on a board, modelled as a short contact noise exciting a
// few damped resonances, then low-passed. All are kept muted and soft, in the style of Felt: low resonances,
// low Q (short, no ringing), a gentle low-pass and little contact grit. Each sound is rendered once and replayed
// with a tiny pitch variation.

import { renderFx, smoothBuffer, IN_USE, SMOOTHING } from './fx-sounds.js';

// THE ROOOOK voice clip (a recording that isn't ours to publish): the private site only, at 20% with Roomy smoothing,
// and only when the bingo card allows it (cardOnce).
// The public build has neither this entry nor the file.
if (!__PUBLIC__) IN_USE.f3 = { name: 'Never play f3 (voice)', for: 'f2-f3 or f7-f6, when on the bingo card (once per card)', file: '/assets/voice/never-play-f3-1.mp3', level: 0.2 };
if (!__PUBLIC__) IN_USE.rook = { name: 'THE ROOOOK (voice)', for: 'Rook sac (with THE ROOOOK! banner)', file: '/assets/voice/the-rook.mp3', level: 0.2, smooth: 'roomy' };
import { SYNTH, renderImpact } from './impact.js';

const KEY = 'chess-sound';

export { SYNTH };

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
    const p = renderImpact(ctx.sampleRate, SYNTH[set][kind], kind === 'capture')
      .then((b) => { buffers.set(key, b); return b; })
      .catch((e) => { console.warn('sound', key, e); buffers.delete(key); return null; });
    buffers.set(key, p);
  }
  return buffers.get(key);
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
    const make = r.file   // a recording (through its smoothing), or synthesized
      ? fetch(r.file).then((x) => x.arrayBuffer()).then((a) => ctx.decodeAudioData(a)).then((b) => smoothBuffer(b, SMOOTHING[r.smooth]))
      : renderFx(ctx.sampleRate, r);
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
// Card-gated moments: THE ROOOOK clip plays only while the bingo card shows Sacrifice or The rooook, and Never play f3
// (sound and banner) only while it shows that square; each once per card. The card is the site's bingo card (bingo.js
// keeps it in localStorage under this key; same site, so readable here). No card: nothing.
const BINGO_STORE = 'chess-bingo-site-v1';
function cardOnce(tag, squares) {
  try {
    const order = JSON.parse(localStorage.getItem(BINGO_STORE))?.order;
    if (!Array.isArray(order) || !order.some((id) => squares.includes(id))) return false;
    const card = order.join(','), key = `chess-once-${tag}`;   // a new card deals a new order
    if (localStorage.getItem(key) === card) return false;
    localStorage.setItem(key, card);
    return true;
  } catch { return false; }
}

// Which effect plays which sound.
// (Also: the shatter on time out, the swish for en passant, Fire roar for a queen sac, the pig grunt for pigs on
// the 7th, the sword for a check and the trumpets for a promotion (the echo for an underpromotion): see withMoveSounds.)
const FX_SOUND = { frozen: 'ice', stalemate: 'ice', doublecheck: 'laser', zugzwang: 'chains', octopus: 'bubbles', upset: 'thunder', checkmate: 'checkmate' };

// Wrap an Effects instance so each move's events (move, capture, castle, ...) produce one sound.
// A move's events arrive synchronously, so collect them and decide in a microtask.
export function withMoveSounds(fx) {
  fx.onSound = (kind) => { if (kind === 'shatter') playFx('shatter'); };
  const play = fx.play.bind(fx);
  let pending = null, checkPending = null;
  fx.play = (ev) => {
    if (ev.type === 'fThree') {   // only with the square on the card, once per card; otherwise no banner either
      if (!cardOnce('fThree', ['fThree'])) return;
      if (!__PUBLIC__) playFx('f3');
    }
    if (FX_SOUND[ev.type]) playFx(FX_SOUND[ev.type]);
    if (ev.type === 'doubledRooks' && ev.line === 'seventh') playFx('pig');
    // Check: the sword, unless the same move is a double check (the laser zaps play instead).
    if (ev.type === 'check' || ev.type === 'doublecheck') {
      if (!checkPending) { checkPending = new Set(); queueMicrotask(() => { const c = checkPending; checkPending = null; if (c.has('check') && !c.has('doublecheck')) playFx('check'); }); }
      checkPending.add(ev.type);
    }
    if (ev.type === 'sacrifice' && ev.piece === 'q') playFx('queenSac');
    else if (ev.type === 'sacrifice' && (ev.exchange || ev.piece === 'r') && !__PUBLIC__ && cardOnce('rook', ['sacrifice', 'exchangeSac'])) playFx('rook');   // with THE ROOOOK! banner
    if (ev.type === 'promotion') playFx(ev.piece && ev.piece !== 'q' ? 'underpromotion' : 'promotion');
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

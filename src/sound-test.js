// The /sounds/ test page: the effect sounds in use on the site, then ideas (fx-sounds.js).
import { renderFx, smoothBuffer, IN_USE, CANDIDATES, SMOOTHING } from './play/fx-sounds.js';
import { SYNTH, CAPTURE, renderImpact } from './play/impact.js';

let ctx;
const files = {};
const audio = () => (ctx ||= new AudioContext());
async function play(recipe) {
  await audio().resume();
  const src = ctx.createBufferSource();
  const pick = document.getElementById('smooth').value;   // '' = each sound's own style, as on the site
  const smooth = SMOOTHING[pick || recipe.smooth] || SMOOTHING.none;
  src.buffer = recipe.file   // a recording, or made fresh each time (random parts vary)
    ? await smoothBuffer(await (files[recipe.file] ||= fetch(recipe.file).then((r) => r.arrayBuffer()).then((a) => ctx.decodeAudioData(a))), smooth)
    : await renderFx(ctx.sampleRate, recipe, smooth);
  const g = ctx.createGain(); g.gain.value = +document.getElementById('vol').value * (recipe.file ? recipe.level ?? 1 : 1);   // as on the site
  src.connect(g).connect(ctx.destination); src.start();
}
function list(el, items) {
  for (const s of items) {
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = '<div class="txt"><b></b><small></small></div><button>▶ Play</button>';
    row.querySelector('b').textContent = s.name;
    if (s.tier) row.querySelector('b').insertAdjacentHTML('beforeend', `<span class="tag ${s.tier}">${s.tier} · ${s.pct}</span>`);
    row.querySelector('small').textContent = (s.note || `Plays for: ${s.for}`) + (s.smooth ? ` · smoothing: ${SMOOTHING[s.smooth].name.split(':')[0]}` : '') + (s.credit ? ` · ${s.credit}` : '');
    row.querySelector('button').onclick = () => play(s);
    el.append(row);
  }
}
list(document.getElementById('inuse'), Object.values(IN_USE));
list(document.getElementById('ideas'), CANDIDATES);

const sel = document.getElementById('smooth');
sel.innerHTML = '<option value="">As on the site (each sound its own)</option>' + Object.entries(SMOOTHING).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');

// ---------- Velvet move sound, modulated ----------
// pitch: all resonances × pitch; q: ring (higher rings longer); lp: brightness; contact: how soft the touch is;
// grit: the dry tap; extra: added resonances.
const mod = (p, { pitch = 1, q = 1, lp = 1, contact = 1, grit = 1, extra = [] } = {}) => ({
  modes: [...p.modes.map(([f, qq, g]) => [f * pitch, qq * q, g]), ...extra],
  lp: p.lp * lp, contact: p.contact * contact, grit: p.grit * grit,
});
const MOVES = [
  ['Velvet (in use)', 'The move sound on the site now: the longer ring.', {}],
  ['Lower', 'All resonances at 80%: a deeper board.', { pitch: 0.8 }],
  ['Much lower', '65%: a heavy, thick board.', { pitch: 0.65 }],
  ['Higher', '120%: a lighter, smaller piece.', { pitch: 1.2 }],
  ['Softer', 'Darker and gentler: a felt-bottomed piece on cloth.', { lp: 0.65, grit: 0.3, contact: 1.5 }],
  ['Brighter', 'More top end and tap: closer to a wooden click.', { lp: 1.6, grit: 2 }],
  ['Even longer ring', 'Rings longer still after the piece lands.', { q: 1.5 }],
  ['Shorter ring (the old Velvet)', 'The move sound before the longer ring.', { q: 1 / 1.8 }],
  ['Heavier', 'Lower, with an extra deep thump underneath.', { pitch: 0.85, extra: [[70, 4, 0.8]] }],
  ['Woody', 'A bit higher and ringier, with a hollow wooden overtone.', { pitch: 1.1, q: 1.4, extra: [[1150, 8, 0.12]] }],
];
async function playImpact(p, capture, c) {
  await audio().resume();
  const src = ctx.createBufferSource(); src.buffer = await renderImpact(ctx.sampleRate, p, capture, c);
  const g = ctx.createGain(); g.gain.value = +document.getElementById('vol').value;
  src.connect(g).connect(ctx.destination); src.start();
}
const movesEl = document.getElementById('moves');
for (const [name, note, m] of MOVES) {
  const row = document.createElement('div'); row.className = 'row';
  row.innerHTML = '<div class="txt"><b></b><small></small></div><button>▶ Move</button><button class="alt">▶ Capture</button>';
  row.querySelector('b').textContent = name;
  row.querySelector('small').textContent = note;
  const [mv, cap] = row.querySelectorAll('button');
  mv.onclick = () => playImpact(mod(SYNTH.velvet.move, m), false);
  cap.onclick = () => playImpact(mod(SYNTH.velvet.capture, m), true);
  movesEl.append(row);
}

// ---------- Capture sound: the space between its two hits ----------
// gap: ms between the hits; first, second: loudness; pitch: the second hit against the first (<1 lower, heavier).
const CAPTURES = [
  ['Old (28 ms)', 'The capture before: the two hits nearly blur together.', { gap: 0.028, first: 1, second: 0.45, pitch: 1.18 }],
  ['50 ms', 'A little more space, same balance.', { gap: 0.05 }],
  ['70 ms', 'Two hits you can hear apart.', { gap: 0.07 }],
  ['90 ms', 'A clear cha … chunk.', { gap: 0.09 }],
  ['120 ms', 'Wide apart: almost two separate taps.', { gap: 0.12 }],
  ['Cha-CHUNK 60 ms', 'A light first touch, then a heavier, lower landing.', { gap: 0.06, first: 0.5, second: 1, pitch: 0.85 }],
  ['Cha-CHUNK 85 ms', 'The same, with more space.', { gap: 0.085, first: 0.5, second: 1, pitch: 0.85 }],
  ['Cha-CHUNK 85 ms, deep', 'A very light tap, then a deep thud.', { gap: 0.085, first: 0.35, second: 1, pitch: 0.7 }],
  ['Even 75 ms', 'Both hits about as loud, same pitch.', { gap: 0.075, first: 1, second: 0.85, pitch: 1 }],
  ['Chunk-ka 80 ms (in use)', 'The capture on the site now: the full landing first, then a lighter, higher knock.', {}],
];
const capsEl = document.getElementById('captures');
for (const [name, note, c] of CAPTURES) {
  const row = document.createElement('div'); row.className = 'row';
  row.innerHTML = '<div class="txt"><b></b><small></small></div><button>▶ Capture</button><button class="alt">▶ Move, capture</button>';
  row.querySelector('b').textContent = name;
  row.querySelector('small').textContent = note;
  const [cap, both] = row.querySelectorAll('button');
  const opt = { ...CAPTURE, ...c };
  cap.onclick = () => playImpact(SYNTH.velvet.capture, true, opt);
  both.onclick = async () => { await playImpact(SYNTH.velvet.move, false); setTimeout(() => playImpact(SYNTH.velvet.capture, true, opt), 450); };
  capsEl.append(row);
}

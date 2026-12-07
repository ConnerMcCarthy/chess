// The /sounds/ test page: the effect sounds in use on the site, then ideas (fx-sounds.js).
import { renderFx, smoothBuffer, IN_USE, PROMOTION, UNDERPROMOTION, CHECKMATE, SMOOTHING } from './play/fx-sounds.js';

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

const sel = document.getElementById('smooth');
sel.innerHTML = '<option value="">As on the site (each sound its own)</option>' + Object.entries(SMOOTHING).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');

// ---------- Promotion: trumpet fanfares ----------
list(document.getElementById('promotion'), PROMOTION);

// ---------- Checkmate: built from the sounds in use ----------
list(document.getElementById('checkmate'), CHECKMATE);
list(document.getElementById('underpromotion'), UNDERPROMOTION);

// ---------- THE ROOOOK: the voice clip at different levels ----------
// level: loudness (1 = the clip at full scale, peak about -2 dB). For comparison, the pig grunt plays at 0.55.
const ROOK = '/assets/voice/the-rook.mp3';
list(document.getElementById('rook'), [{ name: 'THE ROOOOK at 10%, Roomy (in use)', file: ROOK, level: 0.1, smooth: 'roomy', note: 'On the site and stream: a rook sac, while the bingo card has The rooook, once per card.' }]);
list(document.getElementById('rook'), [0.25, 0.4, 0.55, 0.7, 0.85, 1].map((level) => ({
  name: `THE ROOOOK at ${Math.round(level * 100)}%`, file: ROOK, level,
  note: level === 0.55 ? 'As loud as the pig grunt on the site.' : level === 1 ? 'Full volume.' : `Level ${level}.`,
})));

// ---------- Never play f3: three takes, each at several levels (one row per take, a button per level) ----------
const F3_LEVELS = [0.2, 0.35, 0.5, 0.7, 1];
const f3El = document.getElementById('f3');
[['Take 1', 1], ['Take 2', 2], ['Take 3', 3]].forEach(([name, n]) => {
  const row = document.createElement('div'); row.className = 'row';
  row.style.flexWrap = 'wrap';   // five buttons: wrap on a phone
  row.innerHTML = '<div class="txt" style="min-width:220px"><b></b><small>Pick a level: 20% is as loud as the f3 clip on the site, 10% as THE ROOOOK, about 40% the pig grunt.</small></div>';
  row.querySelector('b').textContent = `Never play f3: ${name}`;
  for (const level of F3_LEVELS) {
    const b = document.createElement('button'); b.className = level === 1 ? '' : 'alt'; b.textContent = `${Math.round(level * 100)}%`;
    b.onclick = () => play({ file: `/assets/voice/never-play-f3-${n}.mp3`, level });
    row.append(b);
  }
  f3El.append(row);
});

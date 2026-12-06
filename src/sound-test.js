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

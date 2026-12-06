// The /sounds/ test page: the effect sounds in use on the site, then ideas (fx-sounds.js).
import { renderFx, IN_USE, CANDIDATES } from './play/fx-sounds.js';

let ctx;
const files = {};
const audio = () => (ctx ||= new AudioContext());
async function play(recipe) {
  await audio().resume();
  const src = ctx.createBufferSource();
  src.buffer = recipe.file   // a recording, or made fresh each time (random parts vary)
    ? await (files[recipe.file] ||= fetch(recipe.file).then((r) => r.arrayBuffer()).then((a) => ctx.decodeAudioData(a)))
    : await renderFx(ctx.sampleRate, recipe);
  const g = ctx.createGain(); g.gain.value = +document.getElementById('vol').value * (recipe.file ? recipe.level ?? 1 : 1);   // as on the site
  src.connect(g).connect(ctx.destination); src.start();
}
function list(el, items) {
  for (const s of items) {
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = '<div class="txt"><b></b><small></small></div><button>▶ Play</button>';
    row.querySelector('b').textContent = s.name;
    if (s.tier) row.querySelector('b').insertAdjacentHTML('beforeend', `<span class="tag ${s.tier}">${s.tier} · ${s.pct}</span>`);
    row.querySelector('small').textContent = (s.note || `Plays for: ${s.for}`) + (s.credit ? ` · ${s.credit}` : '');
    row.querySelector('button').onclick = () => play(s);
    el.append(row);
  }
}
list(document.getElementById('inuse'), Object.values(IN_USE));
list(document.getElementById('ideas'), CANDIDATES);

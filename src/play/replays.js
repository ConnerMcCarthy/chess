// Replays (#/replays, private site): stream games worth watching again. The list is the finder's (npm run replays,
// scripts/find-replays.mjs): games with a good story, such as a sacrifice that works, a king hunt or a combination,
// scored 0-100 (interest.js), read from /replays/data.json. Every recorded game (the stream page records those with rare
// tactics, through the status relay) can still be searched by tactic, with the odds of its mix of tactics.
// Opening a game loads it from Lichess into the analysis board and plays the sequence with its effects.
import { Chess } from 'chess.js';
import { SQUARES, SQUARE_BY_ID } from '../bingo-core.js';

export const ONE_IN = 5000;   // listed when its squares together turn up in fewer than 1 in this many games
const TIER_RATE = { legendary: 0.01, rare: 0.05 };   // share of games, for squares with too few sightings to go by
const MIN_SEEN = 10;
const LICHESS = 'https://lichess.org';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
// Underpromotions are split by piece here (one bingo square): to a rook is mostly showing off, to a knight or bishop is
// rarer. rate: share of games, counted 2026-12-23 in 12,217 games (7,000 downloaded, and 5,217 from the stream since
// 2026-12-08; before that the stream missed some): 12 to a rook, 7 to a knight or bishop.
const UNDER = {
  R: { id: 'underRook', name: 'Underpromotion to rook', rate: 0.001 },
  N: { id: 'underMinor', name: 'Underpromotion to knight or bishop', rate: 0.0006 },
};
UNDER.B = UNDER.N;
const UNDER_BY_ID = { underRook: UNDER.R, underMinor: UNDER.N, underpromotion: { rate: 0.0016 } };   // the last: piece unknown
// A recorded moment's tactic here: its square, except an underpromotion, which goes by the piece in its move (d1=R).
export const kindOf = (m) => (m.id === 'underpromotion' && UNDER[/=([RNB])/.exec(m.where || '')?.[1]]?.id) || m.id;
const name = (id) => UNDER_BY_ID[id]?.name || (SQUARE_BY_ID[id]?.name || id).replace(/­/g, '');
const board = (fen) => (fen || '').split(' ')[0];
const tierOf = (m) => SQUARE_BY_ID[m.id]?.tier || m.tier;   // today's tier (squares get retiered)
const CHIP = { legendary: 'background:#4a3214;color:#ffc46b', rare: 'background:#2b3a5c;color:#c9b6ff', medium: 'background:#3a3a22;color:#e6d98a' };
// The tactics the stream records (rare and legendary squares), legendary first, for the search menu.
const TACTICS = SQUARES.filter((q) => (q.tier === 'legendary' || q.tier === 'rare') && q.id !== 'underpromotion')
  .concat([UNDER.R, UNDER.N].map((u) => ({ id: u.id, tier: 'legendary' })))
  .sort((a, b) => (a.tier === b.tier ? name(a.id).localeCompare(name(b.id)) : a.tier === 'legendary' ? -1 : 1));

// Share of games with each square, from the rarity snapshot (/rarity/data.json). Squares seen under MIN_SEEN times
// are left out, so they use their tier's rate.
export function ratesFrom(data) {
  const n = {}; let games = 0;
  for (const sp of data?.speeds || []) { games += sp.games; for (const q of sp.squares) n[q.id] = (n[q.id] || 0) + q.n; }
  const rates = {};
  for (const [id, k] of Object.entries(n)) if (k >= MIN_SEEN && games) rates[id] = Math.min(1, k / games);
  return rates;
}

// Pure, for tests: about 1 in how many games has all of this game's different rare and legendary squares (their
// chances multiplied, as if independent).
export function oneIn(g, rates = {}) {
  const tiers = new Map(g.moments.map((m) => [kindOf(m), m.tier]));
  let p = 1;
  for (const [id, tier] of tiers) p *= UNDER_BY_ID[id]?.rate ?? rates[id] ?? TIER_RATE[tier] ?? 0.2;
  return 1 / p;
}
export const worthReplay = (g, rates) => oneIn(g, rates) >= ONE_IN;
const odds = (x) => `1 in ${(x >= 1e4 ? Math.round(x / 1e3) * 1e3 : x >= 1e3 ? Math.round(x / 100) * 100 : Math.round(x)).toLocaleString()}`;

export async function renderReplays(root, { onOpen }) {
  root.innerHTML = `<section class="replays" style="max-width:820px;margin:0 auto;padding:18px 14px 40px">
    <h2 style="margin:0 0 4px">Replays</h2>
    <p class="fine">The best moments from the stream: sacrifices that work, combinations, king hunts, unusual mates and escapes,
      scored out of 100. An engine checks the sacrifices and combinations, so lucky blunders are left out. Watch plays
      the sequence on the analysis board with its effects (use ← → to step).</p>
    <div class="fine" style="display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;margin:8px 0 14px">
      <label>Tactic <select class="tactic"><option value="">Any (listed games)</option>${TACTICS.map((q) => `<option value="${q.id}">${q.tier === 'legendary' ? '★ ' : ''}${esc(name(q.id))}</option>`).join('')}</select></label>
      <label>Sort <select class="sort"><option value="best">Best first</option><option value="new">Newest first</option><option value="rare">Rarest tactics first</option></select></label>
      <label><input type="checkbox" class="all"> Show every recorded game <span class="count"></span></label></div>
    <div class="list fine">Loading…</div></section>`;
  // The relay sends only the listed games; every recorded game (up to 5,000) only once the box is ticked.
  let rates = {}, listed = [], every = null, total = 0;
  const found = new Map();   // tactic id -> every recorded game with it
  const get = async (q = '') => { const d = await (await fetch(`/status/api/moments${q}`, { cache: 'no-store' })).json(); total = d.total ?? d.games.length; return d.games || []; };
  try { rates = ratesFrom(await (await fetch('/rarity/data.json', { cache: 'no-store' })).json()); } catch { /* tier rates */ }
  try { listed = await get(); } catch { /* none */ }
  const scored = new Map();   // game id -> the finder's version, with its score and stories
  try { const best = (await (await fetch('/replays/data.json', { cache: 'no-store' })).json()).games; if (best.length) { listed = best; for (const g of best) scored.set(g.gameId, g); } } catch { /* not made yet: the relay's list */ }
  const list = root.querySelector('.list');
  const draw = async () => {
    const tactic = root.querySelector('.tactic').value;
    const allBox = root.querySelector('.all');
    allBox.disabled = !!tactic;   // a tactic search always looks through every recorded game
    const all = allBox.checked && !tactic;
    if (tactic && !found.has(tactic)) { list.innerHTML = 'Searching…'; try { found.set(tactic, (await get(`?tactic=${UNDER_BY_ID[tactic] ? 'underpromotion' : tactic}`)).filter((g) => g.moments.some((m) => kindOf(m) === tactic))); } catch { return void (list.innerHTML = 'Couldn’t search. Try again.'); } }
    if (all && !every) { list.innerHTML = 'Loading…'; try { every = await get('?all=1'); } catch { every = listed; } }
    const sort = root.querySelector('.sort').value;
    const base = tactic ? found.get(tactic) : all ? every : listed;
    const points = (g) => scored.get(g.gameId)?.score || 0;
    const shown = sort === 'new' ? base : [...base].sort((a, b) => (sort === 'best' && points(b) - points(a)) || oneIn(b, rates) - oneIn(a, rates));
    if (!shown.length) {
      list.innerHTML = tactic ? `No recorded game has ${esc(name(tactic))} yet.` : total ? `No game has made the list yet. Tick “Show every recorded game” to see all ${total}.` : 'Nothing recorded yet: games are saved while the stream is live.';
      return;
    }
    list.innerHTML = (tactic ? `<p style="margin:0 0 10px">${shown.length} game${shown.length > 1 ? 's' : ''} with ${esc(name(tactic))}, out of ${total} recorded.</p>` : '') + shown.map((g, gi) => {
      const chips = g.moments.map((m, mi) => `<button class="chip" data-g="${gi}" data-m="${mi}" title="${esc(m.where)}"
        style="font:700 12px system-ui;border:0;border-radius:8px;padding:3px 8px;margin:2px;cursor:pointer;${CHIP[tierOf(m)] || CHIP.rare}${kindOf(m) === tactic ? ';outline:2px solid #fff' : ''}">${tierOf(m) === 'legendary' ? '★ ' : ''}${esc(name(kindOf(m)))}</button>`).join('');
      const best = scored.get(g.gameId);
      const stories = (best?.stories || []).map((s, si) => `<button class="story" data-g="${gi}" data-s="${si}"
        style="display:block;width:100%;text-align:left;background:none;border:0;padding:2px 0;cursor:pointer;color:${si ? '#b9c6da' : '#ffc46b'};font:${si ? '600 14px' : '800 17px'} system-ui">${esc(s.title)}
        <span style="font:600 12px system-ui;color:#8a9bb5">${esc(s.side === 'w' ? g.white : g.black)} · move ${Math.ceil(s.from / 2)}${s.only ? ' · the only good move' : ''}</span></button>`).join('');
      return `<div class="row" style="display:block;background:#141b27;border-radius:12px;padding:12px 14px;margin-bottom:10px">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <b style="flex:1;min-width:200px;color:#fff">${esc(g.white || 'White')} vs ${esc(g.black || 'Black')}</b>
          <span>${esc(g.speed)} · ${esc(when(g.at))} · ${best ? `<b style="color:#ffc46b" title="How good a watch it is, out of 100">${best.score}/100</b>` : `<span title="The odds of a game with this mix of rare tactics">${odds(oneIn(g, rates))}</span>`}</span>
          <button class="button primary open" data-g="${gi}">Watch</button>
          <a class="button ghost" href="${LICHESS}/${esc(g.gameId)}" target="_blank" rel="noopener">Lichess</a>
        </div>${stories && `<div style="margin-top:6px">${stories}</div>`}<div style="margin-top:8px">${chips}</div></div>`;
    }).join('');
    const first = (g) => Math.max(0, g.moments.findIndex((m) => kindOf(m) === tactic));   // Watch: from the searched tactic
    list.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => { const g = shown[+b.dataset.g], stories = scored.get(g.gameId)?.stories;
      // Watch plays the game's best sequence, unless you searched for a tactic.
      const story = b.dataset.s != null ? +b.dataset.s : b.dataset.m == null && !tactic && stories ? 0 : null;
      open(g, b.dataset.m == null ? first(g) : +b.dataset.m, b, story == null ? null : stories[story]); }));
  };
  const open = async (g, mi, btn, story = null) => {
    const old = btn.innerHTML; btn.textContent = 'Loading…'; btn.disabled = true;
    try {
      const nodes = await loadGame(g.gameId);
      const seen = new Set();
      const moments = g.moments.map((m, k) => ({ idx: momentIndex(nodes, g.moments, k), name: name(kindOf(m)), tier: m.tier, where: m.where }))
        .filter((m) => !seen.has(`${m.idx}/${m.name}`) && seen.add(`${m.idx}/${m.name}`));
      // The sequences first, then the single tactics (not one that ends on the same move).
      const stories = (scored.get(g.gameId)?.stories || []).map((s) => ({ idx: s.to, from: s.from, name: s.title, tier: 'legendary', where: `${s.side === 'w' ? g.white : g.black} · move ${Math.ceil(s.from / 2)}` }));
      moments.splice(0, moments.length, ...[...stories, ...moments.filter((m) => !stories.some((s) => s.idx === m.idx))].sort((a, b) => a.idx - b.idx));
      onOpen({ nodes, target: story ? story.to : momentIndex(nodes, g.moments, mi), from: story?.from, replay: { title: `${g.white || 'White'} vs ${g.black || 'Black'} · ${g.speed}`, moments } });
    } catch {
      btn.textContent = 'Couldn’t load'; setTimeout(() => { btn.innerHTML = old; btn.disabled = false; }, 2500);
    }
  };
  root.querySelector('.count').textContent = total ? `(${total})` : '';
  const sortBox = root.querySelector('.sort');
  sortBox.value = localStorage.getItem('chess-replays-order') || 'best';
  if (!sortBox.value) sortBox.value = 'best';
  sortBox.addEventListener('change', () => { localStorage.setItem('chess-replays-order', sortBox.value); draw(); });
  root.querySelector('.all').addEventListener('change', draw);
  root.querySelector('.tactic').addEventListener('change', draw);
  draw();
}

// The game's positions from Lichess: [{ fen, uci, san }], the start first.
async function loadGame(id) {
  const r = await fetch(`${LICHESS}/game/export/${encodeURIComponent(id)}?clocks=false&evals=false&opening=false`, { headers: { Accept: 'application/x-chess-pgn' } });
  if (!r.ok) throw new Error(`lichess ${r.status}`);
  const pgn = await r.text();
  const chess = new Chess();
  chess.loadPgn(pgn);
  const moves = chess.history({ verbose: true });
  const start = new Chess(moves[0]?.before || undefined);
  const nodes = [{ fen: start.fen(), uci: null, san: null }];
  for (const m of moves) nodes.push({ fen: m.after, uci: m.from + m.to + (m.promotion || ''), san: m.san });
  return nodes;
}

// Which position is moment mi: the first match for its board after the moments before it. No position recorded
// (a game-end moment like an upset): the end of the game.
export function momentIndex(nodes, moments, mi) {
  let from = 0;
  for (let k = 0; k <= mi; k++) {
    const b = board(moments[k]?.fen);
    if (!b) { if (k === mi) return nodes.length - 1; continue; }
    const i = nodes.findIndex((n, j) => j >= from && board(n.fen) === b);
    if (i < 0) { if (k === mi) return nodes.length - 1; continue; }
    if (k === mi) return i;
    from = i;
  }
  return nodes.length - 1;
}

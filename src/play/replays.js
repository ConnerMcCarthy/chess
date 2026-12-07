// Replays (#/replays, private site): games from the stream where rare tactics happened, recorded by the stream page
// (main.js, "Rare moments") through the status relay. A game is listed when the mix of different rare and legendary
// squares in it would turn up in fewer than 1 in ONE_IN games. Opening one loads the whole game from Lichess into the
// analysis board and plays up to the moment with its effects.
import { Chess } from 'chess.js';
import { SQUARE_BY_ID } from '../bingo-core.js';

export const ONE_IN = 5000;   // listed when its squares together turn up in fewer than 1 in this many games
const TIER_RATE = { legendary: 0.01, rare: 0.05 };   // share of games, for squares with too few sightings to go by
const MIN_SEEN = 10;
const LICHESS = 'https://lichess.org';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const name = (id) => (SQUARE_BY_ID[id]?.name || id).replace(/­/g, '');
const board = (fen) => (fen || '').split(' ')[0];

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
  const tiers = new Map(g.moments.map((m) => [m.id, m.tier]));
  let p = 1;
  for (const [id, tier] of tiers) p *= rates[id] ?? TIER_RATE[tier] ?? 0.2;
  return 1 / p;
}
export const worthReplay = (g, rates) => oneIn(g, rates) >= ONE_IN;
const odds = (x) => `1 in ${(x >= 1e4 ? Math.round(x / 1e3) * 1e3 : x >= 1e3 ? Math.round(x / 100) * 100 : Math.round(x)).toLocaleString()}`;

export async function renderReplays(root, { onOpen }) {
  root.innerHTML = `<section class="replays" style="max-width:820px;margin:0 auto;padding:18px 14px 40px">
    <h2 style="margin:0 0 4px">Replays</h2>
    <p class="fine">Stream games whose rare and legendary tactics together turn up in fewer than ${odds(ONE_IN)} games
      (from the <a href="/rarity/" style="color:inherit">rarity counts</a>). Open one to play it back on the analysis board with
      its effects (use ← → to step).</p>
    <div class="fine" style="display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;margin:8px 0 14px">
      <label>Sort <select class="sort"><option value="new">Newest first</option><option value="rare">Rarest first</option></select></label>
      <label><input type="checkbox" class="all"> Show every recorded game <span class="count"></span></label></div>
    <div class="list fine">Loading…</div></section>`;
  // The relay sends only the listed games; every recorded game (up to 5,000) only once the box is ticked.
  let rates = {}, listed = [], every = null, total = 0;
  const get = async (q = '') => { const d = await (await fetch(`/status/api/moments${q}`, { cache: 'no-store' })).json(); total = d.total ?? d.games.length; return d.games || []; };
  try { rates = ratesFrom(await (await fetch('/rarity/data.json', { cache: 'no-store' })).json()); } catch { /* tier rates */ }
  try { listed = await get(); } catch { /* none */ }
  const list = root.querySelector('.list');
  const draw = async () => {
    const all = root.querySelector('.all').checked;
    if (all && !every) { list.innerHTML = 'Loading…'; try { every = await get('?all=1'); } catch { every = listed; } }
    const sort = root.querySelector('.sort').value;
    const shown = sort === 'rare' ? [...(all ? every : listed)].sort((a, b) => oneIn(b, rates) - oneIn(a, rates)) : all ? every : listed;
    if (!shown.length) { list.innerHTML = total ? `No game has made the list yet. Tick “Show every recorded game” to see all ${total}.` : 'Nothing recorded yet: games are saved while the stream is live.'; return; }
    list.innerHTML = shown.map((g, gi) => {
      const chips = g.moments.map((m, mi) => `<button class="chip" data-g="${gi}" data-m="${mi}" title="${esc(m.where)}"
        style="font:700 12px system-ui;border:0;border-radius:8px;padding:3px 8px;margin:2px;cursor:pointer;${m.tier === 'legendary'
          ? 'background:#4a3214;color:#ffc46b' : 'background:#2b3a5c;color:#c9b6ff'}">${m.tier === 'legendary' ? '★ ' : ''}${esc(name(m.id))}</button>`).join('');
      return `<div class="row" style="display:block;background:#141b27;border-radius:12px;padding:12px 14px;margin-bottom:10px">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <b style="flex:1;min-width:200px;color:#fff">${esc(g.white || 'White')} vs ${esc(g.black || 'Black')}</b>
          <span>${esc(g.speed)} · ${esc(when(g.at))} · <b style="color:#ffc46b">${odds(oneIn(g, rates))}</b></span>
          <button class="button primary open" data-g="${gi}">Watch</button>
          <a class="button ghost" href="${LICHESS}/${esc(g.gameId)}" target="_blank" rel="noopener">Lichess</a>
        </div><div style="margin-top:8px">${chips}</div></div>`;
    }).join('');
    list.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => open(shown[+b.dataset.g], b.dataset.m == null ? 0 : +b.dataset.m, b)));
  };
  const open = async (g, mi, btn) => {
    const old = btn.textContent; btn.textContent = 'Loading…'; btn.disabled = true;
    try {
      const nodes = await loadGame(g.gameId);
      const seen = new Set();
      const moments = g.moments.map((m, k) => ({ idx: momentIndex(nodes, g.moments, k), name: name(m.id), tier: m.tier, where: m.where }))
        .filter((m) => !seen.has(`${m.idx}/${m.name}`) && seen.add(`${m.idx}/${m.name}`));
      onOpen({ nodes, target: momentIndex(nodes, g.moments, mi), replay: { title: `${g.white || 'White'} vs ${g.black || 'Black'} · ${g.speed}`, moments } });
    } catch {
      btn.textContent = 'Couldn’t load'; setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 2500);
    }
  };
  root.querySelector('.count').textContent = total ? `(${total})` : '';
  const sortBox = root.querySelector('.sort');
  sortBox.value = localStorage.getItem('chess-replays-sort') === 'rare' ? 'rare' : 'new';
  sortBox.addEventListener('change', () => { localStorage.setItem('chess-replays-sort', sortBox.value); draw(); });
  root.querySelector('.all').addEventListener('change', draw);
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

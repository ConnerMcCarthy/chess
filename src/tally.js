// Tactic counts for tuning Tactic Bingo: every tactic sighting, per game speed, batched and sent to the status
// relay (which keeps the totals). The play site records these for whatever it shows live, while the Stream link is
// on; the bingo overlays don't, so nothing is counted twice.
export function makeRecorder(getKey) {
  const pending = new Map();   // speed -> { add: { square id: n }, all: { tactic key: n }, games, moves }
  // ids: bingo squares; all: every tactic key (bingo-core tacticKeys), for picking new squares and their rarity.
  function record(speed, { ids = [], all = [], games = 0, moves = 0 }) {
    if (!getKey()) return;
    const p = pending.get(speed || 'unknown') || { add: {}, all: {}, games: 0, moves: 0 };
    for (const id of ids) p.add[id] = (p.add[id] || 0) + 1;
    for (const k of all) p.all[k] = (p.all[k] || 0) + 1;
    p.games += games; p.moves += moves;
    pending.set(speed || 'unknown', p);
  }
  function flush() {
    const key = getKey();
    for (const [speed, p] of pending) {
      pending.delete(speed);
      if (key) fetch(`/status/api/${encodeURIComponent(key)}/tally`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ speed, ...p }), keepalive: true })
        .catch(() => { /* lost: only counts */ });
    }
  }
  setInterval(flush, 20000);
  addEventListener('pagehide', flush);
  return { record, flush };
}

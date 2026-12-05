// Material difference, like Lichess shows next to the names: for each side, the pieces it's up on (equal trades
// cancel out, so "bishop for knight" shows a knight on one side and a bishop on the other) and its lead in points.
const VALUE = { q: 9, r: 5, b: 3, n: 3, p: 1 };
const ORDER = ['q', 'r', 'b', 'n', 'p'];

// board: { e4: 'P', ... } (boardFromFen). Returns { w: { pieces: ['n', 'p'], score: 4 }, b: { pieces: [], score: 0 } }.
export function materialDiff(board) {
  const count = { w: {}, b: {} };
  for (const p of Object.values(board)) {
    if (!p) continue;
    const c = p === p.toUpperCase() ? 'w' : 'b', t = p.toLowerCase();
    if (t !== 'k') count[c][t] = (count[c][t] || 0) + 1;
  }
  const out = { w: { pieces: [], score: 0 }, b: { pieces: [], score: 0 } };
  let lead = 0;   // white's lead in points
  for (const t of ORDER) {
    const d = (count.w[t] || 0) - (count.b[t] || 0);
    lead += d * VALUE[t];
    const side = d > 0 ? out.w : out.b;
    for (let i = 0; i < Math.abs(d); i++) side.pieces.push(t);
  }
  if (lead > 0) out.w.score = lead; else if (lead < 0) out.b.score = -lead;
  return out;
}

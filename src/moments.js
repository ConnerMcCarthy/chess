// Bigger-picture moments, on top of the per-move tactics in tactics.js: doubled rooks, a frozen pawn structure,
// sacrifices, and the helpers for the engine-judged ones (upset on time, zugzwang). Pure, no DOM, tested in Node.
import { attackersOf, attacks } from './tactics.js';
import { boardFromFen } from './events.js';   // circular, but only used at call time

const FILES = 'abcdefgh';
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const white = (p) => p === p.toUpperCase();
const colorOf = (p) => (white(p) ? 'w' : 'b');
const sq = (f, r) => (f >= 0 && f < 8 && r >= 1 && r <= 8 ? FILES[f] + r : null);

// ---------- rooks doubled ----------
// The first piece from `from` going (df, dr), or null.
function firstPiece(board, from, df, dr) {
  let f = FILES.indexOf(from[0]) + df, r = Number(from[1]) + dr;
  for (; sq(f, r); f += df, r += dr) if (board[sq(f, r)]) return sq(f, r);
  return null;
}

// The friendly rook `at` is lined up with: { other, line: 'file' | 'seventh' }, or null. Seventh: both rooks on
// the opponent's second rank ("pigs on the seventh").
function rookPartner(board, at) {
  const rook = board[at];
  for (const dr of [1, -1]) {
    const s = firstPiece(board, at, 0, dr);
    if (s && board[s] === rook) return { other: s, line: 'file' };
  }
  if (at[1] === (white(rook) ? '7' : '2')) {
    for (const df of [1, -1]) {
      const s = firstPiece(board, at, df, 0);
      if (s && board[s] === rook) return { other: s, line: 'seventh' };
    }
  }
  return null;
}

// A rook move that lines it up with the other rook (it wasn't already lined up with it the same way).
export function doubledRooks(before, after, from, to) {
  const rook = after[to];
  if (!rook || rook.toLowerCase() !== 'r') return null;
  const now = rookPartner(after, to);
  if (!now) return null;
  const was = before[from] === rook ? rookPartner(before, from) : null;
  if (was && was.other === now.other && was.line === now.line) return null;
  // The open end of the battery: toward the enemy along the file, or the far end of the seventh rank.
  const dir = white(rook) ? 1 : -1;
  const lead = now.line === 'file' ? (Number(to[1]) * dir > Number(now.other[1]) * dir ? to : now.other) : to;
  return { type: 'doubledRooks', color: colorOf(rook), squares: [now.other, to], line: now.line, lead };
}

// Alekhine's gun: both rooks stacked on a file with the queen behind them, nothing in between. Fires on the move that
// completes it. squares: queen, rear rook, front rook.
export function alekhineGun(before, after, color) {
  const find = (board) => {
    const q = color === 'w' ? 'Q' : 'q', r = color === 'w' ? 'R' : 'r', dir = color === 'w' ? 1 : -1;
    for (const s of Object.keys(board)) {
      if (board[s] !== q) continue;
      const rear = firstPiece(board, s, 0, dir);
      const front = rear && board[rear] === r ? firstPiece(board, rear, 0, dir) : null;
      if (front && board[front] === r) return [s, rear, front];
    }
    return null;
  };
  const now = find(after), was = find(before);
  if (!now || (was && was[0][0] === now[0][0])) return null;   // already stacked on this file
  return { type: 'alekhineGun', color, squares: now, target: firstPiece(after, now[2], 0, color === 'w' ? 1 : -1) };
}

// ---------- frozen pawns ----------
// Can this pawn do anything useful? A capture, or a push to a square where it isn't simply lost (attacked and
// not defended). Blocked pawns, and pawns that would hang if pushed, are frozen. (En passant and pins ignored.)
export function pawnFrozen(board, at) {
  const p = board[at], w = white(p), dir = w ? 1 : -1, me = w ? 'w' : 'b', foe = w ? 'b' : 'w';
  const f = FILES.indexOf(at[0]), r = Number(at[1]);
  for (const df of [-1, 1]) {
    const t = sq(f + df, r + dir);
    if (t && board[t] && white(board[t]) !== w && board[t].toLowerCase() !== 'k') return false;
  }
  const hangs = (t) => {
    const b = { ...board };
    delete b[at];
    b[t] = p;
    return attackersOf(b, t, foe).length > 0 && attackersOf(b, t, me).length === 0;
  };
  const one = sq(f, r + dir);
  if (!one || board[one]) return true;
  if (!hangs(one)) return false;
  const two = r === (w ? 2 : 7) ? sq(f, r + 2 * dir) : null;
  return !(two && !board[two] && !hangs(two));
}

// Every pawn on the board frozen (at least two each side): the pawn structure is locked solid. Returns the pawn
// squares, or null.
export function frozenPawns(board) {
  const pawns = Object.keys(board).filter((s) => board[s].toLowerCase() === 'p');
  const count = (c) => pawns.filter((s) => colorOf(board[s]) === c).length;
  if (count('w') < 2 || count('b') < 2) return null;
  return pawns.every((s) => pawnFrozen(board, s)) ? pawns.sort() : null;
}

// ---------- sacrifices ----------
const material = (board, c) => Object.values(board).reduce((n, p) => n + (colorOf(p) === c ? VALUE[p.toLowerCase()] : 0), 0);
const balance = (board, c) => material(board, c) - material(board, c === 'w' ? 'b' : 'w');

// The opponent just took a knight, bishop or rook (lm, prevFen -> fen) that had moved there on the move before and
// grabbed material on the way. A sacrifice if that piece went for less than it's worth and can't simply be won
// back:
//   knight or bishop for one or two pawns
//   rook for a knight or bishop (the exchange) or for one to three pawns
// earlier: FENs before prevFen, oldest first (the last one is the position before the sacrificing move). Two
// moves back are used to count a second pawn taken on the way (e.g. Nxe6 ... Nxg7, Kxg7).
export function detectSacrifice(earlier, prevFen, fen, lm) {
  if (!earlier?.length) return null;
  const before = boardFromFen(prevFen), after = boardFromFen(fen);
  const from = lm.slice(0, 2), to = lm.slice(2, 4);
  const victim = before[to], taker = before[from];
  if (!victim || !taker || white(victim) === white(taker)) return null;
  const piece = victim.toLowerCase();
  if (!['n', 'b', 'r'].includes(piece)) return null;
  const S = colorOf(victim), O = S === 'w' ? 'b' : 'w';
  const startA = boardFromFen(earlier[earlier.length - 1]);
  if (startA[to] === victim) return null;                    // it was already standing there: not the move before
  const took = startA[to] && colorOf(startA[to]) === O ? startA[to].toLowerCase() : null;
  if (!took) return null;                                    // it grabbed nothing on the way
  if (piece !== 'r' ? took !== 'p' : !['p', 'n', 'b'].includes(took)) return null;

  // What S gained for the piece over the last move (and the one before, for extra pawns).
  const gainedOver = (start) => balance(after, S) - balance(start, S) + VALUE[piece];
  let gained = gainedOver(startA);
  if (earlier.length >= 3) {
    const g2 = gainedOver(boardFromFen(earlier[earlier.length - 3]));
    if (g2 > gained && g2 <= (piece === 'r' ? 3 : 2)) gained = g2;
  }
  const range = piece === 'r' ? [1, 3] : [1, 2];
  if (gained < range[0] || gained > range[1]) return null;

  // Can S just take back for free? Then it's a trade that comes out about even, not a sacrifice.
  const back = attackersOf(after, to, S).length > 0 && attackersOf(after, to, O).length === 0;
  const net = gained - VALUE[piece] + (back ? VALUE[taker.toLowerCase()] : 0);
  if (net > -1) return null;

  const exchange = piece === 'r' && (took === 'n' || took === 'b');
  return { type: 'sacrifice', color: S, piece, square: to, took, gained, exchange };
}

// Queen sacrifice: the opponent just took our queen (lm), which had moved there on the move before giving check
// (on purpose, not a stray queen), and not with their own queen. It went for at least 3 points less than it's worth,
// counting anything that can be taken back for free. A queen trade isn't one, nor one that leaves too little to mate.
export function detectQueenSac(earlier, prevFen, fen, lm) {
  if (!earlier?.length) return null;
  const before = boardFromFen(prevFen), after = boardFromFen(fen);
  const from = lm.slice(0, 2), to = lm.slice(2, 4);
  const victim = before[to], taker = before[from];
  if (!victim || !taker || victim.toLowerCase() !== 'q' || white(victim) === white(taker)) return null;
  const S = colorOf(victim), O = S === 'w' ? 'b' : 'w';
  const startA = boardFromFen(earlier[earlier.length - 1]);
  if (startA[to] === victim) return null;                          // she was already standing there
  const took = startA[to] && colorOf(startA[to]) === O ? startA[to].toLowerCase() : null;
  const enemyKing = Object.keys(before).find((x) => before[x] === (O === 'w' ? 'K' : 'k'));
  const check = enemyKing && attacks(before, to).includes(enemyKing);
  // Forcing (with check), and not taken by the other queen (that's a queen trade). A queen grabbing a defended
  // piece without check is almost always a blunder, not a sacrifice.
  if (!check || taker.toLowerCase() === 'q') return null;
  const gained = balance(after, S) - balance(startA, S) + VALUE.q;
  const back = attackersOf(after, to, S).length > 0 && attackersOf(after, to, O).length === 0;
  const net = gained - VALUE.q + (back ? VALUE[taker.toLowerCase()] : 0);
  if (net > -3) return null;
  if (endgameKind(after)?.kind === 'insufficient') return null;   // giving her up just ends the game in a draw
  return { type: 'sacrifice', color: S, piece: 'q', square: to, took, gained, exchange: false, check: !!check };
}

// ---------- pawn structure, endgames ----------
// Tripled pawns: a side now has three pawns on one file (it didn't before). The pawns' squares and their owner.
export function tripledPawns(before, after) {
  const files = (board) => {
    const m = {};
    for (const [s, p] of Object.entries(board)) if (p.toLowerCase() === 'p') (m[colorOf(p) + s[0]] ||= []).push(s);
    return m;
  };
  const was = files(before), now = files(after);
  for (const [k, list] of Object.entries(now)) {
    if (list.length >= 3 && (was[k]?.length || 0) < 3) return { type: 'tripled', squares: list.sort(), color: k[0] };
  }
  return null;
}

// What kind of endgame is on the board, if it's one worth announcing:
//   insufficient: neither side can mate (bare kings, or a king and one knight or bishop against a bare king)
//   rook: only rooks and pawns, each side has a rook
//   queen: only queens and pawns, each side has a queen
//   knight: only knights and pawns, each side has a knight
//   bishopKnight: one side has just a bishop, the other just a knight (and pawns)
// { kind, squares } (the pieces that define it), or null.
export function endgameKind(board) {
  const pieces = { w: [], b: [] };
  for (const [s, p] of Object.entries(board)) if (!'kKpP'.includes(p)) pieces[colorOf(p)].push([s, p.toLowerCase()]);
  const pawns = Object.values(board).some((p) => p.toLowerCase() === 'p');
  const types = (c) => pieces[c].map(([, t]) => t).sort().join('');
  const w = types('w'), b = types('b');
  const all = [...pieces.w, ...pieces.b].map(([s]) => s);
  const minorOnly = (t) => t === '' || t === 'n' || t === 'b';
  if (!pawns && minorOnly(w) && minorOnly(b) && (w === '' || b === '')) return { kind: 'insufficient', squares: all };
  const only = (t) => w.length && b.length && [...w + b].every((x) => x === t);
  if (only('r')) return { kind: 'rook', squares: all };
  if (only('q')) return { kind: 'queen', squares: all };
  if (only('n')) return { kind: 'knight', squares: all };
  if ((w === 'b' && b === 'n') || (w === 'n' && b === 'b')) return { kind: 'bishopKnight', squares: all };
  return null;
}

// ---------- engine helpers (upset on time, zugzwang) ----------
// The same position with the other side to move (a "pass"). Castling and en passant are dropped.
export function nullMoveFen(fen) {
  const [board, turn] = fen.split(' ');
  return `${board} ${turn === 'b' ? 'w' : 'b'} - - 0 1`;
}

// Engine score (White's view, { cp } or { mate }) as centipawns for `color`. Mates count as ±10000.
export function scoreFor(info, color) {
  if (!info) return null;
  const v = info.mate != null ? (info.mate === 0 ? 0 : Math.sign(info.mate) * 10000) : info.cp;
  return color === 'w' ? v : -v;
}

// Zugzwang: the side to move would hold (or better) if it could pass, but every move makes things clearly worse.
// `move` and `pass` are the side to move's scores (centipawns) for its best move and for passing.
export function isZugzwang(move, pass) {
  return move != null && pass != null && move <= 50 && pass >= -50 && pass - move >= 250;
}

// Worth asking the engine about zugzwang? Endgames only (it's an endgame idea, and keeps the engine work small):
// at most four pieces besides kings and pawns.
export function zugzwangCandidate(board) {
  return Object.values(board).filter((p) => !'kKpP'.includes(p)).length <= 4;
}

// An upset on time: the flagged side was clearly winning on the board (at least +3 for it).
export function isUpset(flaggedScore) { return flaggedScore != null && flaggedScore >= 300; }

// "+4.2" / "MATE IN 3" for the upset's sub line, from the flagged side's score.
export function scoreLabel(score, info) {
  if (info?.mate) return `MATE IN ${Math.abs(info.mate)}`;
  return `${score >= 0 ? '+' : ''}${(score / 100).toFixed(1)}`;
}

// ---------- per-game limits ----------
// Some moments repeat a lot in one game (rooks shuffling back and forth on a file, then doubling again). After one
// fires, the same side's next one is dropped until more than COOLDOWN of that side's own moves have passed. Tuned on
// ~3,900 UltraBullet and ~3,000 Bullet games: 6 own moves blocks 71% of same-side repeats in UltraBullet and 52% in
// Bullet, and never stops the first one in a game. Pigs on the seventh skip the cooldown (and restart it), once a game.
// Call once for every move, even with no events. seen: a per-game object the caller keeps and resets for a new game.
export const COOLDOWN = { doubledRooks: 6, alekhineGun: 6 };
// Once a game: a frozen pawn structure can loosen and lock again, but it's the same story. Same for tripled pawns
// and each kind of endgame (a rook endgame announced once, even if the rooks come off and go back on).
export const ONCE = new Set(['frozen', 'tripled', 'endgame']);
export function limitPerGame(events, seen) {
  const ply = (seen.ply = (seen.ply || 0) + 1);
  seen.last ||= {};
  seen.once ||= {};
  return events.filter((e) => {
    if (ONCE.has(e.type)) { const k = e.type + (e.kind || ''); if (seen.once[k]) return false; seen.once[k] = true; return true; }
    const own = COOLDOWN[e.type];
    if (own == null) return true;
    const key = `${e.type}:${e.color}`;
    // Pigs on the seventh (both rooks on the opponent's second rank): rare and big, so shown even inside the
    // cooldown, but only once a game (either side).
    const pigs = e.type === 'doubledRooks' && e.line === 'seventh';
    if (pigs) { if (seen.once.pigs) return false; seen.once.pigs = true; }
    else if (seen.last[key] != null && ply - seen.last[key] <= own * 2) return false;
    seen.last[key] = ply;
    return true;
  });
}

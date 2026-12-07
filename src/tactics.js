// Tactic detection for effects: octopus, forks, pins, skewers, trapped queens, discovered attacks and mate patterns.
// Pure board logic on a square -> piece-char map (see boardFromFen), so it runs in Node tests and the browser.
// Only tactics made by the piece that just moved count (no discovered ones): that's what reads well on stream.

const FILES = 'abcdefgh';
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const isWhite = (p) => p === p.toUpperCase();
const colorOf = (p) => (isWhite(p) ? 'w' : 'b');
const typeOf = (p) => p.toLowerCase();

const sq = (f, r) => (f >= 0 && f < 8 && r >= 1 && r <= 8 ? FILES[f] + r : null);
const fr = (s) => [FILES.indexOf(s[0]), Number(s[1])];

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Squares the piece on `from` attacks (sliders stop at, and include, the first piece in the way).
export function attacks(board, from) {
  const p = board[from];
  if (!p) return [];
  const [f, r] = fr(from);
  const t = typeOf(p);
  const out = [];
  const steps = (list) => { for (const [df, dr] of list) { const s = sq(f + df, r + dr); if (s) out.push(s); } };
  const rays = (list) => {
    for (const [df, dr] of list) {
      for (let i = 1; i < 8; i++) {
        const s = sq(f + df * i, r + dr * i);
        if (!s) break;
        out.push(s);
        if (board[s]) break;
      }
    }
  };
  if (t === 'p') steps(isWhite(p) ? [[-1, 1], [1, 1]] : [[-1, -1], [1, -1]]);
  else if (t === 'n') steps(KNIGHT);
  else if (t === 'k') steps(KING);
  else if (t === 'b') rays(DIAG);
  else if (t === 'r') rays(ORTHO);
  else if (t === 'q') rays([...DIAG, ...ORTHO]);
  return out;
}

// Pieces of `color` that attack `target`.
export function attackersOf(board, target, color) {
  const out = [];
  for (const [s, p] of Object.entries(board)) if (s !== target && colorOf(p) === color && attacks(board, s).includes(target)) out.push(s);
  return out;
}

// Banner priority: events are returned lowest first, so the most important banner is played last and wins.
const PRIORITY = { discovered: 1, pin: 2, fork: 3, skewer: 4, discoveredCheck: 5, trapped: 6, queenTrade: 7, doublecheck: 8, trappedQueen: 9, royalFork: 10, octopus: 11 };
const rank = (e) => PRIORITY[e.type === 'discovered' && e.check ? 'discoveredCheck' : e.type === 'fork' && e.royal ? 'royalFork' : e.type] || 0;

// Events for the move that put the piece on `to` (it belongs to the side that just moved).
// before/from: the position before the move and where the piece came from (for discovered attacks).
export function detectTactics(board, to, { before = null, from = null } = {}) {
  const piece = board[to];
  if (!piece) return [];
  const color = colorOf(piece), enemy = color === 'w' ? 'b' : 'w';
  const kind = typeOf(piece);
  const events = [];

  // Can the opponent simply take the piece that made the tactic? Then it's not worth celebrating.
  const takers = attackersOf(board, to, enemy);
  const defended = attackersOf(board, to, color).length > 0;
  const safe = takers.every((s) => VALUE[typeOf(board[s])] >= VALUE[kind]) && (takers.length === 0 || defended);

  const targets = attacks(board, to).filter((s) => board[s] && colorOf(board[s]) === enemy);
  const t = (s) => typeOf(board[s]);

  if (safe) {
    const big = targets.filter((s) => ['k', 'q', 'r'].includes(t(s)));
    if (kind === 'n' && big.length >= 3) {
      events.push({ type: 'octopus', square: to, targets: big, color });
    } else {
      // Fork pairs: king + queen/rook, queen + rook, two pieces nobody defends (pawns count), or two pieces both
      // worth more than the forker (a pawn on bishop + rook, a knight on two rooks): defended or not, one is lost.
      const undefended = (s) => t(s) !== 'k' && attackersOf(board, s, enemy).length === 0;
      const bigger = (s) => VALUE[t(s)] > VALUE[kind];
      const hit = new Set();
      for (let i = 0; i < targets.length; i++) {
        for (let j = i + 1; j < targets.length; j++) {
          const a = targets[i], b = targets[j];
          const pair = [t(a), t(b)].sort().join('');
          if (pair === 'kq' || pair === 'kr' || pair === 'qr' || (undefended(a) && undefended(b)) || (bigger(a) && bigger(b))) { hit.add(a); hit.add(b); }
        }
      }
      if (hit.size >= 2) {
        let royal = [...hit].some((s) => t(s) === 'k') && [...hit].some((s) => t(s) === 'q');
        // A queen checking the king while attacking the queen isn't a royal fork: the queens just come off.
        if (royal && kind === 'q') {
          royal = false;
          events.push({ type: 'queenTrade', square: to, queen: [...hit].find((s) => t(s) === 'q'), king: [...hit].find((s) => t(s) === 'k'), color });
        }
        events.push({ type: 'fork', square: to, targets: [...hit], color, piece: kind, royal });
      }
    }

    // Pins and skewers along the lines of a bishop, rook or queen: the first enemy piece in line, then the next.
    const lines = kind === 'b' ? DIAG : kind === 'r' ? ORTHO : kind === 'q' ? [...DIAG, ...ORTHO] : [];
    const [f, r] = fr(to);
    for (const [df, dr] of lines) {
      let front = null;
      for (let i = 1; i < 8; i++) {
        const s = sq(f + df * i, r + dr * i);
        if (!s) break;
        if (!board[s]) continue;
        if (!front) {
          if (colorOf(board[s]) !== enemy) break;
          front = s;
          continue;
        }
        const back = s;
        if (colorOf(board[back]) !== enemy) break;
        const fv = VALUE[t(front)], bv = VALUE[t(back)];
        // A pin to the king always counts. Other pins need a real threat: the piece behind worth more than the
        // pinner or left undefended. A pawn only counts as pinned to a rook or queen on a diagonal or rank (on a
        // file it can push and stay on the line), and only once it has left its starting rank: otherwise every
        // fianchetto (b3 + Bb2 against g7 and the h8 rook) would fire PIN!.
        const homeRank = enemy === 'w' ? '2' : '7';
        const pawnOk = t(front) !== 'p' || (df !== 0 && front[1] !== homeRank);
        const relativeOk = pawnOk && (bv > VALUE[kind] || attackersOf(board, back, enemy).length === 0);
        // The pinned piece can break the pin by taking the pinner, unless that loses material: a queen pinned to
        // her king by a defended rook can take it, but gets recaptured.
        const breaks = attacks(board, front).includes(to) && (!defended || fv <= VALUE[kind]);
        if (t(front) !== 'k' && ['k', 'q', 'r'].includes(t(back)) && (t(back) === 'k' || (bv > fv && relativeOk)) && !breaks) {
          // Pin: the front piece can't (or shouldn't) move off the line.
          events.push({ type: 'pin', square: to, pinned: front, behind: back, color, pinner: kind, absolute: t(back) === 'k' });
        } else if (['k', 'q', 'r'].includes(t(front)) && t(back) !== 'p' && t(back) !== 'k' && (t(front) === 'k' || (fv > VALUE[kind] && (fv > bv || (fv === bv && t(front) === t(back)))))) {
          // Skewer: the more valuable front piece has to move and leaves the one behind hanging. Also two equal
          // pieces in line (a bishop on rook and rook, or queen and queen): whichever moves, the other falls.
          events.push({ type: 'skewer', square: to, front, behind: back, color, piece: kind, check: t(front) === 'k' });
        }
        break;
      }
    }
  }

  const trapped = trappedQueen(board, to, color, enemy) || trappedPiece(board, to, color, enemy);
  if (trapped) events.push(trapped);

  // Discovered attacks: the move opened a line for another of our long-range pieces.
  if (before && from) {
    const checkers = [];
    const kingSq = Object.keys(board).find((s) => board[s] === (enemy === 'w' ? 'K' : 'k'));
    if (kingSq) checkers.push(...attackersOf(board, kingSq, color));
    if (checkers.length >= 2) {
      events.push({ type: 'doublecheck', king: kingSq, attackers: checkers, color });
    } else {
      // A king move only counts when the king itself also attacks an undefended piece (a real double threat).
      // Otherwise stepping out of a rook check would "discover" an attack on the skewering rook, which just
      // takes the rook behind.
      const kingHits = kind === 'k'
        ? attacks(board, to).filter((s) => board[s] && colorOf(board[s]) === enemy && typeOf(board[s]) !== 'k' && attackersOf(board, s, enemy).length === 0)
        : null;
      for (const [s, p] of Object.entries(board)) {
        if (kingHits && !kingHits.length) break;
        if (s === to || colorOf(p) !== color || !['b', 'r', 'q'].includes(typeOf(p)) || before[s] !== p) continue;
        const had = new Set(attacks(before, s));
        for (const target of attacks(board, s)) {
          if (had.has(target) || !board[target] || colorOf(board[target]) !== enemy) continue;
          const tt = typeOf(board[target]);
          const undefended = attackersOf(board, target, enemy).length === 0;
          if (tt === 'k' || (VALUE[tt] >= 3 && (undefended || VALUE[tt] > VALUE[typeOf(p)]))) {
            events.push({ type: 'discovered', square: s, target, from, moved: to, color, check: tt === 'k', ...(kingHits && { king: true, kingTargets: kingHits }) });
          }
        }
      }
    }
  }
  return events.sort((a, b) => rank(a) - rank(b));
}

// Trapped queen: a cheaper piece attacks the queen, she can't take it (or it's defended), nothing can take it
// or block the line, and every square she could run to loses her to a cheaper piece.
function trappedQueen(board, to, color, enemy) {
  const kind = typeOf(board[to]);
  if (kind === 'q' || kind === 'k') return null;
  const queen = attacks(board, to).find((s) => board[s] === (enemy === 'w' ? 'Q' : 'q'));
  if (!queen) return null;
  // Taking the attacker saves her, unless only the queen or king can and it's defended.
  const defended = attackersOf(board, to, color).length > 0;
  for (const s of attackersOf(board, to, enemy)) if (!(defended && ['q', 'k'].includes(typeOf(board[s])))) return null;
  // A bishop's or rook's line can be blocked.
  if (kind === 'b' || kind === 'r') for (const s of between(to, queen)) if (canMoveTo(board, s, enemy)) return null;
  const escapes = [];
  for (const s of attacks(board, queen)) {
    if (board[s] && colorOf(board[s]) === enemy) continue;
    const after = { ...board };
    delete after[queen];
    after[s] = board[queen];
    const covered = attackersOf(after, s, enemy).length > 0;
    // Lost if a cheaper piece hits that square, or our queen/king does and nobody covers it (a queen trade is fine).
    const lost = attackersOf(after, s, color).some((h) => !['q', 'k'].includes(typeOf(after[h])) || !covered);
    if (!lost) return null;
    if (s !== to) escapes.push(s);
  }
  return { type: 'trappedQueen', square: to, queen, escapes, color, piece: kind };
}

// Trapped rook, knight or bishop: a cheaper piece attacks it, nothing can take that attacker without losing
// material, and every square it could run to loses it too (a cheaper piece hits the square, or it's attacked and
// nobody covers it). Material is lost either way.
function trappedPiece(board, to, color, enemy) {
  const kind = typeOf(board[to]);
  if (kind === 'k' || kind === 'q') return null;
  const target = attacks(board, to).find((s) => board[s] && colorOf(board[s]) === enemy && ['r', 'n', 'b'].includes(typeOf(board[s])) && VALUE[typeOf(board[s])] > VALUE[kind]);
  if (!target) return null;
  const defended = attackersOf(board, to, color).length > 0;
  // Anything can take the attacker: fine unless it's defended and the taker is worth more.
  for (const s of attackersOf(board, to, enemy)) if (!defended || VALUE[typeOf(board[s])] <= VALUE[kind]) return null;
  if (kind === 'b' || kind === 'r') for (const s of between(to, target)) if (canMoveTo(board, s, enemy)) return null;
  const tv = VALUE[typeOf(board[target])];
  const escapes = [];
  for (const s of attacks(board, target)) {
    if (board[s] && colorOf(board[s]) === enemy) continue;
    if (board[s] && VALUE[typeOf(board[s])] >= tv) return null;   // it can take something worth as much: not lost
    const after = { ...board };
    delete after[target];
    after[s] = board[target];
    const hitters = attackersOf(after, s, color);
    const covered = attackersOf(after, s, enemy).length > 0;
    const lost = hitters.some((h) => VALUE[typeOf(after[h])] < tv || !covered);
    if (!lost) return null;
    if (s !== to) escapes.push(s);
  }
  return { type: 'trapped', square: to, target, trapped: typeOf(board[target]), escapes, color, piece: kind };
}

// Removing the defender: the capture on `to` took the only defender of another enemy piece (a knight or more),
// which we attack and nobody defends now.
export function removedDefender(before, after, to, color) {
  const victim = before[to];
  if (!victim || colorOf(victim) === color || typeOf(victim) === 'k') return null;
  const enemy = colorOf(victim);
  for (const s of attacks(before, to)) {
    const p = before[s];
    if (!p || colorOf(p) !== enemy || s === to || ['k', 'p'].includes(typeOf(p))) continue;
    const was = attackersOf(before, s, enemy);
    if (was.length !== 1 || was[0] !== to) continue;               // it had other defenders, or not this one
    if (attackersOf(after, s, enemy).length) continue;             // something else covers it now
    // Another of our pieces was already lined up on it: the capture is what makes that attack work. (The
    // capturing piece hitting it on its own is just a capture with a threat.)
    const hitters = attackersOf(after, s, color).filter((x) => x !== to && attackersOf(before, s, color).includes(x));
    if (!hitters.length) continue;
    // If something cheaper can take our capturing piece back, the trade still has to come out ahead: what we
    // took plus the piece left hanging, minus our capturing piece (a knight takes the pawn guarding a knight, a
    // pawn takes it back, the queen takes the knight: +1). 
    const takers = attackersOf(after, to, enemy);
    const cheaper = takers.some((x) => VALUE[typeOf(after[x])] < VALUE[typeOf(after[to])]);
    if (cheaper && VALUE[typeOf(victim)] + VALUE[typeOf(p)] - VALUE[typeOf(after[to])] < 1) continue;
    // After a recapture the piece must still be lost: more of our pieces on it than theirs guarding it (Nxf7 Kxf7:
    // the king guards g6 again, but the queen and bishop both hit it).
    if (takers.some((x) => { const b = { ...after }; b[to] = after[x]; delete b[x]; return attackersOf(b, s, enemy).length >= attackersOf(b, s, color).length; })) continue;
    return { type: 'removeDefender', square: to, target: s, attackers: hitters, color, defender: typeOf(victim), defenderColor: enemy };
  }
  return null;
}

// Counterattack: one of our pieces (a knight or more) is under attack, and instead of saving it a pawn push
// attacks an enemy piece (a knight or more). The pawn can't simply be taken for free, and our piece is still
// hanging after the push.
export function counterattack(before, after, from, to, color) {
  if (typeOf(after[to] || '') !== 'p' || before[to] || from[0] !== to[0]) return null;   // a plain pawn push
  const enemy = color === 'w' ? 'b' : 'w';
  const threatened = (board) => Object.keys(board).filter((s) => {
    const p = board[s];
    if (colorOf(p) !== color || ['p', 'k'].includes(typeOf(p))) return false;
    const hitters = attackersOf(board, s, enemy).filter((h) => canTake(board, h, s));   // a pinned attacker can't take
    return hitters.length && (hitters.some((h) => VALUE[typeOf(board[h])] < VALUE[typeOf(p)]) || !attackersOf(board, s, color).length);
  });
  const still = threatened(after).filter((s) => threatened(before).includes(s));
  if (!still.length) return null;
  const targets = attacks(after, to).filter((s) => after[s] && colorOf(after[s]) === enemy && ['n', 'b', 'r', 'q'].includes(typeOf(after[s])));
  if (!targets.length) return null;
  if (attackersOf(after, to, enemy).length && !attackersOf(after, to, color).length) return null;   // the pawn just hangs
  return { type: 'counterattack', square: to, targets, threatened: still[0], color };
}

// Can the piece on `from` legally take on `to`: its own king isn't left in check (a pinned piece can't).
function canTake(board, from, to) {
  const color = colorOf(board[from]), b = { ...board };
  b[to] = b[from]; delete b[from];
  const king = Object.keys(b).find((s) => b[s] === (color === 'w' ? 'K' : 'k'));
  return !king || !attackersOf(b, king, color === 'w' ? 'b' : 'w').length;
}

function between(a, b) {
  const [fa, ra] = fr(a), [fb, rb] = fr(b);
  const df = Math.sign(fb - fa), dr = Math.sign(rb - ra), out = [];
  for (let f = fa + df, r = ra + dr; f !== fb || r !== rb; f += df, r += dr) out.push(sq(f, r));
  return out;
}

// Can a piece of `color` (other than the queen or king) move onto the empty square?
function canMoveTo(board, target, color) {
  const [tf, tr] = fr(target);
  for (const [s, p] of Object.entries(board)) {
    if (colorOf(p) !== color) continue;
    const t = typeOf(p);
    if (t === 'q' || t === 'k') continue;
    if (t === 'p') {
      const [f, r] = fr(s), dir = color === 'w' ? 1 : -1, start = color === 'w' ? 2 : 7;
      if (f === tf && (tr === r + dir || (r === start && tr === r + 2 * dir && !board[sq(f, r + dir)]))) return true;
    } else if (attacks(board, s).includes(target)) return true;
  }
  return false;
}

// What kind of checkmate is it? 'pawn' (a pawn is one of the checkers; a promoted piece doesn't count),
// 'smothered' (a knight, king boxed in by its own pieces), 'backrank' (rook or queen along the back rank,
// king walled in by its own pieces), or null.
export function mateKind(board, kingSq) {
  if (!kingSq || !board[kingSq]) return null;
  const loser = colorOf(board[kingSq]), winner = loser === 'w' ? 'b' : 'w';
  const checkers = attackersOf(board, kingSq, winner);
  const [f, r] = fr(kingSq);
  const around = KING.map(([df, dr]) => sq(f + df, r + dr)).filter(Boolean);
  const own = (s) => board[s] && colorOf(board[s]) === loser;
  if (checkers.some((c) => typeOf(board[c]) === 'p')) return 'pawn';
  if (checkers.length === 1 && typeOf(board[checkers[0]]) === 'n' && around.every(own)) return 'smothered';
  const back = loser === 'w' ? 1 : 8, fwd = loser === 'w' ? 1 : -1;
  if (r === back && checkers.length >= 1 && checkers.every((c) => ['r', 'q'].includes(typeOf(board[c])) && c[1] === kingSq[1])) {
    const ahead = [-1, 0, 1].map((df) => sq(f + df, r + fwd)).filter(Boolean);
    const walled = ahead.filter(own).length;
    if (walled >= 2 && ahead.every((s) => own(s) || attackersOf(board, s, winner).length)) return 'backrank';
  }
  return null;
}

// Pure game logic: turns a Lichess stream update into visual events.
// No DOM here, so it can be tested in Node.

import { attackersOf, attacks, detectTactics, mateKind, removedDefender, counterattack } from './tactics.js';
import { doubledRooks, alekhineGun, frozenPawns, detectSacrifice, detectQueenSac, tripledPawns, endgameKind } from './moments.js';

const FILES = 'abcdefgh';

// Parse the piece-placement part of a FEN into a map: square -> piece char.
export function boardFromFen(fen) {
  const map = {};
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, i) => {
    const rank = 8 - i;
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { file += Number(ch); continue; }
      map[FILES[file] + rank] = ch;
      file++;
    }
  });
  return map;
}

export const isWhite = (p) => p === p.toUpperCase();

// prevFen: position before the move; fen: position after; lm: UCI move like "e2e4" or "e7e8q".
// Chess: the chess.js class (injected so this module has no CDN dependency).
// Is `fen` exactly `prevFen` with the move `lm` (uci) played? Live feeds can jump: Lichess TV switching to a game
// already in progress sends a position several moves on, and comparing the two would invent tactics nobody saw.
// Handles castling (e1g1, or 960-style king-takes-own-rook), en passant and promotion.
export function followsFrom(prevFen, fen, lm) {
  if (!prevFen || !fen || !lm) return false;
  const b = boardFromFen(prevFen), after = boardFromFen(fen);
  const from = lm.slice(0, 2), to = lm.slice(2, 4), p = b[from];
  if (!p) return false;
  const white = isWhite(p), kind = p.toLowerCase(), target = b[to], rank = from[1];
  const fileDiff = FILES.indexOf(to[0]) - FILES.indexOf(from[0]);
  if (kind === 'k' && target && target.toLowerCase() === 'r' && isWhite(target) === white) {
    const kingside = fileDiff > 0;   // 960 castling: the king "takes" its own rook
    delete b[from]; delete b[to];
    b[(kingside ? 'g' : 'c') + rank] = p; b[(kingside ? 'f' : 'd') + rank] = target;
  } else if (kind === 'k' && Math.abs(fileDiff) >= 2) {
    // Castling to g/c: the rook is the king's own, furthest out on that side (the corner in standard chess).
    const kingside = fileDiff > 0, fi = FILES.indexOf(from[0]);
    const side = [...FILES].filter((f, i) => (kingside ? i > fi : i < fi)).map((f) => f + rank);
    const rookFrom = (kingside ? side.reverse() : side).find((sq) => b[sq] && b[sq].toLowerCase() === 'r' && isWhite(b[sq]) === white);
    delete b[from];
    if (rookFrom) { const rook = b[rookFrom]; delete b[rookFrom]; b[(kingside ? 'f' : 'd') + rank] = rook; }
    b[to] = p;
  } else {
    if (kind === 'p' && fileDiff !== 0 && !target) delete b[to[0] + from[1]];   // en passant
    delete b[from];
    // A pawn reaching the last rank: whatever it became in the new position (any queen, rook, bishop or knight of
    // its colour), so an underpromotion isn't lost when a feed writes the move without the piece or with the wrong one.
    const became = after[to];
    const promoted = kind === 'p' && (to[1] === '8' || to[1] === '1') && became && 'qrbn'.includes(became.toLowerCase()) && isWhite(became) === white;
    b[to] = promoted ? became : lm[4] ? (white ? lm[4].toUpperCase() : lm[4].toLowerCase()) : p;
  }
  for (const f of FILES) for (let r = 1; r <= 8; r++) if ((b[f + r] || null) !== (after[f + r] || null)) return false;
  return true;
}

// earlier (optional): FENs of the positions before prevFen, oldest first; a few are enough. Used to spot sacrifices.
export function analyzeMove(prevFen, fen, lm, Chess, { earlier = null } = {}) {
  if (!lm || !prevFen) return [];
  if (!followsFrom(prevFen, fen, lm)) return [];   // not one move on from what was shown: nothing happened live
  const from = lm.slice(0, 2);
  const to = lm.slice(2, 4);
  const before = boardFromFen(prevFen);
  const mover = before[from];
  if (!mover) return [];
  const color = isWhite(mover) ? 'w' : 'b';
  const kind = mover.toLowerCase();
  const events = [{ type: 'move', from, to, color, piece: kind }];
  // "Never play f3": the f-pawn's one-step push, f2-f3 (or f7-f6 for Black). Type has no digits: tally keys are letters.
  if (kind === 'p' && from === (color === 'w' ? 'f2' : 'f7') && to === (color === 'w' ? 'f3' : 'f6')) events.push({ type: 'fThree', square: to, color });

  // Castling: king moves two files. Lichess sends e1g1 / e1c1 style moves.
  // Lichess may also send king-takes-own-rook (e1h1 / e1a1), which is the only form in Chess960.
  const ontoOwnRook = before[to] && before[to].toLowerCase() === 'r' && isWhite(before[to]) === isWhite(mover);
  const castled = kind === 'k' && (ontoOwnRook || Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0])) === 2);
  if (castled) {
    const rank = from[1];
    const kingSide = FILES.indexOf(to[0]) > FILES.indexOf(from[0]);
    events.push({
      type: 'castle', color,
      kingFrom: from, kingTo: (kingSide ? 'g' : 'c') + rank,
      rookFrom: ontoOwnRook ? to : (kingSide ? 'h' : 'a') + rank,
      rookTo: (kingSide ? 'f' : 'd') + rank,
    });
  }

  // Captures, including en passant (pawn moves diagonally onto an empty square).
  const victim = before[to];
  if (victim && !(kind === 'k' && victim.toLowerCase() === 'r' && isWhite(victim) === isWhite(mover))) {
    events.push({ type: 'capture', square: to, color, victim: victim.toLowerCase(), victimColor: isWhite(victim) ? 'w' : 'b' });
  } else if (kind === 'p' && from[0] !== to[0] && !victim) {
    const epSquare = to[0] + from[1];
    events.push({ type: 'capture', square: to, epSquare, color, victim: 'p', victimColor: color === 'w' ? 'b' : 'w' });
  }

  // Promotion: the piece is read off the position after the move (the move text's letter only as a fallback), so an
  // underpromotion counts even if a feed writes the move without it.
  if (kind === 'p' && (to[1] === '8' || to[1] === '1')) {
    const got = boardFromFen(fen)[to];
    events.push({ type: 'promotion', square: to, color, piece: (got && got.toLowerCase() !== 'p' ? got : lm[4] || 'q').toLowerCase() });
  }

  // Forced to go uncastled: a check drove the king out while it could still castle, so castling is gone for good.
  if (kind === 'k' && !castled) {
    const sides = castleSides(prevFen, before, color, from);
    let wasInCheck = false;
    if (sides.length) try { wasInCheck = new Chess(withoutCastling(prevFen)).inCheck(); } catch { /* bad FEN */ }
    if (wasInCheck) events.push({ type: 'uncastled', color, from, to, lost: sides.map((side) => (side === 'k' ? 'g' : 'c') + from[1]) });
  }

  // Check / mate / stalemate from the resulting position. Castling rights are dropped: chess.js can't read
  // Chess960 ones, and they don't matter for check or mate.
  let mate = false;
  try {
    const game = new Chess(withoutCastling(fen));
    if (game.isCheckmate()) {
      mate = true;
      const ksq = kingSquare(fen, game.turn());
      const after = boardFromFen(fen);
      const kind = mateKind(after, ksq);
      // Pawn mate: the effect needs the pawn's square (for the spotlight and crown).
      const pawn = kind === 'pawn' ? attackersOf(after, ksq, color).find((s) => after[s].toLowerCase() === 'p') : undefined;
      // Smothered mate: the knight's square (and where it jumped from, if it just moved), and the king's own
      // pieces around it (the walls).
      let smother;
      if (kind === 'smothered') {
        const knight = attackersOf(after, ksq, color).find((s) => after[s].toLowerCase() === 'n');
        const [kf, kr] = [FILES.indexOf(ksq[0]), Number(ksq[1])];
        const walls = [];
        for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
          const f = kf + df, r = kr + dr;
          if ((df || dr) && f >= 0 && f < 8 && r >= 1 && r <= 8 && after[FILES[f] + r]) walls.push(FILES[f] + r);
        }
        smother = { knight, walls, ...(knight === to && { knightFrom: from }) };
      }
      events.push({ type: 'checkmate', square: ksq, winner: color, kind, ...(pawn && { pawn }), ...smother });
    } else if (game.inCheck()) {
      events.push({ type: 'check', square: kingSquare(fen, game.turn()), color });
      // Castling with check: the rook lands giving check.
      const c = events.find((e) => e.type === 'castle');
      if (c) events.push({ type: 'castleCheck', rook: c.rookTo, king: kingSquare(fen, game.turn()), color });
    } else if (game.isStalemate()) {
      // The stalemated king and the empty or enemy squares around it that it can't go to (for the effect).
      const ksq = kingSquare(fen, game.turn()), after = boardFromFen(fen), kf = FILES.indexOf(ksq[0]), kr = Number(ksq[1]);
      const frozen = [];
      for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
        const f = kf + df, r = kr + dr, sq = FILES[f] + r;
        if ((df || dr) && f >= 0 && f < 8 && r >= 1 && r <= 8 && !(after[sq] && isWhite(after[sq]) === (game.turn() === 'w'))) frozen.push(sq);
      }
      events.push({ type: 'stalemate', square: ksq, frozen, color });
    }
  } catch { /* bad FEN: skip check detection */ }

  // Tactics made by the moved piece (octopus, fork, pin). Not after mate (that's the show) or castling.
  if (!mate && !castled) {
    try { events.push(...detectTactics(boardFromFen(fen), to, { before, from })); } catch { /* ignore */ }
    try { const pa = pinAttack(fen, to, Chess); if (pa) events.push(pa); } catch { /* ignore */ }
    try { const rd = removedDefender(before, boardFromFen(fen), to, color); if (rd) events.push(rd); } catch { /* ignore */ }
    try { if (kind === 'p') { const ca = counterattack(before, boardFromFen(fen), from, to, color); if (ca) events.push(ca); } } catch { /* ignore */ }
  }

  // Bigger moments (see moments.js). Pushed last: their banners matter more than a tactic's.
  if (!mate && !castled) {
    const after = boardFromFen(fen);
    try { const d = doubledRooks(before, after, from, to); if (d) events.push(d); } catch { /* ignore */ }
    try { const g = alekhineGun(before, after, color); if (g) events.push(g); } catch { /* ignore */ }
    try {
      const frozen = frozenPawns(after);
      if (frozen && !frozenPawns(before) && !events.some((e) => e.type === 'stalemate')) events.push({ type: 'frozen', squares: frozen, color });
    } catch { /* ignore */ }
    try { const sac = detectSacrifice(earlier, prevFen, fen, lm) || detectQueenSac(earlier, prevFen, fen, lm); if (sac) events.push(sac); } catch { /* ignore */ }
    try { const tp = tripledPawns(before, after); if (tp) events.push(tp); } catch { /* ignore */ }
  }
  // A new kind of endgame (rooks only, queens only, bishop against knight, or too little to mate), not after mate.
  if (!mate && !events.some((e) => e.type === 'stalemate')) {
    try {
      const now = endgameKind(boardFromFen(fen));
      if (now && now.kind !== endgameKind(before)?.kind) events.push({ type: 'endgame', ...now });
    } catch { /* ignore */ }
  }
  return events;
}

// Which sides ('k', 'q') could `color` still castle to before the move, with the king on `kingSq`?
// From the FEN's castling field (KQkq, or Chess960's file letters) when it has one. Lichess's game stream and TV
// feed send only the board and side to move: then assume standard castling if king and rook are still at home.
export function castleSides(fen, board, color, kingSq) {
  const field = fen.split(' ')[2];
  const home = color === 'w' ? '1' : '8';
  if (kingSq[1] !== home) return [];
  const own = (ch) => (color === 'w' ? ch === ch.toUpperCase() : ch === ch.toLowerCase());
  const sides = new Set();
  if (field !== undefined) {
    for (const ch of field === '-' ? '' : field) {
      if (!/[a-h]/i.test(ch) && !/[kq]/i.test(ch)) continue;
      if (!own(ch)) continue;
      const c = ch.toLowerCase();
      if (c === 'k' || c === 'q') sides.add(c);
      else sides.add(FILES.indexOf(c) > FILES.indexOf(kingSq[0]) ? 'k' : 'q');   // Chess960 rook file
    }
  } else if (kingSq[0] === 'e') {
    const rook = color === 'w' ? 'R' : 'r';
    if (board['h' + home] === rook) sides.add('k');
    if (board['a' + home] === rook) sides.add('q');
  }
  return [...sides];
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// No escape: the moved piece attacks a pinned piece worth more than itself, nothing can take the attacker, and
// the pinned piece has nowhere safe to go (e.g. a pawn pushed against a knight pinned to its king).
// Uses chess.js for legality, so pins and captures are judged exactly.
export function pinAttack(fen, to, Chess) {
  const board = boardFromFen(fen);
  const mover = board[to];
  if (!mover) return null;
  const color = isWhite(mover) ? 'w' : 'b', enemy = color === 'w' ? 'b' : 'w';
  const own = (p, c) => (c === 'w') === isWhite(p);
  const game = new Chess(withoutCastling(fen));
  if (game.turn() !== enemy) return null;
  if (game.moves({ verbose: true }).some((m) => m.to === to)) return null;   // the attacker can be taken
  const kind = mover.toLowerCase();
  for (const target of attacks(board, to)) {
    const tp = board[target];
    if (!tp || !own(tp, enemy) || tp.toLowerCase() === 'k' || VALUE[tp.toLowerCase()] <= VALUE[kind]) continue;
    // Pinned: a slider of ours sees through it to their king, or to their queen when the slider is cheaper.
    const without = { ...board };
    delete without[target];
    let pin = null;
    for (const [s, p] of Object.entries(board)) {
      if (!own(p, color) || !'brq'.includes(p.toLowerCase())) continue;
      const seen = attacks(without, s).filter((x) => !attacks(board, s).includes(x));
      const behind = seen.find((x) => board[x] && own(board[x], enemy) && (board[x].toLowerCase() === 'k' || (board[x].toLowerCase() === 'q' && VALUE[p.toLowerCase()] < 9 && tp.toLowerCase() !== 'q')));
      if (behind) { pin = { pinner: s, behind }; break; }
    }
    if (!pin) continue;
    // Nowhere safe to go: every legal move of the pinned piece lands on a square we attack.
    const escapes = game.moves({ square: target, verbose: true }).some((m) => {
      const g = new Chess(game.fen());
      g.move(m);
      if (g.isAttacked(m.to, color)) return false;
      // Pinned to the queen: it may legally step off the line, but that loses her, so it's only a way out if she is
      // still shielded, or if it comes with check or takes a queen.
      const after = boardFromFen(g.fen());
      const queenLost = after[pin.behind]?.toLowerCase() === 'q' && attacks(after, pin.pinner).includes(pin.behind);
      return !queenLost || g.inCheck() || m.captured === 'q';
    });
    if (escapes) continue;
    return { type: 'pinAttack', square: to, target, pinner: pin.pinner, behind: pin.behind, color, piece: kind };
  }
  return null;
}

// Lichess's speed for a time control (seconds): estimated game time = initial + 40 × increment.
export function speedOf(initial, increment = 0) {
  if (typeof initial !== 'number') return null;
  const est = initial + 40 * increment;
  return est < 30 ? 'ultraBullet' : est < 180 ? 'bullet' : est < 480 ? 'blitz' : est < 1500 ? 'rapid' : 'classical';
}

// When your clock counts as low (ms): the clock turns red and the board's edge pulses.
const LOW_CLOCK = { ultraBullet: 3000, bullet: 5000, blitz: 10000, rapid: 30000, classical: 60000, correspondence: 0 };
export function lowClockMs(speed) { return LOW_CLOCK[speed] ?? 10000; }

// Heartbeat strength (0..1) for `ms` left with a low-clock threshold of `low` ms: starts softly, full near zero.
export function lowTimeLevel(ms, low) {
  return low > 0 && ms != null && ms <= low ? Math.min(1, 1.15 - ms / low) : 0;
}

// True when the position itself ends the game: checkmate, stalemate, insufficient material or the 50-move rule.
// (Repetition needs the move history; Lichess's game-end message covers it.) Unknown variants count as not over.
export function positionOver(fen, Chess, { turnKnown = true } = {}) {
  if (!turnKnown) {
    // Placement only (some TV messages): only checkmate is safe to spot. A side that isn't to move can't be in
    // check, so trying both sides finds it; a wrong guess at stalemate could end a game that's still going.
    const place = fen.split(' ')[0];
    return ['w', 'b'].some((c) => { try { return new Chess(`${place} ${c} - - 0 1`).isCheckmate(); } catch { return false; } });
  }
  try { return new Chess(withoutCastling(fen)).isGameOver(); } catch { return false; }
}

// Which draw effect to show. Lichess only says "draw", so work out why from the positions of the game (oldest first):
// 'scales' when the board made it a draw (repetition, 50-move rule, not enough material), 'halves' when it didn't,
// so the players agreed. (With part of the game missing, a repetition can look like an agreement.)
export function drawStyle(fens, Chess) {
  const last = fens[fens.length - 1];
  if (!last) return 'scales';
  const key = (f) => f.split(' ').slice(0, 2).join(' ');
  if (fens.filter((f) => key(f) === key(last)).length >= 3 || Number(last.split(' ')[4]) >= 100) return 'scales';
  try { return new Chess(withoutCastling(last)).isInsufficientMaterial() ? 'scales' : 'halves'; } catch { return 'halves'; }
}

// Watching someone else's game: in the fast speeds the pulse would flick on and off with every move, so it waits
// until both players are low (3s UltraBullet, 5s bullet) and then stays on. Slower speeds follow the side to move.
// Bullet with increment: never. The increment keeps lifting the clocks back over the line, so it flickers.
const BOTH_LOW = { ultraBullet: 3000, bullet: 5000 };
export const noLowPulse = (speed, increment) => (speed === 'bullet' || speed === 'ultraBullet') && increment > 0;
export function watchLowLevel(wMs, bMs, toMove, speed, increment = 0) {
  if (noLowPulse(speed, increment)) return 0;
  const both = BOTH_LOW[speed];
  if (both) return wMs != null && bMs != null && Math.max(wMs, bMs) <= both ? lowTimeLevel(Math.min(wMs, bMs), both) : 0;
  return lowTimeLevel(toMove === 'white' ? wMs : bMs, lowClockMs(speed));
}

export function withoutCastling(fen) {
  const parts = fen.split(' ');
  if (parts.length > 2) parts[2] = '-';
  return parts.join(' ');
}

export function kingSquare(fen, color) {
  const target = color === 'w' ? 'K' : 'k';
  const board = boardFromFen(fen);
  return Object.keys(board).find((sq) => board[sq] === target);
}

// Square ("e4") -> {col,row} on screen, 0..7 from top-left, for a given orientation.
export function squareToCell(square, orientation) {
  const f = FILES.indexOf(square[0]);
  const r = Number(square[1]) - 1;
  return orientation === 'black' ? { col: 7 - f, row: r } : { col: f, row: 7 - r };
}

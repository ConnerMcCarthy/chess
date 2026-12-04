// Pure game logic: turns a Lichess stream update into visual events.
// No DOM here, so it can be tested in Node.

import { attackersOf, detectTactics, mateKind } from './tactics.js';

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
export function analyzeMove(prevFen, fen, lm, Chess) {
  if (!lm || !prevFen) return [];
  const from = lm.slice(0, 2);
  const to = lm.slice(2, 4);
  const before = boardFromFen(prevFen);
  const mover = before[from];
  if (!mover) return [];
  const color = isWhite(mover) ? 'w' : 'b';
  const kind = mover.toLowerCase();
  const events = [{ type: 'move', from, to, color, piece: kind }];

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

  if (lm.length === 5) events.push({ type: 'promotion', square: to, color, piece: lm[4] });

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
      events.push({ type: 'checkmate', square: ksq, winner: color, kind, ...(pawn && { pawn }) });
    } else if (game.inCheck()) {
      events.push({ type: 'check', square: kingSquare(fen, game.turn()), color });
    } else if (game.isStalemate()) {
      events.push({ type: 'stalemate' });
    }
  } catch { /* bad FEN: skip check detection */ }

  // Tactics made by the moved piece (octopus, fork, pin). Not after mate (that's the show) or castling.
  if (!mate && !castled) {
    try { events.push(...detectTactics(boardFromFen(fen), to, { before, from })); } catch { /* ignore */ }
  }
  return events;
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

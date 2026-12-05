import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { analyzeMove, squareToCell } from '../src/events.js';
import { DEMO_GAMES } from '../src/demo.js';

// Play SAN moves and return the event types for each.
function play(fen, sans) {
  const g = new Chess(fen);
  return sans.map((san) => {
    const before = g.fen();
    const m = g.move(san);
    return analyzeMove(before, g.fen(), m.from + m.to + (m.promotion || ''), Chess).map((e) => e.type);
  });
}
const START = new Chess().fen();

test('captures, check and mate', () => {
  const ev = play(START, ['e4', 'd5', 'exd5', 'Qxd5']);
  assert.deepEqual(ev[2], ['move', 'capture']);
  assert.deepEqual(play(START, ['f3', 'e5', 'g4', 'Qh4#'])[3], ['move', 'checkmate']);
  assert.deepEqual(play(START, ['e4', 'f6', 'Qh5+'])[2], ['move', 'check']);
});

test('en passant and promotion', () => {
  const ev = play('4k3/P7/8/3pP3/8/8/8/4K3 w - d6 0 1', ['exd6', 'Kd7', 'a8=Q']);
  assert.deepEqual(ev[0], ['move', 'capture']);
  assert.deepEqual(ev[2], ['move', 'promotion']);
});

test('castling in both Lichess formats, and not counted as a capture', () => {
  const f = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const g = new Chess(f); g.move('O-O');
  for (const lm of ['e1g1', 'e1h1']) {
    const ev = analyzeMove(f, g.fen(), lm, Chess);
    assert.deepEqual(ev.map((e) => e.type), ['move', 'castle']);
    assert.equal(ev[1].rookTo, 'f1');
  }
});

test('board orientation maps squares correctly', () => {
  assert.deepEqual(squareToCell('a1', 'white'), { col: 0, row: 7 });
  assert.deepEqual(squareToCell('a1', 'black'), { col: 7, row: 0 });
  assert.deepEqual(squareToCell('e4', 'white'), { col: 4, row: 4 });
});

test('demo games are legal and trigger their intended effects', () => {
  const types = DEMO_GAMES.flatMap((g) => play(g.fen, g.moves).flat());
  for (const t of ['capture', 'check', 'checkmate', 'castle', 'promotion']) assert.ok(types.includes(t), t);
});

test('castling lost: a check drives out a king that could still castle', () => {
  const types = (before, after, lm) => analyzeMove(before, after, lm, Chess).map((e) => e.type);
  // Rook check on the e-file, Black could still castle short.
  const ev = analyzeMove('4k2r/8/8/8/8/8/8/4R1K1 b k - 0 1', '7r/3k4/8/8/8/8/8/4R1K1 w - - 1 2', 'e8d7', Chess).find((e) => e.type === 'uncastled');
  assert.deepEqual(ev.lost, ['g8']);
  // Already lost the right: nothing.
  assert.ok(!types('4k2r/8/8/8/8/8/8/4R1K1 b - - 0 1', '7r/3k4/8/8/8/8/8/4R1K1 w - - 1 2', 'e8d7').includes('uncastled'));
  // Not in check: a voluntary king walk isn't "forced".
  assert.ok(!types('4k2r/8/8/8/8/8/8/R5K1 b k - 0 1', '7r/3k4/8/8/8/8/8/R5K1 w - - 1 2', 'e8d7').includes('uncastled'));
  // Lichess stream FENs have no castling field: inferred from king and rooks at home.
  const lichess = analyzeMove('r3k2r/8/8/8/8/8/8/4R1K1 b', 'r6r/3k4/8/8/8/8/8/4R1K1 w', 'e8d7', Chess).find((e) => e.type === 'uncastled');
  assert.deepEqual(lichess.lost.sort(), ['c8', 'g8']);
});

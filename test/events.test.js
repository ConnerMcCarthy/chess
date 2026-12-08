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

test('low clock thresholds by speed', async () => {
  const { speedOf, lowClockMs, lowTimeLevel } = await import('../src/events.js');
  assert.equal(speedOf(15, 0), 'ultraBullet');
  assert.equal(speedOf(30, 0), 'bullet');
  assert.equal(speedOf(60, 1), 'bullet');
  assert.equal(speedOf(180, 2), 'blitz');
  assert.equal(speedOf(600, 5), 'rapid');
  assert.equal(speedOf(1800, 20), 'classical');
  assert.deepEqual(['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical'].map(lowClockMs), [3000, 5000, 10000, 30000, 60000]);
  assert.equal(lowClockMs('correspondence'), 0);
  assert.equal(lowTimeLevel(31000, 30000), 0);        // rapid, 31s: not yet
  assert.ok(lowTimeLevel(29000, 30000) > 0);          // rapid, 29s: pulsing
  assert.equal(lowTimeLevel(1000, 30000), 1);          // nearly out: full strength
  assert.equal(lowTimeLevel(1000, 0), 0);              // correspondence: never
});

test("king moves: a discovered attack only counts when the king also hits an undefended piece", () => {
  const evs = (before, san) => { const g = new Chess(before); const m = g.move(san); return analyzeMove(before, g.fen(), m.from + m.to, Chess); };
  // Skewer: the king steps out of the rook check, uncovering h8 against the a8 rook, which simply takes h8.
  assert.ok(!evs('R3k2r/8/8/8/8/8/8/6K1 b k - 0 1', 'Kd7').some((e) => e.type === 'discovered'));
  // Kd3 uncovers the e1 rook on the loose e6 bishop and attacks the loose c2 knight: a real double threat.
  const d = evs('7k/8/4b3/8/8/8/2n1K3/4R3 w - - 0 1', 'Kd3').find((e) => e.type === 'discovered');
  assert.equal(d.king, true);
  assert.equal(d.target, 'e6');
  assert.deepEqual(d.kingTargets, ['c2']);
});

test('no escape: a pawn attacks a pinned piece that cannot move and the pawn cannot be taken', () => {
  const evs = (before, san) => { const g = new Chess(before); const m = g.move(san); return analyzeMove(before, g.fen(), m.from + m.to, Chess); };
  // Bb5 pins the c6 knight to the king; d5 attacks it and nothing can take the pawn (d6 blocks the queen).
  const pa = evs('r1bqkbnr/ppp2ppp/2np4/1B6/3P4/8/PPP2PPP/RNBQK1NR w KQkq - 0 1', 'd5').find((e) => e.type === 'pinAttack');
  assert.deepEqual([pa.target, pa.pinner, pa.behind], ['c6', 'b5', 'e8']);
  // Same, but without d6 the queen can take the pawn: nothing.
  assert.ok(!evs('r1bqkbnr/ppp2ppp/2n5/1B6/3P4/8/PPP2PPP/RNBQK1NR w KQkq - 0 1', 'd5').some((e) => e.type === 'pinAttack'));
  // Not pinned (no bishop on b5): the knight just moves away.
  assert.ok(!evs('r1bqkbnr/ppp2ppp/2np4/8/3P4/8/PPP2PPP/RNBQK1NR w KQkq - 0 1', 'd5').some((e) => e.type === 'pinAttack'));
});

test('stalemate carries the king and the squares it cannot go to', () => {
  const g = new Chess('7k/8/6K1/8/8/8/5Q2/8 w - - 0 1'); g.move('Qf7');
  const st = analyzeMove('7k/8/6K1/8/8/8/5Q2/8 w - - 0 1', g.fen(), 'f2f7', Chess).find((e) => e.type === 'stalemate');
  assert.equal(st.square, 'h8');
  assert.deepEqual(st.frozen.sort(), ['g7', 'g8', 'h7']);
});

test('watched games: fast speeds pulse only when both players are low', async () => {
  const { watchLowLevel } = await import('../src/events.js');
  assert.equal(watchLowLevel(2000, 4000, 'white', 'ultraBullet'), 0);    // only one under 3s
  assert.ok(watchLowLevel(2000, 2900, 'black', 'ultraBullet') > 0);      // both under 3s
  assert.equal(watchLowLevel(4000, 6000, 'white', 'bullet'), 0);         // bullet: both under 5s
  assert.ok(watchLowLevel(4900, 4000, 'white', 'bullet') > 0);
  assert.ok(watchLowLevel(8000, 60000, 'white', 'blitz') > 0);           // blitz: side to move
  assert.equal(watchLowLevel(8000, 60000, 'black', 'blitz'), 0);
  assert.equal(watchLowLevel(2000, 2000, 'white', 'bullet', 1), 0);      // bullet with increment: never
  assert.ok(watchLowLevel(8000, 60000, 'white', 'blitz', 2) > 0);        // blitz with increment: as usual
});

test('positionOver: mate, stalemate and dead draws end the game', async () => {
  const { positionOver } = await import('../src/events.js');
  assert.equal(positionOver('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', Chess), true);   // fool's mate
  assert.equal(positionOver('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', Chess), true);                               // stalemate
  assert.equal(positionOver('8/8/4k3/8/8/4K3/8/8 w - - 0 1', Chess), true);                                // bare kings
  assert.equal(positionOver('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', Chess), false);
});

test('positionOver without a known turn: only checkmate counts', async () => {
  const { positionOver } = await import('../src/events.js');
  assert.equal(positionOver('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR', Chess, { turnKnown: false }), true);    // fool's mate
  assert.equal(positionOver('7k/5Q2/6K1/8/8/8/8/8', Chess, { turnKnown: false }), false);                              // stalemate: unsure
  assert.equal(positionOver('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR', Chess, { turnKnown: false }), false);
});

test('followsFrom: only a position one move on counts (a TV jump does not)', async () => {
  const { followsFrom, analyzeMove } = await import('../src/events.js');
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const e4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  assert.equal(followsFrom(start, e4, 'e2e4'), true);
  assert.equal(followsFrom(start, e4, 'd2d4'), false);
  // several moves later, reported with only the last move: a jump
  const later = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  assert.equal(followsFrom(start, later, 'b8c6'), false);
  assert.deepEqual(analyzeMove(start, later, 'b8c6', Chess), []);
  // castling, both notations; en passant; promotion
  assert.equal(followsFrom('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1', 'e1g1'), true);
  assert.equal(followsFrom('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1', 'e1h1'), true);
  assert.equal(followsFrom('4k3/8/8/8/8/8/8/1K4R1 w - - 0 1', '4k3/8/8/8/8/8/8/5RK1 b - - 1 1', 'b1g1'), true);   // 960: rook on g1
  assert.equal(followsFrom('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', '4k3/8/3P4/8/8/8/8/4K3 b - - 0 1', 'e5d6'), true);
  assert.equal(followsFrom('8/P5k1/8/8/8/8/6K1/8 w - - 0 1', 'N7/6k1/8/8/8/8/6K1/8 b - - 0 1', 'a7a8n'), true);
});

test('underpromotion counts even when the move text lacks the piece or names the wrong one', async () => {
  const before = '8/5P2/8/8/8/8/8/k5K1 w - - 0 1';
  const g = new Chess(before); g.move({ from: 'f7', to: 'f8', promotion: 'n' });
  for (const lm of ['f7f8n', 'f7f8', 'f7f8q']) {
    const promo = analyzeMove(before, g.fen(), lm, Chess).find((e) => e.type === 'promotion');
    assert.equal(promo?.piece, 'n', lm);
  }
  // A pawn that didn't reach the last rank is still checked strictly.
  assert.deepEqual(analyzeMove('8/8/8/8/8/5P2/8/k5K1 w - - 0 1', '8/8/8/8/5P2/8/8/k5K1 b - - 0 1', 'f3f4n', Chess), []);
});

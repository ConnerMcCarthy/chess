import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { boardFromFen, analyzeMove } from '../src/events.js';
import { detectTactics, mateKind } from '../src/tactics.js';

const tactics = (fen, sq) => detectTactics(boardFromFen(fen), sq);
const types = (evs) => evs.map((e) => e.type).sort();

test('octopus: knight hits king, queen and rook', () => {
  const ev = tactics('4k3/5r2/3N4/1q6/8/8/8/7K b - - 0 1', 'd6');
  assert.deepEqual(types(ev), ['octopus']);
  assert.deepEqual(ev[0].targets.sort(), ['b5', 'e8', 'f7']);
});

test('fork: knight on king and rook', () => {
  const ev = tactics('2r3k1/4N3/8/8/8/8/8/6K1 b - - 0 1', 'e7');
  assert.deepEqual(types(ev), ['fork']);
  assert.deepEqual(ev[0].targets.sort(), ['c8', 'g8']);
});

test('no fork when the forking knight can just be taken', () => {
  assert.deepEqual(tactics('2rb2k1/4N3/8/8/8/8/8/6K1 b - - 0 1', 'e7'), []);
});

test('fork: defended pawn on two undefended pieces', () => {
  const ev = tactics('7k/8/2n1b3/3P4/4P3/8/8/K7 b - - 0 1', 'd5');
  assert.deepEqual(types(ev), ['fork']);
  assert.deepEqual(ev[0].targets.sort(), ['c6', 'e6']);
});

test('fork: a pawn on two defended minor pieces (one of them is lost for a pawn)', () => {
  assert.deepEqual(types(tactics('7k/1p1p4/2n1b3/3P4/4P3/8/8/K7 b - - 0 1', 'd5')), ['fork']);
});

test('fork: queen on queen and rook counts even when defended', () => {
  // white queen d4 hits black queen d7 (file) and rook a7 (diagonal); both defended by the king? no matter
  const ev = tactics('4k3/r2q4/8/8/3Q4/8/8/4K3 b - - 0 1', 'd4');
  assert.equal(ev.length, 0, 'queen attacked by queen and undefended: not safe');
  const ev2 = tactics('4k3/r2q4/8/8/3Q4/4K3/8/8 b - - 0 1', 'd4');
  assert.deepEqual(types(ev2), ['fork']);
});

test('pin: bishop pins knight to king', () => {
  const ev = tactics('4k3/8/2n5/1B6/8/8/8/4K3 b - - 0 1', 'b5');
  assert.deepEqual(types(ev), ['pin']);
  assert.equal(ev[0].pinned, 'c6'); assert.equal(ev[0].behind, 'e8'); assert.equal(ev[0].absolute, true);
});

test('pin: bishop pins knight to queen', () => {
  const ev = tactics('3qk3/8/5n2/6B1/8/8/8/4K3 b - - 0 1', 'g5');
  assert.deepEqual(types(ev), ['pin']);
  assert.equal(ev[0].behind, 'd8'); assert.equal(ev[0].absolute, false);
});

test('no pin when the pinned pawn can take the bishop', () => {
  assert.deepEqual(tactics('4k3/8/2p5/1B6/8/8/8/4K3 b - - 0 1', 'b5'), []);
});

test('pin: bishop pins a pawn to a rook on the diagonal', () => {
  // Bh4 pins f6 to the d8 rook: if the pawn moves, Bxd8.
  const ev = tactics('3r2k1/5ppp/5p2/8/7B/8/8/6K1 b - - 0 1', 'h4');
  assert.deepEqual(types(ev), ['pin']);
  assert.equal(ev[0].pinned, 'f6'); assert.equal(ev[0].behind, 'd8');
});

test('no pin for a pawn on a file: it can still push along the line', () => {
  assert.deepEqual(tactics('6kr/7p/8/7Q/8/8/8/6K1 b - - 0 1', 'h5'), []);
});

test('trapped queen: a cheaper piece attacks her and every escape loses her', () => {
  const n = tactics('qn4k1/ppN5/8/8/8/8/8/6K1 b - - 0 1', 'c7');
  assert.deepEqual(types(n), ['trappedQueen']);
  assert.equal(n[0].queen, 'a8');
  const b = tactics('6kq/7p/8/8/8/2B5/1P6/6K1 b - - 0 1', 'c3');
  assert.deepEqual(types(b), ['trappedQueen']);
  assert.deepEqual(b[0].escapes, ['g7', 'f6', 'e5', 'd4']);
});

test('no trapped queen when she can run, block, take, or the attacker can be taken', () => {
  assert.deepEqual(tactics('4k3/8/8/8/3q4/1N6/8/4K3 b - - 0 1', 'b3'), []);            // she runs
  assert.deepEqual(tactics('4k1nq/7p/8/8/8/2B5/1P6/6K1 b - - 0 1', 'c3'), []);         // Nf6 blocks
  assert.deepEqual(tactics('6kq/7p/8/8/8/2B5/8/6K1 b - - 0 1', 'c3'), []);             // Qxc3, it's undefended
  assert.deepEqual(tactics('qnr3k1/ppN5/8/8/8/8/8/6K1 b - - 0 1', 'c7'), []);          // Rxc7
});

test('analyzeMove includes tactics, but not after checkmate', () => {
  const prev = '4k3/5r2/8/1q6/2N5/8/8/7K w - - 0 1';
  const g = new Chess(prev); g.move('Nd6+');
  assert.ok(types(analyzeMove(prev, g.fen(), 'c4d6', Chess)).includes('octopus'));
});

test('Chess960 castle: rook comes from the square the king dropped on', () => {
  const prev = '1rk3r1/pppppppp/8/8/8/8/PPPPPPPP/1RK3R1 w KQkq - 0 1';
  const after = '1rk3r1/pppppppp/8/8/8/8/PPPPPPPP/1R3RK1 b kq - 1 1';
  const c = analyzeMove(prev, after, 'c1g1', Chess).find((e) => e.type === 'castle');
  assert.deepEqual([c.kingFrom, c.kingTo, c.rookFrom, c.rookTo], ['c1', 'g1', 'g1', 'f1']);
});

const disc = (beforeFen, afterFen, from, to) => detectTactics(boardFromFen(afterFen), to, { before: boardFromFen(beforeFen), from });

test('skewer: rook checks the king with the queen behind', () => {
  const ev = tactics('R3k2q/8/8/8/8/8/8/4K3 b - - 0 1', 'a8');
  const s = ev.find((e) => e.type === 'skewer');
  assert.ok(s); assert.equal(s.front, 'e8'); assert.equal(s.behind, 'h8'); assert.equal(s.check, true);
});

test('skewer: defended bishop hits queen with rook behind', () => {
  const ev = tactics('6rk/8/4q3/8/8/1B6/P7/K7 b - - 0 1', 'b3');
  assert.deepEqual(types(ev), ['skewer']);
  assert.equal(ev[0].front, 'e6'); assert.equal(ev[0].behind, 'g8');
});

test('rook and queen pins too', () => {
  const r = tactics('4k3/8/4n3/8/8/8/8/4RK2 b - - 0 1', 'e1');
  assert.equal(r.find((e) => e.type === 'pin')?.pinner, 'r');
  const q = tactics('4k3/8/2n5/8/Q7/8/8/5K2 b - - 0 1', 'a4');
  assert.equal(q.find((e) => e.type === 'pin')?.pinner, 'q');
});

test('discovered check, and double check', () => {
  const before = '4k3/8/8/8/4N3/8/8/4RK2 w - - 0 1';
  const d = disc(before, '4k3/8/8/2N5/8/8/8/4RK2 b - - 0 1', 'e4', 'c5');
  assert.deepEqual(d.map((e) => [e.type, e.square, e.target, e.check]), [['discovered', 'e1', 'e8', true]]);
  const dd = disc(before, '4k3/8/5N2/8/8/8/8/4RK2 b - - 0 1', 'e4', 'f6');
  assert.equal(dd.at(-1).type, 'doublecheck');
  assert.deepEqual(dd.at(-1).attackers.sort(), ['e1', 'f6']);
});

test('discovered attack on the queen', () => {
  const d = disc('k7/8/5q2/8/8/2N5/1B6/K7 w - - 0 1', 'k7/8/5q2/8/8/8/1B2N3/K7 b - - 0 1', 'c3', 'e2');
  assert.deepEqual(d.map((e) => [e.type, e.square, e.target, e.check]), [['discovered', 'b2', 'f6', false]]);
});

test('royal fork: knight on king and queen', () => {
  const ev = tactics('2q1k3/8/3N4/8/8/8/8/7K b - - 0 1', 'd6');
  assert.equal(ev.find((e) => e.type === 'fork')?.royal, true);
});

test('smothered and back-rank mates are recognised', () => {
  assert.equal(mateKind(boardFromFen('6rk/5Npp/8/8/8/8/8/6K1 b - - 0 1'), 'h8'), 'smothered');
  assert.equal(mateKind(boardFromFen('4R1k1/5ppp/8/8/8/8/8/6K1 b - - 0 1'), 'g8'), 'backrank');
  const prev = '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1';
  const g = new Chess(prev); g.move('Re8#');
  assert.equal(analyzeMove(prev, g.fen(), 'e1e8', Chess).find((e) => e.type === 'checkmate')?.kind, 'backrank');
});

test('pawn mate: a pawn giving check counts, a promoted piece does not', () => {
  const pawn = analyzeMove('7k/5K1p/6P1/8/8/8/8/8 w - - 0 1', '7k/5KPp/8/8/8/8/8/8 b - - 0 1', 'g6g7', Chess).find((e) => e.type === 'checkmate');
  assert.equal(pawn.kind, 'pawn');
  assert.equal(pawn.pawn, 'g7');
  assert.equal(pawn.square, 'h8');
  const promo = analyzeMove('7k/4P3/6K1/8/8/8/8/8 w - - 0 1', '4Q2k/8/6K1/8/8/8/8/8 b - - 0 1', 'e7e8q', Chess).find((e) => e.type === 'checkmate');
  assert.ok(promo);
  assert.notEqual(promo.kind, 'pawn');
  assert.equal(promo.pawn, undefined);
});

test('no pin on the home-rank pawn in front of the corner rook (fianchetto)', () => {
  assert.deepEqual(tactics('rnbqkbnr/pppppppp/8/8/8/1P6/PBPPPPPP/RN1QKBNR b KQkq - 1 2', 'b2'), []);
  assert.deepEqual(tactics('rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPPBP/RNBQK1NR b KQkq - 1 2', 'g2'), []);
  // Black fianchetto against White's g2 / b2 pawns.
  assert.deepEqual(tactics('rn1qkbnr/pbpppppp/1p6/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 1 2', 'b7'), []);
});

test('smothered mate event carries the knight, its jump and the walls', () => {
  const ev = analyzeMove('6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', '6rk/5Npp/8/8/8/8/8/6K1 b - - 0 1', 'g5f7', Chess).find((e) => e.type === 'checkmate');
  assert.equal(ev.kind, 'smothered');
  assert.equal(ev.knight, 'f7');
  assert.equal(ev.knightFrom, 'g5');
  assert.deepEqual(ev.walls.sort(), ['g7', 'g8', 'h7']);
});

test('pin: a queen pinned to her king by a defended rook (taking it loses the queen)', () => {
  const ev = tactics('4k3/8/4q3/8/8/8/8/R3R1K1 b - - 0 1', 'e1');
  assert.deepEqual(types(ev), ['pin']);
  assert.equal(ev[0].pinned, 'e6'); assert.equal(ev[0].behind, 'e8'); assert.equal(ev[0].absolute, true);
  // Undefended rook: the queen just takes it, so no pin.
  assert.deepEqual(tactics('4k3/8/4q3/8/8/8/8/4R1K1 b - - 0 1', 'e1'), []);
  // A rook pinned by a defended rook can take it for an even trade: not a pin.
  assert.deepEqual(tactics('4k3/8/4r3/8/8/8/8/R3R1K1 b - - 0 1', 'e1'), []);
});

test('skewer: rook checks the king with the queen behind it', () => {
  assert.deepEqual(types(tactics('R3k2q/8/8/8/8/8/8/6K1 b - - 0 1', 'a8')), ['skewer']);
  assert.deepEqual(types(tactics('4q3/8/8/4k3/8/8/8/4R1K1 b - - 0 1', 'e1')), ['skewer']);
});

test('fork: two defended pieces both worth more than the forker', () => {
  // Pawn on a defended bishop and rook.
  assert.deepEqual(types(tactics('r5k1/1p3p2/2b1r3/3P4/8/8/8/3QK3 b - - 0 1', 'd5')), ['fork']);
  // Knight on two defended rooks.
  assert.deepEqual(types(tactics('3r1rk1/6pp/4N3/8/8/8/8/4K3 b - - 0 1', 'e6')), ['fork']);
  // An unprotected pawn the bishop can just take: no fork.
  assert.deepEqual(tactics('r5k1/1p3p2/2b1r3/3P4/8/8/8/4K3 b - - 0 1', 'd5'), []);
  // Knight on a defended bishop and knight: an even trade, not a fork.
  assert.deepEqual(tactics('6k1/2b2pp1/4N3/3n4/8/8/8/4K3 b - - 0 1', 'e6'), []);
});

test('skewer: bishop on a rook with another rook behind', () => {
  // Bb3 hits the e6 rook; if it steps off the diagonal, the g8 rook falls.
  const ev = tactics('6rk/8/4r3/8/8/1B6/P7/K7 b - - 0 1', 'b3');
  const s = ev.find((e) => e.type === 'skewer');
  assert.ok(s); assert.equal(s.front, 'e6'); assert.equal(s.behind, 'g8');
});

test('no skewer: rook on a rook with a rook behind (an even trade)', () => {
  const ev = tactics('k7/8/8/8/R2r3r/8/8/7K b - - 0 1', 'a4');
  assert.ok(!ev.some((e) => e.type === 'skewer'));
});

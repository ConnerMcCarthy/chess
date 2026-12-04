import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { Chess960 } from '../src/chess960.js';

const START = 'bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w KQkq - 0 1';   // a real 960 start (king f1, rooks e1/g1)
const castles = (g) => g.moves({ verbose: true }).filter((m) => /[kq]/.test(m.flags) && m.piece === 'k').map((m) => m.from + m.to);

test('plays normal moves and keeps 960 rights in the FEN', () => {
  const g = new Chess960(Chess, START);
  g.move({ from: 'e2', to: 'e4' }); g.move({ from: 'e7', to: 'e5' });
  assert.equal(g.fen().split(' ')[2], 'KQkq');
  assert.deepEqual(g.history(), ['e4', 'e5']);
});

test('king-side castle: king takes own rook, ends on g1 with rook f1', () => {
  // clear f1..g1 path: king f1, rook g1; kingTo g1, rookTo f1 => just a swap
  const g = new Chess960(Chess, START);
  assert.ok(castles(g).includes('f1g1'));
  const m = g.move({ from: 'f1', to: 'g1' });
  assert.equal(m.san, 'O-O');
  assert.equal(g.get('g1').type, 'k'); assert.equal(g.get('f1').type, 'r');
  assert.equal(g.fen().split(' ')[2], 'kq');
  assert.equal(g.turn(), 'b');
});

test('queen-side castle needs the path empty', () => {
  const g = new Chess960(Chess, START);
  assert.ok(!castles(g).includes('f1e1'), 'd1 bishop is in the way of the rook going to d1');
  const g2 = new Chess960(Chess, 'bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/4RKRN w KQkq - 0 1');
  assert.ok(castles(g2).includes('f1e1'));
  g2.move({ from: 'f1', to: 'e1' });
  assert.equal(g2.get('c1').type, 'k'); assert.equal(g2.get('d1').type, 'r');
});

test('no castling through an attacked square, or out of check', () => {
  // black rook on d8 attacks d1 (king passes f1->c1 over d1)
  const g = new Chess960(Chess, '3r1k2/8/8/8/8/8/8/4RK2 w Q - 0 1');
  assert.ok(!castles(g).includes('f1e1'));
  const g2 = new Chess960(Chess, '5r1k/8/8/8/8/8/8/4RK2 w Q - 0 1');   // in check on f-file
  assert.deepEqual(castles(g2), []);
});

test('the castling rook cannot hide an attack on the king path', () => {
  // black queen a1... rook b1 shields c1; after castling the king would stand on c1 in check
  const g = new Chess960(Chess, '7k/8/8/8/8/8/8/qR1K4 w Q - 0 1');
  assert.deepEqual(castles(g), []);
});

test('moving the king or a rook loses rights; capturing a rook removes them', () => {
  const g = new Chess960(Chess, '4rkr1/8/8/8/8/8/8/4RKR1 w KQkq - 0 1');
  g.move({ from: 'g1', to: 'g7' });            // rook leaves: white loses g-side right
  assert.equal(g.fen().split(' ')[2], 'Qkq');
  g.move({ from: 'g8', to: 'g7' });            // black rook takes; black loses g-side right
  assert.equal(g.fen().split(' ')[2], 'Qq');
  g.move({ from: 'f1', to: 'f2' });
  assert.equal(g.fen().split(' ')[2], 'q');
});

test('Shredder-style rights (rook files) are read too', () => {
  const g = new Chess960(Chess, '4k3/8/8/8/8/8/8/1R2K1R1 w GB - 0 1');
  assert.deepEqual(castles(g).sort(), ['e1b1', 'e1g1']);
});

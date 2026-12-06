import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { analyzeMove } from '../src/events.js';
import { SQUARES, squaresFor, lineState, shuffled } from '../src/bingo-core.js';

const marks = (before, uci) => {
  const c = new Chess(before); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return squaresFor(analyzeMove(before, c.fen(), uci, Chess)).sort();
};

test('bingo: tactics mark their squares', () => {
  assert.deepEqual(marks('2r3k1/8/8/5N2/8/8/8/6K1 w - - 0 1', 'f5e7'), ['fork']);
  assert.deepEqual(marks('2q1k3/8/8/8/4N3/8/8/7K w - - 0 1', 'e4d6'), ['fork', 'royalFork']);
  assert.deepEqual(marks('8/5P2/8/8/8/8/8/k5K1 w - - 0 1', 'f7f8n'), ['underpromotion']);
  assert.deepEqual(marks('8/P5k1/8/8/8/8/6K1/8 w - - 0 1', 'a7a8q'), []);
  assert.deepEqual(marks('6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'g5f7'), ['smothered']);
  assert.deepEqual(marks('7k/8/6K1/8/8/8/5Q2/8 w - - 0 1', 'f2f7'), ['stalemate']);
  assert.deepEqual(marks('4k2r/8/8/8/8/8/8/4R1K1 b k - 0 1', 'e8d7'), ['castlingLost']);
});

test('bingo: lines and squares to go', () => {
  assert.equal(SQUARES.length, 16);
  assert.deepEqual(lineState(() => false), { done: [], toGo: 4 });
  const row = new Set([4, 5, 6]);
  assert.deepEqual(lineState((i) => row.has(i)), { done: [], toGo: 1 });
  row.add(7);
  assert.deepEqual(lineState((i) => row.has(i)).done, [1]);
  assert.deepEqual(lineState(() => true).toGo, 0);
  assert.deepEqual(lineState((i) => [0, 5, 10, 15].includes(i)).done, [8]);
  assert.deepEqual(shuffled().sort(), SQUARES.map((s) => s.id).sort());
});

test('bingo: a dealt card keeps rare squares off the diagonals and leaves winnable lines', async () => {
  const { dealCard, DIAGONAL_CELLS, TWO_LINE_CELLS, SQUARE_BY_ID, LINES } = await import('../src/bingo-core.js');
  for (let n = 0; n < 500; n++) {
    const card = dealCard();
    assert.equal(new Set(card).size, 16);
    card.forEach((id, i) => { if (SQUARE_BY_ID[id].tier === 'rare') assert.ok(TWO_LINE_CELLS.includes(i)); });
    for (const d of DIAGONAL_CELLS) assert.ok(d.filter((i) => SQUARE_BY_ID[card[i]].tier === 'common').length >= 2);
    assert.ok(LINES.filter((l) => l.every((i) => SQUARE_BY_ID[card[i]].tier !== 'rare')).length >= 2);
  }
});

test('material difference: trades cancel, leads add up', async () => {
  const { materialDiff } = await import('../src/material.js');
  const { boardFromFen } = await import('../src/events.js');
  const m = (fen) => materialDiff(boardFromFen(fen));
  assert.deepEqual(m('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), { w: { pieces: [], score: 0 }, b: { pieces: [], score: 0 } });
  assert.deepEqual(m('rnbqkbnr/ppp1pppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), { w: { pieces: ['p'], score: 1 }, b: { pieces: [], score: 0 } });   // pawn up
  // White's c1 bishop for Black's b8 knight: White is up the knight, Black the bishop, level on points.
  assert.deepEqual(m('r1bqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RN1QKBNR w KQkq - 0 1'), { w: { pieces: ['n'], score: 0 }, b: { pieces: ['b'], score: 0 } });
  assert.deepEqual(m('rnb1kbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBN1 w Qkq - 0 1'), { w: { pieces: ['q'], score: 3 }, b: { pieces: ['r', 'p'], score: 0 } });   // queen for rook + pawn
});

test('tacticKeys: every tactic with its variants, letters only', async () => {
  const { tacticKeys } = await import('../src/bingo-core.js');
  const keys = tacticKeys([
    { type: 'move', piece: 'n' },
    { type: 'capture', victim: 'q', epSquare: undefined },
    { type: 'fork', piece: 'n', royal: true, targets: ['e8', 'd8', 'a8'] },
    { type: 'checkmate', kind: 'smothered' },
    { type: 'sacrifice', piece: 'r', exchange: true },
    { type: 'castle', kingTo: 'c1' },
    { type: 'promotion', piece: 'n' },
    { type: 'doubledRooks', line: 'seventh' },
  ]);
  for (const k of ['move', 'capture', 'captureQueen', 'fork', 'forkByKnight', 'forkRoyal', 'forkTriple', 'checkmate', 'mateSmothered',
    'sacrifice', 'sacExchange', 'castle', 'castleLong', 'promotion', 'promoteKnight', 'doubledRooks', 'rooksSeventh']) assert.ok(keys.includes(k), k);
  assert.ok(keys.every((k) => /^[a-zA-Z]{1,24}$/.test(k)));
  assert.deepEqual(tacticKeys([{ type: 'checkmate', kind: null }]).sort(), ['checkmate', 'mateOther']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { analyzeMove } from '../src/events.js';
import { SQUARES, CARD_MIX, NOT_MOVES, squaresFor, tacticKeys, lineState, shuffled, dealCard } from '../src/bingo-core.js';

const marks = (before, uci) => {
  const c = new Chess(before); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return squaresFor(analyzeMove(before, c.fen(), uci, Chess)).sort();
};

test('bingo: tactics mark their squares, the general one and their own kind', () => {
  assert.deepEqual(marks('2r3k1/8/8/5N2/8/8/8/6K1 w - - 0 1', 'f5e7'), ['fork', 'knightFork']);
  assert.deepEqual(marks('2q1k3/8/8/8/4N3/8/8/7K w - - 0 1', 'e4d6'), ['fork', 'knightFork', 'royalFork']);
  assert.deepEqual(marks('8/5P2/8/8/8/8/8/k5K1 w - - 0 1', 'f7f8n'), ['insufficient', 'promotion', 'underpromotion']);   // K+N v K
  assert.deepEqual(marks('8/P5k1/8/8/8/8/6K1/8 w - - 0 1', 'a7a8q'), ['promotion']);
  assert.deepEqual(marks('6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'g5f7'), ['checkmate', 'smothered']);
  assert.deepEqual(marks('7k/8/6K1/8/8/8/5Q2/8 w - - 0 1', 'f2f7'), ['stalemate']);
  assert.deepEqual(marks('4k2r/8/8/8/8/8/8/4R1K1 b k - 0 1', 'e8d7'), ['castlingLost']);
  assert.deepEqual(marks('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6'), ['enPassant']);
});

test('bingo: game endings and engine verdicts mark their squares, count as tactics, not as moves', () => {
  for (const type of ['upset', 'zugzwang', 'resign', 'draw', 'scramble']) {
    assert.deepEqual(squaresFor([{ type }]), [type]);
    assert.deepEqual(tacticKeys([{ type }]), [type]);
    assert.ok(NOT_MOVES.has(type));
  }
});

test('bingo: the new effects mark their squares', () => {
  assert.deepEqual(squaresFor([{ type: 'removeDefender' }]), ['removeDefender']);
  assert.deepEqual(squaresFor([{ type: 'castleCheck' }, { type: 'check' }]), ['castleCheck']);
  assert.deepEqual(squaresFor([{ type: 'counterattack' }]), ['counterattack']);
  assert.deepEqual(squaresFor([{ type: 'queenTrade' }, { type: 'fork', piece: 'q', royal: false }]), ['queenTrade', 'fork', 'queenFork']);
  assert.deepEqual(squaresFor([{ type: 'sacrifice', piece: 'r', exchange: true }]), ['sacrifice', 'exchangeSac']);
  assert.deepEqual(squaresFor([{ type: 'sacrifice', piece: 'r' }]), ['sacrifice', 'exchangeSac']);
  assert.deepEqual(squaresFor([{ type: 'sacrifice', piece: 'q' }]), ['sacrifice', 'queenSac']);
  assert.deepEqual(squaresFor([{ type: 'sacrifice', piece: 'n' }]), ['sacrifice', 'knightSac']);
  assert.deepEqual(squaresFor([{ type: 'doubledRooks', line: 'seventh' }]), ['doubledRooks', 'pigs']);
  assert.deepEqual(squaresFor([{ type: 'discovered', check: true }]), ['discovered', 'discoveredCheck']);
  assert.deepEqual(squaresFor([{ type: 'skewer', check: true }]), ['skewer', 'skewerCheck']);
  assert.deepEqual(squaresFor([{ type: 'tripled' }]), ['tripled']);
  assert.deepEqual(squaresFor([{ type: 'trapped', trapped: 'r' }]), ['trapped']);
  assert.deepEqual(squaresFor([{ type: 'frozen' }]), ['frozen']);
  for (const [kind, id] of [['rook', 'rookEndgame'], ['queen', 'queenEndgame'], ['bishopKnight', 'bishopKnight'], ['insufficient', 'insufficient']]) {
    assert.deepEqual(squaresFor([{ type: 'endgame', kind }]), [id]);
  }
});

test('bingo: every square has a tier, and something marks it', () => {
  const tiers = { common: 0, medium: 0, rare: 0, legendary: 0 };
  for (const sq of SQUARES) { assert.ok(sq.tier in tiers, sq.id); tiers[sq.tier]++; }
  for (const [t, n] of Object.entries(CARD_MIX)) assert.ok(tiers[t] >= n, `${t}: ${tiers[t]} squares, a card needs ${n}`);
  // Each square id comes out of squaresFor for some event.
  const events = ['fork', 'octopus', 'pin', 'skewer', 'discovered', 'doublecheck', 'trappedQueen', 'trapped', 'pinAttack', 'uncastled', 'stalemate',
    'promotion', 'checkmate', 'sacrifice', 'doubledRooks', 'frozen', 'tripled', 'removeDefender', 'castleCheck', 'counterattack', 'queenTrade',
    'timeout', 'upset', 'zugzwang', 'resign', 'draw', 'scramble', 'fThree'].map((type) => ({ type }));
  const variants = [
    ...['q', 'n', 'r', 'p', 'b', 'k'].map((piece) => ({ type: 'fork', piece, royal: true, targets: [1, 2, 3] })),
    ...['n', 'b', 'r', 'q'].map((piece) => ({ type: 'sacrifice', piece })), { type: 'sacrifice', piece: 'r', exchange: true },
    { type: 'skewer', check: true }, { type: 'discovered', check: true, king: true }, { type: 'capture', epSquare: 'd5' },
    { type: 'promotion', piece: 'n' }, ...['smothered', 'pawn', 'backrank'].map((kind) => ({ type: 'checkmate', kind })),
    { type: 'doubledRooks', line: 'seventh' }, ...['rook', 'queen', 'bishopKnight', 'insufficient'].map((kind) => ({ type: 'endgame', kind })),
  ];
  const marked = new Set(squaresFor([...events, ...variants]));
  for (const sq of SQUARES) assert.ok(marked.has(sq.id), `nothing marks ${sq.id}`);
});

test('bingo: lines and squares to go', () => {
  assert.deepEqual(lineState(() => false), { done: [], toGo: 4 });
  const row = new Set([4, 5, 6]);
  assert.deepEqual(lineState((i) => row.has(i)), { done: [], toGo: 1 });
  row.add(7);
  assert.deepEqual(lineState((i) => row.has(i)).done, [1]);
  assert.deepEqual(lineState(() => true).toGo, 0);
  assert.deepEqual(lineState((i) => [0, 5, 10, 15].includes(i)).done, [8]);
  assert.deepEqual(shuffled().sort(), SQUARES.map((s) => s.id).sort());
});

test('bingo: a dealt card has the right mix, long shots off the diagonals, and winnable lines', async () => {
  const { DIAGONAL_CELLS, TWO_LINE_CELLS, SQUARE_BY_ID, LINES } = await import('../src/bingo-core.js');
  const seen = new Set();
  for (let n = 0; n < 2000; n++) {
    const card = dealCard();
    card.forEach((id) => seen.add(id));
    assert.equal(new Set(card).size, 16);
    assert.ok(card.every((id) => SQUARE_BY_ID[id]));
    const count = (t) => card.filter((id) => SQUARE_BY_ID[id].tier === t).length;
    for (const [t, k] of Object.entries(CARD_MIX)) assert.equal(count(t), k);
    const long = (id) => ['rare', 'legendary'].includes(SQUARE_BY_ID[id].tier);
    card.forEach((id, i) => { if (long(id)) assert.ok(TWO_LINE_CELLS.includes(i)); });
    for (const d of DIAGONAL_CELLS) assert.ok(d.filter((i) => SQUARE_BY_ID[card[i]].tier === 'common').length >= 2);
    assert.ok(LINES.filter((l) => l.every((i) => !long(card[i]))).length >= 2);
  }
  assert.equal(seen.size, SQUARES.length);   // every square turns up on some card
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

test('bingo: at most one voice-line square (THE ROOOOK, Never play f3) on a card, each still dealt', async () => {
  const { VOICE_SQUARES } = await import('../src/bingo-core.js');
  const each = Object.fromEntries(VOICE_SQUARES.map((id) => [id, 0]));
  for (let n = 0; n < 4000; n++) {
    const card = dealCard();
    const voiced = card.filter((id) => VOICE_SQUARES.includes(id));
    assert.ok(voiced.length <= 1, card.join());
    assert.equal(new Set(card).size, 16);
    voiced.forEach((id) => each[id]++);
  }
  for (const id of VOICE_SQUARES) assert.ok(each[id] > 100, `${id} dealt ${each[id]} times`);
});

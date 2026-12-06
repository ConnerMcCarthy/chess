import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { analyzeMove } from '../src/events.js';
import { isZugzwang, isUpset, scoreFor, nullMoveFen, scoreLabel, zugzwangCandidate, frozenPawns } from '../src/moments.js';
import { boardFromFen } from '../src/events.js';

// Play moves from fen; return the events of the last one (with the earlier positions passed in, as the views do).
function last(fen, moves, type) {
  const c = new Chess(fen), fens = [c.fen()];
  for (const m of moves) { c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); fens.push(c.fen()); }
  const events = analyzeMove(fens.at(-2), fens.at(-1), moves.at(-1), Chess, { earlier: fens.slice(0, -2) });
  return events.filter((e) => e.type === type);
}

test('sacrifices: bishop and knight for pawns, rook for the exchange or pawns', () => {
  assert.deepEqual(last('r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R2QK2R w KQ - 0 1', ['d3h7', 'g8h7'], 'sacrifice').map((e) => [e.piece, e.gained, e.color]), [['b', 1, 'w']]);
  assert.deepEqual(last('8/1p3k2/3p4/N7/8/8/8/4K3 w - - 0 1', ['a5b7', 'f7e7', 'b7d6', 'e7d6'], 'sacrifice').map((e) => [e.piece, e.gained]), [['n', 2]]);
  const ex = last('6k1/5ppp/5n2/8/8/8/6PP/5RK1 w - - 0 1', ['f1f6', 'g7f6'], 'sacrifice');
  assert.deepEqual(ex.map((e) => [e.piece, e.took, e.exchange]), [['r', 'n', true]]);
  assert.equal(last('r5k1/p5pp/8/8/8/8/6PP/R5K1 w - - 0 1', ['a1a7', 'a8a7'], 'sacrifice')[0]?.piece, 'r');
});

test('not sacrifices: fair trades, and pieces lost without grabbing anything', () => {
  assert.equal(last('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1', ['b5c6', 'd7c6'], 'sacrifice').length, 0);
  assert.equal(last('6k1/6pp/8/8/2n5/8/3B2PP/6K1 w - - 0 1', ['d2b4', 'c4b2'], 'sacrifice').length, 0);
  // No earlier positions given: nothing to compare with.
  const c = new Chess('r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R2QK2R w KQ - 0 1');
  c.move('Bxh7+'); const before = c.fen(); c.move('Kxh7');
  assert.equal(analyzeMove(before, c.fen(), 'g8h7', Chess).filter((e) => e.type === 'sacrifice').length, 0);
});

test('rooks doubled on a file or the seventh, once', () => {
  assert.deepEqual(last('6k1/8/8/8/8/8/4R3/R5K1 w - - 0 1', ['a1e1'], 'doubledRooks').map((e) => [e.line, e.lead]), [['file', 'e2']]);
  assert.deepEqual(last('6k1/R7/8/8/8/8/8/1R4K1 w - - 0 1', ['b1b7'], 'doubledRooks').map((e) => e.line), ['seventh']);
  assert.equal(last('6k1/8/8/8/8/8/4R3/4R1K1 w - - 0 1', ['e2e5'], 'doubledRooks').length, 0);   // already doubled
  assert.equal(last('6k1/8/8/8/8/4n3/4R3/R5K1 w - - 0 1', ['a1a2'], 'doubledRooks').length, 0);
});

test('frozen pawns: every pawn blocked or would hang, fired when it locks', () => {
  assert.equal(last('4k3/8/8/2p1p3/1pPpPp2/1P1P4/5P2/4K3 w - - 0 1', ['f2f3'], 'frozen').length, 1);
  assert.equal(last('4k3/8/8/2p1p3/1pPpPp2/1P1P1P2/8/4K3 w - - 0 1', ['e1e2'], 'frozen').length, 0);   // was already
  assert.equal(frozenPawns(boardFromFen('4k3/p7/8/2p1p3/1pPpPp2/1P1P1P2/8/4K3 w - - 0 1')), null);    // a7 can move
  assert.equal(frozenPawns(boardFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')), null);
});

test('engine helpers: zugzwang and upset rules', () => {
  assert.equal(isZugzwang(-400, 0), true);        // moving loses, passing holds
  assert.equal(isZugzwang(0, 600), true);         // forced to give up a win
  assert.equal(isZugzwang(-600, -300), false);    // just lost either way
  assert.equal(isZugzwang(100, 400), false);
  assert.equal(isUpset(350), true);
  assert.equal(isUpset(120), false);
  assert.equal(scoreFor({ cp: 250 }, 'b'), -250);
  assert.equal(scoreFor({ mate: -3 }, 'b'), 10000);
  assert.equal(scoreLabel(420), '+4.2');
  assert.equal(scoreLabel(10000, { mate: 3 }), 'MATE IN 3');
  assert.equal(nullMoveFen('8/8/8/8/8/4k3/4p3/4K3 w - - 3 60'), '8/8/8/8/8/4k3/4p3/4K3 b - - 0 1');
  assert.equal(zugzwangCandidate(boardFromFen('8/8/8/8/8/4k3/4p3/4K3 w - - 0 1')), true);
  assert.equal(zugzwangCandidate(boardFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')), false);
});

test('doubled rooks cooldown: the same side waits more than 6 own moves, no per-game cap', async () => {
  const { limitPerGame } = await import('../src/moments.js');
  const seen = {};
  const fired = [];
  // 60 plies; White doubles on every one of its moves (odd plies), Black every 4th ply. A pin every ply.
  for (let ply = 1; ply <= 60; ply++) {
    const evs = [{ type: 'pin' }];
    if (ply % 2 === 1) evs.push({ type: 'doubledRooks', color: 'w' });
    if (ply % 4 === 0) evs.push({ type: 'doubledRooks', color: 'b' });
    for (const e of limitPerGame(evs, seen)) fired.push({ ...e, ply });
  }
  const w = fired.filter((e) => e.type === 'doubledRooks' && e.color === 'w').map((e) => e.ply);
  const b = fired.filter((e) => e.type === 'doubledRooks' && e.color === 'b').map((e) => e.ply);
  assert.deepEqual(w, [1, 15, 29, 43, 57]);   // 7 own moves apart: more than 4 a game is fine now
  assert.deepEqual(b, [4, 20, 36, 52]);       // each side has its own cooldown
  assert.equal(fired.filter((e) => e.type === 'pin').length, 60);
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'w' }], {}).length, 1);   // a new game starts over
  // Frozen pawns: once a game, however often the structure locks again.
  const s3 = {};
  assert.equal(limitPerGame([{ type: 'frozen' }], s3).length, 1);
  for (let i = 0; i < 30; i++) assert.equal(limitPerGame([{ type: 'frozen' }], s3).length, 0);
  assert.equal(limitPerGame([{ type: 'frozen' }], {}).length, 1);
  // Pigs on the seventh fire inside the cooldown, and restart it.
  const s2 = {};
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'w', line: 'file' }], s2).length, 1);
  limitPerGame([], s2);
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'w', line: 'seventh' }], s2).length, 1);
  limitPerGame([], s2);
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'w', line: 'file' }], s2).length, 0);
  // ...but only once a game, for either side.
  for (let i = 0; i < 20; i++) limitPerGame([], s2);
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'w', line: 'seventh' }], s2).length, 0);
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'b', line: 'seventh' }], s2).length, 0);
  assert.equal(limitPerGame([{ type: 'doubledRooks', color: 'b', line: 'file' }], s2).length, 1);
});

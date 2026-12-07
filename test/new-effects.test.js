import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { analyzeMove, boardFromFen } from '../src/events.js';
import { endgameKind, limitPerGame, detectQueenSac } from '../src/moments.js';
import { tacticKeys } from '../src/bingo-core.js';

const play = (before, uci, earlier) => {
  const c = new Chess(before);
  c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return analyzeMove(before, c.fen(), uci, Chess, { earlier });
};
const find = (evs, type) => evs.find((e) => e.type === type);

test('forced queen trade: a queen checking the king and hitting the queen, defended, is not a royal fork', () => {
  const evs = play('4k3/q7/8/8/8/8/8/R2QK3 w - - 0 1', 'd1a4');
  assert.deepEqual(find(evs, 'queenTrade'), { type: 'queenTrade', square: 'a4', queen: 'a7', king: 'e8', color: 'w' });
  assert.equal(find(evs, 'fork').royal, false);
  // A knight doing the same is still a royal fork.
  assert.equal(find(play('2q1k3/8/8/8/4N3/8/8/7K w - - 0 1', 'e4d6'), 'fork').royal, true);
});

test('trapped knight: a pawn attacks it and every square it can go to is covered', () => {
  const t = find(play('4k3/1p6/8/n2P4/8/3P4/PPP5/4K3 w - - 0 1', 'b2b4'), 'trapped');
  assert.equal(t.trapped, 'n');
  assert.equal(t.target, 'a5');
  assert.deepEqual(t.escapes.sort(), ['b3', 'c4', 'c6']);
  // With c6 free it gets away.
  assert.equal(find(play('4k3/1p6/8/n7/8/3P4/PPP5/4K3 w - - 0 1', 'b2b4'), 'trapped'), undefined);
});

test('removing the defender: taking the only guard leaves the piece it guarded hanging', () => {
  const rd = find(play('4k3/8/2n5/1B2b3/8/8/8/4R1K1 w - - 0 1', 'b5c6'), 'removeDefender');
  assert.equal(rd.target, 'e5');
  assert.deepEqual(rd.attackers, ['e1']);
  assert.equal(rd.defender, 'n');
  // A second guard on e5 (the d6 pawn): nothing removed.
  assert.equal(find(play('4k3/8/2np4/1B2b3/8/8/8/4R1K1 w - - 0 1', 'b5c6'), 'removeDefender'), undefined);
  // A pawn can take the bishop back, but Bxc6 dxc6 Rxe5 still wins a piece: it counts.
  assert.ok(find(play('4k3/3p4/2n5/1B2b3/8/8/8/4R1K1 w - - 0 1', 'b5c6'), 'removeDefender'));
});

test('castling with check', () => {
  const evs = play('3k4/8/8/8/8/8/8/R3K3 w Q - 0 1', 'e1c1');
  assert.deepEqual(find(evs, 'castleCheck'), { type: 'castleCheck', rook: 'd1', king: 'd8', color: 'w' });
  assert.equal(find(play('4k3/8/8/8/8/8/8/R3K3 w Q - 0 1', 'e1c1'), 'castleCheck'), undefined);
});

test('counterattack: a pawn push hits a piece while our attacked piece is left hanging', () => {
  const ca = find(play('4k3/8/8/5n2/4p3/3B4/6P1/4K3 w - - 0 1', 'g2g4'), 'counterattack');
  assert.deepEqual(ca.targets, ['f5']);
  assert.equal(ca.threatened, 'd3');
  // Nothing of ours under attack: just a pawn push.
  assert.equal(find(play('4k3/8/8/5n2/8/3B4/6P1/4K3 w - - 0 1', 'g2g4'), 'counterattack'), undefined);
  // Stream game 41Z8fSba, 39. h5 hits the g6 rook, but the g4 bishop isn't really attacked: the f5 pawn is pinned
  // to its king by the queen on f3.
  assert.equal(find(play('6r1/8/p2qpkrp/1p2Rpp1/2pP2BP/2P2Q2/PP3PP1/6K1 w - - 2 39', 'h4h5'), 'counterattack'), undefined);
});

test('queen sacrifice: Qxf7+ Kxf7', () => {
  const sac = find(play('4k3/5Q2/8/8/8/8/8/R3K3 b - - 0 1', 'e8f7', ['4k3/5p2/8/7Q/8/8/8/R3K3 w - - 0 1']), 'sacrifice');
  assert.equal(sac.piece, 'q');
  assert.equal(sac.check, true);
  assert.ok(tacticKeys([sac]).includes('sacQueen'));
  // A queen trade (taken by a queen, taken back) isn't one.
  assert.equal(find(play('4k3/3q4/8/8/3Q4/8/3R4/4K3 b - - 0 1', 'd7d4', ['4k3/3q4/8/8/8/8/3R4/3QK3 w - - 0 1']), 'sacrifice'), undefined);
});

test('tripled pawns, once they form', () => {
  const tp = find(play('4k3/8/8/8/2n5/1PP5/2P5/4K3 w - - 0 1', 'b3c4'), 'tripled');
  assert.deepEqual(tp, { type: 'tripled', squares: ['c2', 'c3', 'c4'], color: 'w' });
});

test('endgame kinds', () => {
  assert.equal(find(play('4k3/8/8/3r4/8/8/3n4/3RK3 w - - 0 1', 'd1d2'), 'endgame').kind, 'rook');
  assert.equal(endgameKind(boardFromFen('4k3/pp6/8/8/8/8/PP6/3QK2q w - - 0 1')).kind, 'queen');
  assert.equal(endgameKind(boardFromFen('4k3/pp4n1/8/8/8/8/PP6/3BK3 w - - 0 1')).kind, 'bishopKnight');
  assert.equal(endgameKind(boardFromFen('4k3/8/8/8/8/8/8/3NK3 w - - 0 1')).kind, 'insufficient');
  assert.equal(endgameKind(boardFromFen('4k3/8/8/8/8/8/8/3RK3 w - - 0 1')), null);   // a rook can mate
  assert.equal(endgameKind(boardFromFen('r3k3/8/8/8/8/8/8/R2QK3 w - - 0 1')), null);
  // Each kind once a game.
  const seen = {};
  assert.equal(limitPerGame([{ type: 'endgame', kind: 'rook' }], seen).length, 1);
  assert.equal(limitPerGame([{ type: 'endgame', kind: 'rook' }], seen).length, 0);
  assert.equal(limitPerGame([{ type: 'endgame', kind: 'insufficient' }], seen).length, 1);
  assert.deepEqual(tacticKeys([{ type: 'endgame', kind: 'rook' }]), ['endgame', 'endgameRook']);
});

test('removing the defender: Nxf7 takes the pawn guarding the g6 knight; the king can retake but Q and B still win it', () => {
  // TheRealGenghisKhan game l78B2xDU, 14. Nxf7 (Rxf7 15. Qxg6).
  const rd = find(play('r1bq1rk1/pp3pp1/2n1p1np/6NQ/3P4/P1PB4/5PPP/R1B2RK1 w - - 0 14', 'g5f7'), 'removeDefender');
  assert.ok(rd); assert.equal(rd.target, 'g6');
});

test('never play f3: the f-pawn one-step push, either colour, nothing else', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.ok(play(start, 'f2f3').some((e) => e.type === 'fThree'));
  assert.ok(!play(start, 'f2f4').some((e) => e.type === 'fThree'));
  const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  assert.ok(play(afterE4, 'f7f6').some((e) => e.type === 'fThree' && e.color === 'b'));
  assert.ok(tacticKeys(play(start, 'f2f3')).includes('fThree'));   // counted (letters only, as the tally needs)
});

test('queen sac: not when taking her leaves insufficient material', () => {
  const sac = (start, mv1, mv2) => {
    const c = new Chess(start); c.move(mv1); const prev = c.fen(); const m = c.move(mv2);
    return detectQueenSac([start], prev, c.fen(), m.from + m.to);
  };
  // Qd5+ Kxd5: only the kings are left, a draw.
  assert.equal(sac('8/8/8/4k3/8/8/8/3QK3 w - - 0 1', 'Qd5+', 'Kxd5'), null);
  // The same with a rook still on the board: a real queen sac.
  assert.equal(sac('8/8/8/4k3/8/8/8/R2QK3 w - - 0 1', 'Qd5+', 'Kxd5')?.piece, 'q');
});

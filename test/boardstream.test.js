import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { BoardStreamAdapter } from '../src/boardstream.js';
import { analyzeMove } from '../src/events.js';

const full = (moves, extra = {}) => ({
  type: 'gameFull', id: 'abc', initialFen: 'startpos',
  white: { id: 'me' }, black: { id: 'opp' },
  state: { type: 'gameState', moves, wtime: 180000, btime: 180000, status: 'started', ...extra },
});
const state = (moves, extra = {}) => ({ type: 'gameState', moves, wtime: 9000, btime: 170000, status: 'started', ...extra });

test('gameFull sets a silent baseline, gameState emits each new move with clocks in seconds', () => {
  const a = new BoardStreamAdapter(Chess, 'white');
  const first = a.feed(full('e2e4 e7e5'));
  assert.equal(first[0].myColor, 'white');
  assert.equal(first[1].lm, undefined);                 // no effects for moves played before we joined
  assert.equal(first[1].fen, new Chess('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2').fen());
  const next = a.feed(state('e2e4 e7e5 g1f3 b8c6'));
  assert.deepEqual(next.map((m) => m.lm), ['g1f3', 'b8c6']);
  assert.equal(next[0].wc, 9);
});

test('king-to-rook castling is converted and still detected as castling', () => {
  const a = new BoardStreamAdapter(Chess, 'white');
  const pre = 'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6';
  const base = a.feed(full(pre)).at(-1).fen;
  const [m] = a.feed(state(pre + ' e1h1'));
  assert.equal(m.lm, 'e1g1');
  assert.ok(analyzeMove(base, m.fen, m.lm, Chess).some((e) => e.type === 'castle'));
});

test('takeback rebuilds the position without firing effects', () => {
  const a = new BoardStreamAdapter(Chess, 'black');
  a.feed(full('e2e4 e7e5 d2d4'));
  const out = a.feed(state('e2e4 e7e5'));
  assert.equal(out.length, 1);
  assert.equal(out[0].lm, undefined);
});

test('game end status is passed through', () => {
  const a = new BoardStreamAdapter(Chess, 'white');
  a.feed(full('e2e4'));
  const out = a.feed(state('e2e4', { status: 'resign', winner: 'white' }));
  assert.deepEqual(out.at(-1), { status: 'resign', winner: 'white' });
});

test('draw offers and chat produce no moves', () => {
  const a = new BoardStreamAdapter(Chess, 'white');
  a.feed(full('e2e4'));
  assert.ok(a.feed(state('e2e4', { wdraw: true })).every((m) => !m.lm));
  assert.deepEqual(a.feed({ type: 'chatLine', text: 'hi' }), []);
});

test('passes on the speed and move count (for the low-clock warning)', () => {
  const a = new BoardStreamAdapter(Chess, 'white');
  const first = a.feed({ ...full('e2e4 e7e5'), speed: 'blitz' });
  assert.equal(first[0].speed, 'blitz');
  assert.equal(first.at(-1).turns, 2);
  const next = a.feed(state('e2e4 e7e5 g1f3'));
  assert.equal(next[0].turns, 3);
});

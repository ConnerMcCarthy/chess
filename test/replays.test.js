import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worthReplay, momentIndex, oneIn, ratesFrom, ONE_IN } from '../src/play/replays.js';

test('replays: rare and legendary chances multiply; the game must be rarer than 1 in ONE_IN', () => {
  const m = (id, tier) => ({ id, tier });
  assert.equal(Math.round(oneIn({ moments: [m('octopus', 'legendary')] })), 100);
  assert.ok(!worthReplay({ moments: [m('octopus', 'legendary')] }));                                 // a lone legendary: 1 in 100
  assert.ok(!worthReplay({ moments: [m('enPassant', 'rare'), m('enPassant', 'rare')] }));            // repeats count once
  assert.ok(!worthReplay({ moments: [m('octopus', 'legendary'), m('pigs', 'rare')] }));              // 1 in 2,000
  assert.ok(worthReplay({ moments: [m('octopus', 'legendary'), m('stalemate', 'legendary')] }));     // 1 in 10,000
  assert.ok(worthReplay({ moments: [m('enPassant', 'rare'), m('pigs', 'rare'), m('fThree', 'rare')] }));   // 1 in 8,000
  assert.ok(ONE_IN > 2000);
});

test('replays: counted rates replace tier rates once a square has 10 sightings', () => {
  const rates = ratesFrom({ speeds: [{ games: 100, squares: [{ id: 'pigs', n: 20 }, { id: 'fThree', n: 3 }] }] });
  assert.deepEqual(rates, { pigs: 0.2 });
  assert.equal(Math.round(oneIn({ moments: [{ id: 'pigs', tier: 'rare' }, { id: 'fThree', tier: 'rare' }] }, rates)), 100);
});

test('replays: a moment is found by its board, in order; none recorded means the end', () => {
  const nodes = [{ fen: 'a w' }, { fen: 'b b' }, { fen: 'c w' }, { fen: 'b b' }, { fen: 'd w' }];
  assert.equal(momentIndex(nodes, [{ fen: 'b b - - 0 1' }], 0), 1);
  assert.equal(momentIndex(nodes, [{ fen: 'c' }, { fen: 'b' }], 1), 3);   // the second b, after c
  assert.equal(momentIndex(nodes, [{ fen: null }], 0), 4);
});

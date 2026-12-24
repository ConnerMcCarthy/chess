import test from 'node:test';
import assert from 'node:assert/strict';
import { findStories, gameScore, judgeStory, rankStories, winChance, LIST_FROM } from '../src/play/interest.js';

const mate = (moves, winner = 'white') => ({ moves, winner, status: 'mate' });
const titles = (g) => findStories(g).map((s) => s.title);
const good = { best: 90, second: 50, played: 90 };
const score = (g, answer = good) => gameScore(findStories(g).map((s) => judgeStory(s, answer)).filter(Boolean));

const LEGAL = mate('e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1 Bxf7+ Ke7 Nd5#');
const OPERA = mate('e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#');
const LASKER = mate('d4 e6 Nf3 f5 Nc3 Nf6 Bg5 Be7 Bxf6 Bxf6 e4 fxe4 Nxe4 b6 Ne5 O-O Bd3 Bb7 Qh5 Qe7 Qxh7+ Kxh7 Nxf6+ Kh6 Neg4+ Kg5 h4+ Kf4 g3+ Kf3 Be2+ Kg2 Rh2+ Kg1 Kd2#');

test('interest: a queen sacrifice that mates is found and makes the list', () => {
  assert.ok(titles(LEGAL).includes('Queen sacrifice, mate in 3'));
  assert.ok(titles(OPERA).includes('Queen sacrifice, mate in 2'));
  assert.ok(score(LEGAL) >= LIST_FROM && score(OPERA) >= LIST_FROM);
});

test('interest: Lasker against Thomas is a king hunt, a queen sacrifice and a mate by the king', () => {
  const t = titles(LASKER);
  assert.ok(t.some((x) => /^King hunt/.test(x)), t.join('; '));
  assert.ok(t.some((x) => /^Queen sacrifice, mate/.test(x)));
  assert.ok(t.some((x) => /king moves/.test(x)));
  assert.equal(score(LASKER), 100);
  assert.equal(rankStories(findStories(LASKER).map((s) => judgeStory(s, good))).length, 1);   // all one sequence
});

test('interest: ordinary games and plain blunders score nothing', () => {
  assert.equal(score(mate('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#')), 0);                                     // scholar's mate
  assert.equal(score({ moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Nf6', winner: 'white', status: 'resign' }), 0);   // a trade
  assert.equal(score({ moves: 'e4 e5 Qh5 Nf6 Qxe5+ Be7 Qxe7+ Qxe7', winner: 'black', status: 'resign' }), 0);       // a queen thrown away
});

test('interest: the engine throws out sacrifices that only worked by luck', () => {
  const s = findStories(LEGAL).find((x) => x.kind === 'sacrifice');
  assert.equal(judgeStory(s, { best: 80, second: 60, played: 40 }), null);
  assert.equal(judgeStory(s, null), null);
  assert.ok(judgeStory(s, good).only);
  assert.ok(judgeStory(s, good).points > judgeStory(s, { best: 99, second: 98, played: 99 }).points);   // everything won
});

test('interest: promoting to a knight for the fork counts, to a rook for show does not', () => {
  const fen = '8/2q1P3/8/8/8/6k1/8/K7 w - - 0 1';
  assert.ok(findStories({ moves: 'e8=N+ Kf7 Nxc7', winner: 'white', status: 'resign', startFen: '8/2q1P1k1/8/8/8/8/8/K7 w - - 0 1' }).some((s) => /Promotes to a knight with a fork/.test(s.title)));
  assert.deepEqual(findStories({ moves: 'e8=R Kf4', status: 'outoftime', startFen: fen }), []);
});

test('interest: winning chances', () => {
  assert.equal(winChance({ cp: 0 }), 50);
  assert.equal(winChance({ mate: 3 }), 100);
  assert.equal(winChance({ mate: -1 }), 0);
});

test('interest: a queen left hanging and taken back two moves later is a trade', () => {
  const g = { moves: 'Kxf6 Qxe4 Kg7 f3 Bxe4 f4 Bf5 Kf2', winner: 'black', status: 'resign', startFen: '4r3/5pk1/p1b2Pp1/8/2p1q2p/7P/P4PQ1/6K1 b - - 0 46' };
  assert.ok(!titles(g).some((t) => /sacrifice/.test(t)), titles(g).join('; '));
});

test('interest: a rook for a knight is an exchange sacrifice, worth less than a whole rook', () => {
  const ex = { moves: 'Rxc3 bxc3 Ne2+ Kh1 Nxc3 Kg1 Nxa2 Kh1', winner: 'black', status: 'resign', startFen: '2r3k1/5ppp/8/8/3n4/2N5/PPP3PP/6K1 b - - 0 1' };
  assert.ok(titles(ex).some((t) => /^Exchange sacrifice/.test(t)), titles(ex).join('; '));
});

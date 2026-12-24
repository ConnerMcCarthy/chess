import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { analyzeMove, pinAttack } from '../src/events.js';
import { endgameKind, limitPerGame } from '../src/moments.js';
import { boardFromFen } from '../src/events.js';
import { Effects } from '../src/effects.js';

const after = (fen, uci) => { const c = new Chess(fen); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); return c.fen(); };
const events = (fen, uci) => analyzeMove(fen, after(fen, uci), uci, Chess);
const types = (fen, uci) => events(fen, uci).map((e) => e.type);

test('no escape fires for a piece pinned to its queen', () => {
  const fen = 'r1b1kbnr/pppq1ppp/2np4/1B6/3P4/8/PPP2PPP/RNBQK1NR w KQkq - 0 1';
  const e = events(fen, 'd4d5').find((x) => x.type === 'pinAttack');
  assert.equal(e?.target, 'c6');
  assert.equal(e.behind, 'd7');
});

test('no escape: a pinned piece that gets away with check, or still shields the queen, has an escape', () => {
  // The knight on c6 is pinned to d7 but Nd4-type jumps with check to the king on e2 save it.
  assert.equal(pinAttack(after('4k3/3q4/2n5/1B6/3P4/8/4K3/8 w - - 0 1', 'd4d5'), 'd5', Chess), null);
  // A bishop pinned on the diagonal can slide along it, off the attacked square, still covering the queen.
  assert.equal(pinAttack(after('q3k3/8/2b5/8/3P2B1/8/6B1/4K3 w - - 0 1', 'd4d5'), 'd5', Chess), null);
});

test("Alekhine's gun: queen behind two rooks on a file, once", () => {
  const e = events('2r3k1/pp3ppp/8/8/8/2R5/PPR2PPP/3Q2K1 w - - 0 1', 'd1c1').find((x) => x.type === 'alekhineGun');
  assert.deepEqual([e.squares, e.target, e.color], [['c1', 'c2', 'c3'], 'c8', 'w']);
  assert.ok(!types('2r3k1/pp3ppp/8/8/8/2R5/PPR2PPP/2Q3K1 w - - 0 1', 'c3c4').includes('alekhineGun'));   // already stacked
  assert.ok(!types('6k1/8/8/8/2Q5/2R5/3R4/6K1 w - - 0 1', 'd2c2').includes('alekhineGun'));             // queen in front
  assert.ok(types('2q3k1/2r5/3r4/8/8/8/8/6K1 b - - 0 1', 'd6c6').includes('alekhineGun'));               // Black, downwards
  const seen = {};
  assert.equal(limitPerGame([e], seen).length, 1);
  assert.equal(limitPerGame([e], seen).length, 0);
});

test('knight endgame', () => {
  assert.equal(endgameKind(boardFromFen('4k3/5ppp/8/3n4/8/2N5/5PPP/4K3 w - - 0 1')).kind, 'knight');
  assert.equal(endgameKind(boardFromFen('4k3/5ppp/8/3n4/8/2B5/5PPP/4K3 w - - 0 1')).kind, 'bishopKnight');
});

// An Effects with a do-nothing canvas; returns it and a list of the banners now showing.
function stubFx(t) {
  const stub = { document: { hidden: false, addEventListener() {} }, addEventListener() {}, requestAnimationFrame: () => 0, innerWidth: 800, innerHeight: 800, devicePixelRatio: 1 };
  for (const k of Object.keys(stub)) {
    const was = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: stub[k], configurable: true, writable: true });
    t.after(() => { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; });
  }
  const fx = new Effects({ getContext: () => ({ setTransform() {} }) }, () => ({ x: 0, y: 0, size: 800 }), () => 'white');
  return { fx, shown: () => (fx.batch?.list || []).map((b) => b.text) };
}

test('banners from one move stack; the next move replaces them; three at most', (t) => {
  const { fx, shown } = stubFx(t);
  fx.banner('PIN!', '#fff'); fx.banner('FORK!', '#fff'); fx.banner('FORK!', '#fff');
  assert.deepEqual(shown(), ['PIN!', 'FORK!']);
  fx.batch.at -= 1000;   // the next move
  fx.banner('SKEWER!', '#fff');
  assert.deepEqual(shown(), ['SKEWER!']);
  for (const b of ['A', 'B', 'C']) fx.banner(b, '#fff');
  assert.deepEqual(shown(), ['A', 'B', 'C']);
});

test('zugzwang hides frozen pawns, whichever comes first', (t) => {
  const { fx, shown } = stubFx(t);
  fx.banner('FROZEN PAWNS!', '#fff'); fx.banner('ZUGZWANG!', '#fff');
  assert.deepEqual(shown(), ['ZUGZWANG!']);
  fx.banner('FROZEN PAWNS!', '#fff');
  assert.deepEqual(shown(), ['ZUGZWANG!']);
});

test('no QUEEN DOWN while a forced queen trade plays out, but later queens count', (t) => {
  const { fx, shown } = stubFx(t);
  const start = '4k3/q7/8/8/8/8/8/R2QK3 w - - 0 1';
  let fen = start;
  const play = (uci) => { for (const e of events(fen, uci)) fx.play(e); fen = after(fen, uci); const s = shown(); fx.batch = null; return s; };
  assert.deepEqual(play('d1a4'), ['QUEEN TRADE!']);
  assert.deepEqual(play('a7a4'), []);
  assert.deepEqual(play('a1a4'), []);
  for (let i = 0; i < 2; i++) fx.play({ type: 'move', from: 'e8', to: 'e7', color: 'b', piece: 'k' });
  fx.play({ type: 'capture', square: 'a4', color: 'b', victim: 'q', victimColor: 'w' });
  assert.deepEqual(shown(), ['QUEEN DOWN']);
});

test('draws: halves when agreed, scales when the board made it a draw', async () => {
  const { drawStyle } = await import('../src/events.js');
  const play = (sans, fen) => { const c = new Chess(fen), f = [c.fen()]; for (const m of sans) { c.move(m); f.push(c.fen()); } return f; };
  const shuffle = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
  assert.equal(drawStyle(play(['e4', 'e5']), Chess), 'halves');
  assert.equal(drawStyle(play(shuffle), Chess), 'halves');                       // seen twice only
  assert.equal(drawStyle(play([...shuffle, ...shuffle]), Chess), 'scales');      // threefold
  assert.equal(drawStyle(['8/8/4k3/8/8/4K3/8/8 w - - 0 1'], Chess), 'scales');   // bare kings
  assert.equal(drawStyle(['4k3/r7/8/8/8/8/7R/4K3 w - - 100 90'], Chess), 'scales');
  assert.equal(drawStyle(['4k3/r7/8/8/8/8/7R/4K3 w'], Chess), 'halves');         // TV: no move counters
});

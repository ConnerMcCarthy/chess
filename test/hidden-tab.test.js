import test from 'node:test';
import assert from 'node:assert/strict';
import { Effects } from '../src/effects.js';

test('effects from while the tab was hidden are skipped, not played on return', () => {
  let onVisibility;
  const saved = {};
  const stub = {
    document: { hidden: false, addEventListener: (type, fn) => { if (type === 'visibilitychange') onVisibility = fn; } },
    addEventListener: () => {}, requestAnimationFrame: () => 0, innerWidth: 800, innerHeight: 800, devicePixelRatio: 1,
  };
  for (const k of Object.keys(stub)) { saved[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: stub[k], configurable: true, writable: true }); }
  try {
    const canvas = { getContext: () => ({ setTransform() {} }) };
    const fx = new Effects(canvas, () => ({ x: 0, y: 0, size: 800 }), () => 'white');
    const move = { type: 'move', from: 'e2', to: 'e4', color: 'w', piece: 'p' };
    fx.play(move);
    assert.ok(fx.items.length > 0);
    document.hidden = true; onVisibility();
    assert.equal(fx.items.length, 0);
    for (let i = 0; i < 20; i++) fx.play(move);
    fx.shake = 1;
    assert.equal(fx.items.length, 0);
    document.hidden = false; onVisibility();
    assert.equal(fx.items.length, 0);
    assert.equal(fx.shake, 0);
    fx.play(move);
    assert.ok(fx.items.length > 0);
  } finally {
    for (const k of Object.keys(stub)) { if (saved[k]) Object.defineProperty(globalThis, k, saved[k]); else delete globalThis[k]; }
  }
});

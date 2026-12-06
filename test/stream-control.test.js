import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOwner, makeLimiter, streamState, KEY_RE } from '../server/stream-control.mjs';

test('stream control: only owner Lichess accounts, case-insensitive', () => {
  assert.equal(isOwner({ id: 'majormute', username: 'MajorMute' }, ['MajorMute']), true);
  assert.equal(isOwner({ id: 'someoneelse' }, ['majormute']), false);
  assert.equal(isOwner({}, ['majormute']), false);
  assert.equal(isOwner(null, ['majormute']), false);
  assert.equal(isOwner({ id: 'majormute' }, []), false);
});

test('stream control: failed logins lock an IP for the window', () => {
  let t = 0;
  const l = makeLimiter(3, 1000, () => t);
  l.fail('a'); l.fail('a');
  assert.equal(l.locked('a'), false);
  l.fail('a');
  assert.equal(l.locked('a'), true);
  assert.equal(l.locked('b'), false);
  t = 1001;
  assert.equal(l.locked('a'), false);
});

test('stream control: state from the stream server', () => {
  assert.equal(streamState({ server: 'offline' }), 'offline');
  assert.equal(streamState({ server: 'online', service: 'active', keySet: true, mode: 'live' }), 'live');
  assert.equal(streamState({ server: 'online', service: 'active', keySet: false, mode: 'live' }), 'testing');
  assert.equal(streamState({ server: 'online', service: 'active', keySet: true, mode: 'test' }), 'testing');
  assert.equal(streamState({ server: 'online', service: 'activating' }), 'starting');
  assert.equal(streamState({ server: 'online', service: 'failed' }), 'failed');
  assert.equal(streamState({ server: 'online', service: 'inactive', keySet: true }), 'off');
});

test('stream control: key format', () => {
  assert.ok(KEY_RE.test('re_1234567_abcdefABCDEF0123'));
  assert.ok(!KEY_RE.test('short'));
  assert.ok(!KEY_RE.test('has space in it'));
  assert.ok(!KEY_RE.test('semi;colon;injection'));
});

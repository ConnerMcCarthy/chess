import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldConsider, Limiter, cleanReply } from '../server/chatbot/gate.mjs';
import { parseIrc } from '../server/chatbot/twitch.mjs';

test('shouldConsider: questions, mentions and commands', () => {
  assert.ok(shouldConsider('what site is this?'));
  assert.ok(shouldConsider('what site is this'));
  assert.ok(shouldConsider('whats the website'));
  assert.ok(shouldConsider('hey @ChessFXBot who is playing', ['ChessFXBot']));
  assert.ok(shouldConsider('!site'));
  assert.ok(!shouldConsider('???'));
  assert.ok(!shouldConsider('lol that queen'));
  assert.ok(!shouldConsider('!uptime'));
  assert.ok(!shouldConsider('what a move'));
});

test('Limiter: per-user, global and hourly caps', () => {
  let t = 0;
  const l = new Limiter({ perUserMs: 30_000, globalMs: 4_000, perHour: 2, now: () => t });
  assert.ok(l.allow('a')); l.record('a');
  t = 1_000; assert.ok(!l.allow('b'));          // global gap
  t = 5_000; assert.ok(!l.allow('a'));          // same user too soon
  assert.ok(l.allow('b')); l.record('b');
  t = 60_000; assert.ok(!l.allow('c'));         // hourly cap reached
  t = 3_700_000; assert.ok(l.allow('c'));
});

test('cleanReply: strips commands, markdown and foreign links, truncates', () => {
  assert.equal(cleanReply('/ban someone'), 'ban someone');
  assert.equal(cleanReply('**It is** chesseffects.app', { allowedHosts: ['chesseffects.app'] }), 'It is chesseffects.app');
  assert.equal(cleanReply('Go to evil.com or chesseffects.app', { allowedHosts: ['chesseffects.app'] }), 'Go to or chesseffects.app');
  assert.equal(cleanReply('see https://lichess.org/tv now', { allowedHosts: ['lichess.org'] }), 'see https://lichess.org/tv now');
  const long = cleanReply('word '.repeat(100), { maxLen: 50 });
  assert.ok(long.length <= 50 && long.endsWith('…'));
});

test('parseIrc: PRIVMSG with tags', () => {
  const m = parseIrc('@display-name=Foo;id=abc;user-id=42 :foo!foo@foo.tmi.twitch.tv PRIVMSG #chan :what site is this?');
  assert.equal(m.command, 'PRIVMSG');
  assert.equal(m.nick, 'foo');
  assert.equal(m.tags['display-name'], 'Foo');
  assert.equal(m.trailing, 'what site is this?');
  assert.equal(parseIrc('PING :tmi.twitch.tv').trailing, 'tmi.twitch.tv');
});

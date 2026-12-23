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

test('shouldConsider: "are you a bot" in its usual forms', () => {
  for (const t of ['are you a bot', 'r u a bot', 'is this a bot', 'is the chat bot an ai', 'are u human']) assert.ok(shouldConsider(t), t);
  assert.ok(!shouldConsider('bot moves lol'));
});

test('GM hype: once per grandmaster, varied lines', async () => {
  const { gmToHype, pickLine, forPlatform, GM_LINES } = await import('../server/chatbot/gm-watch.mjs');
  const base = { gameId: 'b', lastGameId: 'a', gms: ['Artur0208'], hyped: new Map(), now: 1e9, repeatMs: 86_400_000 };
  assert.equal(gmToHype(base), 'Artur0208');
  assert.equal(gmToHype({ ...base, lastGameId: undefined }), null);                      // first look
  assert.equal(gmToHype({ ...base, gms: [] }), null);                                    // no GM
  assert.equal(gmToHype({ ...base, hyped: new Map([['artur0208', 1e9 - 3_600_000]]) }), null);   // hyped an hour ago
  assert.equal(gmToHype({ ...base, gms: ['Artur0208', 'Other'], hyped: new Map([['artur0208', 1e9]]) }), 'Other');
  assert.equal(gmToHype({ ...base, hyped: new Map([['artur0208', 1e9 - 86_400_000]]) }), 'Artur0208');
  assert.equal(gmToHype({ ...base, gms: ['New'], lastPostAt: 1e9 - 60_000, gapMs: 300_000 }), null);   // within 5 min
  assert.equal(gmToHype({ ...base, gms: ['New'], lastPostAt: 1e9 - 300_000, gapMs: 300_000 }), 'New');
  assert.ok(GM_LINES.length >= 10 && GM_LINES.length <= 20);
  const first = pickLine('X', '', () => 0);
  assert.notEqual(pickLine('X', first.line, () => 0).line, first.line);                  // never twice in a row
  assert.equal(pickLine('Foo', '', () => 9 / GM_LINES.length).text.includes('Foo'), GM_LINES[9].includes('{gm}'));
  assert.equal(forPlatform('GM ALERT KomodoHype', 'YouTube'), 'GM ALERT 🔥');
  assert.equal(forPlatform('GM ALERT KomodoHype', 'Twitch'), 'GM ALERT KomodoHype');
});

test('legendary watch: list, sightings and totals', async () => {
  const { LEGENDARY, newSightings, totalsFrom } = await import('../server/chatbot/bingo-watch.mjs');
  assert.equal(LEGENDARY.smothered, 'Smothered mate');
  assert.equal(LEGENDARY.underpromotion, 'Underpromotion');
  assert.ok(!('fork' in LEGENDARY));
  assert.deepEqual(newSightings(null, { smothered: 5 }), []);                         // baseline
  assert.deepEqual(newSightings({ smothered: 1, fork: 3 }, { smothered: 2, fork: 9 }), ['smothered']);
  assert.deepEqual(totalsFrom({ speeds: { bullet: { tactics: { octopus: 1 } }, blitz: { tactics: { octopus: 2 } } } }), { octopus: 3 });
});

test('legendary comments: short, named, platform-safe', async () => {
  const { legendaryComment, LINES, LEGENDARY } = await import('../server/chatbot/bingo-watch.mjs');
  for (const id of Object.keys(LEGENDARY)) assert.ok(legendaryComment([id]), id);         // every legendary square gets a line
  assert.equal(legendaryComment(['notATactic']), null);
  for (let i = 0; i < 200; i++) {
    const c = legendaryComment(['octopus']);
    assert.ok(c.Twitch.length <= 80 && c.YouTube.length <= 80);
    assert.ok(!/Squid1|PogChamp|KomodoHype|WhoaFace/.test(c.YouTube), c.YouTube);    // Twitch emotes stay on Twitch
  }
  assert.match(legendaryComment(['smothered', 'doubleCheck'], () => 0).Twitch, /SMOTHERED \+ DOUBLE CHECK/);
});

test('shouldConsider: insults aimed at the bot', () => {
  for (const t of ['this bot is trash', 'shut up bot', 'dumb ai', 'L bot', 'useless clanker']) assert.ok(shouldConsider(t), t);
  assert.ok(!shouldConsider('that move was trash'));
});

test('bingo watch: rare picks, bingo events, cooldowns, milestones', async () => {
  const { moments, comment, milestoneComment, RARE_PICKS, BINGO_KEYS } = await import('../server/chatbot/bingo-watch.mjs');
  const snap = (tactics = {}, all = {}, games = 0) => ({ tactics, all, games });
  assert.deepEqual(moments(null, snap()).posts, []);                                    // baseline
  let m = moments(snap({ enPassant: 1 }, { bingoLine: 2 }, 10), snap({ enPassant: 2 }, { bingoLine: 3 }, 11));
  assert.deepEqual(m.posts, [['bingoLine'], ['enPassant']]);
  m = moments(snap({}, { bingoLine: 1, bingoBlackout: 0 }), snap({}, { bingoLine: 2, bingoBlackout: 1 }));
  assert.deepEqual(m.posts, [['bingoBlackout']]);                                       // the bigger one wins
  const lastAt = new Map([['enPassant', 1000]]);
  m = moments(snap({ enPassant: 1 }), snap({ enPassant: 2 }), { cooldowns: { enPassant: 600_000 }, lastAt, now: 60_000 });
  assert.deepEqual(m.posts, []);                                                        // cooling down
  m = moments(snap({ pigs: 99 }, {}, 999), snap({ pigs: 100 }, {}, 1001));
  assert.deepEqual(m.milestones, [{ kind: 'games', n: 1000 }]);
  assert.match(milestoneComment({ kind: 'tactic', id: 'pigs', n: 100 }).Twitch, /^100th Pigs on the 7th on stream /);
  assert.match(milestoneComment({ kind: 'games', n: 1000 }, () => 0).YouTube, /^1,000 games streamed 🔥$/);
  for (const id of [...RARE_PICKS, ...BINGO_KEYS]) {
    const c = comment([id]);
    assert.ok(c && c.Twitch.length <= 80 && !/Squid1|PogChamp|KomodoHype|WhoaFace|HmmFace/.test(c.YouTube), id);
  }
  assert.ok(!/WOO|!!/.test(comment(['bingoNear'], () => 0.99).Twitch));                 // "one to go" stays calm
});

test('bingo watch: common squares like fork are not tracked', async () => {
  const { moments } = await import('../server/chatbot/bingo-watch.mjs');
  const m = moments({ tactics: { fork: 1 }, all: {}, games: 0 }, { tactics: { fork: 5 }, all: {}, games: 0 });
  assert.deepEqual(m.posts, []);
});

test('pigs on the 7th is just "Oink oink"', async () => {
  const { comment } = await import('../server/chatbot/bingo-watch.mjs');
  for (let i = 0; i < 20; i++) assert.deepEqual(comment(['pigs']), { Twitch: 'Oink oink', YouTube: 'Oink oink' });
});

test('one to go names the missing square', async () => {
  const { moments, nearComment } = await import('../server/chatbot/bingo-watch.mjs');
  const m = moments({ tactics: {}, all: { bingoNear: 1 }, games: 0 }, { tactics: {}, all: { bingoNear: 2, nearDoubledRooks: 1 }, games: 0 });
  assert.deepEqual(m.posts, [['bingoNear']]);
  assert.deepEqual(m.need, ['doubledRooks']);
  assert.equal(nearComment(['doubledRooks'], () => 0).Twitch, 'Doubled rooks for a bingo 👀');
  assert.equal(nearComment(['doubledRooks', 'fork'], () => 0).Twitch, 'Doubled rooks or Fork for a bingo 👀');
  assert.match(nearComment([], () => 0).Twitch, /BINGO|close|square/);                // no square known: the old lines
});

test('insufficient material: no WOO, no PogChamp', async () => {
  const { comment } = await import('../server/chatbot/bingo-watch.mjs');
  for (let i = 0; i < 300; i++) assert.ok(!/WOO|PogChamp/.test(comment(['insufficient']).Twitch));
});

test('shouldConsider: questions about the bingo colours', () => {
  for (const t of ['what do the colors mean', 'why are some squares purple', 'whats the gold square', 'what does legendary mean']) assert.ok(shouldConsider(t), t);
});

test('autoLimiter: one automatic post per gap, big moments always', async () => {
  const { autoLimiter } = await import('../server/chatbot/gate.mjs');
  let now = 0;
  const a = autoLimiter(300_000, () => now);
  assert.ok(a.allow());
  now = 60_000; assert.ok(!a.allow());                 // a BINGO a minute later: skipped
  assert.ok(a.allow({ big: true }));                   // a blackout: always
  now = 361_000; assert.ok(a.allow());                 // 5 min after the blackout
});

test('autoLimiter carries the last post time across a restart', async () => {
  const { autoLimiter } = await import('../server/chatbot/gate.mjs');
  let saved;
  const a = autoLimiter(60_000, () => 1_000_000, { onAllow: (t) => { saved = t; } });
  assert.equal(a.allow(), true);
  const b = autoLimiter(60_000, () => 1_030_000, { last: saved });
  assert.equal(b.allow(), false);
  assert.equal(b.allow({ big: true }), true);
});

test('viewer requests: engine and channel asks', async () => {
  const { viewerRequest } = await import('../server/chatbot/requests.mjs');
  assert.deepEqual(viewerRequest('can we see the engine?'), { engine: true });
  assert.deepEqual(viewerRequest('wheres the engine'), { engine: true });
  assert.deepEqual(viewerRequest('can we watch hyperbullet?'), { channel: 'ultraBullet' });
  assert.deepEqual(viewerRequest('can we watch blitz?'), { channel: 'blitz' });
  assert.deepEqual(viewerRequest('switch to bullet pls'), { channel: 'bullet' });
  assert.deepEqual(viewerRequest('can we watch rapid'), { refused: true });
  assert.equal(viewerRequest('blitz is my favourite'), null);
  assert.equal(viewerRequest('gg'), null);
});

test('viewer requests last 5 minutes and do not extend', async () => {
  const { requestStore } = await import('../server/chatbot/requests.mjs');
  let t = 1_000_000;
  const r = requestStore('/nonexistent/x.json', { now: () => t, write: false });
  assert.equal(r.engine(300_000), 'on');
  t += 60_000;
  assert.equal(r.engine(300_000), 'already');
  assert.equal(r.state.engineUntil, 1_300_000);
  r.switchTo('blitz', 300_000);
  assert.equal(r.channel('bullet'), 'blitz');
  t += 300_001;
  assert.equal(r.channel('bullet'), 'bullet');
});

test('eval bar: turn and castling from a bare TV placement', async () => {
  globalThis.__PUBLIC__ ??= false;   // a build-time constant in the browser bundle
  const { fullFen, whitePct } = await import('../src/play/evalbar.js');
  const start = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
  assert.equal(fullFen(`${start} w`, 'e2e4'), `${start} b KQkq - 0 1`);
  assert.equal(fullFen('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'e7e5'), 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
  assert.equal(Math.round(whitePct(0)), 50);
  assert.ok(whitePct(300) > 75 && whitePct(-300) < 25);
});

test('viewer requests: doubting the ratings switches to bullet', async () => {
  const { viewerRequest } = await import('../server/chatbot/requests.mjs');
  assert.deepEqual(viewerRequest("these arent 3000 rated players"), { channel: 'bullet', ratings: true });
  assert.deepEqual(viewerRequest('these are not the best players lol'), { channel: 'bullet', ratings: true });
  assert.deepEqual(viewerRequest('where are the 3k players'), { channel: 'bullet', ratings: true });
  assert.equal(viewerRequest('wow 3000 rated'), null);
});

test('greetings are mirrored, other lines are not', async () => {
  const { greeting, greetingKey } = await import('../server/chatbot/gate.mjs');
  assert.equal(greeting('yo'), 'yo');
  assert.equal(greeting('Yooo'), 'Yooo');
  assert.equal(greeting('hi chat!'), 'hi chat!');
  assert.equal(greeting('yo @ChessEffectsBot'), 'yo');
  assert.equal(greeting('hello'), 'hello');
  assert.equal(greeting('yo what site is this'), null);
  assert.equal(greeting('hi im selling followers'), null);
  assert.equal(greeting('pin!'), null);
  for (const g of ['Heyaa', 'HEYAA^^', 'wassuupp', 'hiii :)', 'heyy chat 👋', 'whats up', 'heya', 'ello']) assert.equal(greeting(g), g);
  for (const g of ['elo', 'supper', 'hey thats a fork', 'he is hacking', '^^', 'oh i see']) assert.equal(greeting(g), null);
  assert.equal(greetingKey('Yooo!'), greetingKey('yo chat'));
  assert.notEqual(greetingKey('HEYAA^^'), greetingKey('wassuupp'));
});

test('stream requests get fixed confirmation lines', async () => {
  const { requestStore, carryOut } = await import('../server/chatbot/requests.mjs');
  const store = requestStore('/nonexistent/x.json', { write: false });
  const opts = { tvNow: () => store.channel('bullet'), tv: 'bullet', ms: 300_000, log: {} };
  assert.equal(carryOut('engine', store, opts), "Engine bar's up for 5 min.");
  assert.equal(carryOut('engine', store, opts), "Engine bar's already up.");
  assert.equal(carryOut('higherRated', store, opts), 'These are the top rated players right now.');
  assert.equal(carryOut('blitz', store, opts), 'Switching to Blitz for 5 min.');
  assert.equal(carryOut('blitz', store, opts), 'Already on Blitz.');
  assert.equal(carryOut('higherRated', store, opts), 'Switching to higher rated players.');
  assert.equal(carryOut('rapidOrClassical', store, opts), 'Only Bullet, Blitz or UltraBullet can be requested.');
  assert.equal(carryOut('none', store, opts), null);
});

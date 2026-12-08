// Chat bot for the 24/7 Lichess TV stream: answers viewer questions ("what site is this?") in Twitch and
// YouTube chat with Claude. See server/chatbot/README.md for setup.
//
//   node server/chatbot/index.mjs           connect and reply
//   node server/chatbot/index.mjs --dry     connect and log what it would say, without posting
//   node server/chatbot/index.mjs --repl    type chat lines in the terminal (only needs ANTHROPIC_API_KEY)
//
// Settings come from the environment, or server/chatbot/.env (see .env.example).

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { shouldConsider, Limiter, cleanReply, autoLimiter, greeting } from './gate.mjs';
import { createBrain } from './brain.mjs';
import { startTwitch } from './twitch.mjs';
import { startYouTube } from './youtube.mjs';
import { startGmWatch, pickLine, forPlatform } from './gm-watch.mjs';
import { startBingoWatch, RARE_PICKS } from './bingo-watch.mjs';
import { createChatLog } from './chatlog.mjs';
import { viewerRequest, requestStore, CHANNEL_NAMES } from './requests.mjs';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(join(here, '.env')); } catch {}
const env = process.env;
const DRY = process.argv.includes('--dry');
const REPL = process.argv.includes('--repl');

const MAX_LEN = 200;                                   // YouTube's limit; Twitch allows 500
const ALLOWED_HOSTS = ['chesseffects.app', 'lichess.org'];
const BOT_NAME = env.BOT_NAME || env.TWITCH_BOT_NICK || 'ChessFXBot';
const log = { info: console.log, warn: console.warn, error: console.error };
// Replies go out a random 2-4s after the viewer's message (counting Claude's own time), so the bot reads
// like a person typing rather than an instant auto-reply. If Claude took longer, it posts straight away.
const DELAY_MIN_MS = Number(env.REPLY_DELAY_MIN_S ?? 2) * 1000;
const DELAY_MAX_MS = Math.max(DELAY_MIN_MS, Number(env.REPLY_DELAY_MAX_S ?? 4) * 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TV = env.TV_CHANNEL || 'bullet';
// Viewer requests (engine bar, another TV channel), each for REQUEST_MIN minutes. The terminal test mode only
// pretends: it never touches the live stream.
const REQUEST_MS = Number(env.REQUEST_MIN ?? 5) * 60_000;
const requests = requestStore(join(env.DATA_DIR || join(here, '..', 'data'), 'stream-requests.json'), { write: !REPL && !DRY });
const tvNow = () => requests.channel(TV);

const brain = createBrain({
  knowledgePath: join(here, 'knowledge.md'),
  tvChannel: tvNow,
  model: env.CLAUDE_MODEL || 'claude-haiku-5-5',
  botName: BOT_NAME,
  maxLen: MAX_LEN,
  log,
});

const limiter = new Limiter({
  perUserMs: Number(env.PER_USER_COOLDOWN_S || 30) * 1000,
  globalMs: Number(env.GLOBAL_COOLDOWN_S || 4) * 1000,
  perHour: Number(env.MAX_REPLIES_PER_HOUR || 120),
});

const recent = { Twitch: [], YouTube: [], Terminal: [] };
const queue = [];
let busy = false;
const platforms = {};

// Every Twitch chat line goes to server/data/chat/twitch-<date>.jsonl (see chatlog.mjs).
const chatLog = !REPL && env.CHAT_LOG !== '0' ? createChatLog(join(env.DATA_DIR || join(here, '..', 'data'), 'chat')) : null;
const LOGGED = new Set(['Twitch']);

const greeted = new Map();
const GREET_MS = Number(env.GREET_HOURS ?? 6) * 3_600_000;

function onMessage(msg) {
  if (chatLog && LOGGED.has(msg.platform)) chatLog(msg.platform, { user: msg.user, text: msg.text });
  const r = recent[msg.platform];
  r.push({ user: msg.user, text: msg.text.slice(0, 200) });
  if (r.length > 8) r.shift();
  // "yo" gets "yo" back (no Claude call), once per viewer every GREET_HOURS.
  const hello = greeting(msg.text);
  if (hello) {
    const t = Date.now(), last = greeted.get(msg.userKey) ?? -Infinity;
    if (t - last < GREET_MS || queue.length >= 5) return;
    greeted.set(msg.userKey, t);
    if (greeted.size > 5000) greeted.clear();
    queue.push({ ...msg, fixed: hello, receivedAt: t });
    drain();
    return;
  }
  const names = [BOT_NAME, ...(platforms[msg.platform]?.names || [])];
  if (!shouldConsider(msg.text, names) && !viewerRequest(msg.text)) return;   // "engine pls", "switch to blitz"
  if (!limiter.allow(msg.userKey)) return;
  if (queue.length >= 5) return;                       // chat is flooding: drop rather than fall behind
  limiter.record(msg.userKey);
  queue.push({ ...msg, recent: r.slice(0, -1), receivedAt: Date.now(), note: actOn(msg) });
  drain();
}

// Carry out an engine or channel request and describe it for Claude ('' when the message asks for neither).
function actOn(msg) {
  const req = viewerRequest(msg.text);
  if (!req) return '';
  const notes = [];
  const min = REQUEST_MS / 60_000;
  if (req.engine) {
    const r = requests.engine(REQUEST_MS);
    notes.push(r === 'on' ? `The engine bar (Stockfish) is now showing left of the board for the next ${min} minutes.` : 'The engine bar is already showing left of the board (it turns off a few minutes after it was first asked for).');
    log.info(`[request] engine bar ${r} (${msg.user})`);
  }
  if (req.channel) {
    const name = CHANNEL_NAMES[req.channel];
    const why = req.ratings ? ' The viewer doubted the players are top rated.' : '';
    if (tvNow() === req.channel) notes.push(`The stream is already showing Lichess TV ${name}.${why}`);
    else {
      requests.switchTo(req.channel, REQUEST_MS);
      notes.push(`The stream is now switching to Lichess TV ${name} (the top-rated ${name} game) for the next ${min} minutes${req.channel === TV ? '' : `, then back to ${CHANNEL_NAMES[TV] || TV}`}.${why}`);
      log.info(`[request] channel ${req.channel} (${msg.user})`);
    }
  }
  if (req.refused) notes.push(`Viewers can switch the stream to Bullet, Blitz or UltraBullet (also called hyperbullet) for ${min} minutes, but not Rapid or Classical: say so.`);
  return notes.join(' ');
}

async function drain() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const msg = queue.shift();
    const raw = msg.fixed ?? await brain.reply(msg);
    const text = raw && cleanReply(raw, { maxLen: MAX_LEN, allowedHosts: ALLOWED_HOSTS });
    if (!text) continue;
    const target = DELAY_MIN_MS + Math.random() * (DELAY_MAX_MS - DELAY_MIN_MS);
    await sleep(Math.max(0, msg.receivedAt + target - Date.now()));
    if (msg.platform === 'Terminal') console.log(`${BOT_NAME}: ${text}`);
    else if (DRY) log.info(`[dry] ${msg.platform} -> ${text}`);
    else await platforms[msg.platform]?.send(text, msg.id);
  }
  busy = false;
}

if (REPL) {
  console.log(`Type chat lines as a viewer would (Ctrl+C to quit). Cooldowns apply, so wait ${limiter.globalMs / 1000}s between questions.`);
  const rl = createInterface({ input: process.stdin });
  let n = 0;
  rl.on('line', (line) => line.trim() && onMessage({ platform: 'Terminal', as: 'Twitch', id: String(++n), userKey: `t:${n}`, user: 'viewer', text: line.trim() }));
} else {
  const dataDir = env.DATA_DIR || join(here, '..', 'data');
  if (env.TWITCH_CHANNEL && env.TWITCH_BOT_NICK) {
    platforms.Twitch = startTwitch({
      channel: env.TWITCH_CHANNEL,
      botNick: env.TWITCH_BOT_NICK,
      token: env.TWITCH_TOKEN,
      clientId: env.TWITCH_CLIENT_ID,
      clientSecret: env.TWITCH_CLIENT_SECRET,
      refreshToken: env.TWITCH_REFRESH_TOKEN,
      dataDir,
      onMessage,
      log,
    });
  }
  if (env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET && env.YOUTUBE_REFRESH_TOKEN) {
    platforms.YouTube = startYouTube({
      clientId: env.YOUTUBE_CLIENT_ID,
      clientSecret: env.YOUTUBE_CLIENT_SECRET,
      refreshToken: env.YOUTUBE_REFRESH_TOKEN,
      liveChatId: env.YOUTUBE_LIVE_CHAT_ID,
      pollMs: Number(env.YOUTUBE_POLL_S || 60) * 1000,
      onMessage,
      log,
    });
  }
  // Log the bot's own Twitch posts too (replies, GM welcomes, bingo comments), marked bot: true.
  if (chatLog && platforms.Twitch && !DRY) {
    const send = platforms.Twitch.send;
    platforms.Twitch.send = (text, replyTo) => {
      const ok = send(text, replyTo);
      if (ok) chatLog('Twitch', { user: env.TWITCH_BOT_NICK, text, bot: true });
      return ok;
    };
  }
  if (!Object.keys(platforms).length) {
    console.error('No platform configured. Fill in server/chatbot/.env (see .env.example), or try --repl.');
    process.exit(1);
  }
  // One shared limit for every automatic post (GM welcomes, bingo and tactic comments): at most one per
  // AUTO_POST_GAP_MIN minutes, so the bot doesn't flood a quiet chat. Big moments (blackout, multi bingo,
  // milestones) always go out. Anything held back is skipped, not queued.
  // Saved to server/data/chatbot-state.json so a restart doesn't repeat GM welcomes or skip the gap.
  const stateFile = join(dataDir, 'chatbot-state.json');
  let state = {};
  try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch {}
  const saveState = (patch) => {
    state = { ...state, ...patch };
    try { writeFileSync(`${stateFile}.tmp`, JSON.stringify(state)); renameSync(`${stateFile}.tmp`, stateFile); }
    catch (e) { log.warn(`[bot] couldn't save state: ${e.message}`); }
  };
  const autoPost = autoLimiter(Number(env.AUTO_POST_GAP_MIN ?? 5) * 60_000, undefined, {
    last: state.lastAutoAt ?? -Infinity,
    onAllow: (t) => saveState({ lastAutoAt: t }),
  });
  // Once per grandmaster: hype them when they first show up on the TV channel (again after GM_REPEAT_HOURS).
  let lastGmLine = '';
  startGmWatch({
    tvChannel: tvNow,
    repeatMs: Number(env.GM_REPEAT_HOURS ?? 24) * 3_600_000,
    gapMs: Number(env.GM_GAP_MIN ?? 5) * 60_000,
    state: state.gm,
    onState: (gm) => saveState({ gm }),
    log,
    onGm: (gm) => {
      if (!autoPost.allow()) return false;
      const { line, text } = pickLine(gm, lastGmLine);
      lastGmLine = line;
      for (const [name, p] of Object.entries(platforms)) {
        const out = forPlatform(text, name);
        if (DRY) log.info(`[dry] ${name} -> ${out}`);
        else p.send(out);
      }
    },
  });
  // Tactic Bingo moments: legendary tactics, favourite rare ones, BINGO / multi / BLACKOUT / one to go, milestones.
  const rareCooldown = Number(env.RARE_COOLDOWN_MIN ?? 10) * 60_000;
  startBingoWatch({
    settingsFile: join(dataDir, 'stream-control.json'),
    relay: env.STATUS_RELAY || 'http://127.0.0.1:3008',
    cooldowns: { ...Object.fromEntries(RARE_PICKS.map((id) => [id, rareCooldown])), bingoNear: Number(env.NEAR_COOLDOWN_MIN ?? 15) * 60_000 },
    log,
    onPost: (lines, { big = false } = {}) => {
      if (!autoPost.allow({ big })) return false;
      for (const [name, p] of Object.entries(platforms)) {
        if (DRY) log.info(`[dry] ${name} -> ${lines[name]}`);
        else p.send(lines[name]);
      }
    },
  });
  log.info(`[bot] ${BOT_NAME} running on ${Object.keys(platforms).join(' + ')}${DRY ? ' (dry run: not posting)' : ''}`);
}

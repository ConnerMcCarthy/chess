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
import { shouldConsider, Limiter, cleanReply } from './gate.mjs';
import { createBrain } from './brain.mjs';
import { startTwitch } from './twitch.mjs';
import { startYouTube } from './youtube.mjs';

const here = dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(join(here, '.env')); } catch {}
const env = process.env;
const DRY = process.argv.includes('--dry');
const REPL = process.argv.includes('--repl');

const MAX_LEN = 200;                                   // YouTube's limit; Twitch allows 500
const ALLOWED_HOSTS = ['chesseffects.app', 'lichess.org'];
const BOT_NAME = env.BOT_NAME || env.TWITCH_BOT_NICK || 'ChessFXBot';
const log = { info: console.log, warn: console.warn, error: console.error };

const brain = createBrain({
  knowledgePath: join(here, 'knowledge.md'),
  tvChannel: env.TV_CHANNEL || 'ultraBullet',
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

function onMessage(msg) {
  const r = recent[msg.platform];
  r.push({ user: msg.user, text: msg.text.slice(0, 200) });
  if (r.length > 8) r.shift();
  const names = [BOT_NAME, ...(platforms[msg.platform]?.names || [])];
  if (!shouldConsider(msg.text, names)) return;
  if (!limiter.allow(msg.userKey)) return;
  if (queue.length >= 5) return;                       // chat is flooding: drop rather than fall behind
  limiter.record(msg.userKey);
  queue.push({ ...msg, recent: r.slice(0, -1) });
  drain();
}

async function drain() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const msg = queue.shift();
    const raw = await brain.reply(msg);
    const text = raw && cleanReply(raw, { maxLen: MAX_LEN, allowedHosts: ALLOWED_HOSTS });
    if (!text) continue;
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
  rl.on('line', (line) => line.trim() && onMessage({ platform: 'Terminal', id: String(++n), userKey: `t:${n}`, user: 'viewer', text: line.trim() }));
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
  if (!Object.keys(platforms).length) {
    console.error('No platform configured. Fill in server/chatbot/.env (see .env.example), or try --repl.');
    process.exit(1);
  }
  log.info(`[bot] ${BOT_NAME} running on ${Object.keys(platforms).join(' + ')}${DRY ? ' (dry run: not posting)' : ''}`);
}

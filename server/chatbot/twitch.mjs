// Twitch chat over IRC-on-WebSocket. Logs in as a bot account with a user access token
// (scopes chat:read chat:edit). With TWITCH_CLIENT_ID/SECRET/REFRESH_TOKEN set, it refreshes the token
// itself on every (re)connect and saves the newest refresh token to server/data/ so it survives restarts.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const IRC = 'wss://irc-ws.chat.twitch.tv:443';

export function startTwitch({ channel, botNick, token, clientId, clientSecret, refreshToken, dataDir, onMessage, log = console }) {
  channel = channel.toLowerCase().replace(/^#/, '');
  botNick = botNick.toLowerCase();
  const tokenFile = join(dataDir, 'twitch-token.json');
  let ws = null;
  let backoff = 1000;
  let stopped = false;
  let pingTimer = null;

  async function accessToken() {
    if (!(clientId && clientSecret && (refreshToken || existsToken()))) return token?.replace(/^oauth:/, '');
    let rt = refreshToken;
    try { rt = JSON.parse(readFileSync(tokenFile, 'utf8')).refresh_token || rt; } catch {}
    const res = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: clientId, client_secret: clientSecret }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(`token refresh ${res.status}: ${j.message || ''}`);
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(tokenFile, JSON.stringify({ refresh_token: j.refresh_token }), { mode: 0o600 });
    return j.access_token;
  }
  const existsToken = () => { try { readFileSync(tokenFile); return true; } catch { return false; } };

  async function connect() {
    if (stopped) return;
    let tok;
    try { tok = await accessToken(); } catch (e) { log.error(`[twitch] ${e.message}`); return retry(); }
    if (!tok) { log.error('[twitch] no token: set TWITCH_TOKEN or the refresh-token trio'); return; }

    ws = new WebSocket(IRC);
    ws.onopen = () => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send(`PASS oauth:${tok}`);
      ws.send(`NICK ${botNick}`);
      ws.send(`JOIN #${channel}`);
      clearInterval(pingTimer);
      pingTimer = setInterval(() => ws?.readyState === 1 && ws.send('PING :keepalive'), 240_000);
    };
    ws.onmessage = (ev) => String(ev.data).split('\r\n').filter(Boolean).forEach(handle);
    ws.onclose = () => { clearInterval(pingTimer); log.warn('[twitch] disconnected'); retry(); };
    ws.onerror = () => {};
  }

  function retry() {
    if (stopped) return;
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 60_000);
  }

  function handle(line) {
    const m = parseIrc(line);
    if (!m) return;
    if (m.command === 'PING') return ws.send(`PONG :${m.trailing}`);
    if (m.command === 'RECONNECT') return ws.close();
    if (m.command === 'NOTICE' && /authentication failed|improperly formatted auth/i.test(m.trailing)) {
      log.error(`[twitch] login failed: ${m.trailing}`);
      return;
    }
    if (m.command === 'JOIN' && m.nick === botNick) { backoff = 1000; log.info(`[twitch] joined #${channel} as ${botNick}`); return; }
    if (m.command !== 'PRIVMSG' || m.nick === botNick) return;
    onMessage({
      platform: 'Twitch',
      id: m.tags.id,
      userKey: `tw:${m.tags['user-id'] || m.nick}`,
      user: m.tags['display-name'] || m.nick,
      text: m.trailing,
    });
  }

  function send(text, replyToId) {
    if (ws?.readyState !== 1) return false;
    const tag = replyToId ? `@reply-parent-msg-id=${replyToId} ` : '';
    ws.send(`${tag}PRIVMSG #${channel} :${text.replace(/[\r\n]+/g, ' ')}`);
    return true;
  }

  connect();
  return { send, names: [botNick], stop: () => { stopped = true; ws?.close(); } };
}

// "@a=1;b=2 :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :hello there"
export function parseIrc(line) {
  let rest = line;
  const tags = {};
  if (rest.startsWith('@')) {
    const sp = rest.indexOf(' ');
    for (const kv of rest.slice(1, sp).split(';')) {
      const i = kv.indexOf('=');
      tags[kv.slice(0, i)] = kv.slice(i + 1).replace(/\\s/g, ' ').replace(/\\:/g, ';').replace(/\\\\/g, '\\');
    }
    rest = rest.slice(sp + 1);
  }
  let nick = '';
  if (rest.startsWith(':')) {
    const sp = rest.indexOf(' ');
    nick = rest.slice(1, sp).split('!')[0].toLowerCase();
    rest = rest.slice(sp + 1);
  }
  const ti = rest.indexOf(' :');
  const trailing = ti >= 0 ? rest.slice(ti + 2) : '';
  const [command, ...params] = (ti >= 0 ? rest.slice(0, ti) : rest).split(' ');
  if (!command) return null;
  return { tags, nick, command, params, trailing };
}

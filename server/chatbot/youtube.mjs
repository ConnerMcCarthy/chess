// YouTube live chat through the YouTube Data API v3. Needs an OAuth client (client id + secret) and a
// refresh token for the channel that posts (scope https://www.googleapis.com/auth/youtube.force-ssl).
//
// Quota: the default is 10,000 units/day. Reading chat costs about 5 units a call and posting about 50,
// so the poll interval is the main dial: 60s is ~7,200 units/day of reading, leaving room for ~50 replies.
// Ask Google for more quota to poll faster.

const API = 'https://www.googleapis.com/youtube/v3';

export function startYouTube({ clientId, clientSecret, refreshToken, liveChatId: fixedChatId, pollMs = 60_000, onMessage, log = console }) {
  let access = { token: '', exp: 0 };
  let chatId = fixedChatId || '';
  let ownChannelId = '';
  let pageToken = '';
  let primed = false;          // the first page is old messages: read it but don't answer
  let stopped = false;
  const sentIds = new Set();

  async function token() {
    if (Date.now() < access.exp) return access.token;
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(`token refresh ${res.status}: ${j.error_description || j.error}`);
    access = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
    return access.token;
  }

  async function api(path, init = {}) {
    const res = await fetch(`${API}/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = j.error?.errors?.[0]?.reason || j.error?.status || '';
      const err = new Error(`${res.status} ${reason} ${j.error?.message || ''}`.trim());
      err.reason = reason;
      err.status = res.status;
      throw err;
    }
    return j;
  }

  async function findChat() {
    if (!ownChannelId) ownChannelId = (await api('channels?part=id&mine=true')).items?.[0]?.id || '';
    if (fixedChatId) return fixedChatId;
    const b = (await api('liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=5')).items?.[0];
    return b?.snippet?.liveChatId || '';
  }

  async function loop() {
    while (!stopped) {
      let wait = pollMs;
      try {
        if (!chatId) {
          chatId = await findChat();
          pageToken = '';
          primed = false;
          if (!chatId) { log.warn('[youtube] no active broadcast found, retrying in 2 min'); await sleep(120_000); continue; }
          log.info('[youtube] watching live chat');
        }
        const q = new URLSearchParams({ liveChatId: chatId, part: 'snippet,authorDetails', maxResults: '200' });
        if (pageToken) q.set('pageToken', pageToken);
        const j = await api(`liveChat/messages?${q}`);
        pageToken = j.nextPageToken || pageToken;
        wait = Math.max(pollMs, j.pollingIntervalMillis || 0);
        if (primed) {
          for (const m of j.items || []) {
            if (m.snippet?.type !== 'textMessageEvent' || sentIds.has(m.id)) continue;
            if (ownChannelId && m.authorDetails?.channelId === ownChannelId) continue;
            onMessage({
              platform: 'YouTube',
              id: m.id,
              userKey: `yt:${m.authorDetails?.channelId}`,
              user: m.authorDetails?.displayName || 'viewer',
              text: m.snippet.displayMessage || '',
            });
          }
        }
        primed = true;
      } catch (e) {
        log.error(`[youtube] ${e.message}`);
        if (e.reason === 'quotaExceeded' || e.reason === 'rateLimitExceeded') wait = 60 * 60_000;
        else if (['liveChatEnded', 'liveChatNotFound', 'liveChatDisabled', 'forbidden'].includes(e.reason) || e.status === 404) { chatId = fixedChatId || ''; wait = 120_000; }
        else wait = Math.max(pollMs, 30_000);
      }
      await sleep(wait);
    }
  }

  async function send(text) {
    if (!chatId) return false;
    try {
      const j = await api('liveChat/messages?part=snippet', {
        method: 'POST',
        body: JSON.stringify({ snippet: { liveChatId: chatId, type: 'textMessageEvent', textMessageDetails: { messageText: text } } }),
      });
      if (j.id) { sentIds.add(j.id); if (sentIds.size > 500) sentIds.clear(); }
      return true;
    } catch (e) {
      log.error(`[youtube] send: ${e.message}`);
      return false;
    }
  }

  loop();
  return { send, names: [], stop: () => { stopped = true; } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

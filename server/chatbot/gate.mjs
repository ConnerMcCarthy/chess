// Pure helpers for the chat bot: which messages are worth sending to Claude, rate limits, and cleaning a
// reply before it goes into a chat. No network here, so it can be unit tested.

const QUESTION_START = /^(what|whats|what's|wat|how|who|whos|who's|which|where|why|when|is|are|can|could|does|do|did|will|anyone|any1|link|site|website|name)\b/i;
const TOPIC = /\b(site|website|web site|link|url|app|overlay|effects?|extension|plugin|bingo|lichess|what is this|whats this|what's this|how does this work)\b/i;
const COMMANDS = /^!(ask|site|link|info|bot)\b/i;

// True when a chat line looks like something the bot might answer: it names the bot, uses a !command,
// or reads like a question. Claude still decides whether to actually reply (it can answer SKIP).
export function shouldConsider(text, botNames = []) {
  const t = String(text || '').trim();
  if (t.length < 2 || t.length > 400) return false;
  const lower = t.toLowerCase();
  if (botNames.some((n) => n && (lower.includes(`@${n.toLowerCase()}`) || new RegExp(`\\b${escapeRe(n)}\\b`, 'i').test(t)))) return true;
  if (COMMANDS.test(t)) return true;
  if (t.startsWith('!')) return false;                    // other bots' commands
  if (/\?/.test(t) && /[a-z]{2,}/i.test(t)) return true;  // "?" alone or "??" is not a question
  if (QUESTION_START.test(t) && TOPIC.test(t)) return true;
  return false;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Per-user and channel-wide limits, plus an hourly cap so a busy or spammy chat can't run up the bill.
export class Limiter {
  constructor({ perUserMs = 30_000, globalMs = 4_000, perHour = 120, now = () => Date.now() } = {}) {
    Object.assign(this, { perUserMs, globalMs, perHour, now });
    this.lastByUser = new Map();
    this.lastAny = -Infinity;
    this.stamps = [];
  }
  allow(userKey) {
    const t = this.now();
    this.stamps = this.stamps.filter((s) => t - s < 3_600_000);
    if (this.stamps.length >= this.perHour) return false;
    if (t - this.lastAny < this.globalMs) return false;
    if (t - (this.lastByUser.get(userKey) ?? -Infinity) < this.perUserMs) return false;
    return true;
  }
  record(userKey) {
    const t = this.now();
    this.lastAny = t;
    this.lastByUser.set(userKey, t);
    this.stamps.push(t);
    if (this.lastByUser.size > 5000) this.lastByUser.clear();
  }
}

// Make a model reply safe to post: one line, no markdown, only allow-listed links, no leading "/" or "."
// (chat commands on Twitch), and at most maxLen characters, cut at a word.
export function cleanReply(text, { maxLen = 200, allowedHosts = [] } = {}) {
  let s = String(text || '')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/gi, (m) => {
    const host = m.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
    return allowedHosts.some((h) => host === h || host.endsWith(`.${h}`)) ? m : '';
  });
  s = s.replace(/\s+/g, ' ').replace(/^[\s/.\\!]+/, '').trim();
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen - 1);
    const space = cut.lastIndexOf(' ');
    s = `${(space > maxLen * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:-]+$/, '')}…`;
  }
  return s;
}

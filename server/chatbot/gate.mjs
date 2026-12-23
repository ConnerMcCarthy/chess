// Pure helpers for the chat bot: which messages are worth sending to Claude, rate limits, and cleaning a
// reply before it goes into a chat. No network here, so it can be unit tested.

const QUESTION_START = /^(what|whats|what's|wat|how|who|whos|who's|which|where|wheres|where's|why|when|is|are|can|could|does|do|did|will|anyone|any1|link|site|website|name|r u|u a|ur|wdym|wym)\b/i;
const TOPIC = /\b(site|website|web site|link|url|app|overlay|effects?|extension|plugin|bingo|lichess|what is this|whats this|what's this|how does this work|bot|robot|ai|human|real person|colou?rs?|purple|gold|squares?|rarity|rare|legendary|hours?|hrs?|uptime|24\/?7|how long|ever end|ever stop|engine|eval|evals|evaluation|stockfish|bullet|blitz|hyper ?bullet|ultra ?bullet|rapid|classical)\b/i;
const AT_BOT = /\b(bot|robot|ai|clanker)\b/i;
const RUDE = /\b(dumb|stupid|sucks?|trash|garbage|useless|shut ?up|annoying|worst|idiot|lame|cringe|bad|hate|ugly|clanker|ratio|L)\b/i;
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
  if (AT_BOT.test(t) && RUDE.test(t)) return true;         // "this bot is trash": gets a playful comeback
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

// One shared gap for the bot's automatic posts: allow() says yes at most once per gapMs; big moments always pass.
// last and onAllow let the caller carry the time of the last post across restarts.
export function autoLimiter(gapMs, now = () => Date.now(), { last = -Infinity, onAllow } = {}) {
  return {
    allow({ big = false } = {}) {
      const t = now();
      if (!big && t - last < gapMs) return false;
      last = t;
      onAllow?.(t);
      return true;
    },
  };
}

// A chat line that is only a greeting ("yo", "hi chat", "HEYAA^^", "wassuupp", "yo @bot"): the bot mirrors it back.
// Letters may be stretched, and a smiley, emoji or ! may follow.
const HELLO = "yo+|hi+|h+e+l+o+|el{2,}o+|h+e+y+a*|hi+ya+|oi+|s+u+p+|wa+[sz]+u+p+|what'?s+ ?u+p+|wsg+|howdy+|hola+|gm|good (?:morning|afternoon|evening)";
const TO_WHOM = "chat|all|everyone|guys|yall|y'all|bot|people|there";
const TAIL = '\\^_*\\^|[:;=]-?[)dp3]|<3|xd|\\p{Extended_Pictographic}\\uFE0F?|[!.~]';
const GREETING = new RegExp(`^(?:${HELLO})(?: (?:${TO_WHOM}))?(?:\\s*(?:${TAIL}))*$`, 'iu');
export function greeting(text) {
  const t = String(text || '').replace(/@\w+/g, '').replace(/\s+/g, ' ').trim();
  return t.length <= 30 && GREETING.test(t) ? t : null;
}
// The same greeting however it's stretched or decorated: "Yooo!" and "yo chat" are both "yo".
export const greetingKey = (g) => g.toLowerCase().split(' ')[0].replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');

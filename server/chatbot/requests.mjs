// Viewer requests the stream acts on for a few minutes: "can we see the engine?" shows the engine bar, "can we
// watch blitz?" switches the Lichess TV channel. The bot writes them to server/data/stream-requests.json, the
// stream control service serves that file (/stream/api/requests), and the stream page asks for it every 5 seconds.

import { readFileSync, writeFileSync, renameSync } from 'node:fs';

export const CHANNEL_NAMES = { ultraBullet: 'UltraBullet', bullet: 'Bullet', blitz: 'Blitz' };

const ENGINE = /\b(engine|eval|evals|evaluation|stockfish|sf|eval ?bar)\b/i;
const ASK = /\b(can|could|pls|please|plz|lets|let's|wanna|want|switch|change|put|show|turn|go|watch|see|swap|more)\b/i;
const CHANNELS = [
  [/\b(hyper ?bullet|ultra ?bullet|ultra)\b/i, 'ultraBullet'],
  [/\bbullet\b/i, 'bullet'],
  [/\bblitz\b/i, 'blitz'],
  [/\b(rapid|classical|correspondence)\b/i, 'refused'],
];

// "These aren't 3000 rated players": the top ratings are in Bullet, so that complaint switches to Bullet.
const RATING = /\b(3000|3k|2900|2800|rated|rating|ratings|elo|(best|top) (players?|rated))\b/i;
const DOUBT = /\b(aren'?t|arent|isn'?t|isnt|not|no way|fake|lie|lies|lying|cap|low|lower|weak|where)\b/i;

// Pure: what does this chat line ask the stream to do?
// { engine?: true, channel?: id, refused?: true, ratings?: true } or null.
export function viewerRequest(text) {
  const t = String(text || '');
  const out = {};
  if (ENGINE.test(t)) out.engine = true;
  if (ASK.test(t)) {
    const hit = CHANNELS.find(([re]) => re.test(t));
    if (hit?.[1] === 'refused') out.refused = true;
    else if (hit) out.channel = hit[1];
  }
  if (!out.channel && RATING.test(t) && DOUBT.test(t)) { out.channel = 'bullet'; out.ratings = true; }
  return Object.keys(out).length ? out : null;
}

// The stream's current requests, kept in memory and in the file.
export function requestStore(file, { now = () => Date.now(), write = true } = {}) {
  let state = { engineUntil: 0, channel: null, channelUntil: 0 };
  try { state = { ...state, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch {}
  const save = () => {
    if (!write) return;
    writeFileSync(`${file}.tmp`, JSON.stringify(state));
    renameSync(`${file}.tmp`, file);
  };
  return {
    get state() { return state; },
    // The channel the stream shows right now: a viewer's pick for its 5 minutes, otherwise the default.
    channel(fallback) { return state.channel && now() < state.channelUntil ? state.channel : fallback; },
    // Asking again while it's already on doesn't extend it: 5 minutes from the first ask.
    // Returns 'on' (just turned on) or 'already'.
    engine(ms) {
      if (now() < state.engineUntil) return 'already';
      state = { ...state, engineUntil: now() + ms }; save(); return 'on';
    },
    switchTo(channel, ms) {
      if (state.channel === channel && now() < state.channelUntil) return 'already';
      state = { ...state, channel, channelUntil: now() + ms }; save(); return 'on';
    },
  };
}

// Watches the Lichess TV channel the stream follows and calls onGm(name) when a game starts with a grandmaster
// the bot hasn't hyped yet. Each GM gets one post, then not again for repeatMs (default 24 hours), so the same
// GM playing game after game stays quiet. Welcomes are at least gapMs apart (default 5 minutes). The game on screen when the bot starts doesn't count, so a restart
// doesn't post.

const LICHESS = 'https://lichess.org';

// The hype lines. {gm} becomes the grandmaster's Lichess name. KomodoHype is a Twitch emote: on YouTube it's
// swapped for 🔥 (see forPlatform).
export const GM_LINES = [
  'GM WOO',
  'Grandmaster?',
  'ITS A GRANDMASTER',
  'Grandmaster KomodoHype',
  'GM ALERT KomodoHype',
  'A wild grandmaster appears',
  'Grandmaster on the board, everybody sit up straight',
  'GM in the building KomodoHype',
  'Is that a GM? IT IS A GM',
  '{gm} is here. GRANDMASTER',
  'Welcome to the stream, GM {gm}',
  'Big title energy: GM {gm}',
  'Grandmaster spotted 👀',
  'GM GM GM',
  'Hide your queens, a grandmaster is playing',
  'Real grandmaster, real fast',
  'Grandmaster mode: ON',
  'We have a GM, chat',
];

export function forPlatform(line, platform) {
  return platform === 'YouTube' ? line.replace(/\bKomodoHype\b/g, '🔥') : line;
}

// Pick a line, never the same one twice in a row.
export function pickLine(gm, last, rnd = Math.random) {
  let i = Math.floor(rnd() * GM_LINES.length);
  if (GM_LINES[i] === last) i = (i + 1) % GM_LINES.length;
  return { line: GM_LINES[i], text: GM_LINES[i].replace(/\{gm\}/g, gm) };
}

// Pure, for tests: which GM (if any) in this new game should be hyped?
// A GM who shows up within gapMs of the last welcome is skipped for now (not marked), so they get welcomed
// at their next game after the gap.
export function gmToHype({ gameId, lastGameId, gms, hyped, now, repeatMs, lastPostAt = -Infinity, gapMs = 0 }) {
  if (!gameId || gameId === lastGameId || lastGameId === undefined) return null;
  if (now - lastPostAt < gapMs) return null;
  return gms.find((name) => !(now - (hyped.get(name.toLowerCase()) ?? -Infinity) < repeatMs)) || null;
}

// state ({ hyped, lastPostAt }) and onState let the caller save who was welcomed, so a restart doesn't welcome them again.
export function startGmWatch({ tvChannel, repeatMs = 24 * 3_600_000, gapMs = 5 * 60_000, pollMs = 15_000, onGm, state = {}, onState, log = console }) {
  let lastGameId;                 // undefined until the first successful look
  let lastPostAt = state.lastPostAt ?? -Infinity;
  const hyped = new Map(Object.entries(state.hyped || {}));   // lowercased GM name -> when they were hyped
  let stopped = false;

  async function tick() {
    try {
      const channels = await getJson(`${LICHESS}/api/tv/channels`);
      const gameId = channels[typeof tvChannel === 'function' ? tvChannel() : tvChannel]?.gameId;
      if (gameId && gameId !== lastGameId) {
        let gms = [];
        if (lastGameId !== undefined) {
          const g = await getJson(`${LICHESS}/game/export/${gameId}?moves=false&clocks=false&evals=false`);
          gms = ['white', 'black'].map((s) => g.players?.[s]?.user).filter((u) => u?.title === 'GM').map((u) => u.name);
        }
        const now = Date.now();
        const gm = gmToHype({ gameId, lastGameId, gms, hyped, now, repeatMs, lastPostAt, gapMs });
        // onGm returns false when the bot's shared post limit held it back: then the GM isn't marked as welcomed.
        if (gm && onGm(gm) !== false) {
          lastPostAt = now;
          for (const name of gms) hyped.set(name.toLowerCase(), now);   // two GMs at once: one post covers both
          for (const [k, t] of hyped) if (now - t >= repeatMs) hyped.delete(k);
          onState?.({ lastPostAt, hyped: Object.fromEntries(hyped) });
          log.info?.(`[gm] new game ${gameId}: GM ${gm}`);
        }
        lastGameId = gameId;
      }
    } catch (e) {
      log.warn?.(`[gm] lichess: ${e.message}`);
    }
    if (!stopped) setTimeout(tick, pollMs);
  }

  tick();
  return { stop: () => { stopped = true; } };
}

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

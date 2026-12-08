// Chat comments for Tactic Bingo moments on the stream: legendary tactics, a few favourite rare ones, BINGO! /
// multi-bingo / BLACKOUT! / one square to go, and milestones (every 1,000 games, every 100th of a tracked tactic).
//
// The stream page already sends its counts to the status relay every 20 seconds (under the stream's tally key,
// in server/data/stream-control.json): bingo squares in `tactics`, other keys (including bingoLine, bingoMulti,
// bingoBlackout, bingoNear from the bingo card) in `all`, and games. This polls those totals and comments on
// whatever went up. Comments land up to ~35 seconds after the move. The first read is only a baseline, so a
// restart doesn't post.

import { readFileSync } from 'node:fs';
import { SQUARES } from '../../src/bingo-core.js';

const cleanName = (s) => s.name.replace(/­/g, '');   // drop soft hyphens
const TIER = Object.fromEntries(SQUARES.map((s) => [s.id, s.tier]));
const NAME = Object.fromEntries(SQUARES.map((s) => [s.id, cleanName(s)]));
export const LEGENDARY = Object.fromEntries(SQUARES.filter((s) => s.tier === 'legendary').map((s) => [s.id, cleanName(s)]));
export const RARE_PICKS = ['enPassant', 'pigs', 'tripleFork', 'royalFork', 'backRank', 'discoveredCheck', 'counterattack'];

// ---------- reactions ----------
// Reactions are { tw, yt }: Twitch emotes only show as pictures on Twitch, so YouTube gets an emoji instead.
// Every emote here is in Twitch's global set (checked against the Helix API, 2026-12-06).
const E = (tw, yt) => ({ tw, yt });
const R = {
  pog: E('PogChamp', '😲'), komodo: E('KomodoHype', '🔥'), whoa: E('WhoaFace', '😳'), wut: E('WutFace', '😱'),
  blood: E('BloodTrail', '💪'), lit: E('CurseLit', '🔥'), glitchLit: E('GlitchLit', '🔥'), clap: E('ClapHands', '👏'),
  kapow: E('KAPOW', '💥'), party: E('PartyTime', '🥳'), notLike: E('NotLikeThis', '😩'), lul: E('LUL', '😂'),
  hmm: E('HmmFace', '🤔'), goat: E('GoatEmotey', '🐐'), squid: E('Squid1 Squid2 Squid3 Squid4', '🐙'),
  illuminati: E('TheIlluminati', '👁️'), seems: E('SeemsGood', '👍'),
};
const ANY = [R.pog, R.komodo, R.whoa, R.blood, R.lit, R.glitchLit, R.clap, R.kapow, R.party,
  'O.O', 'o_O', ':O', 'WOO', '!!', '🔥', '😱', '🤯', '👀', '😮', '‼️'];

// ---------- lines ----------
// names: what to call it (picked at random). fit: reactions that suit it. calm: no "WOO"/"!!" shapes.
// exact: post the name as it is, nothing added. avoid: reactions never used for it ('WOO' also drops the "NAME WOO" shape).
// Single squares are keyed by their bingo id; bingo events by their count key.
export const LINES = {
  // legendary
  doubleCheck:    { names: ['DOUBLE CHECK', 'Double check', 'CHECK CHECK'], fit: [R.kapow, '⚡', '‼️'] },
  kingFork:       { names: ['KING FORK', 'Royal fork', 'Fork on the king'], fit: ['🍴', '👑', R.whoa] },
  queenEndgame:   { names: ['QUEEN ENDGAME', 'Queen vs queen', 'Queen duel'], fit: ['👑', '⚔️', R.party] },
  octopus:        { names: ['OCTOPUS', 'Octopus knight', 'THE OCTOPUS'], fit: [R.squid, R.squid, '🐙'] },
  trappedQueen:   { names: ['QUEEN TRAPPED', 'Trapped queen', 'Queen in a cage'], fit: [R.notLike, R.wut, '😬'] },
  kingsDiscovery: { names: ["KING'S DISCOVERY", 'King reveal', 'Discovered by the king'], fit: [R.illuminati, '👑', R.whoa] },
  castleCheck:    { names: ['CASTLE CHECK', 'Castle with check', 'Castling check'], fit: ['🏰', R.kapow, R.whoa] },
  stalemate:      { names: ['STALEMATE', 'Stalemate?!', 'No moves left'], fit: [R.lul, '🧊', R.wut] },
  upset:          { names: ['UPSET', 'TIME UPSET', 'Flagged the favorite'], fit: [R.wut, '😱', '⏰'] },
  pawnMate:       { names: ['PAWN MATE', 'Mate by pawn', 'Pawn delivers mate'], fit: [R.blood, '♟️', R.clap] },
  underpromotion: { names: ['UNDERPROMOTION', 'Underpromo', 'Not a queen?!'], fit: [R.hmm, R.whoa, '🤨'] },
  smothered:      { names: ['SMOTHERED', 'Smothered mate', 'SMOTHERED MATE'], fit: [R.goat, '😵', '🐴'] },
  insufficient:   { names: ['INSUFFICIENT MATERIAL', 'Not enough material', 'Out of material'], fit: [R.lul, '🤷', '🫠'], avoid: ['WOO', R.pog] },
  zugzwang:       { names: ['ZUGZWANG', 'Zugzwang?!', 'ZUGZWANG'], fit: [R.hmm, '⛓️', R.whoa] },
  // rare picks
  enPassant:      { names: ['EN PASSANT', 'Holy hell', 'Google en passant'], fit: ['O.O', R.whoa, '🤯'] },
  pigs:           { names: ['Oink oink'], fit: [], exact: true },
  tripleFork:     { names: ['TRIPLE FORK', 'Fork fork fork', 'Triple fork'], fit: ['🍴🍴🍴', R.kapow, R.whoa] },
  royalFork:      { names: ['ROYAL FORK', 'The family fork', 'Royal fork'], fit: ['👑🍴', R.whoa, R.pog] },
  backRank:       { names: ['BACK RANK', "Should've made luft", 'Back-rank mate'], fit: ['😵', R.notLike, R.wut] },
  discoveredCheck:{ names: ['DISCOVERED CHECK', 'Surprise check', 'Discovered check'], fit: ['O.O', R.whoa, '⚡'] },
  counterattack:  { names: ['COUNTERATTACK', 'Counter punch', 'Ignore the threat', 'Counterattack'], fit: ['⚔️', R.blood, R.kapow] },
  // bingo card
  bingoLine:      { names: ['BINGO', 'BINGO!', 'B-I-N-G-O'], fit: [R.komodo, '🎉', R.party, R.whoa] },
  bingoMulti:     { names: ['MULTI BINGO', 'BINGO BINGO', 'TWO LINES AT ONCE'], fit: ['O.O', '🤯', R.pog] },
  bingoBlackout:  { names: ['BLACKOUT!!!', 'THE WHOLE CARD', 'BLACKOUT'], fit: [R.pog, '😱', R.komodo] },
  bingoNear:      { names: ['One square from BINGO', 'So close', 'One more square...'], fit: ['👀', 'O.O', R.hmm], calm: true },
};
export const BINGO_KEYS = ['bingoLine', 'bingoMulti', 'bingoBlackout', 'bingoNear'];

const pick = (a, rnd) => a[Math.floor(rnd() * a.length)];
const show = (r, platform) => (typeof r === 'string' ? r : platform === 'YouTube' ? r.yt : r.tw);
const linesFor = (id) => LINES[id] || { names: [NAME[id].toUpperCase(), NAME[id]], fit: ANY };   // a newly legendary square

// One comment for the ids just seen, per platform: { Twitch: '...', YouTube: '...' }. Up to two names joined.
export function comment(ids, rnd = Math.random) {
  const known = [...new Set(ids)].filter((id) => LINES[id] || NAME[id]);
  if (!known.length) return null;
  const main = linesFor(known[0]);
  const name = known.slice(0, 2).map((id) => pick(linesFor(id).names, rnd)).join(' + ');
  if (main.exact && known.length === 1) return { Twitch: name, YouTube: name };
  const avoid = main.avoid || [];
  const any = ANY.filter((r) => !avoid.includes(r));
  const r1 = rnd() < 0.5 ? pick(main.fit, rnd) : pick(any, rnd);
  const r2 = pick(any, rnd);
  const forms = (main.calm ? [0, 1] : [0, 1, 2, 3, 4, 5]).filter((f) => !(f === 2 && avoid.includes('WOO')));
  const form = forms[Math.floor(rnd() * forms.length)];
  const build = (platform) => {
    const a = show(r1, platform), b = show(main.calm ? r1 : r2, platform);
    return [
      `${name} ${a}`,
      main.calm ? `${name}...` : `${name}!`,
      `${name} WOO`,
      `${name}!! ${a}`,
      `${a} ${name} ${a}`,
      `${name} ${a} ${b === a ? '' : b}`.trim(),
    ][form];
  };
  return { Twitch: build('Twitch'), YouTube: build('YouTube') };
}
// "One square to go", naming the square(s) that would finish a line: "Doubled rooks for a bingo".
export function nearComment(need, rnd = Math.random) {
  const names = [...new Set(need)].filter((id) => NAME[id]).slice(0, 2).map((id) => NAME[id]);
  if (!names.length) return comment(['bingoNear'], rnd);
  const x = names.join(' or ');
  const lower = x[0].toLowerCase() + x.slice(1);
  const r = pick(['👀', 'O.O', R.hmm, '🤞', ''], rnd);
  const text = pick([`${x} for a bingo`, `${x} for a bingo`, `Need ${lower} for a bingo`, `Just ${lower} away from BINGO`, `${x} and it's BINGO`], rnd);
  const out = (platform) => `${text} ${show(r, platform)}`.trim();
  return { Twitch: out('Twitch'), YouTube: out('YouTube') };
}

// Kept for older callers and tests.
export const legendaryComment = comment;

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const fmt = (n) => n.toLocaleString('en-US');
export function milestoneComment(m, rnd = Math.random) {
  const r = pick([R.komodo, R.party, R.pog, '🎉', '🏆'], rnd);
  const text = m.kind === 'games'
    ? pick([`${fmt(m.n)} games streamed`, `Game number ${fmt(m.n)} on stream`, `${fmt(m.n)} games and counting`], rnd)
    : `${ordinal(m.n)} ${NAME[m.id] || m.id} on stream`;
  return { Twitch: `${text} ${show(r, 'Twitch')}`, YouTube: `${text} ${show(r, 'YouTube')}` };
}

// ---------- reading the counts ----------
export function totalsFrom(tally) {
  const t = {};
  for (const s of Object.values(tally?.speeds || {})) for (const [id, n] of Object.entries(s.tactics || {})) t[id] = (t[id] || 0) + n;
  return t;
}
export function snapshot(tally) {
  const tactics = totalsFrom(tally), all = {};
  let games = 0;
  for (const s of Object.values(tally?.speeds || {})) {
    games += s.games || 0;
    for (const [id, n] of Object.entries(s.all || {})) all[id] = (all[id] || 0) + n;
  }
  return { tactics, all, games };
}

// Ids whose count went up since the last read (each listed once per sighting, at most 3).
export function newSightings(prev, totals, ids = Object.keys(LEGENDARY)) {
  if (!prev) return [];
  const out = [];
  for (const id of ids) {
    const n = (totals[id] || 0) - (prev[id] || 0);
    for (let i = 0; i < Math.min(n, 3); i++) out.push(id);
  }
  return out;
}

// Everything worth a comment between two snapshots. Pure, for tests.
//   cooldowns: { id: ms }, lastAt: Map id -> time of last post, now.
export function moments(prev, cur, { cooldowns = {}, lastAt = new Map(), now = Date.now() } = {}) {
  if (!prev) return { posts: [], milestones: [], need: [] };
  const tracked = [...Object.keys(LEGENDARY), ...RARE_PICKS.filter((id) => TIER[id] !== 'legendary')];
  const seen = [...newSightings(prev.tactics, cur.tactics, tracked), ...newSightings(prev.all, cur.all, BINGO_KEYS)];
  const ok = [...new Set(seen)].filter((id) => !(now - (lastAt.get(id) ?? -Infinity) < (cooldowns[id] || 0)));
  // Bingo events and tactics are separate posts (a tactic often completes the line): bingo first.
  const bingo = ok.filter((id) => BINGO_KEYS.includes(id));
  const order = ['bingoBlackout', 'bingoMulti', 'bingoLine', 'bingoNear'];
  const posts = [];
  if (bingo.length) posts.push([order.find((k) => bingo.includes(k))]);
  const tactics = ok.filter((id) => !BINGO_KEYS.includes(id)).sort((a, b) => (TIER[a] === 'legendary' ? -1 : 0) - (TIER[b] === 'legendary' ? -1 : 0));
  if (tactics.length) posts.push(tactics.slice(0, 2));
  const milestones = [];
  if (Math.floor(cur.games / 1000) > Math.floor(prev.games / 1000)) milestones.push({ kind: 'games', n: Math.floor(cur.games / 1000) * 1000 });
  for (const id of tracked) {
    const a = prev.tactics[id] || 0, b = cur.tactics[id] || 0;
    if (Math.floor(b / 100) > Math.floor(a / 100)) milestones.push({ kind: 'tactic', id, n: Math.floor(b / 100) * 100 });
  }
  // The square(s) a "one to go" names come in as near<SquareId> counts beside bingoNear.
  const need = Object.keys(cur.all).filter((k) => /^near[A-Z]/.test(k) && (cur.all[k] || 0) > (prev.all[k] || 0))
    .map((k) => k[4].toLowerCase() + k.slice(5));
  return { posts, milestones: milestones.slice(0, 1), need };
}

export function startBingoWatch({ settingsFile, relay = 'http://127.0.0.1:3008', pollMs = 15_000, cooldowns = {}, onPost, log = console }) {
  let prev = null;
  let stopped = false;
  const lastAt = new Map();

  async function tick() {
    try {
      const key = JSON.parse(readFileSync(settingsFile, 'utf8')).tallyKey;
      if (!/^[A-Za-z0-9_-]{22,64}$/.test(key || '')) throw new Error('no tallyKey in stream settings');
      const res = await fetch(`${relay}/status/api/${encodeURIComponent(key)}/tally`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`relay ${res.status}`);
      const cur = snapshot(await res.json());
      const went = (a, b) => Object.keys(a).some((id) => (b[id] || 0) < a[id]);
      const reset = prev && (went(prev.tactics, cur.tactics) || went(prev.all, cur.all) || cur.games < prev.games);
      const now = Date.now();
      const { posts, milestones, need } = reset ? { posts: [], milestones: [], need: [] } : moments(prev, cur, { cooldowns, lastAt, now });
      prev = cur;
      // onPost(lines, { big }) returns false when the bot's shared post limit held it back. Big moments
      // (blackout, multi bingo, milestones) are flagged so they can always go out.
      for (const ids of posts) {
        const c = ids[0] === 'bingoNear' ? nearComment(need) : comment(ids);
        const big = ids.some((id) => id === 'bingoBlackout' || id === 'bingoMulti');
        const sent = c ? onPost(c, { big }) !== false : false;
        if (sent) ids.forEach((id) => lastAt.set(id, now));
        log.info?.(`[bingo] ${ids.join(', ')}${ids[0] === 'bingoNear' && need.length ? ` (needs ${need.join(', ')})` : ''}${sent ? '' : ' (held back)'}`);
      }
      for (const m of milestones) {
        log.info?.(`[bingo] milestone ${m.kind} ${m.id || ''} ${m.n}`);
        onPost(milestoneComment(m), { big: true });
      }
    } catch (e) {
      log.warn?.(`[bingo] ${e.message}`);
    }
    if (!stopped) setTimeout(tick, pollMs);
  }

  tick();
  return { stop: () => { stopped = true; } };
}

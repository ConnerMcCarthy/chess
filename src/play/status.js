// Reports what you're doing on the site (playing, watching, looking for a game) to the status relay,
// so the "status" OBS overlay can show it. Off until you turn it on (that makes the secret key).

const KEY = 'chess-status-key';
const HEARTBEAT_MS = 60000;   // the relay goes idle after 5 minutes without one (site closed)

export const statusKey = () => localStorage.getItem(KEY);

export function enableStatus() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  localStorage.setItem(KEY, key);
  last = null;
  return key;
}

export function disableStatus() {
  const key = statusKey();
  if (key) post(key, { state: 'idle' }, true);
  localStorage.removeItem(KEY);
  last = null;
}

export function overlayUrl(key = statusKey()) {
  return key ? `${location.origin}/overlay/status/#key=${key}` : '';
}

let last = null, lastAt = 0;

// Several tabs of the site share one key. Each tells the others its status, and all of them send the same
// winner (playing > looking for a game > watching > idle; newest wins a tie), so the overlay doesn't flicker.
const TAB = Math.random().toString(36).slice(2);
const RANK = { playing: 3, seeking: 2, watching: 1, idle: 0 };
const others = new Map();   // tab -> { status, since, at }
const chan = typeof BroadcastChannel === 'function' ? new BroadcastChannel('chess-status') : null;
let mine = { status: { state: 'idle' }, since: 0 };
chan?.addEventListener('message', (e) => {
  const m = e.data;
  if (!m?.tab || m.tab === TAB) return;
  if (m.gone) others.delete(m.tab); else others.set(m.tab, { status: m.status, since: m.since, at: Date.now() });
});

function effective(includeMine = true) {
  const now = Date.now();
  let best = includeMine ? mine : { status: { state: 'idle' }, since: 0 };
  for (const [tab, o] of others) {
    if (now - o.at > 75000) { others.delete(tab); continue; }   // gone quiet (background tabs tick about once a minute)
    const r = RANK[o.status?.state] ?? 0, rb = RANK[best.status.state] ?? 0;
    if (r > rb || (r === rb && r > 0 && o.since > best.since)) best = o;
  }
  return best.status;
}

// Call often: only sends when the status changed, plus a heartbeat once a minute.
export function reportStatus(own) {
  const key = statusKey();
  if (!key) return;
  if (JSON.stringify(own) !== JSON.stringify(mine.status)) mine = { status: own, since: Date.now() };
  chan?.postMessage({ tab: TAB, status: mine.status, since: mine.since });
  const status = effective();
  const json = JSON.stringify(status);
  if (json === last && Date.now() - lastAt < HEARTBEAT_MS) return;
  last = json; lastAt = Date.now();
  post(key, status);
}

function post(key, status, beacon) {
  const url = `/status/api/${key}`;
  const body = JSON.stringify(status);
  if (beacon && navigator.sendBeacon) { navigator.sendBeacon(url, new Blob([body], { type: 'application/json' })); return; }
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
    .catch(() => { last = null; });   // try again next tick
}

// Closing the tab: tell the overlay right away instead of waiting for the relay to time out.
addEventListener('pagehide', () => {
  chan?.postMessage({ tab: TAB, gone: true });
  const key = statusKey();
  if (key) post(key, effective(false), true);   // whatever the other tabs are doing, or idle
});

// "10+30", with Lichess's fractions for very short clocks. limit and increment in seconds.
export function tcText(limit, increment) {
  if (limit == null) return '';
  const m = limit / 60;
  const min = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1.5: '1½' }[m] ?? String(Math.round(m * 100) / 100);
  return `${min}+${increment ?? 0}`;
}

export const variantText = (key) => ({ standard: 'Chess', kingOfTheHill: 'King of the Hill', chess960: 'Chess960', fromPosition: 'Chess' }[key || 'standard']
  || String(key).replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()));

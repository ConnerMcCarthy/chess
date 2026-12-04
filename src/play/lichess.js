// Minimal Lichess API client for the play site. Everything here needs only the board:play scope.

// Test hook: point the site at a mock server (only read from localStorage, never from the URL).
export const HOST = localStorage.getItem('chess-lichess-host') || 'https://lichess.org';

export class LichessError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class Lichess {
  constructor(token) { this.token = token; }

  fetch(path, { method = 'GET', form, signal } = {}) {
    const headers = this.token ? { Authorization: `Bearer ${this.token}` } : {};
    let body;
    if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== '')).toString();
    }
    return fetch(HOST + path, { method, headers, body, signal });
  }

  async json(path, opts) {
    const res = await this.fetch(path, opts);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) throw new LichessError(res.status, errorText(data, text, res.status));
    return data;
  }

  post(path, form) { return this.json(path, { method: 'POST', form: form || {} }); }

  // Open an NDJSON stream and call onMsg for each object. Resolves when the stream ends.
  async stream(path, onMsg, opts = {}) {
    const res = await this.fetch(path, opts);
    if (!res.ok) {
      const text = await res.text();
      let data = null; try { data = JSON.parse(text); } catch { /* ignore */ }
      throw new LichessError(res.status, errorText(data, text, res.status));
    }
    await readNdjson(res, onMsg);
  }

  account() { return this.json('/api/account'); }
  playing() { return this.json('/api/account/playing?nb=10'); }

  move(id, uci, offeringDraw) { return this.post(`/api/board/game/${id}/move/${uci}${offeringDraw ? '?offeringDraw=true' : ''}`); }
  resign(id) { return this.post(`/api/board/game/${id}/resign`); }
  abort(id) { return this.post(`/api/board/game/${id}/abort`); }
  draw(id, accept) { return this.post(`/api/board/game/${id}/draw/${accept ? 'yes' : 'no'}`); }
  claimVictory(id) { return this.post(`/api/board/game/${id}/claim-victory`); }

  challengeUser(username, { limit, increment, rated, color, variant }) {
    return this.post(`/api/challenge/${encodeURIComponent(username)}`, { 'clock.limit': limit, 'clock.increment': increment, rated, color, variant });
  }
  challengeAi({ level, limit, increment, color, variant }) {
    return this.post('/api/challenge/ai', { level, 'clock.limit': limit, 'clock.increment': increment, color, variant });
  }
  acceptChallenge(id) { return this.post(`/api/challenge/${id}/accept`); }
  declineChallenge(id) { return this.post(`/api/challenge/${id}/decline`); }
  cancelChallenge(id) { return this.post(`/api/challenge/${id}/cancel`); }
}

function errorText(data, text, status) {
  if (data?.error) return typeof data.error === 'string' ? data.error : Object.values(data.error).flat().join(', ');
  if (data?.global) return [].concat(data.global).join(', ');
  return text?.slice(0, 200) || `HTTP ${status}`;
}

export async function readNdjson(res, onMsg) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;  // keep-alive
      let msg;
      try { msg = JSON.parse(line); } catch { console.warn('bad line', line); continue; }
      onMsg(msg);
    }
  }
  const rest = buf.trim();
  if (rest) { try { onMsg(JSON.parse(rest)); } catch { /* ignore */ } }
}

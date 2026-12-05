// "Log in with Lichess": OAuth2 authorization code flow with PKCE. No client registration needed.
import { HOST } from './lichess.js';

const CLIENT_ID = location.host;   // chess.connermccarthy.com or chesseffects.app: Lichess shows it when you log in
const SCOPES = 'board:play';
const TOKEN_KEY = 'chess-lichess-token';

const redirectUri = () => `${location.origin}/`;

function randomString(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return base64url(a);
}
function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getToken() { return localStorage.getItem(TOKEN_KEY); }

export async function login() {
  const verifier = randomString(64);
  const state = randomString(16);
  sessionStorage.setItem('oauth-verifier', verifier);
  sessionStorage.setItem('oauth-state', state);
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
  });
  location.href = `${HOST}/oauth?${q}`;
}

// Call on page load. Returns the token if we just came back from Lichess with a code.
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return null;
  const clean = () => history.replaceState(null, '', location.pathname + location.hash);
  const state = sessionStorage.getItem('oauth-state');
  const verifier = sessionStorage.getItem('oauth-verifier');
  sessionStorage.removeItem('oauth-state');
  sessionStorage.removeItem('oauth-verifier');
  if (q.get('error')) { clean(); throw new Error(q.get('error') === 'access_denied' ? 'Login cancelled.' : q.get('error_description') || q.get('error')); }
  if (!state || q.get('state') !== state || !verifier) { clean(); throw new Error('Login expired or was started in another tab. Please try again.'); }
  const res = await fetch(`${HOST}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code'), code_verifier: verifier, redirect_uri: redirectUri(), client_id: CLIENT_ID }),
  });
  clean();
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(data.error_description || data.error || 'Lichess did not return a token.');
  localStorage.setItem(TOKEN_KEY, data.access_token);
  return data.access_token;
}

export async function logout() {
  const token = getToken();
  localStorage.removeItem(TOKEN_KEY);
  if (token) {
    // Revoke it on Lichess too, so it can't be reused.
    try { await fetch(`${HOST}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }); } catch { /* offline: fine */ }
  }
}

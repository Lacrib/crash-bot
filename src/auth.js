/**
 * BC Game auth — cookie-based session management.
 *
 * BC Game uses httpOnly cookies (TK + SESSION + JSESSIONID).
 * No programmatic login possible (hcaptcha + ECIES-encrypted password).
 *
 * Flow:
 *   1. User exports cookies from browser (Cookie Editor extension)
 *   2. User sends /setcookies <json> via Telegram
 *   3. Bot saves cookies to session.json and uses them for all requests
 *   4. When cookies expire, user repeats step 2
 */

import fs   from 'fs';
import path from 'path';

const SESSION_FILE = path.resolve('./session.json');
const BASE_URL     = 'https://bc.game';
const UA           = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';

// ── Cookie helpers ────────────────────────────────────────────────────────────

export function cookiesFromArray(arr) {
  // Accepts the decrypted cookies.json array format
  return arr
    .filter(c => c.domain?.includes('bc.game'))
    .map(c => `${c.name}=${c.value}`)
    .join('; ');
}

export function saveCookies(cookieStr) {
  fs.writeFileSync(SESSION_FILE, JSON.stringify({
    cookie:    cookieStr,
    savedAt:   Date.now(),
  }));
}

export function loadCookies() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    }
  } catch {}
  return null;
}

// ── HTTP helpers ──────────────────────────────────────────────────────────────

function baseHeaders(cookie) {
  return {
    'User-Agent': UA,
    'Origin':     BASE_URL,
    'Referer':    `${BASE_URL}/`,
    'Accept':     'application/json',
    ...(cookie ? { 'Cookie': cookie } : {}),
  };
}

export async function getBalance(cookie) {
  const res  = await fetch(`${BASE_URL}/api/user/amount/`, {
    headers: baseHeaders(cookie),
  });
  const json = await res.json();
  if (json.code !== 0) throw new Error(`Balance fetch failed: code=${json.code} msg=${json.msg}`);

  const accounts = json.data?.accounts ?? json.data ?? [];
  const ngn = Array.isArray(accounts)
    ? accounts.find(a => (a.currency ?? a.currencyName) === 'NGNFIAT')
    : null;

  return ngn ? parseFloat(ngn.amount ?? 0) : 0;
}

import { computeWsTokens, computeFinalP } from './ws_token.js';

export async function getWsToken(cookie) {
  const UA     = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';
  // Step 1: compute prefix via WASM t1(userAgent)
  const { prefix } = await computeWsTokens(UA);

  // Step 2: call /test/?p=<prefix> with session cookie
  const res  = await fetch(`https://socketv4.bc.game/test/?p=${prefix}`, {
    headers: { ...baseHeaders(cookie), Origin: BASE_URL },
  });
  if (!res.ok) throw new Error(`WS token fetch failed: ${res.status}`);
  const testResponse = (await res.text()).trim();
  const { log } = await import('./notify.js');
  log(`[ws_token] prefix=${prefix} t=${testResponse.slice(0,20)}…`);

  // Step 3: compute final p via WASM t2(testResponse, userAgent)
  const p = await computeFinalP(testResponse, UA);
  log(`[ws_token] p=${p.slice(0,20)}…`);

  return { p, t: testResponse };
}

export async function validateCookies(cookie) {
  try {
    const res  = await fetch(`${BASE_URL}/api/account/get/`, {
      headers: baseHeaders(cookie),
    });
    const json = await res.json();
    if (json.code !== 0) return null;

    // visitor:true / login:false means the session is not authenticated
    if (json.data?.visitor || !json.data?.uid) return null;

    const uid = json.data.uid ?? json.data.userId;

    // Get display name from intercom JWT (has nickname)
    const jwtRes  = await fetch(`${BASE_URL}/api/user/intercom/jwt/`, {
      headers: baseHeaders(cookie),
    }).catch(() => null);
    const jwtJson = jwtRes ? await jwtRes.json().catch(() => ({})) : {};
    const name    = jwtJson.data?.name ?? `User #${uid}`;

    return { ...json.data, name };
  } catch {
    return null;
  }
}

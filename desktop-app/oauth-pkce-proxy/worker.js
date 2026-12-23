/**
 * Hardened Cloudflare Worker — Optional Zero-Secret-On-PC OAuth 2.0 PKCE Token Exchange Proxy
 *
 * Security controls:
 *   - HTTPS POST /oauth/token only + Cache-Control: no-store + HSTS
 *   - Strict client_id allowlist + required X-RRN-Client application header
 *   - Strict 127.0.0.1 ephemeral port loopback redirect_uri validation
 *   - Mandatory RFC 7636 PKCE code_verifier format validation (43..128 URL-safe chars)
 *   - Request payload size cap (<= 4096 bytes) + per-IP sliding-window rate limit (20 req / 10 min)
 *   - Zero logging of tokens, authorization codes, or client secrets
 *
 * Wrangler Secrets (NEVER commit to Git!):
 *   wrangler secret put GOOGLE_DESKTOP_CLIENT_ID
 *   wrangler secret put GOOGLE_DESKTOP_CLIENT_SECRET
 */

const ipBuckets = new Map();
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQ = 20;
const PKCE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const LOOPBACK_URI_RE = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/oauth2\/callback$/;

function checkRateLimit(ip) {
  const now = Date.now();
  const list = (ipBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX_REQ) {
    ipBuckets.set(ip, list);
    return false;
  }
  list.push(now);
  ipBuckets.set(ip, list);
  return true;
}

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/oauth/token') {
      return jsonResp({ error: 'not_found' }, 404);
    }

    if (request.headers.get('X-RRN-Client') !== 'ride-report-notes-desktop') {
      return jsonResp({ error: 'forbidden', error_description: 'Missing client header' }, 403);
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!checkRateLimit(clientIp)) {
      return jsonResp({ error: 'rate_limited', error_description: 'Too many OAuth requests' }, 429);
    }

    const rawText = await request.text();
    if (rawText.length > 4096) {
      return jsonResp({ error: 'payload_too_large' }, 413);
    }

    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      return jsonResp({ error: 'invalid_request', error_description: 'Invalid JSON body' }, 400);
    }

    const allowedClientId = String(env.GOOGLE_DESKTOP_CLIENT_ID || '').trim();
    const clientSecret = String(env.GOOGLE_DESKTOP_CLIENT_SECRET || '').trim();
    if (!allowedClientId || !clientSecret) {
      return jsonResp({ error: 'server_error', error_description: 'Proxy secrets not configured' }, 500);
    }

    if (body.client_id !== allowedClientId) {
      return jsonResp({ error: 'invalid_client', error_description: 'Unauthorized client_id' }, 403);
    }

    const params = new URLSearchParams();
    params.set('client_id', allowedClientId);
    params.set('client_secret', clientSecret);

    if (body.grant_type === 'authorization_code') {
      const m = LOOPBACK_URI_RE.exec(String(body.redirect_uri || ''));
      const port = m ? Number(m[1]) : 0;
      if (!m || port < 1024 || port > 65535) {
        return jsonResp({ error: 'invalid_request', error_description: 'Invalid loopback redirect_uri' }, 400);
      }
      if (!body.code || !PKCE_VERIFIER_RE.test(String(body.code_verifier || ''))) {
        return jsonResp({ error: 'invalid_request', error_description: 'Valid PKCE code and code_verifier required' }, 400);
      }
      params.set('grant_type', 'authorization_code');
      params.set('code', String(body.code));
      params.set('code_verifier', String(body.code_verifier));
      params.set('redirect_uri', String(body.redirect_uri));
    } else if (body.grant_type === 'refresh_token') {
      if (!body.refresh_token || String(body.refresh_token).length < 16) {
        return jsonResp({ error: 'invalid_request', error_description: 'Valid refresh_token required' }, 400);
      }
      params.set('grant_type', 'refresh_token');
      params.set('refresh_token', String(body.refresh_token));
    } else {
      return jsonResp({ error: 'unsupported_grant_type' }, 400);
    }

    const googleRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const text = await googleRes.text();
    return new Response(text, {
      status: googleRes.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};

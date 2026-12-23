/**
 * Optional Cloudflare Worker — Zero-Secret-On-PC OAuth 2.0 PKCE Token Exchange Proxy
 *
 * Deploy once so Ride Report Notes Windows Desktop installs NEVER need any client_secret
 * on user PCs OR in GitHub source code!
 *
 * Wrangler Secrets to configure on Cloudflare (NEVER commit to Git!):
 *   wrangler secret put GOOGLE_DESKTOP_CLIENT_ID
 *   wrangler secret put GOOGLE_DESKTOP_CLIENT_SECRET
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/oauth/token') {
      return new Response('Not found', { status: 404 });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: 'invalid_request', error_description: 'Invalid JSON body' }, { status: 400 });
    }

    const allowedClientId = String(env.GOOGLE_DESKTOP_CLIENT_ID || '').trim();
    const clientSecret = String(env.GOOGLE_DESKTOP_CLIENT_SECRET || '').trim();
    if (!allowedClientId || !clientSecret) {
      return Response.json({ error: 'server_error', error_description: 'Proxy not configured' }, { status: 500 });
    }

    // Strictly allow ONLY our official Desktop Client ID & loopback 127.0.0.1 redirect URI
    if (body.client_id !== allowedClientId) {
      return Response.json({ error: 'invalid_client', error_description: 'Unauthorized client_id' }, { status: 403 });
    }

    const params = new URLSearchParams();
    params.set('client_id', allowedClientId);
    params.set('client_secret', clientSecret);

    if (body.grant_type === 'authorization_code') {
      if (!/^http:\/\/127\.0\.0\.1:\d+\/oauth2\/callback$/.test(String(body.redirect_uri || ''))) {
        return Response.json({ error: 'invalid_request', error_description: 'Invalid loopback redirect_uri' }, { status: 400 });
      }
      if (!body.code || !body.code_verifier) {
        return Response.json({ error: 'invalid_request', error_description: 'PKCE code and code_verifier required' }, { status: 400 });
      }
      params.set('grant_type', 'authorization_code');
      params.set('code', String(body.code));
      params.set('code_verifier', String(body.code_verifier));
      params.set('redirect_uri', String(body.redirect_uri));
    } else if (body.grant_type === 'refresh_token') {
      if (!body.refresh_token) {
        return Response.json({ error: 'invalid_request', error_description: 'refresh_token required' }, { status: 400 });
      }
      params.set('grant_type', 'refresh_token');
      params.set('refresh_token', String(body.refresh_token));
    } else {
      return Response.json({ error: 'unsupported_grant_type' }, { status: 400 });
    }

    const googleRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const text = await googleRes.text();
    return new Response(text, {
      status: googleRes.status,
      headers: { 'Content-Type': 'application/json' },
    });
  },
};

/**
 * Ride Report Notes Windows Desktop — Native Google OAuth 2.0 Service
 *
 * Security & Compliance (RFC 8252 + RFC 7636):
 *   - Authorization Code Flow + PKCE (S256) + CSRF state nonce
 *   - Opens real Windows system browser (NEVER embedded WebView / NEVER file:// Web GIS)
 *   - Ephemeral loopback HTTP listener strictly bound to 127.0.0.1:<dynamic-port>
 *   - ZERO Client Secret embedded anywhere in app or config
 *   - Windows DPAPI encrypted token storage via Electron safeStorage (ZERO plaintext tokens on disk)
 *   - Automatic session restore on launch + silent refresh_token rotation + revoke on sign-out
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const DEFAULT_DESKTOP_CLIENT_ID =
  '182926987961-rt66kpo6nrearp6e2l9p8iaobpauia92.apps.googleusercontent.com';

const DEFAULT_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
];

const EMBEDDED_SECRET_PATTERN = /\bGOCSPX-[A-Za-z0-9_-]{12,}\b/;

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function generatePkcePair() {
  const codeVerifier = base64UrlEncode(crypto.randomBytes(48)); // 64 URL-safe chars (43..128 per RFC 7636)
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier, 'ascii').digest()
  );
  return { codeVerifier, codeChallenge, method: 'S256' };
}

function loadDesktopOAuthConfig(configPath) {
  if (!configPath || !fs.existsSync(configPath)) {
    return {
      desktopClientId: DEFAULT_DESKTOP_CLIENT_ID,
      scopes: [...DEFAULT_SCOPES],
      loopbackHost: '127.0.0.1',
      loopbackCallbackPath: '/oauth2/callback',
    };
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  if (EMBEDDED_SECRET_PATTERN.test(raw) || /"client_?secret"\s*:\s*"[^"]+"/i.test(raw)) {
    throw new Error(
      'SECURITY VIOLATION: Phát hiện OAuth Client Secret trong oauth-config.json! Không được nhúng Client Secret vào ứng dụng.'
    );
  }
  const parsed = JSON.parse(raw);
  return {
    desktopClientId: String(parsed.desktopClientId || DEFAULT_DESKTOP_CLIENT_ID).trim(),
    scopes:
      Array.isArray(parsed.scopes) && parsed.scopes.length > 0
        ? parsed.scopes.map(String)
        : [...DEFAULT_SCOPES],
    loopbackHost: '127.0.0.1',
    loopbackCallbackPath: String(parsed.loopbackCallbackPath || '/oauth2/callback'),
  };
}

function renderCallbackHtml(ok, message) {
  const title = ok ? 'Đăng nhập Google thành công' : 'Đăng nhập Google chưa hoàn tất';
  const badgeColor = ok ? '#10b981' : '#ef4444';
  const icon = ok ? '✓' : '!';
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>${title} — Ride Report Notes</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:#0b1120; color:#f8fafc; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; }
  .card { max-width:460px; width:100%; background:#131c2e; border:1px solid #334155; border-radius:20px; padding:28px; text-align:center; box-shadow:0 20px 50px rgba(0,0,0,0.45); }
  .icon { width:56px; height:56px; border-radius:999px; background:${badgeColor}; color:#0b1120; font-size:28px; font-weight:900; display:flex; align-items:center; justify-content:center; margin:0 auto 16px; }
  h1 { font-size:19px; margin:0 0 8px; }
  p { font-size:14px; color:#cbd5e1; line-height:1.55; margin:0; }
</style>
</head>
<body>
  <div class="card">
    <div class="icon">${icon}</div>
    <h1>${title}</h1>
    <p>${String(message || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
  </div>
</body>
</html>`;
}

class DesktopOAuthService {
  constructor({
    userDataDir,
    configPath,
    sqliteStore,
    safeStorageAdapter,
    openExternal,
    fetchImpl = globalThis.fetch,
    endpoints = {},
    logger = console,
    callbackTimeoutMs = 180_000,
  }) {
    this.userDataDir = path.resolve(userDataDir);
    this.secureDir = path.join(this.userDataDir, 'secure');
    this.tokenFilePath = path.join(this.secureDir, 'google_oauth.dpapi.bin');
    this.configPath = configPath;
    this.sqliteStore = sqliteStore;
    this.safeStorageAdapter = safeStorageAdapter;
    this.openExternal = openExternal;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.callbackTimeoutMs = callbackTimeoutMs;

    this.authUrl = endpoints.authUrl || GOOGLE_AUTH_URL;
    this.tokenUrl = endpoints.tokenUrl || GOOGLE_TOKEN_URL;
    this.revokeUrl = endpoints.revokeUrl || GOOGLE_REVOKE_URL;
    this.userinfoUrl = endpoints.userinfoUrl || GOOGLE_USERINFO_URL;

    this.config = loadDesktopOAuthConfig(configPath);
    this.session = null; // In-memory only: { accessToken, refreshToken, expiresAt, user, grantedScopes, clientId }
    this.refreshPromise = null;
    this.activeAuthServer = null;

    fs.mkdirSync(this.secureDir, { recursive: true });
  }

  getActiveClientId() {
    const saved = this.sqliteStore?.getSetting?.('desktop_oauth_client_id') || '';
    return String(saved || this.config.desktopClientId || DEFAULT_DESKTOP_CLIENT_ID).trim();
  }

  async setCustomClientId(clientId) {
    const trimmed = String(clientId || '').trim();
    if (EMBEDDED_SECRET_PATTERN.test(trimmed)) {
      throw new Error('Không được nhập Client Secret! Chỉ nhập OAuth 2.0 Desktop Client ID.');
    }
    if (trimmed && !trimmed.endsWith('.apps.googleusercontent.com')) {
      throw new Error(
        'Desktop Client ID không hợp lệ. Phải có dạng "...apps.googleusercontent.com".'
      );
    }
    if (this.sqliteStore?.setSetting) {
      await this.sqliteStore.setSetting('desktop_oauth_client_id', trimmed);
    }
    return {
      clientId: this.getActiveClientId(),
      redirectUri: 'http://127.0.0.1:<dynamic-port>/oauth2/callback',
    };
  }

  assertSecureStorageAvailable() {
    if (!this.safeStorageAdapter || !this.safeStorageAdapter.isEncryptionAvailable()) {
      throw new Error(
        'Windows DPAPI (safeStorage) không khả dụng. Từ chối lưu token dạng văn bản thuần (plaintext) để bảo vệ tài khoản.'
      );
    }
  }

  persistEncryptedSession(sessionObj) {
    this.assertSecureStorageAvailable();
    fs.mkdirSync(this.secureDir, { recursive: true });
    const json = JSON.stringify(sessionObj);
    const encryptedBuf = this.safeStorageAdapter.encryptString(json);
    const tmpPath = `${this.tokenFilePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, encryptedBuf, { mode: 0o600 });
    fs.renameSync(tmpPath, this.tokenFilePath);
  }

  loadEncryptedSessionFromDisk() {
    if (!fs.existsSync(this.tokenFilePath)) return null;
    try {
      this.assertSecureStorageAvailable();
      const rawBuf = fs.readFileSync(this.tokenFilePath);
      const plain = this.safeStorageAdapter.decryptString(rawBuf);
      const parsed = JSON.parse(plain);
      if (!parsed || typeof parsed !== 'object') return null;
      return parsed;
    } catch (err) {
      this.logger.warn('[DesktopOAuth] Failed to decrypt saved session:', err?.message || err);
      return null;
    }
  }

  clearEncryptedSessionOnDisk() {
    try {
      if (fs.existsSync(this.tokenFilePath)) {
        // Overwrite with zeros before unlink
        const len = fs.statSync(this.tokenFilePath).size;
        if (len > 0) fs.writeFileSync(this.tokenFilePath, Buffer.alloc(len, 0));
        fs.unlinkSync(this.tokenFilePath);
      }
    } catch {
      // ignore cleanup error
    }
  }

  /**
   * Restores previously saved Windows DPAPI encrypted session on app startup.
   * Silently refreshes expired access tokens when a refresh_token is present.
   */
  async initialize() {
    const stored = this.loadEncryptedSessionFromDisk();
    if (!stored) {
      this.session = null;
      return this.getAuthStatus(false);
    }
    this.session = stored;
    if (this.isAccessTokenExpired() && this.session.refreshToken) {
      try {
        await this.refreshAccessToken();
      } catch (err) {
        this.logger.warn('[DesktopOAuth] Startup silent refresh deferred:', err?.message || err);
      }
    }
    return this.getAuthStatus(false);
  }

  isAccessTokenExpired() {
    if (!this.session?.accessToken) return true;
    return Date.now() >= Number(this.session.expiresAt || 0) - 60_000;
  }

  async getAuthStatus(silentRefresh = true) {
    if (!this.session) {
      this.session = this.loadEncryptedSessionFromDisk();
    }
    if (silentRefresh && this.session && this.isAccessTokenExpired() && this.session.refreshToken) {
      try {
        await this.refreshAccessToken();
      } catch {
        // Keep session metadata so UI shows "Cần đăng nhập Google" clearly
      }
    }

    const clientId = this.getActiveClientId();
    const hasSavedSession = Boolean(this.session);
    const tokenExpired = this.isAccessTokenExpired();
    const isConnected = Boolean(this.session && (!tokenExpired || this.session.refreshToken));
    const needsReauth = Boolean(hasSavedSession && tokenExpired && !this.session.refreshToken);

    return {
      platform: 'windows-desktop',
      isConnected: Boolean(this.session && !tokenExpired),
      hasSavedSession,
      hasRefreshToken: Boolean(this.session?.refreshToken),
      tokenExpired,
      needsReauth: needsReauth || (hasSavedSession && tokenExpired && !isConnected),
      authMethod: hasSavedSession ? 'desktop_pkce_loopback' : null,
      user: this.session?.user || null,
      clientId,
      defaultClientId: this.config.desktopClientId || '',
      redirectUri: 'http://127.0.0.1:<dynamic-port>/oauth2/callback',
      expiresAt: this.session?.expiresAt || 0,
      grantedScopes: this.session?.grantedScopes || [],
      configured: Boolean(clientId),
      encryptedStorage: 'Windows DPAPI (Electron safeStorage)',
    };
  }

  /**
   * Executes RFC 8252 Desktop OAuth 2.0 Authorization Code + PKCE (S256)
   * using real system browser + ephemeral 127.0.0.1:<dynamic-port> loopback server.
   */
  async signIn({ clientId: overrideClientId } = {}) {
    if (overrideClientId) {
      await this.setCustomClientId(overrideClientId);
    }
    const clientId = this.getActiveClientId();
    if (!clientId) {
      throw new Error(
        'Chưa cấu hình Google OAuth Desktop Client ID. Hãy vào Cài đặt → Nâng Cao (OAuth) để nhập Desktop Client ID (dạng ...apps.googleusercontent.com, KHÔNG cần Client Secret).'
      );
    }

    // Cancel any stale loopback server
    if (this.activeAuthServer) {
      try {
        this.activeAuthServer.close();
      } catch {}
      this.activeAuthServer = null;
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = base64UrlEncode(crypto.randomBytes(24));
    const callbackPath = this.config.loopbackCallbackPath;

    let resolveCallback;
    let rejectCallback;
    const callbackPromise = new Promise((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });

    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== callbackPath) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const errParam = reqUrl.searchParams.get('error');
        const errDesc = reqUrl.searchParams.get('error_description');
        const returnedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');

        if (errParam) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              false,
              errParam === 'access_denied'
                ? 'Bạn đã hủy hoặc từ chối cấp quyền Google Drive. Bạn có thể đóng tab này và thử lại.'
                : `Lỗi OAuth: ${errDesc || errParam}`
            )
          );
          rejectCallback(
            new Error(
              errParam === 'access_denied'
                ? 'Đăng nhập Google bị từ chối (access_denied). Hãy đảm bảo bạn bấm Đồng ý cấp quyền Google Drive.'
                : `Google OAuth báo lỗi: ${errDesc || errParam}`
            )
          );
          return;
        }

        if (!returnedState || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(false, 'Xác thực trạng thái (CSRF state) không khớp.'));
          rejectCallback(new Error('Phiên đăng nhập không hợp lệ (CSRF state mismatch).'));
          return;
        }

        if (!code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(false, 'Không nhận được mã xác thực (authorization code).'));
          rejectCallback(new Error('Google không trả về authorization code.'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderCallbackHtml(
            true,
            'Đã xác thực tài khoản Google thành công! Bạn có thể đóng cửa sổ trình duyệt này và quay lại Ride Report Notes Desktop.'
          )
        );
        resolveCallback({ code });
      } catch (err) {
        res.writeHead(500);
        res.end('Internal error');
        rejectCallback(err);
      }
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    this.activeAuthServer = server;

    const boundPort = server.address().port;
    const redirectUri = `http://127.0.0.1:${boundPort}${callbackPath}`;

    const authParams = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: this.config.scopes.join(' '),
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
      access_type: 'offline',
      prompt: 'consent select_account',
    });
    const fullAuthUrl = `${this.authUrl}?${authParams.toString()}`;

    const timeoutTimer = setTimeout(() => {
      rejectCallback(
        new Error('Quá thời gian chờ đăng nhập Google trên trình duyệt (3 phút). Vui lòng thử lại.')
      );
    }, this.callbackTimeoutMs);

    try {
      await this.openExternal(fullAuthUrl);
      const { code } = await callbackPromise;

      // Exchange authorization code + PKCE code_verifier (ZERO client_secret!)
      const tokenBody = new URLSearchParams({
        client_id: clientId,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });

      const tokenRes = await this.fetchImpl(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });
      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        const rawErr = String(tokenJson.error_description || tokenJson.error || tokenRes.status);
        if (/client_secret/i.test(rawErr)) {
          throw new Error(
            'Google yêu cầu client_secret cho loại Client ID này. Vì bảo mật, ứng dụng KHÔNG nhúng Client Secret. Hãy xem Hướng dẫn cấu hình Google Cloud (tạo OAuth Client hỗ trợ PKCE công khai / Native Loopback không cần secret).'
          );
        }
        throw new Error(`Trao đổi mã xác thực Google OAuth thất bại: ${rawErr}`);
      }

      const grantedScopes = String(tokenJson.scope || this.config.scopes.join(' '))
        .split(/\s+/)
        .filter(Boolean);
      if (!grantedScopes.includes('https://www.googleapis.com/auth/drive.file')) {
        throw new Error(
          'Bạn chưa cấp quyền Google Drive (drive.file). Vui lòng đăng nhập lại và tích chọn quyền truy cập Google Drive.'
        );
      }

      let user = { name: 'Google Inspector', email: '' };
      try {
        const uRes = await this.fetchImpl(this.userinfoUrl, {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        });
        if (uRes.ok) {
          const uJson = await uRes.json();
          user = {
            name: uJson.name || uJson.email || 'Google Inspector',
            email: uJson.email || '',
            picture: uJson.picture || '',
          };
        }
      } catch {
        // fallback user
      }

      const expiresInSec = Math.max(300, Number(tokenJson.expires_in || 3600) - 60);
      const nextSession = {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token || this.session?.refreshToken || '',
        expiresAt: Date.now() + expiresInSec * 1000,
        user,
        grantedScopes,
        clientId,
        signedInAt: Date.now(),
      };
      this.persistEncryptedSession(nextSession);
      this.session = nextSession;

      return {
        user,
        method: 'desktop_pkce_loopback',
        expiresAt: nextSession.expiresAt,
        hasRefreshToken: Boolean(nextSession.refreshToken),
      };
    } finally {
      clearTimeout(timeoutTimer);
      try {
        server.close();
      } catch {}
      if (this.activeAuthServer === server) {
        this.activeAuthServer = null;
      }
    }
  }

  async refreshAccessToken() {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = (async () => {
      if (!this.session?.refreshToken) {
        throw new Error('Không có Refresh Token. Vui lòng đăng nhập lại Google.');
      }
      const clientId = this.session.clientId || this.getActiveClientId();
      if (!clientId) {
        throw new Error('Thiếu OAuth Desktop Client ID để làm mới phiên.');
      }

      const body = new URLSearchParams({
        client_id: clientId,
        refresh_token: this.session.refreshToken,
        grant_type: 'refresh_token',
      });
      const res = await this.fetchImpl(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.access_token) {
        const errCode = String(json.error || '');
        if (errCode === 'invalid_grant' || res.status === 400 || res.status === 401) {
          // Refresh token expired/revoked — clear access token & require reauth without losing local data
          this.session = {
            ...this.session,
            accessToken: '',
            refreshToken: '',
            expiresAt: 0,
          };
          this.persistEncryptedSession(this.session);
        }
        throw new Error(
          `Làm mới phiên Google thất bại (${json.error_description || json.error || res.status}). Vui lòng đăng nhập lại.`
        );
      }

      const expiresInSec = Math.max(300, Number(json.expires_in || 3600) - 60);
      const updated = {
        ...this.session,
        accessToken: json.access_token,
        refreshToken: json.refresh_token || this.session.refreshToken,
        expiresAt: Date.now() + expiresInSec * 1000,
      };
      this.persistEncryptedSession(updated);
      this.session = updated;
      return updated.accessToken;
    })().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  async getValidAccessToken({ forceRefresh = false } = {}) {
    if (!this.session) {
      this.session = this.loadEncryptedSessionFromDisk();
    }
    if (!this.session) {
      throw new Error('Chưa đăng nhập Google. Vui lòng nhấn Đăng nhập Google trong Cài đặt.');
    }
    if (!forceRefresh && !this.isAccessTokenExpired()) {
      return this.session.accessToken;
    }
    if (this.session.refreshToken) {
      return this.refreshAccessToken();
    }
    throw new Error('Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại.');
  }

  async signOut() {
    const tokenToRevoke = this.session?.refreshToken || this.session?.accessToken || '';
    if (tokenToRevoke) {
      try {
        await this.fetchImpl(
          `${this.revokeUrl}?token=${encodeURIComponent(tokenToRevoke)}`,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );
      } catch {
        // Offline sign-out still clears local encrypted credentials safely
      }
    }
    this.session = null;
    this.clearEncryptedSessionOnDisk();
    return { ok: true };
  }

  shutdown() {
    if (this.activeAuthServer) {
      try {
        this.activeAuthServer.close();
      } catch {}
      this.activeAuthServer = null;
    }
  }
}

module.exports = {
  DesktopOAuthService,
  loadDesktopOAuthConfig,
  generatePkcePair,
  EMBEDDED_SECRET_PATTERN,
  DEFAULT_DESKTOP_CLIENT_ID,
};

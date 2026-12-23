/**
 * Ride Report Notes Windows Desktop — Native Google OAuth 2.0 Service (v2.4.1)
 *
 * Security & Compliance (RFC 8252 + RFC 7636):
 *   - Authorization Code Flow + PKCE (S256) + CSRF state nonce
 *   - Opens real Windows system browser (NEVER embedded WebView / NEVER file:// Web GIS)
 *   - Ephemeral loopback HTTP listener strictly bound to 127.0.0.1:<dynamic-port>
 *   - Holds browser callback response until REAL token exchange + DPAPI persist succeeds
 *     (NEVER shows a false green success page when Google token exchange fails!)
 *   - ZERO Client Secret embedded anywhere in source code, config files, or installer
 *   - Supports 3 clean zero-hardcoded-secret exchange modes:
 *       1) Windows DPAPI local encrypted client_secret (user enters once per PC; never plaintext)
 *       2) Optional HTTPS PKCE Token Exchange Proxy (Cloudflare Worker holds secret server-side)
 *       3) Pure PKCE public native client (no secret)
 *   - Windows DPAPI encrypted token storage via Electron safeStorage (ZERO plaintext tokens on disk)
 *   - Structured step-by-step diagnostics logging (strictly ZERO tokens, codes, or secrets logged!)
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

function loadBuiltInInstalledAppRuntime() {
  try {
    // Loaded strictly in Electron Main Process from gitignored build-time module (NEVER in Git or Renderer!)
    const mod = require('./.oauth-build-runtime.cjs');
    if (mod && typeof mod.resolveInstalledAppSecret === 'function') {
      const val = String(mod.resolveInstalledAppSecret() || '').trim();
      if (val) {
        return {
          clientId: String(mod.installedAppClientId || '').trim(),
          resolveSecret: () => mod.resolveInstalledAppSecret(),
        };
      }
    }
  } catch {
    // Not present in dev/source builds without build-time secret injection
  }
  return null;
}

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function generatePkcePair() {
  const codeVerifier = base64UrlEncode(crypto.randomBytes(48)); // 64 URL-safe chars (RFC 7636)
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier, 'ascii').digest()
  );
  return { codeVerifier, codeChallenge, method: 'S256' };
}

function loadDesktopOAuthConfig(configPath) {
  if (!configPath || !fs.existsSync(configPath)) {
    return {
      desktopClientId: DEFAULT_DESKTOP_CLIENT_ID,
      tokenExchangeProxyUrl: '',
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
    tokenExchangeProxyUrl: String(parsed.tokenExchangeProxyUrl || '').trim(),
    scopes:
      Array.isArray(parsed.scopes) && parsed.scopes.length > 0
        ? parsed.scopes.map(String)
        : [...DEFAULT_SCOPES],
    loopbackHost: '127.0.0.1',
    loopbackCallbackPath: String(parsed.loopbackCallbackPath || '/oauth2/callback'),
  };
}

function classifyOAuthTokenError(httpStatus, errorCode, errorDescription) {
  const code = String(errorCode || '').toLowerCase();
  const desc = String(errorDescription || '');
  const lowerDesc = desc.toLowerCase();

  if (lowerDesc.includes('client_secret') || lowerDesc.includes('client secret')) {
    return {
      code: 'client_secret_missing',
      message:
        'Google OAuth (Desktop app) yêu cầu xác thực Client Secret khi đổi Authorization Code (HTTP 400: client_secret is missing). Vì bảo mật, ứng dụng KHÔNG nhúng Client Secret trong file cài đặt — hãy dán Desktop Client Secret một lần vào ô "Mã hóa DPAPI trên máy này" trong Cài đặt → Google Drive & Backup (hoặc cấu hình OAuth PKCE Proxy URL) rồi bấm Đăng nhập lại.',
    };
  }
  if (code === 'redirect_uri_mismatch' || lowerDesc.includes('redirect_uri_mismatch')) {
    return {
      code: 'redirect_uri_mismatch',
      message:
        'Lỗi redirect_uri_mismatch: OAuth Client ID đang dùng không hỗ trợ loopback http://127.0.0.1:<port>. Hãy kiểm tra Client ID đúng loại "Desktop app" trong Google Cloud Console.',
    };
  }
  if (code === 'invalid_client') {
    return {
      code: 'invalid_client',
      message:
        'Lỗi invalid_client: Desktop Client ID hoặc Client Secret (DPAPI) không khớp với Google Cloud Console. Hãy kiểm tra và lưu lại trong Cài đặt → Nâng Cao (OAuth).',
    };
  }
  if (code === 'invalid_grant') {
    return {
      code: 'invalid_grant',
      message:
        'Lỗi invalid_grant: Mã xác thực hoặc Refresh Token đã hết hạn / đã sử dụng / bị thu hồi. Vui lòng bấm Đăng nhập Google lại.',
    };
  }
  return {
    code: code || `http_${httpStatus}`,
    message: `Trao đổi mã xác thực Google OAuth thất bại (HTTP ${httpStatus}: ${desc || code || 'unknown_error'}).`,
  };
}

function renderCallbackHtml(ok, message) {
  const title = ok ? 'Đăng nhập Google thành công' : 'Kết nối Google Desktop chưa hoàn tất';
  const badgeColor = ok ? '#10b981' : '#ef4444';
  const icon = ok ? '✓' : '!';
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>${title} — Ride Report Notes</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:#0b1120; color:#f8fafc; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; }
  .card { max-width:520px; width:100%; background:#131c2e; border:1px solid #334155; border-radius:20px; padding:28px; text-align:center; box-shadow:0 20px 50px rgba(0,0,0,0.45); }
  .icon { width:56px; height:56px; border-radius:999px; background:${badgeColor}; color:#0b1120; font-size:28px; font-weight:900; display:flex; align-items:center; justify-content:center; margin:0 auto 16px; }
  h1 { font-size:19px; margin:0 0 10px; }
  p { font-size:14px; color:#cbd5e1; line-height:1.6; margin:0; }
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
    onAuthStateChanged,
    onFocusAppWindow,
    fetchImpl = globalThis.fetch,
    endpoints = {},
    logger = console,
    callbackTimeoutMs = 180_000,
  }) {
    this.userDataDir = path.resolve(userDataDir);
    this.secureDir = path.join(this.userDataDir, 'secure');
    this.tokenFilePath = path.join(this.secureDir, 'google_oauth.dpapi.bin');
    this.clientSecretFilePath = path.join(this.secureDir, 'google_oauth_client.dpapi.bin');
    this.configPath = configPath;
    this.sqliteStore = sqliteStore;
    this.safeStorageAdapter = safeStorageAdapter;
    this.openExternal = openExternal;
    this.onAuthStateChanged = onAuthStateChanged || (() => {});
    this.onFocusAppWindow = onFocusAppWindow || (() => {});
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.callbackTimeoutMs = callbackTimeoutMs;

    this.authUrl = endpoints.authUrl || GOOGLE_AUTH_URL;
    this.tokenUrl = endpoints.tokenUrl || GOOGLE_TOKEN_URL;
    this.revokeUrl = endpoints.revokeUrl || GOOGLE_REVOKE_URL;
    this.userinfoUrl = endpoints.userinfoUrl || GOOGLE_USERINFO_URL;

    this.config = loadDesktopOAuthConfig(configPath);
    this.builtInRuntime = endpoints.disableBuiltInRuntime ? null : loadBuiltInInstalledAppRuntime();
    this.session = null; // In-memory only: { accessToken, refreshToken, expiresAt, user, grantedScopes, clientId }
    this.refreshPromise = null;
    this.activeAuthServer = null;
    this.lastError = null;
    this.lastErrorCode = null;

    fs.mkdirSync(this.secureDir, { recursive: true });
  }

  logInfo(msg, meta) {
    if (meta) this.logger.info?.(`[DesktopOAuth] ${msg}`, meta);
    else this.logger.info?.(`[DesktopOAuth] ${msg}`);
  }

  logWarn(msg, meta) {
    if (meta) this.logger.warn?.(`[DesktopOAuth] ${msg}`, meta);
    else this.logger.warn?.(`[DesktopOAuth] ${msg}`);
  }

  getActiveClientId() {
    const saved = this.sqliteStore?.getSetting?.('desktop_oauth_client_id') || '';
    return String(saved || this.config.desktopClientId || DEFAULT_DESKTOP_CLIENT_ID).trim();
  }

  getTokenExchangeProxyUrl() {
    const saved = this.sqliteStore?.getSetting?.('desktop_oauth_proxy_url') || '';
    return String(saved || this.config.tokenExchangeProxyUrl || '').trim();
  }

  async setTokenExchangeProxyUrl(url) {
    const trimmed = String(url || '').trim();
    if (trimmed && !/^https:\/\/[a-zA-Z0-9.-]+/.test(trimmed)) {
      throw new Error('OAuth PKCE Proxy URL phải sử dụng HTTPS (ví dụ: https://your-worker.workers.dev).');
    }
    if (this.sqliteStore?.setSetting) {
      await this.sqliteStore.setSetting('desktop_oauth_proxy_url', trimmed);
    }
    this.logInfo('Updated OAuth PKCE proxy URL', { configured: Boolean(trimmed) });
    return { tokenExchangeProxyUrl: this.getTokenExchangeProxyUrl() };
  }

  async setCustomClientId(clientId) {
    const trimmed = String(clientId || '').trim();
    if (EMBEDDED_SECRET_PATTERN.test(trimmed)) {
      throw new Error(
        'Đây là Client Secret, không phải Client ID! Hãy nhập Client ID (dạng ...apps.googleusercontent.com) vào ô Client ID, và nhập Client Secret vào ô "Client Secret (mã hóa Windows DPAPI)".'
      );
    }
    if (trimmed && !trimmed.endsWith('.apps.googleusercontent.com')) {
      throw new Error(
        'Desktop Client ID không hợp lệ. Phải có dạng "...apps.googleusercontent.com".'
      );
    }
    if (this.sqliteStore?.setSetting) {
      await this.sqliteStore.setSetting('desktop_oauth_client_id', trimmed);
    }
    this.logInfo('Updated Desktop Client ID', { clientId: this.getActiveClientId() });
    return {
      clientId: this.getActiveClientId(),
      redirectUri: 'http://127.0.0.1:<dynamic-port>/oauth2/callback',
    };
  }

  assertSecureStorageAvailable() {
    if (!this.safeStorageAdapter || !this.safeStorageAdapter.isEncryptionAvailable()) {
      throw new Error(
        'Windows DPAPI (safeStorage) không khả dụng. Từ chối lưu thông tin xác thực dạng văn bản thuần (plaintext).'
      );
    }
  }

  writeDpapiFile(filePath, obj) {
    this.assertSecureStorageAvailable();
    fs.mkdirSync(this.secureDir, { recursive: true });
    const encryptedBuf = this.safeStorageAdapter.encryptString(JSON.stringify(obj));
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, encryptedBuf, { mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  }

  readDpapiFile(filePath) {
    if (!fs.existsSync(filePath)) return null;
    try {
      this.assertSecureStorageAvailable();
      const rawBuf = fs.readFileSync(filePath);
      const plain = this.safeStorageAdapter.decryptString(rawBuf);
      const parsed = JSON.parse(plain);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (err) {
      this.logWarn('Failed to decrypt DPAPI file', { file: path.basename(filePath), error: err?.message });
      return null;
    }
  }

  wipeFileSecurely(filePath) {
    try {
      if (fs.existsSync(filePath)) {
        const len = fs.statSync(filePath).size;
        if (len > 0) fs.writeFileSync(filePath, Buffer.alloc(len, 0));
        fs.unlinkSync(filePath);
      }
    } catch {
      // ignore cleanup error
    }
  }

  /**
   * Stores user-supplied Google Cloud Desktop Client Secret strictly encrypted via Windows DPAPI.
   * NEVER written to source code, oauth-config.json, SQLite, logs, or returned to Renderer!
   */
  setLocalDpapiClientSecret(rawSecret) {
    const trimmed = String(rawSecret || '').trim();
    if (!trimmed) {
      this.wipeFileSecurely(this.clientSecretFilePath);
      this.logInfo('Cleared local DPAPI client secret');
      return { hasLocalClientSecret: false };
    }
    if (trimmed.length < 10) {
      throw new Error('Client Secret không hợp lệ (quá ngắn).');
    }
    this.writeDpapiFile(this.clientSecretFilePath, {
      clientId: this.getActiveClientId(),
      clientSecret: trimmed,
      savedAt: Date.now(),
    });
    this.lastError = null;
    this.lastErrorCode = null;
    this.logInfo('Saved local Desktop Client Secret encrypted via Windows DPAPI (0 plaintext)');
    return { hasLocalClientSecret: true };
  }

  getLocalDpapiClientSecret() {
    const data = this.readDpapiFile(this.clientSecretFilePath);
    if (!data || typeof data.clientSecret !== 'string' || !data.clientSecret.trim()) {
      return '';
    }
    // Seamless OAuth Client rotation: ignore local secret saved for a different (retired) Client ID
    const activeId = this.getActiveClientId();
    if (data.clientId && activeId && data.clientId !== activeId) {
      return '';
    }
    return data.clientSecret.trim();
  }

  hasLocalDpapiClientSecret() {
    return Boolean(this.getLocalDpapiClientSecret());
  }

  hasBuiltInInstalledAppConfig() {
    if (!this.builtInRuntime) return false;
    const activeId = this.getActiveClientId();
    if (this.builtInRuntime.clientId && activeId && this.builtInRuntime.clientId !== activeId) {
      return false;
    }
    return true;
  }

  resolveTokenExchangeSecret() {
    const local = this.getLocalDpapiClientSecret();
    if (local) return { secret: local, source: 'pkce_dpapi_secret' };
    if (this.hasBuiltInInstalledAppConfig()) {
      const builtIn = String(this.builtInRuntime.resolveSecret() || '').trim();
      if (builtIn) return { secret: builtIn, source: 'pkce_installed_app' };
    }
    return { secret: '', source: 'pkce_public' };
  }

  /**
   * Imports client_id + client_secret directly from a Google Cloud Desktop OAuth JSON file
   * strictly in Electron Main Process memory -> encrypts client_secret with Windows DPAPI.
   * NEVER copies the JSON file, NEVER logs the secret, NEVER returns the secret to Renderer.
   */
  async importCredentialsFromGoogleJson(jsonFilePath) {
    if (!jsonFilePath || !fs.existsSync(jsonFilePath)) {
      throw new Error('Không tìm thấy tệp JSON cấu hình Google Cloud.');
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(jsonFilePath, 'utf8'));
    } catch {
      throw new Error('Tệp JSON không hợp lệ.');
    }
    const block = parsed?.installed || parsed?.desktop || null;
    if (!block || !block.client_id || !block.client_secret) {
      throw new Error(
        'Tệp JSON không phải loại OAuth Desktop app của Google Cloud (thiếu trường "installed.client_id" hoặc "installed.client_secret").'
      );
    }
    await this.setCustomClientId(String(block.client_id));
    this.setLocalDpapiClientSecret(String(block.client_secret));
    this.logInfo('Imported Desktop OAuth credentials from Google Cloud JSON into Windows DPAPI', {
      clientId: this.getActiveClientId(),
    });
    const status = await this.getAuthStatus(false);
    this.onAuthStateChanged(status);
    return {
      ok: true,
      clientId: this.getActiveClientId(),
      hasLocalClientSecret: true,
    };
  }

  persistEncryptedSession(sessionObj) {
    this.writeDpapiFile(this.tokenFilePath, sessionObj);
  }

  loadEncryptedSessionFromDisk() {
    return this.readDpapiFile(this.tokenFilePath);
  }

  clearEncryptedSessionOnDisk() {
    this.wipeFileSecurely(this.tokenFilePath);
  }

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
        this.logWarn('Startup silent refresh deferred', { error: err?.message });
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
    const clientId = this.getActiveClientId();
    // Seamless future OAuth Client rotation: if app upgraded to a new Client ID, require clean re-auth without touching any user data
    const clientRotated = Boolean(this.session?.clientId && clientId && this.session.clientId !== clientId);
    if (clientRotated) {
      this.logInfo('Detected OAuth Client ID rotation; prompting clean re-sign-in (100% user data preserved)');
      this.lastError =
        'Ứng dụng đã nâng cấp sang Google OAuth Client mới — vui lòng bấm Đăng nhập Google lại (100% dữ liệu báo cáo & ảnh được giữ nguyên).';
      this.lastErrorCode = 'client_rotated';
    }
    if (!clientRotated && silentRefresh && this.session && this.isAccessTokenExpired() && this.session.refreshToken) {
      try {
        await this.refreshAccessToken();
      } catch {
        // Preserve session metadata so UI clearly prompts re-auth
      }
    }

    const hasLocalClientSecret = this.hasLocalDpapiClientSecret();
    const hasBuiltInInstalledAppConfig = this.hasBuiltInInstalledAppConfig();
    const tokenExchangeProxyUrl = this.getTokenExchangeProxyUrl();
    const hasSavedSession = Boolean(this.session);
    const tokenExpired = clientRotated || this.isAccessTokenExpired();
    const isConnected = Boolean(this.session && !tokenExpired && !clientRotated);
    const needsReauth = Boolean(hasSavedSession && (tokenExpired || clientRotated));
    const readyForZeroConfigSignIn = Boolean(
      clientId && (tokenExchangeProxyUrl || hasLocalClientSecret || hasBuiltInInstalledAppConfig)
    );

    return {
      platform: 'windows-desktop',
      isConnected,
      hasSavedSession,
      hasRefreshToken: Boolean(this.session?.refreshToken),
      hasLocalClientSecret,
      hasBuiltInInstalledAppConfig,
      readyForZeroConfigSignIn,
      tokenExchangeProxyUrl,
      authExchangeMode: tokenExchangeProxyUrl
        ? 'pkce_proxy'
        : hasLocalClientSecret
        ? 'pkce_dpapi_secret'
        : hasBuiltInInstalledAppConfig
        ? 'pkce_installed_app'
        : 'pkce_public',
      tokenExpired,
      needsReauth,
      authMethod: hasSavedSession ? 'desktop_pkce_loopback' : null,
      user: this.session?.user || null,
      clientId,
      defaultClientId: this.config.desktopClientId || DEFAULT_DESKTOP_CLIENT_ID,
      redirectUri: 'http://127.0.0.1:<dynamic-port>/oauth2/callback',
      expiresAt: this.session?.expiresAt || 0,
      grantedScopes: this.session?.grantedScopes || [],
      configured: Boolean(clientId),
      encryptedStorage: 'Windows DPAPI (Electron safeStorage)',
      lastError: this.lastError,
      lastErrorCode: this.lastErrorCode,
    };
  }

  /**
   * Executes the OAuth token request (authorization_code or refresh_token) via either:
   *  - Configured HTTPS PKCE Proxy (server-side secret, zero secret on PC), OR
   *  - Direct Google Token Endpoint with PKCE code_verifier (+ local DPAPI client_secret if configured)
   */
  async postTokenRequest(paramsObj) {
    const proxyUrl = this.getTokenExchangeProxyUrl();
    if (proxyUrl) {
      const endpoint = `${proxyUrl.replace(/\/+$/, '')}/oauth/token`;
      this.logInfo('Posting token request via HTTPS PKCE proxy', {
        grantType: paramsObj.grant_type,
      });
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-RRN-Client': 'ride-report-notes-desktop',
        },
        body: JSON.stringify(paramsObj),
      });
      const json = await res.json().catch(() => ({}));
      return { res, json };
    }

    const body = new URLSearchParams(paramsObj);
    const resolved = this.resolveTokenExchangeSecret();
    if (resolved.secret) {
      body.set('client_secret', resolved.secret);
    }
    this.logInfo('Posting token request to Google OAuth endpoint', {
      grantType: paramsObj.grant_type,
      exchangeMode: resolved.source,
    });
    const res = await this.fetchImpl(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = await res.json().catch(() => ({}));

    // Auto-heal stale local DPAPI secret if built-in Installed App runtime exists for same Client ID
    if (
      res.status === 401 &&
      json?.error === 'invalid_client' &&
      resolved.source === 'pkce_dpapi_secret' &&
      this.hasBuiltInInstalledAppConfig()
    ) {
      this.logWarn('Local DPAPI secret returned invalid_client; auto-falling back to built-in Installed App runtime');
      this.wipeFileSecurely(this.clientSecretFilePath);
      const retryBody = new URLSearchParams(paramsObj);
      retryBody.set('client_secret', String(this.builtInRuntime.resolveSecret() || '').trim());
      const retryRes = await this.fetchImpl(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: retryBody.toString(),
      });
      const retryJson = await retryRes.json().catch(() => ({}));
      return { res: retryRes, json: retryJson };
    }

    return { res, json };
  }

  /**
   * Executes RFC 8252 Desktop OAuth 2.0 Authorization Code + PKCE (S256)
   * using real system browser + ephemeral 127.0.0.1:<dynamic-port> loopback server.
   *
   * CRITICAL FIX (v2.4.1):
   *   Holds the loopback HTTP response until token exchange + userinfo + DPAPI save
   *   ACTUALLY SUCCEED, so the browser NEVER displays a false success checkmark on error!
   */
  async signIn({ clientId: overrideClientId, allowPublicPkceWithoutSecret = false } = {}) {
    if (overrideClientId) {
      await this.setCustomClientId(overrideClientId);
    }
    const clientId = this.getActiveClientId();
    if (!clientId) {
      throw new Error(
        'Chưa cấu hình Google OAuth Desktop Client ID. Hãy vào Cài đặt → Nâng Cao (OAuth) để kiểm tra Desktop Client ID.'
      );
    }

    // Fail fast BEFORE launching browser if Google Desktop Client has no built-in config, DPAPI secret, or PKCE proxy
    if (
      !allowPublicPkceWithoutSecret &&
      clientId.endsWith('.apps.googleusercontent.com') &&
      !this.hasBuiltInInstalledAppConfig() &&
      !this.hasLocalDpapiClientSecret() &&
      !this.getTokenExchangeProxyUrl()
    ) {
      const msg =
        'Chưa lưu Desktop Client Secret vào Windows DPAPI trên máy này. Google bắt buộc có Client Secret cho OAuth Client loại Desktop app (nếu không sẽ báo HTTP 400: client_secret is missing). Hãy dán Client Secret hoặc chọn tệp JSON từ Google Cloud Console vào khung bên dưới (chỉ làm 1 lần, tự giữ qua mọi lần cập nhật) rồi bấm Đăng nhập lại.';
      this.lastError = msg;
      this.lastErrorCode = 'client_secret_missing';
      this.logWarn('Blocked sign-in before browser launch: missing DPAPI client secret & proxy URL');
      this.onAuthStateChanged(await this.getAuthStatus(false));
      const err = new Error(msg);
      err.oauthCode = 'client_secret_missing';
      throw err;
    }

    this.lastError = null;
    this.lastErrorCode = null;

    if (this.activeAuthServer) {
      try {
        this.activeAuthServer.close();
      } catch {}
      this.activeAuthServer = null;
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = base64UrlEncode(crypto.randomBytes(24));
    const callbackPath = this.config.loopbackCallbackPath;

    let resolveFlow;
    let rejectFlow;
    const flowPromise = new Promise((resolve, reject) => {
      resolveFlow = resolve;
      rejectFlow = reject;
    });
    // Prevent unhandled-rejection race if callback finishes before openExternal() resolves
    flowPromise.catch(() => {});
    let handledCallback = false;

    const completeExchange = async (code, redirectUri) => {
      const { res: tokenRes, json: tokenJson } = await this.postTokenRequest({
        client_id: clientId,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });

      this.logInfo('Token exchange response received', {
        httpStatus: tokenRes.status,
        ok: tokenRes.ok,
        error: tokenJson.error || null,
        hasAccessToken: Boolean(tokenJson.access_token),
        hasRefreshToken: Boolean(tokenJson.refresh_token),
      });

      if (!tokenRes.ok || !tokenJson.access_token) {
        const classified = classifyOAuthTokenError(
          tokenRes.status,
          tokenJson.error,
          tokenJson.error_description
        );
        this.lastError = classified.message;
        this.lastErrorCode = classified.code;
        const err = new Error(classified.message);
        err.oauthCode = classified.code;
        throw err;
      }

      const grantedScopes = String(tokenJson.scope || this.config.scopes.join(' '))
        .split(/\s+/)
        .filter(Boolean);
      if (!grantedScopes.includes('https://www.googleapis.com/auth/drive.file')) {
        const err = new Error(
          'Bạn chưa cấp quyền Google Drive (drive.file). Vui lòng đăng nhập lại và tích chọn quyền truy cập Google Drive.'
        );
        err.oauthCode = 'insufficient_scope';
        this.lastError = err.message;
        this.lastErrorCode = err.oauthCode;
        throw err;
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
        this.logInfo('Userinfo fetch completed', { ok: uRes.ok, hasEmail: Boolean(user.email) });
      } catch (e) {
        this.logWarn('Userinfo fetch fallback used', { error: e?.message });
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
      this.lastError = null;
      this.lastErrorCode = null;
      this.logInfo('DPAPI encrypted OAuth session persisted successfully', {
        hasRefreshToken: Boolean(nextSession.refreshToken),
      });

      return {
        user,
        method: 'desktop_pkce_loopback',
        expiresAt: nextSession.expiresAt,
        hasRefreshToken: Boolean(nextSession.refreshToken),
      };
    };

    let boundRedirectUri = '';
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname === '/favicon.ico') {
          res.writeHead(204);
          res.end();
          return;
        }
        if (reqUrl.pathname !== callbackPath) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        if (handledCallback) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(true, 'Yêu cầu đăng nhập đã được xử lý. Bạn có thể đóng tab này.'));
          return;
        }
        handledCallback = true;

        const errParam = reqUrl.searchParams.get('error');
        const errDesc = reqUrl.searchParams.get('error_description');
        const returnedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');

        this.logInfo('Loopback callback received', {
          hasError: Boolean(errParam),
          error: errParam || null,
          stateValid: Boolean(returnedState && returnedState === state),
          hasCode: Boolean(code),
        });

        if (errParam) {
          const msg =
            errParam === 'access_denied'
              ? 'Bạn đã hủy hoặc từ chối cấp quyền Google Drive (access_denied). Vui lòng thử lại và chọn Đồng ý.'
              : `Google OAuth báo lỗi (${errParam}): ${errDesc || errParam}`;
          this.lastError = msg;
          this.lastErrorCode = errParam;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(false, msg));
          this.onFocusAppWindow();
          rejectFlow(new Error(msg));
          return;
        }

        if (!returnedState || returnedState !== state) {
          const msg = 'Xác thực trạng thái (CSRF state) không khớp. Vui lòng thử đăng nhập lại.';
          this.lastError = msg;
          this.lastErrorCode = 'state_mismatch';
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(false, msg));
          this.onFocusAppWindow();
          rejectFlow(new Error(msg));
          return;
        }

        if (!code) {
          const msg = 'Google không trả về authorization code hợp lệ.';
          this.lastError = msg;
          this.lastErrorCode = 'missing_code';
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(false, msg));
          this.onFocusAppWindow();
          rejectFlow(new Error(msg));
          return;
        }

        // Perform REAL token exchange + DPAPI save BEFORE sending success HTML to browser!
        try {
          const result = await completeExchange(code, boundRedirectUri);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              true,
              `Đã kết nối thành công tài khoản ${result.user.email || result.user.name} với Ride Report Notes Desktop! Bạn có thể đóng tab này và quay lại ứng dụng.`
            )
          );
          this.onFocusAppWindow();
          this.onAuthStateChanged(await this.getAuthStatus(false));
          resolveFlow(result);
        } catch (exchangeErr) {
          const errMsg =
            exchangeErr instanceof Error ? exchangeErr.message : 'Đổi mã xác thực Google thất bại.';
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(false, errMsg));
          this.onFocusAppWindow();
          this.onAuthStateChanged(await this.getAuthStatus(false));
          rejectFlow(exchangeErr);
        }
      } catch (err) {
        try {
          res.writeHead(500);
          res.end('Internal OAuth callback error');
        } catch {}
        rejectFlow(err);
      }
    });

    try {
      await new Promise((resolve, reject) => {
        server.once('error', (err) => {
          reject(
            new Error(
              `Không thể mở cổng callback cục bộ 127.0.0.1 (${err.code || err.message}). Kiểm tra tường lửa Windows hoặc phần mềm diệt virus.`
            )
          );
        });
        server.listen(0, '127.0.0.1', resolve);
      });
    } catch (bindErr) {
      this.lastError = bindErr.message;
      this.lastErrorCode = 'loopback_bind_failed';
      this.logWarn('Loopback bind failed', { error: bindErr.message });
      throw bindErr;
    }

    this.activeAuthServer = server;
    const boundPort = server.address().port;
    boundRedirectUri = `http://127.0.0.1:${boundPort}${callbackPath}`;

    this.logInfo('Starting Desktop OAuth PKCE flow', {
      clientId,
      redirectUri: boundRedirectUri,
      exchangeMode: this.getTokenExchangeProxyUrl()
        ? 'pkce_proxy'
        : this.hasLocalDpapiClientSecret()
        ? 'pkce_dpapi_secret'
        : this.hasBuiltInInstalledAppConfig()
        ? 'pkce_installed_app'
        : 'pkce_public',
    });

    const authParams = new URLSearchParams({
      client_id: clientId,
      redirect_uri: boundRedirectUri,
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
      const msg =
        'Quá thời gian chờ callback từ trình duyệt (3 phút). Kiểm tra trình duyệt đã mở và cổng 127.0.0.1 không bị chặn, sau đó thử lại.';
      this.lastError = msg;
      this.lastErrorCode = 'callback_timeout';
      this.logWarn('OAuth callback timed out');
      rejectFlow(new Error(msg));
    }, this.callbackTimeoutMs);

    try {
      await this.openExternal(fullAuthUrl);
      this.logInfo('System browser launched for Google Sign-In');
      return await flowPromise;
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

      const { res, json } = await this.postTokenRequest({
        client_id: clientId,
        refresh_token: this.session.refreshToken,
        grant_type: 'refresh_token',
      });

      this.logInfo('Refresh token response received', {
        httpStatus: res.status,
        ok: res.ok,
        error: json.error || null,
      });

      if (!res.ok || !json.access_token) {
        const classified = classifyOAuthTokenError(res.status, json.error, json.error_description);
        this.lastError = classified.message;
        this.lastErrorCode = classified.code;
        if (String(json.error || '') === 'invalid_grant' || res.status === 401) {
          this.session = {
            ...this.session,
            accessToken: '',
            refreshToken: '',
            expiresAt: 0,
          };
          this.persistEncryptedSession(this.session);
        }
        throw new Error(classified.message);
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
      this.lastError = null;
      this.lastErrorCode = null;
      this.onAuthStateChanged(await this.getAuthStatus(false));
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
        this.logInfo('Revoked Google OAuth token on sign-out');
      } catch {
        this.logWarn('Offline sign-out: skipped remote revoke, cleared local DPAPI session');
      }
    }
    this.session = null;
    this.clearEncryptedSessionOnDisk();
    this.onAuthStateChanged(await this.getAuthStatus(false));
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
  classifyOAuthTokenError,
  EMBEDDED_SECRET_PATTERN,
  DEFAULT_DESKTOP_CLIENT_ID,
};

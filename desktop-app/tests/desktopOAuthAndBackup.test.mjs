import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DesktopSqliteStore } from '../electron/sqliteStore.cjs';
import {
  DesktopOAuthService,
  loadDesktopOAuthConfig,
} from '../electron/desktopOAuthService.cjs';
import { DesktopAutoBackupService } from '../electron/desktopAutoBackupService.cjs';

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Simulates Windows DPAPI (AES-256-GCM bound to per-user key) for pure-Node unit tests
function makeMockDpapiCipher() {
  const key = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString(plain) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]);
    },
    decryptString(buf) {
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    },
  };
}

describe('Ride Report Notes Windows Desktop — Native OAuth 2.0 PKCE + DPAPI + Drive Auto Backup', () => {
  let rootDir;
  let store;

  beforeEach(async () => {
    rootDir = makeTmpDir('rrn-desktop-oauth-');
    store = new DesktopSqliteStore(rootDir);
    await store.initialize();
  });

  afterEach(async () => {
    await store?.close?.().catch(() => {});
    try {
      fs.rmSync(rootDir, { recursive: true, force: true });
    } catch {}
  });

  it('TEST OAUTH-1: RFC 8252 PKCE S256 Loopback Sign-In, Zero Client Secret, DPAPI Encrypted File (Zero Plaintext) & Session Auto-Restore', async () => {
    const dpapi = makeMockDpapiCipher();
    let capturedAuthUrl = '';
    let receivedTokenParams = null;

    const mockFetch = async (url, init = {}) => {
      if (String(url).includes('/token')) {
        const params = new URLSearchParams(String(init.body || ''));
        receivedTokenParams = Object.fromEntries(params.entries());
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'ya29.TEST_SUPER_SECRET_ACCESS_TOKEN_12345',
            refresh_token: '1//0gTEST_SUPER_SECRET_REFRESH_TOKEN_67890',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
          }),
        };
      }
      if (String(url).includes('/userinfo')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            name: 'Trịnh Văn Sơn',
            email: 'sontv05@sungroup.com.vn',
            picture: 'https://example.com/avatar.png',
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const oauth = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing-config.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      fetchImpl: mockFetch,
      openExternal: async (url) => {
        capturedAuthUrl = url;
        const parsed = new URL(url);
        const redirectUri = parsed.searchParams.get('redirect_uri');
        const state = parsed.searchParams.get('state');
        // Simulate real Windows browser redirecting back to dynamic loopback http://127.0.0.1:<port>/oauth2/callback
        const cbRes = await fetch(`${redirectUri}?code=MOCK_AUTH_CODE_999&state=${encodeURIComponent(state)}`);
        expect(cbRes.status).toBe(200);
      },
    });

    const signInRes = await oauth.signIn({
      clientId: '182926987961-desktoptest.apps.googleusercontent.com',
      allowPublicPkceWithoutSecret: true,
    });

    expect(signInRes.user.email).toBe('sontv05@sungroup.com.vn');
    expect(signInRes.method).toBe('desktop_pkce_loopback');
    expect(signInRes.hasRefreshToken).toBe(true);

    // Verify PKCE S256 challenge matches SHA-256(code_verifier) and ZERO client_secret was sent!
    const authUrlObj = new URL(capturedAuthUrl);
    expect(authUrlObj.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrlObj.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth2\/callback$/);
    expect(receivedTokenParams.client_secret).toBeUndefined();
    const recomputedChallenge = crypto
      .createHash('sha256')
      .update(receivedTokenParams.code_verifier, 'ascii')
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    expect(recomputedChallenge).toBe(authUrlObj.searchParams.get('code_challenge'));

    // Verify encrypted DPAPI file exists and contains ZERO plaintext tokens!
    const rawDiskText = fs.readFileSync(oauth.tokenFilePath).toString('utf8');
    expect(rawDiskText).not.toContain('ya29.TEST_SUPER_SECRET_ACCESS_TOKEN_12345');
    expect(rawDiskText).not.toContain('1//0gTEST_SUPER_SECRET_REFRESH_TOKEN_67890');
    expect(rawDiskText).not.toContain('sontv05@sungroup.com.vn');

    // Simulate app restart -> new DesktopOAuthService instance restores encrypted session automatically!
    const restored = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing-config.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      fetchImpl: mockFetch,
      openExternal: async () => {},
    });
    const st = await restored.initialize();
    expect(st.isConnected).toBe(true);
    expect(st.user.email).toBe('sontv05@sungroup.com.vn');
    expect(await restored.getValidAccessToken()).toBe('ya29.TEST_SUPER_SECRET_ACCESS_TOKEN_12345');
  });

  it('TEST OAUTH-2: Silent Refresh Token Rotation, Sign-Out Revocation, and Security Secret/Plaintext Guards', async () => {
    const dpapi = makeMockDpapiCipher();
    let revokedToken = '';
    let refreshCalls = 0;

    const mockFetch = async (url, init = {}) => {
      if (String(url).includes('/token')) {
        refreshCalls++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'ya29.REFRESHED_ACCESS_TOKEN_NEW',
            expires_in: 3600,
          }),
        };
      }
      if (String(url).includes('/revoke')) {
        revokedToken = new URL(String(url)).searchParams.get('token') || '';
        return { ok: true, status: 200 };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const oauth = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      fetchImpl: mockFetch,
      openExternal: async () => {},
    });
    await oauth.setCustomClientId('182926987961-desktoptest.apps.googleusercontent.com');
    // Seed an expired access token with valid refresh_token
    oauth.persistEncryptedSession({
      accessToken: 'ya29.EXPIRED_OLD',
      refreshToken: '1//0gVALID_REFRESH_TOKEN',
      expiresAt: Date.now() - 5000,
      user: { name: 'Sơn', email: 'sontv05@sungroup.com.vn' },
      grantedScopes: ['https://www.googleapis.com/auth/drive.file'],
      clientId: '182926987961-desktoptest.apps.googleusercontent.com',
    });

    const freshToken = await oauth.getValidAccessToken();
    expect(freshToken).toBe('ya29.REFRESHED_ACCESS_TOKEN_NEW');
    expect(refreshCalls).toBe(1);

    // Sign out revokes refresh_token & wipes DPAPI file
    await oauth.signOut();
    expect(revokedToken).toBe('1//0gVALID_REFRESH_TOKEN');
    expect(fs.existsSync(oauth.tokenFilePath)).toBe(false);
    expect((await oauth.getAuthStatus(false)).isConnected).toBe(false);

    // Security guard 1: Rejects embedded Client Secret in oauth-config.json
    const badCfgPath = path.join(rootDir, 'bad-oauth.json');
    fs.writeFileSync(badCfgPath, JSON.stringify({ desktopClientId: 'x', clientSecret: 'GOCSPX-LeakedSecret123456' }));
    expect(() => loadDesktopOAuthConfig(badCfgPath)).toThrow(/SECURITY VIOLATION/i);

    // Security guard 2: Refuses plaintext fallback when DPAPI safeStorage is unavailable
    const noDpapi = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: { isEncryptionAvailable: () => false },
      fetchImpl: mockFetch,
      openExternal: async () => {},
    });
    expect(() => noDpapi.persistEncryptedSession({ accessToken: 'plain' })).toThrow(/DPAPI/i);
  });

  it('TEST OAUTH-3 (v2.4.1 Root-Cause Fix): Holds Browser Callback Until Real Token Exchange Completes, Supports DPAPI Client Secret & Never Logs Secrets', async () => {
    const dpapi = makeMockDpapiCipher();
    const capturedLogs = [];
    const testLogger = {
      info: (...args) => capturedLogs.push(JSON.stringify(args)),
      warn: (...args) => capturedLogs.push(JSON.stringify(args)),
    };

    // 3a. Simulate Google returning HTTP 400 "client_secret is missing." -> browser MUST receive HTTP 400 error page (NEVER fake green checkmark!)
    let browserStatusOnFailure = 0;
    let browserHtmlOnFailure = '';
    const failFetch = async (url) => {
      if (String(url).includes('/token')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: 'invalid_request',
            error_description: 'client_secret is missing.',
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const oauthFail = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      fetchImpl: failFetch,
      logger: testLogger,
      openExternal: async (url) => {
        const parsed = new URL(url);
        const cb = await fetch(
          `${parsed.searchParams.get('redirect_uri')}?code=SECRET_AUTH_CODE_XYZ&state=${encodeURIComponent(parsed.searchParams.get('state'))}`
        );
        browserStatusOnFailure = cb.status;
        browserHtmlOnFailure = await cb.text();
      },
    });

    await expect(oauthFail.signIn({ allowPublicPkceWithoutSecret: true })).rejects.toThrow(/client_secret is missing/i);
    expect(browserStatusOnFailure).toBe(400);
    expect(browserHtmlOnFailure).toContain('chưa hoàn tất');
    expect(browserHtmlOnFailure).not.toContain('Đăng nhập Google thành công');

    // 3b. Save Desktop Client Secret strictly encrypted via Windows DPAPI -> ZERO plaintext on disk, token exchange succeeds, browser gets HTTP 200, ZERO secrets in logs!
    const secretVal = 'GOCSPX-TestLocalDpapiSecret987654321';
    oauthFail.setLocalDpapiClientSecret(secretVal);
    expect(oauthFail.hasLocalDpapiClientSecret()).toBe(true);
    const rawSecretFile = fs.readFileSync(oauthFail.clientSecretFilePath).toString('utf8');
    expect(rawSecretFile).not.toContain(secretVal);

    let sentSecretToGoogle = '';
    let browserStatusOnSuccess = 0;
    let authChangedFired = false;
    let windowFocused = false;
    const okFetch = async (url, init = {}) => {
      if (String(url).includes('/token')) {
        const p = new URLSearchParams(String(init.body || ''));
        sentSecretToGoogle = p.get('client_secret') || '';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'ya29.NEVER_LOG_ACCESS_TOKEN_999',
            refresh_token: '1//0gNEVER_LOG_REFRESH_TOKEN_888',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
          }),
        };
      }
      if (String(url).includes('/userinfo')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ name: 'Trịnh Văn Sơn', email: 'sontv05@sungroup.com.vn' }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const oauthOk = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      fetchImpl: okFetch,
      logger: testLogger,
      onAuthStateChanged: () => { authChangedFired = true; },
      onFocusAppWindow: () => { windowFocused = true; },
      openExternal: async (url) => {
        const parsed = new URL(url);
        const cb = await fetch(
          `${parsed.searchParams.get('redirect_uri')}?code=SECRET_AUTH_CODE_OK&state=${encodeURIComponent(parsed.searchParams.get('state'))}`
        );
        browserStatusOnSuccess = cb.status;
      },
    });

    const okRes = await oauthOk.signIn();
    expect(okRes.user.email).toBe('sontv05@sungroup.com.vn');
    expect(sentSecretToGoogle).toBe(secretVal);
    expect(browserStatusOnSuccess).toBe(200);
    expect(authChangedFired).toBe(true);
    expect(windowFocused).toBe(true);

    // STRICT LOG PRIVACY AUDIT: ZERO access_token, refresh_token, code, or client_secret in logs!
    const allLogs = capturedLogs.join('\n');
    expect(allLogs).not.toContain('ya29.NEVER_LOG_ACCESS_TOKEN_999');
    expect(allLogs).not.toContain('1//0gNEVER_LOG_REFRESH_TOKEN_888');
    expect(allLogs).not.toContain('SECRET_AUTH_CODE_XYZ');
    expect(allLogs).not.toContain('SECRET_AUTH_CODE_OK');
    expect(allLogs).not.toContain(secretVal);
  });

  it('TEST OAUTH-4 (v2.4.2): Fail-Fast Before Browser When Secret Missing, Google Cloud JSON Import, Upgrade Survival & Zero Secret In Pre-Update Backup', async () => {
    const dpapi = makeMockDpapiCipher();
    let browserOpened = false;
    const oauth = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      openExternal: async () => { browserOpened = true; },
    });

    // 1. Fail fast BEFORE opening browser when Desktop Client has no DPAPI secret & no proxy
    await expect(oauth.signIn()).rejects.toThrow(/client_secret is missing/i);
    expect(browserOpened).toBe(false);

    // 2. Import from Google Cloud Desktop JSON -> encrypts secret via DPAPI, zero plaintext
    const jsonFile = path.join(rootDir, 'client_secret_test.json');
    const secretFromJson = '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77';
    fs.writeFileSync(
      jsonFile,
      JSON.stringify({
        installed: {
          client_id: '182926987961-rt66kpo6nrearp6e2l9p8iaobpauia92.apps.googleusercontent.com',
          client_secret: secretFromJson,
          redirect_uris: ['http://localhost'],
        },
      })
    );
    const imported = await oauth.importCredentialsFromGoogleJson(jsonFile);
    expect(imported.ok).toBe(true);
    expect(imported.hasLocalClientSecret).toBe(true);
    expect(fs.readFileSync(oauth.clientSecretFilePath).toString('utf8')).not.toContain(secretFromJson);

    // 3. Create Pre-Update Backup (simulating v2.4.1 -> v2.4.2 upgrade):
    //    MUST NOT copy secure/ or client_secret into backups/, AND DPAPI secret survives upgrade intact!
    const backup = await store.createPreUpdateBackup('2.4.1', '2.4.2');
    const backupFiles = fs.readdirSync(backup.backupDir, { recursive: true }).map(String);
    expect(backupFiles.some((f) => f.includes('secure') || f.includes('dpapi'))).toBe(false);
    for (const rel of backupFiles) {
      const full = path.join(backup.backupDir, rel);
      if (fs.statSync(full).isFile()) {
        expect(fs.readFileSync(full).toString('utf8')).not.toContain(secretFromJson);
      }
    }

    // 4. Simulate new app version instance opening same userDataDir -> DPAPI secret still present without re-entry!
    const afterUpgrade = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      openExternal: async () => {},
    });
    expect(afterUpgrade.hasLocalDpapiClientSecret()).toBe(true);
    expect(afterUpgrade.getLocalDpapiClientSecret()).toBe(secretFromJson);
  });

  it('TEST OAUTH-5 (v2.5.1): Seamless OAuth Client ID Rotation Prompts Clean Re-Auth While Preserving 100% User SQLite Data', async () => {
    const dpapi = makeMockDpapiCipher();
    await store.saveRendererSnapshot({
      reports: [{ id: 'rep-keep-1', title: 'Báo cáo quan trọng' }],
      findings: [{ id: 'F-KEEP-1' }],
      photos: [],
    });

    const oauth = new DesktopOAuthService({
      userDataDir: rootDir,
      configPath: path.join(rootDir, 'missing.json'),
      sqliteStore: store,
      safeStorageAdapter: dpapi,
      openExternal: async () => {},
    });
    await oauth.setCustomClientId('111111111111-oldclient.apps.googleusercontent.com');
    oauth.setLocalDpapiClientSecret('GOCSPX-OldClientSecret1111111');
    oauth.persistEncryptedSession({
      accessToken: 'ya29.OLD_CLIENT_TOKEN',
      refreshToken: '1//0gOLD_REFRESH',
      expiresAt: Date.now() + 3600_000,
      user: { name: 'Sơn', email: 'sontv05@sungroup.com.vn' },
      grantedScopes: ['https://www.googleapis.com/auth/drive.file'],
      clientId: '111111111111-oldclient.apps.googleusercontent.com',
    });
    expect((await oauth.getAuthStatus(false)).isConnected).toBe(true);

    // Rotate to future approved OAuth Client ID -> old secret ignored, prompts clean re-auth, SQLite untouched!
    await oauth.setCustomClientId('222222222222-newapproved.apps.googleusercontent.com');
    const rotatedStatus = await oauth.getAuthStatus(false);
    expect(rotatedStatus.isConnected).toBe(false);
    expect(rotatedStatus.needsReauth).toBe(true);
    expect(rotatedStatus.lastErrorCode).toBe('client_rotated');
    expect(rotatedStatus.hasLocalClientSecret).toBe(false);
    expect(store.verifyIntegrity().ok).toBe(true);
  });

  it('TEST BACKUP-1 & BACKUP-2: Debounced Auto Backup, Skip Unchanged, Multi-Version Non-Overwrite, MD5 Integrity, Offline Queue & 401 Refresh', async () => {
    const uploadedFiles = [];
    let online = true;
    let forceFirst401 = false;
    let corruptRemoteMd5 = false;
    let refreshCount = 0;
    let currentArchiveBytes = Buffer.from('PK\x03\x04ZIP_V1_REPORTS_AND_PHOTOS_DATA', 'utf8');
    let currentFp = 'fp-version-1';

    const mockOAuth = {
      connected: true,
      async getAuthStatus() {
        return { isConnected: this.connected };
      },
      async getValidAccessToken({ forceRefresh = false } = {}) {
        if (!this.connected) throw new Error('Cần đăng nhập lại Google.');
        if (forceRefresh) {
          refreshCount++;
          return 'fresh-token-after-401';
        }
        return 'valid-token';
      },
    };

    const mockDriveFetch = async (url, init = {}) => {
      if (forceFirst401 && init.headers?.Authorization === 'Bearer valid-token') {
        forceFirst401 = false;
        return { ok: false, status: 401, text: async () => 'Unauthorized' };
      }
      if (String(url).includes('/upload/drive/v3/files')) {
        // Extract zip payload from multipart body
        const bodyBuf = Buffer.from(init.body);
        const nameMatch = bodyBuf.toString('utf8').match(/"name":"([^"]+)"/);
        const fileName = nameMatch ? nameMatch[1] : `backup_${Date.now()}.zip`;
        const actualMd5 = crypto.createHash('md5').update(currentArchiveBytes).digest('hex');
        uploadedFiles.push({ fileName, size: currentArchiveBytes.length, md5: actualMd5 });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: `drive-file-${uploadedFiles.length}`,
            name: fileName,
            size: String(currentArchiveBytes.length),
            md5Checksum: corruptRemoteMd5 ? '0'.repeat(32) : actualMd5,
            modifiedTime: new Date().toISOString(),
          }),
        };
      }
      if (String(url).includes('/files?q=')) {
        return { ok: true, status: 200, json: async () => ({ files: [{ id: 'folder-1', name: 'Backups' }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ id: 'folder-new' }) };
    };

    const observedStatuses = [];
    const ab = new DesktopAutoBackupService({
      sqliteStore: store,
      oauthService: mockOAuth,
      requestBackupArchive: async () => ({ zipBuffer: currentArchiveBytes, fingerprint: currentFp }),
      onStateChange: (st) => observedStatuses.push(st.status),
      fetchImpl: mockDriveFetch,
      isOnlineFn: () => online,
      debounceMs: 60, // short debounce for deterministic test
      pollIntervalMs: 60_000,
    });

    await ab.setEnabled(true);
    await ab.notifyDataChanged({ fingerprint: currentFp });
    // Wait for debounce trigger
    await new Promise((r) => setTimeout(r, 150));

    expect(uploadedFiles.length).toBe(1);
    expect(uploadedFiles[0].fileName).toMatch(/^RideReportNotes_PC_[A-Z0-9_]+_\d{8}_\d{6}\.zip$/);
    expect(ab.getState().status).toBe('backed_up');
    expect(ab.getState().statusLabel).toBe('Đã sao lưu Drive');
    expect(ab.getState().pendingBackup).toBe(false);
    expect(observedStatuses).toContain('saved_local');
    expect(observedStatuses).toContain('backing_up');
    expect(observedStatuses).toContain('backed_up');

    // Unchanged data -> MUST NOT upload duplicate backup!
    const skipRes = await ab.runBackup({ manual: false });
    expect(skipRes.skipped).toBe(true);
    expect(uploadedFiles.length).toBe(1);

    // Offline edit -> marks Pending Backup + "Chờ kết nối"
    online = false;
    currentArchiveBytes = Buffer.from('PK\x03\x04ZIP_V2_EDITED_OFFLINE', 'utf8');
    currentFp = 'fp-version-2';
    await ab.notifyDataChanged({ fingerprint: currentFp });
    await new Promise((r) => setTimeout(r, 120));
    expect(ab.getState().status).toBe('waiting_network');
    expect(ab.getState().statusLabel).toBe('Chờ kết nối');
    expect(ab.getState().pendingBackup).toBe(true);
    expect(uploadedFiles.length).toBe(1);

    // Back online + simulate HTTP 401 token expiry -> auto-refreshes & uploads 2nd version without overwriting 1st!
    online = true;
    forceFirst401 = true;
    await new Promise((r) => setTimeout(r, 1050)); // ensure distinct 1s timestamp filename
    const retryRes = await ab.notifyNetworkOnline();
    expect(retryRes.ok).toBe(true);
    expect(refreshCount).toBe(1);
    expect(uploadedFiles.length).toBe(2);
    expect(uploadedFiles[1].fileName).not.toBe(uploadedFiles[0].fileName);
    expect(ab.getState().status).toBe('backed_up');

    // Tampered MD5 from Drive -> rejected as failed, pendingBackup preserved!
    corruptRemoteMd5 = true;
    currentArchiveBytes = Buffer.from('PK\x03\x04ZIP_V3_CORRUPT_TEST', 'utf8');
    currentFp = 'fp-version-3';
    const corruptRes = await ab.runBackup({ manual: true });
    expect(corruptRes.ok).toBe(false);
    expect(ab.getState().status).toBe('failed');
    expect(ab.getState().statusLabel).toBe('Sao lưu thất bại');
    expect(ab.getState().pendingBackup).toBe(true);
    corruptRemoteMd5 = false;

    // Session expired / disconnected -> "Cần đăng nhập Google", pendingBackup STILL preserved!
    mockOAuth.connected = false;
    const reauthRes = await ab.runBackup({ manual: true });
    expect(reauthRes.needsReauth).toBe(true);
    expect(ab.getState().status).toBe('needs_reauth');
    expect(ab.getState().statusLabel).toBe('Cần đăng nhập Google');
    expect(ab.getState().pendingBackup).toBe(true);
  });
});

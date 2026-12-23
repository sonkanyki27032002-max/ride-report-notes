import { Network } from '@capacitor/network';
import {
  GOOGLE_OAUTH_CONFIG,
  buildAndroidReversedRedirectUri,
  getPlatformOAuthClientId,
} from '../config/oauthConfig';
import { RideBackup, RideDriveAuth, isNativeAndroid } from '../native/plugins';
import {
  getAppSetting,
  getAreas,
  getBackupHistory,
  getFindings,
  getReports,
  getStorageHealth,
  getUserProfile,
  readPhotoAsBase64,
  recordBackupHistory,
  setAppSetting,
} from './repository';
import {
  buildPortableV3BackupZipBytes,
  executeRestoreAndroid,
  inspectBackupBytes,
  restoreOrMigrateFromBytes,
} from './backupService';
import { deliverExportedFile, generateExcelBytes } from './exportService';
import type {
  BackupInspectionPreview,
  CloudReportSummary,
  DriveBackupItem,
  GoogleDriveFolders,
  GoogleDriveState,
  GoogleDriveUser,
  MigrationReport,
  RestoreResult,
  SyncManagerStatus,
} from '../types/models';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export type AndroidOAuthMethod = 'google_signin' | 'play_services' | 'custom_tabs_pkce';

export interface DesktopOAuthBridge {
  getStatus: (silentRefresh?: boolean) => Promise<{
    platform: 'windows-desktop';
    isConnected: boolean;
    hasSavedSession: boolean;
    hasRefreshToken: boolean;
    hasLocalClientSecret?: boolean;
    hasBuiltInInstalledAppConfig?: boolean;
    readyForZeroConfigSignIn?: boolean;
    tokenExchangeProxyUrl?: string;
    authExchangeMode?: 'pkce_proxy' | 'pkce_dpapi_secret' | 'pkce_installed_app' | 'pkce_public';
    tokenExpired: boolean;
    needsReauth: boolean;
    authMethod: 'desktop_pkce_loopback' | null;
    user: GoogleDriveUser | null;
    clientId: string;
    defaultClientId: string;
    redirectUri: string;
    expiresAt: number;
    grantedScopes: string[];
    configured: boolean;
    encryptedStorage: string;
    lastError?: string | null;
    lastErrorCode?: string | null;
  }>;
  signIn: (opts?: { clientId?: string }) => Promise<{
    user: GoogleDriveUser;
    method: 'desktop_pkce_loopback';
    expiresAt: number;
    hasRefreshToken: boolean;
  }>;
  signOut: () => Promise<{ ok: boolean }>;
  getAccessToken: (opts?: { forceRefresh?: boolean }) => Promise<string>;
  setClientId: (clientId: string) => Promise<{ clientId: string; redirectUri: string }>;
  setLocalClientSecret?: (clientSecret: string) => Promise<{ hasLocalClientSecret: boolean }>;
  setProxyUrl?: (proxyUrl: string) => Promise<{ tokenExchangeProxyUrl: string }>;
  importGoogleJsonFile?: () => Promise<{
    cancelled: boolean;
    ok?: boolean;
    clientId?: string;
    hasLocalClientSecret?: boolean;
  }>;
  onAuthChanged?: (cb: (status: unknown) => void) => () => void;
}

export interface DesktopAutoBackupState {
  enabled: boolean;
  status: 'saved_local' | 'backing_up' | 'backed_up' | 'waiting_network' | 'failed' | 'needs_reauth';
  statusLabel: string;
  pendingBackup: boolean;
  lastDataChangedAt: number | null;
  lastBackupAt: string | null;
  lastBackupFileName: string | null;
  lastBackupSha256: string | null;
  lastError: string | null;
  deviceTag: string;
}

export interface DesktopAutoBackupBridge {
  getState: () => Promise<DesktopAutoBackupState>;
  setEnabled: (enabled: boolean) => Promise<DesktopAutoBackupState>;
  notifyDataChanged: (payload?: { fingerprint?: string }) => Promise<DesktopAutoBackupState>;
  notifyOnline: () => Promise<DesktopAutoBackupState>;
  runNow: () => Promise<{ ok: boolean; error?: string; state: DesktopAutoBackupState }>;
  onState: (cb: (state: DesktopAutoBackupState) => void) => () => void;
  onBuildArchiveRequest: (cb: (reqId: string) => void) => () => void;
  sendArchiveResponse: (
    reqId: string,
    payload: {
      base64Zip?: string;
      fingerprint?: string;
      reportsCount?: number;
      findingsCount?: number;
      photosCount?: number;
      error?: string;
    }
  ) => void;
}

export function getDesktopOAuthBridge(): DesktopOAuthBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { rideDesktop?: { oauth?: DesktopOAuthBridge } }).rideDesktop?.oauth || null;
}

export function getDesktopAutoBackupBridge(): DesktopAutoBackupBridge | null {
  if (typeof window === 'undefined') return null;
  return (
    (window as unknown as { rideDesktop?: { autoBackup?: DesktopAutoBackupBridge } }).rideDesktop
      ?.autoBackup || null
  );
}

export function isDesktopElectron(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as unknown as { rideDesktop?: { isDesktopElectron?: boolean } }).rideDesktop?.isDesktopElectron);
}

export interface DriveAuthDiagnostics {
  platform: 'android' | 'web' | 'windows-desktop';
  isConnected: boolean;
  hasSavedSession: boolean;
  tokenExpired: boolean;
  needsReauth: boolean;
  authMethod: AndroidOAuthMethod | 'web_gis' | 'desktop_pkce_loopback' | null;
  user: GoogleDriveUser | null;
  clientId: string;
  defaultClientId: string;
  redirectUri: string;
  appSha1: string;
  packageName: string;
  expiresAt: number;
  grantedScopes: string[];
  originWarning?: string | null;
  sha1MismatchWarning?: string | null;
  hasLocalClientSecret?: boolean;
  hasBuiltInInstalledAppConfig?: boolean;
  readyForZeroConfigSignIn?: boolean;
  tokenExchangeProxyUrl?: string;
  authExchangeMode?: string;
  lastError?: string | null;
  lastErrorCode?: string | null;
}

export interface DriveConnectionCheckResult {
  ok: boolean;
  platform: 'android' | 'web' | 'windows-desktop';
  authMethod: string;
  clientId: string;
  apiEnabled: boolean;
  scopesOk: boolean;
  folderReady: boolean;
  userEmail?: string;
  quotaUsedMB?: number;
  quotaLimitMB?: number;
  message: string;
}

// --- IN-MEMORY + TAB-SCOPED SESSION STORAGE WEB GIS SESSION (ZERO plaintext token in localStorage!) ---
interface WebMemoryAuthSession {
  accessToken: string;
  expiresAt: number;
  user: GoogleDriveUser;
  grantedScopes: string[];
}

const WEB_SESSION_STORAGE_KEY = 'rrn_web_gdrive_session_v1';
let webMemorySession: WebMemoryAuthSession | null = null;
let gisScriptPromise: Promise<void> | null = null;

function readWebSession(): WebMemoryAuthSession | null {
  if (webMemorySession) {
    if (Date.now() < webMemorySession.expiresAt - 60_000) return webMemorySession;
    webMemorySession = null;
  }
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(WEB_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WebMemoryAuthSession;
    if (parsed?.accessToken && Date.now() < parsed.expiresAt - 60_000) {
      webMemorySession = parsed;
      return parsed;
    }
    sessionStorage.removeItem(WEB_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeWebSession(session: WebMemoryAuthSession | null): void {
  webMemorySession = session;
  if (typeof sessionStorage === 'undefined') return;
  try {
    if (!session) sessionStorage.removeItem(WEB_SESSION_STORAGE_KEY);
    else sessionStorage.setItem(WEB_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

function detectWebOriginWarning(): string | null {
  if (typeof window === 'undefined' || isNativeAndroid() || isDesktopElectron()) return null;
  const { protocol, hostname, origin } = window.location;
  if (protocol === 'file:') {
    return 'Google Sign-In không hoạt động trên file://. Vui lòng mở ứng dụng qua http://localhost:4173 hoặc HTTPS.';
  }
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname === '::1') {
    return `Google OAuth từ chối địa chỉ IP (${origin}). Vui lòng mở bằng http://localhost:${window.location.port || '4173'} và đảm bảo origin đó có trong Authorized JavaScript origins của Google Cloud Console.`;
  }
  return null;
}

interface GoogleGisTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleGisWindow {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (resp: GoogleGisTokenResponse) => void;
          error_callback?: (err: { type?: string; message?: string }) => void;
        }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
        revoke?: (token: string, done?: () => void) => void;
      };
    };
  };
}

export function preloadWebGoogleIdentityServices(): void {
  if (isNativeAndroid() || isDesktopElectron() || typeof window === 'undefined') return;
  loadGoogleIdentityServicesOnWeb().catch(() => {});
}

function loadGoogleIdentityServicesOnWeb(): Promise<void> {
  if (isNativeAndroid()) {
    return Promise.reject(new Error('Web GIS script is never loaded inside Android APK.'));
  }
  const win = window as unknown as GoogleGisWindow;
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (!gisScriptPromise) {
    gisScriptPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]'
      );
      if (existing) {
        const checkReady = () => {
          if (win.google?.accounts?.oauth2?.initTokenClient) {
            resolve();
            return true;
          }
          return false;
        };
        if (checkReady()) return;
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener(
          'error',
          () => {
            gisScriptPromise = null;
            reject(new Error('Không thể tải Google Identity Services (có thể bị chặn mạng hoặc trình chặn quảng cáo).'));
          },
          { once: true }
        );
        // Safety poll in case script finished loading right before listener attached
        window.setTimeout(() => {
          if (checkReady()) return;
        }, 1200);
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisScriptPromise = null;
        reject(new Error('Không thể tải Google Identity Services trên trình duyệt.'));
      };
      document.head.appendChild(script);
    });
  }
  return gisScriptPromise;
}

export async function isDeviceOnline(): Promise<boolean> {
  if (isNativeAndroid()) {
    try {
      const st = await Network.getStatus();
      return st.connected;
    } catch {
      return navigator.onLine;
    }
  }
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

export async function getDriveAuthDiagnostics(silentRefresh = true): Promise<DriveAuthDiagnostics> {
  const desktopOAuth = getDesktopOAuthBridge();
  if (desktopOAuth) {
    const st = await desktopOAuth.getStatus(silentRefresh);
    return {
      platform: 'windows-desktop',
      isConnected: st.isConnected,
      hasSavedSession: st.hasSavedSession,
      tokenExpired: st.tokenExpired,
      needsReauth: st.needsReauth,
      authMethod: st.authMethod,
      user: st.user,
      clientId: st.clientId,
      defaultClientId: st.defaultClientId,
      redirectUri: st.redirectUri,
      appSha1: st.encryptedStorage || 'Windows DPAPI (safeStorage)',
      packageName: 'com.sungroup.ridereportnotes.desktop',
      expiresAt: st.expiresAt,
      grantedScopes: st.grantedScopes || [],
      originWarning: !st.configured
        ? 'Chưa nhập Google OAuth Desktop Client ID. Vào Cài đặt → Nâng Cao (OAuth) để nhập Desktop Client ID rồi bấm Đăng nhập Google.'
        : null,
      hasLocalClientSecret: Boolean(st.hasLocalClientSecret),
      hasBuiltInInstalledAppConfig: Boolean(st.hasBuiltInInstalledAppConfig),
      readyForZeroConfigSignIn: Boolean(st.readyForZeroConfigSignIn),
      tokenExchangeProxyUrl: st.tokenExchangeProxyUrl || '',
      authExchangeMode: st.authExchangeMode || 'pkce_public',
      lastError: st.lastError || null,
      lastErrorCode: st.lastErrorCode || null,
    };
  }

  if (isNativeAndroid()) {
    const st = await RideDriveAuth.getAuthStatus({ silentRefresh });
    const runtimeSha1 = (st.appSha1 || '').toUpperCase();
    const expectedSha1 = GOOGLE_OAUTH_CONFIG.androidDebugSha1.toUpperCase();
    const sha1MismatchWarning =
      runtimeSha1 && runtimeSha1 !== expectedSha1
        ? `SHA-1 thực tế của APK (${runtimeSha1}) khác với SHA-1 mặc định (${expectedSha1}). Cần đăng ký SHA-1 thực tế này trong Google Cloud Console (Android OAuth Client cho ${st.packageName}).`
        : null;
    return {
      platform: 'android',
      isConnected: st.isConnected,
      hasSavedSession: st.hasSavedSession,
      tokenExpired: st.tokenExpired,
      needsReauth: st.needsReauth,
      authMethod: st.authMethod,
      user: st.user,
      clientId: st.clientId || GOOGLE_OAUTH_CONFIG.androidClientId,
      defaultClientId: st.defaultClientId || GOOGLE_OAUTH_CONFIG.androidClientId,
      redirectUri: st.redirectUri || GOOGLE_OAUTH_CONFIG.androidRedirectUri,
      appSha1: st.appSha1,
      packageName: st.packageName,
      expiresAt: st.expiresAt,
      grantedScopes: st.grantedScopes || [],
      sha1MismatchWarning,
    };
  }

  const savedSession = readWebSession();
  const webValid = savedSession !== null;
  const savedCustomId = (await getAppSetting('gdrive_custom_client_id'))?.trim() || '';
  const activeWebClientId = savedCustomId || GOOGLE_OAUTH_CONFIG.webClientId;

  return {
    platform: 'web',
    isConnected: webValid,
    hasSavedSession: webValid,
    tokenExpired: !webValid,
    needsReauth: false,
    authMethod: webValid ? 'web_gis' : null,
    user: webValid ? savedSession!.user : null,
    clientId: activeWebClientId,
    defaultClientId: GOOGLE_OAUTH_CONFIG.webClientId,
    redirectUri: typeof window !== 'undefined' ? window.location.origin : 'Web Origin',
    appSha1: 'N/A (Web OAuth Client)',
    packageName: GOOGLE_OAUTH_CONFIG.androidPackageName,
    expiresAt: webValid ? savedSession!.expiresAt : 0,
    grantedScopes: webValid ? savedSession!.grantedScopes : [],
    originWarning: detectWebOriginWarning(),
  };
}

export async function getGoogleDriveState(): Promise<GoogleDriveState> {
  const [diag, lastSyncedAt, lastBackupAt, autoSyncStr, foldersStr, history] = await Promise.all([
    getDriveAuthDiagnostics(true),
    getAppSetting('gdrive_last_synced'),
    getAppSetting('gdrive_last_backup_at'),
    getAppSetting('gdrive_auto_sync'),
    getAppSetting('gdrive_folders'),
    getBackupHistory(),
  ]);

  let folders: GoogleDriveFolders | null = null;
  if (foldersStr) {
    try {
      folders = JSON.parse(foldersStr);
    } catch {
      folders = null;
    }
  }

  const latestDriveBackup = history.find((h) => h.provider === 'GOOGLE_DRIVE') || null;

  return {
    isConnected: diag.isConnected,
    user: diag.user,
    lastSyncedAt,
    lastBackupAt,
    isSyncing: false,
    autoSync: autoSyncStr === 'true',
    clientId: diag.clientId,
    folders,
    lastBackupStats: latestDriveBackup
      ? {
          reportsCount: latestDriveBackup.reportsCount,
          findingsCount: latestDriveBackup.findingsCount,
          photosCount: latestDriveBackup.photosCount,
          unclassifiedPhotosCount: latestDriveBackup.unclassifiedPhotosCount,
          sizeBytes: latestDriveBackup.sizeBytes,
          fileName: latestDriveBackup.fileName,
          status: latestDriveBackup.status,
        }
      : null,
  };
}

export async function setDriveCustomClientId(clientId: string): Promise<{
  clientId: string;
  redirectUri: string;
}> {
  const trimmed = clientId.trim();
  const desktopOAuth = getDesktopOAuthBridge();
  if (desktopOAuth) {
    const res = await desktopOAuth.setClientId(trimmed);
    await setAppSetting('gdrive_custom_client_id', res.clientId);
    return res;
  }
  if (isNativeAndroid()) {
    const res = await RideDriveAuth.setCustomClientId({ clientId: trimmed });
    await setAppSetting('gdrive_custom_client_id', res.clientId);
    return { clientId: res.clientId, redirectUri: res.redirectUri };
  }
  await setAppSetting('gdrive_custom_client_id', trimmed);
  const resolved = trimmed || GOOGLE_OAUTH_CONFIG.webClientId;
  return {
    clientId: resolved,
    redirectUri: typeof window !== 'undefined' ? window.location.origin : 'Web Origin',
  };
}

export async function signInGoogleDrive(opts?: {
  method?: AndroidOAuthMethod;
  clientId?: string;
}): Promise<{
  user: GoogleDriveUser;
  method: AndroidOAuthMethod | 'web_gis' | 'desktop_pkce_loopback';
  verification: DriveConnectionCheckResult;
}> {
  const desktopOAuth = getDesktopOAuthBridge();
  if (desktopOAuth) {
    const online = await isDeviceOnline();
    if (!online) {
      throw new Error('Không có kết nối Internet. Vui lòng bật mạng để đăng nhập Google Drive.');
    }
    const res = await desktopOAuth.signIn({ clientId: opts?.clientId?.trim() || undefined });
    const verification = await verifyDriveConnection();
    return {
      user: res.user,
      method: res.method,
      verification,
    };
  }

  if (isNativeAndroid()) {
    const online = await isDeviceOnline();
    if (!online) {
      throw new Error('Không có kết nối Internet. Vui lòng bật Wifi hoặc 4G để đăng nhập Google Drive.');
    }
    const method = opts?.method || 'google_signin';
    const clientId = opts?.clientId?.trim() || undefined;
    const res = await RideDriveAuth.signIn({ method, clientId });
    const verification = await verifyDriveConnection();
    return {
      user: res.user,
      method: res.method,
      verification,
    };
  }

  // --- WEB & iOS SAFARI FLOW ---
  // Check online & origin SYNCHRONOUSLY before any await so browser user-gesture is preserved for popup!
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Không có kết nối Internet. Vui lòng bật Wifi hoặc 4G để đăng nhập Google Drive.');
  }
  const originWarn = detectWebOriginWarning();
  if (originWarn) {
    throw new Error(originWarn);
  }

  const win = window as unknown as GoogleGisWindow;
  if (!win.google?.accounts?.oauth2?.initTokenClient) {
    await loadGoogleIdentityServicesOnWeb();
  }

  const oauth2 = win.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error(
      'Google Identity Services chưa sẵn sàng trên trình duyệt. Hãy tắt trình chặn quảng cáo/tracking rồi tải lại trang.'
    );
  }

  const webClientId = opts?.clientId?.trim() || GOOGLE_OAUTH_CONFIG.webClientId;
  const scopeStr = GOOGLE_OAUTH_CONFIG.scopes.join(' ');
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const tokenResp = await new Promise<GoogleGisTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: webClientId,
      scope: scopeStr,
      callback: (resp) => {
        if (resp.error) {
          if (resp.error === 'access_denied') {
            reject(
              new Error(
                'Google từ chối truy cập (access_denied). Hãy đảm bảo email của bạn đã được thêm vào Test users trong OAuth Consent Screen và bạn đã đồng ý cấp quyền.'
              )
            );
          } else {
            reject(new Error(`Google OAuth Web thất bại: ${resp.error_description || resp.error}`));
          }
        } else if (!resp.access_token) {
          reject(new Error('Google không trả về Access Token hợp lệ.'));
        } else {
          resolve(resp);
        }
      },
      error_callback: (err) => {
        if (err?.type === 'popup_failed_to_open') {
          reject(
            new Error(
              'Trình duyệt đã chặn cửa sổ đăng nhập Google (Popup Blocked). Trên Safari iOS / Chrome, hãy bật "Cho phép Popup" cho trang này rồi bấm Đăng nhập lại.'
            )
          );
          return;
        }
        if (err?.type === 'popup_closed') {
          reject(
            new Error(
              `Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất. Nếu bạn thấy lỗi "origin_mismatch" (Error 400), hãy thêm "${currentOrigin}" vào Authorized JavaScript origins của Web Client ID trong Google Cloud Console.`
            )
          );
          return;
        }
        reject(
          new Error(
            err?.message ||
              `Đăng nhập Google thất bại (${err?.type || 'unknown'}). Kiểm tra Authorized JavaScript origins cho "${currentOrigin}".`
          )
        );
      },
    });
    // Invoke synchronously inside user click activation (Safari iOS & Chrome popup-safe!)
    client.requestAccessToken({ prompt: 'select_account' });
  });

  const accessToken = tokenResp.access_token!;
  const grantedScopes = (tokenResp.scope || scopeStr).split(/\s+/).filter(Boolean);
  if (!grantedScopes.includes(GOOGLE_OAUTH_CONFIG.scopes[0])) {
    throw new Error('Bạn chưa cấp quyền Google Drive (drive.file). Vui lòng thử lại và tích chọn cấp quyền.');
  }

  let user: GoogleDriveUser = { name: 'Google Inspector', email: '' };
  try {
    const uRes = await fetchWithTimeout('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (uRes.ok) {
      const raw = await uRes.json();
      user = {
        name: raw.name || raw.email || 'Google Inspector',
        email: raw.email || '',
        picture: raw.picture,
      };
    }
  } catch {
    // fallback user
  }

  writeWebSession({
    accessToken,
    expiresAt: Date.now() + Math.max(300, (tokenResp.expires_in || 3600) - 60) * 1000,
    user,
    grantedScopes,
  });

  const verification = await verifyDriveConnection();
  return { user, method: 'web_gis', verification };
}

export async function signOutGoogleDrive(): Promise<void> {
  const desktopOAuth = getDesktopOAuthBridge();
  if (desktopOAuth) {
    await desktopOAuth.signOut();
  } else if (isNativeAndroid()) {
    await RideDriveAuth.signOut();
  } else {
    const current = readWebSession();
    if (current) {
      const win = window as unknown as GoogleGisWindow;
      try {
        win.google?.accounts?.oauth2?.revoke?.(current.accessToken);
      } catch {
        // ignore revoke error
      }
    }
    writeWebSession(null);
  }
  await setAppSetting('gdrive_folders', '');
}

async function requireValidAccessToken(forceRefresh = false): Promise<string> {
  const online = await isDeviceOnline();
  if (!online) {
    throw new Error('Mất kết nối Internet. Dữ liệu trên thiết bị vẫn được giữ nguyên an toàn.');
  }

  const desktopOAuth = getDesktopOAuthBridge();
  if (desktopOAuth) {
    const token = await desktopOAuth.getAccessToken({ forceRefresh });
    if (!token) {
      throw new Error('Phiên đăng nhập Google Drive Desktop đã hết hạn. Vui lòng đăng nhập lại.');
    }
    return token;
  }

  if (isNativeAndroid()) {
    const res = await RideDriveAuth.getAccessToken({ forceRefresh });
    if (!res.accessToken || res.expired) {
      throw new Error('Phiên đăng nhập Google Drive đã hết hạn. Vui lòng đăng nhập lại.');
    }
    return res.accessToken;
  }

  const current = readWebSession();
  if (!current) {
    writeWebSession(null);
    throw new Error('Phiên đăng nhập Google Drive Web đã hết hạn. Vui lòng đăng nhập lại.');
  }
  return current.accessToken;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Kết nối tới Google Drive quá thời gian chờ. Vui lòng kiểm tra mạng và thử lại.');
    }
    throw new Error('Không thể kết nối tới Google Drive. Vui lòng kiểm tra kết nối Internet.');
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Performs an authenticated Google Drive API fetch with automatic silent token refresh on HTTP 401.
 */
async function driveFetchWithAutoRefresh(
  url: string,
  init: RequestInit = {},
  allowRetry401 = true,
  timeoutMs = 30_000
): Promise<Response> {
  const token = await requireValidAccessToken(false);
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetchWithTimeout(url, { ...init, headers }, timeoutMs);
  if (res.status === 401) {
    if (allowRetry401 && (isNativeAndroid() || isDesktopElectron())) {
      const refreshed = await requireValidAccessToken(true);
      const retryHeaders = new Headers(init.headers || {});
      retryHeaders.set('Authorization', `Bearer ${refreshed}`);
      return fetchWithTimeout(url, { ...init, headers: retryHeaders }, timeoutMs);
    }
    if (!isNativeAndroid() && !isDesktopElectron()) {
      writeWebSession(null);
    }
  }
  return res;
}

function decodeDriveApiError(status: number, rawBody: string): string {
  const lower = rawBody.toLowerCase();
  if (
    status === 403 &&
    (lower.includes('accessnotconfigured') ||
      lower.includes('service_disabled') ||
      lower.includes('drive api has not been used'))
  ) {
    return 'Google Drive API chưa được bật trong Google Cloud Console. Vui lòng mở Google Cloud Console → APIs & Services → Library → tìm "Google Drive API" → bấm Enable.';
  }
  if (
    status === 403 &&
    (lower.includes('insufficientpermissions') || lower.includes('insufficient_scope'))
  ) {
    return 'Tài khoản Google chưa cấp đủ quyền Google Drive (drive.file). Vui lòng Ngắt kết nối rồi đăng nhập lại và tích chọn quyền truy cập Google Drive.';
  }
  if (status === 401) {
    return 'Phiên xác thực Google Drive không còn hiệu lực (401). Vui lòng đăng nhập lại.';
  }
  return `Lỗi Google Drive API (${status}): ${rawBody.slice(0, 220)}`;
}

/**
 * Verifies Google Drive API enablement, granted OAuth scopes, and Ride Inspection Notes folder access.
 */
export async function verifyDriveConnection(): Promise<DriveConnectionCheckResult> {
  const platform: 'android' | 'web' | 'windows-desktop' = isDesktopElectron()
    ? 'windows-desktop'
    : isNativeAndroid()
    ? 'android'
    : 'web';
  const diag = await getDriveAuthDiagnostics(true);
  const clientId = diag.clientId || getPlatformOAuthClientId();
  const authMethod =
    diag.authMethod ||
    (platform === 'windows-desktop'
      ? 'desktop_pkce_loopback'
      : platform === 'android'
      ? 'play_services'
      : 'web_gis');

  const online = await isDeviceOnline();
  if (!online) {
    return {
      ok: false,
      platform,
      authMethod,
      clientId,
      apiEnabled: false,
      scopesOk: false,
      folderReady: false,
      message: 'Thiết bị đang Offline. Hãy bật Wifi/4G để kiểm tra kết nối Google Drive API.',
    };
  }

  try {
    const aboutRes = await driveFetchWithAutoRefresh(
      `${DRIVE_API}/about?fields=user(displayName,emailAddress),storageQuota(usage,limit)`
    );
    if (!aboutRes.ok) {
      const errText = await aboutRes.text();
      const apiDisabled =
        errText.toLowerCase().includes('accessnotconfigured') ||
        errText.toLowerCase().includes('service_disabled');
      const scopeErr =
        errText.toLowerCase().includes('insufficientpermissions') ||
        errText.toLowerCase().includes('insufficient_scope');
      return {
        ok: false,
        platform,
        authMethod,
        clientId,
        apiEnabled: !apiDisabled,
        scopesOk: !scopeErr,
        folderReady: false,
        message: decodeDriveApiError(aboutRes.status, errText),
      };
    }

    const aboutJson = await aboutRes.json();
    const usage = Number(aboutJson?.storageQuota?.usage || 0);
    const limit = Number(aboutJson?.storageQuota?.limit || 0);

    // Also verify actual Drive folder read/create permission under drive.file scope
    await ensureDriveFolders();

    return {
      ok: true,
      platform,
      authMethod,
      clientId,
      apiEnabled: true,
      scopesOk: true,
      folderReady: true,
      userEmail: aboutJson?.user?.emailAddress || diag.user?.email || '',
      quotaUsedMB: usage ? Math.round(usage / 1048576) : undefined,
      quotaLimitMB: limit ? Math.round(limit / 1048576) : undefined,
      message: 'Kết nối Google Drive API & quyền drive.file hợp lệ. Thư mục Ride Inspection Notes đã sẵn sàng!',
    };
  } catch (err: unknown) {
    return {
      ok: false,
      platform,
      authMethod,
      clientId,
      apiEnabled: false,
      scopesOk: false,
      folderReady: false,
      message: err instanceof Error ? err.message : 'Kiểm tra kết nối Google Drive thất bại.',
    };
  }
}

/**
 * Ensures the exact existing Google Drive folder hierarchy exists:
 * Ride Inspection Notes/
 *   ├── Reports/
 *   ├── Photos/
 *   ├── Exports/
 *   └── Backups/
 */
let ensureFoldersInFlight: Promise<GoogleDriveFolders> | null = null;

export async function ensureDriveFolders(): Promise<GoogleDriveFolders> {
  if (ensureFoldersInFlight) return ensureFoldersInFlight;
  ensureFoldersInFlight = ensureDriveFoldersInternal().finally(() => {
    ensureFoldersInFlight = null;
  });
  return ensureFoldersInFlight;
}

async function ensureDriveFoldersInternal(): Promise<GoogleDriveFolders> {
  const cached = await getAppSetting('gdrive_folders');
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as GoogleDriveFolders;
      if (parsed.rootFolderId && parsed.backupsFolderId && parsed.reportsFolderId) {
        // Verify root AND critical subfolders are still valid & not trashed
        const [rootChk, bkpChk, repChk] = await Promise.all([
          driveFetchWithAutoRefresh(`${DRIVE_API}/files/${parsed.rootFolderId}?fields=id,trashed`),
          driveFetchWithAutoRefresh(`${DRIVE_API}/files/${parsed.backupsFolderId}?fields=id,trashed`),
          driveFetchWithAutoRefresh(`${DRIVE_API}/files/${parsed.reportsFolderId}?fields=id,trashed`),
        ]);
        if (rootChk.ok && bkpChk.ok && repChk.ok) {
          const [rMeta, bMeta, repMeta] = await Promise.all([
            rootChk.json(),
            bkpChk.json(),
            repChk.json(),
          ]);
          if (
            rMeta?.id &&
            !rMeta.trashed &&
            bMeta?.id &&
            !bMeta.trashed &&
            repMeta?.id &&
            !repMeta.trashed
          ) {
            return parsed;
          }
        }
      }
    } catch {
      // recreate below
    }
  }

  const rootQuery = encodeURIComponent(
    "mimeType = 'application/vnd.google-apps.folder' and name = 'Ride Inspection Notes' and trashed = false and 'root' in parents"
  );
  const rootSearch = await driveFetchWithAutoRefresh(
    `${DRIVE_API}/files?q=${rootQuery}&fields=files(id,name)`
  );
  if (!rootSearch.ok) {
    const errText = await rootSearch.text();
    throw new Error(decodeDriveApiError(rootSearch.status, errText));
  }
  let rootId = (await rootSearch.json()).files?.[0]?.id as string | undefined;
  if (!rootId) {
    const createRoot = await driveFetchWithAutoRefresh(`${DRIVE_API}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ride Inspection Notes',
        mimeType: 'application/vnd.google-apps.folder',
        parents: ['root'],
      }),
    });
    if (!createRoot.ok) {
      throw new Error(
        decodeDriveApiError(createRoot.status, await createRoot.text())
      );
    }
    rootId = (await createRoot.json()).id;
  }

  const subNames = ['Reports', 'Photos', 'Exports', 'Backups'] as const;
  const subIds: Record<string, string> = {};
  for (const name of subNames) {
    const q = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and name = '${name}' and trashed = false and '${rootId}' in parents`
    );
    const sr = await driveFetchWithAutoRefresh(`${DRIVE_API}/files?q=${q}&fields=files(id,name)`);
    if (!sr.ok) {
      throw new Error(decodeDriveApiError(sr.status, await sr.text()));
    }
    let fid = (await sr.json()).files?.[0]?.id as string | undefined;
    if (!fid) {
      const cr = await driveFetchWithAutoRefresh(`${DRIVE_API}/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [rootId],
        }),
      });
      if (!cr.ok) {
        throw new Error(`Không thể tạo thư mục ${name} trên Google Drive (${cr.status}).`);
      }
      fid = (await cr.json()).id;
    }
    subIds[name] = fid!;
  }

  const folders: GoogleDriveFolders = {
    rootFolderId: rootId!,
    reportsFolderId: subIds.Reports,
    photosFolderId: subIds.Photos,
    exportsFolderId: subIds.Exports,
    backupsFolderId: subIds.Backups,
  };
  await setAppSetting('gdrive_folders', JSON.stringify(folders));
  return folders;
}

/**
 * "SAO LƯU LÊN GOOGLE DRIVE"
 * Strictly non-destructive:
 * - ALWAYS creates a brand-new immutable timestamped ZIP (POST) — NEVER overwrites or deletes existing Drive backups!
 * - Verifies SQLite integrity + all photos (classified & unclassified)
 * - Streams upload natively on Android (no WebView OOM), with automatic 401 silent refresh retry
 * - Confirms uploaded fileId & byte size on Google Drive before reporting success
 */
export async function backupToGoogleDrive(
  onProgress?: (msg: string, pct: number) => void
): Promise<{
  success: boolean;
  fileName?: string;
  fileId?: string;
  sizeBytes?: number;
  reportsCount: number;
  findingsCount: number;
  photosCount: number;
  unclassifiedPhotosCount: number;
  error?: string;
}> {
  const startHealth = await getStorageHealth();
  try {
    onProgress?.('1/6 Kiểm tra tài khoản Google và kết nối Internet...', 10);
    await requireValidAccessToken(false);

    onProgress?.('2/6 Kiểm tra tính toàn vẹn SQLite và toàn bộ hình ảnh...', 20);
    if (!startHealth.integrityOk) {
      throw new Error(`Cơ sở dữ liệu SQLite phát hiện lỗi toàn vẹn: ${startHealth.integrityMessage}`);
    }

    onProgress?.('3/6 Kết nối thư mục Ride Inspection Notes trên Google Drive...', 30);
    const folders = await ensureDriveFolders();

    onProgress?.('4/6 Đóng gói SQLite + toàn bộ ảnh (kể cả ảnh chưa phân loại) + SHA-256...', 50);
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let localFilePath = '';
    let webZipBytes: Uint8Array | null = null;
    let fileName = '';
    let expectedSize = 0;
    let backupSha = '';
    let counts = {
      reportsCount: startHealth.reportsCount,
      findingsCount: startHealth.findingsCount,
      photosCount: startHealth.photosCount,
      unclassifiedPhotosCount: startHealth.unclassifiedPhotosCount,
      backupVersion: '3.0-android-sqlite',
    };

    if (isNativeAndroid()) {
      const created = await RideBackup.createFullBackupZip();
      localFilePath = created.filePath;
      fileName = `RideReport_Android_Backup_${ts}.zip`;
      expectedSize = created.sizeBytes;
      backupSha = created.sha256;
      counts = {
        reportsCount: created.reportsCount,
        findingsCount: created.findingsCount,
        photosCount: created.photosCount,
        unclassifiedPhotosCount: created.unclassifiedPhotosCount,
        backupVersion: created.backupVersion,
      };
    } else {
      const built = await buildPortableV3BackupZipBytes();
      webZipBytes = built.bytes;
      fileName = `RideReport_Web_Backup_${ts}.zip`;
      expectedSize = built.bytes.length;
      backupSha = built.sha256;
    }

    onProgress?.(
      `5/6 Đang tải bản sao lưu (${(expectedSize / 1048576).toFixed(2)} MB) lên Google Drive...`,
      70
    );

    let uploadedFileId = '';
    if (isNativeAndroid()) {
      const uploaded = await RideDriveAuth.uploadFileToDrive({
        localFilePath,
        folderId: folders.backupsFolderId,
        fileName,
        mimeType: 'application/zip',
      });
      uploadedFileId = uploaded.fileId;
    } else if (webZipBytes) {
      uploadedFileId = await uploadBinaryNewFileWeb(
        folders.backupsFolderId,
        fileName,
        'application/zip',
        webZipBytes
      );
    }

    if (!uploadedFileId) {
      throw new Error('Google Drive không trả về mã xác nhận file. Không thể xác nhận sao lưu.');
    }

    onProgress?.('6/6 Xác minh file đã tải lên thành công trên Google Drive...', 90);
    const verifyRes = await driveFetchWithAutoRefresh(
      `${DRIVE_API}/files/${uploadedFileId}?fields=id,name,size,trashed`
    );
    if (!verifyRes.ok) {
      throw new Error('Không thể xác minh bản sao lưu trên Google Drive sau khi tải lên.');
    }
    const verifiedMeta = await verifyRes.json();
    if (!verifiedMeta.id || verifiedMeta.trashed) {
      throw new Error('Xác minh bản sao lưu trên Google Drive thất bại.');
    }

    // Also save immutable timestamped per-report JSON packages in Reports/ for Web Cloud Browser
    // STRICTLY POST-ONLY (never PATCH/overwrite or DELETE existing files on Drive!)
    try {
      const [reports, areas, findings, profile] = await Promise.all([
        getReports(),
        getAreas(),
        getFindings(),
        getUserProfile(),
      ]);
      for (const rep of reports) {
        const repAreas = areas.filter((a) => a.reportId === rep.id);
        const repFindings = findings.filter((f) => f.reportId === rep.id);
        const pkgFindings = [];
        for (const f of repFindings) {
          const loadedPhotos = [];
          for (const p of f.photos.slice(0, 5)) {
            const b = await readPhotoAsBase64(p);
            if (b) {
              loadedPhotos.push({
                id: p.id,
                originalDataUrl: b.dataUrl,
                thumbnail: b.dataUrl,
                caption: p.caption || '',
                timestamp: p.timestampLabel || '',
              });
            }
          }
          pkgFindings.push({
            ...f,
            thumbnail: loadedPhotos[0]?.thumbnail || '',
            photos: loadedPhotos,
          });
        }
        const pkg = {
          schema: 'rrn-report-package-v1',
          exportedAt: new Date().toISOString(),
          report: rep,
          areas: repAreas,
          findings: pkgFindings,
          userProfile: profile,
          photosCount: pkgFindings.reduce((sum, x) => sum + x.photos.length, 0),
        };
        const repFileName = `Report_${rep.unit}_${rep.date}_${rep.id}_${ts}.json`;
        await uploadNewJsonMultipart(folders.reportsFolderId, repFileName, JSON.stringify(pkg));
      }
    } catch (compatErr) {
      console.warn('Non-fatal Cloud Browser report snapshot warning:', compatErr);
    }

    const nowIso = new Date().toISOString();
    await setAppSetting('gdrive_last_backup_at', nowIso);
    await setAppSetting('gdrive_last_synced', nowIso);

    await recordBackupHistory({
      id: `bkp-drv-${Date.now()}`,
      provider: 'GOOGLE_DRIVE',
      fileName,
      remoteFileId: uploadedFileId,
      backupVersion: counts.backupVersion,
      reportsCount: counts.reportsCount,
      findingsCount: counts.findingsCount,
      photosCount: counts.photosCount,
      unclassifiedPhotosCount: counts.unclassifiedPhotosCount,
      sizeBytes: Number(verifiedMeta.size || expectedSize),
      sha256: backupSha,
      status: 'SUCCESS',
      createdAt: Date.now(),
    });

    onProgress?.('Sao lưu lên Google Drive thành công & đã xác minh!', 100);
    return {
      success: true,
      fileName,
      fileId: uploadedFileId,
      sizeBytes: Number(verifiedMeta.size || expectedSize),
      reportsCount: counts.reportsCount,
      findingsCount: counts.findingsCount,
      photosCount: counts.photosCount,
      unclassifiedPhotosCount: counts.unclassifiedPhotosCount,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Sao lưu Google Drive thất bại.';
    try {
      await recordBackupHistory({
        id: `bkp-drv-err-${Date.now()}`,
        provider: 'GOOGLE_DRIVE',
        fileName: 'Google Drive Backup',
        backupVersion: '3.0-android-sqlite',
        reportsCount: startHealth.reportsCount,
        findingsCount: startHealth.findingsCount,
        photosCount: startHealth.photosCount,
        unclassifiedPhotosCount: startHealth.unclassifiedPhotosCount,
        sizeBytes: 0,
        status: 'FAILED',
        errorMessage: message,
        createdAt: Date.now(),
      });
    } catch {
      // Never mask original backup error if logging fails
    }
    return {
      success: false,
      reportsCount: startHealth.reportsCount,
      findingsCount: startHealth.findingsCount,
      photosCount: startHealth.photosCount,
      unclassifiedPhotosCount: startHealth.unclassifiedPhotosCount,
      error: message,
    };
  }
}

/**
 * Strictly creates a NEW binary file on Google Drive (Web mode fallback). Never overwrites existing files.
 */
async function uploadBinaryNewFileWeb(
  folderId: string,
  fileName: string,
  mimeType: string,
  bytes: Uint8Array
): Promise<string> {
  const initRes = await driveFetchWithAutoRefresh(
    `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,size`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(bytes.byteLength),
      },
      body: JSON.stringify({
        name: fileName,
        mimeType,
        parents: [folderId],
      }),
    }
  );
  if (!initRes.ok) {
    throw new Error(decodeDriveApiError(initRes.status, await initRes.text()));
  }
  const location = initRes.headers.get('Location');
  if (!location) {
    throw new Error('Google Drive không trả về URL tải lên.');
  }
  const arrayBuf = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const putRes = await fetchWithTimeout(
    location,
    {
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      body: new Blob([arrayBuf], { type: mimeType }),
    },
    120_000
  );
  if (!putRes.ok) {
    throw new Error(`Tải file lên Google Drive thất bại (${putRes.status}).`);
  }
  const uploaded = await putRes.json();
  return uploaded.id;
}

/**
 * Strictly creates a NEW JSON file on Google Drive (POST ONLY — never PATCH/overwrites existing Drive files).
 */
async function uploadNewJsonMultipart(
  folderId: string,
  fileName: string,
  jsonContent: string
): Promise<string> {
  const boundary = '-------RideReportBoundary314159';
  const meta = { name: fileName, mimeType: 'application/json', parents: [folderId] };

  const body =
    `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify(meta) +
    `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    jsonContent +
    `\r\n--${boundary}--`;

  const res = await driveFetchWithAutoRefresh(`${DRIVE_UPLOAD_API}/files?uploadType=multipart`, {
    method: 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) throw new Error(`Upload ${fileName} failed (${res.status})`);
  return (await res.json()).id;
}

/**
 * List all valid Backup files on Google Drive (both new v3 Android SQLite ZIPs AND legacy Web ZIPs/JSONs).
 */
export async function listDriveBackups(): Promise<DriveBackupItem[]> {
  try {
    const folders = await ensureDriveFolders();
    const q = encodeURIComponent(
      `trashed = false and ('${folders.backupsFolderId}' in parents or '${folders.rootFolderId}' in parents) and name != 'Catalog_Index.json'`
    );
    const res = await driveFetchWithAutoRefresh(
      `${DRIVE_API}/files?q=${q}&fields=files(id,name,size,mimeType,createdTime,modifiedTime)&orderBy=modifiedTime desc&pageSize=50`
    );
    if (!res.ok) return [];
    const files = ((await res.json()).files || []) as Array<{
      id: string;
      name: string;
      size?: string;
      mimeType?: string;
      createdTime: string;
      modifiedTime: string;
    }>;
    return files
      .filter(
        (f) =>
          (f.name.endsWith('.zip') || f.name.endsWith('.json') || f.name.includes('Backup')) &&
          !f.name.startsWith('Catalog_')
      )
      .map((f) => {
        const sizeBytes = f.size ? Number(f.size) : 0;
        return {
          id: f.id,
          name: f.name,
          sizeBytes,
          size: sizeBytes ? `${(sizeBytes / 1048576).toFixed(2)} MB` : undefined,
          createdTime: f.createdTime,
          modifiedTime: f.modifiedTime || f.createdTime,
          mimeType: f.mimeType,
          isAndroidV3:
            f.name.includes('Android_Backup') ||
            f.name.includes('Web_Backup') ||
            f.name.startsWith('RideReport_Backup_'),
        };
      });
  } catch (err) {
    console.warn('Error listing Drive backups:', err);
    return [];
  }
}

/**
 * List individual Reports in Ride Inspection Notes/Reports/ (Cloud Browser compatibility).
 * Deduplicates immutable versioned snapshots by report.id, displaying the newest version per report.
 */
export async function listDriveCloudReports(): Promise<CloudReportSummary[]> {
  try {
    const folders = await ensureDriveFolders();
    const q = encodeURIComponent(
      `trashed = false and '${folders.reportsFolderId}' in parents and mimeType = 'application/json' and name != 'Catalog_Index.json'`
    );
    const res = await driveFetchWithAutoRefresh(
      `${DRIVE_API}/files?q=${q}&fields=files(id,name,size,createdTime,modifiedTime)&orderBy=modifiedTime desc&pageSize=40`
    );
    if (!res.ok) return [];
    const files = (await res.json()).files || [];
    const latestByReportId = new Map<string, CloudReportSummary>();
    for (const f of files) {
      if (!String(f.name || '').startsWith('Report_')) continue;
      try {
        const dl = await driveFetchWithAutoRefresh(`${DRIVE_API}/files/${f.id}?alt=media`);
        if (!dl.ok) continue;
        const pkg = await dl.json();
        if (pkg.schema === 'rrn-report-package-v1' && pkg.report) {
          const ts = new Date(f.modifiedTime || f.createdTime || pkg.exportedAt).getTime();
          const prev = latestByReportId.get(pkg.report.id);
          if (prev && prev.lastModifiedTimestamp >= ts) continue;

          const findings = pkg.findings || [];
          const areas = pkg.areas || [];
          const photosCount = findings.reduce(
            (sum: number, item: { photos?: unknown[]; thumbnail?: string }) =>
              sum +
              (Array.isArray(item.photos) && item.photos.length > 0
                ? item.photos.length
                : item.thumbnail
                ? 1
                : 0),
            0
          );
          latestByReportId.set(pkg.report.id, {
            id: pkg.report.id,
            fileId: f.id,
            title: pkg.report.title || `${pkg.report.unit} ${pkg.report.date}`,
            unit: pkg.report.unit,
            date: pkg.report.date,
            findingsCount: findings.length,
            areasCount: areas.length,
            photosCount,
            lastUpdated: new Date(ts).toLocaleDateString('vi-VN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            }),
            lastModifiedTimestamp: ts,
            size: f.size ? `${(Number(f.size) / 1024).toFixed(1)} KB` : undefined,
          });
        }
      } catch {
        // skip unreadable item
      }
    }
    return Array.from(latestByReportId.values()).sort(
      (a, b) => b.lastModifiedTimestamp - a.lastModifiedTimestamp
    );
  } catch {
    return [];
  }
}

/**
 * Step 1 of "KHÔI PHỤC TỪ GOOGLE DRIVE":
 * Download selected backup to staging area & run full integrity/checksum/SQLite inspection
 * BEFORE asking user for confirmation! Never touches live DB!
 */
export async function downloadAndInspectDriveBackup(
  item: DriveBackupItem,
  onProgress?: (msg: string, pct: number) => void
): Promise<{ preview: BackupInspectionPreview; webBytes?: Uint8Array }> {
  onProgress?.(`Đang kiểm tra kết nối và tải ${item.name} từ Google Drive...`, 25);
  await requireValidAccessToken(false);

  if (isNativeAndroid()) {
    const dl = await RideDriveAuth.downloadFileFromDrive({
      fileId: item.id,
      targetFileName: item.name,
    });
    onProgress?.('Đang kiểm tra checksum, cấu trúc SQLite và hình ảnh...', 75);
    const preview = await RideBackup.inspectBackupFile({
      stagedPath: dl.stagedPath,
      fileName: item.name,
    });
    onProgress?.('Hoàn tất kiểm tra bản sao lưu.', 100);
    return { preview };
  }

  // Web mode download & inspect
  const dlRes = await driveFetchWithAutoRefresh(`${DRIVE_API}/files/${item.id}?alt=media`);
  if (!dlRes.ok) {
    throw new Error(decodeDriveApiError(dlRes.status, await dlRes.text()));
  }
  const bytes = new Uint8Array(await dlRes.arrayBuffer());
  onProgress?.('Đang kiểm tra checksum, cấu trúc dữ liệu và hình ảnh...', 75);
  const preview = await inspectBackupBytes(bytes, item.name);
  onProgress?.('Hoàn tất kiểm tra bản sao lưu.', 100);
  return { preview, webBytes: bytes };
}

/**
 * Step 2 of "KHÔI PHỤC TỪ GOOGLE DRIVE" (ONLY after explicit user confirmation):
 * Creates automatic local safety backup, restores atomically, verifies integrity, rolls back on failure.
 */
export async function confirmAndRestoreDriveBackup(
  preview: BackupInspectionPreview,
  mode: 'REPLACE' | 'MERGE' = 'REPLACE',
  webBytes?: Uint8Array
): Promise<{ restoreResult?: RestoreResult; migrationReport?: MigrationReport }> {
  if (isNativeAndroid()) {
    const result = await executeRestoreAndroid(preview, mode);
    const ok = Boolean(result.restoreResult?.success || result.migrationReport?.success);
    if (ok) {
      await setAppSetting('gdrive_last_synced', new Date().toISOString());
      window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
    }
    return result;
  }

  if (!webBytes) {
    throw new Error('Không tìm thấy dữ liệu bản sao lưu để khôi phục.');
  }
  const migrationReport = await restoreOrMigrateFromBytes(webBytes, preview.fileName, mode);
  if (migrationReport.success) {
    await setAppSetting('gdrive_last_synced', new Date().toISOString());
    window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
  }
  return { migrationReport };
}

export async function restoreSingleCloudReport(
  summary: CloudReportSummary
): Promise<MigrationReport> {
  if (isNativeAndroid()) {
    const nativeDl = await RideDriveAuth.downloadFileFromDrive({
      fileId: summary.fileId,
      targetFileName: `Report_${summary.id}.json`,
    });
    const res = await RideBackup.importLegacyWebBackup({
      stagedPath: nativeDl.stagedPath,
      fileName: `Report_${summary.id}.json`,
      mode: 'MERGE',
    });
    if (res.success) window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
    return res;
  }

  const dl = await driveFetchWithAutoRefresh(`${DRIVE_API}/files/${summary.fileId}?alt=media`);
  if (!dl.ok) throw new Error(`Không thể tải báo cáo từ Google Drive (${dl.status})`);
  const bytes = new Uint8Array(await dl.arrayBuffer());
  const res = await restoreOrMigrateFromBytes(bytes, `Report_${summary.id}.json`, 'MERGE');
  if (res.success) window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
  return res;
}

export async function downloadCloudReportFile(
  summary: CloudReportSummary,
  format: 'json' | 'excel'
): Promise<{ saved: boolean; message: string }> {
  const dl = await driveFetchWithAutoRefresh(`${DRIVE_API}/files/${summary.fileId}?alt=media`);
  if (!dl.ok) throw new Error(`Không thể tải file (${dl.status})`);
  const text = await dl.text();

  if (format === 'excel') {
    const pkg = JSON.parse(text);
    const rep = pkg.report || pkg.reports?.[0];
    if (!rep) throw new Error('File trên Drive không chứa dữ liệu báo cáo.');
    const excelBytes = await generateExcelBytes(rep, pkg.areas || [], pkg.findings || []);
    return deliverExportedFile({
      bytes: excelBytes,
      fileName: `RideReport_${summary.unit}_${summary.date}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      destination: 'SAF',
    });
  }

  return deliverExportedFile({
    bytes: new TextEncoder().encode(text),
    fileName: `Report_${summary.unit}_${summary.date}.json`,
    mimeType: 'application/json',
    destination: 'SAF',
  });
}

export async function getSyncStatusSummary(): Promise<SyncManagerStatus> {
  const [state, health, localModStr] = await Promise.all([
    getGoogleDriveState(),
    getStorageHealth(),
    getAppSetting('local_last_modified'),
  ]);
  const localLastUpdated = Number(localModStr || Date.now());
  const localVersion =
    health.reportsCount > 0
      ? `Android SQLite v3 • ${health.reportsCount} Báo cáo • ${health.findingsCount} Lỗi • ${health.photosCount} Ảnh`
      : 'Android SQLite v3 (Chưa có dữ liệu)';

  if (!state.isConnected) {
    return {
      lastSyncTime: state.lastBackupAt || state.lastSyncedAt,
      cloudVersion: 'Chưa kết nối Google Drive',
      cloudLastUpdated: null,
      cloudReportsCount: 0,
      cloudFindingsCount: 0,
      localVersion,
      localLastUpdated,
      localReportsCount: health.reportsCount,
      localFindingsCount: health.findingsCount,
      localPhotosCount: health.photosCount,
      localUnclassifiedCount: health.unclassifiedPhotosCount,
      syncState: 'offline',
    };
  }

  const backups = await listDriveBackups();
  const cloudLastUpdated = backups[0]
    ? new Date(backups[0].modifiedTime || backups[0].createdTime).getTime()
    : null;
  const cloudVersion =
    backups.length > 0
      ? `${backups.length} bản sao lưu • Mới nhất: ${new Date(cloudLastUpdated!).toLocaleDateString('vi-VN')}`
      : 'Chưa có bản sao lưu trên Drive';

  let syncState: SyncManagerStatus['syncState'] = 'in_sync';
  if (backups.length === 0 && health.reportsCount > 0) syncState = 'local_newer';
  else if (backups.length > 0 && health.reportsCount === 0) syncState = 'cloud_newer';
  else if (cloudLastUpdated && localLastUpdated > cloudLastUpdated + 30000) syncState = 'local_newer';
  else if (cloudLastUpdated && cloudLastUpdated > localLastUpdated + 30000) syncState = 'cloud_newer';

  return {
    lastSyncTime: state.lastBackupAt || state.lastSyncedAt,
    cloudVersion,
    cloudLastUpdated,
    cloudReportsCount: state.lastBackupStats?.reportsCount || 0,
    cloudFindingsCount: state.lastBackupStats?.findingsCount || 0,
    localVersion,
    localLastUpdated,
    localReportsCount: health.reportsCount,
    localFindingsCount: health.findingsCount,
    localPhotosCount: health.photosCount,
    localUnclassifiedCount: health.unclassifiedPhotosCount,
    syncState,
  };
}

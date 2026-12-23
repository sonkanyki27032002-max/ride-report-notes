import { isNativeAndroid } from '../native/plugins';

/**
 * Platform-specific Google OAuth 2.0 public Client IDs.
 * NOTE: Client IDs are public identifiers (NOT secrets).
 * NEVER place any OAuth Client Secret in frontend code or Android APK!
 */
export const GOOGLE_OAUTH_CONFIG = {
  /** Android OAuth 2.0 Client ID (bound to com.sungroup.ridereportnotes + SHA-1) */
  androidClientId: '182926987961-p28rndtdo6lj51ihb100f14b8p3927tp.apps.googleusercontent.com',
  androidPackageName: 'com.sungroup.ridereportnotes',
  androidDebugSha1: '8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6',
  androidRedirectUri:
    'com.googleusercontent.apps.182926987961-p28rndtdo6lj51ihb100f14b8p3927tp:/oauth2redirect',

  /** Web Application OAuth 2.0 Client ID (existing Web/PWA client — preserved untouched) */
  webClientId: '182926987961-a4md0olp6mi0ulmttse4uhnhop4sikq9.apps.googleusercontent.com',

  /** Minimal least-privilege OAuth scopes */
  scopes: [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
  ] as const,
} as const;

export function getPlatformOAuthClientId(): string {
  return isNativeAndroid()
    ? GOOGLE_OAUTH_CONFIG.androidClientId
    : GOOGLE_OAUTH_CONFIG.webClientId;
}

export function buildAndroidReversedRedirectUri(clientId: string): string {
  const prefix = clientId.replace(/\.apps\.googleusercontent\.com$/i, '').trim();
  return `com.googleusercontent.apps.${prefix}:/oauth2redirect`;
}

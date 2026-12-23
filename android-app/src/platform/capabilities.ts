import { isNativeAndroid } from '../native/plugins';

export type PlatformKind = 'android-native' | 'ios-web' | 'mobile-web' | 'desktop-web';

export interface PlatformCapabilities {
  kind: PlatformKind;
  isNativeAndroid: boolean;
  isIosWeb: boolean;
  isDesktopWeb: boolean;
  isMobileWeb: boolean;
  /** True on Android APK, iOS Safari Web, and mobile touch browsers; strictly FALSE on Desktop Web */
  supportsCameraCapture: boolean;
  /** True on Desktop browsers supporting File System Access API (showDirectoryPicker) */
  supportsDirectoryPicker: boolean;
  /** True on Desktop Web where drag-and-drop file upload enhances workflow */
  supportsDragAndDrop: boolean;
  /** True when native Android or Web Speech API is available */
  supportsSpeechInput: boolean;
  /** True when device uses coarse touch pointer as primary input */
  isTouchPrimary: boolean;
  /** Human-readable label for diagnostics & settings */
  platformLabel: string;
}

function detectIosSafariOrWeb(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isClassicIos = /iPad|iPhone|iPod/.test(ua);
  // Modern iPadOS reports MacIntel with multi-touch (>1 touch points)
  const isIpadOs =
    navigator.platform === 'MacIntel' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  return isClassicIos || isIpadOs;
}

function detectTouchPrimary(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const noHover =
    typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
  const touchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  return (coarsePointer && noHover) || (coarsePointer && touchPoints > 0);
}

function detectMobileWebViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const touchPrimary = detectTouchPrimary();
  const smallScreen = Math.min(window.innerWidth || 1024, window.screen?.width || 1024) <= 900;
  const mobileUa = typeof navigator !== 'undefined' && /Android|Mobile/i.test(navigator.userAgent || '');
  return touchPrimary && (smallScreen || mobileUa);
}

/**
 * Feature-detection-first platform capability resolver.
 * Never invokes Android Native Plugins on Web/iOS, and never shows Camera buttons on Desktop Web.
 */
export function getPlatformCapabilities(): PlatformCapabilities {
  const nativeAndroid = isNativeAndroid();
  if (nativeAndroid) {
    return {
      kind: 'android-native',
      isNativeAndroid: true,
      isIosWeb: false,
      isDesktopWeb: false,
      isMobileWeb: false,
      supportsCameraCapture: true,
      supportsDirectoryPicker: false,
      supportsDragAndDrop: false,
      supportsSpeechInput: true,
      isTouchPrimary: true,
      platformLabel: 'Android APK (Native SQLite)',
    };
  }

  const iosWeb = detectIosSafariOrWeb();
  const touchPrimary = detectTouchPrimary();
  const mobileWeb = !iosWeb && detectMobileWebViewport();
  const desktopWeb = !iosWeb && !mobileWeb;

  const hasDirectoryPicker =
    desktopWeb &&
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';

  const hasWebSpeech =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  const kind: PlatformKind = iosWeb
    ? 'ios-web'
    : mobileWeb
    ? 'mobile-web'
    : 'desktop-web';

  const platformLabel = iosWeb
    ? 'iOS Safari Web (iPhone / iPad)'
    : mobileWeb
    ? 'Mobile Web'
    : 'Desktop Web (Windows / macOS)';

  return {
    kind,
    isNativeAndroid: false,
    isIosWeb: iosWeb,
    isDesktopWeb: desktopWeb,
    isMobileWeb: mobileWeb,
    supportsCameraCapture: iosWeb || mobileWeb,
    supportsDirectoryPicker: hasDirectoryPicker,
    supportsDragAndDrop: desktopWeb,
    supportsSpeechInput: hasWebSpeech,
    isTouchPrimary: touchPrimary || iosWeb,
    platformLabel,
  };
}

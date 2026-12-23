import { RideAppUpdate, isNativeAndroid } from '../native/plugins';
import { APP_VERSION } from '../utils/fileUtils';

export const TRUSTED_GITHUB_OWNER = 'sonkanyki27032002-max';
export const TRUSTED_GITHUB_REPO = 'ride-report-notes';
export const GITHUB_RELEASES_API_URL = `https://api.github.com/repos/${TRUSTED_GITHUB_OWNER}/${TRUSTED_GITHUB_REPO}/releases?per_page=20`;
export const TRUSTED_APK_URL_PREFIX = `https://github.com/${TRUSTED_GITHUB_OWNER}/${TRUSTED_GITHUB_REPO}/releases/download/`;

export interface GitHubReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
  digest?: string | null;
}

export interface GitHubReleaseEntry {
  tag_name: string;
  name: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

export interface ParsedAndroidReleaseCandidate {
  tagName: string;
  versionName: string;
  releaseTitle: string;
  publishedAt: string | null;
  releaseNotes: string;
  releaseUrl: string;
  apkName: string;
  apkSizeBytes: number;
  apkDownloadUrl: string;
  inlineSha256: string | null;
  sha256AssetUrl: string | null;
}

export interface AndroidUpdateCheckResult {
  supported: boolean;
  checkedAt: string;
  hasUpdate: boolean;
  currentVersion: string;
  currentVersionCode: number;
  signingCertSha1: string;
  latestRelease: ParsedAndroidReleaseCandidate | null;
  expectedSha256: string | null;
  message: string;
  error?: string;
}

export interface AndroidApkDownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: string;
}

export function isTrustedGitHubApkDownloadUrl(url: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith(TRUSTED_APK_URL_PREFIX) &&
    trimmed.toLowerCase().endsWith('.apk')
  );
}

export function parseSemVerTuple(raw: string): [number, number, number] {
  const m = String(raw || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemVer(a: string, b: string): number {
  const va = parseSemVerTuple(a);
  const vb = parseSemVerTuple(b);
  for (let i = 0; i < 3; i++) {
    if (va[i] !== vb[i]) return va[i] > vb[i] ? 1 : -1;
  }
  return 0;
}

export function extractSha256Hex(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^sha256:/i, '').trim();
  const match = cleaned.match(/\b([a-fA-F0-9]{64})\b/);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Pure filter over GitHub Releases API results.
 * CRITICAL RULE:
 *  - Ignores draft & prerelease entries.
 *  - Ignores releases that only contain Windows Installer (.exe/.yml) and have NO .apk asset!
 *  - Only accepts trusted official GitHub Release APK URLs from sonkanyki27032002-max/ride-report-notes.
 *  - Returns the highest SemVer official Android APK release (never triggers false Android update from Windows-only releases).
 */
export function selectLatestOfficialAndroidRelease(
  releases: GitHubReleaseEntry[]
): ParsedAndroidReleaseCandidate | null {
  if (!Array.isArray(releases)) return null;

  const candidates: ParsedAndroidReleaseCandidate[] = [];

  for (const rel of releases) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const assets = Array.isArray(rel.assets) ? rel.assets : [];

    // Find trusted Android APK asset — skip Windows-only releases completely!
    const apkAsset = assets.find(
      (a) =>
        a &&
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.apk') &&
        isTrustedGitHubApkDownloadUrl(a.browser_download_url)
    );
    if (!apkAsset) continue;

    // Parse SemVer from tag_name first (supports "android-v2.6.0", "v2.6.0"), fallback to APK filename
    const tagTuple = parseSemVerTuple(rel.tag_name);
    const versionSource =
      tagTuple[0] > 0 || tagTuple[1] > 0 || tagTuple[2] > 0 ? rel.tag_name : apkAsset.name;
    const verTuple = parseSemVerTuple(versionSource);
    if (verTuple[0] === 0 && verTuple[1] === 0 && verTuple[2] === 0) continue;
    const versionName = `${verTuple[0]}.${verTuple[1]}.${verTuple[2]}`;

    const inlineSha256 = extractSha256Hex(apkAsset.digest || null);
    const shaAsset = assets.find(
      (a) =>
        a &&
        typeof a.name === 'string' &&
        (a.name.toLowerCase() === `${apkAsset.name.toLowerCase()}.sha256` ||
          a.name.toLowerCase().endsWith('.apk.sha256') ||
          a.name.toLowerCase().includes('sha256')) &&
        a.browser_download_url.startsWith(TRUSTED_APK_URL_PREFIX)
    );

    candidates.push({
      tagName: rel.tag_name,
      versionName,
      releaseTitle: rel.name || `Ride Report Notes Android v${versionName}`,
      publishedAt: rel.published_at || null,
      releaseNotes: (rel.body || '').trim(),
      releaseUrl:
        rel.html_url ||
        `https://github.com/${TRUSTED_GITHUB_OWNER}/${TRUSTED_GITHUB_REPO}/releases/tag/${encodeURIComponent(
          rel.tag_name
        )}`,
      apkName: apkAsset.name,
      apkSizeBytes: Number(apkAsset.size || 0),
      apkDownloadUrl: apkAsset.browser_download_url,
      inlineSha256,
      sha256AssetUrl: shaAsset ? shaAsset.browser_download_url : null,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => compareSemVer(b.versionName, a.versionName));
  return candidates[0];
}

export async function checkAndroidApkUpdate(): Promise<AndroidUpdateCheckResult> {
  const checkedAt = new Date().toISOString();
  let currentVersion = APP_VERSION;
  let currentVersionCode = 0;
  let signingCertSha1 = '';

  if (isNativeAndroid()) {
    try {
      const info = await RideAppUpdate.getInstalledAppInfo();
      currentVersion = info.versionName || APP_VERSION;
      currentVersionCode = Number(info.versionCode || 0);
      signingCertSha1 = info.signingCertSha1 || '';
    } catch {
      // keep APP_VERSION fallback
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      supported: isNativeAndroid(),
      checkedAt,
      hasUpdate: false,
      currentVersion,
      currentVersionCode,
      signingCertSha1,
      latestRelease: null,
      expectedSha256: null,
      message: 'Thiết bị đang ngoại tuyến (Offline). Không thể kiểm tra cập nhật GitHub.',
      error: 'OFFLINE',
    };
  }

  try {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 15_000);
    let res: Response;
    try {
      res = await fetch(GITHUB_RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
    } finally {
      globalThis.clearTimeout(timer);
    }

    if (!res.ok) {
      throw new Error(`GitHub Releases API trả về lỗi HTTP ${res.status}`);
    }

    const releases = (await res.json()) as GitHubReleaseEntry[];
    const latest = selectLatestOfficialAndroidRelease(releases);

    if (!latest) {
      return {
        supported: isNativeAndroid(),
        checkedAt,
        hasUpdate: false,
        currentVersion,
        currentVersionCode,
        signingCertSha1,
        latestRelease: null,
        expectedSha256: null,
        message: 'Bạn đang sử dụng phiên bản Android mới nhất (chưa có bản APK mới hơn trên GitHub).',
      };
    }

    const isNewer = compareSemVer(latest.versionName, currentVersion) > 0;
    let expectedSha256 = latest.inlineSha256;

    // If GitHub Release API didn't include asset.digest, fetch the accompanying .sha256 checksum asset
    if (!expectedSha256 && latest.sha256AssetUrl) {
      try {
        const shaRes = await fetch(latest.sha256AssetUrl);
        if (shaRes.ok) {
          expectedSha256 = extractSha256Hex(await shaRes.text());
        }
      } catch {
        // handled below if still missing
      }
    }

    // Fallback: parse SHA-256 explicitly listed inside official release notes if asset digest unavailable
    if (!expectedSha256 && latest.releaseNotes) {
      const m = latest.releaseNotes.match(/SHA-256[^a-fA-F0-9]*([a-fA-F0-9]{64})/i);
      if (m) expectedSha256 = m[1].toLowerCase();
    }

    return {
      supported: isNativeAndroid(),
      checkedAt,
      hasUpdate: isNewer,
      currentVersion,
      currentVersionCode,
      signingCertSha1,
      latestRelease: latest,
      expectedSha256,
      message: isNewer
        ? `Đã có phiên bản Android mới v${latest.versionName} trên GitHub Releases.`
        : `Bạn đang sử dụng phiên bản Android mới nhất (v${currentVersion}).`,
    };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : 'Không thể kết nối GitHub Releases để kiểm tra cập nhật.';
    return {
      supported: isNativeAndroid(),
      checkedAt,
      hasUpdate: false,
      currentVersion,
      currentVersionCode,
      signingCertSha1,
      latestRelease: null,
      expectedSha256: null,
      message: msg,
      error: msg,
    };
  }
}

export async function downloadAndVerifyAndroidApk(opts: {
  downloadUrl: string;
  expectedSha256: string;
  onProgress?: (p: AndroidApkDownloadProgress) => void;
}) {
  if (!isNativeAndroid()) {
    throw new Error('Cập nhật APK chỉ khả dụng trên ứng dụng Android.');
  }
  let removeHandle: (() => Promise<void>) | null = null;
  if (opts.onProgress) {
    const handle = await RideAppUpdate.addListener('apk-download-progress', (ev) => {
      opts.onProgress!({
        percent: Number(ev.percent || 0),
        downloadedBytes: Number(ev.downloadedBytes || 0),
        totalBytes: Number(ev.totalBytes || 0),
        stage: String(ev.stage || 'Đang tải APK...'),
      });
    });
    removeHandle = handle.remove;
  }
  try {
    return await RideAppUpdate.downloadAndVerifyApk({
      downloadUrl: opts.downloadUrl,
      expectedSha256: opts.expectedSha256,
    });
  } finally {
    if (removeHandle) {
      await removeHandle().catch(() => {});
    }
  }
}

export async function openVerifiedAndroidApkInstaller(apkPath: string) {
  if (!isNativeAndroid()) {
    throw new Error('Cài đặt APK chỉ khả dụng trên thiết bị Android.');
  }
  return RideAppUpdate.openPackageInstaller({ apkPath });
}

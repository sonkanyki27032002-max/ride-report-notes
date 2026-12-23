package com.sungroup.ridereportnotes.update;

import java.io.File;
import java.io.FileInputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure Java verification utilities for Android APK GitHub Auto Update.
 * Enforces strict source trust, SHA-256 integrity, Package Name match,
 * anti-downgrade versionCode check, and signing certificate match before
 * launching Android's system Package Installer.
 */
public final class AndroidUpdateVerifier {

    public static final String TRUSTED_GITHUB_OWNER = "sonkanyki27032002-max";
    public static final String TRUSTED_GITHUB_REPO = "ride-report-notes";
    public static final String TRUSTED_RELEASE_PREFIX =
            "https://github.com/" + TRUSTED_GITHUB_OWNER + "/" + TRUSTED_GITHUB_REPO + "/releases/download/";

    private static final Pattern SEMVER_PATTERN = Pattern.compile("(\\d+)\\.(\\d+)\\.(\\d+)");
    private static final Pattern SHA256_HEX_PATTERN = Pattern.compile("\\b([a-fA-F0-9]{64})\\b");

    private AndroidUpdateVerifier() {
    }

    /**
     * Validates that the initial APK download URL strictly originates from the official
     * GitHub Releases of sonkanyki27032002-max/ride-report-notes over HTTPS.
     */
    public static boolean isTrustedGitHubApkUrl(String url) {
        if (url == null) return false;
        String trimmed = url.trim();
        if (!trimmed.startsWith(TRUSTED_RELEASE_PREFIX)) {
            return false;
        }
        String lower = trimmed.toLowerCase(Locale.US);
        if (!lower.endsWith(".apk")) {
            return false;
        }
        try {
            URI uri = URI.create(trimmed);
            return "https".equalsIgnoreCase(uri.getScheme())
                    && "github.com".equalsIgnoreCase(uri.getHost());
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Validates HTTPS redirect hops during GitHub Release binary download.
     * GitHub redirects /releases/download/ to official GitHub CDN hosts over HTTPS.
     */
    public static boolean isTrustedGitHubRedirectUrl(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(url.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost();
            if (host == null) return false;
            String h = host.toLowerCase(Locale.US);
            return h.equals("github.com")
                    || h.equals("objects.githubusercontent.com")
                    || h.equals("release-assets.githubusercontent.com")
                    || h.equals("github-releases.githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Extracts 64-char lowercase hex SHA-256 from either GitHub's "sha256:<hex>" digest
     * or a standard ".sha256" checksum file body.
     */
    public static String parseSha256(String raw) {
        if (raw == null || raw.trim().isEmpty()) return null;
        String cleaned = raw.trim();
        if (cleaned.toLowerCase(Locale.US).startsWith("sha256:")) {
            cleaned = cleaned.substring("sha256:".length()).trim();
        }
        Matcher m = SHA256_HEX_PATTERN.matcher(cleaned);
        if (m.find()) {
            return m.group(1).toLowerCase(Locale.US);
        }
        return null;
    }

    public static int[] parseSemVer(String raw) {
        if (raw == null) return new int[]{0, 0, 0};
        Matcher m = SEMVER_PATTERN.matcher(raw);
        if (!m.find()) return new int[]{0, 0, 0};
        return new int[]{
                Integer.parseInt(m.group(1)),
                Integer.parseInt(m.group(2)),
                Integer.parseInt(m.group(3))
        };
    }

    public static int compareSemVer(String a, String b) {
        int[] va = parseSemVer(a);
        int[] vb = parseSemVer(b);
        for (int i = 0; i < 3; i++) {
            if (va[i] != vb[i]) {
                return Integer.compare(va[i], vb[i]);
            }
        }
        return 0;
    }

    public static String sha256File(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = fis.read(buf)) > 0) {
                md.update(buf, 0, n);
            }
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    public static String verifyDownloadedApkMetadata(
            String installedPackageName,
            String archivePackageName,
            long installedVersionCode,
            long archiveVersionCode,
            String installedCertSha256,
            String archiveCertSha256
    ) {
        if (archivePackageName == null || !archivePackageName.equals(installedPackageName)) {
            return "Tên gói APK không khớp (" + archivePackageName + " != " + installedPackageName + "). Đã hủy cài đặt để bảo vệ ứng dụng.";
        }
        if (archiveVersionCode <= installedVersionCode) {
            return "Phiên bản APK tải về (versionCode " + archiveVersionCode
                    + ") không mới hơn phiên bản đang cài (versionCode " + installedVersionCode
                    + "). Không cho phép hạ cấp tự động.";
        }
        if (installedCertSha256 == null || installedCertSha256.isEmpty()
                || archiveCertSha256 == null || archiveCertSha256.isEmpty()
                || !installedCertSha256.equalsIgnoreCase(archiveCertSha256)) {
            return "Chứng chỉ ký (Signing Certificate) của bản APK mới không khớp với bản đang cài trên máy! "
                    + "Cài đè sẽ thất bại hoặc yêu cầu gỡ ứng dụng. Hãy sao lưu dữ liệu trước khi nâng cấp chứng chỉ mới.";
        }
        return null;
    }
}

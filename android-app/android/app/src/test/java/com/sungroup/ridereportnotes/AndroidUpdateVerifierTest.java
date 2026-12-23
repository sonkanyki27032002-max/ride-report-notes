package com.sungroup.ridereportnotes;

import com.sungroup.ridereportnotes.update.AndroidUpdateVerifier;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class AndroidUpdateVerifierTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void testTrustedGitHubUrlsAndRedirects() {
        assertTrue(AndroidUpdateVerifier.isTrustedGitHubApkUrl(
                "https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/android-v2.6.0/RideReportNotes-v2.6.0-android.apk"
        ));
        // Reject HTTP, untrusted repos, and Windows .exe assets
        assertFalse(AndroidUpdateVerifier.isTrustedGitHubApkUrl(
                "http://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/android-v2.6.0/app.apk"
        ));
        assertFalse(AndroidUpdateVerifier.isTrustedGitHubApkUrl(
                "https://github.com/evil-attacker/ride-report-notes/releases/download/v9.9.9/evil.apk"
        ));
        assertFalse(AndroidUpdateVerifier.isTrustedGitHubApkUrl(
                "https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/v2.5.2/RideReportNotes-Setup-2.5.2.exe"
        ));

        // Official GitHub Release asset CDN redirects over HTTPS
        assertTrue(AndroidUpdateVerifier.isTrustedGitHubRedirectUrl(
                "https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345"
        ));
        assertTrue(AndroidUpdateVerifier.isTrustedGitHubRedirectUrl(
                "https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/12345"
        ));
        assertFalse(AndroidUpdateVerifier.isTrustedGitHubRedirectUrl(
                "https://evil-cdn.example.com/payload.apk"
        ));
    }

    @Test
    public void testSemVerAndSha256Parsing() throws Exception {
        assertTrue(AndroidUpdateVerifier.compareSemVer("android-v2.6.0", "2.3.0") > 0);
        assertEquals(0, AndroidUpdateVerifier.compareSemVer("android-v2.6.0", "v2.6.0"));
        assertTrue(AndroidUpdateVerifier.compareSemVer("2.3.0", "android-v2.6.0") < 0);

        String hash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        assertEquals(hash, AndroidUpdateVerifier.parseSha256("sha256:" + hash.toUpperCase()));
        assertEquals(hash, AndroidUpdateVerifier.parseSha256(hash + "  RideReportNotes-v2.6.0-android.apk\n"));
        assertNull(AndroidUpdateVerifier.parseSha256("not-a-valid-hash"));

        File sample = tmp.newFile("sample.apk");
        try (FileOutputStream fos = new FileOutputStream(sample)) {
            fos.write("ride-report-notes-apk-bytes".getBytes(StandardCharsets.UTF_8));
        }
        String computed = AndroidUpdateVerifier.sha256File(sample);
        assertNotNull(computed);
        assertEquals(64, computed.length());
    }

    @Test
    public void testApkMetadataSecurityChecks() {
        String pkg = "com.sungroup.ridereportnotes";
        String certA = "368c28d1344f77a9c427b61d031f825d5d6ca7437c252ff55b321f0110f4f8c4";
        String certB = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        // Valid in-place upgrade
        assertNull(AndroidUpdateVerifier.verifyDownloadedApkMetadata(pkg, pkg, 20300, 20600, certA, certA));

        // Reject wrong package name
        String pkgErr = AndroidUpdateVerifier.verifyDownloadedApkMetadata(pkg, "com.other.app", 20300, 20600, certA, certA);
        assertNotNull(pkgErr);
        assertTrue(pkgErr.contains("Tên gói APK không khớp"));

        // Reject downgrade or equal versionCode
        String downgradeErr = AndroidUpdateVerifier.verifyDownloadedApkMetadata(pkg, pkg, 20600, 20600, certA, certA);
        assertNotNull(downgradeErr);
        assertTrue(downgradeErr.contains("hạ cấp"));

        // Reject signing certificate mismatch (would fail in-place install or require uninstall!)
        String certErr = AndroidUpdateVerifier.verifyDownloadedApkMetadata(pkg, pkg, 20300, 20600, certA, certB);
        assertNotNull(certErr);
        assertTrue(certErr.contains("Chứng chỉ ký"));
    }
}

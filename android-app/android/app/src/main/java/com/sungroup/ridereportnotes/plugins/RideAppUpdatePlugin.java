package com.sungroup.ridereportnotes.plugins;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.sungroup.ridereportnotes.BuildConfig;
import com.sungroup.ridereportnotes.update.AndroidUpdateVerifier;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Capacitor Plugin for verified GitHub Releases APK Auto Update on Android.
 *
 * Security Guarantees:
 * - Downloads ONLY from official GitHub Releases of sonkanyki27032002-max/ride-report-notes (HTTPS)
 * - ZERO GitHub tokens embedded
 * - Verifies SHA-256 digest before accepting downloaded APK
 * - Verifies Package Name (com.sungroup.ridereportnotes), versionCode > installed, AND signing certificate match
 * - Launches Android's system Package Installer for explicit user confirmation (NEVER silent install)
 * - Preserves 100% of local SQLite database, photos, unclassified photos, and backups during in-place upgrade
 */
@CapacitorPlugin(name = "RideAppUpdate")
public class RideAppUpdatePlugin extends Plugin {

    private final ExecutorService executor = Executors.newCachedThreadPool();

    @PluginMethod
    public void getInstalledAppInfo(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            PackageInfo info = getInstalledPackageInfo(pm, pkg);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : BuildConfig.VERSION_CODE;
            boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                    || pm.canRequestPackageInstalls();

            JSObject ret = new JSObject();
            ret.put("packageName", pkg);
            ret.put("versionName", info.versionName != null ? info.versionName : BuildConfig.VERSION_NAME);
            ret.put("versionCode", versionCode);
            ret.put("signingCertSha1", extractCertDigest(info, "SHA-1", true));
            ret.put("signingCertSha256", extractCertDigest(info, "SHA-256", false));
            ret.put("canRequestPackageInstalls", canInstall);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Không thể đọc thông tin phiên bản ứng dụng: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void downloadAndVerifyApk(PluginCall call) {
        String downloadUrl = call.getString("downloadUrl", "").trim();
        String expectedShaRaw = call.getString("expectedSha256", "").trim();

        if (!AndroidUpdateVerifier.isTrustedGitHubApkUrl(downloadUrl)) {
            call.reject("Nguồn tải APK không thuộc GitHub Release chính thức của Ride Report Notes.");
            return;
        }
        String expectedSha256 = AndroidUpdateVerifier.parseSha256(expectedShaRaw);
        if (expectedSha256 == null) {
            call.reject("Thiếu mã kiểm tra toàn vẹn SHA-256 của gói APK. Đã từ chối tải để đảm bảo an toàn.");
            return;
        }

        executor.execute(() -> {
            File updateDir = new File(getContext().getCacheDir(), "apk_updates");
            //noinspection ResultOfMethodCallIgnored
            updateDir.mkdirs();
            cleanupOldApks(updateDir);

            File tempFile = new File(updateDir, "RideReportNotes-update-" + System.currentTimeMillis() + ".apk.part");
            File verifiedFile = new File(updateDir, "RideReportNotes-verified-update.apk");

            try {
                downloadWithTrustedRedirects(downloadUrl, tempFile);

                // 1. Verify SHA-256
                emitProgress(96, tempFile.length(), tempFile.length(), "Đang xác minh SHA-256...");
                String actualSha256 = AndroidUpdateVerifier.sha256File(tempFile);
                if (!expectedSha256.equalsIgnoreCase(actualSha256)) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    call.reject("Lỗi toàn vẹn gói cài đặt: SHA-256 không khớp! Đã tự động xóa tệp tải về.");
                    return;
                }

                // 2. Verify Package Name, versionCode (anti-downgrade), and Signing Certificate match
                emitProgress(98, tempFile.length(), tempFile.length(), "Đang kiểm tra chứng chỉ ký & versionCode...");
                PackageManager pm = getContext().getPackageManager();
                String installedPkg = getContext().getPackageName();
                PackageInfo installedInfo = getInstalledPackageInfo(pm, installedPkg);
                long installedVersionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? installedInfo.getLongVersionCode()
                        : BuildConfig.VERSION_CODE;
                String installedCertSha256 = extractCertDigest(installedInfo, "SHA-256", false);

                PackageInfo archiveInfo = getArchivePackageInfo(pm, tempFile.getAbsolutePath());
                if (archiveInfo == null) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    call.reject("Tệp APK tải về bị hỏng hoặc không thể đọc cấu trúc gói Android.");
                    return;
                }

                long archiveVersionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? archiveInfo.getLongVersionCode()
                        : archiveInfo.versionCode;
                String archiveCertSha256 = extractCertDigest(archiveInfo, "SHA-256", false);

                String verifyError = AndroidUpdateVerifier.verifyDownloadedApkMetadata(
                        installedPkg,
                        archiveInfo.packageName,
                        installedVersionCode,
                        archiveVersionCode,
                        installedCertSha256,
                        archiveCertSha256
                );
                if (verifyError != null) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    call.reject(verifyError);
                    return;
                }

                if (verifiedFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    verifiedFile.delete();
                }
                if (!tempFile.renameTo(verifiedFile)) {
                    throw new IOException("Không thể hoàn tất tệp APK đã xác minh.");
                }

                emitProgress(100, verifiedFile.length(), verifiedFile.length(), "Xác minh hoàn tất — Sẵn sàng cài đặt");

                boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                        || pm.canRequestPackageInstalls();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("apkPath", verifiedFile.getAbsolutePath());
                ret.put("sizeBytes", verifiedFile.length());
                ret.put("sha256", actualSha256);
                ret.put("packageName", archiveInfo.packageName);
                ret.put("versionName", archiveInfo.versionName != null ? archiveInfo.versionName : "");
                ret.put("versionCode", archiveVersionCode);
                ret.put("signingCertSha256", archiveCertSha256);
                ret.put("canRequestPackageInstalls", canInstall);
                call.resolve(ret);
            } catch (Exception e) {
                if (tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }
                call.reject("Tải hoặc xác minh bản cập nhật thất bại: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void openPackageInstaller(PluginCall call) {
        String apkPath = call.getString("apkPath", "").trim();
        try {
            File updateDir = new File(getContext().getCacheDir(), "apk_updates").getCanonicalFile();
            File apkFile = new File(apkPath).getCanonicalFile();
            if (!apkFile.getPath().startsWith(updateDir.getPath() + File.separator) || !apkFile.exists()) {
                call.reject("Tệp APK đã xác minh không tồn tại hoặc nằm ngoài vùng cập nhật an toàn.");
                return;
            }

            PackageManager pm = getContext().getPackageManager();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !pm.canRequestPackageInstalls()) {
                Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(permIntent);
                JSObject ret = new JSObject();
                ret.put("launchedInstaller", false);
                ret.put("needsUnknownSourcesPermission", true);
                call.resolve(ret);
                return;
            }

            Uri contentUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(installIntent);

            JSObject ret = new JSObject();
            ret.put("launchedInstaller", true);
            ret.put("needsUnknownSourcesPermission", false);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Không thể mở trình cài đặt gói Android: " + e.getMessage(), e);
        }
    }

    private void downloadWithTrustedRedirects(String initialUrl, File outFile) throws IOException {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;
        for (int hop = 0; hop < 6; hop++) {
            if (hop == 0) {
                if (!AndroidUpdateVerifier.isTrustedGitHubApkUrl(currentUrl)) {
                    throw new IOException("URL tải APK không hợp lệ.");
                }
            } else if (!AndroidUpdateVerifier.isTrustedGitHubRedirectUrl(currentUrl)) {
                throw new IOException("Chuyển hướng tải APK đến tên miền không tin cậy.");
            }
            conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "RideReportNotes-Android/" + BuildConfig.VERSION_NAME);
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("GitHub không trả về địa chỉ tải tệp.");
                }
                currentUrl = loc;
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("GitHub trả về mã lỗi HTTP " + code);
            }
            break;
        }
        if (conn == null) {
            throw new IOException("Không thể kết nối máy chủ tải bản cập nhật.");
        }

        long totalBytes = conn.getContentLengthLong();
        long downloaded = 0;
        int lastEmittedPct = -1;

        try (InputStream is = conn.getInputStream();
             FileOutputStream fos = new FileOutputStream(outFile)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = is.read(buf)) > 0) {
                fos.write(buf, 0, n);
                downloaded += n;
                int pct = totalBytes > 0 ? Math.min(95, (int) ((downloaded * 95L) / totalBytes)) : 50;
                if (pct != lastEmittedPct) {
                    lastEmittedPct = pct;
                    emitProgress(pct, downloaded, totalBytes, "Đang tải gói APK từ GitHub...");
                }
            }
            fos.flush();
            fos.getFD().sync();
        } finally {
            conn.disconnect();
        }
    }

    private void emitProgress(int percent, long downloadedBytes, long totalBytes, String stage) {
        JSObject ev = new JSObject();
        ev.put("percent", percent);
        ev.put("downloadedBytes", downloadedBytes);
        ev.put("totalBytes", totalBytes);
        ev.put("stage", stage);
        notifyListeners("apk-download-progress", ev);
    }

    private void cleanupOldApks(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && f.getName().endsWith(".part")) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    @SuppressWarnings("deprecation")
    private PackageInfo getInstalledPackageInfo(PackageManager pm, String pkg) throws PackageManager.NameNotFoundException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
        }
        return pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
    }

    @SuppressWarnings("deprecation")
    private PackageInfo getArchivePackageInfo(PackageManager pm, String apkPath) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNING_CERTIFICATES);
        }
        return pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNATURES);
    }

    @SuppressWarnings("deprecation")
    private String extractCertDigest(PackageInfo info, String algo, boolean colons) {
        try {
            Signature[] sigs;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                sigs = info.signingInfo != null ? info.signingInfo.getApkContentsSigners() : null;
            } else {
                sigs = info.signatures;
            }
            if (sigs == null || sigs.length == 0) return "";
            MessageDigest md = MessageDigest.getInstance(algo);
            byte[] digest = md.digest(sigs[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) {
                if (colons && i > 0) sb.append(':');
                sb.append(String.format(Locale.US, colons ? "%02X" : "%02x", digest[i] & 0xff));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}

package com.sungroup.ridereportnotes.plugins;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.sungroup.ridereportnotes.storage.PhotoFileStore;
import com.sungroup.ridereportnotes.storage.RideDatabaseHelper;
import com.sungroup.ridereportnotes.storage.ZipSecurityUtils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Native Android ZIP Backup & Verified Restore, Storage Access Framework (SAF),
 * MediaStore Downloads, Android Share Sheet, and Legacy Web App Data Migration plugin.
 */
@CapacitorPlugin(name = "RideBackup")
public class RideBackupPlugin extends Plugin {

    public static final String BACKUP_FORMAT_VERSION = "3.0-android-sqlite";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private PhotoFileStore fileStore;

    // Pending SAF write payload
    private File pendingSafSourceFile;
    private byte[] pendingSafBytes;
    private String pendingSafFileName;

    @Override
    public void load() {
        fileStore = new PhotoFileStore(getContext());
    }

    private RideDatabaseHelper db() {
        return RideDatabaseHelper.getInstance(getContext());
    }

    private File getBackupWorkDir() {
        File dir = new File(getContext().getCacheDir(), "backups");
        if (!dir.exists()) //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        return dir;
    }

    private File getSafetyBackupDir() {
        File dir = new File(getContext().getFilesDir(), "safety_backups");
        if (!dir.exists()) //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        return dir;
    }

    /**
     * Creates a consistent, verified v3 Backup ZIP containing:
     * - database.sqlite (WAL-checkpointed clean SQLite snapshot)
     * - data.json (portable JSON snapshot of all tables including UNCLASSIFIED photos metadata)
     * - photos/* & thumbs/* (all classified & unclassified photos)
     * - manifest.json (backup format version, counts, per-file SHA-256 checksums)
     */
    @PluginMethod
    public void createFullBackupZip(PluginCall call) {
        executor.execute(() -> {
            try {
                JSObject result = buildFullBackupZipInternal(getBackupWorkDir(), null);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Tạo file sao lưu ZIP thất bại: " + e.getMessage(), e);
            }
        });
    }

    private JSObject buildFullBackupZipInternal(File targetDir, String explicitFileName) throws Exception {
        fileStore.ensureEnoughFreeSpace(20L * 1024L * 1024L);
        RideDatabaseHelper helper = db();
        String integrity = helper.runIntegrityCheck();
        if (!"ok".equalsIgnoreCase(integrity)) {
            throw new IOException("SQLite không vượt qua kiểm tra toàn vẹn: " + integrity);
        }

        // Flush WAL into main SQLite file so snapshot is 100% consistent
        helper.checkpointWal();

        JSONObject snapshot = helper.exportPortableJsonSnapshot();
        JSONArray reports = snapshot.getJSONArray("reports");
        JSONArray areas = snapshot.getJSONArray("areas");
        JSONArray findings = snapshot.getJSONArray("findings");
        JSONArray photos = snapshot.getJSONArray("photos");

        int unclassifiedCount = 0;
        for (int i = 0; i < photos.length(); i++) {
            if ("UNCLASSIFIED".equals(photos.getJSONObject(i).optString("status"))) {
                unclassifiedCount++;
            }
        }

        String dateStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        String fileName = (explicitFileName != null && !explicitFileName.isEmpty())
                ? explicitFileName
                : "RideReport_Backup_" + dateStr + ".zip";

        File outZip = new File(targetDir, fileName);
        File tmpZip = new File(targetDir, fileName + ".tmp." + System.nanoTime());

        JSONObject checksums = new JSONObject();

        try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(tmpZip)))) {
            // 1. Add SQLite DB file
            File dbFile = helper.getDatabaseFile();
            if (dbFile.exists()) {
                String dbHash = addFileToZip(zos, dbFile, "database.sqlite");
                checksums.put("database.sqlite", dbHash);
            }

            // 2. Add portable data.json
            byte[] dataBytes = snapshot.toString(2).getBytes(StandardCharsets.UTF_8);
            addBytesToZip(zos, dataBytes, "data.json");
            checksums.put("data.json", ZipSecurityUtils.sha256Hex(dataBytes));

            // 3. Add all referenced photo & thumb files (both CLASSIFIED & UNCLASSIFIED!)
            Set<String> addedPaths = new HashSet<>();
            for (int i = 0; i < photos.length(); i++) {
                JSONObject p = photos.getJSONObject(i);
                String[] rels = new String[]{
                        p.optString("filePath", ""),
                        p.isNull("annotatedPath") ? "" : p.optString("annotatedPath", ""),
                        p.isNull("thumbPath") ? "" : p.optString("thumbPath", "")
                };
                for (String rel : rels) {
                    if (rel.isEmpty() || addedPaths.contains(rel)) continue;
                    File f = fileStore.resolveRelativeFile(rel);
                    if (f.exists() && f.isFile()) {
                        String hash = addFileToZip(zos, f, rel);
                        checksums.put(rel, hash);
                        addedPaths.add(rel);
                    }
                }
            }

            // 4. Add manifest.json
            JSONObject manifest = new JSONObject();
            manifest.put("backupFormatVersion", BACKUP_FORMAT_VERSION);
            manifest.put("appName", "Ride Report Notes Android");
            manifest.put("appVersion", com.sungroup.ridereportnotes.BuildConfig.VERSION_NAME);
            manifest.put("schemaVersion", RideDatabaseHelper.DATABASE_VERSION);
            manifest.put("exportedAt", snapshot.getString("exportedAt"));
            JSONObject counts = new JSONObject();
            counts.put("reports", reports.length());
            counts.put("areas", areas.length());
            counts.put("findings", findings.length());
            counts.put("photos", photos.length());
            counts.put("unclassifiedPhotos", unclassifiedCount);
            manifest.put("counts", counts);
            manifest.put("checksums", checksums);

            addBytesToZip(zos, manifest.toString(2).getBytes(StandardCharsets.UTF_8), "manifest.json");
            zos.flush();
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            tmpZip.delete();
            throw e;
        }

        if (outZip.exists()) {
            //noinspection ResultOfMethodCallIgnored
            outZip.delete();
        }
        if (!tmpZip.renameTo(outZip)) {
            ZipSecurityUtils.copyFile(tmpZip, outZip);
            //noinspection ResultOfMethodCallIgnored
            tmpZip.delete();
        }

        JSObject ret = new JSObject();
        ret.put("filePath", outZip.getAbsolutePath());
        ret.put("fileName", fileName);
        ret.put("sizeBytes", outZip.length());
        ret.put("sha256", ZipSecurityUtils.sha256Hex(outZip));
        ret.put("reportsCount", reports.length());
        ret.put("areasCount", areas.length());
        ret.put("findingsCount", findings.length());
        ret.put("photosCount", photos.length());
        ret.put("unclassifiedPhotosCount", unclassifiedCount);
        ret.put("backupVersion", BACKUP_FORMAT_VERSION);
        return ret;
    }

    // --- SAF SAVE ---
    @PluginMethod
    public void saveFileWithSAF(PluginCall call) {
        String sourceFilePath = call.getString("sourceFilePath");
        String base64Data = call.getString("base64Data");
        String fileName = call.getString("fileName", "RideReport_Export.zip");
        String mimeType = call.getString("mimeType", "application/octet-stream");

        try {
            pendingSafFileName = fileName;
            if (sourceFilePath != null && !sourceFilePath.isEmpty()) {
                pendingSafSourceFile = new File(sourceFilePath);
                pendingSafBytes = null;
            } else if (base64Data != null) {
                pendingSafSourceFile = null;
                pendingSafBytes = Base64.decode(base64Data, Base64.DEFAULT);
            } else {
                call.reject("Missing sourceFilePath or base64Data");
                return;
            }

            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_TITLE, fileName);
            startActivityForResult(call, intent, "onSafSaveResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            ret.put("cancelled", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void onSafSaveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        File srcFile = pendingSafSourceFile;
        byte[] rawBytes = pendingSafBytes;
        String fname = pendingSafFileName;
        pendingSafSourceFile = null;
        pendingSafBytes = null;

        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri targetUri = data.getData();

        executor.execute(() -> {
            try (OutputStream os = getContext().getContentResolver().openOutputStream(targetUri)) {
                if (os == null) throw new IOException("Không thể mở file đích qua SAF.");
                if (srcFile != null && srcFile.exists()) {
                    try (FileInputStream fis = new FileInputStream(srcFile)) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = fis.read(buf)) != -1) os.write(buf, 0, n);
                    }
                } else if (rawBytes != null) {
                    os.write(rawBytes);
                }
                os.flush();
                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("cancelled", false);
                ret.put("uri", targetUri.toString());
                ret.put("displayPath", queryDisplayName(targetUri, fname));
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("saved", false);
                ret.put("cancelled", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    // --- DOWNLOADS SAVE (Scoped MediaStore, ZERO storage permissions!) ---
    @PluginMethod
    public void saveFileToDownloads(PluginCall call) {
        String sourceFilePath = call.getString("sourceFilePath");
        String base64Data = call.getString("base64Data");
        String fileName = call.getString("fileName", "RideReport_Export.zip");
        String mimeType = call.getString("mimeType", "application/octet-stream");

        executor.execute(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                    cv.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/RideReportNotes");
                    cv.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) throw new IOException("Không thể tạo file trong Downloads.");
                    try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
                        if (os == null) throw new IOException("Không thể ghi vào Downloads.");
                        writePayloadToStream(sourceFilePath, base64Data, os);
                        os.flush();
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContext().getContentResolver().update(uri, done, null, null);
                } else {
                    File extDir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    File target = new File(extDir != null ? extDir : getBackupWorkDir(), fileName);
                    try (FileOutputStream fos = new FileOutputStream(target)) {
                        writePayloadToStream(sourceFilePath, base64Data, fos);
                        fos.flush();
                    }
                }
                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("displayPath", "Downloads/RideReportNotes/" + fileName);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("saved", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    // --- ANDROID SHARE SHEET ---
    @PluginMethod
    public void shareFile(PluginCall call) {
        String sourceFilePath = call.getString("sourceFilePath");
        String base64Data = call.getString("base64Data");
        String fileName = call.getString("fileName", "RideReport_Export.zip");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String title = call.getString("title", fileName);

        executor.execute(() -> {
            try {
                File shareDir = new File(getContext().getCacheDir(), "share");
                if (!shareDir.exists()) //noinspection ResultOfMethodCallIgnored
                    shareDir.mkdirs();
                File target = new File(shareDir, fileName);
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    writePayloadToStream(sourceFilePath, base64Data, fos);
                    fos.flush();
                }

                String authority = getContext().getPackageName() + ".fileprovider";
                Uri contentUri = FileProvider.getUriForFile(getContext(), authority, target);

                Intent sendIntent = new Intent(Intent.ACTION_SEND);
                sendIntent.setType(mimeType);
                sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
                sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(sendIntent, title);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);

                JSObject ret = new JSObject();
                ret.put("shared", true);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("shared", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    // --- SAF PICK BACKUP FILE ---
    @PluginMethod
    public void pickBackupFileWithSAF(PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "application/zip",
                    "application/x-zip-compressed",
                    "application/json",
                    "text/plain",
                    "application/octet-stream"
            });
            startActivityForResult(call, intent, "onPickBackupFileResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void onPickBackupFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri uri = data.getData();
        executor.execute(() -> {
            try {
                String fname = queryDisplayName(uri, "backup.zip");
                File stageDir = new File(getContext().getCacheDir(), "restore_stage");
                if (!stageDir.exists()) //noinspection ResultOfMethodCallIgnored
                    stageDir.mkdirs();
                File staged = new File(stageDir, "staged_" + System.currentTimeMillis() + "_" + sanitizeFileName(fname));
                try (InputStream is = getContext().getContentResolver().openInputStream(uri);
                     FileOutputStream fos = new FileOutputStream(staged)) {
                    if (is == null) throw new IOException("Không thể đọc file đã chọn.");
                    byte[] buf = new byte[32768];
                    int n;
                    while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
                    fos.flush();
                }
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("stagedPath", staged.getAbsolutePath());
                ret.put("fileName", fname);
                ret.put("sizeBytes", staged.length());
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    // --- INSPECT BACKUP FILE (NON-DESTRUCTIVE, VERIFIES PATH TRAVERSAL + SHA-256 + SQLITE!) ---
    @PluginMethod
    public void inspectBackupFile(PluginCall call) {
        String stagedPath = call.getString("stagedPath");
        String fileName = call.getString("fileName", "backup");
        if (stagedPath == null || stagedPath.isEmpty()) {
            call.reject("Missing stagedPath");
            return;
        }
        executor.execute(() -> {
            try {
                File staged = new File(stagedPath);
                if (!staged.exists()) {
                    call.resolve(invalidPreview(fileName, 0, "File tạm không tồn tại."));
                    return;
                }
                call.resolve(inspectStagedFileInternal(staged, fileName));
            } catch (Exception e) {
                call.resolve(invalidPreview(fileName, 0, "File sao lưu bị hỏng: " + e.getMessage()));
            }
        });
    }

    private JSObject inspectStagedFileInternal(File staged, String fileName) throws Exception {
        long size = staged.length();
        boolean isZip = isZipMagic(staged);

        if (isZip) {
            try (ZipFile zf = new ZipFile(staged)) {
                int entryCount = 0;
                long totalUncompressed = 0;
                Enumeration<? extends ZipEntry> entries = zf.entries();
                ZipEntry manifestEntry = null;
                ZipEntry dataEntry = null;
                ZipEntry sqliteEntry = null;
                ZipEntry legacyJsonEntry = null;

                while (entries.hasMoreElements()) {
                    ZipEntry entry = entries.nextElement();
                    entryCount++;
                    if (entryCount > ZipSecurityUtils.MAX_ZIP_ENTRIES) {
                        return invalidPreview(fileName, size, "File ZIP vượt quá số lượng mục cho phép.");
                    }
                    if (!ZipSecurityUtils.isSafeZipEntryName(entry.getName())) {
                        return invalidPreview(fileName, size, "Phát hiện đường dẫn nguy hiểm trong ZIP (Path Traversal): " + entry.getName());
                    }
                    long esz = entry.getSize();
                    if (esz > 0) totalUncompressed += esz;
                    if (totalUncompressed > ZipSecurityUtils.MAX_UNCOMPRESSED_BACKUP_BYTES) {
                        return invalidPreview(fileName, size, "Dung lượng giải nén vượt giới hạn an toàn (ZIP bomb protection).");
                    }

                    if ("manifest.json".equals(entry.getName())) manifestEntry = entry;
                    else if ("data.json".equals(entry.getName())) dataEntry = entry;
                    else if ("database.sqlite".equals(entry.getName())) sqliteEntry = entry;
                    else if (entry.getName().endsWith(".json") && !entry.getName().contains("Catalog_Index")) {
                        if (legacyJsonEntry == null) legacyJsonEntry = entry;
                    }
                }

                // Case A: Android v3 Verified SQLite Backup ZIP
                if (manifestEntry != null && (sqliteEntry != null || dataEntry != null)) {
                    JSONObject manifest = new JSONObject(readZipEntryText(zf, manifestEntry));
                    String formatVersion = manifest.optString("backupFormatVersion", "");
                    JSONObject checksums = manifest.optJSONObject("checksums");
                    if (formatVersion.isEmpty() || checksums == null) {
                        return invalidPreview(fileName, size, "File manifest.json thiếu phiên bản hoặc bảng checksum.");
                    }

                    // Verify EVERY file's SHA-256 checksum inside the ZIP
                    Iterator<String> keys = checksums.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        if (!ZipSecurityUtils.isSafeZipEntryName(key)) {
                            return invalidPreview(fileName, size, "Checksum chứa đường dẫn không hợp lệ: " + key);
                        }
                        ZipEntry ze = zf.getEntry(key);
                        if (ze == null) {
                            return invalidPreview(fileName, size, "File sao lưu bị thiếu thành phần: " + key);
                        }
                        String expected = checksums.getString(key);
                        String actual;
                        try (InputStream is = zf.getInputStream(ze)) {
                            actual = ZipSecurityUtils.sha256Hex(is);
                        }
                        if (!expected.equalsIgnoreCase(actual)) {
                            return invalidPreview(fileName, size, "Checksum SHA-256 không khớp (file bị hỏng): " + key);
                        }
                    }

                    // Verify SQLite DB structure & PRAGMA integrity_check on a temporary copy
                    boolean sqliteOk = true;
                    if (sqliteEntry != null) {
                        File tmpDb = new File(getContext().getCacheDir(), "verify_" + System.nanoTime() + ".db");
                        try {
                            extractZipEntryToFile(zf, sqliteEntry, tmpDb);
                            sqliteOk = verifyStagedSqliteDatabase(tmpDb);
                        } finally {
                            //noinspection ResultOfMethodCallIgnored
                            tmpDb.delete();
                        }
                    }
                    if (!sqliteOk) {
                        return invalidPreview(fileName, size, "File database.sqlite trong bản sao lưu bị hỏng hoặc sai cấu trúc bảng.");
                    }

                    JSONObject counts = manifest.optJSONObject("counts");
                    JSArray titles = new JSArray();
                    int reportsCnt = counts != null ? counts.optInt("reports", 0) : 0;
                    int areasCnt = counts != null ? counts.optInt("areas", 0) : 0;
                    int findingsCnt = counts != null ? counts.optInt("findings", 0) : 0;
                    int photosCnt = counts != null ? counts.optInt("photos", 0) : 0;
                    int unclsCnt = counts != null ? counts.optInt("unclassifiedPhotos", 0) : 0;

                    if (dataEntry != null) {
                        JSONObject dataObj = new JSONObject(readZipEntryText(zf, dataEntry));
                        JSONArray reps = dataObj.optJSONArray("reports");
                        if (reps != null) {
                            reportsCnt = reps.length();
                            for (int i = 0; i < reps.length(); i++) {
                                titles.put(reps.getJSONObject(i).optString("title", ""));
                            }
                        }
                    }

                    JSObject ok = new JSObject();
                    ok.put("valid", true);
                    ok.put("sourceType", "ANDROID_SQLITE_ZIP_V3");
                    ok.put("backupVersion", formatVersion);
                    ok.put("exportedAt", manifest.optString("exportedAt", ""));
                    ok.put("fileName", fileName);
                    ok.put("fileSizeBytes", size);
                    ok.put("reportsCount", reportsCnt);
                    ok.put("areasCount", areasCnt);
                    ok.put("findingsCount", findingsCnt);
                    ok.put("photosCount", photosCnt);
                    ok.put("unclassifiedPhotosCount", unclsCnt);
                    ok.put("checksumVerified", true);
                    ok.put("databaseIntegrityOk", true);
                    ok.put("reportTitles", titles);
                    ok.put("stagedPath", staged.getAbsolutePath());
                    return ok;
                }

                // Case B: Legacy Web Backup ZIP
                if (legacyJsonEntry != null) {
                    JSONObject legacy = new JSONObject(readZipEntryText(zf, legacyJsonEntry));
                    return buildLegacyPreview(legacy, fileName, size, "LEGACY_WEB_ZIP_V2", staged.getAbsolutePath());
                }

                return invalidPreview(fileName, size, "File ZIP không chứa dữ liệu sao lưu Ride Report Notes hợp lệ.");
            }
        } else {
            // Plain JSON backup
            String text = readFileText(staged);
            JSONObject obj = new JSONObject(text);
            String st = "rrn-report-package-v1".equals(obj.optString("schema"))
                    ? "REPORT_PACKAGE_V1"
                    : "LEGACY_WEB_JSON_V2";
            return buildLegacyPreview(obj, fileName, size, st, staged.getAbsolutePath());
        }
    }

    // --- ATOMIC VERIFIED RESTORE WITH SAFETY SNAPSHOT & AUTOMATIC ROLLBACK ---
    @PluginMethod
    public void executeVerifiedRestore(PluginCall call) {
        String stagedPath = call.getString("stagedPath");
        if (stagedPath == null || stagedPath.isEmpty()) {
            call.reject("Missing stagedPath");
            return;
        }
        executor.execute(() -> {
            File safetySnapshot = null;
            File extractDir = new File(getContext().getCacheDir(), "restore_extract_" + System.nanoTime());
            try {
                File staged = new File(stagedPath);
                JSObject check = inspectStagedFileInternal(staged, staged.getName());
                if (!Boolean.TRUE.equals(check.getBoolean("valid"))
                        || !"ANDROID_SQLITE_ZIP_V3".equals(check.getString("sourceType"))) {
                    throw new IOException(check.getString("error", "Bản sao lưu không hợp lệ."));
                }

                // 1. Create automatic safety backup of current live DB + photos BEFORE touching anything!
                String safetyName = "pre_restore_safety_" + System.currentTimeMillis() + ".zip";
                JSObject safetyInfo = buildFullBackupZipInternal(getSafetyBackupDir(), safetyName);
                safetySnapshot = new File(safetyInfo.getString("filePath"));

                // 2. Extract backup safely into temp staging dir (checking canonical path on every entry!)
                //noinspection ResultOfMethodCallIgnored
                extractDir.mkdirs();
                extractVerifiedZipSafely(staged, extractDir);

                File newDbFile = new File(extractDir, "database.sqlite");
                if (!newDbFile.exists() || !verifyStagedSqliteDatabase(newDbFile)) {
                    throw new IOException("database.sqlite không hợp lệ sau giải nén.");
                }

                // 3. Atomically swap SQLite DB & restore photos
                applyExtractedV3Backup(extractDir);

                // 4. Verify live DB integrity after restore!
                RideDatabaseHelper newHelper = RideDatabaseHelper.getInstance(getContext());
                String postCheck = newHelper.runIntegrityCheck();
                if (!"ok".equalsIgnoreCase(postCheck)) {
                    throw new IOException("Kiểm tra SQLite sau khôi phục thất bại: " + postCheck);
                }

                JSONObject health = newHelper.getStorageHealth(fileStore);
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("rolledBack", false);
                ret.put("safetyBackupPath", safetySnapshot.getAbsolutePath());
                ret.put("reportsRestored", health.getInt("reportsCount"));
                ret.put("areasRestored", health.getInt("areasCount"));
                ret.put("findingsRestored", health.getInt("findingsCount"));
                ret.put("photosRestored", health.getInt("photosCount"));
                ret.put("unclassifiedPhotosRestored", health.getInt("unclassifiedPhotosCount"));
                call.resolve(ret);
            } catch (Exception e) {
                boolean rolledBack = false;
                if (safetySnapshot != null && safetySnapshot.exists()) {
                    File rollbackDir = new File(getContext().getCacheDir(), "rollback_" + System.nanoTime());
                    try {
                        //noinspection ResultOfMethodCallIgnored
                        rollbackDir.mkdirs();
                        extractVerifiedZipSafely(safetySnapshot, rollbackDir);
                        applyExtractedV3Backup(rollbackDir);
                        rolledBack = true;
                    } catch (Exception rbErr) {
                        rbErr.printStackTrace();
                    } finally {
                        ZipSecurityUtils.deleteRecursively(rollbackDir);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("success", false);
                ret.put("error", e.getMessage());
                ret.put("rolledBack", rolledBack);
                ret.put("reportsRestored", 0);
                ret.put("areasRestored", 0);
                ret.put("findingsRestored", 0);
                ret.put("photosRestored", 0);
                ret.put("unclassifiedPhotosRestored", 0);
                call.resolve(ret);
            } finally {
                ZipSecurityUtils.deleteRecursively(extractDir);
            }
        });
    }

    private void applyExtractedV3Backup(File extractedDir) throws IOException {
        RideDatabaseHelper.resetInstanceAfterRestore();

        File liveDb = getContext().getDatabasePath(RideDatabaseHelper.DATABASE_NAME);
        File walFile = new File(liveDb.getAbsolutePath() + "-wal");
        File shmFile = new File(liveDb.getAbsolutePath() + "-shm");
        if (walFile.exists()) //noinspection ResultOfMethodCallIgnored
            walFile.delete();
        if (shmFile.exists()) //noinspection ResultOfMethodCallIgnored
            shmFile.delete();

        File newDb = new File(extractedDir, "database.sqlite");
        ZipSecurityUtils.copyFile(newDb, liveDb);

        // Replace photos & thumbs directories cleanly
        File photosDir = fileStore.getPhotosDir();
        File thumbsDir = fileStore.getThumbsDir();
        ZipSecurityUtils.deleteRecursively(photosDir);
        ZipSecurityUtils.deleteRecursively(thumbsDir);
        fileStore.ensureDirectories();

        File extractedPhotos = new File(extractedDir, PhotoFileStore.PHOTOS_DIR_NAME);
        if (extractedPhotos.exists() && extractedPhotos.isDirectory()) {
            copyDirectoryContents(extractedPhotos, photosDir);
        }
        File extractedThumbs = new File(extractedDir, PhotoFileStore.THUMBS_DIR_NAME);
        if (extractedThumbs.exists() && extractedThumbs.isDirectory()) {
            copyDirectoryContents(extractedThumbs, thumbsDir);
        }
    }

    // --- LEGACY WEB DATA MIGRATION (MERGE OR REPLACE) ---
    @PluginMethod
    public void importLegacyWebBackup(PluginCall call) {
        String stagedPath = call.getString("stagedPath");
        String fileName = call.getString("fileName", "web_backup.json");
        String mode = call.getString("mode", "MERGE");

        if (stagedPath == null || stagedPath.isEmpty()) {
            call.reject("Missing stagedPath");
            return;
        }

        executor.execute(() -> {
            ZipFile zf = null;
            try {
                File staged = new File(stagedPath);
                if (!staged.exists()) throw new IOException("Không tìm thấy file nhập.");

                // Always create safety snapshot before REPLACE
                if ("REPLACE".equalsIgnoreCase(mode)) {
                    buildFullBackupZipInternal(getSafetyBackupDir(), "pre_migration_" + System.currentTimeMillis() + ".zip");
                }

                JSONObject payload;
                boolean isZip = isZipMagic(staged);
                if (isZip) {
                    zf = new ZipFile(staged);
                    ZipEntry jsonEntry = zf.getEntry("data.json");
                    if (jsonEntry == null) {
                        Enumeration<? extends ZipEntry> en = zf.entries();
                        while (en.hasMoreElements()) {
                            ZipEntry e = en.nextElement();
                            if (!ZipSecurityUtils.isSafeZipEntryName(e.getName())) {
                                throw new SecurityException("Đường dẫn ZIP không hợp lệ: " + e.getName());
                            }
                            if (e.getName().endsWith(".json") && !e.getName().contains("Catalog_Index") && !"manifest.json".equals(e.getName())) {
                                jsonEntry = e;
                                break;
                            }
                        }
                    }
                    if (jsonEntry == null) throw new IOException("File ZIP không có file dữ liệu JSON.");
                    payload = new JSONObject(readZipEntryText(zf, jsonEntry));
                } else {
                    payload = new JSONObject(readFileText(staged));
                }

                JSONArray incomingReports = new JSONArray();
                JSONArray incomingAreas = new JSONArray();
                JSONArray incomingFindings = new JSONArray();
                JSONArray incomingV3Photos = payload.optJSONArray("photos");
                JSONObject incomingProfile = null;

                if ("rrn-report-package-v1".equals(payload.optString("schema")) && payload.has("report")) {
                    incomingReports.put(payload.getJSONObject("report"));
                    incomingAreas = payload.optJSONArray("areas") != null ? payload.getJSONArray("areas") : new JSONArray();
                    incomingFindings = payload.optJSONArray("findings") != null ? payload.getJSONArray("findings") : new JSONArray();
                    Object up = payload.opt("userProfile");
                    if (up instanceof JSONObject) incomingProfile = (JSONObject) up;
                } else if (payload.has("reports")) {
                    incomingReports = payload.getJSONArray("reports");
                    incomingAreas = payload.optJSONArray("areas") != null ? payload.getJSONArray("areas") : new JSONArray();
                    incomingFindings = payload.optJSONArray("findings") != null ? payload.getJSONArray("findings") : new JSONArray();
                    Object up = payload.opt("profile");
                    if (!(up instanceof JSONObject)) up = payload.opt("userProfile");
                    if (up instanceof JSONObject) incomingProfile = (JSONObject) up;
                } else if (payload.has("report")) {
                    incomingReports.put(payload.getJSONObject("report"));
                    incomingAreas = payload.optJSONArray("areas") != null ? payload.getJSONArray("areas") : new JSONArray();
                    incomingFindings = payload.optJSONArray("findings") != null ? payload.getJSONArray("findings") : new JSONArray();
                } else {
                    throw new IOException("File không đúng cấu trúc báo cáo Ride Report Notes.");
                }

                RideDatabaseHelper helper = db();
                boolean isReplace = "REPLACE".equalsIgnoreCase(mode);
                if (isReplace) {
                    JSONArray oldReps = helper.getReports();
                    for (int i = 0; i < oldReps.length(); i++) {
                        List<String> del = helper.deleteReportAndCollectExclusivePhotoPaths(oldReps.getJSONObject(i).getString("id"));
                        for (String p : del) fileStore.deleteRelativeFileQuietly(p);
                    }
                }

                if (incomingProfile != null && !incomingProfile.optString("name", "").isEmpty()) {
                    helper.saveProfile(incomingProfile);
                }

                // Collect existing IDs for duplicate checking
                Set<String> existingReportIds = new HashSet<>();
                JSONArray curReps = helper.getReports();
                for (int i = 0; i < curReps.length(); i++) existingReportIds.add(curReps.getJSONObject(i).getString("id"));

                Map<String, String> existingAreaReport = new HashMap<>();
                JSONArray curAreas = helper.getAreas(null);
                for (int i = 0; i < curAreas.length(); i++) {
                    JSONObject a = curAreas.getJSONObject(i);
                    existingAreaReport.put(a.getString("id"), a.getString("reportId"));
                }

                Set<String> existingFindingIds = new HashSet<>();
                JSONArray curFindings = helper.getFindings(null, null);
                for (int i = 0; i < curFindings.length(); i++) existingFindingIds.add(curFindings.getJSONObject(i).getString("id"));

                int reportsImported = 0, reportsSkipped = 0;
                int areasImported = 0, areasRemapped = 0;
                int findingsImported = 0, findingsSkipped = 0;
                int photosExtracted = 0, unclassifiedImported = 0;
                JSArray warnings = new JSArray();

                for (int i = 0; i < incomingReports.length(); i++) {
                    JSONObject r = incomingReports.getJSONObject(i);
                    String rid = r.getString("id");
                    if (!isReplace && existingReportIds.contains(rid)) {
                        reportsSkipped++;
                    } else {
                        helper.saveReport(r);
                        existingReportIds.add(rid);
                        reportsImported++;
                    }
                }

                Map<String, String> areaRemap = new HashMap<>();
                for (int i = 0; i < incomingAreas.length(); i++) {
                    JSONObject a = incomingAreas.getJSONObject(i);
                    String aid = a.getString("id");
                    String repId = a.getString("reportId");
                    String ownerRep = existingAreaReport.get(aid);
                    if (ownerRep != null && !ownerRep.equals(repId)) {
                        String newAid = aid + "-" + (repId.length() > 6 ? repId.substring(repId.length() - 6) : repId);
                        areaRemap.put(repId + "::" + aid, newAid);
                        JSONObject clone = new JSONObject(a.toString());
                        clone.put("id", newAid);
                        helper.saveArea(clone);
                        areasRemapped++;
                        areasImported++;
                    } else if (ownerRep == null || isReplace) {
                        helper.saveArea(a);
                        existingAreaReport.put(aid, repId);
                        areasImported++;
                    }
                }

                for (int i = 0; i < incomingFindings.length(); i++) {
                    JSONObject f = incomingFindings.getJSONObject(i);
                    String fid = f.optString("id");
                    if (!isReplace && existingFindingIds.contains(fid)) {
                        findingsSkipped++;
                        continue;
                    }
                    String repId = f.optString("reportId", incomingReports.length() > 0 ? incomingReports.getJSONObject(0).getString("id") : "");
                    String rawAid = f.optString("areaId", "");
                    String mappedAid = areaRemap.getOrDefault(repId + "::" + rawAid, rawAid);

                    JSONObject fClean = new JSONObject(f.toString());
                    fClean.put("reportId", repId);
                    fClean.put("areaId", mappedAid);
                    fClean.remove("photos");
                    helper.saveFinding(fClean);
                    existingFindingIds.add(fid);
                    findingsImported++;

                    // Extract legacy embedded base64 photos into Android App-Specific Storage!
                    if (incomingV3Photos == null) {
                        int extractedForThis = 0;
                        JSONArray rawPhotos = f.optJSONArray("photos");
                        if (rawPhotos != null) {
                            for (int pIdx = 0; pIdx < rawPhotos.length(); pIdx++) {
                                JSONObject rp = rawPhotos.optJSONObject(pIdx);
                                if (rp == null) continue;
                                String src = firstNonEmpty(
                                        rp.optString("annotatedDataUrl", ""),
                                        rp.optString("originalDataUrl", ""),
                                        rp.optString("thumbnail", ""),
                                        rp.optString("dataUrl", ""));
                                if (src.startsWith("data:image/")) {
                                    PhotoFileStore.SavedImageResult saved = fileStore.saveFromBase64(
                                            src, rp.optString("originalPhotoName", fid + "_photo_" + (pIdx + 1) + ".jpg"), null);
                                    helper.insertPhotoRecord(saved, "CLASSIFIED", repId, fid,
                                            rp.optString("caption", ""), f.optLong("createdTime", System.currentTimeMillis()), fileStore);
                                    photosExtracted++;
                                    extractedForThis++;
                                }
                            }
                        }
                        if (extractedForThis == 0) {
                            String thumb = f.optString("thumbnail", "");
                            if (!thumb.startsWith("data:image/") && zf != null) {
                                ZipEntry ze = zf.getEntry("Thumbnails/" + fid + "_thumb.jpg");
                                if (ze != null) {
                                    byte[] tb = readZipEntryBytes(zf, ze);
                                    thumb = "data:image/jpeg;base64," + Base64.encodeToString(tb, Base64.NO_WRAP);
                                }
                            }
                            if (thumb.startsWith("data:image/")) {
                                PhotoFileStore.SavedImageResult saved = fileStore.saveFromBase64(
                                        thumb, fid + "_thumb.jpg", null);
                                helper.insertPhotoRecord(saved, "CLASSIFIED", repId, fid, "",
                                        f.optLong("createdTime", System.currentTimeMillis()), fileStore);
                                photosExtracted++;
                            }
                        }
                    }
                }

                // If merging a V3 backup ZIP, also import its photos (including UNCLASSIFIED!)
                if (incomingV3Photos != null && zf != null) {
                    for (int i = 0; i < incomingV3Photos.length(); i++) {
                        JSONObject pm = incomingV3Photos.getJSONObject(i);
                        String pid = pm.getString("id");
                        if (!isReplace && helper.getPhotoById(pid, null) != null) continue;
                        String rel = pm.optString("filePath", "");
                        ZipEntry ze = zf.getEntry(rel);
                        if (ze == null) {
                            warnings.put("Thiếu file ảnh trong ZIP: " + rel);
                            continue;
                        }
                        byte[] imgBytes = readZipEntryBytes(zf, ze);
                        String b64 = Base64.encodeToString(imgBytes, Base64.NO_WRAP);
                        PhotoFileStore.SavedImageResult saved = fileStore.saveFromBase64(
                                b64, pm.optString("originalName", pid + ".jpg"), pid);
                        String st = pm.optString("status", "UNCLASSIFIED");
                        String rId = pm.isNull("reportId") ? null : pm.optString("reportId", null);
                        String fId = pm.isNull("findingId") ? null : pm.optString("findingId", null);
                        helper.insertPhotoRecord(saved, st, rId, fId, pm.optString("caption", ""),
                                pm.optLong("capturedAt", System.currentTimeMillis()), fileStore);
                        photosExtracted++;
                        if ("UNCLASSIFIED".equals(st)) unclassifiedImported++;
                    }
                }

                JSObject report = new JSObject();
                report.put("success", true);
                report.put("sourceFileName", fileName);
                report.put("mode", mode);
                report.put("reportsImported", reportsImported);
                report.put("reportsSkippedDuplicate", reportsSkipped);
                report.put("areasImported", areasImported);
                report.put("areasRemapped", areasRemapped);
                report.put("findingsImported", findingsImported);
                report.put("findingsSkippedDuplicate", findingsSkipped);
                report.put("photosExtractedToStorage", photosExtracted);
                report.put("unclassifiedPhotosImported", unclassifiedImported);
                report.put("warnings", warnings);
                call.resolve(report);
            } catch (Exception e) {
                JSObject err = new JSObject();
                err.put("success", false);
                err.put("error", e.getMessage());
                err.put("sourceFileName", fileName);
                err.put("mode", mode);
                err.put("reportsImported", 0);
                err.put("reportsSkippedDuplicate", 0);
                err.put("areasImported", 0);
                err.put("areasRemapped", 0);
                err.put("findingsImported", 0);
                err.put("findingsSkippedDuplicate", 0);
                err.put("photosExtractedToStorage", 0);
                err.put("unclassifiedPhotosImported", 0);
                err.put("warnings", new JSArray());
                call.resolve(err);
            } finally {
                if (zf != null) {
                    try { zf.close(); } catch (Exception ignored) {}
                }
            }
        });
    }

    // --- UTILITIES ---
    private boolean verifyStagedSqliteDatabase(File dbFile) {
        SQLiteDatabase testDb = null;
        try {
            testDb = SQLiteDatabase.openDatabase(dbFile.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);
            try (Cursor c = testDb.rawQuery("PRAGMA integrity_check;", null)) {
                if (!c.moveToFirst() || !"ok".equalsIgnoreCase(c.getString(0))) return false;
            }
            Set<String> tables = new HashSet<>();
            try (Cursor tc = testDb.rawQuery("SELECT name FROM sqlite_master WHERE type='table';", null)) {
                while (tc.moveToNext()) tables.add(tc.getString(0));
            }
            return tables.contains("reports") && tables.contains("areas")
                    && tables.contains("findings") && tables.contains("photos");
        } catch (Exception e) {
            return false;
        } finally {
            if (testDb != null) {
                try { testDb.close(); } catch (Exception ignored) {}
            }
        }
    }

    private void extractVerifiedZipSafely(File zipFile, File destDir) throws IOException {
        long totalBytes = 0;
        int entries = 0;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[32768];
            while ((entry = zis.getNextEntry()) != null) {
                entries++;
                if (entries > ZipSecurityUtils.MAX_ZIP_ENTRIES) {
                    throw new SecurityException("Quá nhiều file trong bản sao lưu ZIP.");
                }
                File target = ZipSecurityUtils.resolveSafeChild(destDir, entry.getName());
                if (entry.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    target.mkdirs();
                } else {
                    File parent = target.getParentFile();
                    if (parent != null && !parent.exists()) //noinspection ResultOfMethodCallIgnored
                        parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(target)) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            totalBytes += n;
                            if (totalBytes > ZipSecurityUtils.MAX_UNCOMPRESSED_BACKUP_BYTES) {
                                throw new SecurityException("File ZIP vượt quá giới hạn giải nén an toàn.");
                            }
                            fos.write(buf, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private void copyDirectoryContents(File srcDir, File dstDir) throws IOException {
        File[] children = srcDir.listFiles();
        if (children == null) return;
        for (File child : children) {
            File target = new File(dstDir, child.getName());
            if (child.isDirectory()) {
                //noinspection ResultOfMethodCallIgnored
                target.mkdirs();
                copyDirectoryContents(child, target);
            } else {
                ZipSecurityUtils.copyFile(child, target);
            }
        }
    }

    private JSObject buildLegacyPreview(JSONObject obj, String fileName, long size, String sourceType, String stagedPath) {
        JSONArray reps = new JSONArray();
        JSONArray areas = new JSONArray();
        JSONArray findings = new JSONArray();
        if ("rrn-report-package-v1".equals(obj.optString("schema")) && obj.has("report")) {
            reps.put(obj.optJSONObject("report"));
            areas = obj.optJSONArray("areas") != null ? obj.optJSONArray("areas") : new JSONArray();
            findings = obj.optJSONArray("findings") != null ? obj.optJSONArray("findings") : new JSONArray();
        } else if (obj.optJSONArray("reports") != null) {
            reps = obj.optJSONArray("reports");
            areas = obj.optJSONArray("areas") != null ? obj.optJSONArray("areas") : new JSONArray();
            findings = obj.optJSONArray("findings") != null ? obj.optJSONArray("findings") : new JSONArray();
        } else if (obj.optJSONObject("report") != null) {
            reps.put(obj.optJSONObject("report"));
            areas = obj.optJSONArray("areas") != null ? obj.optJSONArray("areas") : new JSONArray();
            findings = obj.optJSONArray("findings") != null ? obj.optJSONArray("findings") : new JSONArray();
        } else {
            return invalidPreview(fileName, size, "File JSON không chứa danh sách báo cáo hợp lệ.");
        }

        int photosCount = 0;
        for (int i = 0; i < findings.length(); i++) {
            JSONObject f = findings.optJSONObject(i);
            if (f == null) continue;
            JSONArray ps = f.optJSONArray("photos");
            if (ps != null && ps.length() > 0) photosCount += ps.length();
            else if (!f.optString("thumbnail", "").isEmpty()) photosCount += 1;
        }

        JSArray titles = new JSArray();
        for (int i = 0; i < reps.length(); i++) {
            JSONObject r = reps.optJSONObject(i);
            if (r != null) titles.put(r.optString("title", r.optString("id", "")));
        }

        JSObject ok = new JSObject();
        ok.put("valid", true);
        ok.put("sourceType", sourceType);
        ok.put("backupVersion", obj.optString("version", obj.optString("schema", "2.0-legacy-web")));
        ok.put("exportedAt", obj.optString("exportedAt", ""));
        ok.put("fileName", fileName);
        ok.put("fileSizeBytes", size);
        ok.put("reportsCount", reps.length());
        ok.put("areasCount", areas.length());
        ok.put("findingsCount", findings.length());
        ok.put("photosCount", photosCount);
        ok.put("unclassifiedPhotosCount", 0);
        ok.put("checksumVerified", false);
        ok.put("databaseIntegrityOk", true);
        ok.put("reportTitles", titles);
        ok.put("stagedPath", stagedPath);
        return ok;
    }

    private JSObject invalidPreview(String fileName, long size, String error) {
        JSObject o = new JSObject();
        o.put("valid", false);
        o.put("error", error);
        o.put("sourceType", "ANDROID_SQLITE_ZIP_V3");
        o.put("backupVersion", "unknown");
        o.put("exportedAt", "");
        o.put("fileName", fileName);
        o.put("fileSizeBytes", size);
        o.put("reportsCount", 0);
        o.put("areasCount", 0);
        o.put("findingsCount", 0);
        o.put("photosCount", 0);
        o.put("unclassifiedPhotosCount", 0);
        o.put("checksumVerified", false);
        o.put("databaseIntegrityOk", false);
        o.put("reportTitles", new JSArray());
        return o;
    }

    private String addFileToZip(ZipOutputStream zos, File file, String entryName) throws IOException {
        ZipEntry ze = new ZipEntry(entryName);
        zos.putNextEntry(ze);
        String hash;
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = fis.read(buf)) != -1) {
                zos.write(buf, 0, n);
            }
        }
        zos.closeEntry();
        hash = ZipSecurityUtils.sha256Hex(file);
        return hash;
    }

    private void addBytesToZip(ZipOutputStream zos, byte[] data, String entryName) throws IOException {
        ZipEntry ze = new ZipEntry(entryName);
        zos.putNextEntry(ze);
        zos.write(data);
        zos.closeEntry();
    }

    private void extractZipEntryToFile(ZipFile zf, ZipEntry ze, File dst) throws IOException {
        try (InputStream is = zf.getInputStream(ze);
             FileOutputStream fos = new FileOutputStream(dst)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
        }
    }

    private byte[] readZipEntryBytes(ZipFile zf, ZipEntry ze) throws IOException {
        try (InputStream is = zf.getInputStream(ze);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
            return baos.toByteArray();
        }
    }

    private String readZipEntryText(ZipFile zf, ZipEntry ze) throws IOException {
        return new String(readZipEntryBytes(zf, ze), StandardCharsets.UTF_8);
    }

    private String readFileText(File f) throws IOException {
        try (FileInputStream fis = new FileInputStream(f);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) != -1) baos.write(buf, 0, n);
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private boolean isZipMagic(File f) throws IOException {
        if (f.length() < 4) return false;
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] hdr = new byte[4];
            return fis.read(hdr) == 4 && hdr[0] == 0x50 && hdr[1] == 0x4B;
        }
    }

    private void writePayloadToStream(String sourceFilePath, String base64Data, OutputStream os) throws IOException {
        if (sourceFilePath != null && !sourceFilePath.isEmpty()) {
            try (FileInputStream fis = new FileInputStream(new File(sourceFilePath))) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = fis.read(buf)) != -1) os.write(buf, 0, n);
            }
        } else if (base64Data != null) {
            os.write(Base64.decode(base64Data, Base64.DEFAULT));
        } else {
            throw new IOException("Không có dữ liệu đầu vào để lưu.");
        }
    }

    private String queryDisplayName(Uri uri, String fallback) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    private String sanitizeFileName(String name) {
        return name.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private String firstNonEmpty(String... vals) {
        for (String v : vals) {
            if (v != null && !v.isEmpty()) return v;
        }
        return "";
    }
}

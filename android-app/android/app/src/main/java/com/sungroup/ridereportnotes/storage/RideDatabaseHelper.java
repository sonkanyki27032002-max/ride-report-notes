package com.sungroup.ridereportnotes.storage;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Primary SQLite storage engine for Ride Report Notes Android APK.
 * - WAL mode + synchronous FULL + foreign_keys ON (crash-safe & reboot-safe)
 * - Versioned migrations via schema_migrations table (never deletes data on APK upgrade)
 * - First-class photos table supporting both CLASSIFIED & UNCLASSIFIED (Quick Capture) photos
 * - Atomic transactions for classification, unlinking, area merge, and deletions
 */
public class RideDatabaseHelper extends SQLiteOpenHelper {

    public static final String DATABASE_NAME = "ride_report_notes.db";
    public static final int DATABASE_VERSION = 1;

    private static volatile RideDatabaseHelper instance;
    private final Context appContext;

    public static synchronized RideDatabaseHelper getInstance(Context context) {
        if (instance == null) {
            instance = new RideDatabaseHelper(context.getApplicationContext());
        }
        return instance;
    }

    public static synchronized void resetInstanceAfterRestore() {
        if (instance != null) {
            try {
                instance.close();
            } catch (Exception ignored) {
            }
            instance = null;
        }
    }

    private RideDatabaseHelper(Context context) {
        super(context, DATABASE_NAME, null, DATABASE_VERSION);
        this.appContext = context.getApplicationContext();
        setWriteAheadLoggingEnabled(true);
    }

    public File getDatabaseFile() {
        return appContext.getDatabasePath(DATABASE_NAME);
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        super.onConfigure(db);
        db.setForeignKeyConstraintsEnabled(true);
        db.execSQL("PRAGMA synchronous = FULL;");
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.beginTransaction();
        try {
            db.execSQL("CREATE TABLE IF NOT EXISTS schema_migrations (" +
                    "version INTEGER PRIMARY KEY," +
                    "name TEXT NOT NULL," +
                    "applied_at INTEGER NOT NULL" +
                    ");");

            db.execSQL("CREATE TABLE IF NOT EXISTS app_settings (" +
                    "key TEXT PRIMARY KEY," +
                    "value TEXT NOT NULL," +
                    "updated_at INTEGER NOT NULL" +
                    ");");

            db.execSQL("CREATE TABLE IF NOT EXISTS user_profile (" +
                    "key TEXT PRIMARY KEY," +
                    "name TEXT NOT NULL," +
                    "role TEXT NOT NULL," +
                    "unit TEXT NOT NULL," +
                    "badge_number TEXT NOT NULL," +
                    "email TEXT NOT NULL," +
                    "updated_at INTEGER NOT NULL" +
                    ");");

            db.execSQL("CREATE TABLE IF NOT EXISTS reports (" +
                    "id TEXT PRIMARY KEY," +
                    "title TEXT NOT NULL," +
                    "unit TEXT NOT NULL," +
                    "date TEXT NOT NULL," +
                    "inspector_name TEXT NOT NULL," +
                    "status TEXT NOT NULL DEFAULT 'In Progress'," +
                    "notes TEXT DEFAULT ''," +
                    "created_at INTEGER NOT NULL," +
                    "updated_at INTEGER NOT NULL" +
                    ");");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_reports_created_at ON reports(created_at DESC);");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_reports_unit ON reports(unit);");

            db.execSQL("CREATE TABLE IF NOT EXISTS areas (" +
                    "id TEXT PRIMARY KEY," +
                    "report_id TEXT NOT NULL," +
                    "name TEXT NOT NULL," +
                    "date TEXT," +
                    "created_at INTEGER NOT NULL," +
                    "updated_at INTEGER NOT NULL," +
                    "FOREIGN KEY(report_id) REFERENCES reports(id) ON DELETE CASCADE" +
                    ");");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_areas_report_id ON areas(report_id);");

            db.execSQL("CREATE TABLE IF NOT EXISTS findings (" +
                    "id TEXT PRIMARY KEY," +
                    "report_id TEXT NOT NULL," +
                    "area_id TEXT," +
                    "area_name TEXT NOT NULL," +
                    "equipment TEXT DEFAULT ''," +
                    "finding_description TEXT NOT NULL," +
                    "priority TEXT NOT NULL DEFAULT 'TYPE 3'," +
                    "recommendation TEXT DEFAULT ''," +
                    "inspected_by TEXT DEFAULT ''," +
                    "date TEXT NOT NULL," +
                    "status TEXT NOT NULL DEFAULT 'Open'," +
                    "notes TEXT DEFAULT ''," +
                    "created_time INTEGER NOT NULL," +
                    "updated_at INTEGER NOT NULL," +
                    "FOREIGN KEY(report_id) REFERENCES reports(id) ON DELETE CASCADE," +
                    "FOREIGN KEY(area_id) REFERENCES areas(id) ON DELETE SET NULL" +
                    ");");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_findings_report_id ON findings(report_id);");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_findings_area_id ON findings(area_id);");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_findings_priority ON findings(priority);");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_findings_created_time ON findings(created_time DESC);");

            db.execSQL("CREATE TABLE IF NOT EXISTS photos (" +
                    "id TEXT PRIMARY KEY," +
                    "status TEXT NOT NULL DEFAULT 'UNCLASSIFIED'," +
                    "report_id TEXT," +
                    "finding_id TEXT," +
                    "file_path TEXT NOT NULL," +
                    "annotated_path TEXT," +
                    "thumb_path TEXT," +
                    "original_name TEXT NOT NULL," +
                    "mime_type TEXT NOT NULL DEFAULT 'image/jpeg'," +
                    "file_size INTEGER NOT NULL DEFAULT 0," +
                    "width INTEGER DEFAULT 0," +
                    "height INTEGER DEFAULT 0," +
                    "sha256 TEXT DEFAULT ''," +
                    "caption TEXT DEFAULT ''," +
                    "captured_at INTEGER NOT NULL," +
                    "timestamp_label TEXT DEFAULT ''," +
                    "sort_order INTEGER NOT NULL DEFAULT 0," +
                    "created_at INTEGER NOT NULL," +
                    "updated_at INTEGER NOT NULL," +
                    "FOREIGN KEY(report_id) REFERENCES reports(id) ON DELETE SET NULL," +
                    "FOREIGN KEY(finding_id) REFERENCES findings(id) ON DELETE SET NULL" +
                    ");");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_photos_status_captured ON photos(status, captured_at DESC);");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_photos_finding_id ON photos(finding_id, sort_order);");
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_photos_report_id ON photos(report_id);");

            db.execSQL("CREATE TABLE IF NOT EXISTS backup_history (" +
                    "id TEXT PRIMARY KEY," +
                    "provider TEXT NOT NULL," +
                    "file_name TEXT NOT NULL," +
                    "remote_file_id TEXT," +
                    "backup_version TEXT NOT NULL," +
                    "reports_count INTEGER NOT NULL," +
                    "findings_count INTEGER NOT NULL," +
                    "photos_count INTEGER NOT NULL," +
                    "unclassified_photos_count INTEGER NOT NULL DEFAULT 0," +
                    "size_bytes INTEGER NOT NULL DEFAULT 0," +
                    "sha256 TEXT DEFAULT ''," +
                    "status TEXT NOT NULL," +
                    "error_message TEXT," +
                    "created_at INTEGER NOT NULL" +
                    ");");

            ContentValues mig = new ContentValues();
            mig.put("version", 1);
            mig.put("name", "v1_initial_sqlite_and_unclassified_photos");
            mig.put("applied_at", System.currentTimeMillis());
            db.insertWithOnConflict("schema_migrations", null, mig, SQLiteDatabase.CONFLICT_REPLACE);

            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // Non-destructive incremental migrations only — NEVER drop user tables on upgrade!
        // Future migrations: if (oldVersion < 2) { ... record in schema_migrations ... }
    }

    public String runIntegrityCheck() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("PRAGMA integrity_check;", null)) {
            if (c.moveToFirst()) {
                return c.getString(0);
            }
            return "unknown";
        }
    }

    public void checkpointWal() {
        SQLiteDatabase db = getWritableDatabase();
        try (Cursor c = db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE);", null)) {
            c.moveToFirst();
        }
    }

    // --- SETTINGS ---
    public String getSetting(String key) {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.query("app_settings", new String[]{"value"}, "key = ?", new String[]{key}, null, null, null)) {
            return c.moveToFirst() ? c.getString(0) : null;
        }
    }

    public void setSetting(String key, String value) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("key", key);
        cv.put("value", value == null ? "" : value);
        cv.put("updated_at", System.currentTimeMillis());
        db.insertWithOnConflict("app_settings", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private void touchLastModified(SQLiteDatabase db) {
        ContentValues cv = new ContentValues();
        cv.put("key", "local_last_modified");
        cv.put("value", String.valueOf(System.currentTimeMillis()));
        cv.put("updated_at", System.currentTimeMillis());
        db.insertWithOnConflict("app_settings", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    // --- PROFILE ---
    public JSONObject getProfile() throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.query("user_profile", null, "key = ?", new String[]{"current"}, null, null, null)) {
            if (c.moveToFirst()) {
                JSONObject o = new JSONObject();
                o.put("name", c.getString(c.getColumnIndexOrThrow("name")));
                o.put("role", c.getString(c.getColumnIndexOrThrow("role")));
                o.put("unit", c.getString(c.getColumnIndexOrThrow("unit")));
                o.put("badgeNumber", c.getString(c.getColumnIndexOrThrow("badge_number")));
                o.put("email", c.getString(c.getColumnIndexOrThrow("email")));
                return o;
            }
        }
        JSONObject def = new JSONObject();
        def.put("name", "Trịnh Văn Sơn");
        def.put("role", "SHE Officer");
        def.put("unit", "SHE");
        def.put("badgeNumber", "SW-SHE-068");
        def.put("email", "sontv05@sungroup.com.vn");
        saveProfile(def);
        return def;
    }

    public void saveProfile(JSONObject p) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("key", "current");
        cv.put("name", p.optString("name", "Trịnh Văn Sơn"));
        cv.put("role", p.optString("role", "SHE Officer"));
        cv.put("unit", p.optString("unit", "SHE"));
        cv.put("badge_number", p.optString("badgeNumber", "SW-SHE-068"));
        cv.put("email", p.optString("email", ""));
        cv.put("updated_at", System.currentTimeMillis());
        db.insertWithOnConflict("user_profile", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    // --- REPORTS ---
    public JSONArray getReports() throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        JSONArray arr = new JSONArray();
        try (Cursor c = db.query("reports", null, null, null, null, null, "created_at DESC")) {
            while (c.moveToNext()) {
                arr.put(cursorToReport(c));
            }
        }
        return arr;
    }

    public void saveReport(JSONObject r) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            long now = System.currentTimeMillis();
            ContentValues cv = new ContentValues();
            cv.put("id", r.optString("id"));
            cv.put("title", r.optString("title", "Report Rides"));
            cv.put("unit", r.optString("unit", "SHE"));
            cv.put("date", r.optString("date", todayIso()));
            cv.put("inspector_name", r.optString("inspectorName", "Trịnh Văn Sơn"));
            cv.put("status", r.optString("status", "In Progress"));
            cv.put("notes", r.optString("notes", ""));
            cv.put("created_at", r.optLong("createdAt", now));
            cv.put("updated_at", r.optLong("updatedAt", now));
            db.insertWithOnConflict("reports", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            touchLastModified(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public List<String> deleteReportAndCollectExclusivePhotoPaths(String reportId) {
        SQLiteDatabase db = getWritableDatabase();
        List<String> filesToDelete = new ArrayList<>();
        db.beginTransaction();
        try {
            // Collect ONLY CLASSIFIED photos belonging strictly to this report
            List<String> photoIds = new ArrayList<>();
            List<String[]> candidatePaths = new ArrayList<>();
            try (Cursor c = db.rawQuery(
                    "SELECT id, file_path, annotated_path, thumb_path FROM photos WHERE report_id = ? AND status = 'CLASSIFIED'",
                    new String[]{reportId})) {
                while (c.moveToNext()) {
                    photoIds.add(c.getString(0));
                    candidatePaths.add(new String[]{c.getString(1), c.getString(2), c.getString(3)});
                }
            }
            for (String pid : photoIds) {
                db.delete("photos", "id = ?", new String[]{pid});
            }
            db.delete("findings", "report_id = ?", new String[]{reportId});
            db.delete("areas", "report_id = ?", new String[]{reportId});
            db.delete("reports", "id = ?", new String[]{reportId});
            touchLastModified(db);

            // Verify no other photo row references any candidate path before marking for disk deletion
            for (String[] triple : candidatePaths) {
                for (String path : triple) {
                    if (path != null && !path.isEmpty() && !isFilePathReferenced(db, path)) {
                        filesToDelete.add(path);
                    }
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return filesToDelete;
    }

    // --- AREAS ---
    public JSONArray getAreas(String reportId) throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        JSONArray arr = new JSONArray();
        String sel = (reportId != null && !reportId.isEmpty()) ? "report_id = ?" : null;
        String[] args = (sel != null) ? new String[]{reportId} : null;
        try (Cursor c = db.query("areas", null, sel, args, null, null, "created_at ASC")) {
            while (c.moveToNext()) {
                arr.put(cursorToArea(c));
            }
        }
        return arr;
    }

    public void saveArea(JSONObject a) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        ContentValues cv = new ContentValues();
        cv.put("id", a.optString("id"));
        cv.put("report_id", a.optString("reportId"));
        cv.put("name", a.optString("name", "Khu vực chung").trim());
        cv.put("date", a.optString("date", todayIso()));
        cv.put("created_at", a.optLong("createdAt", now));
        cv.put("updated_at", a.optLong("updatedAt", now));
        db.insertWithOnConflict("areas", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
        touchLastModified(db);
    }

    public List<String> deleteAreaAndCollectPhotoPaths(String areaId) {
        SQLiteDatabase db = getWritableDatabase();
        List<String> filesToDelete = new ArrayList<>();
        db.beginTransaction();
        try {
            List<String> findingIds = new ArrayList<>();
            try (Cursor c = db.query("findings", new String[]{"id"}, "area_id = ?", new String[]{areaId}, null, null, null)) {
                while (c.moveToNext()) findingIds.add(c.getString(0));
            }
            List<String[]> candidatePaths = new ArrayList<>();
            for (String fid : findingIds) {
                try (Cursor pc = db.rawQuery(
                        "SELECT id, file_path, annotated_path, thumb_path FROM photos WHERE finding_id = ? AND status = 'CLASSIFIED'",
                        new String[]{fid})) {
                    while (pc.moveToNext()) {
                        candidatePaths.add(new String[]{pc.getString(1), pc.getString(2), pc.getString(3)});
                    }
                }
                db.delete("photos", "finding_id = ? AND status = 'CLASSIFIED'", new String[]{fid});
            }
            db.delete("findings", "area_id = ?", new String[]{areaId});
            db.delete("areas", "id = ?", new String[]{areaId});
            touchLastModified(db);

            for (String[] triple : candidatePaths) {
                for (String path : triple) {
                    if (path != null && !path.isEmpty() && !isFilePathReferenced(db, path)) {
                        filesToDelete.add(path);
                    }
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return filesToDelete;
    }

    public JSONObject renameArea(String areaId, String reportId, String newName, String newDate) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        String trimmed = newName.trim();
        JSONObject result = null;
        db.beginTransaction();
        try {
            String oldName = "";
            String existingDate = todayIso();
            long existingCreated = System.currentTimeMillis();
            try (Cursor c = db.query("areas", null, "id = ?", new String[]{areaId}, null, null, null)) {
                if (c.moveToFirst()) {
                    oldName = c.getString(c.getColumnIndexOrThrow("name"));
                    existingDate = c.getString(c.getColumnIndexOrThrow("date"));
                    existingCreated = c.getLong(c.getColumnIndexOrThrow("created_at"));
                }
            }
            String dupId = null;
            String dupName = null;
            try (Cursor c = db.rawQuery(
                    "SELECT id, name, date, created_at FROM areas WHERE report_id = ? AND id != ? AND LOWER(TRIM(name)) = LOWER(?)",
                    new String[]{reportId, areaId, trimmed})) {
                if (c.moveToFirst()) {
                    dupId = c.getString(0);
                    dupName = c.getString(1);
                    result = new JSONObject();
                    result.put("id", dupId);
                    result.put("reportId", reportId);
                    result.put("name", dupName);
                    result.put("date", c.getString(2));
                    result.put("createdAt", c.getLong(3));
                }
            }

            String targetId = dupId != null ? dupId : areaId;
            String targetName = dupName != null ? dupName : trimmed;

            if (dupId != null) {
                db.delete("areas", "id = ?", new String[]{areaId});
            } else {
                ContentValues cv = new ContentValues();
                cv.put("name", targetName);
                if (newDate != null && !newDate.isEmpty()) cv.put("date", newDate);
                cv.put("updated_at", System.currentTimeMillis());
                db.update("areas", cv, "id = ?", new String[]{areaId});
                result = new JSONObject();
                result.put("id", areaId);
                result.put("reportId", reportId);
                result.put("name", targetName);
                result.put("date", (newDate != null && !newDate.isEmpty()) ? newDate : existingDate);
                result.put("createdAt", existingCreated);
            }

            ContentValues fcv = new ContentValues();
            fcv.put("area_id", targetId);
            fcv.put("area_name", targetName);
            fcv.put("updated_at", System.currentTimeMillis());
            db.update("findings", fcv,
                    "report_id = ? AND (area_id = ? OR LOWER(TRIM(area_name)) = LOWER(?))",
                    new String[]{reportId, areaId, oldName.trim()});

            touchLastModified(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return result;
    }

    // --- FINDINGS ---
    public JSONArray getFindings(String reportId, PhotoFileStore fileStore) throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        Map<String, JSONArray> photosByFinding = new HashMap<>();
        String pSel = (reportId != null && !reportId.isEmpty())
                ? "status = 'CLASSIFIED' AND report_id = ?"
                : "status = 'CLASSIFIED'";
        String[] pArgs = (reportId != null && !reportId.isEmpty()) ? new String[]{reportId} : null;

        try (Cursor pc = db.query("photos", null, pSel, pArgs, null, null, "sort_order ASC, captured_at ASC")) {
            while (pc.moveToNext()) {
                JSONObject po = cursorToPhoto(pc, fileStore);
                String fid = pc.getString(pc.getColumnIndexOrThrow("finding_id"));
                if (fid != null) {
                    JSONArray list = photosByFinding.get(fid);
                    if (list == null) {
                        list = new JSONArray();
                        photosByFinding.put(fid, list);
                    }
                    list.put(po);
                }
            }
        }

        JSONArray arr = new JSONArray();
        String sel = (reportId != null && !reportId.isEmpty()) ? "report_id = ?" : null;
        String[] args = (sel != null) ? new String[]{reportId} : null;
        try (Cursor c = db.query("findings", null, sel, args, null, null, "created_time DESC")) {
            while (c.moveToNext()) {
                JSONObject fo = cursorToFinding(c);
                JSONArray fp = photosByFinding.get(fo.getString("id"));
                fo.put("photos", fp != null ? fp : new JSONArray());
                arr.put(fo);
            }
        }
        return arr;
    }

    /**
     * Generates a GLOBALLY UNIQUE Finding ID (fixes collision bug across reports & after deletion).
     */
    public String generateNextFindingId(String reportId, String unit) {
        SQLiteDatabase db = getReadableDatabase();
        Set<String> allIds = new HashSet<>();
        int maxSeq = 0;
        int reportCount = 0;
        Pattern tailNum = Pattern.compile("(\\d+)$");

        try (Cursor c = db.query("findings", new String[]{"id", "report_id"}, null, null, null, null, null)) {
            while (c.moveToNext()) {
                String id = c.getString(0);
                String rId = c.getString(1);
                allIds.add(id);
                if (reportId != null && reportId.equals(rId)) {
                    reportCount++;
                    Matcher m = tailNum.matcher(id);
                    if (m.find()) {
                        try {
                            int n = Integer.parseInt(m.group(1));
                            if (n > maxSeq) maxSeq = n;
                        } catch (NumberFormatException ignored) {
                        }
                    }
                }
            }
        }

        int next = Math.max(maxSeq + 1, reportCount + 1);
        String candidate = String.format(Locale.US, "F-%03d", next);
        if (!allIds.contains(candidate)) return candidate;

        String rawTag = (unit != null && !unit.trim().isEmpty())
                ? unit
                : (reportId != null && reportId.length() >= 4 ? reportId.substring(reportId.length() - 4) : "RPT");
        String tag = rawTag.replaceAll("[^a-zA-Z0-9]", "").toUpperCase(Locale.US);
        if (tag.length() > 6) tag = tag.substring(0, 6);
        if (tag.isEmpty()) tag = "RPT";

        int seq = next;
        candidate = String.format(Locale.US, "%s-F-%03d", tag, seq);
        while (allIds.contains(candidate)) {
            seq++;
            candidate = String.format(Locale.US, "%s-F-%03d", tag, seq);
        }
        return candidate;
    }

    public String saveFinding(JSONObject f) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        String findingId = f.optString("id");
        String reportId = f.optString("reportId");
        String areaName = f.optString("areaName", "Khu vực chung").trim();
        if (areaName.isEmpty()) areaName = "Khu vực chung";

        db.beginTransaction();
        try {
            // Ensure area exists
            String areaId = ensureAreaInTransaction(db, reportId, f.optString("areaId", ""), areaName, f.optString("date", todayIso()));

            ContentValues cv = new ContentValues();
            cv.put("id", findingId);
            cv.put("report_id", reportId);
            cv.put("area_id", areaId);
            cv.put("area_name", areaName);
            cv.put("equipment", f.optString("equipment", ""));
            cv.put("finding_description", f.optString("findingDescription", ""));
            cv.put("priority", normalizePriority(f.optString("priority", "TYPE 3")));
            cv.put("recommendation", f.optString("recommendation", ""));
            cv.put("inspected_by", f.optString("inspectedBy", ""));
            cv.put("date", f.optString("date", todayIso()));
            cv.put("status", "Closed".equals(f.optString("status")) ? "Closed" : "Open");
            cv.put("notes", f.optString("notes", ""));
            cv.put("created_time", f.optLong("createdTime", now));
            cv.put("updated_at", now);
            db.insertWithOnConflict("findings", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

            // Attach/update photos in SQLite (no file copy!)
            JSONArray photos = f.optJSONArray("photos");
            if (photos != null) {
                for (int i = 0; i < photos.length(); i++) {
                    JSONObject p = photos.optJSONObject(i);
                    if (p == null) continue;
                    String pid = p.optString("id");
                    if (pid.isEmpty()) continue;
                    ContentValues pcv = new ContentValues();
                    pcv.put("status", "CLASSIFIED");
                    pcv.put("report_id", reportId);
                    pcv.put("finding_id", findingId);
                    pcv.put("sort_order", i);
                    pcv.put("caption", p.optString("caption", ""));
                    pcv.put("updated_at", now);
                    db.update("photos", pcv, "id = ?", new String[]{pid});
                }
            }

            // Touch report updated_at
            ContentValues rcv = new ContentValues();
            rcv.put("updated_at", now);
            db.update("reports", rcv, "id = ?", new String[]{reportId});
            touchLastModified(db);
            db.setTransactionSuccessful();
            return findingId;
        } finally {
            db.endTransaction();
        }
    }

    public List<String> deleteFindingAndCollectPhotoPaths(String findingId) {
        SQLiteDatabase db = getWritableDatabase();
        List<String> filesToDelete = new ArrayList<>();
        db.beginTransaction();
        try {
            List<String[]> candidatePaths = new ArrayList<>();
            try (Cursor c = db.rawQuery(
                    "SELECT id, file_path, annotated_path, thumb_path FROM photos WHERE finding_id = ? AND status = 'CLASSIFIED'",
                    new String[]{findingId})) {
                while (c.moveToNext()) {
                    candidatePaths.add(new String[]{c.getString(1), c.getString(2), c.getString(3)});
                }
            }
            db.delete("photos", "finding_id = ? AND status = 'CLASSIFIED'", new String[]{findingId});
            db.delete("findings", "id = ?", new String[]{findingId});
            touchLastModified(db);

            for (String[] triple : candidatePaths) {
                for (String path : triple) {
                    if (path != null && !path.isEmpty() && !isFilePathReferenced(db, path)) {
                        filesToDelete.add(path);
                    }
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return filesToDelete;
    }

    public String toggleFindingStatus(String findingId) {
        SQLiteDatabase db = getWritableDatabase();
        String next = "Open";
        db.beginTransaction();
        try {
            try (Cursor c = db.query("findings", new String[]{"status"}, "id = ?", new String[]{findingId}, null, null, null)) {
                if (c.moveToFirst()) {
                    String cur = c.getString(0);
                    next = "Closed".equals(cur) ? "Open" : "Closed";
                }
            }
            ContentValues cv = new ContentValues();
            cv.put("status", next);
            cv.put("updated_at", System.currentTimeMillis());
            db.update("findings", cv, "id = ?", new String[]{findingId});
            touchLastModified(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return next;
    }

    // --- PHOTOS (CLASSIFIED & UNCLASSIFIED) ---
    public JSONObject insertPhotoRecord(
            PhotoFileStore.SavedImageResult img,
            String status,
            String reportId,
            String findingId,
            String caption,
            long capturedAt,
            PhotoFileStore fileStore
    ) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        long cap = capturedAt > 0 ? capturedAt : now;
        String finalStatus = "CLASSIFIED".equals(status) ? "CLASSIFIED" : "UNCLASSIFIED";
        SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm", Locale.US);

        ContentValues cv = new ContentValues();
        cv.put("id", img.photoId);
        cv.put("status", finalStatus);
        if (reportId != null && !reportId.isEmpty()) cv.put("report_id", reportId);
        else cv.putNull("report_id");
        if (findingId != null && !findingId.isEmpty()) cv.put("finding_id", findingId);
        else cv.putNull("finding_id");
        cv.put("file_path", img.filePath);
        cv.putNull("annotated_path");
        cv.put("thumb_path", img.thumbPath);
        cv.put("original_name", img.originalName);
        cv.put("mime_type", img.mimeType);
        cv.put("file_size", img.fileSize);
        cv.put("width", img.width);
        cv.put("height", img.height);
        cv.put("sha256", img.sha256);
        cv.put("caption", caption != null ? caption : "");
        cv.put("captured_at", cap);
        cv.put("timestamp_label", timeFmt.format(new Date(cap)));
        cv.put("sort_order", 0);
        cv.put("created_at", now);
        cv.put("updated_at", now);

        db.beginTransaction();
        try {
            db.insertWithOnConflict("photos", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            touchLastModified(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return getPhotoById(img.photoId, fileStore);
    }

    public JSONObject getPhotoById(String photoId, PhotoFileStore fileStore) throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.query("photos", null, "id = ?", new String[]{photoId}, null, null, null)) {
            if (c.moveToFirst()) {
                return cursorToPhoto(c, fileStore);
            }
        }
        return null;
    }

    public JSONArray getPhotos(String status, String findingId, String reportId, PhotoFileStore fileStore) throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        List<String> clauses = new ArrayList<>();
        List<String> args = new ArrayList<>();
        if (status != null && !status.isEmpty()) {
            clauses.add("status = ?");
            args.add(status);
        }
        if (findingId != null && !findingId.isEmpty()) {
            clauses.add("finding_id = ?");
            args.add(findingId);
        }
        if (reportId != null && !reportId.isEmpty()) {
            clauses.add("report_id = ?");
            args.add(reportId);
        }
        String where = clauses.isEmpty() ? null : String.join(" AND ", clauses);
        String order = "UNCLASSIFIED".equals(status) ? "captured_at DESC" : "sort_order ASC, captured_at DESC";

        JSONArray arr = new JSONArray();
        try (Cursor c = db.query("photos", null, where, args.isEmpty() ? null : args.toArray(new String[0]), null, null, order)) {
            while (c.moveToNext()) {
                arr.put(cursorToPhoto(c, fileStore));
            }
        }
        return arr;
    }

    public JSONObject updatePhotoAnnotation(String photoId, String annotatedRelPath, PhotoFileStore fileStore) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("annotated_path", annotatedRelPath);
        cv.put("updated_at", System.currentTimeMillis());
        db.update("photos", cv, "id = ?", new String[]{photoId});
        touchLastModified(db);
        return getPhotoById(photoId, fileStore);
    }

    /**
     * Atomically classifies 1 or more UNCLASSIFIED photos into an existing or newly created Finding.
     * - Zero file duplication
     * - Zero file deletion
     * - Full SQLite transaction rollback on any failure (photos remain UNCLASSIFIED)
     */
    public JSONObject classifyPhotosTransaction(
            List<String> photoIds,
            String reportId,
            String areaIdOpt,
            String areaNameOpt,
            String areaDateOpt,
            String targetFindingIdOpt,
            JSONObject newFindingOpt,
            PhotoFileStore fileStore
    ) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        String finalFindingId;
        int classifiedCount = 0;

        db.beginTransaction();
        try {
            // 1. Verify report exists
            String reportUnit = "SHE";
            try (Cursor rc = db.query("reports", new String[]{"id", "unit"}, "id = ?", new String[]{reportId}, null, null, null)) {
                if (!rc.moveToFirst()) {
                    throw new IllegalStateException("Báo cáo đích không tồn tại.");
                }
                reportUnit = rc.getString(1);
            }

            // 2. Ensure target area
            String cleanAreaName = (areaNameOpt != null && !areaNameOpt.trim().isEmpty())
                    ? areaNameOpt.trim()
                    : "Khu vực chung";
            String areaId = ensureAreaInTransaction(db, reportId, areaIdOpt, cleanAreaName, areaDateOpt);

            // 3. Resolve existing or create new Finding
            if (targetFindingIdOpt != null && !targetFindingIdOpt.isEmpty()) {
                try (Cursor fc = db.query("findings", new String[]{"id"}, "id = ?", new String[]{targetFindingIdOpt}, null, null, null)) {
                    if (!fc.moveToFirst()) {
                        throw new IllegalStateException("Finding đích không tồn tại.");
                    }
                }
                finalFindingId = targetFindingIdOpt;
            } else {
                JSONObject profile = getProfile();
                String defaultInspector = profile.optString("name", "Trịnh Văn Sơn")
                        + (profile.optString("unit", "").isEmpty() ? "" : " (" + profile.optString("unit") + ")");
                finalFindingId = (newFindingOpt != null && !newFindingOpt.optString("id", "").isEmpty())
                        ? newFindingOpt.optString("id")
                        : generateNextFindingId(reportId, reportUnit);

                ContentValues fcv = new ContentValues();
                fcv.put("id", finalFindingId);
                fcv.put("report_id", reportId);
                fcv.put("area_id", areaId);
                fcv.put("area_name", cleanAreaName);
                fcv.put("equipment", newFindingOpt != null ? newFindingOpt.optString("equipment", "") : "");
                String desc = newFindingOpt != null ? newFindingOpt.optString("findingDescription", "").trim() : "";
                fcv.put("finding_description", desc.isEmpty() ? "Ghi nhận hiện trường bằng hình ảnh" : desc);
                fcv.put("priority", normalizePriority(newFindingOpt != null ? newFindingOpt.optString("priority", "TYPE 3") : "TYPE 3"));
                fcv.put("recommendation", newFindingOpt != null ? newFindingOpt.optString("recommendation", "") : "");
                String insp = newFindingOpt != null ? newFindingOpt.optString("inspectedBy", "").trim() : "";
                fcv.put("inspected_by", insp.isEmpty() ? defaultInspector : insp);
                String fDate = (newFindingOpt != null && !newFindingOpt.optString("date", "").isEmpty())
                        ? newFindingOpt.optString("date")
                        : (areaDateOpt != null && !areaDateOpt.isEmpty() ? areaDateOpt : todayIso());
                fcv.put("date", fDate);
                fcv.put("status", "Open");
                fcv.put("notes", "");
                fcv.put("created_time", now);
                fcv.put("updated_at", now);
                db.insertOrThrow("findings", null, fcv);
            }

            // 4. Determine next sort_order
            int nextSort = 0;
            try (Cursor sc = db.rawQuery("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM photos WHERE finding_id = ?", new String[]{finalFindingId})) {
                if (sc.moveToFirst()) nextSort = sc.getInt(0);
            }

            // 5. Link each photo atomically — prevent hijacking photos of another finding
            for (String pid : photoIds) {
                try (Cursor pc = db.query("photos", new String[]{"status", "finding_id", "original_name"}, "id = ?", new String[]{pid}, null, null, null)) {
                    if (!pc.moveToFirst()) {
                        throw new IllegalStateException("Không tìm thấy ảnh ID: " + pid);
                    }
                    String curStatus = pc.getString(0);
                    String curFinding = pc.getString(1);
                    if ("CLASSIFIED".equals(curStatus) && curFinding != null && !curFinding.equals(finalFindingId)) {
                        throw new IllegalStateException("Ảnh " + pc.getString(2) + " đã thuộc Finding khác.");
                    }
                }
                ContentValues pcv = new ContentValues();
                pcv.put("status", "CLASSIFIED");
                pcv.put("report_id", reportId);
                pcv.put("finding_id", finalFindingId);
                pcv.put("sort_order", nextSort++);
                pcv.put("updated_at", now);
                db.update("photos", pcv, "id = ?", new String[]{pid});
                classifiedCount++;
            }

            ContentValues rcv = new ContentValues();
            rcv.put("updated_at", now);
            db.update("reports", rcv, "id = ?", new String[]{reportId});
            touchLastModified(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }

        // Read back hydrated finding
        JSONObject hydratedFinding = null;
        JSONArray allRepFindings = getFindings(reportId, fileStore);
        for (int i = 0; i < allRepFindings.length(); i++) {
            JSONObject item = allRepFindings.getJSONObject(i);
            if (finalFindingId.equals(item.getString("id"))) {
                hydratedFinding = item;
                break;
            }
        }
        JSONObject res = new JSONObject();
        res.put("finding", hydratedFinding);
        res.put("classifiedCount", classifiedCount);
        return res;
    }

    public void unlinkPhotoToUnclassified(String photoId) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = new ContentValues();
            cv.put("status", "UNCLASSIFIED");
            cv.putNull("finding_id");
            cv.putNull("report_id");
            cv.put("sort_order", 0);
            cv.put("updated_at", System.currentTimeMillis());
            db.update("photos", cv, "id = ?", new String[]{photoId});
            touchLastModified(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public List<String> deletePhotoRecordAndCollectPaths(String photoId) {
        SQLiteDatabase db = getWritableDatabase();
        List<String> filesToDelete = new ArrayList<>();
        db.beginTransaction();
        try {
            String[] triple = null;
            try (Cursor c = db.query("photos", new String[]{"file_path", "annotated_path", "thumb_path"},
                    "id = ?", new String[]{photoId}, null, null, null)) {
                if (c.moveToFirst()) {
                    triple = new String[]{c.getString(0), c.getString(1), c.getString(2)};
                }
            }
            db.delete("photos", "id = ?", new String[]{photoId});
            touchLastModified(db);

            if (triple != null) {
                for (String path : triple) {
                    if (path != null && !path.isEmpty() && !isFilePathReferenced(db, path)) {
                        filesToDelete.add(path);
                    }
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return filesToDelete;
    }

    // --- BACKUP HISTORY ---
    public JSONArray getBackupHistory() throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        JSONArray arr = new JSONArray();
        try (Cursor c = db.query("backup_history", null, null, null, null, null, "created_at DESC", "30")) {
            while (c.moveToNext()) {
                JSONObject o = new JSONObject();
                o.put("id", c.getString(c.getColumnIndexOrThrow("id")));
                o.put("provider", c.getString(c.getColumnIndexOrThrow("provider")));
                o.put("fileName", c.getString(c.getColumnIndexOrThrow("file_name")));
                o.put("remoteFileId", c.isNull(c.getColumnIndexOrThrow("remote_file_id")) ? JSONObject.NULL : c.getString(c.getColumnIndexOrThrow("remote_file_id")));
                o.put("backupVersion", c.getString(c.getColumnIndexOrThrow("backup_version")));
                o.put("reportsCount", c.getInt(c.getColumnIndexOrThrow("reports_count")));
                o.put("findingsCount", c.getInt(c.getColumnIndexOrThrow("findings_count")));
                o.put("photosCount", c.getInt(c.getColumnIndexOrThrow("photos_count")));
                o.put("unclassifiedPhotosCount", c.getInt(c.getColumnIndexOrThrow("unclassified_photos_count")));
                o.put("sizeBytes", c.getLong(c.getColumnIndexOrThrow("size_bytes")));
                o.put("sha256", c.getString(c.getColumnIndexOrThrow("sha256")));
                o.put("status", c.getString(c.getColumnIndexOrThrow("status")));
                o.put("errorMessage", c.isNull(c.getColumnIndexOrThrow("error_message")) ? JSONObject.NULL : c.getString(c.getColumnIndexOrThrow("error_message")));
                o.put("createdAt", c.getLong(c.getColumnIndexOrThrow("created_at")));
                arr.put(o);
            }
        }
        return arr;
    }

    public void addBackupHistory(JSONObject rec) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("id", rec.optString("id", "bkp-" + System.currentTimeMillis()));
        cv.put("provider", rec.optString("provider", "LOCAL_ZIP"));
        cv.put("file_name", rec.optString("fileName", "backup.zip"));
        if (rec.isNull("remoteFileId")) cv.putNull("remote_file_id");
        else cv.put("remote_file_id", rec.optString("remoteFileId", ""));
        cv.put("backup_version", rec.optString("backupVersion", "3.0-android-sqlite"));
        cv.put("reports_count", rec.optInt("reportsCount", 0));
        cv.put("findings_count", rec.optInt("findingsCount", 0));
        cv.put("photos_count", rec.optInt("photosCount", 0));
        cv.put("unclassified_photos_count", rec.optInt("unclassifiedPhotosCount", 0));
        cv.put("size_bytes", rec.optLong("sizeBytes", 0));
        cv.put("sha256", rec.optString("sha256", ""));
        cv.put("status", rec.optString("status", "SUCCESS"));
        if (rec.isNull("errorMessage")) cv.putNull("error_message");
        else cv.put("error_message", rec.optString("errorMessage", ""));
        cv.put("created_at", rec.optLong("createdAt", System.currentTimeMillis()));
        db.insertWithOnConflict("backup_history", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    // --- HEALTH & EXPORT SNAPSHOT ---
    public JSONObject getStorageHealth(PhotoFileStore fileStore) throws JSONException {
        SQLiteDatabase db = getReadableDatabase();
        int reportsCount = countRows(db, "reports", null, null);
        int areasCount = countRows(db, "areas", null, null);
        int findingsCount = countRows(db, "findings", null, null);
        int photosCount = countRows(db, "photos", null, null);
        int unclassifiedCount = countRows(db, "photos", "status = 'UNCLASSIFIED'", null);
        int classifiedCount = photosCount - unclassifiedCount;

        long photosBytes = fileStore.getTotalPhotosDiskBytes();
        File dbFile = getDatabaseFile();
        long dbBytes = dbFile.exists() ? dbFile.length() : 0L;
        long freeBytes = fileStore.getFreeSpaceBytes();
        String integrity = runIntegrityCheck();
        boolean integrityOk = "ok".equalsIgnoreCase(integrity);
        boolean isLow = freeBytes < PhotoFileStore.LOW_STORAGE_WARNING_BYTES;
        boolean isOver500 = (photosBytes + dbBytes) >= 500L * 1024L * 1024L;

        JSONObject o = new JSONObject();
        o.put("reportsCount", reportsCount);
        o.put("areasCount", areasCount);
        o.put("findingsCount", findingsCount);
        o.put("photosCount", photosCount);
        o.put("unclassifiedPhotosCount", unclassifiedCount);
        o.put("classifiedPhotosCount", classifiedCount);
        o.put("photosBytes", photosBytes);
        o.put("photosMB", String.format(Locale.US, "%.2f", photosBytes / 1048576.0));
        o.put("databaseBytes", dbBytes);
        o.put("databaseMB", String.format(Locale.US, "%.2f", dbBytes / 1048576.0));
        o.put("freeSpaceBytes", freeBytes);
        o.put("freeSpaceMB", String.format(Locale.US, "%.1f", freeBytes / 1048576.0));
        o.put("isLowStorage", isLow);
        o.put("isOver500MB", isOver500);
        o.put("integrityOk", integrityOk);
        o.put("integrityMessage", integrity);
        o.put("schemaVersion", DATABASE_VERSION);
        if (isLow) {
            o.put("warningMessage", "Bộ nhớ điện thoại gần đầy. Nên sao lưu ZIP ngay.");
        } else if (isOver500) {
            o.put("warningMessage", "Dung lượng ảnh vượt 500 MB. Nên sao lưu định kỳ.");
        }
        return o;
    }

    public JSONObject exportPortableJsonSnapshot() throws JSONException {
        JSONObject out = new JSONObject();
        out.put("version", "3.0-android-sqlite");
        out.put("exportedAt", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date()));
        out.put("profile", getProfile());
        out.put("reports", getReports());
        out.put("areas", getAreas(null));

        SQLiteDatabase db = getReadableDatabase();
        JSONArray findingsArr = new JSONArray();
        try (Cursor c = db.query("findings", null, null, null, null, null, "created_time DESC")) {
            while (c.moveToNext()) {
                findingsArr.put(cursorToFinding(c));
            }
        }
        out.put("findings", findingsArr);

        JSONArray photosArr = new JSONArray();
        try (Cursor c = db.query("photos", null, null, null, null, null, "captured_at DESC")) {
            while (c.moveToNext()) {
                photosArr.put(cursorToPhoto(c, null));
            }
        }
        out.put("photos", photosArr);
        return out;
    }

    // --- HELPERS ---
    private String ensureAreaInTransaction(
            SQLiteDatabase db,
            String reportId,
            String areaIdOpt,
            String areaName,
            String areaDateOpt
    ) {
        if (areaIdOpt != null && !areaIdOpt.isEmpty()) {
            try (Cursor c = db.query("areas", new String[]{"id"}, "id = ? AND report_id = ?", new String[]{areaIdOpt, reportId}, null, null, null)) {
                if (c.moveToFirst()) return c.getString(0);
            }
        }
        try (Cursor c = db.rawQuery(
                "SELECT id FROM areas WHERE report_id = ? AND LOWER(TRIM(name)) = LOWER(?)",
                new String[]{reportId, areaName.trim()})) {
            if (c.moveToFirst()) return c.getString(0);
        }
        long now = System.currentTimeMillis();
        String newId = "area-" + now + "-" + UUID.randomUUID().toString().substring(0, 4);
        ContentValues cv = new ContentValues();
        cv.put("id", newId);
        cv.put("report_id", reportId);
        cv.put("name", areaName.trim());
        cv.put("date", (areaDateOpt != null && !areaDateOpt.isEmpty()) ? areaDateOpt : todayIso());
        cv.put("created_at", now);
        cv.put("updated_at", now);
        db.insertOrThrow("areas", null, cv);
        return newId;
    }

    private boolean isFilePathReferenced(SQLiteDatabase db, String path) {
        try (Cursor c = db.rawQuery(
                "SELECT COUNT(*) FROM photos WHERE file_path = ? OR annotated_path = ? OR thumb_path = ?",
                new String[]{path, path, path})) {
            return c.moveToFirst() && c.getInt(0) > 0;
        }
    }

    private int countRows(SQLiteDatabase db, String table, String where, String[] args) {
        String sql = "SELECT COUNT(*) FROM " + table + (where != null ? " WHERE " + where : "");
        try (Cursor c = db.rawQuery(sql, args)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    private JSONObject cursorToReport(Cursor c) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(c.getColumnIndexOrThrow("id")));
        o.put("title", c.getString(c.getColumnIndexOrThrow("title")));
        o.put("unit", c.getString(c.getColumnIndexOrThrow("unit")));
        o.put("date", c.getString(c.getColumnIndexOrThrow("date")));
        o.put("inspectorName", c.getString(c.getColumnIndexOrThrow("inspector_name")));
        o.put("status", c.getString(c.getColumnIndexOrThrow("status")));
        o.put("notes", c.getString(c.getColumnIndexOrThrow("notes")));
        o.put("createdAt", c.getLong(c.getColumnIndexOrThrow("created_at")));
        o.put("updatedAt", c.getLong(c.getColumnIndexOrThrow("updated_at")));
        return o;
    }

    private JSONObject cursorToArea(Cursor c) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(c.getColumnIndexOrThrow("id")));
        o.put("reportId", c.getString(c.getColumnIndexOrThrow("report_id")));
        o.put("name", c.getString(c.getColumnIndexOrThrow("name")));
        o.put("date", c.getString(c.getColumnIndexOrThrow("date")));
        o.put("createdAt", c.getLong(c.getColumnIndexOrThrow("created_at")));
        o.put("updatedAt", c.getLong(c.getColumnIndexOrThrow("updated_at")));
        return o;
    }

    private JSONObject cursorToFinding(Cursor c) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(c.getColumnIndexOrThrow("id")));
        o.put("reportId", c.getString(c.getColumnIndexOrThrow("report_id")));
        o.put("areaId", c.isNull(c.getColumnIndexOrThrow("area_id")) ? "" : c.getString(c.getColumnIndexOrThrow("area_id")));
        o.put("areaName", c.getString(c.getColumnIndexOrThrow("area_name")));
        o.put("equipment", c.getString(c.getColumnIndexOrThrow("equipment")));
        o.put("findingDescription", c.getString(c.getColumnIndexOrThrow("finding_description")));
        o.put("priority", c.getString(c.getColumnIndexOrThrow("priority")));
        o.put("recommendation", c.getString(c.getColumnIndexOrThrow("recommendation")));
        o.put("inspectedBy", c.getString(c.getColumnIndexOrThrow("inspected_by")));
        o.put("date", c.getString(c.getColumnIndexOrThrow("date")));
        o.put("status", c.getString(c.getColumnIndexOrThrow("status")));
        o.put("notes", c.getString(c.getColumnIndexOrThrow("notes")));
        o.put("createdTime", c.getLong(c.getColumnIndexOrThrow("created_time")));
        o.put("updatedAt", c.getLong(c.getColumnIndexOrThrow("updated_at")));
        return o;
    }

    private JSONObject cursorToPhoto(Cursor c, PhotoFileStore fileStore) throws JSONException {
        JSONObject o = new JSONObject();
        String relFile = c.getString(c.getColumnIndexOrThrow("file_path"));
        String relAnn = c.isNull(c.getColumnIndexOrThrow("annotated_path")) ? null : c.getString(c.getColumnIndexOrThrow("annotated_path"));
        String relThumb = c.isNull(c.getColumnIndexOrThrow("thumb_path")) ? null : c.getString(c.getColumnIndexOrThrow("thumb_path"));

        o.put("id", c.getString(c.getColumnIndexOrThrow("id")));
        o.put("status", c.getString(c.getColumnIndexOrThrow("status")));
        o.put("reportId", c.isNull(c.getColumnIndexOrThrow("report_id")) ? JSONObject.NULL : c.getString(c.getColumnIndexOrThrow("report_id")));
        o.put("findingId", c.isNull(c.getColumnIndexOrThrow("finding_id")) ? JSONObject.NULL : c.getString(c.getColumnIndexOrThrow("finding_id")));
        o.put("filePath", relFile);
        o.put("annotatedPath", relAnn != null ? relAnn : JSONObject.NULL);
        o.put("thumbPath", relThumb != null ? relThumb : JSONObject.NULL);
        if (fileStore != null) {
            o.put("displayUrl", fileStore.getAbsolutePathForRelative(relFile));
            if (relAnn != null) o.put("annotatedDisplayUrl", fileStore.getAbsolutePathForRelative(relAnn));
            if (relThumb != null) o.put("thumbDisplayUrl", fileStore.getAbsolutePathForRelative(relThumb));
        }
        o.put("originalName", c.getString(c.getColumnIndexOrThrow("original_name")));
        o.put("mimeType", c.getString(c.getColumnIndexOrThrow("mime_type")));
        o.put("fileSize", c.getLong(c.getColumnIndexOrThrow("file_size")));
        o.put("width", c.getInt(c.getColumnIndexOrThrow("width")));
        o.put("height", c.getInt(c.getColumnIndexOrThrow("height")));
        o.put("sha256", c.getString(c.getColumnIndexOrThrow("sha256")));
        o.put("caption", c.getString(c.getColumnIndexOrThrow("caption")));
        o.put("capturedAt", c.getLong(c.getColumnIndexOrThrow("captured_at")));
        o.put("timestampLabel", c.getString(c.getColumnIndexOrThrow("timestamp_label")));
        o.put("sortOrder", c.getInt(c.getColumnIndexOrThrow("sort_order")));
        o.put("createdAt", c.getLong(c.getColumnIndexOrThrow("created_at")));
        o.put("updatedAt", c.getLong(c.getColumnIndexOrThrow("updated_at")));
        return o;
    }

    public static String normalizePriority(String p) {
        if (p == null) return "TYPE 3";
        String up = p.trim().toUpperCase(Locale.ROOT);
        if ("TYPE 1".equals(up) || "P1".equals(up) || "1".equals(up)) return "TYPE 1";
        if ("TYPE 2".equals(up) || "P2".equals(up) || "2".equals(up)) return "TYPE 2";
        if ("THEO DÕI".equals(up) || "THEO DOI".equals(up) || "FOLLOW-UP".equals(up)) return "THEO DÕI";
        return "TYPE 3";
    }

    public static String todayIso() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    public void ensureReceivedReportsTable() {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL("CREATE TABLE IF NOT EXISTS received_reports (" +
                "id TEXT PRIMARY KEY," +
                "file_name TEXT NOT NULL," +
                "original_name TEXT NOT NULL," +
                "file_path TEXT NOT NULL," +
                "mime_type TEXT NOT NULL," +
                "size_bytes INTEGER NOT NULL DEFAULT 0," +
                "sha256 TEXT NOT NULL," +
                "sender_name TEXT DEFAULT ''," +
                "sender_platform TEXT DEFAULT ''," +
                "received_at INTEGER NOT NULL" +
                ");");
    }

    public JSONObject insertReceivedReport(JSONObject rec) throws JSONException {
        ensureReceivedReportsTable();
        SQLiteDatabase db = getWritableDatabase();
        String id = rec.optString("id", "rcv-rep-" + System.currentTimeMillis() + "-" + (int) (Math.random() * 9999));
        ContentValues cv = new ContentValues();
        cv.put("id", id);
        cv.put("file_name", rec.getString("fileName"));
        cv.put("original_name", rec.optString("originalName", rec.getString("fileName")));
        cv.put("file_path", rec.getString("filePath"));
        cv.put("mime_type", rec.optString("mimeType", "application/octet-stream"));
        cv.put("size_bytes", rec.optLong("sizeBytes", 0L));
        cv.put("sha256", rec.optString("sha256", ""));
        cv.put("sender_name", rec.optString("senderName", ""));
        cv.put("sender_platform", rec.optString("senderPlatform", ""));
        cv.put("received_at", rec.optLong("receivedAt", System.currentTimeMillis()));
        db.insertWithOnConflict("received_reports", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
        touchLastModified(db);
        rec.put("id", id);
        return rec;
    }

    public JSONArray listReceivedReports() throws JSONException {
        ensureReceivedReportsTable();
        SQLiteDatabase db = getReadableDatabase();
        JSONArray arr = new JSONArray();
        try (Cursor c = db.rawQuery(
                "SELECT id, file_name, original_name, file_path, mime_type, size_bytes, sha256, sender_name, sender_platform, received_at FROM received_reports ORDER BY received_at DESC",
                null
        )) {
            while (c.moveToNext()) {
                String fp = c.getString(3);
                if (!new java.io.File(fp).exists()) continue;
                JSONObject o = new JSONObject();
                o.put("id", c.getString(0));
                o.put("fileName", c.getString(1));
                o.put("originalName", c.getString(2));
                o.put("filePath", fp);
                o.put("mimeType", c.getString(4));
                o.put("sizeBytes", c.getLong(5));
                o.put("sha256", c.getString(6));
                o.put("senderName", c.getString(7));
                o.put("senderPlatform", c.getString(8));
                o.put("receivedAt", c.getLong(9));
                arr.put(o);
            }
        }
        return arr;
    }

    public void deleteReceivedReport(String id) {
        ensureReceivedReportsTable();
        SQLiteDatabase db = getWritableDatabase();
        try (Cursor c = db.rawQuery("SELECT file_path FROM received_reports WHERE id = ?", new String[]{id})) {
            if (c.moveToFirst()) {
                String fp = c.getString(0);
                if (fp != null) {
                    //noinspection ResultOfMethodCallIgnored
                    new java.io.File(fp).delete();
                }
            }
        }
        db.delete("received_reports", "id = ?", new String[]{id});
        touchLastModified(db);
    }

    public JSONObject insertExactUnclassifiedPhoto(
            String photoId,
            String relFilePath,
            String relThumbPath,
            String originalName,
            String mimeType,
            long fileSize,
            int width,
            int height,
            String sha256,
            String caption,
            long capturedAt,
            PhotoFileStore fileStore
    ) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        ContentValues cv = new ContentValues();
        cv.put("id", photoId);
        cv.put("status", "UNCLASSIFIED");
        cv.putNull("report_id");
        cv.putNull("finding_id");
        cv.put("file_path", relFilePath);
        cv.putNull("annotated_path");
        if (relThumbPath != null) cv.put("thumb_path", relThumbPath); else cv.putNull("thumb_path");
        cv.put("original_name", originalName);
        cv.put("mime_type", mimeType);
        cv.put("file_size", fileSize);
        cv.put("width", width);
        cv.put("height", height);
        cv.put("sha256", sha256 != null ? sha256 : "");
        cv.put("caption", caption != null ? caption : "");
        cv.put("captured_at", capturedAt > 0 ? capturedAt : now);
        cv.put("timestamp_label", new SimpleDateFormat("HH:mm", Locale.US).format(new Date(capturedAt > 0 ? capturedAt : now)));
        cv.put("sort_order", 0);
        cv.put("created_at", now);
        cv.put("updated_at", now);
        db.insertWithOnConflict("photos", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
        touchLastModified(db);

        try (Cursor c = db.rawQuery("SELECT * FROM photos WHERE id = ?", new String[]{photoId})) {
            if (c.moveToFirst()) {
                return cursorToPhoto(c, fileStore);
            }
        }
        return new JSONObject().put("id", photoId);
    }
}

package com.sungroup.ridereportnotes.plugins;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.sungroup.ridereportnotes.BuildConfig;
import com.sungroup.ridereportnotes.lan.LanShareProtocol;
import com.sungroup.ridereportnotes.storage.PhotoFileStore;
import com.sungroup.ridereportnotes.storage.RideDatabaseHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Capacitor Plugin for Direct LAN P2P Data Sharing (Android <-> Android & Android <-> Windows).
 * Uses unified RRN-LAN-V1 protocol (ECDH P-256 + HKDF-SHA256 + AES-256-GCM + SHA-256).
 */
@CapacitorPlugin(name = "RideLanShare")
public class RideLanSharePlugin extends Plugin implements LanShareProtocol.EventListener {

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private LanShareProtocol protocol;
    private RideDatabaseHelper dbHelper;
    private PhotoFileStore fileStore;
    private File reportsVaultDir;
    private File sendStageDir;
    private WifiManager.MulticastLock multicastLock;
    private WifiManager.WifiLock wifiLock;
    private volatile boolean discoveryActive = false;

    @Override
    public void load() {
        Context ctx = getContext();
        dbHelper = RideDatabaseHelper.getInstance(ctx);
        fileStore = new PhotoFileStore(ctx);
        reportsVaultDir = new File(ctx.getFilesDir(), "reports_vault");
        //noinspection ResultOfMethodCallIgnored
        reportsVaultDir.mkdirs();
        sendStageDir = new File(ctx.getCacheDir(), "lan_send_stage");
        //noinspection ResultOfMethodCallIgnored
        sendStageDir.mkdirs();
        File receiveStageDir = new File(ctx.getCacheDir(), "lan_receive_stage");
        //noinspection ResultOfMethodCallIgnored
        receiveStageDir.mkdirs();
        File photosDir = new File(ctx.getFilesDir(), "photos");
        //noinspection ResultOfMethodCallIgnored
        photosDir.mkdirs();

        String modelName = Build.MANUFACTURER + " " + Build.MODEL;
        protocol = new LanShareProtocol(
                modelName.trim(),
                "android",
                BuildConfig.VERSION_NAME,
                reportsVaultDir,
                photosDir,
                receiveStageDir,
                LanShareProtocol.DISCOVERY_PORT,
                LanShareProtocol.DEFAULT_TCP_PORT,
                this
        );
    }

    private void acquireMulticastLock() {
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return;
            if (multicastLock == null) {
                multicastLock = wm.createMulticastLock("RideReportNotes_LAN_Share");
                multicastLock.setReferenceCounted(false);
            }
            if (!multicastLock.isHeld()) {
                multicastLock.acquire();
            }
            if (wifiLock == null) {
                int lockMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(lockMode, "RideReportNotes_LAN_Wifi");
                wifiLock.setReferenceCounted(false);
            }
            if (!wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseMulticastLockIfIdle() {
        try {
            if (!discoveryActive && (protocol == null || !protocol.isReceiveActive())) {
                if (multicastLock != null && multicastLock.isHeld()) {
                    multicastLock.release();
                }
                if (wifiLock != null && wifiLock.isHeld()) {
                    wifiLock.release();
                }
            }
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void getLocalInfo(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(protocol.getLocalInfo()));
        } catch (Exception e) {
            call.reject(e.getMessage(), e);
        }
    }

    @PluginMethod
    public void startReceive(PluginCall call) {
        executor.execute(() -> {
            try {
                acquireMulticastLock();
                JSONObject info = protocol.startReceiveMode();
                call.resolve(JSObject.fromJSONObject(info));
            } catch (Exception e) {
                call.reject("Không thể bật chế độ nhận dữ liệu: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void stopReceive(PluginCall call) {
        executor.execute(() -> {
            try {
                protocol.stopReceiveMode();
                releaseMulticastLockIfIdle();
                call.resolve(JSObject.fromJSONObject(protocol.getLocalInfo()));
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        executor.execute(() -> {
            try {
                discoveryActive = true;
                acquireMulticastLock();
                protocol.startDiscovery();
                JSObject ret = new JSObject();
                ret.put("peers", toJsArray(protocol.getDiscoveredPeers()));
                call.resolve(ret);
            } catch (Exception e) {
                discoveryActive = false;
                releaseMulticastLockIfIdle();
                call.reject("Không thể quét thiết bị trên mạng Wi-Fi: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        executor.execute(() -> {
            discoveryActive = false;
            protocol.stopDiscovery();
            releaseMulticastLockIfIdle();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getPeers(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("peers", toJsArray(protocol.getDiscoveredPeers()));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage(), e);
        }
    }

    @PluginMethod
    public void respondConsent(PluginCall call) {
        String transferId = call.getString("transferId", "");
        boolean accepted = Boolean.TRUE.equals(call.getBoolean("accepted", false));
        boolean ok = protocol.respondToConsent(transferId, accepted);
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickReportFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "application/pdf",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "application/vnd.ms-excel",
                "application/msword",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        });
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "onPickReportsResult");
    }

    @ActivityCallback
    private void onPickReportsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            ret.put("files", new JSArray());
            call.resolve(ret);
            return;
        }
        Intent data = result.getData();
        List<Uri> uris = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                uris.add(clip.getItemAt(i).getUri());
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }

        executor.execute(() -> {
            try {
                JSArray arr = new JSArray();
                for (Uri uri : uris) {
                    String name = queryDisplayName(uri);
                    String mime = getContext().getContentResolver().getType(uri);
                    File staged = new File(sendStageDir, System.currentTimeMillis() + "-" + name.replaceAll("[^a-zA-Z0-9._-]", "_"));
                    try (InputStream is = getContext().getContentResolver().openInputStream(uri);
                         FileOutputStream fos = new FileOutputStream(staged)) {
                        if (is == null) continue;
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = is.read(buf)) > 0) fos.write(buf, 0, n);
                    }
                    JSObject fObj = new JSObject();
                    fObj.put("filePath", staged.getAbsolutePath());
                    fObj.put("fileName", name);
                    fObj.put("sizeBytes", staged.length());
                    fObj.put("mimeType", mime != null ? mime : "application/octet-stream");
                    fObj.put("category", "report");
                    arr.put(fObj);
                }
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("files", arr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Không thể đọc tệp báo cáo đã chọn: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void sendItems(PluginCall call) {
        String targetIp = call.getString("targetIp", "");
        Integer targetPort = call.getInt("targetPort", LanShareProtocol.DEFAULT_TCP_PORT);
        JSArray rawItems = call.getArray("items");
        if (targetIp.isEmpty() || rawItems == null || rawItems.length() == 0) {
            call.reject("Thiếu địa chỉ thiết bị nhận hoặc danh sách tệp cần gửi.");
            return;
        }

        executor.execute(() -> {
            try {
                List<LanShareProtocol.SendItem> sendList = new ArrayList<>();
                for (int i = 0; i < rawItems.length(); i++) {
                    JSONObject obj = rawItems.getJSONObject(i);
                    String category = obj.getString("category");
                    LanShareProtocol.SendItem it = new LanShareProtocol.SendItem();
                    it.itemId = obj.optString("itemId", "item-" + (i + 1));
                    it.category = category;

                    if ("unclassified_photo".equals(category) && obj.has("photoId")) {
                        // Read EXACT original photo file from App Storage (ZERO re-compression!)
                        JSONObject photoRec = dbHelper.getPhotoById(obj.getString("photoId"), fileStore);
                        if (photoRec == null) continue;
                        File origFile = fileStore.resolveRelativeFile(photoRec.getString("filePath"));
                        if (!origFile.exists()) continue;
                        it.file = origFile;
                        it.fileName = photoRec.optString("originalName", origFile.getName());
                        it.mimeType = photoRec.optString("mimeType", "image/jpeg");
                        it.sha256 = photoRec.optString("sha256", "");
                        JSONObject meta = new JSONObject();
                        meta.put("originalName", it.fileName);
                        meta.put("capturedAt", photoRec.optLong("capturedAt", System.currentTimeMillis()));
                        meta.put("width", photoRec.optInt("width", 0));
                        meta.put("height", photoRec.optInt("height", 0));
                        meta.put("caption", photoRec.optString("caption", ""));
                        it.metadata = meta;
                    } else {
                        File f = new File(obj.getString("filePath"));
                        it.file = f;
                        it.fileName = obj.optString("fileName", f.getName());
                        it.mimeType = obj.optString("mimeType", "application/octet-stream");
                        it.metadata = obj.optJSONObject("metadata");
                    }
                    sendList.add(it);
                }

                JSONObject summary = protocol.sendItems(targetIp, targetPort, sendList);
                call.resolve(JSObject.fromJSONObject(summary));
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Truyền dữ liệu thất bại.", e);
            }
        });
    }

    @PluginMethod
    public void listReceivedReports(PluginCall call) {
        executor.execute(() -> {
            try {
                JSONArray arr = dbHelper.listReceivedReports();
                JSObject ret = new JSObject();
                ret.put("reports", JSArray.from(arr));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void openReceivedReport(PluginCall call) {
        String fp = call.getString("filePath", "");
        String mime = call.getString("mimeType", "*/*");
        try {
            File f = new File(fp).getCanonicalFile();
            String vaultCanon = reportsVaultDir.getCanonicalPath();
            if (!f.getPath().startsWith(vaultCanon + File.separator) || !f.exists()) {
                call.reject("Tệp báo cáo không hợp lệ hoặc nằm ngoài Kho báo cáo.");
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
            viewIntent.setDataAndType(uri, mime);
            viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(viewIntent, "Mở báo cáo"));
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Không thể mở tệp báo cáo: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void deleteReceivedReport(PluginCall call) {
        String id = call.getString("id", "");
        executor.execute(() -> {
            dbHelper.deleteReceivedReport(id);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void stageBase64ForSend(PluginCall call) {
        String fileName = call.getString("fileName", "report.xlsx");
        String base64Data = call.getString("base64Data", "");
        String category = call.getString("category", "report");
        executor.execute(() -> {
            try {
                String clean = base64Data;
                int comma = clean.indexOf(',');
                if (comma >= 0 && clean.startsWith("data:")) clean = clean.substring(comma + 1);
                byte[] bytes = android.util.Base64.decode(clean, android.util.Base64.DEFAULT);
                File out = new File(sendStageDir, System.currentTimeMillis() + "-" + fileName.replaceAll("[^a-zA-Z0-9._-]", "_"));
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(bytes);
                }
                JSObject ret = new JSObject();
                ret.put("filePath", out.getAbsolutePath());
                ret.put("sizeBytes", out.length());
                ret.put("category", category);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    /* ==================== LanShareProtocol.EventListener ==================== */

    @Override
    public void onPeersUpdated(List<JSONObject> peers) {
        try {
            JSObject ev = new JSObject();
            ev.put("peers", toJsArray(peers));
            notifyListeners("peers-updated", ev);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onConsentRequest(JSONObject request) {
        try {
            notifyListeners("consent-request", JSObject.fromJSONObject(request));
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onSendAwaitingConsent(JSONObject info) {
        try {
            notifyListeners("send-awaiting-consent", JSObject.fromJSONObject(info));
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onTransferProgress(JSONObject progress) {
        try {
            notifyListeners("transfer-progress", JSObject.fromJSONObject(progress));
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onItemReceived(JSONObject itemRecord) throws Exception {
        if (itemRecord.optBoolean("duplicateSkipped", false)) {
            return;
        }
        String category = itemRecord.getString("category");
        if ("report".equals(category)) {
            JSONObject saved = dbHelper.insertReceivedReport(itemRecord);
            notifyListeners("report-received", JSObject.fromJSONObject(saved));
            return;
        }

        // UNCLASSIFIED PHOTO: preserve 100% original bytes untouched + generate separate UI thumbnail only!
        File savedOrig = new File(itemRecord.getString("filePath"));
        String relFilePath = "photos/" + savedOrig.getName();
        String photoId = "photo-lan-" + System.currentTimeMillis() + "-" + (int) (Math.random() * 9999);

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(savedOrig.getAbsolutePath(), bounds);
        int width = Math.max(0, bounds.outWidth);
        int height = Math.max(0, bounds.outHeight);

        String relThumbPath = generateGridThumbnailOnly(savedOrig, photoId);
        JSONObject meta = itemRecord.optJSONObject("metadata");
        long capturedAt = meta != null ? meta.optLong("capturedAt", System.currentTimeMillis()) : System.currentTimeMillis();
        String caption = meta != null ? meta.optString("caption", "") : "";
        String originalName = itemRecord.optString("originalName", savedOrig.getName());
        String mime = itemRecord.optString("mimeType", "image/jpeg");

        JSONObject inserted = dbHelper.insertExactUnclassifiedPhoto(
                photoId,
                relFilePath,
                relThumbPath,
                originalName,
                mime,
                savedOrig.length(),
                width,
                height,
                itemRecord.optString("sha256", ""),
                caption,
                capturedAt,
                fileStore
        );
        notifyListeners("photo-received", JSObject.fromJSONObject(inserted));
    }

    private String generateGridThumbnailOnly(File origFile, String photoId) {
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = 4;
            Bitmap bmp = BitmapFactory.decodeFile(origFile.getAbsolutePath(), opts);
            if (bmp == null) return null;
            File thumbsDir = new File(getContext().getFilesDir(), "thumbs");
            //noinspection ResultOfMethodCallIgnored
            thumbsDir.mkdirs();
            File thumbFile = new File(thumbsDir, photoId + "_thumb.jpg");
            try (FileOutputStream fos = new FileOutputStream(thumbFile)) {
                bmp.compress(Bitmap.CompressFormat.JPEG, 78, fos);
            } finally {
                bmp.recycle();
            }
            return "thumbs/" + thumbFile.getName();
        } catch (Exception ignored) {
            return null;
        }
    }

    @Override
    public void onTransferComplete(JSONObject summary) {
        try {
            notifyListeners("transfer-complete", JSObject.fromJSONObject(summary));
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onTransferError(String direction, String message) {
        JSObject ev = new JSObject();
        ev.put("direction", direction);
        ev.put("message", message);
        notifyListeners("transfer-error", ev);
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String n = c.getString(idx);
                    if (n != null && !n.trim().isEmpty()) return n.trim();
                }
            }
        } catch (Exception ignored) {
        }
        return "Report_" + System.currentTimeMillis() + ".xlsx";
    }

    private static JSArray toJsArray(List<JSONObject> list) throws Exception {
        JSArray arr = new JSArray();
        for (JSONObject o : list) {
            arr.put(JSObject.fromJSONObject(o));
        }
        return arr;
    }

    @Override
    protected void handleOnDestroy() {
        if (protocol != null) protocol.shutdown();
        releaseMulticastLockIfIdle();
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}

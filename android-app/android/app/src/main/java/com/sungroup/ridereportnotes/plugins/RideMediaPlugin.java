package com.sungroup.ridereportnotes.plugins;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognizerIntent;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.sungroup.ridereportnotes.storage.PhotoFileStore;
import com.sungroup.ridereportnotes.storage.RideDatabaseHelper;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android Camera, Runtime Permission Manager, Android Photo Picker,
 * Scoped MediaStore Export, and Speech Recognition plugin.
 *
 * Strictly follows Android 14/15 (Xiaomi 14 Ultra HyperOS) privacy rules:
 * - Requests CAMERA permission ONLY when user invokes capture
 * - Detects permanently denied state & provides direct App Settings launcher
 * - Uses Android Photo Picker (API 33+) / ACTION_OPEN_DOCUMENT (API 24-32): ZERO gallery permissions!
 * - Saves photos inside App-Specific Storage: ZERO storage permissions!
 */
@CapacitorPlugin(
        name = "RideMedia",
        permissions = {
                @Permission(alias = "camera", strings = {Manifest.permission.CAMERA})
        }
)
public class RideMediaPlugin extends Plugin {

    private static final String PREFS_NAME = "rrn_permission_prefs";
    private static final String KEY_CAMERA_ASKED = "camera_asked";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private PhotoFileStore fileStore;
    private File pendingCameraTempFile;

    @Override
    public void load() {
        fileStore = new PhotoFileStore(getContext());
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private String computeCameraStatus() {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
            return "granted";
        }
        boolean askedBefore = prefs().getBoolean(KEY_CAMERA_ASKED, false);
        Activity act = getActivity();
        if (askedBefore && act != null
                && !ActivityCompat.shouldShowRequestPermissionRationale(act, Manifest.permission.CAMERA)) {
            return "permanently_denied";
        }
        return askedBefore ? "denied" : "prompt";
    }

    @PluginMethod
    public void checkCameraPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("status", computeCameraStatus());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("status", "granted");
            call.resolve(ret);
            return;
        }
        prefs().edit().putBoolean(KEY_CAMERA_ASKED, true).apply();
        requestPermissionForAlias("camera", call, "onCameraPermissionOnlyResult");
    }

    @PermissionCallback
    private void onCameraPermissionOnlyResult(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("status", computeCameraStatus());
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            Uri uri = Uri.fromParts("package", getContext().getPackageName(), null);
            intent.setData(uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Không thể mở Cài đặt Android: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void capturePhotoToAppStorage(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            prefs().edit().putBoolean(KEY_CAMERA_ASKED, true).apply();
            requestPermissionForAlias("camera", call, "onCaptureCameraPermissionResult");
            return;
        }
        launchSystemCamera(call);
    }

    @PermissionCallback
    private void onCaptureCameraPermissionResult(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchSystemCamera(call);
        } else {
            String status = computeCameraStatus();
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("permissionDenied", true);
            ret.put("permanentlyDenied", "permanently_denied".equals(status));
            call.resolve(ret);
        }
    }

    private void launchSystemCamera(PluginCall call) {
        try {
            fileStore.ensureEnoughFreeSpace(5L * 1024L * 1024L);
            File cacheCamDir = new File(getContext().getCacheDir(), "camera_tmp");
            if (!cacheCamDir.exists()) //noinspection ResultOfMethodCallIgnored
                cacheCamDir.mkdirs();

            pendingCameraTempFile = new File(cacheCamDir, "cap_" + System.currentTimeMillis() + ".jpg");
            String authority = getContext().getPackageName() + ".fileprovider";
            Uri photoUri = FileProvider.getUriForFile(getContext(), authority, pendingCameraTempFile);

            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);

            if (intent.resolveActivity(getContext().getPackageManager()) == null) {
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("error", "Không tìm thấy ứng dụng Camera trên thiết bị.");
                call.resolve(ret);
                return;
            }
            startActivityForResult(call, intent, "onCameraActivityResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void onCameraActivityResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        File rawFile = pendingCameraTempFile;
        pendingCameraTempFile = null;

        if (result.getResultCode() != Activity.RESULT_OK || rawFile == null || !rawFile.exists() || rawFile.length() == 0) {
            if (rawFile != null && rawFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                rawFile.delete();
            }
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        String status = call.getString("status", "UNCLASSIFIED");
        String reportId = call.getString("reportId");
        String findingId = call.getString("findingId");

        executor.execute(() -> {
            try {
                long capturedAt = System.currentTimeMillis();
                PhotoFileStore.SavedImageResult saved = fileStore.saveFromCameraFile(
                        rawFile, PhotoFileStore.generateDefaultPhotoName(capturedAt));
                JSONObject photoRow = RideDatabaseHelper.getInstance(getContext())
                        .insertPhotoRecord(saved, status, reportId, findingId, "", capturedAt, fileStore);
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("photo", JSObject.fromJSONObject(photoRow));
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("error", "Lưu ảnh thất bại: " + e.getMessage());
                call.resolve(ret);
            } finally {
                //noinspection ResultOfMethodCallIgnored
                rawFile.delete();
            }
        });
    }

    /**
     * Uses official Android Photo Picker on Android 13+ (API 33+, including Xiaomi 14 Ultra),
     * falling back to ACTION_OPEN_DOCUMENT on older Android — ZERO gallery permissions needed!
     */
    @PluginMethod
    public void pickPhotosToAppStorage(PluginCall call) {
        boolean multiple = Boolean.TRUE.equals(call.getBoolean("multiple", true));
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
                intent.setType("image/*");
                if (multiple) {
                    int maxPick = Math.min(20, MediaStore.getPickImagesMaxLimit());
                    intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, maxPick);
                }
            } else {
                intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                if (multiple) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
            }
            startActivityForResult(call, intent, "onPickPhotosActivityResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("photos", new JSArray());
            ret.put("error", "Không thể mở bộ chọn ảnh Android: " + e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void onPickPhotosActivityResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            ret.put("photos", new JSArray());
            call.resolve(ret);
            return;
        }

        List<Uri> uris = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }

        if (uris.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            ret.put("photos", new JSArray());
            call.resolve(ret);
            return;
        }

        String status = call.getString("status", "UNCLASSIFIED");
        String reportId = call.getString("reportId");
        String findingId = call.getString("findingId");

        executor.execute(() -> {
            JSArray outPhotos = new JSArray();
            String lastErr = null;
            for (Uri u : uris) {
                try {
                    long now = System.currentTimeMillis();
                    PhotoFileStore.SavedImageResult saved = fileStore.saveFromContentUri(
                            u, PhotoFileStore.generateDefaultPhotoName(now));
                    JSONObject photoRow = RideDatabaseHelper.getInstance(getContext())
                            .insertPhotoRecord(saved, status, reportId, findingId, "", now, fileStore);
                    outPhotos.put(JSObject.fromJSONObject(photoRow));
                } catch (Exception e) {
                    lastErr = e.getMessage();
                }
            }
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("photos", outPhotos);
            if (lastErr != null && outPhotos.length() == 0) {
                ret.put("error", lastErr);
            }
            call.resolve(ret);
        });
    }

    /**
     * Copies a photo from App-Specific Storage into Pictures/RideReportNotes via Scoped MediaStore.
     */
    @PluginMethod
    public void exportPhotoToGallery(PluginCall call) {
        String relPath = call.getString("relativePath");
        String fileName = call.getString("fileName", "RIDE_PHOTO.jpg");
        if (relPath == null || relPath.isEmpty()) {
            call.reject("Missing relativePath");
            return;
        }
        executor.execute(() -> {
            try {
                File src = fileStore.resolveRelativeFile(relPath);
                if (!src.exists()) {
                    throw new IllegalStateException("File ảnh không tồn tại trong bộ nhớ ứng dụng.");
                }
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/RideReportNotes");
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);
                }
                Uri outUri = getContext().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (outUri == null) throw new IllegalStateException("Không thể tạo mục ảnh trong Thư viện.");
                try (FileInputStream fis = new FileInputStream(src);
                     OutputStream os = getContext().getContentResolver().openOutputStream(outUri)) {
                    if (os == null) throw new IllegalStateException("Không thể ghi vào Thư viện ảnh.");
                    byte[] buf = new byte[32768];
                    int n;
                    while ((n = fis.read(buf)) != -1) os.write(buf, 0, n);
                    os.flush();
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Images.Media.IS_PENDING, 0);
                    getContext().getContentResolver().update(outUri, done, null, null);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("savedPath", "Pictures/RideReportNotes/" + fileName);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void startSpeechRecognition(PluginCall call) {
        String lang = call.getString("language", "vi-VN");
        try {
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
            intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "Đọc mô tả lỗi hiện trường...");
            if (intent.resolveActivity(getContext().getPackageManager()) == null) {
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("error", "Thiết bị chưa cài dịch vụ nhận diện giọng nói Google Speech.");
                call.resolve(ret);
                return;
            }
            startActivityForResult(call, intent, "onSpeechResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void onSpeechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        JSObject ret = new JSObject();
        ret.put("cancelled", false);
        ret.put("text", (matches != null && !matches.isEmpty()) ? matches.get(0) : "");
        call.resolve(ret);
    }
}

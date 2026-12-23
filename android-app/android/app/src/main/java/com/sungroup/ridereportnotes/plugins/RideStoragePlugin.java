package com.sungroup.ridereportnotes.plugins;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.sungroup.ridereportnotes.storage.PhotoFileStore;
import com.sungroup.ridereportnotes.storage.RideDatabaseHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "RideStorage")
public class RideStoragePlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private PhotoFileStore fileStore;

    @Override
    public void load() {
        fileStore = new PhotoFileStore(getContext());
    }

    private RideDatabaseHelper db() {
        return RideDatabaseHelper.getInstance(getContext());
    }

    @PluginMethod
    public void initialize(PluginCall call) {
        executor.execute(() -> {
            try {
                fileStore.ensureDirectories();
                String integrity = db().runIntegrityCheck();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("schemaVersion", RideDatabaseHelper.DATABASE_VERSION);
                ret.put("integrityOk", "ok".equalsIgnoreCase(integrity));
                ret.put("integrityMessage", integrity);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Lỗi khởi tạo SQLite: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getProfile(PluginCall call) {
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("profile", JSObject.fromJSONObject(db().getProfile()));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void saveProfile(PluginCall call) {
        JSObject profile = call.getObject("profile");
        if (profile == null) {
            call.reject("Missing profile");
            return;
        }
        executor.execute(() -> {
            try {
                db().saveProfile(profile);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getSetting(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("Missing key");
            return;
        }
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("value", db().getSetting(key));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void setSetting(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value", "");
        if (key == null) {
            call.reject("Missing key");
            return;
        }
        executor.execute(() -> {
            try {
                db().setSetting(key, value);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getReports(PluginCall call) {
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("reports", JSArray.from(toObjectArray(db().getReports())));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void saveReport(PluginCall call) {
        JSObject report = call.getObject("report");
        if (report == null) {
            call.reject("Missing report");
            return;
        }
        executor.execute(() -> {
            try {
                db().saveReport(report);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deleteReport(PluginCall call) {
        String reportId = call.getString("reportId");
        if (reportId == null) {
            call.reject("Missing reportId");
            return;
        }
        executor.execute(() -> {
            try {
                List<String> files = db().deleteReportAndCollectExclusivePhotoPaths(reportId);
                for (String rel : files) {
                    fileStore.deleteRelativeFileQuietly(rel);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deletedPhotos", files.size());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getAreas(PluginCall call) {
        String reportId = call.getString("reportId");
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("areas", JSArray.from(toObjectArray(db().getAreas(reportId))));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void saveArea(PluginCall call) {
        JSObject area = call.getObject("area");
        if (area == null) {
            call.reject("Missing area");
            return;
        }
        executor.execute(() -> {
            try {
                db().saveArea(area);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deleteArea(PluginCall call) {
        String areaId = call.getString("areaId");
        if (areaId == null) {
            call.reject("Missing areaId");
            return;
        }
        executor.execute(() -> {
            try {
                List<String> files = db().deleteAreaAndCollectPhotoPaths(areaId);
                for (String rel : files) {
                    fileStore.deleteRelativeFileQuietly(rel);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void renameArea(PluginCall call) {
        String areaId = call.getString("areaId");
        String reportId = call.getString("reportId");
        String newName = call.getString("newName");
        String newDate = call.getString("newDate");
        if (areaId == null || reportId == null || newName == null) {
            call.reject("Missing renameArea arguments");
            return;
        }
        executor.execute(() -> {
            try {
                JSONObject updated = db().renameArea(areaId, reportId, newName, newDate);
                JSObject ret = new JSObject();
                ret.put("area", JSObject.fromJSONObject(updated));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getFindings(PluginCall call) {
        String reportId = call.getString("reportId");
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("findings", JSArray.from(toObjectArray(db().getFindings(reportId, fileStore))));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void saveFinding(PluginCall call) {
        JSObject finding = call.getObject("finding");
        if (finding == null) {
            call.reject("Missing finding");
            return;
        }
        executor.execute(() -> {
            try {
                String id = db().saveFinding(finding);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("findingId", id);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deleteFinding(PluginCall call) {
        String findingId = call.getString("findingId");
        if (findingId == null) {
            call.reject("Missing findingId");
            return;
        }
        executor.execute(() -> {
            try {
                List<String> files = db().deleteFindingAndCollectPhotoPaths(findingId);
                for (String rel : files) {
                    fileStore.deleteRelativeFileQuietly(rel);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void toggleFindingStatus(PluginCall call) {
        String findingId = call.getString("findingId");
        if (findingId == null) {
            call.reject("Missing findingId");
            return;
        }
        executor.execute(() -> {
            try {
                String status = db().toggleFindingStatus(findingId);
                JSObject ret = new JSObject();
                ret.put("status", status);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void generateNextFindingId(PluginCall call) {
        String reportId = call.getString("reportId", "");
        String unit = call.getString("unit", "");
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("id", db().generateNextFindingId(reportId, unit));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getPhotos(PluginCall call) {
        String status = call.getString("status");
        String findingId = call.getString("findingId");
        String reportId = call.getString("reportId");
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("photos", JSArray.from(toObjectArray(db().getPhotos(status, findingId, reportId, fileStore))));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void savePhotoFromBase64(PluginCall call) {
        String base64Data = call.getString("base64Data");
        String originalName = call.getString("originalName");
        String status = call.getString("status", "UNCLASSIFIED");
        String reportId = call.getString("reportId");
        String findingId = call.getString("findingId");
        String caption = call.getString("caption", "");
        long capturedAt = call.getLong("capturedAt", System.currentTimeMillis());

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Missing base64Data");
            return;
        }
        executor.execute(() -> {
            try {
                PhotoFileStore.SavedImageResult img = fileStore.saveFromBase64(base64Data, originalName, null);
                JSONObject photoRow = db().insertPhotoRecord(img, status, reportId, findingId, caption, capturedAt, fileStore);
                JSObject ret = new JSObject();
                ret.put("photo", JSObject.fromJSONObject(photoRow));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Lưu ảnh thất bại: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void saveAnnotatedPhoto(PluginCall call) {
        String photoId = call.getString("photoId");
        String base64Data = call.getString("base64Data");
        if (photoId == null || base64Data == null) {
            call.reject("Missing photoId or base64Data");
            return;
        }
        executor.execute(() -> {
            try {
                String annRel = fileStore.saveAnnotatedFromBase64(photoId, base64Data);
                JSONObject updated = db().updatePhotoAnnotation(photoId, annRel, fileStore);
                JSObject ret = new JSObject();
                ret.put("photo", JSObject.fromJSONObject(updated));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Lưu ảnh đánh dấu thất bại: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void classifyPhotos(PluginCall call) {
        JSArray idsArr = call.getArray("photoIds");
        String reportId = call.getString("reportId");
        String areaId = call.getString("areaId");
        String areaName = call.getString("areaName", "Khu vực chung");
        String areaDate = call.getString("areaDate");
        String targetFindingId = call.getString("targetFindingId");
        JSObject newFinding = call.getObject("newFinding");

        if (idsArr == null || idsArr.length() == 0 || reportId == null) {
            call.reject("Thiếu danh sách ảnh hoặc báo cáo đích.");
            return;
        }
        List<String> photoIds = new ArrayList<>();
        for (int i = 0; i < idsArr.length(); i++) {
            String pid = idsArr.optString(i);
            if (pid != null && !pid.isEmpty()) photoIds.add(pid);
        }

        executor.execute(() -> {
            try {
                JSONObject res = db().classifyPhotosTransaction(
                        photoIds, reportId, areaId, areaName, areaDate, targetFindingId, newFinding, fileStore);
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Exception e) {
                call.reject("Phân loại ảnh thất bại (dữ liệu đã hoàn nguyên an toàn): " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void unlinkPhotoToUnclassified(PluginCall call) {
        String photoId = call.getString("photoId");
        if (photoId == null) {
            call.reject("Missing photoId");
            return;
        }
        executor.execute(() -> {
            try {
                db().unlinkPhotoToUnclassified(photoId);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deletePhoto(PluginCall call) {
        String photoId = call.getString("photoId");
        if (photoId == null) {
            call.reject("Missing photoId");
            return;
        }
        executor.execute(() -> {
            try {
                List<String> files = db().deletePhotoRecordAndCollectPaths(photoId);
                for (String rel : files) {
                    fileStore.deleteRelativeFileQuietly(rel);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void readPhotoBase64(PluginCall call) {
        String relPath = call.getString("relativePath");
        if (relPath == null || relPath.isEmpty()) {
            call.reject("Missing relativePath");
            return;
        }
        executor.execute(() -> {
            try {
                String b64 = fileStore.readRelativeFileAsBase64(relPath);
                JSObject ret = new JSObject();
                ret.put("base64", b64);
                ret.put("mimeType", relPath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getStorageHealth(PluginCall call) {
        executor.execute(() -> {
            try {
                call.resolve(JSObject.fromJSONObject(db().getStorageHealth(fileStore)));
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getBackupHistory(PluginCall call) {
        executor.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("history", JSArray.from(toObjectArray(db().getBackupHistory())));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void addBackupHistory(PluginCall call) {
        JSObject record = call.getObject("record");
        if (record == null) {
            call.reject("Missing record");
            return;
        }
        executor.execute(() -> {
            try {
                db().addBackupHistory(record);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void clearAndSeedSampleData(PluginCall call) {
        JSObject report = call.getObject("report");
        JSArray areas = call.getArray("areas");
        JSArray findings = call.getArray("findings");
        if (report == null) {
            call.reject("Missing sample report");
            return;
        }
        executor.execute(() -> {
            try {
                db().saveReport(report);
                if (areas != null) {
                    for (int i = 0; i < areas.length(); i++) {
                        JSONObject a = areas.optJSONObject(i);
                        if (a != null) db().saveArea(a);
                    }
                }
                if (findings != null) {
                    for (int i = 0; i < findings.length(); i++) {
                        JSONObject f = findings.optJSONObject(i);
                        if (f == null) continue;
                        String dataUrl = f.optString("samplePhotoDataUrl", "");
                        String caption = f.optString("sampleCaption", "");
                        db().saveFinding(f);
                        if (!dataUrl.isEmpty()) {
                            PhotoFileStore.SavedImageResult img = fileStore.saveFromBase64(
                                    dataUrl, "RIDE_SAMPLE_" + f.optString("id") + ".jpg", null);
                            db().insertPhotoRecord(
                                    img, "CLASSIFIED", report.optString("id"),
                                    f.optString("id"), caption, f.optLong("createdTime", System.currentTimeMillis()),
                                    fileStore);
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    private Object[] toObjectArray(JSONArray arr) {
        Object[] out = new Object[arr.length()];
        for (int i = 0; i < arr.length(); i++) {
            out[i] = arr.opt(i);
        }
        return out;
    }
}

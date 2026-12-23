package com.sungroup.ridereportnotes.storage;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.net.Uri;
import android.os.StatFs;
import android.util.Base64;

import androidx.exifinterface.media.ExifInterface;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;

/**
 * Manages full-quality technical inspection photos & thumbnails in Android App-Specific Storage.
 * - Zero external storage permissions required
 * - EXIF orientation auto-correction (critical for Xiaomi 14 Ultra / Samsung / Pixel cameras)
 * - Smart high-res optimization (max 2048px @ 88% JPEG) prevents OOM while preserving inspection detail
 * - Atomic file writes & free-disk-space protection via StatFs
 */
public class PhotoFileStore {

    public static final String PHOTOS_DIR_NAME = "photos";
    public static final String THUMBS_DIR_NAME = "thumbs";
    public static final long MIN_REQUIRED_FREE_BYTES = 30L * 1024L * 1024L;   // 30 MB hard floor
    public static final long LOW_STORAGE_WARNING_BYTES = 150L * 1024L * 1024L; // 150 MB warning
    private static final int MAX_FULL_DIMENSION = 2048;
    private static final int FULL_JPEG_QUALITY = 88;
    private static final int MAX_THUMB_DIMENSION = 600;
    private static final int THUMB_JPEG_QUALITY = 78;

    private final Context context;

    public static class SavedImageResult {
        public String photoId;
        public String filePath;   // relative e.g. photos/photo-xxx.jpg
        public String thumbPath;  // relative e.g. thumbs/photo-xxx_thumb.jpg
        public String originalName;
        public String mimeType;
        public long fileSize;
        public int width;
        public int height;
        public String sha256;
    }

    public PhotoFileStore(Context context) {
        this.context = context.getApplicationContext();
        ensureDirectories();
    }

    public void ensureDirectories() {
        File p = getPhotosDir();
        if (!p.exists()) //noinspection ResultOfMethodCallIgnored
            p.mkdirs();
        File t = getThumbsDir();
        if (!t.exists()) //noinspection ResultOfMethodCallIgnored
            t.mkdirs();
    }

    public File getFilesRoot() {
        return context.getFilesDir();
    }

    public File getPhotosDir() {
        return new File(context.getFilesDir(), PHOTOS_DIR_NAME);
    }

    public File getThumbsDir() {
        return new File(context.getFilesDir(), THUMBS_DIR_NAME);
    }

    public File resolveRelativeFile(String relativePath) throws IOException {
        return ZipSecurityUtils.resolveSafeChild(context.getFilesDir(), relativePath);
    }

    public String getAbsolutePathForRelative(String relativePath) {
        if (relativePath == null || relativePath.isEmpty()) return null;
        try {
            return resolveRelativeFile(relativePath).getAbsolutePath();
        } catch (IOException e) {
            return null;
        }
    }

    public long getFreeSpaceBytes() {
        try {
            StatFs stat = new StatFs(context.getFilesDir().getAbsolutePath());
            return stat.getAvailableBytes();
        } catch (Exception e) {
            return 512L * 1024L * 1024L;
        }
    }

    public void ensureEnoughFreeSpace(long additionalBytesNeeded) throws IOException {
        long free = getFreeSpaceBytes();
        if (free < MIN_REQUIRED_FREE_BYTES + additionalBytesNeeded) {
            double freeMB = free / (1024.0 * 1024.0);
            throw new IOException(String.format(
                    Locale.US,
                    "Bộ nhớ điện thoại gần đầy (chỉ còn %.1f MB). Vui lòng giải phóng dung lượng hoặc sao lưu ZIP trước khi tiếp tục.",
                    freeMB
            ));
        }
    }

    public long getTotalPhotosDiskBytes() {
        return ZipSecurityUtils.computeDirectorySize(getPhotosDir())
                + ZipSecurityUtils.computeDirectorySize(getThumbsDir());
    }

    public static String generateDefaultPhotoName(long timestampMs) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US);
        String shortRand = UUID.randomUUID().toString().substring(0, 4).toUpperCase(Locale.US);
        return "RIDE_" + sdf.format(new Date(timestampMs)) + "_" + shortRand + ".jpg";
    }

    public SavedImageResult saveFromCameraFile(File rawCameraFile, String optionalName) throws IOException {
        ensureEnoughFreeSpace(5L * 1024L * 1024L);
        int rotation = readExifRotationFromFile(rawCameraFile);
        Bitmap decoded = decodeSampledBitmapFromFile(rawCameraFile, MAX_FULL_DIMENSION);
        if (decoded == null) {
            throw new IOException("Không thể đọc dữ liệu hình ảnh từ máy ảnh.");
        }
        return persistNormalizedBitmap(decoded, rotation, optionalName, null);
    }

    public SavedImageResult saveFromContentUri(Uri uri, String optionalName) throws IOException {
        ensureEnoughFreeSpace(5L * 1024L * 1024L);
        // Copy content URI to small temp file first so we can read EXIF + decode bounds safely
        File tmp = new File(context.getCacheDir(), "pick_" + System.nanoTime() + ".tmp");
        try {
            try (InputStream is = context.getContentResolver().openInputStream(uri);
                 java.io.FileOutputStream fos = new java.io.FileOutputStream(tmp)) {
                if (is == null) throw new IOException("Không thể mở file ảnh đã chọn.");
                byte[] buf = new byte[32768];
                int n;
                while ((n = is.read(buf)) != -1) {
                    fos.write(buf, 0, n);
                }
                fos.flush();
                fos.getFD().sync();
            }
            return saveFromCameraFile(tmp, optionalName);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public SavedImageResult saveFromBase64(String base64Data, String optionalName, String explicitPhotoId) throws IOException {
        ensureEnoughFreeSpace(3L * 1024L * 1024L);
        String clean = base64Data;
        int commaIdx = clean.indexOf(',');
        if (commaIdx != -1 && clean.startsWith("data:")) {
            clean = clean.substring(commaIdx + 1);
        }
        byte[] raw = Base64.decode(clean, Base64.DEFAULT);
        int rotation = readExifRotationFromBytes(raw);
        Bitmap decoded = decodeSampledBitmapFromBytes(raw, MAX_FULL_DIMENSION);
        if (decoded == null) {
            throw new IOException("Dữ liệu ảnh Base64 không hợp lệ.");
        }
        return persistNormalizedBitmap(decoded, rotation, optionalName, explicitPhotoId);
    }

    public String saveAnnotatedFromBase64(String photoId, String base64Data) throws IOException {
        ensureEnoughFreeSpace(3L * 1024L * 1024L);
        String clean = base64Data;
        int commaIdx = clean.indexOf(',');
        if (commaIdx != -1 && clean.startsWith("data:")) {
            clean = clean.substring(commaIdx + 1);
        }
        byte[] raw = Base64.decode(clean, Base64.DEFAULT);
        Bitmap bmp = decodeSampledBitmapFromBytes(raw, MAX_FULL_DIMENSION);
        if (bmp == null) {
            throw new IOException("Dữ liệu ảnh đánh dấu không hợp lệ.");
        }
        try {
            byte[] jpeg = compressToJpeg(bmp, FULL_JPEG_QUALITY);
            String relAnn = PHOTOS_DIR_NAME + "/" + photoId + "_ann.jpg";
            ZipSecurityUtils.writeBytesAtomically(resolveRelativeFile(relAnn), jpeg);

            // Also update thumbnail to show annotations cleanly in lists
            Bitmap thumb = scaleDown(bmp, MAX_THUMB_DIMENSION);
            try {
                byte[] thumbBytes = compressToJpeg(thumb, THUMB_JPEG_QUALITY);
                String relThumb = THUMBS_DIR_NAME + "/" + photoId + "_thumb.jpg";
                ZipSecurityUtils.writeBytesAtomically(resolveRelativeFile(relThumb), thumbBytes);
            } finally {
                if (thumb != bmp) thumb.recycle();
            }
            return relAnn;
        } finally {
            bmp.recycle();
        }
    }

    public String readRelativeFileAsBase64(String relativePath) throws IOException {
        File f = resolveRelativeFile(relativePath);
        if (!f.exists()) {
            throw new IOException("Không tìm thấy file ảnh: " + relativePath);
        }
        try (FileInputStream fis = new FileInputStream(f);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = fis.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            return Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        }
    }

    public void deleteRelativeFileQuietly(String relativePath) {
        if (relativePath == null || relativePath.isEmpty()) return;
        try {
            File f = resolveRelativeFile(relativePath);
            if (f.exists()) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        } catch (Exception ignored) {
        }
    }

    private SavedImageResult persistNormalizedBitmap(
            Bitmap decoded,
            int rotationDegrees,
            String optionalName,
            String explicitPhotoId
    ) throws IOException {
        Bitmap rotated = applyRotation(decoded, rotationDegrees);
        Bitmap finalBmp = scaleDown(rotated, MAX_FULL_DIMENSION);
        try {
            byte[] fullBytes = compressToJpeg(finalBmp, FULL_JPEG_QUALITY);
            long now = System.currentTimeMillis();
            String photoId = (explicitPhotoId != null && !explicitPhotoId.isEmpty())
                    ? explicitPhotoId
                    : "photo-" + now + "-" + UUID.randomUUID().toString().substring(0, 8);
            String relPhoto = PHOTOS_DIR_NAME + "/" + photoId + ".jpg";
            String relThumb = THUMBS_DIR_NAME + "/" + photoId + "_thumb.jpg";

            ZipSecurityUtils.writeBytesAtomically(resolveRelativeFile(relPhoto), fullBytes);

            Bitmap thumbBmp = scaleDown(finalBmp, MAX_THUMB_DIMENSION);
            try {
                byte[] thumbBytes = compressToJpeg(thumbBmp, THUMB_JPEG_QUALITY);
                ZipSecurityUtils.writeBytesAtomically(resolveRelativeFile(relThumb), thumbBytes);
            } finally {
                if (thumbBmp != finalBmp) thumbBmp.recycle();
            }

            SavedImageResult res = new SavedImageResult();
            res.photoId = photoId;
            res.filePath = relPhoto;
            res.thumbPath = relThumb;
            res.originalName = (optionalName != null && !optionalName.trim().isEmpty())
                    ? optionalName.trim()
                    : generateDefaultPhotoName(now);
            res.mimeType = "image/jpeg";
            res.fileSize = fullBytes.length;
            res.width = finalBmp.getWidth();
            res.height = finalBmp.getHeight();
            res.sha256 = ZipSecurityUtils.sha256Hex(fullBytes);
            return res;
        } finally {
            if (finalBmp != rotated) finalBmp.recycle();
            if (rotated != decoded) rotated.recycle();
            decoded.recycle();
        }
    }

    private int readExifRotationFromFile(File file) {
        try {
            ExifInterface exif = new ExifInterface(file.getAbsolutePath());
            return exifOrientationToDegrees(exif.getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL));
        } catch (Exception e) {
            return 0;
        }
    }

    private int readExifRotationFromBytes(byte[] data) {
        try (ByteArrayInputStream bais = new ByteArrayInputStream(data)) {
            ExifInterface exif = new ExifInterface(bais);
            return exifOrientationToDegrees(exif.getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL));
        } catch (Exception e) {
            return 0;
        }
    }

    private int exifOrientationToDegrees(int orientation) {
        if (orientation == ExifInterface.ORIENTATION_ROTATE_90) return 90;
        if (orientation == ExifInterface.ORIENTATION_ROTATE_180) return 180;
        if (orientation == ExifInterface.ORIENTATION_ROTATE_270) return 270;
        return 0;
    }

    private Bitmap decodeSampledBitmapFromFile(File file, int reqMaxDim) {
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
        opts.inSampleSize = calculateInSampleSize(opts.outWidth, opts.outHeight, reqMaxDim);
        opts.inJustDecodeBounds = false;
        opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        return BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
    }

    private Bitmap decodeSampledBitmapFromBytes(byte[] data, int reqMaxDim) {
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, opts);
        opts.inSampleSize = calculateInSampleSize(opts.outWidth, opts.outHeight, reqMaxDim);
        opts.inJustDecodeBounds = false;
        opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
    }

    private int calculateInSampleSize(int w, int h, int maxDim) {
        int inSampleSize = 1;
        int longest = Math.max(w, h);
        while (longest / inSampleSize > maxDim * 2) {
            inSampleSize *= 2;
        }
        return Math.max(1, inSampleSize);
    }

    private Bitmap applyRotation(Bitmap src, int degrees) {
        if (degrees == 0) return src;
        Matrix matrix = new Matrix();
        matrix.postRotate(degrees);
        return Bitmap.createBitmap(src, 0, 0, src.getWidth(), src.getHeight(), matrix, true);
    }

    private Bitmap scaleDown(Bitmap src, int maxDim) {
        int w = src.getWidth();
        int h = src.getHeight();
        if (w <= maxDim && h <= maxDim) return src;
        float ratio = (w > h) ? ((float) maxDim / w) : ((float) maxDim / h);
        int nw = Math.max(1, Math.round(w * ratio));
        int nh = Math.max(1, Math.round(h * ratio));
        return Bitmap.createScaledBitmap(src, nw, nh, true);
    }

    private byte[] compressToJpeg(Bitmap bmp, int quality) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, quality, baos);
        return baos.toByteArray();
    }
}

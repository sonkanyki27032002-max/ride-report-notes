package com.sungroup.ridereportnotes.storage;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Pure Java security and integrity utilities for ZIP Backup/Restore and Photo storage.
 */
public final class ZipSecurityUtils {

    public static final long MAX_UNCOMPRESSED_BACKUP_BYTES = 1024L * 1024L * 1024L; // 1 GB ZIP bomb guard
    public static final int MAX_ZIP_ENTRIES = 20000;

    private ZipSecurityUtils() {}

    /**
     * Validates a ZIP entry path to prevent Zip Slip / Path Traversal attacks.
     */
    public static boolean isSafeZipEntryName(String name) {
        if (name == null || name.isEmpty() || name.length() > 512) return false;
        if (name.startsWith("/") || name.startsWith("\\")) return false;
        if (name.contains("\0")) return false;
        if (name.length() >= 2 && Character.isLetter(name.charAt(0)) && name.charAt(1) == ':') {
            return false;
        }
        String normalized = name.replace('\\', '/');
        String[] segments = normalized.split("/");
        for (String seg : segments) {
            if ("..".equals(seg) || ".".equals(seg)) {
                return false;
            }
        }
        return true;
    }

    /**
     * Resolves a ZIP entry target file safely inside destDir and verifies canonical containment.
     */
    public static File resolveSafeChild(File destDir, String entryName) throws IOException {
        if (!isSafeZipEntryName(entryName)) {
            throw new SecurityException("Đường dẫn file ZIP không an toàn (Path Traversal): " + entryName);
        }
        String destCanonical = destDir.getCanonicalPath();
        File target = new File(destDir, entryName);
        String targetCanonical = target.getCanonicalPath();
        String expectedPrefix = destCanonical.endsWith(File.separator)
                ? destCanonical
                : destCanonical + File.separator;
        if (!targetCanonical.startsWith(expectedPrefix) && !targetCanonical.equals(destCanonical)) {
            throw new SecurityException("Đường dẫn giải nén vượt khỏi thư mục đích: " + entryName);
        }
        return target;
    }

    public static String sha256Hex(File file) throws IOException {
        try (InputStream is = new FileInputStream(file)) {
            return sha256Hex(is);
        }
    }

    public static String sha256Hex(InputStream is) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[16384];
            int read;
            while ((read = is.read(buf)) != -1) {
                md.update(buf, 0, read);
            }
            return bytesToHex(md.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 not available", e);
        }
    }

    public static String sha256Hex(byte[] data) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return bytesToHex(md.digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 not available", e);
        }
    }

    public static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    /**
     * Atomically writes bytes to target file using a temporary sibling file + fsync + rename.
     */
    public static void writeBytesAtomically(File target, byte[] data) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Không thể tạo thư mục: " + parent.getAbsolutePath());
        }
        File tmp = new File(parent, target.getName() + ".tmp." + System.nanoTime());
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(data);
            fos.flush();
            fos.getFD().sync();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw e;
        }
        if (target.exists() && !target.delete()) {
            // On some filesystems renameTo overwrites directly; try anyway
        }
        if (!tmp.renameTo(target)) {
            // Fallback copy if rename fails
            try (FileInputStream fis = new FileInputStream(tmp);
                 FileOutputStream fos = new FileOutputStream(target)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    fos.write(buf, 0, n);
                }
                fos.flush();
                fos.getFD().sync();
            } finally {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }
    }

    public static void copyFile(File src, File dst) throws IOException {
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        try (FileInputStream fis = new FileInputStream(src);
             FileOutputStream fos = new FileOutputStream(dst)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = fis.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            fos.getFD().sync();
        }
    }

    public static void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) {
                    deleteRecursively(c);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    public static long computeDirectorySize(File dir) {
        if (dir == null || !dir.exists()) return 0L;
        if (dir.isFile()) return dir.length();
        long sum = 0L;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File c : children) {
                sum += computeDirectorySize(c);
            }
        }
        return sum;
    }
}

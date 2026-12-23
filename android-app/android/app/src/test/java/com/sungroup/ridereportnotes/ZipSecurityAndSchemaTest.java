package com.sungroup.ridereportnotes;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.sungroup.ridereportnotes.storage.RideDatabaseHelper;
import com.sungroup.ridereportnotes.storage.ZipSecurityUtils;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;

public class ZipSecurityAndSchemaTest {

    @Rule
    public TemporaryFolder tempFolder = new TemporaryFolder();

    @Test
    public void testZipPathTraversalBlocked() {
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("../evil.txt"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("photos/../../etc/passwd"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("photos\\..\\..\\evil.jpg"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("/etc/passwd"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("\\windows\\system32"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("C:\\evil.txt"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName("photos/a\0.jpg"));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName(""));
        assertFalse(ZipSecurityUtils.isSafeZipEntryName(null));

        assertTrue(ZipSecurityUtils.isSafeZipEntryName("manifest.json"));
        assertTrue(ZipSecurityUtils.isSafeZipEntryName("database.sqlite"));
        assertTrue(ZipSecurityUtils.isSafeZipEntryName("data.json"));
        assertTrue(ZipSecurityUtils.isSafeZipEntryName("photos/photo-12345.jpg"));
        assertTrue(ZipSecurityUtils.isSafeZipEntryName("thumbs/photo-12345_thumb.jpg"));
    }

    @Test(expected = SecurityException.class)
    public void testResolveSafeChildThrowsOnTraversal() throws Exception {
        File dest = tempFolder.newFolder("extract");
        ZipSecurityUtils.resolveSafeChild(dest, "../outside.db");
    }

    @Test
    public void testResolveSafeChildAcceptsValidRelativePath() throws Exception {
        File dest = tempFolder.newFolder("extract_ok");
        File child = ZipSecurityUtils.resolveSafeChild(dest, "photos/photo-1.jpg");
        assertTrue(child.getCanonicalPath().startsWith(dest.getCanonicalPath()));
    }

    @Test
    public void testSha256IntegrityAndTamperDetection() throws Exception {
        File f = tempFolder.newFile("sample.bin");
        byte[] content = "Ride Report Notes SQLite Payload".getBytes(StandardCharsets.UTF_8);
        ZipSecurityUtils.writeBytesAtomically(f, content);
        assertTrue(f.exists());
        assertEquals(content.length, f.length());

        String hash1 = ZipSecurityUtils.sha256Hex(f);
        String hash2 = ZipSecurityUtils.sha256Hex(content);
        assertEquals(64, hash1.length());
        assertEquals(hash1, hash2);

        // Tamper 1 byte -> hash MUST change
        byte[] tampered = "Ride Report Notes SQLite Payloae".getBytes(StandardCharsets.UTF_8);
        String hashTampered = ZipSecurityUtils.sha256Hex(tampered);
        assertFalse(hash1.equals(hashTampered));
    }

    @Test
    public void testPriorityNormalizationPreservesBusinessRules() {
        assertEquals("TYPE 1", RideDatabaseHelper.normalizePriority("TYPE 1"));
        assertEquals("TYPE 1", RideDatabaseHelper.normalizePriority("P1"));
        assertEquals("TYPE 1", RideDatabaseHelper.normalizePriority("1"));
        assertEquals("TYPE 2", RideDatabaseHelper.normalizePriority("TYPE 2"));
        assertEquals("TYPE 2", RideDatabaseHelper.normalizePriority("P2"));
        assertEquals("TYPE 3", RideDatabaseHelper.normalizePriority("TYPE 3"));
        assertEquals("TYPE 3", RideDatabaseHelper.normalizePriority("P3"));
        assertEquals("THEO DÕI", RideDatabaseHelper.normalizePriority("THEO DÕI"));
        assertEquals("THEO DÕI", RideDatabaseHelper.normalizePriority("Follow-up"));
        assertEquals("TYPE 3", RideDatabaseHelper.normalizePriority(null));
    }
}

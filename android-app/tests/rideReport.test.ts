import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { Capacitor } from '@capacitor/core';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_OAUTH_CONFIG,
  buildAndroidReversedRedirectUri,
  getPlatformOAuthClientId,
} from '../src/config/oauthConfig';
import {
  compareSemVer,
  extractSha256Hex,
  isTrustedGitHubApkDownloadUrl,
  selectLatestOfficialAndroidRelease,
} from '../src/services/androidUpdateService';
import {
  buildPortableV3BackupZipBytes,
  inspectBackupBytes,
  isSafeZipEntryPath,
  restoreOrMigrateFromBytes,
} from '../src/services/backupService';
import {
  buildPrintableReportHtml,
  buildSunGroupExcelWorkbook,
} from '../src/services/exportService';
import { getPlatformCapabilities } from '../src/platform/capabilities';
import {
  clearFindingDraft,
  loadFindingDraft,
  saveFindingDraft,
} from '../src/services/draftService';
import {
  recoverLegacyBrowserDbMerge,
  scanLegacyBrowserDatabases,
} from '../src/services/legacyRecoveryService';
import {
  classifyUnclassifiedPhotos,
  deleteFinding,
  deletePhoto,
  deleteReport,
  ensureArea,
  generateNextFindingId,
  getAppSetting,
  getAreas,
  getFindings,
  getPhotos,
  getReports,
  getStorageHealth,
  getUnclassifiedPhotos,
  hydratePhotoUrls,
  initializeDatabase,
  resetWebFallbackDBForTests,
  saveAnnotatedPhoto,
  saveFinding,
  savePhotoFromDataUrl,
  saveReport,
  setAppSetting,
  toggleFindingStatus,
  unlinkPhotoToUnclassified,
} from '../src/services/repository';
import { normalizePriority } from '../src/types/models';

const TINY_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

describe('Ride Report Notes Android Core Engine Tests', () => {
  beforeEach(async () => {
    await initializeDatabase();
    await resetWebFallbackDBForTests();
  });

  it('TEST 04/05/10/23: Offline Report, Area & Finding CRUD with globally unique Finding IDs (no cross-report overwrite)', async () => {
    const rep1 = {
      id: 'rep-1',
      title: 'BNC Report 1',
      unit: 'BNC',
      date: '2026-12-14',
      inspectorName: 'Trịnh Văn Sơn',
      status: 'In Progress',
      createdAt: 1000,
      updatedAt: 1000,
    };
    const rep2 = {
      id: 'rep-2',
      title: 'SBD Report 2',
      unit: 'SBD',
      date: '2026-12-14',
      inspectorName: 'Trịnh Văn Sơn',
      status: 'In Progress',
      createdAt: 2000,
      updatedAt: 2000,
    };
    await saveReport(rep1);
    await saveReport(rep2);

    const a1 = await ensureArea(rep1.id, 'Fly Swinger', '2026-12-14');
    const a2 = await ensureArea(rep2.id, 'Alpine Coaster', '2026-12-14');

    // Create F-001 & F-002 in Report 1
    const id1 = await generateNextFindingId(rep1.id, rep1.unit);
    expect(id1).toBe('F-001');
    await saveFinding({
      id: id1,
      reportId: rep1.id,
      areaId: a1.id,
      areaName: a1.name,
      equipment: 'Seat Lock',
      findingDescription: 'Loose bolt',
      priority: 'TYPE 1',
      recommendation: 'Tighten',
      inspectedBy: 'SHE',
      date: '2026-12-14',
      status: 'Open',
      createdTime: 1001,
      photos: [],
    });

    const id2 = await generateNextFindingId(rep1.id, rep1.unit);
    expect(id2).toBe('F-002');
    await saveFinding({
      id: id2,
      reportId: rep1.id,
      areaId: a1.id,
      areaName: a1.name,
      equipment: 'Exit Gate',
      findingDescription: 'High closing pressure',
      priority: 'TYPE 2',
      recommendation: 'Adjust damper',
      inspectedBy: 'SHE',
      date: '2026-12-14',
      status: 'Open',
      createdTime: 1002,
      photos: [],
    });

    // Delete F-001 -> next finding in rep1 MUST NOT collide with F-002!
    await deleteFinding(id1);
    const id3 = await generateNextFindingId(rep1.id, rep1.unit);
    expect(id3).not.toBe(id2);
    expect(id3).toBe('F-003');

    // Create finding in Report 2 -> MUST NOT overwrite F-002 in Report 1!
    const r2Id = await generateNextFindingId(rep2.id, rep2.unit);
    await saveFinding({
      id: r2Id,
      reportId: rep2.id,
      areaId: a2.id,
      areaName: a2.name,
      equipment: 'Track',
      findingDescription: 'Rough joint',
      priority: 'TYPE 3',
      recommendation: 'Realign',
      inspectedBy: 'SHE',
      date: '2026-12-14',
      status: 'Open',
      createdTime: 2001,
      photos: [],
    });

    const allFindings = await getFindings();
    expect(allFindings.length).toBe(2);
    expect(allFindings.some((f) => f.id === id2 && f.reportId === rep1.id)).toBe(true);
    expect(allFindings.some((f) => f.id === r2Id && f.reportId === rep2.id)).toBe(true);

    // Toggle status
    const nextStatus = await toggleFindingStatus(allFindings[0]);
    expect(nextStatus).toBe('Closed');
  });

  it('QUICK CAPTURE - CLASSIFY LATER (Tests 1-10): rapid capture, newest-first, multi-photo classify, rollback safety, unlink & backup/restore', async () => {
    // 1 & 2. Rapid continuous capture WITHOUT creating/selecting any report
    const p1 = await savePhotoFromDataUrl({
      dataUrl: TINY_JPEG_DATA_URL,
      originalName: 'FIELD_01.jpg',
      status: 'UNCLASSIFIED',
      capturedAt: 1734100001000,
    });
    const p2 = await savePhotoFromDataUrl({
      dataUrl: TINY_JPEG_DATA_URL,
      originalName: 'FIELD_02.jpg',
      status: 'UNCLASSIFIED',
      capturedAt: 1734100005000,
    });
    const p3 = await savePhotoFromDataUrl({
      dataUrl: TINY_JPEG_DATA_URL,
      originalName: 'FIELD_03.jpg',
      status: 'UNCLASSIFIED',
      capturedAt: 1734100009000,
    });

    // Verify newest-first ordering
    const uncls = await getUnclassifiedPhotos();
    expect(uncls.map((p) => p.id)).toEqual([p3.id, p2.id, p1.id]);

    // 9. Classification failure MUST NOT lose or alter unclassified photos
    await expect(
      classifyUnclassifiedPhotos({
        photoIds: [p1.id],
        reportId: 'non-existent-report',
        areaName: 'Ferris Wheel',
      })
    ).rejects.toThrow();
    expect((await getUnclassifiedPhotos()).length).toBe(3);

    // 5 & 6. Create report and classify 2 photos simultaneously into a new Finding
    const rep = {
      id: 'rep-quick',
      title: 'Quick Field Inspection',
      unit: 'BNC',
      date: '2026-12-14',
      inspectorName: 'Trịnh Văn Sơn',
      status: 'In Progress',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveReport(rep);

    const clsRes = await classifyUnclassifiedPhotos({
      photoIds: [p1.id, p2.id],
      reportId: rep.id,
      areaName: 'Drop Tower',
      newFinding: {
        equipment: 'Tower Tensioner',
        priority: 'TYPE 1',
        findingDescription: 'Bolt grade mismatch',
      },
    });
    expect(clsRes.classifiedCount).toBe(2);
    expect(clsRes.finding.photos.length).toBe(2);
    expect((await getUnclassifiedPhotos()).map((p) => p.id)).toEqual([p3.id]);

    // 10. Backup & Restore preserves BOTH classified & UNCLASSIFIED photos + timestamps!
    const backup = await buildPortableV3BackupZipBytes();
    expect(backup.stats.photosCount).toBe(3);
    expect(backup.stats.unclassifiedPhotosCount).toBe(1);

    // Wipe DB and restore from verified ZIP
    await resetWebFallbackDBForTests();
    expect((await getReports()).length).toBe(0);
    expect((await getUnclassifiedPhotos()).length).toBe(0);

    const restoreRep = await restoreOrMigrateFromBytes(backup.bytes, backup.fileName, 'REPLACE');
    expect(restoreRep.success).toBe(true);
    expect(restoreRep.reportsImported).toBe(1);
    expect(restoreRep.findingsImported).toBe(1);
    expect(restoreRep.photosExtractedToStorage).toBe(3);
    expect(restoreRep.unclassifiedPhotosImported).toBe(1);

    const restoredUncls = await getUnclassifiedPhotos();
    expect(restoredUncls.length).toBe(1);
    expect(restoredUncls[0].originalName).toBe('FIELD_03.jpg');
    expect(restoredUncls[0].capturedAt).toBe(1734100009000);

    // Unlink a classified photo back to UNCLASSIFIED without deleting it
    const restoredFindings = await getFindings(rep.id);
    expect(restoredFindings[0].photos.length).toBe(2);
    await unlinkPhotoToUnclassified(restoredFindings[0].photos[0].id);
    expect((await getUnclassifiedPhotos()).length).toBe(2);

    // Deleting the report MUST NOT delete UNCLASSIFIED photos!
    await deleteReport(rep.id);
    expect((await getUnclassifiedPhotos()).length).toBe(2);

    // Explicit delete removes only targeted photo
    const remaining = await getUnclassifiedPhotos();
    await deletePhoto(remaining[0].id);
    expect((await getUnclassifiedPhotos()).length).toBe(1);
  });

  it('TEST 15/16/29: ZIP Security — blocks Path Traversal & rejects corrupted/tampered SHA-256 backup without losing live data', async () => {
    expect(isSafeZipEntryPath('../evil.txt')).toBe(false);
    expect(isSafeZipEntryPath('/etc/passwd')).toBe(false);
    expect(isSafeZipEntryPath('C:\\bad.exe')).toBe(false);
    expect(isSafeZipEntryPath('photos/photo-1.jpg')).toBe(true);

    // Seed live data that must stay protected
    await saveReport({
      id: 'rep-live',
      title: 'Important Live Report',
      unit: 'BNC',
      date: '2026-12-14',
      inspectorName: 'SHE',
      status: 'In Progress',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    // Malicious Path Traversal ZIP
    const evilZip = new JSZip();
    evilZip.file('../escape.txt', 'malicious');
    const evilBytes = await evilZip.generateAsync({ type: 'uint8array' });
    const evilPreview = await inspectBackupBytes(evilBytes, 'evil.zip');
    expect(evilPreview.valid).toBe(false);
    expect(evilPreview.error).toContain('Path Traversal');

    // Tampered checksum ZIP
    const good = await buildPortableV3BackupZipBytes();
    const tamperedZip = await JSZip.loadAsync(good.bytes);
    tamperedZip.file('data.json', '{"reports":[],"tampered":true}');
    const tamperedBytes = await tamperedZip.generateAsync({ type: 'uint8array' });
    const tamperedPreview = await inspectBackupBytes(tamperedBytes, 'tampered.zip');
    expect(tamperedPreview.valid).toBe(false);
    expect(tamperedPreview.error).toContain('Checksum');

    // Attempt restore from corrupted backup -> fails safely & preserves live data!
    const failedRes = await restoreOrMigrateFromBytes(tamperedBytes, 'tampered.zip', 'REPLACE');
    expect(failedRes.success).toBe(false);
    expect((await getReports()).length).toBe(1);
    expect((await getReports())[0].id).toBe('rep-live');
  });

  it('TEST 14/22/23/30/31: Real Production Web-to-Android Migration (BNC_Inspection2027.json: 1 report, 17 areas, 74 findings) + Duplicate Check + Excel Export', async () => {
    const realJsonPath = path.resolve(
      __dirname,
      '../../lưu trữ data ngoại lệ/Backup_All_Data_BNC_Inspection2027.json'
    );
    if (!fs.existsSync(realJsonPath)) {
      return; // Only run if real dataset exists locally
    }

    const rawBytes = new Uint8Array(fs.readFileSync(realJsonPath));
    const preview = await inspectBackupBytes(rawBytes, 'Backup_All_Data_BNC_Inspection2027.json');
    expect(preview.valid).toBe(true);
    expect(preview.reportsCount).toBe(1);
    expect(preview.areasCount).toBe(17);
    expect(preview.findingsCount).toBe(74);

    // First Migration (MERGE)
    const mig1 = await restoreOrMigrateFromBytes(
      rawBytes,
      'Backup_All_Data_BNC_Inspection2027.json',
      'MERGE'
    );
    expect(mig1.success).toBe(true);
    expect(mig1.reportsImported).toBe(1);
    expect(mig1.areasImported).toBe(17);
    expect(mig1.findingsImported).toBe(74);
    expect(mig1.photosExtractedToStorage).toBeGreaterThan(50);

    // Second Migration (MERGE) -> MUST skip all duplicates, ZERO duplicate findings created!
    const mig2 = await restoreOrMigrateFromBytes(
      rawBytes,
      'Backup_All_Data_BNC_Inspection2027.json',
      'MERGE'
    );
    expect(mig2.success).toBe(true);
    expect(mig2.reportsImported).toBe(0);
    expect(mig2.reportsSkippedDuplicate).toBe(1);
    expect(mig2.findingsImported).toBe(0);
    expect(mig2.findingsSkippedDuplicate).toBe(74);

    // Verify Dashboard statistics & storage health
    const [reports, areas, findings, health] = await Promise.all([
      getReports(),
      getAreas(),
      getFindings(),
      getStorageHealth(),
    ]);
    expect(reports.length).toBe(1);
    expect(areas.length).toBe(17);
    expect(findings.length).toBe(74);
    expect(health.photosCount).toBe(mig1.photosExtractedToStorage);

    const t1 = findings.filter((f) => normalizePriority(f.priority) === 'TYPE 1').length;
    const t2 = findings.filter((f) => normalizePriority(f.priority) === 'TYPE 2').length;
    const t3 = findings.filter((f) => normalizePriority(f.priority) === 'TYPE 3').length;
    const fu = findings.filter((f) => normalizePriority(f.priority) === 'THEO DÕI').length;
    expect(t1 + t2 + t3 + fu).toBe(74);

    // Verify Sun Group Excel export builds cleanly with all sheets + embedded photos
    const wb = await buildSunGroupExcelWorkbook(reports[0], areas, findings);
    expect(wb.getWorksheet('Tổng Hợp')).toBeDefined();
    expect(wb.getWorksheet('Tất Cả Phát Hiện')).toBeDefined();
    expect(wb.worksheets.length).toBeGreaterThanOrEqual(19); // 2 + 17 area sheets
  }, 30000);

  it('ANDROID PHOTO DISPLAY FIX: converts /data/user/0/... paths via Capacitor.convertFileSrc and never exposes raw filesystem paths', () => {
    const nativeSpy = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const platSpy = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const convertSpy = vi
      .spyOn(Capacitor, 'convertFileSrc')
      .mockImplementation((p) => `https://localhost/_capacitor_file_${p}`);

    try {
      const hydrated = hydratePhotoUrls({
        id: 'photo-test-1',
        status: 'UNCLASSIFIED',
        reportId: null,
        findingId: null,
        filePath: 'photos/photo-test-1.jpg',
        thumbPath: 'thumbs/photo-test-1_thumb.jpg',
        displayUrl: '/data/user/0/com.sungroup.ridereportnotes/files/photos/photo-test-1.jpg',
        thumbDisplayUrl: '/data/user/0/com.sungroup.ridereportnotes/files/thumbs/photo-test-1_thumb.jpg',
        originalName: 'RIDE_TEST.jpg',
        mimeType: 'image/jpeg',
        fileSize: 12345,
        capturedAt: 1797215000000,
        sortOrder: 0,
        createdAt: 1797215000000,
        updatedAt: 1797215000000,
      });

      expect(hydrated.displayUrl).toBe(
        'https://localhost/_capacitor_file_/data/user/0/com.sungroup.ridereportnotes/files/photos/photo-test-1.jpg?v=1797215000000'
      );
      expect(hydrated.thumbDisplayUrl).toBe(
        'https://localhost/_capacitor_file_/data/user/0/com.sungroup.ridereportnotes/files/thumbs/photo-test-1_thumb.jpg?v=1797215000000'
      );
      expect(hydrated.thumbnail).toBe(hydrated.thumbDisplayUrl);
    } finally {
      nativeSpy.mockRestore();
      platSpy.mockRestore();
      convertSpy.mockRestore();
    }
  });

  it('GOOGLE OAUTH PLATFORM ISOLATION & SECURITY AUDIT: Android vs Web Client ID, reversed redirect URI, minimal scopes, zero secret, non-overwrite Drive', () => {
    // 1. Exact Android & Web OAuth Client IDs configured cleanly and separated by platform
    expect(GOOGLE_OAUTH_CONFIG.androidClientId).toBe(
      '182926987961-p28rndtdo6lj51ihb100f14b8p3927tp.apps.googleusercontent.com'
    );
    expect(GOOGLE_OAUTH_CONFIG.webClientId).toBe(
      '182926987961-a4md0olp6mi0ulmttse4uhnhop4sikq9.apps.googleusercontent.com'
    );
    expect(GOOGLE_OAUTH_CONFIG.androidPackageName).toBe('com.sungroup.ridereportnotes');
    expect(GOOGLE_OAUTH_CONFIG.androidDebugSha1).toBe(
      '8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6'
    );

    // 2. Reversed Client ID redirect URI matches official Google Android OAuth format & AndroidManifest.xml
    const expectedRedirect =
      'com.googleusercontent.apps.182926987961-p28rndtdo6lj51ihb100f14b8p3927tp:/oauth2redirect';
    expect(GOOGLE_OAUTH_CONFIG.androidRedirectUri).toBe(expectedRedirect);
    expect(buildAndroidReversedRedirectUri(GOOGLE_OAUTH_CONFIG.androidClientId)).toBe(
      expectedRedirect
    );

    const manifestPath = path.resolve(
      __dirname,
      '../android/app/src/main/AndroidManifest.xml'
    );
    const manifestXml = fs.readFileSync(manifestPath, 'utf8');
    expect(manifestXml).toContain(
      'android:scheme="com.googleusercontent.apps.182926987961-p28rndtdo6lj51ihb100f14b8p3927tp"'
    );
    expect(manifestXml).not.toContain('android:path="/oauth2redirect"');

    // 3. Platform auto-selection: Web -> Web Client ID; Android -> Android Client ID
    const nativeSpy = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const platSpy = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('web');
    try {
      expect(getPlatformOAuthClientId()).toBe(GOOGLE_OAUTH_CONFIG.webClientId);
      nativeSpy.mockReturnValue(true);
      platSpy.mockReturnValue('android');
      expect(getPlatformOAuthClientId()).toBe(GOOGLE_OAUTH_CONFIG.androidClientId);
    } finally {
      nativeSpy.mockRestore();
      platSpy.mockRestore();
    }

    // 4. Minimal least-privilege scopes only (NEVER broad full-drive scope)
    expect(GOOGLE_OAUTH_CONFIG.scopes).toEqual([
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);
    expect(GOOGLE_OAUTH_CONFIG.scopes).not.toContain('https://www.googleapis.com/auth/drive');

    // 5. Security audit: ZERO Client Secret & ZERO overwrite/delete Drive methods in native plugin and TS service
    const javaPluginPath = path.resolve(
      __dirname,
      '../android/app/src/main/java/com/sungroup/ridereportnotes/plugins/RideDriveAuthPlugin.java'
    );
    const tsDriveServicePath = path.resolve(__dirname, '../src/services/googleDriveService.ts');
    const javaSource = fs.readFileSync(javaPluginPath, 'utf8');
    const tsSource = fs.readFileSync(tsDriveServicePath, 'utf8');

    expect(javaSource).toContain(GOOGLE_OAUTH_CONFIG.androidClientId);
    expect(javaSource).not.toMatch(/GOCSPX-|client_secret/i);
    expect(tsSource).not.toMatch(/GOCSPX-|client_secret/i);
    expect(javaSource).not.toContain('"PATCH"');
    expect(javaSource).not.toContain('"DELETE"');
    expect(tsSource).not.toContain("method: 'PATCH'");
    expect(tsSource).not.toContain("method: 'DELETE'");
  });

  it('V3 BACKUP & RESTORE HARDENING: annotated photo round-trip, MERGE photo dedupe, REPLACE clears stale UNCLASSIFIED, rejects empty checksums', async () => {
    const rep = {
      id: 'rep-v3-hardening',
      title: 'V3 Hardening Test',
      unit: 'BNC',
      date: '2026-12-23',
      inspectorName: 'Trịnh Văn Sơn',
      status: 'In Progress',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveReport(rep);
    const area = await ensureArea(rep.id, 'Alpine Coaster 3', '2026-12-23');
    const photo = await savePhotoFromDataUrl({
      dataUrl: TINY_JPEG_DATA_URL,
      originalName: 'bolt.jpg',
      status: 'CLASSIFIED',
      reportId: rep.id,
      findingId: 'F-001',
      capturedAt: 1797220000000,
    });
    const annDataUrl = TINY_JPEG_DATA_URL.replace('AAAA', 'AAAB');
    const annotated = await saveAnnotatedPhoto(photo.id, annDataUrl);

    await saveFinding({
      id: 'F-001',
      reportId: rep.id,
      areaId: area.id,
      areaName: area.name,
      equipment: 'Bulông ghế',
      findingDescription: 'Lỏng bulông\nCần siết lại ngay',
      priority: 'TYPE 1',
      recommendation: 'Siết lực chuẩn\nKiểm tra lại',
      inspectedBy: 'Trịnh Văn Sơn',
      date: '2026-12-23',
      status: 'Open',
      createdTime: 1000,
      photos: [annotated],
    });

    await savePhotoFromDataUrl({
      dataUrl: TINY_JPEG_DATA_URL,
      originalName: 'quick-1.jpg',
      status: 'UNCLASSIFIED',
      reportId: null,
      findingId: null,
      capturedAt: 1797220005000,
    });

    const backup = await buildPortableV3BackupZipBytes();

    // 1. MERGE restore onto same DB must NOT duplicate photos
    const mergeRes = await restoreOrMigrateFromBytes(backup.bytes, backup.fileName, 'MERGE');
    expect(mergeRes.success).toBe(true);
    expect(mergeRes.reportsSkippedDuplicate).toBe(1);
    expect(mergeRes.findingsSkippedDuplicate).toBe(1);
    expect((await getPhotos()).length).toBe(2);

    // 2. REPLACE restore clears stale UNCLASSIFIED photos before restoring backup
    await savePhotoFromDataUrl({
      dataUrl: TINY_JPEG_DATA_URL,
      originalName: 'stale-unclassified.jpg',
      status: 'UNCLASSIFIED',
      reportId: null,
      findingId: null,
      capturedAt: 1797220099999,
    });
    expect((await getUnclassifiedPhotos()).length).toBe(2);

    const replaceRes = await restoreOrMigrateFromBytes(backup.bytes, backup.fileName, 'REPLACE');
    expect(replaceRes.success).toBe(true);
    expect((await getUnclassifiedPhotos()).length).toBe(1);
    const restoredFindings = await getFindings(rep.id);
    expect(restoredFindings[0].photos[0].annotatedDataUrl).toBeTruthy();

    // 3. Reject crafted V3 manifest with empty checksums: {}
    const tamperedZip = new JSZip();
    tamperedZip.file('data.json', JSON.stringify({ reports: [], areas: [], findings: [], photos: [] }));
    tamperedZip.file(
      'manifest.json',
      JSON.stringify({
        backupFormatVersion: '3.0-android-sqlite',
        checksums: {},
      })
    );
    const tamperedBytes = await tamperedZip.generateAsync({ type: 'uint8array' });
    const inspected = await inspectBackupBytes(tamperedBytes, 'crafted.zip');
    expect(inspected.valid).toBe(false);
  });

  it('EXPORT & REPOSITORY FIXES: descending finding order, printable HTML line breaks, case-insensitive Excel sheet names', async () => {
    const rep = {
      id: 'rep-sort-export',
      title: 'Export Test Report',
      unit: 'BNC',
      date: '2026-12-23',
      inspectorName: 'Trịnh Văn Sơn',
      status: 'In Progress',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveReport(rep);
    const a1 = await ensureArea(rep.id, "'Ride Alpha'", '2026-12-23');
    const a2 = await ensureArea(rep.id, 'ride alpha', '2026-12-23');

    await saveFinding({
      id: 'F-001',
      reportId: rep.id,
      areaId: a1.id,
      areaName: a1.name,
      equipment: 'Cáp kéo',
      findingDescription: 'Dòng 1\nDòng 2',
      priority: 'TYPE 1',
      recommendation: 'Bước 1\nBước 2',
      inspectedBy: 'Sơn',
      date: '2026-12-23',
      status: 'Open',
      createdTime: 100,
      photos: [],
    });
    await saveFinding({
      id: 'F-002',
      reportId: rep.id,
      areaId: a2.id,
      areaName: a2.name,
      equipment: 'Khóa ghế',
      findingDescription: 'Theo dõi định kỳ',
      priority: 'THEO DÕI',
      recommendation: 'Kiểm tra tuần tới',
      inspectedBy: 'Sơn',
      date: '2026-12-23',
      status: 'Open',
      createdTime: 500,
      photos: [],
    });

    // Verify descending order (newest first) when filtering by reportId
    const ordered = await getFindings(rep.id);
    expect(ordered.map((f) => f.id)).toEqual(['F-002', 'F-001']);

    // Printable HTML preserves newlines as <br/> and counts TYPE 1 + THEO DÕI
    const html = await buildPrintableReportHtml(rep, [a1, a2], ordered);
    expect(html).toContain('Dòng 1<br/>Dòng 2');
    expect(html).toContain('Bước 1<br/>Bước 2');
    expect(html).toContain('Type 1 (Đỏ)');
    expect(html).toContain('Theo Dõi (Tím)');

    // Excel handles leading/trailing apostrophes and case-insensitive duplicate sheet names without throwing
    const wb = await buildSunGroupExcelWorkbook(rep, [a1, a2], ordered);
    expect(wb.worksheets.length).toBe(4); // Tổng Hợp, Tất Cả Phát Hiện, Ride Alpha, Ride Alpha (2)
  });

  it('THEME SYSTEM & ANDROID NATIVE SYNC AUDIT: Light/Dark/System tokens, FOUC guard, isolated setting, versioned APK 2.2.0', async () => {
    // 1. Device-local theme preference persists cleanly in app_settings without touching business tables
    await setAppSetting('app_theme_mode', 'dark');
    expect(await getAppSetting('app_theme_mode')).toBe('dark');
    await setAppSetting('app_theme_mode', 'system');
    expect(await getAppSetting('app_theme_mode')).toBe('system');
    expect((await getReports()).length).toBe(0);

    // 2. Verify unified CSS tokens for Light & Dark modes + FOUC script
    const css = fs.readFileSync(path.resolve(__dirname, '../src/index.css'), 'utf8');
    expect(css).toContain(':root {');
    expect(css).toContain(':root.dark {');
    expect(css).toContain('--rrn-bg-app:');
    expect(css).toContain('--rrn-text-primary:');

    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    expect(indexHtml).toContain("localStorage.getItem('rrn_theme_mode')");

    // 3. Verify Android native DayNight resources, RideSystemUiPlugin & version bump 2.2.0
    const mainAct = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/java/com/sungroup/ridereportnotes/MainActivity.java'
      ),
      'utf8'
    );
    expect(mainAct).toContain('RideSystemUiPlugin.class');
    expect(mainAct).toContain('RideLanSharePlugin.class');
    expect(mainAct).toContain('RideAppUpdatePlugin.class');
    expect(mainAct).toContain('SplashScreen.installSplashScreen(this)');

    const gradle = fs.readFileSync(
      path.resolve(__dirname, '../android/app/build.gradle'),
      'utf8'
    );
    expect(gradle).toContain('applicationId "com.sungroup.ridereportnotes"');
    expect(gradle).toContain('versionCode 20603');
    expect(gradle).toContain('versionName "2.6.3"');
  });

  it('ANDROID AUTO UPDATE: ignores Windows-only releases, verifies official GitHub APK + SHA-256 & anti-downgrade', () => {
    // 1. Windows-only release v2.5.2 MUST NOT trigger an Android update!
    const winOnly = selectLatestOfficialAndroidRelease([
      {
        tag_name: 'v2.5.2',
        name: 'Ride Report Notes Desktop v2.5.2',
        draft: false,
        prerelease: false,
        assets: [
          {
            name: 'RideReportNotes-Setup-2.5.2.exe',
            size: 95_000_000,
            browser_download_url:
              'https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/v2.5.2/RideReportNotes-Setup-2.5.2.exe',
          },
          {
            name: 'latest.yml',
            size: 400,
            browser_download_url:
              'https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/v2.5.2/latest.yml',
          },
        ],
      },
    ]);
    expect(winOnly).toBeNull();

    // 2. Mixed releases: picks highest official Android APK, ignores draft/prerelease/untrusted/Windows-only
    const sampleSha = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const picked = selectLatestOfficialAndroidRelease([
      {
        tag_name: 'v2.9.0',
        name: 'Windows Only v2.9.0',
        draft: false,
        prerelease: false,
        assets: [
          {
            name: 'RideReportNotes-Setup-2.9.0.exe',
            size: 90_000_000,
            browser_download_url:
              'https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/v2.9.0/RideReportNotes-Setup-2.9.0.exe',
          },
        ],
      },
      {
        tag_name: 'android-v2.7.0',
        name: 'Draft APK',
        draft: true,
        prerelease: false,
        assets: [
          {
            name: 'RideReportNotes-v2.7.0-android.apk',
            size: 12_000_000,
            browser_download_url:
              'https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/android-v2.7.0/RideReportNotes-v2.7.0-android.apk',
          },
        ],
      },
      {
        tag_name: 'android-v2.6.0',
        name: 'Ride Report Notes Android v2.6.0',
        body: 'Cải thiện Google Sign-In, LAN Hotspot và Auto Update APK.',
        draft: false,
        prerelease: false,
        published_at: '2026-12-23T09:00:00Z',
        assets: [
          {
            name: 'RideReportNotes-v2.6.0-android.apk',
            size: 11_500_000,
            browser_download_url:
              'https://github.com/sonkanyki27032002-max/ride-report-notes/releases/download/android-v2.6.0/RideReportNotes-v2.6.0-android.apk',
            digest: `sha256:${sampleSha}`,
          },
        ],
      },
    ]);
    expect(picked).not.toBeNull();
    expect(picked?.versionName).toBe('2.6.0');
    expect(picked?.inlineSha256).toBe(sampleSha);
    expect(compareSemVer(picked!.versionName, '2.3.0')).toBe(1);
    expect(compareSemVer(picked!.versionName, '2.6.0')).toBe(0);
    expect(isTrustedGitHubApkDownloadUrl(picked!.apkDownloadUrl)).toBe(true);
    expect(
      isTrustedGitHubApkDownloadUrl('https://evil.example.com/RideReportNotes-v2.6.0-android.apk')
    ).toBe(false);
    expect(extractSha256Hex(`sha256:${sampleSha.toUpperCase()}`)).toBe(sampleSha);

    // 3. Verify updated Android OAuth SHA-1 matches real keystore, PKCE IntentFilter has no broken hostless path, & ZERO Client Secret
    expect(GOOGLE_OAUTH_CONFIG.androidDebugSha1).toBe(
      '8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6'
    );
    expect(JSON.stringify(GOOGLE_OAUTH_CONFIG)).not.toContain('GOCSPX-');
    expect(compareSemVer('2.6.3', '2.6.2')).toBe(1);

    const driveJava = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/java/com/sungroup/ridereportnotes/plugins/RideDriveAuthPlugin.java'
      ),
      'utf8'
    );
    expect(driveJava).toContain('GoogleAuthUtil.getToken');
    expect(driveJava).toContain('GoogleSignIn.getClient');
    expect(driveJava).toContain('GoogleSignInStatusCodes.SIGN_IN_CANCELLED');
    expect(driveJava).not.toContain('client_secret');

    const manifest = fs.readFileSync(
      path.resolve(__dirname, '../android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifest).toContain(
      '<data android:scheme="com.googleusercontent.apps.182926987961-p28rndtdo6lj51ihb100f14b8p3927tp" />'
    );
    expect(manifest).not.toContain('android:path="/oauth2redirect"');

    // 4. Verify Android WebView IME composition guard: captureInput MUST be false so Vietnamese Telex (Gboard/Laban Key) works
    const capConfigTs = fs.readFileSync(
      path.resolve(__dirname, '../capacitor.config.ts'),
      'utf8'
    );
    expect(capConfigTs).toMatch(/^\s*captureInput:\s*false\b/m);
    expect(capConfigTs).not.toMatch(/^\s*captureInput:\s*true\b/m);
  });

  it('CROSS-PLATFORM ADAPTERS, AUTO-SAVE DRAFTS & LEGACY WEB DB RECOVERY (SunGroupRideReportDB)', async () => {
    // 1. Platform feature detection: Desktop Web hides camera capture; Android APK enables native camera
    const desktopCaps = getPlatformCapabilities();
    expect(desktopCaps.isDesktopWeb).toBe(true);
    expect(desktopCaps.supportsCameraCapture).toBe(false);

    const nativeSpy = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const platSpy = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    try {
      const androidCaps = getPlatformCapabilities();
      expect(androidCaps.kind).toBe('android-native');
      expect(androidCaps.supportsCameraCapture).toBe(true);
      expect(androidCaps.supportsDirectoryPicker).toBe(false);
    } finally {
      nativeSpy.mockRestore();
      platSpy.mockRestore();
    }

    // 2. Auto-Save Draft round-trip persistence + clean removal
    const savedAt = await saveFindingDraft({
      reportId: 'rep-draft-1',
      date: '2026-12-23',
      areaName: 'Alpine Coaster 3',
      equipment: 'Dây đai an toàn',
      findingDescription: 'Bản nháp đang nhập dở',
      priority: 'TYPE 1',
      recommendation: 'Thay mới ngay',
      inspectedBy: 'Trịnh Văn Sơn',
      photoIds: [],
      savedAt: Date.now(),
    });
    expect(savedAt).toBeGreaterThan(0);
    const loadedDraft = await loadFindingDraft('rep-draft-1');
    expect(loadedDraft?.equipment).toBe('Dây đai an toàn');
    expect(loadedDraft?.findingDescription).toBe('Bản nháp đang nhập dở');
    await clearFindingDraft('rep-draft-1');
    expect(await loadFindingDraft('rep-draft-1')).toBeNull();

    // 3. Legacy SunGroupRideReportDB non-destructive scan & safe MERGE recovery
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('SunGroupRideReportDB', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('areas')) db.createObjectStore('areas', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('findings')) db.createObjectStore('findings', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('userProfile')) db.createObjectStore('userProfile', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['reports', 'areas', 'findings'], 'readwrite');
        tx.objectStore('reports').put({
          id: 'rep-legacy-1',
          title: 'Legacy PC Report',
          unit: 'BNC',
          date: '2026-11-10',
          inspectorName: 'Sơn',
          status: 'In Progress',
          createdAt: 1700000000000,
          updatedAt: 1700000000000,
        });
        tx.objectStore('areas').put({
          id: 'area-legacy-1',
          reportId: 'rep-legacy-1',
          name: 'Ferris Wheel',
          createdAt: 1700000000000,
        });
        tx.objectStore('findings').put({
          id: 'F-LEGACY-001',
          reportId: 'rep-legacy-1',
          areaId: 'area-legacy-1',
          areaName: 'Ferris Wheel',
          equipment: 'Cửa cabin',
          findingDescription: 'Khóa cửa cabin rơ nhẹ',
          priority: 'TYPE 2',
          recommendation: 'Căn chỉnh bản lề',
          inspectedBy: 'Sơn',
          date: '2026-11-10',
          status: 'Open',
          createdTime: 1700000000000,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    const discovered = await scanLegacyBrowserDatabases();
    const legacy = discovered.find((d) => d.dbName === 'SunGroupRideReportDB');
    expect(legacy).toBeDefined();
    expect(legacy?.reportsCount).toBe(1);
    expect(legacy?.findingsCount).toBe(1);

    const recovery = await recoverLegacyBrowserDbMerge('SunGroupRideReportDB');
    expect(recovery.success).toBe(true);
    expect(recovery.reportsImported).toBe(1);
    expect(recovery.findingsImported).toBe(1);
    expect((await getReports()).some((r) => r.id === 'rep-legacy-1')).toBe(true);

    // 4. Verify Web GIS preload in index.html & PKCE handleOnResume recovery in Android plugin
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    expect(indexHtml).toContain('https://accounts.google.com/gsi/client');
    const driveJava = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/java/com/sungroup/ridereportnotes/plugins/RideDriveAuthPlugin.java'
      ),
      'utf8'
    );
    expect(driveJava).toContain('protected void handleOnResume()');
  });
});

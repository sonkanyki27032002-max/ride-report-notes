import Dexie, { type Table } from 'dexie';
import { DEFAULT_PROFILE, buildSunGroupSampleSeed } from '../constants/presets';
import { RideStorage, isNativeAndroid, resolveNativeFileUrl } from '../native/plugins';
import {
  normalizePriority,
  type BackupHistoryRecord,
  type InspectionArea,
  type InspectionFinding,
  type InspectionReport,
  type PhotoRecord,
  type PhotoStatus,
  type StorageHealth,
  type UserProfile,
} from '../types/models';

/**
 * Web/Test fallback Dexie database (mirrors the Android SQLite schema).
 * On Android APK, 100% of business data is stored in Native Android SQLite
 * and 100% of images are stored as real files in Android App-Specific Storage.
 */
class WebFallbackDB extends Dexie {
  reports!: Table<InspectionReport, string>;
  areas!: Table<InspectionArea, string>;
  findings!: Table<Omit<InspectionFinding, 'photos'>, string>;
  photos!: Table<PhotoRecord, string>;
  userProfile!: Table<{ key: string; value: UserProfile }, string>;
  appSettings!: Table<{ key: string; value: string; updatedAt: number }, string>;
  backupHistory!: Table<BackupHistoryRecord, string>;

  constructor() {
    super('RideReportNotesFallbackDB');
    this.version(1).stores({
      reports: 'id, unit, date, createdAt',
      areas: 'id, reportId, name, createdAt',
      findings: 'id, reportId, areaId, areaName, priority, status, createdTime',
      photos: 'id, status, reportId, findingId, capturedAt, sortOrder',
      userProfile: 'key',
      appSettings: 'key',
      backupHistory: 'id, provider, createdAt',
    });
  }
}

let webDbInstance: WebFallbackDB | null = null;
function getWebDb(): WebFallbackDB {
  if (!webDbInstance) {
    webDbInstance = new WebFallbackDB();
  }
  return webDbInstance;
}

export function hydratePhotoUrls(photo: PhotoRecord): PhotoRecord {
  const ver = photo.updatedAt || photo.capturedAt;
  const displayUrl =
    resolveNativeFileUrl(photo.displayUrl, ver) ||
    resolveNativeFileUrl(photo.filePath, ver) ||
    photo.originalDataUrl ||
    photo.thumbnail;

  const annotatedDisplayUrl =
    resolveNativeFileUrl(photo.annotatedDisplayUrl, ver) ||
    resolveNativeFileUrl(photo.annotatedPath, ver) ||
    photo.annotatedDataUrl;

  const thumbDisplayUrl =
    resolveNativeFileUrl(photo.thumbDisplayUrl, ver) ||
    resolveNativeFileUrl(photo.thumbPath, ver) ||
    annotatedDisplayUrl ||
    displayUrl ||
    photo.thumbnail ||
    photo.originalDataUrl;

  return {
    ...photo,
    displayUrl,
    annotatedDisplayUrl,
    thumbDisplayUrl,
    thumbnail: thumbDisplayUrl,
  };
}

function hydrateFinding(finding: InspectionFinding): InspectionFinding {
  const photos = (finding.photos || []).map(hydratePhotoUrls);
  const first = photos[0];
  const primaryThumb =
    first?.annotatedDisplayUrl ||
    first?.thumbDisplayUrl ||
    first?.displayUrl ||
    finding.thumbnail ||
    '';
  return {
    ...finding,
    priority: normalizePriority(finding.priority),
    area: finding.areaName,
    createdDate: finding.date,
    photos,
    thumbnail: primaryThumb,
  };
}

export function getPhotoPreviewSrc(photo?: PhotoRecord | null): string {
  if (!photo) return '';
  return (
    photo.annotatedDisplayUrl ||
    photo.annotatedDataUrl ||
    photo.thumbDisplayUrl ||
    photo.displayUrl ||
    photo.thumbnail ||
    photo.originalDataUrl ||
    ''
  );
}

export function getPhotoFullSrc(photo?: PhotoRecord | null): string {
  if (!photo) return '';
  return (
    photo.annotatedDisplayUrl ||
    photo.annotatedDataUrl ||
    photo.displayUrl ||
    photo.originalDataUrl ||
    photo.thumbDisplayUrl ||
    photo.thumbnail ||
    ''
  );
}

export async function initializeDatabase(): Promise<{
  ok: boolean;
  schemaVersion: number;
  integrityOk: boolean;
  integrityMessage: string;
}> {
  if (isNativeAndroid()) {
    return RideStorage.initialize();
  }
  const db = getWebDb();
  await db.open();
  return {
    ok: true,
    schemaVersion: 1,
    integrityOk: true,
    integrityMessage: 'Web fallback IndexedDB ready',
  };
}

export async function getUserProfile(): Promise<UserProfile> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getProfile();
    return res.profile || DEFAULT_PROFILE;
  }
  const db = getWebDb();
  const row = await db.userProfile.get('current');
  if (row?.value) return row.value;
  await db.userProfile.put({ key: 'current', value: DEFAULT_PROFILE });
  return DEFAULT_PROFILE;
}

export async function saveUserProfile(profile: UserProfile): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.saveProfile({ profile });
    return;
  }
  const db = getWebDb();
  await db.userProfile.put({ key: 'current', value: profile });
}

export async function getAppSetting(key: string): Promise<string | null> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getSetting({ key });
    return res.value ?? null;
  }
  try {
    const db = getWebDb();
    const row = await db.appSettings.get(key);
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.setSetting({ key, value });
    return;
  }
  const db = getWebDb();
  await db.appSettings.put({ key, value, updatedAt: Date.now() });
}

export async function getReports(): Promise<InspectionReport[]> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getReports();
    return res.reports || [];
  }
  const db = getWebDb();
  return db.reports.orderBy('createdAt').reverse().toArray();
}

export async function saveReport(report: InspectionReport): Promise<void> {
  const normalized: InspectionReport = {
    ...report,
    updatedAt: Date.now(),
  };
  if (isNativeAndroid()) {
    await RideStorage.saveReport({ report: normalized });
    return;
  }
  const db = getWebDb();
  await db.reports.put(normalized);
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function deleteReport(reportId: string): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.deleteReport({ reportId });
    return;
  }
  const db = getWebDb();
  await db.transaction('rw', db.reports, db.areas, db.findings, db.photos, async () => {
    await db.reports.delete(reportId);
    await db.areas.where('reportId').equals(reportId).delete();
    await db.findings.where('reportId').equals(reportId).delete();
    // Delete ONLY classified photos tied strictly to this report; NEVER delete UNCLASSIFIED photos
    await db.photos
      .where('reportId')
      .equals(reportId)
      .filter((p) => p.status === 'CLASSIFIED')
      .delete();
  });
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function getAreas(reportId?: string): Promise<InspectionArea[]> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getAreas(reportId ? { reportId } : {});
    return res.areas || [];
  }
  const db = getWebDb();
  if (reportId) {
    return db.areas.where('reportId').equals(reportId).toArray();
  }
  return db.areas.toArray();
}

export async function saveArea(area: InspectionArea): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.saveArea({ area });
    return;
  }
  const db = getWebDb();
  await db.areas.put({ ...area, updatedAt: Date.now() });
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function ensureArea(
  reportId: string,
  name: string,
  date?: string
): Promise<InspectionArea> {
  const trimmed = name.trim();
  const existing = (await getAreas(reportId)).find(
    (a) => a.name.trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (existing) return existing;
  const today = new Date().toISOString().split('T')[0];
  const created: InspectionArea = {
    id: `area-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    reportId,
    name: trimmed,
    date: date || today,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await saveArea(created);
  return created;
}

export async function deleteArea(areaId: string): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.deleteArea({ areaId });
    return;
  }
  const db = getWebDb();
  await db.transaction('rw', db.areas, db.findings, db.photos, async () => {
    const areaFindings = await db.findings.where('areaId').equals(areaId).toArray();
    const findingIds = new Set(areaFindings.map((f) => f.id));
    await db.areas.delete(areaId);
    await db.findings.where('areaId').equals(areaId).delete();
    if (findingIds.size > 0) {
      await db.photos
        .filter((p) => p.status === 'CLASSIFIED' && !!p.findingId && findingIds.has(p.findingId))
        .delete();
    }
  });
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function renameArea(
  area: InspectionArea,
  newName: string,
  newDate?: string
): Promise<InspectionArea> {
  const trimmed = newName.trim();
  if (!trimmed) return area;
  if (isNativeAndroid()) {
    const res = await RideStorage.renameArea({
      areaId: area.id,
      reportId: area.reportId,
      newName: trimmed,
      newDate,
    });
    return res.area;
  }
  const db = getWebDb();
  const oldLower = (area.name || '').trim().toLowerCase();
  let result = area;
  await db.transaction('rw', db.areas, db.findings, async () => {
    const dup = await db.areas
      .where('reportId')
      .equals(area.reportId)
      .filter((a) => a.id !== area.id && a.name.trim().toLowerCase() === trimmed.toLowerCase())
      .first();
    const targetId = dup ? dup.id : area.id;
    const targetName = dup ? dup.name : trimmed;
    if (dup) {
      await db.areas.delete(area.id);
      result = dup;
    } else {
      const updated: InspectionArea = {
        ...area,
        name: trimmed,
        date: newDate || area.date,
        updatedAt: Date.now(),
      };
      await db.areas.put(updated);
      result = updated;
    }
    const matching = await db.findings
      .where('reportId')
      .equals(area.reportId)
      .filter(
        (f) =>
          f.areaId === area.id ||
          (!!oldLower && (f.areaName || '').trim().toLowerCase() === oldLower)
      )
      .toArray();
    if (matching.length > 0) {
      await db.findings.bulkPut(
        matching.map((f) => ({
          ...f,
          areaId: targetId,
          areaName: targetName,
          area: targetName,
          updatedAt: Date.now(),
        }))
      );
    }
  });
  await setAppSetting('local_last_modified', String(Date.now()));
  return result;
}

export async function getFindings(reportId?: string): Promise<InspectionFinding[]> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getFindings(reportId ? { reportId } : {});
    return (res.findings || []).map(hydrateFinding);
  }
  const db = getWebDb();
  const rows = reportId
    ? (await db.findings.where('reportId').equals(reportId).toArray()).sort(
        (a, b) => (b.createdTime || 0) - (a.createdTime || 0)
      )
    : await db.findings.orderBy('createdTime').reverse().toArray();
  const allPhotos = await db.photos.where('status').equals('CLASSIFIED').toArray();
  const byFinding = new Map<string, PhotoRecord[]>();
  for (const p of allPhotos) {
    if (!p.findingId) continue;
    const list = byFinding.get(p.findingId) || [];
    list.push(p);
    byFinding.set(p.findingId, list);
  }
  return rows.map((row) => {
    const photos = (byFinding.get(row.id) || []).sort((a, b) => a.sortOrder - b.sortOrder);
    return hydrateFinding({ ...row, photos });
  });
}

/**
 * Generates a GLOBALLY UNIQUE, stable Finding ID.
 * Fixes the critical bug in the original Web PWA where `F-${count+1}`
 * collided across different reports or after deleting an earlier finding.
 */
export async function generateNextFindingId(reportId: string, unit?: string): Promise<string> {
  if (isNativeAndroid()) {
    const res = await RideStorage.generateNextFindingId({ reportId, unit });
    return res.id;
  }
  const db = getWebDb();
  const allFindings = await db.findings.toArray();
  const existingIds = new Set(allFindings.map((f) => f.id));
  const reportFindings = allFindings.filter((f) => f.reportId === reportId);
  let maxSeq = 0;
  for (const f of reportFindings) {
    const m = f.id.match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  }
  const nextNum = Math.max(maxSeq + 1, reportFindings.length + 1);
  const simpleCandidate = `F-${String(nextNum).padStart(3, '0')}`;
  if (!existingIds.has(simpleCandidate)) {
    return simpleCandidate;
  }
  const shortTag = (unit || reportId.slice(-4)).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'RPT';
  let seq = nextNum;
  let candidate = `${shortTag}-F-${String(seq).padStart(3, '0')}`;
  while (existingIds.has(candidate)) {
    seq++;
    candidate = `${shortTag}-F-${String(seq).padStart(3, '0')}`;
  }
  return candidate;
}

export async function saveFinding(finding: InspectionFinding): Promise<string> {
  const normalized: InspectionFinding = {
    ...finding,
    priority: normalizePriority(finding.priority),
    area: finding.areaName,
    createdDate: finding.date,
    updatedAt: Date.now(),
  };

  if (isNativeAndroid()) {
    const res = await RideStorage.saveFinding({ finding: normalized });
    return res.findingId || normalized.id;
  }

  const db = getWebDb();
  const { photos, ...findingRow } = normalized;
  await db.transaction('rw', db.findings, db.photos, db.reports, async () => {
    await db.findings.put(findingRow);
    // Keep only photos currently attached to this finding
    const prevPhotos = await db.photos.where('findingId').equals(normalized.id).toArray();
    const keepIds = new Set((photos || []).map((p) => p.id));
    for (const prev of prevPhotos) {
      if (!keepIds.has(prev.id)) {
        // Delete removed finding photo unless already unlinked
        await db.photos.delete(prev.id);
      }
    }
    if (photos && photos.length > 0) {
      const updatedPhotos: PhotoRecord[] = photos.map((p, idx) => ({
        ...p,
        status: 'CLASSIFIED',
        reportId: normalized.reportId,
        findingId: normalized.id,
        sortOrder: idx,
        updatedAt: Date.now(),
      }));
      await db.photos.bulkPut(updatedPhotos);
    }
    const rep = await db.reports.get(normalized.reportId);
    if (rep) {
      await db.reports.put({ ...rep, updatedAt: Date.now() });
    }
  });
  await setAppSetting('local_last_modified', String(Date.now()));
  return normalized.id;
}

export async function deleteFinding(findingId: string): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.deleteFinding({ findingId });
    return;
  }
  const db = getWebDb();
  await db.transaction('rw', db.findings, db.photos, async () => {
    await db.findings.delete(findingId);
    await db.photos
      .where('findingId')
      .equals(findingId)
      .filter((p) => p.status === 'CLASSIFIED')
      .delete();
  });
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function toggleFindingStatus(finding: InspectionFinding): Promise<'Open' | 'Closed'> {
  if (isNativeAndroid()) {
    const res = await RideStorage.toggleFindingStatus({ findingId: finding.id });
    return res.status;
  }
  const nextStatus: 'Open' | 'Closed' = finding.status === 'Closed' ? 'Open' : 'Closed';
  const db = getWebDb();
  const existing = await db.findings.get(finding.id);
  if (existing) {
    await db.findings.put({ ...existing, status: nextStatus, updatedAt: Date.now() });
  }
  await setAppSetting('local_last_modified', String(Date.now()));
  return nextStatus;
}

export async function getPhotos(filter?: {
  status?: PhotoStatus;
  findingId?: string;
  reportId?: string;
}): Promise<PhotoRecord[]> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getPhotos(filter || {});
    return (res.photos || []).map(hydratePhotoUrls);
  }
  const db = getWebDb();
  let list = await db.photos.toArray();
  if (filter?.status) list = list.filter((p) => p.status === filter.status);
  if (filter?.findingId) list = list.filter((p) => p.findingId === filter.findingId);
  if (filter?.reportId) list = list.filter((p) => p.reportId === filter.reportId);
  if (filter?.status === 'UNCLASSIFIED') {
    list.sort((a, b) => b.capturedAt - a.capturedAt);
  } else {
    list.sort((a, b) => a.sortOrder - b.sortOrder || b.capturedAt - a.capturedAt);
  }
  return list.map(hydratePhotoUrls);
}

export async function getUnclassifiedPhotos(): Promise<PhotoRecord[]> {
  return getPhotos({ status: 'UNCLASSIFIED' });
}

export async function savePhotoFromDataUrl(opts: {
  dataUrl: string;
  originalName?: string;
  status?: PhotoStatus;
  reportId?: string | null;
  findingId?: string | null;
  caption?: string;
  capturedAt?: number;
  width?: number;
  height?: number;
  sha256?: string;
  fileSize?: number;
}): Promise<PhotoRecord> {
  const now = opts.capturedAt || Date.now();
  const defaultName = `RIDE_${new Date(now).toISOString().replace(/[-:T]/g, '').slice(0, 15)}_${Math.random().toString(36).substring(2, 5).toUpperCase()}.jpg`;
  const originalName = opts.originalName || defaultName;
  const mimeMatch = opts.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';
  const base64Data = mimeMatch?.[2] || opts.dataUrl;

  if (isNativeAndroid()) {
    const res = await RideStorage.savePhotoFromBase64({
      base64Data,
      originalName,
      mimeType,
      status: opts.status || 'UNCLASSIFIED',
      reportId: opts.reportId ?? null,
      findingId: opts.findingId ?? null,
      caption: opts.caption || '',
      capturedAt: now,
    });
    return hydratePhotoUrls(res.photo);
  }

  const photoId = `photo-${now}-${Math.random().toString(36).substring(2, 8)}`;
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  const record: PhotoRecord = {
    id: photoId,
    status: opts.status || 'UNCLASSIFIED',
    reportId: opts.reportId ?? null,
    findingId: opts.findingId ?? null,
    filePath: `photos/${photoId}.${ext}`,
    thumbPath: `thumbs/${photoId}_thumb.${ext}`,
    originalDataUrl: opts.dataUrl,
    thumbnail: opts.dataUrl,
    displayUrl: opts.dataUrl,
    thumbDisplayUrl: opts.dataUrl,
    originalName,
    mimeType,
    fileSize: opts.fileSize || Math.round((base64Data.length * 3) / 4),
    width: opts.width,
    height: opts.height,
    sha256: opts.sha256,
    caption: opts.caption || '',
    capturedAt: now,
    timestampLabel: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
  };
  const db = getWebDb();
  await db.photos.put(record);
  await setAppSetting('local_last_modified', String(Date.now()));
  return hydratePhotoUrls(record);
}

export async function saveAnnotatedPhoto(photoId: string, annotatedDataUrl: string): Promise<PhotoRecord> {
  const match = annotatedDataUrl.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
  const base64Data = match?.[1] || annotatedDataUrl;
  if (isNativeAndroid()) {
    const res = await RideStorage.saveAnnotatedPhoto({ photoId, base64Data });
    return hydratePhotoUrls(res.photo);
  }
  const db = getWebDb();
  const existing = await db.photos.get(photoId);
  if (!existing) throw new Error('Không tìm thấy ảnh để lưu đánh dấu.');
  const updated: PhotoRecord = {
    ...existing,
    annotatedPath: `photos/${photoId}_ann.jpg`,
    annotatedDataUrl,
    annotatedDisplayUrl: annotatedDataUrl,
    thumbnail: annotatedDataUrl,
    thumbDisplayUrl: annotatedDataUrl,
    updatedAt: Date.now(),
  };
  await db.photos.put(updated);
  await setAppSetting('local_last_modified', String(Date.now()));
  return hydratePhotoUrls(updated);
}

/**
 * Atomically classify 1 or many UNCLASSIFIED photos into an existing or new Finding.
 * - NEVER duplicates image files
 * - NEVER deletes image files
 * - Atomic transaction: if any step fails, photos remain safely UNCLASSIFIED
 */
export async function classifyUnclassifiedPhotos(opts: {
  photoIds: string[];
  reportId: string;
  areaId?: string;
  areaName: string;
  areaDate?: string;
  targetFindingId?: string;
  newFinding?: Partial<InspectionFinding>;
}): Promise<{ finding: InspectionFinding; classifiedCount: number }> {
  if (!opts.photoIds || opts.photoIds.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 ảnh để phân loại.');
  }
  if (!opts.reportId) {
    throw new Error('Vui lòng chọn báo cáo đích.');
  }

  if (isNativeAndroid()) {
    const res = await RideStorage.classifyPhotos(opts);
    return {
      finding: hydrateFinding(res.finding),
      classifiedCount: res.classifiedCount,
    };
  }

  const db = getWebDb();
  const profile = await getUserProfile();
  let resultFinding: InspectionFinding | null = null;
  let classifiedCount = 0;

  await db.transaction('rw', db.reports, db.areas, db.findings, db.photos, async () => {
    const report = await db.reports.get(opts.reportId);
    if (!report) throw new Error('Báo cáo đích không tồn tại.');

    const cleanAreaName = (opts.areaName || 'Khu vực chung').trim();
    let area = opts.areaId ? await db.areas.get(opts.areaId) : undefined;
    if (!area) {
      area = await db.areas
        .where('reportId')
        .equals(opts.reportId)
        .filter((a) => a.name.trim().toLowerCase() === cleanAreaName.toLowerCase())
        .first();
    }
    if (!area) {
      const today = new Date().toISOString().split('T')[0];
      area = {
        id: `area-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        reportId: opts.reportId,
        name: cleanAreaName,
        date: opts.areaDate || today,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await db.areas.put(area);
    }

    let findingRow = opts.targetFindingId ? await db.findings.get(opts.targetFindingId) : undefined;
    if (!findingRow) {
      const newId = opts.newFinding?.id || (await generateNextFindingId(opts.reportId, report.unit));
      const today = new Date().toISOString().split('T')[0];
      findingRow = {
        id: newId,
        reportId: opts.reportId,
        areaId: area.id,
        areaName: area.name,
        area: area.name,
        equipment: opts.newFinding?.equipment?.trim() || '',
        findingDescription:
          opts.newFinding?.findingDescription?.trim() || 'Ghi nhận hiện trường bằng hình ảnh',
        priority: normalizePriority(opts.newFinding?.priority),
        recommendation: opts.newFinding?.recommendation?.trim() || '',
        inspectedBy:
          opts.newFinding?.inspectedBy?.trim() ||
          `${profile.name}${profile.unit ? ` (${profile.unit})` : ''}`,
        date: opts.newFinding?.date || area.date || today,
        createdDate: opts.newFinding?.date || area.date || today,
        status: opts.newFinding?.status || 'Open',
        createdTime: Date.now(),
        updatedAt: Date.now(),
      };
      await db.findings.put(findingRow);
    }

    const existingAttached = await db.photos.where('findingId').equals(findingRow.id).toArray();
    let nextSort = existingAttached.length;

    for (const photoId of opts.photoIds) {
      const p = await db.photos.get(photoId);
      if (!p) continue;
      if (p.findingId && p.findingId !== findingRow.id && p.status === 'CLASSIFIED') {
        throw new Error(`Ảnh ${p.originalName} đã được gắn cho phát hiện khác.`);
      }
      await db.photos.put({
        ...p,
        status: 'CLASSIFIED',
        reportId: opts.reportId,
        findingId: findingRow.id,
        sortOrder: nextSort++,
        updatedAt: Date.now(),
      });
      classifiedCount++;
    }

    const finalPhotos = (await db.photos.where('findingId').equals(findingRow.id).toArray()).sort(
      (a, b) => a.sortOrder - b.sortOrder
    );
    await db.reports.put({ ...report, updatedAt: Date.now() });
    resultFinding = hydrateFinding({ ...findingRow, photos: finalPhotos });
  });

  await setAppSetting('local_last_modified', String(Date.now()));
  if (!resultFinding) throw new Error('Không thể phân loại ảnh.');
  return { finding: resultFinding, classifiedCount };
}

/**
 * Unlink a photo from a Finding and safely return it to UNCLASSIFIED (no file loss).
 */
export async function unlinkPhotoToUnclassified(photoId: string): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.unlinkPhotoToUnclassified({ photoId });
    return;
  }
  const db = getWebDb();
  const existing = await db.photos.get(photoId);
  if (!existing) return;
  await db.photos.put({
    ...existing,
    status: 'UNCLASSIFIED',
    findingId: null,
    reportId: null,
    sortOrder: 0,
    updatedAt: Date.now(),
  });
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function deletePhoto(photoId: string): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.deletePhoto({ photoId });
    return;
  }
  const db = getWebDb();
  await db.photos.delete(photoId);
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function readPhotoAsBase64(
  photo: PhotoRecord,
  opts?: { preferOriginal?: boolean }
): Promise<{
  base64: string;
  extension: 'jpeg' | 'png';
  dataUrl: string;
} | null> {
  if (isNativeAndroid()) {
    const rel = opts?.preferOriginal
      ? photo.filePath || photo.thumbPath
      : photo.annotatedPath || photo.filePath || photo.thumbPath;
    if (rel) {
      try {
        const res = await RideStorage.readPhotoBase64({ relativePath: rel });
        const ext: 'jpeg' | 'png' = res.mimeType.includes('png') ? 'png' : 'jpeg';
        return {
          base64: res.base64,
          extension: ext,
          dataUrl: `data:${res.mimeType};base64,${res.base64}`,
        };
      } catch {
        // Fall through to inline data URL fallback (e.g. cloud JSON report export)
      }
    }
  }
  const src = opts?.preferOriginal
    ? photo.originalDataUrl || photo.thumbnail || ''
    : photo.annotatedDataUrl || photo.originalDataUrl || photo.thumbnail || '';
  const m = src.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/);
  if (!m) return null;
  const ext: 'jpeg' | 'png' = m[1] === 'png' ? 'png' : 'jpeg';
  return { base64: m[2], extension: ext, dataUrl: src };
}

export async function getKnownKeywords(): Promise<{ areas: string[]; equipment: string[] }> {
  const [areas, findings] = await Promise.all([getAreas(), getFindings()]);
  const areaSet = new Set<string>();
  const areaLower = new Set<string>();
  areas.forEach((a) => {
    const n = a.name?.trim();
    if (n) {
      areaSet.add(n);
      areaLower.add(n.toLowerCase());
    }
  });
  findings.forEach((f) => {
    const n = f.areaName?.trim();
    if (n) {
      areaSet.add(n);
      areaLower.add(n.toLowerCase());
    }
  });
  const eqSet = new Set<string>();
  findings.forEach((f) => {
    const eq = f.equipment?.trim();
    if (eq && !areaLower.has(eq.toLowerCase())) eqSet.add(eq);
  });
  return { areas: Array.from(areaSet), equipment: Array.from(eqSet) };
}

export async function getKnownAreaKeywords(): Promise<string[]> {
  return (await getKnownKeywords()).areas;
}

export async function getKnownEquipmentKeywords(): Promise<string[]> {
  return (await getKnownKeywords()).equipment;
}

export async function getStorageHealth(): Promise<StorageHealth> {
  if (isNativeAndroid()) {
    return RideStorage.getStorageHealth();
  }
  const db = getWebDb();
  const [reportsCount, areasCount, findingsCount, allPhotos] = await Promise.all([
    db.reports.count(),
    db.areas.count(),
    db.findings.count(),
    db.photos.toArray(),
  ]);
  const unclassifiedPhotosCount = allPhotos.filter((p) => p.status === 'UNCLASSIFIED').length;
  const classifiedPhotosCount = allPhotos.length - unclassifiedPhotosCount;
  const photosBytes = allPhotos.reduce((acc, p) => acc + (p.fileSize || 0), 0);
  const databaseBytes = Math.max(4096, findingsCount * 1024);
  const photosMB = (photosBytes / 1048576).toFixed(2);
  const databaseMB = (databaseBytes / 1048576).toFixed(2);
  const isOver500MB = (photosBytes + databaseBytes) / 1048576 >= 500;
  return {
    reportsCount,
    areasCount,
    findingsCount,
    photosCount: allPhotos.length,
    unclassifiedPhotosCount,
    classifiedPhotosCount,
    photosBytes,
    photosMB,
    databaseBytes,
    databaseMB,
    freeSpaceBytes: 1024 * 1024 * 1024,
    freeSpaceMB: '1024.00',
    isLowStorage: false,
    isOver500MB,
    integrityOk: true,
    integrityMessage: 'OK',
    schemaVersion: 1,
    warningMessage: isOver500MB ? 'Nên Sao lưu & Export để giải phóng bộ nhớ thiết bị.' : undefined,
  };
}

export async function getBackupHistory(): Promise<BackupHistoryRecord[]> {
  if (isNativeAndroid()) {
    const res = await RideStorage.getBackupHistory();
    return res.history || [];
  }
  const db = getWebDb();
  return db.backupHistory.orderBy('createdAt').reverse().toArray();
}

export async function recordBackupHistory(record: BackupHistoryRecord): Promise<void> {
  if (isNativeAndroid()) {
    await RideStorage.addBackupHistory({ record });
    return;
  }
  const db = getWebDb();
  await db.backupHistory.put(record);
}

export async function loadSunGroupSampleData(): Promise<void> {
  const seed = buildSunGroupSampleSeed();
  if (isNativeAndroid()) {
    await RideStorage.clearAndSeedSampleData(seed);
    return;
  }
  const db = getWebDb();
  await db.transaction('rw', db.reports, db.areas, db.findings, db.photos, async () => {
    await db.reports.put(seed.report);
    await db.areas.bulkPut(seed.areas);
    for (const f of seed.findings) {
      const { samplePhotoDataUrl, sampleCaption, sampleTime, ...row } = f;
      await db.findings.put(row);
      if (samplePhotoDataUrl) {
        const photoId = `photo-sample-${row.id}`;
        await db.photos.put({
          id: photoId,
          status: 'CLASSIFIED',
          reportId: seed.report.id,
          findingId: row.id,
          filePath: `photos/${photoId}.jpg`,
          thumbPath: `thumbs/${photoId}_thumb.jpg`,
          originalDataUrl: samplePhotoDataUrl,
          thumbnail: samplePhotoDataUrl,
          displayUrl: samplePhotoDataUrl,
          thumbDisplayUrl: samplePhotoDataUrl,
          originalName: `RIDE_SAMPLE_${row.id}.jpg`,
          mimeType: 'image/jpeg',
          fileSize: Math.round((samplePhotoDataUrl.length * 3) / 4),
          caption: sampleCaption || '',
          capturedAt: row.createdTime,
          timestampLabel: sampleTime || '09:00',
          sortOrder: 0,
          createdAt: row.createdTime,
          updatedAt: Date.now(),
        });
      }
    }
  });
  await setAppSetting('local_last_modified', String(Date.now()));
}

export async function resetWebFallbackDBForTests(): Promise<void> {
  if (isNativeAndroid()) return;
  const db = getWebDb();
  await db.transaction(
    'rw',
    [db.reports, db.areas, db.findings, db.photos, db.userProfile, db.appSettings, db.backupHistory],
    async () => {
      await db.reports.clear();
      await db.areas.clear();
      await db.findings.clear();
      await db.photos.clear();
      await db.userProfile.clear();
      await db.appSettings.clear();
      await db.backupHistory.clear();
    }
  );
}

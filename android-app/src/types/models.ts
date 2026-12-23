export type PriorityLevel = 'TYPE 1' | 'TYPE 2' | 'TYPE 3' | 'THEO DÕI';
export type LegacyPriority = PriorityLevel | 'P1' | 'P2' | 'P3' | 'Follow-up' | string;
export type FindingStatus = 'Open' | 'Closed';
export type PhotoStatus = 'UNCLASSIFIED' | 'CLASSIFIED';

export function normalizePriority(p?: string | null): PriorityLevel {
  if (!p) return 'TYPE 3';
  const up = p.trim().toUpperCase();
  if (up === 'TYPE 1' || up === 'P1' || up === '1') return 'TYPE 1';
  if (up === 'TYPE 2' || up === 'P2' || up === '2') return 'TYPE 2';
  if (up === 'THEO DÕI' || up === 'THEO DOI' || up === 'FOLLOW-UP' || up === 'MONITORING') {
    return 'THEO DÕI';
  }
  return 'TYPE 3';
}

export interface UserProfile {
  name: string;
  role: string;
  unit: string;
  badgeNumber: string;
  email: string;
}

export interface InspectionReport {
  id: string;
  title: string;
  unit: string;
  date: string;
  inspectorName: string;
  status: 'In Progress' | 'Completed' | string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface InspectionArea {
  id: string;
  reportId: string;
  name: string;
  date?: string;
  createdAt: number;
  updatedAt?: number;
}

export interface PhotoRecord {
  id: string;
  status: PhotoStatus;
  reportId: string | null;
  findingId: string | null;
  filePath: string; // Relative path in Android App Storage (e.g. photos/photo-xxx.jpg)
  annotatedPath?: string | null;
  thumbPath?: string | null;
  /** Resolved display URI (Capacitor convertFileSrc URL or dataUrl on web) */
  displayUrl?: string;
  annotatedDisplayUrl?: string;
  thumbDisplayUrl?: string;
  /** Legacy / web fallback fields */
  thumbnail?: string;
  originalDataUrl?: string;
  annotatedDataUrl?: string;
  originalName: string;
  mimeType: string;
  fileSize: number;
  width?: number;
  height?: number;
  sha256?: string;
  caption?: string;
  capturedAt: number;
  timestampLabel?: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface InspectionFinding {
  id: string;
  reportId: string;
  areaId: string;
  areaName: string;
  area?: string;
  equipment: string;
  findingDescription: string;
  priority: PriorityLevel;
  recommendation: string;
  inspectedBy: string;
  date: string;
  createdDate?: string;
  status: FindingStatus;
  notes?: string;
  createdTime: number;
  updatedAt?: number;
  photos: PhotoRecord[];
  thumbnail?: string;
  originalPhotoName?: string;
  originalPhotoCreatedTime?: string;
}

export interface StorageHealth {
  reportsCount: number;
  areasCount: number;
  findingsCount: number;
  photosCount: number;
  unclassifiedPhotosCount: number;
  classifiedPhotosCount: number;
  photosBytes: number;
  photosMB: string;
  databaseBytes: number;
  databaseMB: string;
  freeSpaceBytes: number;
  freeSpaceMB: string;
  isLowStorage: boolean;
  isOver500MB: boolean;
  integrityOk: boolean;
  integrityMessage: string;
  schemaVersion: number;
  warningMessage?: string;
}

export interface BackupHistoryRecord {
  id: string;
  provider: 'LOCAL_ZIP' | 'GOOGLE_DRIVE';
  fileName: string;
  remoteFileId?: string | null;
  backupVersion: string;
  reportsCount: number;
  findingsCount: number;
  photosCount: number;
  unclassifiedPhotosCount: number;
  sizeBytes: number;
  sha256?: string;
  status: 'SUCCESS' | 'FAILED';
  errorMessage?: string | null;
  createdAt: number;
}

export interface BackupInspectionPreview {
  valid: boolean;
  error?: string;
  sourceType: 'ANDROID_SQLITE_ZIP_V3' | 'LEGACY_WEB_ZIP_V2' | 'LEGACY_WEB_JSON_V2' | 'REPORT_PACKAGE_V1';
  backupVersion: string;
  exportedAt: string;
  fileName: string;
  fileSizeBytes: number;
  reportsCount: number;
  areasCount: number;
  findingsCount: number;
  photosCount: number;
  unclassifiedPhotosCount: number;
  checksumVerified: boolean;
  databaseIntegrityOk: boolean;
  reportTitles: string[];
  stagedPath?: string;
}

export interface RestoreResult {
  success: boolean;
  error?: string;
  rolledBack?: boolean;
  safetyBackupPath?: string;
  reportsRestored: number;
  areasRestored: number;
  findingsRestored: number;
  photosRestored: number;
  unclassifiedPhotosRestored: number;
}

export interface MigrationReport {
  success: boolean;
  error?: string;
  sourceFileName: string;
  mode: 'MERGE' | 'REPLACE';
  reportsImported: number;
  reportsSkippedDuplicate: number;
  areasImported: number;
  areasRemapped: number;
  findingsImported: number;
  findingsSkippedDuplicate: number;
  photosExtractedToStorage: number;
  unclassifiedPhotosImported: number;
  warnings: string[];
}

export interface GoogleDriveUser {
  name: string;
  email: string;
  picture?: string;
}

export interface GoogleDriveFolders {
  rootFolderId: string;
  reportsFolderId: string;
  photosFolderId: string;
  exportsFolderId: string;
  backupsFolderId: string;
}

export interface GoogleDriveState {
  isConnected: boolean;
  user: GoogleDriveUser | null;
  lastSyncedAt: string | null;
  lastBackupAt: string | null;
  isSyncing: boolean;
  autoSync: boolean;
  clientId: string;
  folders: GoogleDriveFolders | null;
  lastBackupStats?: {
    reportsCount: number;
    findingsCount: number;
    photosCount: number;
    unclassifiedPhotosCount: number;
    sizeBytes: number;
    fileName: string;
    status: 'SUCCESS' | 'FAILED';
  } | null;
}

export interface CloudReportSummary {
  id: string;
  fileId: string;
  title: string;
  unit: string;
  date: string;
  findingsCount: number;
  areasCount: number;
  photosCount: number;
  lastUpdated: string;
  lastModifiedTimestamp: number;
  size?: string;
}

export interface DriveBackupItem {
  id: string;
  name: string;
  size?: string;
  sizeBytes?: number;
  createdTime: string;
  modifiedTime: string;
  mimeType?: string;
  isAndroidV3?: boolean;
}

export interface SyncManagerStatus {
  lastSyncTime: string | null;
  cloudVersion: string;
  cloudLastUpdated: number | null;
  cloudReportsCount: number;
  cloudFindingsCount: number;
  localVersion: string;
  localLastUpdated: number;
  localReportsCount: number;
  localFindingsCount: number;
  localPhotosCount: number;
  localUnclassifiedCount: number;
  syncState: 'offline' | 'in_sync' | 'cloud_newer' | 'local_newer';
}

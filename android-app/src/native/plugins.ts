import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  BackupHistoryRecord,
  BackupInspectionPreview,
  GoogleDriveUser,
  InspectionArea,
  InspectionFinding,
  InspectionReport,
  MigrationReport,
  PhotoRecord,
  PhotoStatus,
  RestoreResult,
  StorageHealth,
  UserProfile,
} from '../types/models';

export interface RideStoragePlugin {
  initialize(): Promise<{
    ok: boolean;
    schemaVersion: number;
    integrityOk: boolean;
    integrityMessage: string;
  }>;
  getProfile(): Promise<{ profile: UserProfile }>;
  saveProfile(opts: { profile: UserProfile }): Promise<{ ok: boolean }>;
  getSetting(opts: { key: string }): Promise<{ value: string | null }>;
  setSetting(opts: { key: string; value: string }): Promise<{ ok: boolean }>;
  getReports(): Promise<{ reports: InspectionReport[] }>;
  saveReport(opts: { report: InspectionReport }): Promise<{ ok: boolean }>;
  deleteReport(opts: { reportId: string }): Promise<{ ok: boolean; deletedPhotos: number }>;
  getAreas(opts?: { reportId?: string }): Promise<{ areas: InspectionArea[] }>;
  saveArea(opts: { area: InspectionArea }): Promise<{ ok: boolean }>;
  deleteArea(opts: { areaId: string }): Promise<{ ok: boolean }>;
  renameArea(opts: {
    areaId: string;
    reportId: string;
    newName: string;
    newDate?: string;
  }): Promise<{ area: InspectionArea }>;
  getFindings(opts?: { reportId?: string }): Promise<{ findings: InspectionFinding[] }>;
  saveFinding(opts: { finding: InspectionFinding }): Promise<{ ok: boolean; findingId: string }>;
  deleteFinding(opts: { findingId: string }): Promise<{ ok: boolean }>;
  toggleFindingStatus(opts: { findingId: string }): Promise<{ status: 'Open' | 'Closed' }>;
  generateNextFindingId(opts: { reportId: string; unit?: string }): Promise<{ id: string }>;
  getPhotos(opts?: {
    status?: PhotoStatus;
    findingId?: string;
    reportId?: string;
  }): Promise<{ photos: PhotoRecord[] }>;
  savePhotoFromBase64(opts: {
    base64Data: string;
    originalName: string;
    mimeType?: string;
    status?: PhotoStatus;
    reportId?: string | null;
    findingId?: string | null;
    caption?: string;
    capturedAt?: number;
  }): Promise<{ photo: PhotoRecord }>;
  saveAnnotatedPhoto(opts: { photoId: string; base64Data: string }): Promise<{ photo: PhotoRecord }>;
  classifyPhotos(opts: {
    photoIds: string[];
    reportId: string;
    areaId?: string;
    areaName: string;
    areaDate?: string;
    targetFindingId?: string;
    newFinding?: Partial<InspectionFinding>;
  }): Promise<{ finding: InspectionFinding; classifiedCount: number }>;
  unlinkPhotoToUnclassified(opts: { photoId: string }): Promise<{ ok: boolean }>;
  deletePhoto(opts: { photoId: string }): Promise<{ ok: boolean }>;
  readPhotoBase64(opts: { relativePath: string }): Promise<{ base64: string; mimeType: string }>;
  getStorageHealth(): Promise<StorageHealth>;
  getBackupHistory(): Promise<{ history: BackupHistoryRecord[] }>;
  addBackupHistory(opts: { record: BackupHistoryRecord }): Promise<{ ok: boolean }>;
  clearAndSeedSampleData(opts: {
    report: InspectionReport;
    areas: InspectionArea[];
    findings: Array<
      Omit<InspectionFinding, 'photos'> & {
        samplePhotoDataUrl?: string;
        sampleCaption?: string;
        sampleTime?: string;
      }
    >;
  }): Promise<{ ok: boolean }>;
}

export interface RideMediaPlugin {
  checkCameraPermission(): Promise<{
    status: 'granted' | 'denied' | 'permanently_denied' | 'prompt';
  }>;
  requestCameraPermission(): Promise<{
    status: 'granted' | 'denied' | 'permanently_denied';
  }>;
  openAppSettings(): Promise<{ ok: boolean }>;
  capturePhotoToAppStorage(opts?: {
    status?: PhotoStatus;
    reportId?: string | null;
    findingId?: string | null;
  }): Promise<{
    cancelled: boolean;
    photo?: PhotoRecord;
    permissionDenied?: boolean;
    permanentlyDenied?: boolean;
    error?: string;
  }>;
  pickPhotosToAppStorage(opts?: {
    multiple?: boolean;
    status?: PhotoStatus;
    reportId?: string | null;
    findingId?: string | null;
  }): Promise<{
    cancelled: boolean;
    photos: PhotoRecord[];
    error?: string;
  }>;
  exportPhotoToGallery(opts: {
    relativePath: string;
    fileName: string;
  }): Promise<{ ok: boolean; savedPath?: string; error?: string }>;
  startSpeechRecognition(opts?: {
    language?: string;
  }): Promise<{ cancelled: boolean; text?: string; error?: string }>;
}

export interface RideBackupPlugin {
  createFullBackupZip(): Promise<{
    filePath: string;
    fileName: string;
    sizeBytes: number;
    sha256: string;
    reportsCount: number;
    areasCount: number;
    findingsCount: number;
    photosCount: number;
    unclassifiedPhotosCount: number;
    backupVersion: string;
  }>;
  saveFileWithSAF(opts: {
    sourceFilePath?: string;
    base64Data?: string;
    fileName: string;
    mimeType: string;
  }): Promise<{ saved: boolean; cancelled: boolean; uri?: string; displayPath?: string; error?: string }>;
  saveFileToDownloads(opts: {
    sourceFilePath?: string;
    base64Data?: string;
    fileName: string;
    mimeType: string;
  }): Promise<{ saved: boolean; displayPath?: string; error?: string }>;
  shareFile(opts: {
    sourceFilePath?: string;
    base64Data?: string;
    fileName: string;
    mimeType: string;
    title?: string;
  }): Promise<{ shared: boolean; error?: string }>;
  pickBackupFileWithSAF(): Promise<{
    cancelled: boolean;
    stagedPath?: string;
    fileName?: string;
    sizeBytes?: number;
    error?: string;
  }>;
  inspectBackupFile(opts: {
    stagedPath: string;
    fileName?: string;
  }): Promise<BackupInspectionPreview>;
  executeVerifiedRestore(opts: { stagedPath: string }): Promise<RestoreResult>;
  importLegacyWebBackup(opts: {
    stagedPath: string;
    fileName: string;
    mode: 'MERGE' | 'REPLACE';
  }): Promise<MigrationReport>;
}

export interface RideDriveAuthPlugin {
  getAuthStatus(opts?: { silentRefresh?: boolean }): Promise<{
    isConnected: boolean;
    hasSavedSession: boolean;
    tokenExpired: boolean;
    needsReauth: boolean;
    authMethod: 'google_signin' | 'play_services' | 'custom_tabs_pkce' | null;
    user: GoogleDriveUser | null;
    clientId: string;
    defaultClientId: string;
    redirectUri: string;
    appSha1: string;
    packageName: string;
    expiresAt: number;
    grantedScopes: string[];
  }>;
  signIn(opts?: {
    method?: 'google_signin' | 'play_services' | 'custom_tabs_pkce';
    clientId?: string;
  }): Promise<{
    isConnected: boolean;
    user: GoogleDriveUser;
    method: 'google_signin' | 'play_services' | 'custom_tabs_pkce';
    expiresAt: number;
    grantedScopes: string[];
  }>;
  getAccessToken(opts?: { forceRefresh?: boolean }): Promise<{
    accessToken: string | null;
    expired: boolean;
    expiresAt: number;
  }>;
  setCustomClientId(opts: { clientId: string }): Promise<{
    ok: boolean;
    clientId: string;
    redirectUri: string;
  }>;
  signOut(): Promise<{ ok: boolean }>;
  uploadFileToDrive(opts: {
    localFilePath: string;
    folderId: string;
    fileName: string;
    mimeType: string;
  }): Promise<{
    fileId: string;
    name: string;
    size: number;
    md5Checksum?: string;
  }>;
  downloadFileFromDrive(opts: {
    fileId: string;
    targetFileName: string;
  }): Promise<{ stagedPath: string; sizeBytes: number }>;
}

export interface RideSystemUiPlugin {
  setSystemBars(opts: {
    themeMode: 'light' | 'dark' | 'system';
    isDark: boolean;
    statusBarColor: string;
    navigationBarColor: string;
  }): Promise<{ ok: boolean }>;
  getSavedTheme(): Promise<{ themeMode: 'light' | 'dark' | 'system' }>;
}

export interface RideLanSharePlugin {
  getLocalInfo(): Promise<{
    deviceId: string;
    deviceName: string;
    platform: 'android' | 'windows';
    receiveActive: boolean;
    tcpPort: number;
    addresses: string[];
  }>;
  startReceive(): Promise<{
    deviceId: string;
    deviceName: string;
    platform: 'android' | 'windows';
    receiveActive: boolean;
    tcpPort: number;
    addresses: string[];
  }>;
  stopReceive(): Promise<{ receiveActive: boolean }>;
  startDiscovery(): Promise<{ peers: unknown[] }>;
  stopDiscovery(): Promise<{ ok: boolean }>;
  getPeers(): Promise<{ peers: unknown[] }>;
  respondConsent(opts: { transferId: string; accepted: boolean }): Promise<{ ok: boolean }>;
  pickReportFiles(): Promise<{
    cancelled: boolean;
    files: Array<{
      filePath: string;
      fileName: string;
      sizeBytes: number;
      mimeType: string;
      category: 'report';
    }>;
  }>;
  stageBase64ForSend(opts: {
    fileName: string;
    base64Data: string;
    category: 'report' | 'unclassified_photo';
  }): Promise<{ filePath: string; sizeBytes: number; category: string }>;
  sendItems(opts: {
    targetIp: string;
    targetPort: number;
    items: Array<Record<string, unknown>>;
  }): Promise<{
    ok: boolean;
    transferId: string;
    sasCode: string;
    receiverName: string;
    totalBytes: number;
    items: Array<{
      itemId: string;
      fileName: string;
      savedFileName: string;
      sha256: string;
      duplicateRenamed: boolean;
      sizeBytes: number;
    }>;
  }>;
  listReceivedReports(): Promise<{ reports: unknown[] }>;
  openReceivedReport(opts: { filePath: string; mimeType?: string }): Promise<{ ok: boolean }>;
  deleteReceivedReport(opts: { id: string }): Promise<{ ok: boolean }>;
  addListener(
    eventName: string,
    listenerFunc: (data: Record<string, unknown>) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export interface RideAppUpdatePlugin {
  getInstalledAppInfo(): Promise<{
    packageName: string;
    versionName: string;
    versionCode: number;
    signingCertSha1: string;
    signingCertSha256: string;
    canRequestPackageInstalls: boolean;
  }>;
  downloadAndVerifyApk(opts: {
    downloadUrl: string;
    expectedSha256: string;
  }): Promise<{
    ok: boolean;
    apkPath: string;
    sizeBytes: number;
    sha256: string;
    packageName: string;
    versionName: string;
    versionCode: number;
    signingCertSha256: string;
    canRequestPackageInstalls: boolean;
  }>;
  openPackageInstaller(opts: { apkPath: string }): Promise<{
    launchedInstaller: boolean;
    needsUnknownSourcesPermission: boolean;
  }>;
  addListener(
    eventName: string,
    listenerFunc: (data: Record<string, unknown>) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const RideStorage = registerPlugin<RideStoragePlugin>('RideStorage');
export const RideMedia = registerPlugin<RideMediaPlugin>('RideMedia');
export const RideBackup = registerPlugin<RideBackupPlugin>('RideBackup');
export const RideDriveAuth = registerPlugin<RideDriveAuthPlugin>('RideDriveAuth');
export const RideSystemUi = registerPlugin<RideSystemUiPlugin>('RideSystemUi');
export const RideLanShare = registerPlugin<RideLanSharePlugin>('RideLanShare');
export const RideAppUpdate = registerPlugin<RideAppUpdatePlugin>('RideAppUpdate');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function resolveNativeFileUrl(
  nativePath?: string | null,
  cacheBust?: number
): string | undefined {
  if (!nativePath) return undefined;
  if (
    nativePath.startsWith('data:') ||
    nativePath.startsWith('http://') ||
    nativePath.startsWith('https://') ||
    nativePath.startsWith('blob:')
  ) {
    return nativePath;
  }
  if (isNativeAndroid()) {
    if (
      nativePath.startsWith('/') ||
      nativePath.startsWith('file://') ||
      nativePath.startsWith('content://')
    ) {
      const converted = Capacitor.convertFileSrc(nativePath);
      if (cacheBust && !converted.includes('?')) {
        return `${converted}?v=${cacheBust}`;
      }
      return converted;
    }
    return undefined;
  }
  // On Web, relative Android storage paths (e.g. "photos/photo-1.jpg") are not fetchable URLs;
  // return undefined so hydratePhotoUrls safely falls back to originalDataUrl / thumbnail.
  if (nativePath.startsWith('photos/') || nativePath.startsWith('thumbs/')) {
    return undefined;
  }
  return nativePath;
}

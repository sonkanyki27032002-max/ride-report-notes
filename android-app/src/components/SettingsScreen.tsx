import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  FileCheck,
  FolderOpen,
  FolderTree,
  Globe,
  HardDrive,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Upload,
  User,
} from 'lucide-react';
import { PROFILE_UNIT_PRESETS, ROLE_PRESETS } from '../constants/presets';
import { useLanguage } from '../i18n/LanguageContext';
import { isNativeAndroid } from '../native/plugins';
import { getPlatformCapabilities } from '../platform/capabilities';
import {
  checkAndroidApkUpdate,
  downloadAndVerifyAndroidApk,
  openVerifiedAndroidApkInstaller,
  type AndroidApkDownloadProgress,
  type AndroidUpdateCheckResult,
} from '../services/androidUpdateService';
import {
  createAndSaveFullZipBackup,
  executeRestoreAndroid,
  inspectBackupBytes,
  pickAndInspectBackupAndroid,
  restoreOrMigrateFromBytes,
} from '../services/backupService';
import {
  backupToGoogleDrive,
  confirmAndRestoreDriveBackup,
  downloadAndInspectDriveBackup,
  downloadCloudReportFile,
  getDesktopAutoBackupBridge,
  getDesktopOAuthBridge,
  getDriveAuthDiagnostics,
  getGoogleDriveState,
  isDesktopElectron,
  listDriveBackups,
  listDriveCloudReports,
  preloadWebGoogleIdentityServices,
  restoreSingleCloudReport,
  setDriveCustomClientId,
  signInGoogleDrive,
  signOutGoogleDrive,
  verifyDriveConnection,
  type AndroidOAuthMethod,
  type DesktopAutoBackupState,
  type DriveAuthDiagnostics,
  type DriveConnectionCheckResult,
} from '../services/googleDriveService';
import {
  exportLegacyBrowserDbJson,
  recoverLegacyBrowserDbMerge,
  scanLegacyBrowserDatabases,
  type LegacyDbDiscovery,
} from '../services/legacyRecoveryService';
import {
  disconnectPcBackupFolder,
  getPcBackupStatus,
  inspectPcFolderBackupFile,
  listPcFolderBackups,
  requestPcFolderWritePermission,
  runPcDiskBackup,
  selectPcBackupFolder,
  setPcAutoBackupEnabled,
  type PcBackupStatus,
  type PcBackupVersionItem,
} from '../services/pcBackupService';
import {
  getBackupHistory,
  getStorageHealth,
  getUserProfile,
  saveUserProfile,
} from '../services/repository';
import type {
  BackupHistoryRecord,
  BackupInspectionPreview,
  CloudReportSummary,
  DriveBackupItem,
  GoogleDriveState,
  MigrationReport,
  StorageHealth,
  UserProfile,
} from '../types/models';
import { APP_VERSION } from '../utils/fileUtils';
import { useConfirm } from './ui/ConfirmContext';
import { ModalSheet, PageHeader, ThemeModeSelector } from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';

interface Props {
  initialTab?: SettingsTab;
  onResetSampleData: () => Promise<void>;
  onDataReloaded: () => Promise<void>;
}

type SettingsTab = 'general' | 'backup' | 'storage' | 'advanced';

export const SettingsScreen: React.FC<Props> = ({
  initialTab = 'general',
  onResetSampleData,
  onDataReloaded,
}) => {
  const { t, lang, setLanguage } = useLanguage();
  const { confirm } = useConfirm();
  const { showToast } = useToast();
  const nativeAndroid = isNativeAndroid();
  const caps = useMemo(() => getPlatformCapabilities(), []);

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [health, setHealth] = useState<StorageHealth | null>(null);
  const [history, setHistory] = useState<BackupHistoryRecord[]>([]);
  const [driveState, setDriveState] = useState<GoogleDriveState | null>(null);
  const [authDiag, setAuthDiag] = useState<DriveAuthDiagnostics | null>(null);
  const [driveCheck, setDriveCheck] = useState<DriveConnectionCheckResult | null>(null);
  const [customClientId, setCustomClientId] = useState('');
  const [pcStatus, setPcStatus] = useState<PcBackupStatus | null>(null);
  const [pcVersions, setPcVersions] = useState<PcBackupVersionItem[]>([]);
  const [legacyDbs, setLegacyDbs] = useState<LegacyDbDiscovery[]>([]);
  const [desktopAutoBackupState, setDesktopAutoBackupState] =
    useState<DesktopAutoBackupState | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [desktopClientSecretInput, setDesktopClientSecretInput] = useState('');
  const [desktopProxyUrlInput, setDesktopProxyUrlInput] = useState('');
  const desktopElectron = isDesktopElectron();

  const [driveBackups, setDriveBackups] = useState<DriveBackupItem[]>([]);
  const [cloudReports, setCloudReports] = useState<CloudReportSummary[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [progress, setProgress] = useState<{ msg: string; pct: number } | null>(null);

  // Android APK GitHub Auto Update state
  const [androidUpdateInfo, setAndroidUpdateInfo] = useState<AndroidUpdateCheckResult | null>(null);
  const [isCheckingApkUpdate, setIsCheckingApkUpdate] = useState(false);
  const [isDownloadingApk, setIsDownloadingApk] = useState(false);
  const [apkDownloadProgress, setApkDownloadProgress] =
    useState<AndroidApkDownloadProgress | null>(null);
  const [verifiedApkPath, setVerifiedApkPath] = useState<string | null>(null);
  const [needsUnknownSourcesGuide, setNeedsUnknownSourcesGuide] = useState(false);
  const [apkUpdateError, setApkUpdateError] = useState<string | null>(null);

  const [pendingRestore, setPendingRestore] = useState<{
    source: 'LOCAL_ZIP' | 'GOOGLE_DRIVE' | 'WEB_MIGRATION';
    preview: BackupInspectionPreview;
    webBytes?: Uint8Array;
    mode: 'REPLACE' | 'MERGE';
  } | null>(null);

  const [migrationReport, setMigrationReport] = useState<MigrationReport | null>(null);

  const refreshAll = async () => {
    const [p, h, hist, ds, diag, pc, legacy] = await Promise.all([
      getUserProfile(),
      getStorageHealth(),
      getBackupHistory(),
      getGoogleDriveState(),
      getDriveAuthDiagnostics(),
      nativeAndroid ? Promise.resolve(null) : getPcBackupStatus(),
      nativeAndroid ? Promise.resolve([]) : scanLegacyBrowserDatabases(),
    ]);
    setProfile(p);
    setHealth(h);
    setHistory(hist);
    setDriveState(ds);
    setAuthDiag(diag);
    setCustomClientId(diag.clientId || '');
    setDesktopProxyUrlInput(diag.tokenExchangeProxyUrl || '');
    if (diag.lastError && !ds.isConnected) {
      setOauthError(diag.lastError);
    } else if (ds.isConnected) {
      setOauthError(null);
    }
    setPcStatus(pc);
    setLegacyDbs(legacy);
    if (!nativeAndroid && pc?.supported && pc.folderName) {
      setPcVersions(await listPcFolderBackups());
    } else {
      setPcVersions([]);
    }
    if (ds.isConnected) {
      const [bks, reps, check] = await Promise.all([
        listDriveBackups(),
        listDriveCloudReports(),
        verifyDriveConnection().catch(() => null),
      ]);
      setDriveBackups(bks);
      setCloudReports(reps);
      if (check) setDriveCheck(check);
    } else {
      setDriveBackups([]);
      setCloudReports([]);
      setDriveCheck(null);
    }
  };

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    preloadWebGoogleIdentityServices();
    refreshAll().catch(() => {});
    const onPcUpdated = () => refreshAll().catch(() => {});
    window.addEventListener('rrn_pc_backup_updated', onPcUpdated);

    const abBridge = getDesktopAutoBackupBridge();
    let unsubAb: (() => void) | null = null;
    if (abBridge) {
      abBridge.getState().then(setDesktopAutoBackupState).catch(() => {});
      unsubAb = abBridge.onState((st) => {
        setDesktopAutoBackupState(st);
        if (st.status === 'backed_up') {
          refreshAll().catch(() => {});
        }
      });
    }

    const oauthBridge = getDesktopOAuthBridge();
    const unsubOauth = oauthBridge?.onAuthChanged
      ? oauthBridge.onAuthChanged(() => {
          refreshAll().catch(() => {});
        })
      : null;

    if (nativeAndroid) {
      checkAndroidApkUpdate()
        .then(setAndroidUpdateInfo)
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('rrn_pc_backup_updated', onPcUpdated);
      unsubAb?.();
      unsubOauth?.();
    };
  }, []);

  const handleCheckAndroidUpdate = async (silent = false) => {
    if (!nativeAndroid || isCheckingApkUpdate) return;
    setIsCheckingApkUpdate(true);
    setApkUpdateError(null);
    try {
      const res = await checkAndroidApkUpdate();
      setAndroidUpdateInfo(res);
      if (!silent) {
        if (res.error) {
          showToast(res.message, 'warning', 4500);
        } else if (res.hasUpdate && res.latestRelease) {
          showToast(
            `Đã phát hiện phiên bản mới v${res.latestRelease.versionName} trên GitHub Releases!`,
            'success',
            4500
          );
        } else {
          showToast(res.message, 'info', 3500);
        }
      }
    } finally {
      setIsCheckingApkUpdate(false);
    }
  };

  const handleDownloadAndInstallAndroidUpdate = async () => {
    const rel = androidUpdateInfo?.latestRelease;
    const expectedSha = androidUpdateInfo?.expectedSha256;
    if (!rel) return;
    if (!expectedSha) {
      const msg =
        'Bản phát hành trên GitHub chưa có mã SHA-256 hợp lệ nên ứng dụng từ chối tải tự động để bảo vệ an toàn.';
      setApkUpdateError(msg);
      showToast(msg, 'error', 6000);
      return;
    }

    setIsDownloadingApk(true);
    setApkUpdateError(null);
    setNeedsUnknownSourcesGuide(false);
    setApkDownloadProgress({
      percent: 5,
      downloadedBytes: 0,
      totalBytes: rel.apkSizeBytes,
      stage: 'Đang kết nối GitHub Releases...',
    });

    try {
      const verified = await downloadAndVerifyAndroidApk({
        downloadUrl: rel.apkDownloadUrl,
        expectedSha256: expectedSha,
        onProgress: (p) => setApkDownloadProgress(p),
      });
      setVerifiedApkPath(verified.apkPath);
      const installRes = await openVerifiedAndroidApkInstaller(verified.apkPath);
      if (installRes.needsUnknownSourcesPermission) {
        setNeedsUnknownSourcesGuide(true);
        showToast(
          'Vui lòng bật "Cho phép từ nguồn này" cho Ride Report Notes rồi quay lại bấm "Mở trình cài đặt APK".',
          'info',
          7000
        );
      } else {
        showToast(
          `Đã xác minh SHA-256 & chứng chỉ ký hợp lệ (v${verified.versionName}). Hãy xác nhận Cài đặt trên hộp thoại Android — dữ liệu hiện có sẽ được giữ nguyên 100%.`,
          'success',
          6000
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Tải hoặc xác minh bản cập nhật APK thất bại.';
      setApkUpdateError(msg);
      showToast(msg, 'error', 6500);
    } finally {
      setIsDownloadingApk(false);
    }
  };

  const copyText = (val: string, label: string) => {
    try {
      navigator.clipboard?.writeText(val);
      showToast(`Đã sao chép ${label}.`, 'success', 2000);
    } catch {
      showToast(`Không thể sao chép tự động: ${val}`, 'info');
    }
  };

  // --- LOCAL PC HARD DRIVE BACKUP HANDLERS ---
  const handleSelectPcFolder = async () => {
    const res = await selectPcBackupFolder();
    if (res.cancelled) return;
    if (!res.ok) {
      showToast(res.error || 'Không thể chọn thư mục PC.', 'error');
      return;
    }
    showToast(`Đã liên kết thư mục ổ cứng: ${res.folderName}`, 'success');
    await refreshAll();
  };

  const handleRunPcBackupNow = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setProgress({ msg: 'Đang tạo bản sao lưu ZIP v3 lưu vào ổ cứng PC...', pct: 45 });
    try {
      const res = await runPcDiskBackup({ interactive: true, fallbackDownload: true });
      showToast(res.message, res.saved ? 'success' : 'error', 5000);
      await refreshAll();
    } finally {
      setIsBusy(false);
      setProgress(null);
    }
  };

  const handleTogglePcAutoBackup = async () => {
    if (!pcStatus) return;
    const next = !pcStatus.autoBackupEnabled;
    if (next && pcStatus.folderName && pcStatus.permissionState !== 'granted') {
      const granted = await requestPcFolderWritePermission();
      if (!granted) {
        showToast('Cần cấp quyền ghi thư mục PC để bật Tự động sao lưu.', 'warning');
        return;
      }
    }
    await setPcAutoBackupEnabled(next);
    await refreshAll();
    showToast(
      next ? 'Đã bật Tự động sao lưu vào thư mục ổ cứng PC.' : 'Đã tắt Tự động sao lưu PC.',
      'info'
    );
  };

  const handleInspectPcVersion = async (fileName: string) => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const { preview, bytes } = await inspectPcFolderBackupFile(fileName);
      if (!preview.valid) {
        showToast(preview.error || 'File sao lưu bị hỏng hoặc sai checksum SHA-256.', 'error');
        return;
      }
      setPendingRestore({
        source: 'LOCAL_ZIP',
        preview,
        webBytes: bytes,
        mode: 'MERGE',
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể đọc file sao lưu PC.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportLegacyDb = async (dbName: string) => {
    const res = await exportLegacyBrowserDbJson(dbName);
    showToast(res.message, res.ok ? 'success' : 'error', 5000);
  };

  const handleRecoverLegacyDb = async (db: LegacyDbDiscovery) => {
    const ok = await confirm({
      title: `Khôi phục dữ liệu từ ${db.dbName}?`,
      message: `Gộp an toàn (MERGE) ${db.reportsCount} báo cáo và ${db.findingsCount} phát hiện từ cơ sở dữ liệu Web cũ vào ứng dụng hiện tại?\n\nCơ sở dữ liệu cũ sẽ KHÔNG bị xóa và dữ liệu hiện có sẽ KHÔNG bị ghi đè.`,
      confirmLabel: 'Khôi Phục An Toàn (MERGE)',
    });
    if (!ok) return;
    setIsBusy(true);
    try {
      const rep = await recoverLegacyBrowserDbMerge(db.dbName);
      setMigrationReport(rep);
      await onDataReloaded();
      await refreshAll();
      showToast(
        rep.success
          ? `Đã phục hồi ${rep.reportsImported} báo cáo & ${rep.findingsImported} phát hiện từ ${db.dbName}.`
          : rep.error || 'Phục hồi thất bại.',
        rep.success ? 'success' : 'error'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveProfile = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!profile) return;
    await saveUserProfile(profile);
    showToast('Đã lưu hồ sơ thanh tra viên.', 'success');
  };

  // --- GOOGLE DRIVE ---
  const handleConnectDrive = async (method: AndroidOAuthMethod = 'play_services') => {
    if (isBusy) return;
    setIsBusy(true);
    setOauthError(null);
    try {
      // If user typed Client Secret directly in Desktop setup box and clicked Sign In, encrypt & save DPAPI first!
      if (desktopElectron && desktopClientSecretInput.trim()) {
        await getDesktopOAuthBridge()?.setLocalClientSecret?.(desktopClientSecretInput.trim());
        setDesktopClientSecretInput('');
      }
      const { user, verification } = await signInGoogleDrive({
        method,
        clientId: customClientId.trim() || undefined,
      });
      setDriveCheck(verification);
      if (verification.ok) {
        setOauthError(null);
        showToast(
          `Đã kết nối Google Drive (${user.name}${user.email ? ` • ${user.email}` : ''}).`,
          'success'
        );
      } else {
        setOauthError(verification.message);
        showToast(`Đăng nhập thành công nhưng Drive API báo lỗi: ${verification.message}`, 'warning');
      }
      await refreshAll();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không thể đăng nhập Google Drive.';
      setOauthError(msg);
      showToast(msg, 'error', 7000);
      await refreshAll();
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveDesktopClientSecret = async (alsoSignIn = false) => {
    const bridge = getDesktopOAuthBridge();
    if (!bridge?.setLocalClientSecret) return;
    try {
      const res = await bridge.setLocalClientSecret(desktopClientSecretInput.trim());
      setDesktopClientSecretInput('');
      setOauthError(null);
      showToast(
        res.hasLocalClientSecret
          ? 'Đã mã hóa & lưu Client Secret an toàn bằng Windows DPAPI (tự giữ qua mọi lần cập nhật).'
          : 'Đã xóa Client Secret cục bộ khỏi Windows DPAPI.',
        'success',
        4500
      );
      await refreshAll();
      if (alsoSignIn && res.hasLocalClientSecret) {
        await handleConnectDrive('play_services');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể lưu Client Secret.', 'error');
    }
  };

  const handleImportGoogleJson = async () => {
    const bridge = getDesktopOAuthBridge();
    if (!bridge?.importGoogleJsonFile) return;
    try {
      const res = await bridge.importGoogleJsonFile();
      if (res.cancelled) return;
      setOauthError(null);
      showToast(
        'Đã nhập cấu hình từ tệp JSON Google Cloud & mã hóa Client Secret bằng Windows DPAPI! Bạn có thể bấm Đăng nhập Google ngay.',
        'success',
        5500
      );
      await refreshAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể nhập tệp JSON Google Cloud.', 'error');
    }
  };

  const handleVerifyDrive = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const check = await verifyDriveConnection();
      setDriveCheck(check);
      showToast(check.message, check.ok ? 'success' : 'error');
      await refreshAll();
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Kiểm tra kết nối Google Drive thất bại.',
        'error'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisconnectDrive = async () => {
    const ok = await confirm({
      title: 'Ngắt kết nối Google Drive?',
      message:
        'Phiên đăng nhập Google Drive sẽ bị xóa. Toàn bộ báo cáo và ảnh cục bộ trên thiết bị vẫn được giữ nguyên 100%.',
      confirmLabel: 'Ngắt Kết Nối',
      tone: 'warning',
    });
    if (!ok) return;
    await signOutGoogleDrive();
    setDriveCheck(null);
    await refreshAll();
    showToast('Đã ngắt kết nối Google Drive.', 'info');
  };

  const handleDriveBackup = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setProgress({ msg: 'Bắt đầu sao lưu lên Google Drive...', pct: 10 });
    try {
      const res = await backupToGoogleDrive((msg, pct) => setProgress({ msg, pct }));
      if (res.success) {
        showToast(
          `Sao lưu Drive thành công: ${res.fileName} (${res.reportsCount} báo cáo, ${res.findingsCount} lỗi, ${res.photosCount} ảnh).`,
          'success',
          5000
        );
      } else {
        showToast(`Sao lưu thất bại: ${res.error}. Dữ liệu cục bộ vẫn an toàn.`, 'error', 5000);
      }
      await refreshAll();
    } finally {
      setIsBusy(false);
      window.setTimeout(() => setProgress(null), 1500);
    }
  };

  const handleSelectDriveBackupToRestore = async (item: DriveBackupItem) => {
    if (isBusy) return;
    setIsBusy(true);
    setProgress({ msg: `Đang tải và kiểm tra ${item.name}...`, pct: 25 });
    try {
      const { preview, webBytes } = await downloadAndInspectDriveBackup(item, (msg, pct) =>
        setProgress({ msg, pct })
      );
      if (!preview.valid) {
        showToast(`Bản sao lưu không hợp lệ: ${preview.error}`, 'error', 5000);
        return;
      }
      setPendingRestore({
        source: 'GOOGLE_DRIVE',
        preview,
        webBytes,
        mode: preview.sourceType === 'ANDROID_SQLITE_ZIP_V3' ? 'REPLACE' : 'MERGE',
      });
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Không thể tải bản sao lưu từ Google Drive.',
        'error'
      );
    } finally {
      setIsBusy(false);
      setProgress(null);
    }
  };

  const handleRestoreCloudReport = async (rep: CloudReportSummary) => {
    const ok = await confirm({
      title: `Nhập báo cáo "${rep.title}"?`,
      message: 'Báo cáo sẽ được gộp (MERGE) an toàn vào dữ liệu hiện tại, không ghi đè các báo cáo khác.',
      confirmLabel: 'Khôi Phục Về Máy',
    });
    if (!ok) return;
    setIsBusy(true);
    try {
      const res = await restoreSingleCloudReport(rep);
      setMigrationReport(res);
      await onDataReloaded();
      await refreshAll();
      showToast(`Đã nhập báo cáo "${rep.title}" từ Google Drive.`, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể khôi phục báo cáo.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadCloudReportExcel = async (rep: CloudReportSummary) => {
    setIsBusy(true);
    try {
      const res = await downloadCloudReportFile(rep, 'excel');
      showToast(res.message, res.saved ? 'success' : 'warning');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể tải file Excel.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  // --- LOCAL ZIP BACKUP & RESTORE + WEB MIGRATION ---
  const handleLocalZipBackup = async (dest: 'SAF' | 'DOWNLOADS' | 'SHARE') => {
    if (isBusy) return;
    setIsBusy(true);
    setProgress({ msg: 'Đang đóng gói toàn bộ dữ liệu & ảnh thành ZIP v3...', pct: 40 });
    try {
      const res = await createAndSaveFullZipBackup(dest);
      if (res.cancelled) {
        showToast(res.message, 'info');
      } else if (res.saved) {
        showToast(res.message, 'success', 4500);
      } else {
        showToast(res.message, 'warning');
      }
      await refreshAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Sao lưu ZIP thất bại.', 'error');
    } finally {
      setIsBusy(false);
      setProgress(null);
    }
  };

  const handlePickLocalFileToInspect = async (source: 'LOCAL_ZIP' | 'WEB_MIGRATION') => {
    if (isBusy) return;
    if (nativeAndroid) {
      setIsBusy(true);
      try {
        const picked = await pickAndInspectBackupAndroid();
        if (picked.cancelled) return;
        if (!picked.preview || !picked.preview.valid) {
          showToast(picked.preview?.error || picked.error || 'File sao lưu không hợp lệ.', 'error');
          return;
        }
        setPendingRestore({
          source,
          preview: picked.preview,
          mode:
            source === 'WEB_MIGRATION' || picked.preview.sourceType !== 'ANDROID_SQLITE_ZIP_V3'
              ? 'MERGE'
              : 'REPLACE',
        });
      } finally {
        setIsBusy(false);
      }
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,.json,application/zip,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setIsBusy(true);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const preview = await inspectBackupBytes(bytes, file.name);
        if (!preview.valid) {
          showToast(preview.error || 'File sao lưu bị hỏng hoặc không hợp lệ.', 'error', 5000);
          return;
        }
        setPendingRestore({
          source,
          preview,
          webBytes: bytes,
          mode:
            source === 'WEB_MIGRATION' || preview.sourceType !== 'ANDROID_SQLITE_ZIP_V3'
              ? 'MERGE'
              : 'REPLACE',
        });
      } finally {
        setIsBusy(false);
      }
    };
    input.click();
  };

  const handleConfirmPendingRestore = async () => {
    if (!pendingRestore || isBusy) return;
    setIsBusy(true);
    setProgress({ msg: 'Đang xác minh và khôi phục dữ liệu an toàn...', pct: 60 });
    try {
      if (pendingRestore.source === 'GOOGLE_DRIVE') {
        const res = await confirmAndRestoreDriveBackup(
          pendingRestore.preview,
          pendingRestore.mode,
          pendingRestore.webBytes
        );
        if (res.migrationReport) setMigrationReport(res.migrationReport);
        if (res.restoreResult && !res.restoreResult.success) {
          showToast(res.restoreResult.error || 'Khôi phục thất bại (đã rollback an toàn).', 'error');
        } else {
          showToast('Khôi phục dữ liệu từ Google Drive thành công!', 'success');
        }
      } else if (nativeAndroid) {
        const res = await executeRestoreAndroid(pendingRestore.preview, pendingRestore.mode);
        if (res.migrationReport) setMigrationReport(res.migrationReport);
        if (res.restoreResult && !res.restoreResult.success) {
          showToast(res.restoreResult.error || 'Khôi phục thất bại (đã rollback an toàn).', 'error');
        } else {
          showToast('Khôi phục dữ liệu thành công!', 'success');
        }
      } else if (pendingRestore.webBytes) {
        const rep = await restoreOrMigrateFromBytes(
          pendingRestore.webBytes,
          pendingRestore.preview.fileName,
          pendingRestore.mode
        );
        setMigrationReport(rep);
        showToast(rep.success ? 'Nhập & khôi phục dữ liệu thành công!' : rep.error || 'Lỗi', rep.success ? 'success' : 'error');
      }
      setPendingRestore(null);
      await onDataReloaded();
      await refreshAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Khôi phục dữ liệu thất bại.', 'error');
    } finally {
      setIsBusy(false);
      setProgress(null);
    }
  };

  const handleSaveCustomClientId = async () => {
    setIsBusy(true);
    try {
      const res = await setDriveCustomClientId(customClientId);
      showToast(`Đã cập nhật OAuth Client ID: ${res.clientId.slice(0, 24)}...`, 'success');
      await refreshAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể lưu Client ID.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSeedSample = async () => {
    const ok = await confirm({
      title: 'Tải dữ liệu mẫu Sun Group?',
      message:
        'Báo cáo mẫu Sun World Ba Na Hills (kèm khu vực & ảnh minh họa) sẽ được thêm vào cơ sở dữ liệu mà KHÔNG xóa báo cáo hiện có của bạn.',
      confirmLabel: 'Tải Dữ Liệu Mẫu',
    });
    if (!ok) return;
    setIsBusy(true);
    try {
      await onResetSampleData();
      await refreshAll();
      showToast('Đã nạp dữ liệu mẫu Sun Group.', 'success');
    } finally {
      setIsBusy(false);
    }
  };

  const tabs: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'general', label: 'Chung & Giao Diện', icon: Palette },
    { id: 'backup', label: 'Google Drive & Backup', icon: Cloud },
    { id: 'storage', label: 'Bộ Nhớ & Di Chuyển', icon: Database },
    { id: 'advanced', label: 'Nâng Cao (OAuth)', icon: Settings2 },
  ];

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title={t.settingsTitle}
        subtitle={`Ride Report Notes v${
          (desktopElectron &&
            (window as unknown as { rideDesktop?: { appVersion?: string } }).rideDesktop
              ?.appVersion) ||
          APP_VERSION
        } • ${desktopElectron ? 'Windows Desktop (Electron)' : caps.platformLabel}`}
        right={
          <button
            type="button"
            disabled={isBusy}
            onClick={() => refreshAll()}
            aria-label="Làm mới trạng thái"
            className="w-10 h-10 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-secondary flex items-center justify-center"
          >
            <RefreshCw className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
          </button>
        }
      >
        {/* Mobile Pill Tab Strip */}
        <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors ${
                activeTab === id
                  ? 'bg-accent text-accent-fg border-transparent shadow-sm'
                  : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>
      </PageHeader>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
        {/* Progress Indicator */}
        {progress && (
          <div className="rrn-card rounded-2xl p-4 space-y-2 border-accent-border bg-accent-soft/40">
            <div className="flex items-center justify-between text-xs font-bold text-primary">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-accent-text" />
                {progress.msg}
              </span>
              <span className="tabular-nums">{progress.pct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-surface overflow-hidden border border-subtle">
              <div
                className="h-full bg-accent transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(5, progress.pct))}%` }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Desktop Left Settings Navigation */}
          <aside className="hidden lg:block lg:col-span-3 sticky top-24 rrn-card rounded-3xl p-2.5 space-y-1">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full min-h-[46px] px-3.5 rounded-2xl text-sm font-bold flex items-center gap-3 transition-colors ${
                  activeTab === id
                    ? 'bg-accent-soft text-accent-text border border-accent-border'
                    : 'text-secondary hover:text-primary hover:bg-surface-subtle border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </aside>

          {/* Main Settings Content Panel */}
          <div className="lg:col-span-9 space-y-5">
            {/* ==================== TAB 1: GENERAL & APPEARANCE ==================== */}
            {activeTab === 'general' && (
              <>
                {/* Android APK GitHub Auto Update */}
                {nativeAndroid && (
                  <section className="rrn-card rounded-3xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-[var(--rrn-info-bg)] border border-[var(--rrn-info-border)] text-[var(--rrn-info-text)] flex items-center justify-center">
                          <Download className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-base font-extrabold text-primary">
                            Cập Nhật Ứng Dụng (Android APK)
                          </h2>
                          <p className="text-xs text-muted">
                            Tự động kiểm tra GitHub Releases chính thức • Xác minh SHA-256, Package Name, versionCode & chứng chỉ ký trước khi cài đè.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isCheckingApkUpdate || isDownloadingApk}
                        onClick={() => handleCheckAndroidUpdate(false)}
                        className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-xs font-extrabold inline-flex items-center gap-2 shadow-sm"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${isCheckingApkUpdate ? 'animate-spin' : ''}`}
                        />
                        {isCheckingApkUpdate ? 'Đang kiểm tra...' : 'KIỂM TRA CẬP NHẬT'}
                      </button>
                    </div>

                    <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div>
                        <div className="text-muted font-semibold">Phiên bản đang cài</div>
                        <div className="text-sm font-extrabold text-primary mt-0.5">
                          v{androidUpdateInfo?.currentVersion || APP_VERSION}
                          {androidUpdateInfo?.currentVersionCode
                            ? ` (code ${androidUpdateInfo.currentVersionCode})`
                            : ''}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted font-semibold">Bản Android mới nhất trên GitHub</div>
                        <div className="text-sm font-extrabold text-primary mt-0.5">
                          {androidUpdateInfo?.latestRelease
                            ? `v${androidUpdateInfo.latestRelease.versionName}${
                                androidUpdateInfo.latestRelease.publishedAt
                                  ? ` • ${new Date(
                                      androidUpdateInfo.latestRelease.publishedAt
                                    ).toLocaleDateString('vi-VN')}`
                                  : ''
                              }`
                            : isCheckingApkUpdate
                            ? 'Đang kiểm tra...'
                            : 'Chưa kiểm tra / Chưa có bản APK mới'}
                        </div>
                      </div>
                    </div>

                    {androidUpdateInfo && !androidUpdateInfo.hasUpdate && !apkUpdateError && (
                      <div className="rounded-2xl px-3.5 py-2.5 bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)] text-[var(--rrn-success-text)] text-xs font-bold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{androidUpdateInfo.message}</span>
                      </div>
                    )}

                    {apkUpdateError && (
                      <div className="rounded-2xl p-3.5 bg-[var(--rrn-danger-bg)] border border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)] text-xs font-semibold space-y-1">
                        <div className="font-extrabold flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          Không thể cập nhật APK
                        </div>
                        <p>{apkUpdateError}</p>
                      </div>
                    )}

                    {androidUpdateInfo?.hasUpdate && androidUpdateInfo.latestRelease && (
                      <div className="rounded-2xl p-4 bg-accent-soft/50 border border-accent-border space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-extrabold text-primary">
                              Đã có phiên bản mới v{androidUpdateInfo.latestRelease.versionName}
                            </div>
                            <div className="text-[11px] text-muted mt-0.5">
                              {androidUpdateInfo.latestRelease.apkName} •{' '}
                              {(androidUpdateInfo.latestRelease.apkSizeBytes / 1048576).toFixed(2)} MB
                              {androidUpdateInfo.expectedSha256
                                ? ` • SHA-256: ${androidUpdateInfo.expectedSha256.slice(0, 14)}...`
                                : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isDownloadingApk}
                            onClick={handleDownloadAndInstallAndroidUpdate}
                            className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-sm"
                          >
                            {isDownloadingApk ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Download className="w-4 h-4" />
                            )}
                            {isDownloadingApk ? 'Đang tải & xác minh...' : 'CẬP NHẬT NGAY'}
                          </button>
                        </div>

                        {androidUpdateInfo.latestRelease.releaseNotes && (
                          <div className="rounded-xl p-3 bg-surface border border-subtle text-xs text-secondary whitespace-pre-wrap max-h-40 overflow-y-auto leading-relaxed">
                            {androidUpdateInfo.latestRelease.releaseNotes}
                          </div>
                        )}

                        {apkDownloadProgress && isDownloadingApk && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-bold text-primary">
                              <span>{apkDownloadProgress.stage}</span>
                              <span className="tabular-nums">{apkDownloadProgress.percent}%</span>
                            </div>
                            <div className="w-full h-2.5 rounded-full bg-surface overflow-hidden border border-subtle">
                              <div
                                className="h-full bg-emerald-600 transition-all duration-150"
                                style={{ width: `${apkDownloadProgress.percent}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {needsUnknownSourcesGuide && verifiedApkPath && (
                          <div className="rounded-xl p-3 bg-surface border border-accent-border text-xs space-y-2">
                            <p className="font-semibold text-primary">
                              Sau khi bật <strong>"Cho phép từ nguồn này"</strong> trong Cài đặt Android, bấm nút bên dưới để mở trình cài đặt (cài đè trực tiếp, giữ nguyên 100% báo cáo và ảnh):
                            </p>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await openVerifiedAndroidApkInstaller(verifiedApkPath);
                                if (res.launchedInstaller) {
                                  setNeedsUnknownSourcesGuide(false);
                                }
                              }}
                              className="min-h-[40px] px-4 rounded-xl bg-accent text-accent-fg font-bold"
                            >
                              Mở trình cài đặt APK ngay
                            </button>
                          </div>
                        )}

                        <p className="text-[11px] text-muted">
                          🛡️ Cài đè trực tiếp bằng Android Package Installer (không gỡ bản cũ, không tự động cài âm thầm, giữ nguyên SQLite, ảnh và sao lưu).
                        </p>
                      </div>
                    )}
                  </section>
                )}

                {/* Appearance / Theme Mode */}
                <section className="rrn-card rounded-3xl p-5 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-accent-soft border border-accent-border text-accent-text flex items-center justify-center">
                      <Palette className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-extrabold text-primary">{t.appearanceTitle}</h2>
                      <p className="text-xs text-muted">
                        Áp dụng tức thì cho toàn bộ ứng dụng, tự ghi nhớ trên thiết bị này.
                      </p>
                    </div>
                  </div>

                  <ThemeModeSelector
                    labels={{
                      light: t.themeLight,
                      dark: t.themeDark,
                      system: t.themeSystem,
                      lightDesc: t.themeLightDesc,
                      darkDesc: t.themeDarkDesc,
                      systemDesc: t.themeSystemDesc,
                    }}
                  />
                </section>

                {/* Language Selector */}
                <section className="rrn-card rounded-3xl p-5 space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-[var(--rrn-info-bg)] border border-[var(--rrn-info-border)] text-[var(--rrn-info-text)] flex items-center justify-center">
                      <Globe className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-extrabold text-primary">{t.languageTitle}</h2>
                      <p className="text-xs text-muted">Chuyển đổi song ngữ Tiếng Việt / English</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 max-w-md">
                    <button
                      type="button"
                      onClick={() => setLanguage('vi')}
                      className={`min-h-[48px] px-4 rounded-2xl border text-sm font-bold transition-colors ${
                        lang === 'vi'
                          ? 'bg-accent-soft border-accent-border text-accent-text ring-2 ring-accent/30'
                          : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                      }`}
                    >
                      🇻🇳 Tiếng Việt
                    </button>
                    <button
                      type="button"
                      onClick={() => setLanguage('en')}
                      className={`min-h-[48px] px-4 rounded-2xl border text-sm font-bold transition-colors ${
                        lang === 'en'
                          ? 'bg-accent-soft border-accent-border text-accent-text ring-2 ring-accent/30'
                          : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                      }`}
                    >
                      🇬🇧 English
                    </button>
                  </div>
                </section>

                {/* Inspector Profile */}
                {profile && (
                  <section className="rrn-card rounded-3xl p-5 space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-surface-subtle border border-subtle text-primary flex items-center justify-center">
                        <User className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold text-primary">{t.profileTitle}</h2>
                        <p className="text-xs text-muted">
                          Tự động điền sẵn vào tên thanh tra và đơn vị khi tạo báo cáo & finding mới.
                        </p>
                      </div>
                    </div>

                    <form onSubmit={handleSaveProfile} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="text-xs font-bold text-secondary block mb-1.5">
                            Họ và tên thanh tra viên
                          </label>
                          <input
                            type="text"
                            value={profile.name}
                            onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                            className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold text-secondary block mb-1.5">
                            Chức danh / Vai trò
                          </label>
                          <select
                            value={profile.role}
                            onChange={(e) => setProfile({ ...profile, role: e.target.value })}
                            className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                          >
                            {ROLE_PRESETS.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-bold text-secondary block mb-1.5">
                            Đơn vị mặc định
                          </label>
                          <input
                            type="text"
                            value={profile.unit}
                            onChange={(e) => setProfile({ ...profile, unit: e.target.value })}
                            className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                          />
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {PROFILE_UNIT_PRESETS.map((u) => (
                              <button
                                key={u}
                                type="button"
                                onClick={() => setProfile({ ...profile, unit: u })}
                                className={`min-h-[30px] px-2.5 rounded-lg text-xs font-bold border ${
                                  profile.unit === u
                                    ? 'bg-accent text-accent-fg border-transparent'
                                    : 'bg-surface-subtle border-subtle text-secondary'
                                }`}
                              >
                                {u}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <label className="text-xs font-bold text-secondary block mb-1.5">
                            Mã thẻ nhân viên (Badge ID)
                          </label>
                          <input
                            type="text"
                            value={profile.badgeNumber}
                            onChange={(e) =>
                              setProfile({ ...profile, badgeNumber: e.target.value })
                            }
                            className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="submit"
                          className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center gap-2"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Lưu Hồ Sơ
                        </button>
                      </div>
                    </form>
                  </section>
                )}
              </>
            )}

            {/* ==================== TAB 2: GOOGLE DRIVE & LOCAL PC / ZIP BACKUP ==================== */}
            {activeTab === 'backup' && (
              <>
                {/* LOCAL PC HARD DRIVE BACKUP (Desktop Web & Fallback for iOS/Firefox) */}
                {!nativeAndroid && pcStatus && (
                  <section className="rrn-card rounded-3xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)] text-[var(--rrn-success-text)] flex items-center justify-center">
                          <HardDrive className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-base font-extrabold text-primary">
                            Sao Lưu Ổ Cứng Máy Tính (Local PC Backup)
                          </h2>
                          <p className="text-xs text-muted">
                            IndexedDB chỉ là dữ liệu làm việc tạm — lưu bản sao ZIP có timestamp trực tiếp vào ổ cứng để chống mất dữ liệu tuyệt đối.
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                          pcStatus.lastStatus === 'SUCCESS'
                            ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                            : pcStatus.lastStatus === 'FAILED'
                            ? 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)]'
                            : 'bg-surface-subtle border-subtle text-muted'
                        }`}
                      >
                        {pcStatus.lastStatus === 'SUCCESS'
                          ? 'Đã sao lưu'
                          : pcStatus.lastStatus === 'FAILED'
                          ? 'Lỗi sao lưu'
                          : 'Chưa sao lưu'}
                      </span>
                    </div>

                    {pcStatus.supported ? (
                      <div className="space-y-3.5">
                        <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-muted">Thư mục ổ cứng đã chọn</div>
                            <div className="text-sm font-extrabold text-primary truncate mt-0.5">
                              {pcStatus.folderName ? `📁 ${pcStatus.folderName}` : 'Chưa chọn thư mục ổ cứng'}
                            </div>
                            <div className="text-[11px] text-muted mt-0.5">
                              {pcStatus.lastBackupAt
                                ? `Lần gần nhất: ${new Date(pcStatus.lastBackupAt).toLocaleString('vi-VN')} (${pcStatus.lastBackupFile || ''})`
                                : 'Chưa có bản sao lưu ổ cứng nào'}
                            </div>
                            {pcStatus.lastError && (
                              <div className="text-[11px] text-[var(--rrn-danger-text)] font-semibold mt-1">
                                ⚠️ {pcStatus.lastError}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSelectPcFolder}
                              className="min-h-[42px] px-3.5 rounded-xl border border-strong bg-surface hover:bg-surface-subtle text-xs font-bold text-primary inline-flex items-center gap-1.5"
                            >
                              <FolderOpen className="w-4 h-4 text-accent-text" />
                              {pcStatus.folderName ? 'Đổi Thư Mục' : 'Chọn Thư Mục PC'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={handleRunPcBackupNow}
                              className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
                            >
                              <Download className="w-4 h-4" />
                              Lưu Backup Vào Ổ Cứng Ngay
                            </button>
                          </div>
                        </div>

                        {pcStatus.folderName && (
                          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                            <label className="flex items-center gap-2.5 text-xs font-bold text-primary cursor-pointer">
                              <input
                                type="checkbox"
                                checked={pcStatus.autoBackupEnabled}
                                onChange={handleTogglePcAutoBackup}
                                className="w-4 h-4 accent-amber-600 rounded"
                              />
                              <span>
                                Tự động tạo bản backup mới vào thư mục <code className="font-mono">{pcStatus.folderName}</code> khi lưu báo cáo / finding
                              </span>
                            </label>
                            <button
                              type="button"
                              onClick={async () => {
                                await disconnectPcBackupFolder();
                                await refreshAll();
                                showToast('Đã hủy liên kết thư mục sao lưu PC.', 'info');
                              }}
                              className="text-xs font-semibold text-muted hover:text-[var(--rrn-danger-text)]"
                            >
                              Hủy liên kết thư mục
                            </button>
                          </div>
                        )}

                        {pcVersions.length > 0 && (
                          <div className="space-y-2 pt-2 border-t border-subtle">
                            <div className="text-xs font-extrabold uppercase tracking-wide text-secondary">
                              Các phiên bản backup trong thư mục PC ({pcVersions.length})
                            </div>
                            <div className="space-y-1.5 max-h-52 overflow-y-auto">
                              {pcVersions.slice(0, 8).map((v) => (
                                <div
                                  key={v.name}
                                  className="rounded-xl px-3.5 py-2.5 bg-surface-subtle border border-subtle flex flex-wrap items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-primary truncate">{v.name}</div>
                                    <div className="text-muted">
                                      {new Date(v.lastModified).toLocaleString('vi-VN')} •{' '}
                                      {(v.sizeBytes / 1048576).toFixed(2)} MB
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleInspectPcVersion(v.name)}
                                    className="min-h-[36px] px-3 rounded-xl bg-accent-soft border border-accent-border text-accent-text hover:bg-accent hover:text-accent-fg font-bold inline-flex items-center gap-1"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    Xem Trước & Khôi Phục
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl p-4 bg-surface-subtle border border-subtle space-y-3">
                        <p className="text-xs text-secondary leading-relaxed">
                          Trình duyệt này ({caps.platformLabel}) không hỗ trợ ghi trực tiếp vào thư mục ổ cứng (File System Access API). Hãy nhấn nút bên dưới để tải bản sao lưu ZIP có timestamp và lưu vào thư mục <strong>Tệp / iCloud Drive / OneDrive</strong>.
                        </p>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleRunPcBackupNow}
                          className="min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs sm:text-sm font-bold inline-flex items-center gap-2"
                        >
                          <Download className="w-4 h-4" />
                          Tải Bản Sao Lưu ZIP Có Timestamp
                        </button>
                      </div>
                    )}
                  </section>
                )}

                {/* Google Drive Backup & Restore */}
                <section className="rrn-card rounded-3xl p-5 space-y-4">
                  {(authDiag?.originWarning || authDiag?.sha1MismatchWarning) && (
                    <div className="rounded-2xl p-3.5 bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] text-xs space-y-2">
                      <div className="font-extrabold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        Cảnh báo cấu hình Google OAuth
                      </div>
                      <p className="leading-relaxed">
                        {authDiag.originWarning || authDiag.sha1MismatchWarning}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              nativeAndroid ? authDiag.appSha1 : authDiag.redirectUri,
                              nativeAndroid ? 'APK SHA-1' : 'Web Origin'
                            )
                          }
                          className="min-h-[34px] px-3 rounded-lg bg-surface border border-strong text-primary font-bold inline-flex items-center gap-1.5"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Sao chép {nativeAndroid ? 'SHA-1 thực tế' : 'Origin hiện tại'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('advanced')}
                          className="min-h-[34px] px-3 rounded-lg bg-accent text-accent-fg font-bold"
                        >
                          Xem chi tiết OAuth
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-2xl border flex items-center justify-center ${
                          driveState?.isConnected
                            ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                            : 'bg-surface-subtle border-subtle text-muted'
                        }`}
                      >
                        {driveState?.isConnected ? (
                          <Cloud className="w-5 h-5" />
                        ) : (
                          <CloudOff className="w-5 h-5" />
                        )}
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold text-primary">
                          {t.googleDriveTitle}
                        </h2>
                        <p className="text-xs text-muted">
                          Thư mục chuẩn <code className="font-mono">Ride Inspection Notes/</code> • Không bao giờ ghi đè bản sao lưu cũ.
                        </p>
                      </div>
                    </div>

                    {driveState?.isConnected ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleDisconnectDrive}
                        className="min-h-[40px] px-3.5 rounded-xl border border-[var(--rrn-danger-border)] bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)] text-xs font-bold"
                      >
                        {t.disconnectDriveBtn}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleConnectDrive('play_services')}
                        className="min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-sm"
                      >
                        <Cloud className="w-4 h-4" />
                        {t.connectDriveBtn}
                      </button>
                    )}
                  </div>

                  {(oauthError || authDiag?.lastError) && !driveState?.isConnected && (
                    <div className="rounded-2xl p-4 bg-[var(--rrn-danger-bg)] border border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)] text-xs space-y-2.5">
                      <div className="font-extrabold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        {nativeAndroid
                          ? 'Lỗi kết nối Google OAuth Android'
                          : desktopElectron
                          ? 'Lỗi kết nối Google OAuth Desktop'
                          : 'Lỗi kết nối Google OAuth Web'}
                      </div>
                      <p className="leading-relaxed break-words">
                        {oauthError || authDiag?.lastError}
                      </p>
                      {nativeAndroid && authDiag && (
                        <div className="space-y-2 pt-1">
                          <div className="rounded-xl p-2.5 bg-surface border border-subtle text-[11px] font-mono text-primary space-y-1">
                            <div className="break-all">
                              <span className="text-muted">Package:</span> {authDiag.packageName}
                            </div>
                            <div className="break-all">
                              <span className="text-muted">SHA-1 APK:</span> {authDiag.appSha1}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleConnectDrive('custom_tabs_pkce')}
                              className="min-h-[38px] px-3.5 rounded-xl bg-accent text-accent-fg font-bold"
                            >
                              Thử đăng nhập qua trình duyệt (OAuth PKCE)
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(authDiag.appSha1, 'SHA-1 APK')}
                              className="min-h-[38px] px-3 rounded-xl bg-surface border border-strong text-primary font-bold inline-flex items-center gap-1.5"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              Chép SHA-1
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(authDiag.packageName, 'Package Name')}
                              className="min-h-[38px] px-3 rounded-xl bg-surface border border-strong text-primary font-bold inline-flex items-center gap-1.5"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              Chép Package
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {nativeAndroid && !driveState?.isConnected && (
                    <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-secondary font-semibold">
                          Android sử dụng Google Play Services (không cần nhập OAuth JSON hay Client Secret).
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleConnectDrive('custom_tabs_pkce')}
                          className="min-h-[36px] px-3 rounded-xl border border-strong bg-surface text-primary font-bold"
                        >
                          Đăng nhập bằng Trình duyệt (PKCE)
                        </button>
                      </div>
                    </div>
                  )}

                  {desktopElectron &&
                    !driveState?.isConnected &&
                    !authDiag?.readyForZeroConfigSignIn &&
                    !authDiag?.hasLocalClientSecret &&
                    !authDiag?.tokenExchangeProxyUrl && (
                      <div className="rounded-2xl p-4 bg-surface-subtle border border-accent-border space-y-2.5 text-xs">
                        <div className="font-extrabold text-primary">
                          🔐 Thiết lập 1 lần cho Google Desktop OAuth (Mã hóa Windows DPAPI)
                        </div>
                        <p className="text-secondary leading-relaxed">
                          Google yêu cầu <strong>Client Secret</strong> khi đổi mã xác thực cho OAuth Client loại <em>Desktop app</em>. Để bảo mật, ứng dụng <strong>không nhúng</strong> secret vào mã nguồn/GitHub/file cài đặt — dán Client Secret hoặc chọn file JSON tải từ Google Cloud Console <strong>1 lần duy nhất</strong> để mã hóa bằng <strong>Windows DPAPI</strong> (tự giữ nguyên khi cập nhật phiên bản mới):
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="password"
                            autoComplete="off"
                            placeholder="Dán Desktop Client Secret (GOCSPX-...) — chỉ lưu mã hóa DPAPI trên máy này"
                            value={desktopClientSecretInput}
                            onChange={(e) => setDesktopClientSecretInput(e.target.value)}
                            className="flex-1 min-h-[42px] rrn-input rounded-xl px-3.5 text-xs font-mono"
                          />
                          <button
                            type="button"
                            disabled={isBusy || !desktopClientSecretInput.trim()}
                            onClick={() => handleSaveDesktopClientSecret(true)}
                            className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg font-bold"
                          >
                            Lưu DPAPI & Đăng Nhập
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleImportGoogleJson}
                            className="min-h-[42px] px-3.5 rounded-xl bg-surface border border-strong text-primary hover:bg-surface-subtle font-bold"
                          >
                            Chọn File JSON
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Desktop Google Drive Auto Backup Control (always visible on Windows Desktop) */}
                  {desktopElectron && desktopAutoBackupState && (
                    <div className="rounded-2xl p-4 bg-surface-subtle border border-subtle space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-extrabold text-primary cursor-pointer">
                          <input
                            type="checkbox"
                            checked={desktopAutoBackupState.enabled}
                            onChange={async (e) => {
                              const ab = getDesktopAutoBackupBridge();
                              if (!ab) return;
                              const next = await ab.setEnabled(e.target.checked);
                              setDesktopAutoBackupState(next);
                              showToast(
                                next.enabled
                                  ? 'Đã bật Tự động sao lưu Google Drive (sau 2 phút ngưng sửa • kiểm tra mỗi 5 phút).'
                                  : 'Đã tắt Tự động sao lưu Google Drive.',
                                'info'
                              );
                            }}
                            className="w-4 h-4 accent-emerald-600 rounded"
                          />
                          <span>Tự động sao lưu Google Drive (Auto Backup)</span>
                        </label>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                            desktopAutoBackupState.status === 'backed_up'
                              ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                              : desktopAutoBackupState.status === 'backing_up'
                              ? 'bg-[var(--rrn-info-bg)] border-[var(--rrn-info-border)] text-[var(--rrn-info-text)]'
                              : desktopAutoBackupState.status === 'waiting_network' ||
                                desktopAutoBackupState.status === 'needs_reauth'
                              ? 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                              : desktopAutoBackupState.status === 'failed'
                              ? 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)]'
                              : 'bg-surface border-subtle text-secondary'
                          }`}
                        >
                          {desktopAutoBackupState.statusLabel}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                        <span>
                          {desktopAutoBackupState.lastBackupAt
                            ? `Sao lưu gần nhất: ${new Date(desktopAutoBackupState.lastBackupAt).toLocaleString('vi-VN')} (${desktopAutoBackupState.lastBackupFileName || ''})`
                            : 'Tự sao lưu sau 2 phút ngưng chỉnh sửa • kiểm tra định kỳ mỗi 5 phút • không ghi đè bản cũ.'}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy || desktopAutoBackupState.status === 'backing_up'}
                          onClick={async () => {
                            const ab = getDesktopAutoBackupBridge();
                            if (!ab) return;
                            const res = await ab.runNow();
                            setDesktopAutoBackupState(res.state);
                            showToast(
                              res.ok
                                ? 'Đã sao lưu & xác minh toàn vẹn trên Google Drive.'
                                : res.error || res.state.lastError || 'Sao lưu Drive thất bại.',
                              res.ok ? 'success' : 'error'
                            );
                            await refreshAll();
                          }}
                          className="min-h-[34px] px-3 rounded-lg bg-surface border border-strong text-primary font-bold hover:bg-surface-subtle"
                        >
                          Sao Lưu Drive Ngay
                        </button>
                      </div>
                      {desktopAutoBackupState.lastError && (
                        <div className="text-[11px] font-semibold text-[var(--rrn-danger-text)]">
                          ⚠️ {desktopAutoBackupState.lastError}
                        </div>
                      )}
                    </div>
                  )}

                  {driveState?.isConnected && (
                    <div className="space-y-4">
                      {/* Connected Account Card */}
                      <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {driveState.user?.picture ? (
                            <img
                              src={driveState.user.picture}
                              alt=""
                              className="w-10 h-10 rounded-full border border-subtle"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-accent text-accent-fg font-black flex items-center justify-center">
                              {(driveState.user?.name || 'G').charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold text-primary truncate">
                                {driveState.user?.name || 'Google Account'}
                              </span>
                              {driveCheck?.ok ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]">
                                  ✓ Đã kết nối Google Drive
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]">
                                  Đang xác minh Drive API...
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-muted truncate">
                              {driveState.user?.email || 'Đã xác thực OAuth 2.0 (drive.file)'}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleVerifyDrive}
                            className="min-h-[40px] px-3 rounded-xl border border-subtle bg-surface hover:bg-surface-subtle text-xs font-bold text-secondary inline-flex items-center gap-1.5"
                          >
                            <ShieldCheck className="w-4 h-4 text-[var(--rrn-success-text)]" />
                            Kiểm Tra API
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleDriveBackup}
                            className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
                          >
                            <Upload className="w-4 h-4" />
                            Sao Lưu Lên Drive Ngay
                          </button>
                        </div>
                      </div>

                      {driveCheck && (
                        <div
                          className={`rounded-2xl p-3 text-xs font-semibold border ${
                            driveCheck.ok
                              ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                              : 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)]'
                          }`}
                        >
                          {driveCheck.message}
                        </div>
                      )}

                      {/* Drive Backups List */}
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-extrabold uppercase tracking-wide text-secondary">
                            Bản sao lưu toàn bộ trên Google Drive ({driveBackups.length})
                          </h3>
                        </div>
                        {driveBackups.length === 0 ? (
                          <p className="text-xs text-muted bg-surface-subtle border border-subtle rounded-2xl p-3.5">
                            Chưa có bản sao lưu nào trong thư mục Backups trên Google Drive.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {driveBackups.slice(0, 8).map((item) => (
                              <div
                                key={item.id}
                                className="rounded-2xl p-3 bg-surface-subtle border border-subtle flex flex-wrap items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs sm:text-sm font-bold text-primary truncate">
                                    {item.name}
                                  </div>
                                  <div className="text-[11px] text-muted mt-0.5">
                                    {new Date(item.modifiedTime).toLocaleString('vi-VN')}
                                    {item.size ? ` • ${item.size}` : ''}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleSelectDriveBackupToRestore(item)}
                                  className="min-h-[38px] px-3.5 rounded-xl bg-accent-soft border border-accent-border text-accent-text hover:bg-accent hover:text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Kiểm Tra & Khôi Phục
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Cloud Browser (Individual Reports) */}
                      <div className="space-y-2.5 pt-2 border-t border-subtle">
                        <h3 className="text-xs font-extrabold uppercase tracking-wide text-secondary flex items-center gap-1.5">
                          <FolderTree className="w-4 h-4 text-accent-text" />
                          {t.cloudBrowserTitle} ({cloudReports.length})
                        </h3>
                        {cloudReports.length === 0 ? (
                          <p className="text-xs text-muted bg-surface-subtle border border-subtle rounded-2xl p-3.5">
                            {t.noCloudReports}
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {cloudReports.map((rep) => (
                              <div
                                key={rep.fileId}
                                className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle space-y-2.5"
                              >
                                <div className="min-w-0">
                                  <div className="text-sm font-bold text-primary truncate">
                                    {rep.title}
                                  </div>
                                  <div className="text-xs text-muted mt-0.5">
                                    {rep.unit} • {rep.date} • {rep.findingsCount} lỗi •{' '}
                                    {rep.photosCount} ảnh
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRestoreCloudReport(rep)}
                                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-accent text-accent-fg text-xs font-bold"
                                  >
                                    {t.restoreReportBtn}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDownloadCloudReportExcel(rep)}
                                    className="min-h-[38px] px-3 rounded-xl border border-subtle bg-surface text-secondary text-xs font-bold inline-flex items-center gap-1"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Excel
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>

                {/* Local Offline ZIP Backup & Restore */}
                <section className="rrn-card rounded-3xl p-5 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-accent-soft border border-accent-border text-accent-text flex items-center justify-center">
                      <Archive className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-extrabold text-primary">
                        Sao Lưu & Khôi Phục Ngoại Tuyến (ZIP v3)
                      </h2>
                      <p className="text-xs text-muted">
                        Đóng gói toàn bộ SQLite, tất cả báo cáo, ảnh đã & chưa phân loại kèm kiểm tra SHA-256.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleLocalZipBackup(nativeAndroid ? 'SAF' : 'DOWNLOADS')}
                      className="min-h-[48px] px-4 rounded-2xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-sm font-bold inline-flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      {t.backupAllZipBtn}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePickLocalFileToInspect('LOCAL_ZIP')}
                      className="min-h-[48px] px-4 rounded-2xl border border-strong bg-surface hover:bg-surface-subtle text-primary text-sm font-bold inline-flex items-center justify-center gap-2"
                    >
                      <RotateCcw className="w-4 h-4 text-accent-text" />
                      {t.restoreAllZipBtn}
                    </button>
                  </div>

                  {nativeAndroid && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleLocalZipBackup('DOWNLOADS')}
                        className="min-h-[40px] px-3.5 rounded-xl bg-surface-subtle border border-subtle text-xs font-bold text-secondary"
                      >
                        Lưu nhanh vào Downloads
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleLocalZipBackup('SHARE')}
                        className="min-h-[40px] px-3.5 rounded-xl bg-surface-subtle border border-subtle text-xs font-bold text-secondary"
                      >
                        Chia sẻ ZIP qua Zalo / Email
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}

            {/* ==================== TAB 3: STORAGE & MIGRATION ==================== */}
            {activeTab === 'storage' && (
              <>
                <section className="rrn-card rounded-3xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)] text-[var(--rrn-success-text)] flex items-center justify-center">
                        <HardDrive className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold text-primary">
                          {t.storageDashboardTitle}
                        </h2>
                        <p className="text-xs text-muted">
                          Trạng thái cơ sở dữ liệu cục bộ & dung lượng ảnh hiện trường
                        </p>
                      </div>
                    </div>
                    {health && (
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-extrabold border ${
                          health.integrityOk
                            ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                            : 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)]'
                        }`}
                      >
                        {health.integrityOk ? 'Integrity OK' : 'Cần kiểm tra'}
                      </span>
                    )}
                  </div>

                  {health?.warningMessage && (
                    <div className="rounded-2xl p-3 bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] text-xs font-bold flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      {health.warningMessage}
                    </div>
                  )}

                  {health && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle">
                        <div className="text-[11px] font-bold text-muted">Báo cáo</div>
                        <div className="text-xl font-black text-primary mt-0.5 tabular-nums">
                          {health.reportsCount}
                        </div>
                      </div>
                      <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle">
                        <div className="text-[11px] font-bold text-muted">Phát hiện</div>
                        <div className="text-xl font-black text-primary mt-0.5 tabular-nums">
                          {health.findingsCount}
                        </div>
                      </div>
                      <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle">
                        <div className="text-[11px] font-bold text-muted">Ảnh hiện trường</div>
                        <div className="text-xl font-black text-primary mt-0.5 tabular-nums">
                          {health.photosCount}
                        </div>
                        <div className="text-[10px] text-muted">
                          ({health.unclassifiedPhotosCount} chưa phân loại)
                        </div>
                      </div>
                      <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle">
                        <div className="text-[11px] font-bold text-muted">Dung lượng ảnh</div>
                        <div className="text-xl font-black text-primary mt-0.5 tabular-nums">
                          {health.photosMB} MB
                        </div>
                        <div className="text-[10px] text-muted">DB: {health.databaseMB} MB</div>
                      </div>
                    </div>
                  )}

                  {/* Backup History */}
                  {history.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-subtle">
                      <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted">
                        Lịch sử sao lưu gần đây
                      </h3>
                      <div className="space-y-1.5">
                        {history.slice(0, 5).map((h) => (
                          <div
                            key={h.id}
                            className="rounded-xl px-3.5 py-2.5 bg-surface-subtle border border-subtle flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-primary truncate">{h.fileName}</div>
                              <div className="text-muted">
                                {new Date(h.createdAt).toLocaleString('vi-VN')} • {h.reportsCount} BC •{' '}
                                {h.findingsCount} lỗi
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-md font-extrabold text-[10px] shrink-0 ${
                                h.status === 'SUCCESS'
                                  ? 'bg-[var(--rrn-success-bg)] text-[var(--rrn-success-text)]'
                                  : 'bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)]'
                              }`}
                            >
                              {h.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* Legacy Browser IndexedDB Recovery (Read-Only Scan of SunGroupRideReportDB) */}
                {!nativeAndroid && legacyDbs.length > 0 && (
                  <section className="rrn-card rounded-3xl p-5 space-y-4 border-[var(--rrn-p2-border)] bg-[var(--rrn-p2-bg)]/30">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] flex items-center justify-center">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold text-primary">
                          Phục Hồi Dữ Liệu Bản Web Cũ Trong Trình Duyệt
                        </h2>
                        <p className="text-xs text-muted">
                          Hệ thống phát hiện dữ liệu cũ nằm nguyên vẹn trong IndexedDB trình duyệt. Bạn nên Xuất JSON dự phòng trước khi Gộp (MERGE).
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {legacyDbs.map((db) => (
                        <div
                          key={db.dbName}
                          className="rounded-2xl p-4 bg-surface border border-subtle flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-primary font-mono">
                              {db.dbName}
                            </div>
                            <div className="text-xs text-secondary mt-0.5">
                              {db.reportsCount} báo cáo • {db.areasCount} khu vực • {db.findingsCount} phát hiện
                            </div>
                            {db.reportTitles.length > 0 && (
                              <div className="text-[11px] text-muted truncate mt-0.5">
                                {db.reportTitles.join(' • ')}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleExportLegacyDb(db.dbName)}
                              className="min-h-[40px] px-3.5 rounded-xl border border-strong bg-surface-subtle hover:bg-surface text-xs font-bold text-primary inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Xuất JSON Dự Phòng
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRecoverLegacyDb(db)}
                              className="min-h-[40px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Khôi Phục An Toàn (MERGE)
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Web Migration & Sample Seed */}
                <section className="rrn-card rounded-3xl p-5 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-[var(--rrn-info-bg)] border border-[var(--rrn-info-border)] text-[var(--rrn-info-text)] flex items-center justify-center">
                      <FileCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-extrabold text-primary">
                        Di Chuyển Dữ Liệu Web & Dữ Liệu Mẫu
                      </h2>
                      <p className="text-xs text-muted">
                        Nhập file Backup JSON / ZIP từ bản Web cũ vào chế độ Gộp An Toàn (chống trùng lặp).
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePickLocalFileToInspect('WEB_MIGRATION')}
                      className="min-h-[48px] px-4 rounded-2xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center justify-center gap-2"
                    >
                      <Upload className="w-4 h-4" />
                      {t.importWebDataBtn}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleSeedSample}
                      className="min-h-[48px] px-4 rounded-2xl border border-strong bg-surface hover:bg-surface-subtle text-primary text-sm font-bold inline-flex items-center justify-center gap-2"
                    >
                      <Database className="w-4 h-4 text-accent-text" />
                      Tải Dữ Liệu Mẫu Sun Group
                    </button>
                  </div>
                </section>
              </>
            )}

            {/* ==================== TAB 4: ADVANCED OAUTH DIAGNOSTICS ==================== */}
            {activeTab === 'advanced' && (
              <section className="rrn-card rounded-3xl p-5 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-surface-subtle border border-subtle text-primary flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5 text-accent-text" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-primary">
                      Chẩn Đoán Google OAuth 2.0 & Bảo Mật
                    </h2>
                    <p className="text-xs text-muted">
                      Dành cho quản trị viên kỹ thuật kiểm tra Client ID, SHA-1 và Redirect URI. Không chứa Client Secret.
                    </p>
                  </div>
                </div>

                {authDiag && (
                  <div className="rounded-2xl p-4 bg-surface-subtle border border-subtle space-y-2 text-xs font-mono">
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <span className="text-muted">Detected Runtime:</span>
                      <span className="font-bold text-primary">{caps.platformLabel}</span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <span className="text-muted">Camera / PC Disk API:</span>
                      <span className="font-bold text-primary">
                        Camera={String(caps.supportsCameraCapture)} • DirPicker={String(caps.supportsDirectoryPicker)}
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <span className="text-muted">Package ID:</span>
                      <span className="font-bold text-primary break-all">{authDiag.packageName}</span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <span className="text-muted">APK SHA-1:</span>
                      <span className="font-bold text-primary break-all">{authDiag.appSha1}</span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <span className="text-muted">Active Client ID:</span>
                      <span className="font-bold text-primary break-all">{authDiag.clientId}</span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <span className="text-muted">
                        {nativeAndroid
                          ? 'Redirect URI:'
                          : desktopElectron
                          ? 'Loopback Redirect:'
                          : 'Authorized Origin:'}
                      </span>
                      <span className="font-bold text-primary break-all">
                        {authDiag.redirectUri}
                      </span>
                    </div>
                    {desktopElectron && (
                      <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                        <span className="text-muted">Desktop Exchange Mode / DPAPI Secret:</span>
                        <span className="font-bold text-primary">
                          {authDiag.authExchangeMode} •{' '}
                          {authDiag.readyForZeroConfigSignIn
                            ? 'Sẵn sàng Zero-Config (không cần nhập thủ công)'
                            : 'Chưa cấu hình đầy đủ'}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {desktopElectron && (
                  <div className="space-y-3 pt-2 border-t border-subtle">
                    <label className="text-xs font-bold text-secondary block">
                      Desktop Client Secret cục bộ (Mã hóa Windows DPAPI — không lưu plaintext, không gửi lên GitHub)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder={
                          authDiag?.hasLocalClientSecret
                            ? '•••••••••••• (Đã lưu mã hóa DPAPI — nhập mới để thay đổi)'
                            : 'Nhập Desktop Client Secret từ Google Cloud Console'
                        }
                        value={desktopClientSecretInput}
                        onChange={(e) => setDesktopClientSecretInput(e.target.value)}
                        className="flex-1 min-h-[44px] rrn-input rounded-xl px-3.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !desktopClientSecretInput.trim()}
                        onClick={() => handleSaveDesktopClientSecret(false)}
                        className="min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-xs font-bold"
                      >
                        Lưu DPAPI
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleImportGoogleJson}
                        className="min-h-[44px] px-3.5 rounded-xl border border-strong bg-surface hover:bg-surface-subtle text-primary text-xs font-bold"
                      >
                        Nhập JSON
                      </button>
                      {authDiag?.hasLocalClientSecret && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            await getDesktopOAuthBridge()?.setLocalClientSecret?.('');
                            showToast('Đã xóa Client Secret cục bộ khỏi Windows DPAPI.', 'info');
                            await refreshAll();
                          }}
                          className="min-h-[44px] px-3 rounded-xl border border-[var(--rrn-danger-border)] bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)] text-xs font-bold"
                        >
                          Xóa Secret
                        </button>
                      )}
                    </div>
                    <label className="text-xs font-bold text-secondary block pt-1">
                      Tùy chọn: OAuth PKCE Proxy URL (HTTPS — dành cho triển khai nội bộ không cần secret trên máy trạm)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="url"
                        placeholder="https://your-oauth-pkce-proxy.workers.dev"
                        value={desktopProxyUrlInput}
                        onChange={(e) => setDesktopProxyUrlInput(e.target.value)}
                        className="flex-1 min-h-[44px] rrn-input rounded-xl px-3.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          try {
                            await getDesktopOAuthBridge()?.setProxyUrl?.(desktopProxyUrlInput.trim());
                            showToast('Đã lưu cấu hình OAuth PKCE Proxy URL.', 'success');
                            await refreshAll();
                          } catch (err: unknown) {
                            showToast(err instanceof Error ? err.message : 'URL không hợp lệ.', 'error');
                          }
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-surface-subtle hover:bg-surface border border-strong text-xs font-bold text-primary"
                      >
                        Lưu Proxy URL
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-3 pt-2 border-t border-subtle">
                  <label className="text-xs font-bold text-secondary block">
                    {nativeAndroid
                      ? 'Tùy chỉnh Android OAuth Client ID (chỉ thay đổi khi đổi keystore Release)'
                      : desktopElectron
                      ? 'Google OAuth 2.0 Desktop Client ID (PKCE + Loopback — KHÔNG nhập Client Secret)'
                      : 'Tùy chỉnh Web OAuth Client ID (để trống để dùng Client ID mặc định)'}
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={customClientId}
                      onChange={(e) => setCustomClientId(e.target.value)}
                      className="flex-1 min-h-[44px] rrn-input rounded-xl px-3.5 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleSaveCustomClientId}
                      className="min-h-[44px] px-4 rounded-xl bg-surface-subtle hover:bg-surface border border-strong text-xs font-bold text-primary"
                    >
                      Lưu Client ID
                    </button>
                  </div>
                  {nativeAndroid && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleConnectDrive('custom_tabs_pkce')}
                      className="min-h-[44px] px-4 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-xs font-bold text-secondary"
                    >
                      Đăng nhập dự phòng bằng Trình duyệt (OAuth PKCE)
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      {/* Pre-Restore Verification Modal (disableClose while busy!) */}
      <ModalSheet
        open={pendingRestore !== null}
        disableClose={isBusy}
        onClose={() => setPendingRestore(null)}
        title="Xác Nhận Khôi Phục Dữ Liệu"
        subtitle={pendingRestore?.preview.fileName}
        footer={
          pendingRestore ? (
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setPendingRestore(null)}
                className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary text-sm font-semibold disabled:opacity-40"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleConfirmPendingRestore}
                className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-sm font-bold inline-flex items-center gap-2"
              >
                {isBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                {isBusy ? 'Đang khôi phục...' : 'Xác Nhận Khôi Phục'}
              </button>
            </div>
          ) : undefined
        }
      >
        {pendingRestore && (
          <div className="space-y-4">
            <div className="rounded-2xl p-3.5 bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)] text-[var(--rrn-success-text)] text-xs font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              Đã xác minh cấu trúc & checksum SHA-256 an toàn.
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="rounded-xl p-2.5 bg-surface-subtle border border-subtle">
                <div className="text-[11px] text-muted">Báo cáo</div>
                <div className="text-lg font-black text-primary">
                  {pendingRestore.preview.reportsCount}
                </div>
              </div>
              <div className="rounded-xl p-2.5 bg-surface-subtle border border-subtle">
                <div className="text-[11px] text-muted">Khu vực</div>
                <div className="text-lg font-black text-primary">
                  {pendingRestore.preview.areasCount}
                </div>
              </div>
              <div className="rounded-xl p-2.5 bg-surface-subtle border border-subtle">
                <div className="text-[11px] text-muted">Phát hiện</div>
                <div className="text-lg font-black text-primary">
                  {pendingRestore.preview.findingsCount}
                </div>
              </div>
              <div className="rounded-xl p-2.5 bg-surface-subtle border border-subtle">
                <div className="text-[11px] text-muted">Hình ảnh</div>
                <div className="text-lg font-black text-primary">
                  {pendingRestore.preview.photosCount}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-extrabold uppercase text-secondary block">
                Chế độ khôi phục
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setPendingRestore({ ...pendingRestore, mode: 'MERGE' })}
                  className={`p-3 rounded-2xl border text-left transition-colors ${
                    pendingRestore.mode === 'MERGE'
                      ? 'bg-accent-soft border-accent-border ring-2 ring-accent/30'
                      : 'bg-surface-subtle border-subtle'
                  }`}
                >
                  <div className="text-xs font-extrabold text-primary">Gộp Dữ Liệu (An toàn)</div>
                  <div className="text-[11px] text-muted mt-0.5">
                    Giữ nguyên báo cáo đang có, bỏ qua bản ghi trùng lặp.
                  </div>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setPendingRestore({ ...pendingRestore, mode: 'REPLACE' })}
                  className={`p-3 rounded-2xl border text-left transition-colors ${
                    pendingRestore.mode === 'REPLACE'
                      ? 'bg-[var(--rrn-danger-bg)] border-[var(--rrn-danger-border)] ring-2 ring-rose-500/30'
                      : 'bg-surface-subtle border-subtle'
                  }`}
                >
                  <div className="text-xs font-extrabold text-primary">Thay Thế Toàn Bộ</div>
                  <div className="text-[11px] text-muted mt-0.5">
                    Tự tạo bản backup an toàn trước khi thay bằng bản mới.
                  </div>
                </button>
              </div>
            </div>
          </div>
        )}
      </ModalSheet>

      {/* Migration Result Modal */}
      <ModalSheet
        open={migrationReport !== null}
        onClose={() => setMigrationReport(null)}
        title="Báo Cáo Kết Quả Nhập Dữ Liệu"
        subtitle={migrationReport?.sourceFileName}
        footer={
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setMigrationReport(null)}
              className="min-h-[44px] px-5 rounded-xl bg-accent text-accent-fg text-sm font-bold"
            >
              Đóng
            </button>
          </div>
        }
      >
        {migrationReport && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-surface-subtle border border-subtle">
                <div className="text-muted">Báo cáo nhập mới</div>
                <div className="text-lg font-black text-primary">
                  {migrationReport.reportsImported}
                </div>
                <div className="text-muted">
                  (Bỏ qua trùng: {migrationReport.reportsSkippedDuplicate})
                </div>
              </div>
              <div className="p-3 rounded-xl bg-surface-subtle border border-subtle">
                <div className="text-muted">Phát hiện nhập mới</div>
                <div className="text-lg font-black text-primary">
                  {migrationReport.findingsImported}
                </div>
                <div className="text-muted">
                  (Bỏ qua trùng: {migrationReport.findingsSkippedDuplicate})
                </div>
              </div>
              <div className="p-3 rounded-xl bg-surface-subtle border border-subtle">
                <div className="text-muted">Khu vực</div>
                <div className="text-lg font-black text-primary">
                  {migrationReport.areasImported}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-surface-subtle border border-subtle">
                <div className="text-muted">Ảnh trích xuất</div>
                <div className="text-lg font-black text-primary">
                  {migrationReport.photosExtractedToStorage}
                </div>
              </div>
            </div>
            {migrationReport.warnings.length > 0 && (
              <div className="rounded-xl p-3 bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] text-xs space-y-1">
                {migrationReport.warnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}
          </div>
        )}
      </ModalSheet>
    </div>
  );
};

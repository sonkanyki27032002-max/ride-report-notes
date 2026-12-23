import { saveAs } from 'file-saver';
import { getPlatformCapabilities } from '../platform/capabilities';
import {
  buildPortableV3BackupZipBytes,
  inspectBackupBytes,
  restoreOrMigrateFromBytes,
} from './backupService';
import { getAppSetting, recordBackupHistory, setAppSetting } from './repository';
import type { BackupInspectionPreview, MigrationReport } from '../types/models';

const HANDLE_DB_NAME = 'RideReportNotesPcHandlesDB';
const HANDLE_STORE = 'handles';
const FOLDER_KEY = 'pc_backup_dir';

const SETTING_AUTO_BACKUP = 'pc_backup_auto_enabled';
const SETTING_LAST_BACKUP_AT = 'pc_backup_last_at';
const SETTING_LAST_BACKUP_FILE = 'pc_backup_last_file';
const SETTING_LAST_BACKUP_STATUS = 'pc_backup_last_status';
const SETTING_LAST_BACKUP_ERROR = 'pc_backup_last_error';

type PermissionStateCompat = 'granted' | 'denied' | 'prompt';

interface DirectoryHandleCompat {
  name: string;
  kind: 'directory';
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionStateCompat>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionStateCompat>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FileHandleCompat>;
  values: () => AsyncIterable<FileHandleCompat | DirectoryHandleCompat>;
}

interface FileHandleCompat {
  name: string;
  kind: 'file';
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: Blob | Uint8Array) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export interface PcBackupVersionItem {
  name: string;
  sizeBytes: number;
  lastModified: number;
}

export interface PcBackupStatus {
  supported: boolean;
  folderName: string | null;
  permissionState: PermissionStateCompat | 'none';
  autoBackupEnabled: boolean;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
  lastStatus: 'SUCCESS' | 'FAILED' | 'IDLE';
  lastError: string | null;
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở kho lưu thư mục PC.'));
  });
}

async function saveDirectoryHandle(handle: DirectoryHandleCompat): Promise<void> {
  const db = await openHandleDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(handle, FOLDER_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Không thể lưu tham chiếu thư mục.'));
    });
  } finally {
    db.close();
  }
}

async function loadDirectoryHandle(): Promise<DirectoryHandleCompat | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandleDb();
    try {
      return await new Promise<DirectoryHandleCompat | null>((resolve) => {
        const tx = db.transaction(HANDLE_STORE, 'readonly');
        const req = tx.objectStore(HANDLE_STORE).get(FOLDER_KEY);
        req.onsuccess = () => resolve((req.result as DirectoryHandleCompat) || null);
        req.onerror = () => resolve(null);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function clearDirectoryHandle(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openHandleDb();
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).delete(FOLDER_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

function buildTimestampedPcBackupName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `RideReport_PC_Backup_${stamp}.zip`;
}

export async function getPcBackupStatus(): Promise<PcBackupStatus> {
  const caps = getPlatformCapabilities();
  const [autoStr, lastAt, lastFile, lastStatus, lastErr] = await Promise.all([
    getAppSetting(SETTING_AUTO_BACKUP),
    getAppSetting(SETTING_LAST_BACKUP_AT),
    getAppSetting(SETTING_LAST_BACKUP_FILE),
    getAppSetting(SETTING_LAST_BACKUP_STATUS),
    getAppSetting(SETTING_LAST_BACKUP_ERROR),
  ]);

  let folderName: string | null = null;
  let permissionState: PermissionStateCompat | 'none' = 'none';

  if (caps.supportsDirectoryPicker) {
    const handle = await loadDirectoryHandle();
    if (handle) {
      folderName = handle.name;
      try {
        permissionState = handle.queryPermission
          ? await handle.queryPermission({ mode: 'readwrite' })
          : 'granted';
      } catch {
        permissionState = 'prompt';
      }
    }
  }

  return {
    supported: caps.supportsDirectoryPicker,
    folderName,
    permissionState,
    autoBackupEnabled: autoStr === 'true',
    lastBackupAt: lastAt,
    lastBackupFile: lastFile,
    lastStatus:
      lastStatus === 'SUCCESS' ? 'SUCCESS' : lastStatus === 'FAILED' ? 'FAILED' : 'IDLE',
    lastError: lastErr || null,
  };
}

export async function selectPcBackupFolder(): Promise<{
  ok: boolean;
  cancelled?: boolean;
  folderName?: string;
  error?: string;
}> {
  const caps = getPlatformCapabilities();
  if (!caps.supportsDirectoryPicker) {
    return {
      ok: false,
      error: 'Trình duyệt hiện tại không hỗ trợ chọn thư mục ổ cứng (File System Access API). Hãy dùng nút Tải File Backup ZIP.',
    };
  }
  try {
    const picker = (
      window as unknown as {
        showDirectoryPicker: (opts?: {
          id?: string;
          mode?: 'read' | 'readwrite';
        }) => Promise<DirectoryHandleCompat>;
      }
    ).showDirectoryPicker;

    const handle = await picker({ id: 'ride-report-pc-backup', mode: 'readwrite' });
    await saveDirectoryHandle(handle);
    return { ok: true, folderName: handle.name };
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, cancelled: true };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể chọn thư mục sao lưu trên máy tính.',
    };
  }
}

export async function disconnectPcBackupFolder(): Promise<void> {
  await clearDirectoryHandle();
  await setAppSetting(SETTING_AUTO_BACKUP, 'false');
}

export async function setPcAutoBackupEnabled(enabled: boolean): Promise<void> {
  await setAppSetting(SETTING_AUTO_BACKUP, enabled ? 'true' : 'false');
}

export async function requestPcFolderWritePermission(): Promise<boolean> {
  const handle = await loadDirectoryHandle();
  if (!handle) return false;
  if (!handle.requestPermission) return true;
  const state = await handle.requestPermission({ mode: 'readwrite' });
  return state === 'granted';
}

/**
 * Writes a brand-new, timestamped, non-overwriting ZIP v3 backup directly to the chosen PC folder.
 * Falls back cleanly to downloadable ZIP file if File System Access API is unsupported.
 */
export async function runPcDiskBackup(opts?: {
  interactive?: boolean;
  fallbackDownload?: boolean;
}): Promise<{
  saved: boolean;
  fileName: string;
  sizeBytes: number;
  method: 'directory' | 'download';
  message: string;
}> {
  const interactive = opts?.interactive ?? true;
  const fileName = buildTimestampedPcBackupName();

  try {
    const built = await buildPortableV3BackupZipBytes();
    const caps = getPlatformCapabilities();

    if (caps.supportsDirectoryPicker) {
      const handle = await loadDirectoryHandle();
      if (handle) {
        let perm: PermissionStateCompat = handle.queryPermission
          ? await handle.queryPermission({ mode: 'readwrite' })
          : 'granted';

        if (perm !== 'granted' && interactive && handle.requestPermission) {
          perm = await handle.requestPermission({ mode: 'readwrite' });
        }

        if (perm === 'granted') {
          const fileHandle = await handle.getFileHandle(fileName, { create: true });
          const writable = await fileHandle.createWritable();
          try {
            const arrayBuf = built.bytes.buffer.slice(
              built.bytes.byteOffset,
              built.bytes.byteOffset + built.bytes.byteLength
            ) as ArrayBuffer;
            await writable.write(new Blob([arrayBuf], { type: 'application/zip' }));
          } finally {
            await writable.close();
          }

          const nowIso = new Date().toISOString();
          await Promise.all([
            setAppSetting(SETTING_LAST_BACKUP_AT, nowIso),
            setAppSetting(SETTING_LAST_BACKUP_FILE, `${handle.name}/${fileName}`),
            setAppSetting(SETTING_LAST_BACKUP_STATUS, 'SUCCESS'),
            setAppSetting(SETTING_LAST_BACKUP_ERROR, ''),
          ]);

          await recordBackupHistory({
            id: `bkp-pc-${Date.now()}`,
            provider: 'LOCAL_ZIP',
            fileName: `${handle.name}/${fileName}`,
            backupVersion: '3.0-android-sqlite',
            reportsCount: built.stats.reportsCount,
            findingsCount: built.stats.findingsCount,
            photosCount: built.stats.photosCount,
            unclassifiedPhotosCount: built.stats.unclassifiedPhotosCount,
            sizeBytes: built.bytes.byteLength,
            sha256: built.sha256,
            status: 'SUCCESS',
            createdAt: Date.now(),
          });

          return {
            saved: true,
            fileName: `${handle.name}/${fileName}`,
            sizeBytes: built.bytes.byteLength,
            method: 'directory',
            message: `Đã lưu bản sao lưu vào ổ cứng: ${handle.name}/${fileName} (${built.stats.reportsCount} báo cáo, ${built.stats.findingsCount} lỗi, ${built.stats.photosCount} ảnh).`,
          };
        }

        if (!interactive) {
          throw new Error('Trình duyệt cần cấp lại quyền ghi thư mục ổ cứng sau khi mở lại.');
        }
      }
    }

    if (opts?.fallbackDownload === false) {
      throw new Error('Chưa chọn thư mục sao lưu trên ổ cứng hoặc chưa được cấp quyền ghi.');
    }

    // Fallback: timestamped ZIP download
    const arrayBuf = built.bytes.buffer.slice(
      built.bytes.byteOffset,
      built.bytes.byteOffset + built.bytes.byteLength
    ) as ArrayBuffer;
    saveAs(new Blob([arrayBuf], { type: 'application/zip' }), fileName);

    const nowIso = new Date().toISOString();
    await Promise.all([
      setAppSetting(SETTING_LAST_BACKUP_AT, nowIso),
      setAppSetting(SETTING_LAST_BACKUP_FILE, fileName),
      setAppSetting(SETTING_LAST_BACKUP_STATUS, 'SUCCESS'),
      setAppSetting(SETTING_LAST_BACKUP_ERROR, ''),
    ]);

    return {
      saved: true,
      fileName,
      sizeBytes: built.bytes.byteLength,
      method: 'download',
      message: `Đã tải xuống bản sao lưu ${fileName}. Hãy di chuyển vào thư mục an toàn trên ổ cứng (D:\\ hoặc OneDrive).`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Sao lưu ổ cứng thất bại.';
    await Promise.all([
      setAppSetting(SETTING_LAST_BACKUP_STATUS, 'FAILED'),
      setAppSetting(SETTING_LAST_BACKUP_ERROR, msg),
    ]).catch(() => {});
    return {
      saved: false,
      fileName,
      sizeBytes: 0,
      method: 'directory',
      message: msg,
    };
  }
}

/**
 * Lists all versioned Ride Report backup files inside the user's linked PC folder (newest first).
 */
export async function listPcFolderBackups(): Promise<PcBackupVersionItem[]> {
  const handle = await loadDirectoryHandle();
  if (!handle) return [];
  try {
    const perm = handle.queryPermission
      ? await handle.queryPermission({ mode: 'read' })
      : 'granted';
    if (perm !== 'granted') return [];

    const items: PcBackupVersionItem[] = [];
    for await (const entry of handle.values()) {
      if (
        entry.kind === 'file' &&
        (entry.name.endsWith('.zip') || entry.name.endsWith('.json')) &&
        /RideReport|Backup|Master_Data/i.test(entry.name)
      ) {
        const file = await entry.getFile();
        items.push({
          name: entry.name,
          sizeBytes: file.size,
          lastModified: file.lastModified,
        });
      }
    }
    return items.sort((a, b) => b.lastModified - a.lastModified);
  } catch {
    return [];
  }
}

/**
 * Step 1: Inspect a backup file inside the PC folder WITHOUT touching live IndexedDB.
 */
export async function inspectPcFolderBackupFile(fileName: string): Promise<{
  preview: BackupInspectionPreview;
  bytes: Uint8Array;
}> {
  const handle = await loadDirectoryHandle();
  if (!handle) throw new Error('Chưa liên kết thư mục sao lưu PC.');
  const fileHandle = await handle.getFileHandle(fileName);
  const file = await fileHandle.getFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const preview = await inspectBackupBytes(bytes, fileName);
  return { preview, bytes };
}

/**
 * Step 2: Restore after explicit user confirmation and verify restored counts.
 */
export async function restorePcBackupBytes(
  bytes: Uint8Array,
  fileName: string,
  mode: 'MERGE' | 'REPLACE'
): Promise<MigrationReport> {
  const res = await restoreOrMigrateFromBytes(bytes, fileName, mode);
  if (res.success && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
  }
  return res;
}

// Debounced silent PC auto-backup trigger (only runs when user explicitly enabled auto-backup AND browser permission is granted)
let pcAutoBackupTimer: number | null = null;
export function schedulePcAutoBackupIfEnabled(): void {
  const caps = getPlatformCapabilities();
  if (!caps.supportsDirectoryPicker) return;
  if (pcAutoBackupTimer !== null) {
    window.clearTimeout(pcAutoBackupTimer);
  }
  pcAutoBackupTimer = window.setTimeout(async () => {
    pcAutoBackupTimer = null;
    try {
      const status = await getPcBackupStatus();
      if (!status.autoBackupEnabled || !status.folderName || status.permissionState !== 'granted') {
        return;
      }
      await runPcDiskBackup({ interactive: false, fallbackDownload: false });
      window.dispatchEvent(new CustomEvent('rrn_pc_backup_updated'));
    } catch {
      // Errors are recorded in SETTING_LAST_BACKUP_STATUS by runPcDiskBackup
    }
  }, 4000);
}

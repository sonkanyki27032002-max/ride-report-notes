import { isNativeAndroid } from '../native/plugins';
import { restoreOrMigrateFromBytes } from './backupService';
import type { MigrationReport } from '../types/models';

export interface LegacyDbDiscovery {
  dbName: string;
  reportsCount: number;
  areasCount: number;
  findingsCount: number;
  hasProfile: boolean;
  reportTitles: string[];
}

const KNOWN_LEGACY_DBS = [
  'SunGroupRideReportDB',
  'RideReportNotes_android',
  'RideReportNotes_ios',
] as const;

function readAllFromStore(db: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve([]);
      return;
    }
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * Safely opens an existing IndexedDB in READ-ONLY mode WITHOUT creating a new empty DB
 * if it does not already exist.
 */
async function inspectSingleLegacyDb(dbName: string): Promise<{
  discovery: LegacyDbDiscovery;
  payload: Record<string, unknown>;
} | null> {
  if (typeof indexedDB === 'undefined') return null;

  // Prefer indexedDB.databases() when supported so we NEVER accidentally create an empty legacy DB
  if (typeof indexedDB.databases === 'function') {
    try {
      const dbs = await indexedDB.databases();
      const exists = dbs.some((d) => d.name === dbName);
      if (!exists) return null;
    } catch {
      // fall through carefully
    }
  } else {
    // Without indexedDB.databases(), avoid opening unknown DBs that would auto-create them
    return null;
  }

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName);
      req.onerror = () => resolve(null);
      req.onupgradeneeded = () => {
        // DB didn't actually have stores — abort immediately so we never create or modify anything
        req.transaction?.abort();
        resolve(null);
      };
      req.onsuccess = async () => {
        const db = req.result;
        try {
          const [reports, areas, findings, profiles] = await Promise.all([
            readAllFromStore(db, 'reports'),
            readAllFromStore(db, 'areas'),
            readAllFromStore(db, 'findings'),
            readAllFromStore(db, 'userProfile'),
          ]);
          db.close();

          if (reports.length === 0 && findings.length === 0 && areas.length === 0) {
            resolve(null);
            return;
          }

          const reportList = reports as Array<{ title?: string }>;
          const profileObj = (
            profiles as Array<{ key?: string; value?: unknown; data?: unknown }>
          ).find((p) => p?.key === 'current');

          const discovery: LegacyDbDiscovery = {
            dbName,
            reportsCount: reports.length,
            areasCount: areas.length,
            findingsCount: findings.length,
            hasProfile: Boolean(profileObj?.value || profileObj?.data),
            reportTitles: reportList.map((r) => String(r.title || 'Untitled')).slice(0, 6),
          };
          const payload = {
            version: '2.0-legacy-browser-recovery',
            sourceDb: dbName,
            exportedAt: new Date().toISOString(),
            profile: profileObj?.value || profileObj?.data || null,
            reports,
            areas,
            findings,
          };
          resolve({ discovery, payload });
        } catch {
          try {
            db.close();
          } catch {
            // ignore
          }
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

/**
 * Scans browser IndexedDB strictly READ-ONLY for data created by earlier Web versions
 * (e.g. SunGroupRideReportDB). Never modifies or deletes legacy databases.
 */
export async function scanLegacyBrowserDatabases(): Promise<LegacyDbDiscovery[]> {
  if (isNativeAndroid()) return [];
  const results: LegacyDbDiscovery[] = [];
  for (const name of KNOWN_LEGACY_DBS) {
    const found = await inspectSingleLegacyDb(name);
    if (found) results.push(found.discovery);
  }
  return results;
}

/**
 * Non-destructively exports a legacy browser DB to a downloadable JSON backup file
 * so the user gets a permanent hard-drive copy BEFORE any restore/merge.
 */
export async function exportLegacyBrowserDbJson(dbName: string): Promise<{
  ok: boolean;
  fileName?: string;
  message: string;
}> {
  const found = await inspectSingleLegacyDb(dbName);
  if (!found) {
    return { ok: false, message: `Không tìm thấy dữ liệu trong ${dbName}.` };
  }
  const json = JSON.stringify(found.payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `RideReport_LegacyRecovery_${dbName}_${ts}.json`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  return {
    ok: true,
    fileName,
    message: `Đã xuất bản sao dữ liệu cũ (${found.discovery.reportsCount} báo cáo, ${found.discovery.findingsCount} lỗi) ra file ${fileName}.`,
  };
}

/**
 * Safely recovers legacy browser DB records into v2.2+ DB using strict MERGE mode
 * (never deletes legacy DB, never overwrites existing current records).
 */
export async function recoverLegacyBrowserDbMerge(dbName: string): Promise<MigrationReport> {
  const found = await inspectSingleLegacyDb(dbName);
  if (!found) {
    return {
      success: false,
      error: `Không tìm thấy dữ liệu trong cơ sở dữ liệu cũ ${dbName}.`,
      sourceFileName: dbName,
      mode: 'MERGE',
      reportsImported: 0,
      reportsSkippedDuplicate: 0,
      areasImported: 0,
      areasRemapped: 0,
      findingsImported: 0,
      findingsSkippedDuplicate: 0,
      photosExtractedToStorage: 0,
      unclassifiedPhotosImported: 0,
      warnings: [],
    };
  }
  const bytes = new TextEncoder().encode(JSON.stringify(found.payload));
  const res = await restoreOrMigrateFromBytes(bytes, `${dbName}.json`, 'MERGE');
  if (res.success && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
  }
  return res;
}

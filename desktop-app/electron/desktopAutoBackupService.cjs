/**
 * Ride Report Notes Windows Desktop — Google Drive Auto Backup Orchestrator
 *
 * Guarantees:
 *   1. Change detection via SHA-256 content fingerprint (ZERO duplicate backups when unchanged)
 *   2. 2-minute debounce after last change + 5-minute periodic safety check while running
 *   3. Full backup: SQLite DB snapshot + Reports + Findings + Original/Annotated/Unclassified Photos + Config
 *   4. NEVER uploads unsaved drafts; NEVER deletes local data; NEVER overwrites prior or other-device backups
 *   5. Multi-version device-scoped timestamped ZIPs: RideReportNotes_PC_<deviceId>_YYYYMMDD_HHmmss.zip
 *   6. Post-upload integrity verification (Drive size + MD5 checksum checked against local bytes!)
 *   7. Offline queue: persists Pending Backup in SQLite, retries automatically when Internet returns
 *   8. Token expiry: auto-refreshes via DPAPI Refresh Token; falls back to "Cần đăng nhập Google" without losing pending flag
 *   9. NEVER auto-restores from Drive
 *  10. Exposes all 6 clear Vietnamese statuses to Renderer UI
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

const STATUS_LABELS = {
  saved_local: 'Đã lưu trên máy',
  backing_up: 'Đang sao lưu Drive',
  backed_up: 'Đã sao lưu Drive',
  waiting_network: 'Chờ kết nối',
  failed: 'Sao lưu thất bại',
  needs_reauth: 'Cần đăng nhập Google',
};

function formatTimestampCompact(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function getSafeDeviceTag(sqliteStore) {
  let id = sqliteStore?.getSetting?.('desktop_device_tag') || '';
  if (!id) {
    const host = String(os.hostname() || 'WIN')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 8);
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    id = `${host || 'WIN'}_${rand}`;
    sqliteStore?.setSetting?.('desktop_device_tag', id)?.catch?.(() => {});
  }
  return id;
}

class DesktopAutoBackupService {
  constructor({
    sqliteStore,
    oauthService,
    requestBackupArchive,
    onStateChange,
    fetchImpl = globalThis.fetch,
    isOnlineFn = () => true,
    driveApiBase = DRIVE_API,
    driveUploadApiBase = DRIVE_UPLOAD_API,
    debounceMs = 2 * 60 * 1000, // 2 minutes
    pollIntervalMs = 5 * 60 * 1000, // 5 minutes
    logger = console,
  }) {
    this.sqliteStore = sqliteStore;
    this.oauthService = oauthService;
    this.requestBackupArchive = requestBackupArchive;
    this.onStateChange = onStateChange || (() => {});
    this.fetchImpl = fetchImpl;
    this.isOnlineFn = isOnlineFn;
    this.driveApiBase = driveApiBase;
    this.driveUploadApiBase = driveUploadApiBase;
    this.debounceMs = debounceMs;
    this.pollIntervalMs = pollIntervalMs;
    this.logger = logger;

    this.deviceTag = getSafeDeviceTag(sqliteStore);
    this.debounceTimer = null;
    this.pollTimer = null;
    this.runningBackupPromise = null;

    this.state = {
      enabled: sqliteStore?.getSetting?.('drive_auto_backup_enabled') === 'true',
      status: 'saved_local',
      statusLabel: STATUS_LABELS.saved_local,
      pendingBackup: sqliteStore?.getSetting?.('drive_auto_backup_pending') === 'true',
      lastDataChangedAt: Number(sqliteStore?.getSetting?.('drive_auto_backup_last_change') || 0) || null,
      lastBackupAt: sqliteStore?.getSetting?.('drive_auto_backup_last_at') || null,
      lastBackupFileName: sqliteStore?.getSetting?.('drive_auto_backup_last_file') || null,
      lastBackupSha256: sqliteStore?.getSetting?.('drive_auto_backup_last_sha256') || null,
      lastBackedUpFingerprint: sqliteStore?.getSetting?.('drive_auto_backup_fingerprint') || '',
      latestFingerprint: sqliteStore?.getSetting?.('drive_auto_backup_latest_fp') || '',
      lastError: null,
      deviceTag: this.deviceTag,
    };
  }

  getState() {
    return { ...this.state };
  }

  emitState(patch = {}) {
    this.state = { ...this.state, ...patch };
    if (patch.status && STATUS_LABELS[patch.status]) {
      this.state.statusLabel = STATUS_LABELS[patch.status];
    }
    try {
      this.onStateChange(this.getState());
    } catch {
      // ignore listener errors
    }
  }

  async persistFlags() {
    if (!this.sqliteStore?.setSetting) return;
    await this.sqliteStore.setSetting('drive_auto_backup_enabled', this.state.enabled ? 'true' : 'false');
    await this.sqliteStore.setSetting('drive_auto_backup_pending', this.state.pendingBackup ? 'true' : 'false');
    if (this.state.lastDataChangedAt) {
      await this.sqliteStore.setSetting('drive_auto_backup_last_change', String(this.state.lastDataChangedAt));
    }
    if (this.state.lastBackupAt) {
      await this.sqliteStore.setSetting('drive_auto_backup_last_at', this.state.lastBackupAt);
    }
    if (this.state.lastBackupFileName) {
      await this.sqliteStore.setSetting('drive_auto_backup_last_file', this.state.lastBackupFileName);
    }
    if (this.state.lastBackupSha256) {
      await this.sqliteStore.setSetting('drive_auto_backup_last_sha256', this.state.lastBackupSha256);
    }
    await this.sqliteStore.setSetting('drive_auto_backup_fingerprint', this.state.lastBackedUpFingerprint || '');
    await this.sqliteStore.setSetting('drive_auto_backup_latest_fp', this.state.latestFingerprint || '');
  }

  startScheduler() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      this.runPeriodicCheck().catch(() => {});
    }, this.pollIntervalMs);
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  stopScheduler() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async setEnabled(enabled) {
    const next = Boolean(enabled);
    this.emitState({ enabled: next, lastError: null });
    await this.persistFlags();
    if (next && this.state.pendingBackup) {
      this.scheduleDebouncedBackup(1500);
    }
    return this.getState();
  }

  /**
   * Called whenever saved business data changes (report/area/finding/photo).
   * Never triggered by unsaved typing drafts!
   */
  async notifyDataChanged({ fingerprint } = {}) {
    const nextFp = String(fingerprint || `ts-${Date.now()}`);
    if (nextFp && nextFp === this.state.lastBackedUpFingerprint && !this.state.pendingBackup) {
      return this.getState();
    }

    const now = Date.now();
    this.emitState({
      status: 'saved_local',
      pendingBackup: true,
      lastDataChangedAt: now,
      latestFingerprint: nextFp,
      lastError: null,
    });
    await this.persistFlags();

    if (this.state.enabled) {
      this.scheduleDebouncedBackup(this.debounceMs);
    }
    return this.getState();
  }

  scheduleDebouncedBackup(delayMs) {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.runBackup({ manual: false }).catch(() => {});
    }, delayMs);
    if (typeof this.debounceTimer.unref === 'function') {
      this.debounceTimer.unref();
    }
  }

  async notifyNetworkOnline() {
    if (this.state.enabled && this.state.pendingBackup) {
      return this.runBackup({ manual: false });
    }
    return this.getState();
  }

  async runPeriodicCheck() {
    if (!this.state.enabled) return this.getState();
    if (!this.state.pendingBackup) return this.getState();
    // Respect 2-minute quiet period since last edit
    if (
      this.state.lastDataChangedAt &&
      Date.now() - this.state.lastDataChangedAt < this.debounceMs
    ) {
      return this.getState();
    }
    return this.runBackup({ manual: false });
  }

  async authorizedDriveFetch(url, init = {}, retryOn401 = true) {
    const token = await this.oauthService.getValidAccessToken({ forceRefresh: false });
    const headers = { ...(init.headers || {}), Authorization: `Bearer ${token}` };
    const res = await this.fetchImpl(url, { ...init, headers });
    if (res.status === 401 && retryOn401) {
      const fresh = await this.oauthService.getValidAccessToken({ forceRefresh: true });
      const retryHeaders = { ...(init.headers || {}), Authorization: `Bearer ${fresh}` };
      return this.fetchImpl(url, { ...init, headers: retryHeaders });
    }
    return res;
  }

  async findOrCreateFolder(name, parentId = null) {
    const safeName = name.replace(/'/g, "\\'");
    const parentClause = parentId ? ` and '${parentId}' in parents` : " and 'root' in parents";
    const q = `mimeType='application/vnd.google-apps.folder' and name='${safeName}' and trashed=false${parentClause}`;
    const listRes = await this.authorizedDriveFetch(
      `${this.driveApiBase}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`
    );
    if (!listRes.ok) {
      const txt = await listRes.text().catch(() => '');
      throw Object.assign(new Error(`Google Drive API lỗi (${listRes.status}): ${txt.slice(0, 180)}`), {
        httpStatus: listRes.status,
      });
    }
    const listJson = await listRes.json();
    if (Array.isArray(listJson.files) && listJson.files.length > 0) {
      return listJson.files[0].id;
    }

    const createRes = await this.authorizedDriveFetch(`${this.driveApiBase}/files?fields=id,name`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    });
    if (!createRes.ok) {
      const txt = await createRes.text().catch(() => '');
      throw Object.assign(new Error(`Không tạo được thư mục Drive (${createRes.status}): ${txt.slice(0, 160)}`), {
        httpStatus: createRes.status,
      });
    }
    const created = await createRes.json();
    return created.id;
  }

  async uploadMultipartZip({ folderId, fileName, zipBuffer }) {
    const boundary = `rrn_desktop_backup_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const metadata = JSON.stringify({
      name: fileName,
      parents: [folderId],
      mimeType: 'application/zip',
    });

    const head = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: application/zip\r\n\r\n`,
      'utf8'
    );
    const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([head, zipBuffer, tail]);

    const res = await this.authorizedDriveFetch(
      `${this.driveUploadApiBase}/files?uploadType=multipart&fields=id,name,size,md5Checksum,modifiedTime`,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
          'Content-Length': String(body.length),
        },
        body,
      }
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw Object.assign(new Error(`Tải lên Google Drive thất bại (${res.status}): ${txt.slice(0, 180)}`), {
        httpStatus: res.status,
      });
    }
    return res.json();
  }

  /**
   * Executes a verified, non-overwrite, device-scoped Google Drive backup.
   */
  async runBackup({ manual = false } = {}) {
    if (this.runningBackupPromise) return this.runningBackupPromise;

    this.runningBackupPromise = (async () => {
      if (!manual && !this.state.enabled) {
        return { skipped: true, reason: 'disabled', state: this.getState() };
      }

      // Check network first — if offline, mark Pending Backup & "Chờ kết nối" cleanly
      const online = await Promise.resolve(this.isOnlineFn());
      if (!online) {
        this.emitState({
          status: 'waiting_network',
          pendingBackup: true,
          lastError: 'Không có Internet. Dữ liệu vẫn an toàn trên máy và sẽ tự sao lưu khi có mạng.',
        });
        await this.persistFlags();
        return { ok: false, offline: true, state: this.getState() };
      }

      // Check Google OAuth session
      const authStatus = await this.oauthService.getAuthStatus(true);
      if (!authStatus.isConnected) {
        this.emitState({
          status: 'needs_reauth',
          pendingBackup: true,
          lastError: 'Phiên Google Drive chưa đăng nhập hoặc đã hết hạn. Vui lòng đăng nhập lại.',
        });
        await this.persistFlags();
        return { ok: false, needsReauth: true, state: this.getState() };
      }

      // Verify SQLite integrity before reading
      if (this.sqliteStore?.verifyIntegrity) {
        const health = this.sqliteStore.verifyIntegrity();
        if (!health.ok) {
          throw new Error(`SQLite không toàn vẹn (${health.message}). Đã hủy sao lưu để tránh upload file lỗi.`);
        }
      }

      // Request complete V3 backup archive (saved data only — never unsaved drafts)
      const archive = await this.requestBackupArchive();
      if (!archive || !archive.zipBuffer || archive.zipBuffer.length === 0) {
        throw new Error('Không thể tạo gói sao lưu dữ liệu (archive rỗng).');
      }

      const contentFingerprint =
        archive.fingerprint ||
        crypto.createHash('sha256').update(archive.zipBuffer).digest('hex');

      // Skip automatic backup if data has NOT changed since last verified Drive backup
      if (!manual && contentFingerprint === this.state.lastBackedUpFingerprint) {
        this.emitState({
          status: this.state.lastBackupAt ? 'backed_up' : 'saved_local',
          pendingBackup: false,
          lastError: null,
        });
        await this.persistFlags();
        return { ok: true, skipped: true, reason: 'unchanged', state: this.getState() };
      }

      this.emitState({ status: 'backing_up', lastError: null });

      const localMd5 = crypto.createHash('md5').update(archive.zipBuffer).digest('hex');
      const localSha256 = crypto.createHash('sha256').update(archive.zipBuffer).digest('hex');
      const fileName = `RideReportNotes_PC_${this.deviceTag}_${formatTimestampCompact()}.zip`;

      const rootFolderId = await this.findOrCreateFolder('Ride Inspection Notes', null);
      const backupsFolderId = await this.findOrCreateFolder('Backups', rootFolderId);
      const uploaded = await this.uploadMultipartZip({
        folderId: backupsFolderId,
        fileName,
        zipBuffer: archive.zipBuffer,
      });

      // Post-upload integrity verification (size + MD5 checksum!)
      const remoteSize = Number(uploaded.size || 0);
      if (!uploaded.id || remoteSize !== archive.zipBuffer.length) {
        throw new Error(
          `Kiểm tra toàn vẹn sau upload thất bại: kích thước Drive (${remoteSize}) ≠ cục bộ (${archive.zipBuffer.length}).`
        );
      }
      if (uploaded.md5Checksum && uploaded.md5Checksum.toLowerCase() !== localMd5.toLowerCase()) {
        throw new Error(
          `Kiểm tra toàn vẹn MD5 thất bại trên Google Drive (${uploaded.md5Checksum} ≠ ${localMd5}).`
        );
      }

      const nowIso = new Date().toISOString();
      this.emitState({
        status: 'backed_up',
        pendingBackup: false,
        lastBackupAt: nowIso,
        lastBackupFileName: uploaded.name || fileName,
        lastBackupSha256: localSha256,
        lastBackedUpFingerprint: contentFingerprint,
        latestFingerprint: contentFingerprint,
        lastError: null,
      });
      await this.persistFlags();

      return {
        ok: true,
        fileId: uploaded.id,
        fileName: uploaded.name || fileName,
        sizeBytes: archive.zipBuffer.length,
        sha256: localSha256,
        md5: localMd5,
        state: this.getState(),
      };
    })()
      .catch(async (err) => {
        const msg = err instanceof Error ? err.message : String(err || 'Sao lưu Drive thất bại.');
        const isAuthErr =
          err?.httpStatus === 401 ||
          /đăng nhập|hết hạn|invalid_grant|refresh token/i.test(msg);
        const isNetErr =
          /enotfound|etimedout|econnrefused|network|fetch failed|internet|offline/i.test(msg.toLowerCase());

        const nextStatus = isAuthErr
          ? 'needs_reauth'
          : isNetErr
          ? 'waiting_network'
          : 'failed';

        this.emitState({
          status: nextStatus,
          pendingBackup: true, // NEVER lose pending backup on failure!
          lastError: msg,
        });
        await this.persistFlags();
        return { ok: false, error: msg, state: this.getState() };
      })
      .finally(() => {
        this.runningBackupPromise = null;
      });

    return this.runningBackupPromise;
  }
}

module.exports = {
  DesktopAutoBackupService,
  STATUS_LABELS,
};

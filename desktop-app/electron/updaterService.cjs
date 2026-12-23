const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const EMBEDDED_TOKEN_PATTERN = /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,})\b/;

function loadUpdateConfig(configPath) {
  const raw = fs.readFileSync(configPath, 'utf8');
  if (EMBEDDED_TOKEN_PATTERN.test(raw)) {
    throw new Error('SECURITY VIOLATION: Phát hiện GitHub Access Token trong update-config.json! Không được nhúng token vào ứng dụng.');
  }
  const cfg = JSON.parse(raw);
  const owner = String(cfg.owner || '').trim();
  const repo = String(cfg.repo || '').trim();
  const visibility = cfg.repositoryVisibility === 'private' ? 'private' : 'public';
  const privateFeedUrl = String(cfg.privateFeedUrl || '').trim();
  const checkIntervalHours = Math.max(1, Number(cfg.checkIntervalHours || 6));

  return {
    provider: cfg.provider || 'github',
    owner,
    repo,
    repositoryVisibility: visibility,
    privateFeedUrl,
    checkIntervalHours,
    allowPrerelease: false, // Hard-enforced: official releases only
    allowDowngrade: false, // Hard-enforced: never downgrade
  };
}

function formatReleaseNotes(notes) {
  if (!notes) return 'Cải thiện hiệu năng, sửa lỗi và nâng cao độ ổn định.';
  if (typeof notes === 'string') {
    return notes.replace(/<[^>]+>/g, '').trim() || 'Bản cập nhật chính thức từ GitHub Releases.';
  }
  if (Array.isArray(notes)) {
    return notes
      .map((item) => `v${item.version || ''}: ${String(item.note || '').replace(/<[^>]+>/g, '').trim()}`)
      .join('\n\n');
  }
  return String(notes);
}

function translateUpdateError(err) {
  const msg = err instanceof Error ? err.message : String(err || 'Lỗi cập nhật không xác định.');
  const lower = msg.toLowerCase();
  if (
    lower.includes('err_internet_disconnected') ||
    lower.includes('err_connection_refused') ||
    lower.includes('err_name_not_resolved') ||
    lower.includes('err_network_changed') ||
    lower.includes('err_connection_reset') ||
    lower.includes('err_timed_out') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('network') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused')
  ) {
    return 'Không có kết nối Internet hoặc không thể kết nối tới máy chủ phát hành GitHub. Dữ liệu của bạn vẫn an toàn 100%, hãy kiểm tra mạng và bấm Thử lại.';
  }
  if (lower.includes('not signed by the application owner') || lower.includes('is not digitally signed')) {
    return 'Bản đang cài trên máy bật kiểm tra chữ ký Authenticode (publisherName) trong khi bộ cài chưa ký chứng chỉ thương mại. Hãy cài đè 1 lần bằng bộ cài v2.5.2 mới nhất — từ v2.5.2 trở đi Auto Update 1-click sẽ hoạt động mượt mà (xác minh SHA-512).';
  }
  if (lower.includes('sha512') || lower.includes('checksum') || lower.includes('integrity')) {
    return 'Gói cập nhật không vượt qua bước kiểm tra toàn vẹn SHA-512 (file bị lỗi hoặc bị thay đổi khi tải). Đã hủy cài đặt để bảo vệ ứng dụng.';
  }
  if (lower.includes('404') || lower.includes('cannot find latest.yml')) {
    return 'Chưa tìm thấy bản phát hành chính thức (latest.yml) trên GitHub Releases hoặc Repository đang ở chế độ Private. Kiểm tra cấu hình Repository/Release.';
  }
  if (lower.includes('403') || lower.includes('401') || lower.includes('rate limit')) {
    return 'GitHub từ chối truy cập (401/403 hoặc vượt giới hạn). Nếu Repository là Private, cần cấu hình Update Relay Server (privateFeedUrl) thay vì nhúng token.';
  }
  return msg;
}

/**
 * Validates that candidate release is strictly newer than currentVersion,
 * has valid SHA-512 integrity metadata, and originates from official release files.
 */
function validateCandidateRelease(currentVersion, info) {
  if (!info || !info.version) {
    return { valid: false, reason: 'Thiếu thông tin phiên bản từ nguồn phát hành.' };
  }
  const cleanCurrent = semver.valid(semver.coerce(currentVersion));
  const cleanTarget = semver.valid(semver.coerce(info.version));
  if (!cleanCurrent || !cleanTarget) {
    return { valid: false, reason: `Định dạng phiên bản không hợp lệ (${info.version}).` };
  }
  if (semver.prerelease(info.version)) {
    return {
      valid: false,
      reason: `Bỏ qua bản thử nghiệm (${info.version}). Ứng dụng chỉ nhận bản phát hành chính thức.`,
    };
  }
  if (!semver.gt(cleanTarget, cleanCurrent)) {
    return {
      valid: false,
      isUpToDate: true,
      reason: semver.lt(cleanTarget, cleanCurrent)
        ? `Chặn hạ cấp phiên bản (${cleanTarget} < ${cleanCurrent}).`
        : `Bạn đang dùng phiên bản mới nhất (v${cleanCurrent}).`,
    };
  }

  const files = Array.isArray(info.files) ? info.files : [];
  if (files.length === 0) {
    return { valid: false, reason: 'Bản phát hành thiếu danh sách tệp cài đặt (files).' };
  }
  for (const f of files) {
    const urlStr = String(f.url || '');
    if (urlStr.includes('..') || urlStr.includes('\\')) {
      return { valid: false, reason: `Tên tệp cập nhật không an toàn: ${urlStr}` };
    }
    if (!f.sha512 || String(f.sha512).length < 40) {
      return { valid: false, reason: `Tệp ${urlStr} thiếu mã kiểm tra toàn vẹn SHA-512.` };
    }
  }
  return { valid: true, targetVersion: cleanTarget };
}

class DesktopAutoUpdaterService {
  constructor({
    currentVersion,
    configPath,
    autoUpdater,
    sqliteStore,
    onStateChange,
    requestRendererFlush,
    fetchImpl,
    logger,
    overrideFeedUrl,
  }) {
    this.currentVersion = currentVersion;
    this.config = loadUpdateConfig(configPath);
    this.autoUpdater = autoUpdater;
    this.sqliteStore = sqliteStore;
    this.onStateChange = onStateChange || (() => {});
    this.requestRendererFlush = requestRendererFlush || (async () => ({ flushed: true }));
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.logger = logger || console;
    this.overrideFeedUrl = overrideFeedUrl || null;

    this.periodicTimer = null;
    this.startupTimer = null;
    this.isBusy = false;
    this.oneClickInstallPending = false;

    this.state = {
      status: 'idle', // idle | checking | available | up-to-date | downloading | preparing | ready-to-restart | installing | error
      currentVersion,
      latestVersion: null,
      availableVersion: null,
      releaseName: null,
      releaseNotes: null,
      releaseDate: null,
      downloadPercent: 0,
      bytesPerSecond: 0,
      transferredBytes: 0,
      totalBytes: 0,
      lastCheckedAt: null,
      prepStep: null,
      lastBackupPath: null,
      errorMessage: null,
      repository: {
        owner: this.config.owner,
        repo: this.config.repo,
        visibility: this.config.repositoryVisibility,
        configured:
          Boolean(this.overrideFeedUrl) ||
          (Boolean(this.config.owner) &&
            this.config.owner !== 'YOUR_GITHUB_USERNAME' &&
            Boolean(this.config.repo)),
        feedSource: this.overrideFeedUrl
          ? this.overrideFeedUrl
          : this.config.repositoryVisibility === 'private' && this.config.privateFeedUrl
          ? this.config.privateFeedUrl
          : `https://github.com/${this.config.owner}/${this.config.repo}/releases`,
      },
      repoProbeStatus: 'unknown', // unknown | public | private-or-missing | offline | custom-feed
    };

    this.configureAutoUpdater();
  }

  emitState(patch) {
    this.state = { ...this.state, ...patch };
    this.onStateChange(this.getState());
  }

  getState() {
    return { ...this.state };
  }

  configureAutoUpdater() {
    const au = this.autoUpdater;
    au.autoDownload = false;
    au.autoInstallOnAppQuit = false;
    au.allowPrerelease = false;
    au.allowDowngrade = false;
    au.fullChangelog = false;

    if (this.overrideFeedUrl) {
      au.setFeedURL({
        provider: 'generic',
        url: this.overrideFeedUrl,
      });
    } else if (this.config.repositoryVisibility === 'private') {
      if (this.config.privateFeedUrl) {
        au.setFeedURL({
          provider: 'generic',
          url: this.config.privateFeedUrl,
        });
      }
    } else if (this.state.repository.configured) {
      au.setFeedURL({
        provider: 'github',
        owner: this.config.owner,
        repo: this.config.repo,
        releaseType: 'release',
        vPrefixedTagName: true,
      });
    }

    au.removeAllListeners?.();

    au.on('checking-for-update', () => {
      this.emitState({
        status: 'checking',
        errorMessage: null,
        prepStep: null,
      });
    });

    au.on('update-available', (info) => {
      const check = validateCandidateRelease(this.currentVersion, info);
      if (!check.valid) {
        this.isBusy = false;
        this.emitState({
          status: check.isUpToDate ? 'up-to-date' : 'error',
          availableVersion: null,
          errorMessage: check.isUpToDate ? null : check.reason,
          lastCheckedAt: new Date().toISOString(),
        });
        return;
      }
      this.isBusy = false;
      this.emitState({
        status: 'available',
        latestVersion: check.targetVersion,
        availableVersion: check.targetVersion,
        releaseName: info.releaseName || `Ride Report Notes v${check.targetVersion}`,
        releaseNotes: formatReleaseNotes(info.releaseNotes),
        releaseDate: info.releaseDate || null,
        downloadPercent: 0,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString(),
      });
    });

    au.on('update-not-available', (info) => {
      this.isBusy = false;
      this.emitState({
        status: 'up-to-date',
        latestVersion: info?.version || this.currentVersion,
        availableVersion: null,
        releaseDate: info?.releaseDate || this.state.releaseDate || null,
        releaseNotes: info?.releaseNotes ? formatReleaseNotes(info.releaseNotes) : null,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString(),
      });
    });

    au.on('download-progress', (progress) => {
      this.emitState({
        status: 'downloading',
        downloadPercent: Math.round(Number(progress?.percent || 0)),
        bytesPerSecond: Number(progress?.bytesPerSecond || 0),
        transferredBytes: Number(progress?.transferred || 0),
        totalBytes: Number(progress?.total || 0),
      });
    });

    au.on('update-downloaded', async (info) => {
      this.emitState({
        status: 'preparing',
        downloadPercent: 100,
        prepStep: 'Đã xác minh SHA-512 gói cập nhật. Đang lưu dữ liệu và tạo backup an toàn...',
      });
      if (this.oneClickInstallPending) {
        await this.prepareAndInstallUpdate(info?.version || this.state.availableVersion || 'unknown');
      } else {
        this.isBusy = false;
        this.emitState({
          status: 'ready-to-restart',
          prepStep: 'Gói cập nhật đã tải xong và xác minh toàn vẹn.',
        });
      }
    });

    au.on('error', (err) => {
      this.isBusy = false;
      this.oneClickInstallPending = false;
      const friendly = translateUpdateError(err);
      this.logger.error('[DesktopAutoUpdater] error:', err);
      this.emitState({
        status: 'error',
        prepStep: null,
        errorMessage: friendly,
        lastCheckedAt: new Date().toISOString(),
      });
    });
  }

  /**
   * Read-only visibility check (NO embedded GitHub token!).
   */
  async checkRepositoryVisibility() {
    if (this.overrideFeedUrl) {
      this.emitState({ repoProbeStatus: 'custom-feed' });
      return { status: 'custom-feed', message: `Đang dùng máy chủ phát hành: ${this.overrideFeedUrl}` };
    }
    if (!this.state.repository.configured) {
      this.emitState({ repoProbeStatus: 'private-or-missing' });
      return {
        status: 'unconfigured',
        message: 'Chưa cấu hình owner/repo GitHub chính thức trong update-config.json.',
      };
    }
    try {
      const res = await this.fetchImpl(
        `https://api.github.com/repos/${encodeURIComponent(this.config.owner)}/${encodeURIComponent(
          this.config.repo
        )}`,
        { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RideReportNotes-Desktop' } }
      );
      if (res.ok) {
        const json = await res.json();
        const isPrivate = Boolean(json.private);
        this.emitState({ repoProbeStatus: isPrivate ? 'private-or-missing' : 'public' });
        return {
          status: isPrivate ? 'private' : 'public',
          message: isPrivate
            ? 'Repository đang ở chế độ Private — cần dùng Update Relay Server (privateFeedUrl).'
            : `Repository Public hợp lệ (${this.config.owner}/${this.config.repo}).`,
        };
      }
      if (res.status === 404 || res.status === 403) {
        this.emitState({ repoProbeStatus: 'private-or-missing' });
        return {
          status: 'private-or-missing',
          message:
            'Repository không công khai (Private) hoặc chưa tồn tại. Nếu Private, tuyệt đối không nhúng GitHub Token vào app — hãy triển khai private-update-proxy/worker.js.',
        };
      }
      return { status: 'unknown', message: `GitHub API trả về mã ${res.status}.` };
    } catch (err) {
      this.emitState({ repoProbeStatus: 'offline' });
      return { status: 'offline', message: translateUpdateError(err) };
    }
  }

  startAutomaticSchedule() {
    this.stopAutomaticSchedule();
    // 1. Check shortly after startup (5s delay so launch stays instant)
    this.startupTimer = setTimeout(() => {
      this.checkForUpdates({ silent: true }).catch(() => {});
    }, 5000);
    // 2. Periodic check every 6 hours
    const intervalMs = this.config.checkIntervalHours * 60 * 60 * 1000 || SIX_HOURS_MS;
    this.periodicTimer = setInterval(() => {
      this.checkForUpdates({ silent: true }).catch(() => {});
    }, intervalMs);
  }

  stopAutomaticSchedule() {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  async checkForUpdates({ silent = false } = {}) {
    if (this.isBusy) return this.getState();

    if (!this.overrideFeedUrl && !this.state.repository.configured) {
      if (!silent) {
        this.emitState({
          status: 'error',
          errorMessage:
            'Chưa cấu hình GitHub Repository (owner/repo) trong update-config.json. Hãy điền tên tài khoản GitHub của bạn trước khi kiểm tra cập nhật.',
          lastCheckedAt: new Date().toISOString(),
        });
      }
      return this.getState();
    }

    if (
      !this.overrideFeedUrl &&
      this.config.repositoryVisibility === 'private' &&
      !this.config.privateFeedUrl
    ) {
      if (!silent) {
        this.emitState({
          status: 'error',
          errorMessage:
            'Repository ở chế độ Private nhưng chưa cấu hình privateFeedUrl (Update Relay Server). Không được nhúng GitHub Access Token vào ứng dụng.',
          lastCheckedAt: new Date().toISOString(),
        });
      }
      return this.getState();
    }

    this.isBusy = true;
    this.emitState({ status: 'checking', errorMessage: null });

    try {
      await this.autoUpdater.checkForUpdates();
      return this.getState();
    } catch (err) {
      this.isBusy = false;
      const friendly = translateUpdateError(err);
      if (!silent) {
        this.emitState({
          status: 'error',
          errorMessage: friendly,
          lastCheckedAt: new Date().toISOString(),
        });
      } else {
        this.emitState({ status: 'idle', lastCheckedAt: new Date().toISOString() });
      }
      return this.getState();
    }
  }

  /**
   * One-Click Update trigger: downloads package -> verifies SHA-512 -> runs Pre-Update Safety Pipeline -> installs & restarts.
   */
  async startOneClickUpdate() {
    if (this.state.status === 'ready-to-restart' && this.state.availableVersion) {
      return this.prepareAndInstallUpdate(this.state.availableVersion);
    }
    if (this.state.status !== 'available' || !this.state.availableVersion) {
      throw new Error('Hiện không có bản cập nhật mới nào sẵn sàng để tải.');
    }
    if (!semver.gt(this.state.availableVersion, this.currentVersion)) {
      throw new Error('Chặn hạ cấp phiên bản không hợp lệ.');
    }

    this.isBusy = true;
    this.oneClickInstallPending = true;
    this.emitState({
      status: 'downloading',
      downloadPercent: 0,
      errorMessage: null,
      prepStep: 'Đang tải gói cập nhật từ nguồn phát hành chính thức...',
    });

    try {
      await this.autoUpdater.downloadUpdate();
      return this.getState();
    } catch (err) {
      this.isBusy = false;
      this.oneClickInstallPending = false;
      const friendly = translateUpdateError(err);
      this.emitState({
        status: 'error',
        prepStep: null,
        errorMessage: friendly,
      });
      throw new Error(friendly);
    }
  }

  /**
   * Strict Pre-Install Safety Pipeline (Req 6, 7, 8, 9):
   * 1. Flush unsaved drafts / IndexedDB from renderer
   * 2. Drain active Desktop SQLite write queue
   * 3. Verify SQLite PRAGMA integrity_check
   * 4. Create SHA-256 verified pre-update migration backup
   * 5. Close SQLite safely
   * 6. Call quitAndInstall(true, true) -> silent NSIS install & auto-relaunch
   */
  async prepareAndInstallUpdate(targetVersion, { dryRun = false } = {}) {
    try {
      this.emitState({
        status: 'preparing',
        prepStep: 'Bước 1/4: Đang lưu toàn bộ dữ liệu và bản nháp chưa lưu...',
      });
      await this.requestRendererFlush();

      this.emitState({
        status: 'preparing',
        prepStep: 'Bước 2/4: Đang chờ hoàn tất các tác vụ ghi & kiểm tra SQLite Database...',
      });
      await this.sqliteStore.waitForWritesIdle();
      const integrity = this.sqliteStore.verifyIntegrity();
      if (!integrity.ok) {
        throw new Error(`SQLite integrity_check lỗi: ${integrity.message}`);
      }

      this.emitState({
        status: 'preparing',
        prepStep: 'Bước 3/4: Đang tạo bản sao lưu trước khi nâng cấp (Pre-Update Backup)...',
      });
      const backup = await this.sqliteStore.createPreUpdateBackup(
        this.currentVersion,
        targetVersion
      );

      this.emitState({
        status: 'installing',
        lastBackupPath: backup.backupDir,
        prepStep: 'Bước 4/4: Đang đóng ứng dụng an toàn để cài đặt và khởi động lại...',
      });

      await this.sqliteStore.recordUpdateAudit({
        fromVersion: this.currentVersion,
        toVersion: targetVersion,
        status: dryRun ? 'DRY_RUN_READY' : 'INSTALLING',
        backupPath: backup.backupDir,
        message: 'Hoàn tất kiểm tra SQLite & backup; bắt đầu cài đặt bản mới.',
      });

      if (!dryRun) {
        this.stopAutomaticSchedule();
        await this.sqliteStore.close();
        // isSilent = true (no Next->Next wizard clicks), isForceRunAfter = true (auto-restart)
        this.autoUpdater.quitAndInstall(true, true);
      }

      this.isBusy = false;
      this.oneClickInstallPending = false;
      return { ok: true, backupDir: backup.backupDir, dryRun };
    } catch (err) {
      this.isBusy = false;
      this.oneClickInstallPending = false;
      const friendly = translateUpdateError(err);
      await this.sqliteStore
        .recordUpdateAudit({
          fromVersion: this.currentVersion,
          toVersion: targetVersion,
          status: 'FAILED',
          message: friendly,
        })
        .catch(() => {});
      this.emitState({
        status: 'error',
        prepStep: null,
        errorMessage: `Không thể chuẩn bị cài đặt: ${friendly}. Dữ liệu và phiên bản cũ được giữ nguyên 100%.`,
      });
      return { ok: false, error: friendly };
    }
  }
}

module.exports = {
  DesktopAutoUpdaterService,
  loadUpdateConfig,
  validateCandidateRelease,
  translateUpdateError,
  SIX_HOURS_MS,
};

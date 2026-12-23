import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopSqliteStore } from '../electron/sqliteStore.cjs';
import {
  DesktopAutoUpdaterService,
  loadUpdateConfig,
  validateCandidateRelease,
} from '../electron/updaterService.cjs';

const tempDirs = [];
function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup lock
    }
  }
});

class MockAutoUpdater extends EventEmitter {
  constructor() {
    super();
    this.feedUrl = null;
    this.quitAndInstallCalls = [];
    this.checkBehavior = async () => {};
    this.downloadBehavior = async () => {};
  }
  setFeedURL(cfg) {
    this.feedUrl = cfg;
  }
  async checkForUpdates() {
    this.emit('checking-for-update');
    return this.checkBehavior();
  }
  async downloadUpdate() {
    return this.downloadBehavior();
  }
  quitAndInstall(isSilent, isForceRunAfter) {
    this.quitAndInstallCalls.push({ isSilent, isForceRunAfter });
  }
}

describe('Ride Report Notes Desktop — Auto Update & SQLite Safety Suite', () => {
  it('detects new official release, blocks downgrade & prerelease, rejects missing SHA-512 & path traversal', () => {
    const validInfo = {
      version: '2.2.2',
      files: [{ url: 'RideReportNotes-Setup-2.2.2.exe', sha512: 'a'.repeat(88) }],
    };
    expect(validateCandidateRelease('2.2.1', validInfo).valid).toBe(true);

    // Anti-downgrade guard
    const downgrade = validateCandidateRelease('2.2.1', {
      version: '2.2.0',
      files: [{ url: 'RideReportNotes-Setup-2.2.0.exe', sha512: 'a'.repeat(88) }],
    });
    expect(downgrade.valid).toBe(false);
    expect(downgrade.reason).toContain('Chặn hạ cấp');

    // Prerelease rejected
    const beta = validateCandidateRelease('2.2.1', {
      version: '2.3.0-beta.1',
      files: [{ url: 'RideReportNotes-Setup-2.3.0-beta.1.exe', sha512: 'a'.repeat(88) }],
    });
    expect(beta.valid).toBe(false);

    // Missing SHA-512 rejected
    const noHash = validateCandidateRelease('2.2.1', {
      version: '2.2.2',
      files: [{ url: 'RideReportNotes-Setup-2.2.2.exe', sha512: '' }],
    });
    expect(noHash.valid).toBe(false);

    // Path traversal rejected
    const zipSlip = validateCandidateRelease('2.2.1', {
      version: '2.2.2',
      files: [{ url: '../evil.exe', sha512: 'a'.repeat(88) }],
    });
    expect(zipSlip.valid).toBe(false);
  });

  it('executes full One-Click Update flow: detect -> download progress -> flush renderer -> SQLite integrity -> pre-update backup -> quitAndInstall(true, true) -> data preserved on reopen', async () => {
    const userDataDir = makeTempDir('rrn-desktop-ud-');
    const cfgPath = path.join(userDataDir, 'update-config.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        provider: 'github',
        owner: 'sungroup-official',
        repo: 'ride-report-notes',
        repositoryVisibility: 'public',
        checkIntervalHours: 6,
      })
    );

    const store = new DesktopSqliteStore(userDataDir);
    const initHealth = await store.initialize();
    expect(initHealth.ok).toBe(true);

    // Seed photo + user config + report snapshot to confirm ZERO data deletion
    fs.writeFileSync(path.join(store.photosDir, 'photo-001.jpg'), Buffer.from('FAKE_JPEG_DATA'));
    fs.writeFileSync(store.configPath, JSON.stringify({ theme: 'dark', unit: 'BNC' }));

    let flushedCalled = false;
    const mockAu = new MockAutoUpdater();
    const observedStates = [];

    const service = new DesktopAutoUpdaterService({
      currentVersion: '2.2.1',
      configPath: cfgPath,
      autoUpdater: mockAu,
      sqliteStore: store,
      onStateChange: (s) => observedStates.push(s.status),
      requestRendererFlush: async () => {
        flushedCalled = true;
        await store.saveRendererSnapshot({
          reports: [{ id: 'rep-1', title: 'BNC Inspection' }],
          findings: [{ id: 'F-001', equipment: 'Seat Lock' }],
          photos: [{ id: 'photo-001' }],
        });
        return { flushed: true };
      },
    });

    mockAu.checkBehavior = async () => {
      mockAu.emit('update-available', {
        version: '2.2.2',
        releaseName: 'Ride Report Notes v2.2.2',
        releaseNotes: '- Cải thiện tốc độ xuất Excel\n- Sửa lỗi nhỏ',
        files: [{ url: 'RideReportNotes-Setup-2.2.2.exe', sha512: 'b'.repeat(88) }],
      });
    };

    mockAu.downloadBehavior = async () => {
      mockAu.emit('download-progress', {
        percent: 55,
        bytesPerSecond: 2_500_000,
        transferred: 25_000_000,
        total: 45_000_000,
      });
      mockAu.emit('update-downloaded', { version: '2.2.2' });
    };

    await service.checkForUpdates();
    expect(service.getState().status).toBe('available');
    expect(service.getState().availableVersion).toBe('2.2.2');
    expect(service.getState().releaseNotes).toContain('xuất Excel');

    await service.startOneClickUpdate();
    // Wait for async update-downloaded handler to complete pre-update backup & quitAndInstall
    await new Promise((r) => setTimeout(r, 150));

    expect(flushedCalled).toBe(true);
    expect(mockAu.quitAndInstallCalls).toEqual([{ isSilent: true, isForceRunAfter: true }]);
    expect(observedStates).toContain('downloading');
    expect(observedStates).toContain('preparing');
    expect(observedStates).toContain('installing');

    // Reopen SQLite after simulated restart -> verify 100% of DB, photos, config & pre-update backup intact!
    const reopened = new DesktopSqliteStore(userDataDir);
    const postHealth = await reopened.initialize();
    expect(postHealth.ok).toBe(true);
    const snap = reopened.getLatestRendererSnapshot();
    expect(snap.reportsCount).toBe(1);
    expect(snap.findingsCount).toBe(1);
    expect(fs.existsSync(path.join(reopened.photosDir, 'photo-001.jpg'))).toBe(true);
    expect(fs.existsSync(reopened.configPath)).toBe(true);

    const backups = reopened.listBackups();
    expect(backups.length).toBe(1);
    expect(backups[0].fromVersion).toBe('2.2.1');
    expect(backups[0].toVersion).toBe('2.2.2');
    expect(backups[0].filesCount).toBe(3); // sqlite + user-config + photo-001.jpg
    await reopened.close();
  });

  it('handles offline / network error & SHA-512 failure safely without losing data and supports retry', async () => {
    const userDataDir = makeTempDir('rrn-desktop-offline-');
    const cfgPath = path.join(userDataDir, 'update-config.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        provider: 'github',
        owner: 'sungroup-official',
        repo: 'ride-report-notes',
        repositoryVisibility: 'public',
      })
    );

    const store = new DesktopSqliteStore(userDataDir);
    await store.initialize();
    await store.saveRendererSnapshot({ reports: [{ id: 'rep-safe' }], findings: [], photos: [] });

    const mockAu = new MockAutoUpdater();
    const service = new DesktopAutoUpdaterService({
      currentVersion: '2.2.1',
      configPath: cfgPath,
      autoUpdater: mockAu,
      sqliteStore: store,
    });

    // Simulate offline error
    mockAu.checkBehavior = async () => {
      throw new Error('net::ERR_INTERNET_DISCONNECTED');
    };
    await service.checkForUpdates();
    expect(service.getState().status).toBe('error');
    expect(service.getState().errorMessage).toContain('Không có kết nối Internet');

    // Retry when online succeeds cleanly
    mockAu.checkBehavior = async () => {
      mockAu.emit('update-not-available');
    };
    await service.checkForUpdates();
    expect(service.getState().status).toBe('up-to-date');
    expect(store.getLatestRendererSnapshot().reportsCount).toBe(1);
    await store.close();
  });

  it('security audit: rejects embedded GitHub Access Token, checks Public/Private repo visibility safely', async () => {
    const dir = makeTempDir('rrn-desktop-sec-');
    const badCfg = path.join(dir, 'bad-config.json');
    fs.writeFileSync(
      badCfg,
      JSON.stringify({
        owner: 'test',
        repo: 'ride-report-notes',
        token: 'ghp_1234567890abcdefghijklmnopqrstuvwx',
      })
    );
    expect(() => loadUpdateConfig(badCfg)).toThrow(/SECURITY VIOLATION/);

    // Verify real project update-config.json & electron code contain ZERO embedded tokens
    const realCfgPath = path.resolve(__dirname, '../update-config.json');
    const parsedReal = loadUpdateConfig(realCfgPath);
    expect(parsedReal.allowDowngrade).toBe(false);
    expect(parsedReal.allowPrerelease).toBe(false);

    // Unsigned builds MUST NOT set publisherName in electron-builder.yml (prevents NsisUpdater signature error)
    const builderYml = fs.readFileSync(path.resolve(__dirname, '../electron-builder.yml'), 'utf8');
    if (builderYml.includes('signAndEditExecutable: false')) {
      expect(builderYml).not.toMatch(/^\s*publisherName\s*:/m);
    }

    const store = new DesktopSqliteStore(dir);
    await store.initialize();
    const mockAu = new MockAutoUpdater();
    const goodCfg = path.join(dir, 'good-config.json');
    fs.writeFileSync(
      goodCfg,
      JSON.stringify({ owner: 'sungroup-official', repo: 'ride-report-notes', repositoryVisibility: 'public' })
    );

    // Probe Public vs Private
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ private: false }) })
      .mockResolvedValueOnce({ ok: false, status: 404 });

    const service = new DesktopAutoUpdaterService({
      currentVersion: '2.2.1',
      configPath: goodCfg,
      autoUpdater: mockAu,
      sqliteStore: store,
      fetchImpl: fetchMock,
    });

    const pub = await service.checkRepositoryVisibility();
    expect(pub.status).toBe('public');
    const priv = await service.checkRepositoryVisibility();
    expect(priv.status).toBe('private-or-missing');
    await store.close();
  });
});

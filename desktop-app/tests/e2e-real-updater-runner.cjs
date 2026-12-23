/**
 * REAL Electron + REAL electron-updater End-to-End Integration Test
 * Runs inside actual Electron 35 runtime (NOT mocked) against a real local HTTP release server
 * serving the actual NSIS installer built by electron-builder + real SHA-512 latest.yml.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');
const { DesktopSqliteStore } = require('../electron/sqliteStore.cjs');
const { DesktopAutoUpdaterService } = require('../electron/updaterService.cjs');

function sha512Base64(filePath) {
  const hash = crypto.createHash('sha512');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('base64');
}

function startReleaseServer(filesMap) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const name = decodeURIComponent((req.url || '/').replace(/^\/+/, '').split('?')[0]);
      const entry = filesMap[name];
      if (!entry) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      if (entry.filePath) {
        const stat = fs.statSync(entry.filePath);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': stat.size,
        });
        fs.createReadStream(entry.filePath).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Type': entry.contentType || 'text/yaml; charset=utf-8' });
        res.end(entry.body);
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

app.whenReady().then(async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rrn-e2e-real-upd-'));
  const userDataDir = path.join(tempRoot, 'userdata');
  const releaseDir = path.resolve(__dirname, '../release');
  const builtExe = path.join(releaseDir, 'RideReportNotes-Setup-2.2.1.exe');

  const results = {};
  let server = null;

  try {
    if (!fs.existsSync(builtExe)) {
      throw new Error(`Missing real built installer: ${builtExe}`);
    }

    const exeSize = fs.statSync(builtExe).size;
    const realSha512 = sha512Base64(builtExe);

    // Build genuine latest.yml for simulated v2.2.2 pointing to the real NSIS installer bytes
    const latestYml = [
      'version: 2.2.2',
      'files:',
      '  - url: RideReportNotes-Setup-2.2.2.exe',
      `    sha512: ${realSha512}`,
      `    size: ${exeSize}`,
      'path: RideReportNotes-Setup-2.2.2.exe',
      `sha512: ${realSha512}`,
      "releaseNotes: 'Bản cập nhật thử nghiệm v2.2.2 - kiểm thử tải & xác minh SHA-512 thực tế.'",
      `releaseDate: '${new Date().toISOString()}'`,
      '',
    ].join('\n');

    const started = await startReleaseServer({
      'latest.yml': { body: latestYml, contentType: 'text/yaml; charset=utf-8' },
      'RideReportNotes-Setup-2.2.2.exe': { filePath: builtExe },
    });
    server = started.server;

    // Initialize real Desktop SQLite store + seed sample user data
    const store = new DesktopSqliteStore(userDataDir);
    const health = await store.initialize();
    results.sqliteInitialized = health.ok;
    fs.writeFileSync(path.join(store.photosDir, 'field_01.jpg'), Buffer.from('REAL_PHOTO_BYTES'));
    await store.saveRendererSnapshot({
      reports: [{ id: 'rep-e2e-1', title: 'BNC Desktop Report' }],
      findings: [{ id: 'F-E2E-1', equipment: 'Hydraulics' }],
      photos: [{ id: 'field_01' }],
    });

    // Enable real electron-updater against our local HTTP feed (pinning currentVersion='2.2.1' string)
    const devUpdateYml = path.join(tempRoot, 'dev-app-update.yml');
    fs.writeFileSync(
      devUpdateYml,
      `provider: generic\nurl: ${started.url}\nupdaterCacheDirName: ride-report-notes-e2e-cache\n`,
      'utf8'
    );
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.updateConfigPath = devUpdateYml;
    autoUpdater.currentVersion = '2.2.1';
    const cfgPath = path.resolve(__dirname, '../update-config.json');
    let progressEvents = 0;

    const svc = new DesktopAutoUpdaterService({
      currentVersion: '2.2.1',
      configPath: cfgPath,
      autoUpdater,
      sqliteStore: store,
      overrideFeedUrl: started.url,
      onStateChange: (st) => {
        if (st.status === 'downloading') progressEvents++;
      },
      requestRendererFlush: async () => {
        await store.saveRendererSnapshot({
          reports: [{ id: 'rep-e2e-1', title: 'BNC Desktop Report (Flushed)' }],
          findings: [{ id: 'F-E2E-1', equipment: 'Hydraulics' }],
          photos: [{ id: 'field_01' }],
        });
        return { flushed: true };
      },
    });

    // 1. Real electron-updater checkForUpdates() -> detect v2.2.2
    await svc.checkForUpdates();
    results.detectedNewVersion = svc.getState().status === 'available' && svc.getState().availableVersion === '2.2.2';

    // 2. Real electron-updater downloadUpdate() -> download real 70+ MB NSIS .exe + verify SHA-512
    const downloadDone = new Promise((resolve, reject) => {
      autoUpdater.once('update-downloaded', (info) => resolve(info));
      autoUpdater.once('error', (err) => reject(err));
    });
    await autoUpdater.downloadUpdate();
    const downloadedInfo = await downloadDone;
    results.realExeDownloadedAndSha512Verified =
      downloadedInfo.version === '2.2.2' && fs.existsSync(downloadedInfo.downloadedFile);
    results.progressEventsReceived = progressEvents;

    // 3. Real Pre-Update Safety Pipeline (dryRun: true so we don't overwrite user's real OS installation)
    const prep = await svc.prepareAndInstallUpdate('2.2.2', { dryRun: true });
    results.preUpdatePipelineOk = prep.ok === true && fs.existsSync(prep.backupDir);
    results.preUpdateManifestExists = fs.existsSync(path.join(prep.backupDir, 'manifest.json'));
    results.dataPreservedAfterPipeline =
      store.verifyIntegrity().ok &&
      store.getLatestRendererSnapshot().payload.reports[0]?.title ===
        'BNC Desktop Report (Flushed)' &&
      fs.existsSync(path.join(store.photosDir, 'field_01.jpg'));

    // 4. Close HTTP server to test real unreachable/offline error handling cleanly
    await new Promise((r) => server.close(r));
    server = null;
    const offlineState = await svc.checkForUpdates();
    results.offlineErrorHandledSafely =
      offlineState.status === 'error' &&
      String(offlineState.errorMessage || '').includes('Không có kết nối');
    results.dataIntactAfterOfflineError = store.verifyIntegrity().ok;

    await store.close();
    const outJson = JSON.stringify(results, null, 2);
    if (process.env.RRN_E2E_OUT) {
      fs.writeFileSync(process.env.RRN_E2E_OUT, outJson, 'utf8');
    }
    console.log('E2E_REAL_UPDATER_RESULT=' + outJson);

    const allOk = Object.entries(results)
      .filter(([k]) => k !== 'progressEventsReceived')
      .every(([, v]) => v === true);
    process.exitCode = allOk ? 0 : 1;
  } catch (err) {
    if (process.env.RRN_E2E_OUT) {
      fs.writeFileSync(
        process.env.RRN_E2E_OUT,
        JSON.stringify({ error: err?.stack || String(err) }, null, 2),
        'utf8'
      );
    }
    console.error('E2E_REAL_UPDATER_ERROR:', err);
    process.exitCode = 1;
  } finally {
    if (server) server.close();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
      fs.rmSync(path.join(process.env.LOCALAPPDATA || '', 'ride-report-notes-e2e-cache'), {
        recursive: true,
        force: true,
      });
    } catch {
      // ignore
    }
    app.quit();
  }
});

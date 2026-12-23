const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, net, safeStorage, shell } = require('electron');
const log = require('electron-log');
const { autoUpdater } = require('electron-updater');
const { DesktopSqliteStore } = require('./sqliteStore.cjs');
const { DesktopAutoUpdaterService } = require('./updaterService.cjs');
const { DesktopOAuthService } = require('./desktopOAuthService.cjs');
const { DesktopAutoBackupService } = require('./desktopAutoBackupService.cjs');
const { LanShareEngine, DEFAULT_TCP_PORT } = require('./lanShareEngine.cjs');

log.transports.file.level = 'info';
autoUpdater.logger = log;

let mainWindow = null;
let sqliteStore = null;
let updaterService = null;
let oauthService = null;
let autoBackupService = null;
let lanShareEngine = null;
const pendingFlushResolvers = new Map();
const pendingArchiveResolvers = new Map();

function resolvePackagedConfigPath(fileName) {
  const packagedPath = path.join(process.resourcesPath || '', fileName);
  if (app.isPackaged && fs.existsSync(packagedPath)) {
    return packagedPath;
  }
  return path.join(__dirname, '..', fileName);
}

function getOverrideFeedUrl() {
  const arg = process.argv.find((a) => a.startsWith('--update-feed-url='));
  if (arg) return arg.slice('--update-feed-url='.length).trim();
  return process.env.RRN_UPDATE_FEED_URL ? process.env.RRN_UPDATE_FEED_URL.trim() : null;
}

function requestRendererFlush(timeoutMs = 8000) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.resolve({ flushed: true, skipped: 'no-window' });
  }
  const reqId = `flush-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingFlushResolvers.delete(reqId);
      resolve({ flushed: true, timedOut: true });
    }, timeoutMs);

    pendingFlushResolvers.set(reqId, (payload) => {
      clearTimeout(timer);
      pendingFlushResolvers.delete(reqId);
      resolve({ flushed: true, payload });
    });

    mainWindow.webContents.send('rrn:updater:flush-request', reqId);
  });
}

function requestRendererBackupArchive(timeoutMs = 45000) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.reject(new Error('Cửa sổ ứng dụng chưa sẵn sàng để đóng gói sao lưu.'));
  }
  const reqId = `arch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingArchiveResolvers.delete(reqId);
      reject(new Error('Hết thời gian đóng gói dữ liệu sao lưu ZIP.'));
    }, timeoutMs);

    pendingArchiveResolvers.set(reqId, (payload) => {
      clearTimeout(timer);
      pendingArchiveResolvers.delete(reqId);
      if (!payload || payload.error) {
        reject(new Error(payload?.error || 'Đóng gói bản sao lưu thất bại.'));
        return;
      }
      const zipBuffer = Buffer.from(String(payload.base64Zip || ''), 'base64');
      resolve({
        zipBuffer,
        fingerprint: payload.fingerprint || '',
        reportsCount: payload.reportsCount || 0,
        findingsCount: payload.findingsCount || 0,
        photosCount: payload.photosCount || 0,
      });
    });

    mainWindow.webContents.send('rrn:autobackup:build-request', reqId);
  });
}

function broadcastUpdaterState(state) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('rrn:updater:state', state);
  }
}

function broadcastAutoBackupState(state) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('rrn:autobackup:state', state);
  }
}

function createMainWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: `Ride Report Notes Desktop v${app.getVersion()}`,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0b1120',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const rendererIndex = path.join(__dirname, '..', 'renderer-dist', 'index.html');
  mainWindow.loadFile(rendererIndex);

  mainWindow.webContents.on('did-finish-load', () => {
    const overlayPath = path.join(__dirname, 'desktop-updater-overlay.js');
    if (fs.existsSync(overlayPath)) {
      const code = fs.readFileSync(overlayPath, 'utf8');
      mainWindow.webContents.executeJavaScript(code).catch((err) => {
        log.error('[Desktop] Failed to inject updater overlay:', err);
      });
    }
    if (updaterService) {
      broadcastUpdaterState(updaterService.getState());
    }
    if (autoBackupService) {
      broadcastAutoBackupState(autoBackupService.getState());
    }
  });

  // Always open external URLs in default Windows system browser (RFC 8252 OAuth compliant)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  ipcMain.on('rrn:app:version-sync', (event) => {
    event.returnValue = app.getVersion();
  });

  // --- AUTO UPDATER IPC ---
  ipcMain.handle('rrn:updater:get-state', () => updaterService.getState());
  ipcMain.handle('rrn:updater:check', () => updaterService.checkForUpdates({ silent: false }));
  ipcMain.handle('rrn:updater:start', () => updaterService.startOneClickUpdate());
  ipcMain.handle('rrn:updater:probe-repo', () => updaterService.checkRepositoryVisibility());
  ipcMain.handle('rrn:db:health', () => sqliteStore.verifyIntegrity());
  ipcMain.handle('rrn:db:backups', () => sqliteStore.listBackups());
  ipcMain.handle('rrn:db:history', () => sqliteStore.getUpdateHistory(12));
  ipcMain.handle('rrn:db:save-snapshot', (_e, snap) => sqliteStore.saveRendererSnapshot(snap));

  // --- NATIVE DESKTOP GOOGLE OAUTH 2.0 (PKCE + LOOPBACK + WINDOWS DPAPI) IPC ---
  ipcMain.handle('rrn:oauth:status', (_e, opts) =>
    oauthService.getAuthStatus(opts?.silentRefresh !== false)
  );
  ipcMain.handle('rrn:oauth:sign-in', async (_e, opts) => {
    const res = await oauthService.signIn(opts || {});
    // If there was a pending Drive backup waiting for re-auth, trigger cleanly
    if (autoBackupService?.getState()?.pendingBackup && autoBackupService?.getState()?.enabled) {
      autoBackupService.scheduleDebouncedBackup(2000);
    }
    return res;
  });
  ipcMain.handle('rrn:oauth:sign-out', () => oauthService.signOut());
  ipcMain.handle('rrn:oauth:token', (_e, opts) => oauthService.getValidAccessToken(opts || {}));
  ipcMain.handle('rrn:oauth:set-client-id', (_e, { clientId }) =>
    oauthService.setCustomClientId(clientId)
  );
  ipcMain.handle('rrn:oauth:set-client-secret', (_e, { clientSecret }) =>
    oauthService.setLocalDpapiClientSecret(clientSecret)
  );
  ipcMain.handle('rrn:oauth:set-proxy-url', (_e, { proxyUrl }) =>
    oauthService.setTokenExchangeProxyUrl(proxyUrl)
  );
  ipcMain.handle('rrn:oauth:import-google-json', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn tệp JSON Google OAuth Desktop Client (client_secret_*.json)',
      properties: ['openFile'],
      filters: [{ name: 'Google Cloud OAuth JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths?.[0]) {
      return { cancelled: true };
    }
    const imported = await oauthService.importCredentialsFromGoogleJson(res.filePaths[0]);
    return { cancelled: false, ...imported };
  });

  // --- GOOGLE DRIVE AUTO BACKUP IPC ---
  ipcMain.handle('rrn:autobackup:state', () => autoBackupService.getState());
  ipcMain.handle('rrn:autobackup:set-enabled', (_e, { enabled }) =>
    autoBackupService.setEnabled(enabled)
  );
  ipcMain.handle('rrn:autobackup:data-changed', (_e, payload) =>
    autoBackupService.notifyDataChanged(payload || {})
  );
  ipcMain.handle('rrn:autobackup:online', () => autoBackupService.notifyNetworkOnline());
  ipcMain.handle('rrn:autobackup:run-now', () => autoBackupService.runBackup({ manual: true }));

  ipcMain.on('rrn:autobackup:build-response', (_e, { reqId, payload }) => {
    const resolver = pendingArchiveResolvers.get(reqId);
    if (resolver) resolver(payload);
  });

  // --- DIRECT LAN P2P SHARE IPC ---
  ipcMain.handle('rrn:lan:info', () => lanShareEngine.getLocalInfo());
  ipcMain.handle('rrn:lan:start-receive', () => lanShareEngine.startReceiveMode());
  ipcMain.handle('rrn:lan:stop-receive', () => lanShareEngine.stopReceiveMode());
  ipcMain.handle('rrn:lan:start-discovery', () => lanShareEngine.startDiscovery());
  ipcMain.handle('rrn:lan:stop-discovery', () => {
    lanShareEngine.stopDiscovery();
    return { ok: true };
  });
  ipcMain.handle('rrn:lan:get-peers', () => lanShareEngine.getDiscoveredPeers());
  ipcMain.handle('rrn:lan:pick-reports', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn báo cáo (Word, Excel, PDF) để chia sẻ',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Báo cáo (Excel, Word, PDF)', extensions: ['xlsx', 'xls', 'docx', 'doc', 'pdf'] },
      ],
    });
    if (res.canceled) return { cancelled: true, files: [] };
    return {
      cancelled: false,
      files: res.filePaths.map((fp) => {
        const stat = fs.statSync(fp);
        const ext = path.extname(fp).toLowerCase();
        const mime =
          ext === '.pdf'
            ? 'application/pdf'
            : ext === '.xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : ext === '.xls'
            ? 'application/vnd.ms-excel'
            : ext === '.docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/msword';
        return {
          filePath: fp,
          fileName: path.basename(fp),
          sizeBytes: stat.size,
          mimeType: mime,
          category: 'report',
        };
      }),
    };
  });
  ipcMain.handle('rrn:lan:stage-base64', async (_e, { fileName, base64Data, category }) => {
    const dir = path.join(app.getPath('userData'), 'lan_send_stage');
    fs.mkdirSync(dir, { recursive: true });
    const safe = path.basename(String(fileName || 'file.bin')).replace(/[^a-zA-Z0-9._-]/g, '_');
    const outPath = path.join(dir, `${Date.now()}-${safe}`);
    const cleanB64 = String(base64Data || '').replace(/^data:[^;]+;base64,/, '');
    fs.writeFileSync(outPath, Buffer.from(cleanB64, 'base64'));
    return { filePath: outPath, sizeBytes: fs.statSync(outPath).size, category };
  });
  ipcMain.handle('rrn:lan:send', (_e, opts) => lanShareEngine.sendItems(opts));
  ipcMain.handle('rrn:lan:consent', (_e, { transferId, accepted }) => ({
    ok: lanShareEngine.respondToConsent(transferId, accepted),
  }));
  ipcMain.handle('rrn:lan:list-received-reports', () => sqliteStore.listReceivedReports());
  ipcMain.handle('rrn:lan:open-report', async (_e, filePath) => {
    const vaultRoot = path.resolve(app.getPath('userData'), 'reports_vault');
    const resolved = path.resolve(String(filePath || ''));
    if (!resolved.startsWith(vaultRoot + path.sep) || !fs.existsSync(resolved)) {
      throw new Error('Không thể mở tệp ngoài Kho báo cáo.');
    }
    await shell.openPath(resolved);
    return { ok: true };
  });
  ipcMain.handle('rrn:lan:delete-report', (_e, id) => sqliteStore.deleteReceivedReport(id));

  ipcMain.on('rrn:updater:flush-response', async (_e, { reqId, payload }) => {
    try {
      if (payload && typeof payload === 'object') {
        await sqliteStore.saveRendererSnapshot(payload);
      }
    } catch (err) {
      log.error('[Desktop] Snapshot flush error:', err);
    }
    const resolver = pendingFlushResolvers.get(reqId);
    if (resolver) resolver(payload);
  });
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const userDataRoot = app.getPath('userData');
    sqliteStore = new DesktopSqliteStore(userDataRoot);
    const integrity = await sqliteStore.initialize();
    log.info('[Desktop SQLite] initialized:', integrity);

    oauthService = new DesktopOAuthService({
      userDataDir: userDataRoot,
      configPath: resolvePackagedConfigPath('oauth-config.json'),
      sqliteStore,
      safeStorageAdapter: safeStorage,
      openExternal: (url) => shell.openExternal(url),
      onAuthStateChanged: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('rrn:oauth:changed', status);
        }
      },
      onFocusAppWindow: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      },
      logger: log,
    });
    const oauthInitStatus = await oauthService.initialize();
    log.info('[Desktop OAuth] restored status:', {
      isConnected: oauthInitStatus.isConnected,
      hasSavedSession: oauthInitStatus.hasSavedSession,
      configured: oauthInitStatus.configured,
    });

    autoBackupService = new DesktopAutoBackupService({
      sqliteStore,
      oauthService,
      requestBackupArchive: () => requestRendererBackupArchive(45000),
      onStateChange: broadcastAutoBackupState,
      isOnlineFn: () => (typeof net?.isOnline === 'function' ? net.isOnline() : true),
      logger: log,
    });
    autoBackupService.startScheduler();

    updaterService = new DesktopAutoUpdaterService({
      currentVersion: app.getVersion(),
      configPath: resolvePackagedConfigPath('update-config.json'),
      autoUpdater,
      sqliteStore,
      onStateChange: broadcastUpdaterState,
      requestRendererFlush,
      logger: log,
      overrideFeedUrl: getOverrideFeedUrl(),
    });

    lanShareEngine = new LanShareEngine({
      platform: 'windows',
      appVersion: app.getVersion(),
      reportsVaultDir: path.join(userDataRoot, 'reports_vault'),
      photosVaultDir: path.join(userDataRoot, 'photos'),
      stagingDir: path.join(userDataRoot, 'lan_receive_stage'),
      tcpPort: DEFAULT_TCP_PORT,
      onReportReceived: async (rec) => {
        const saved = await sqliteStore.recordReceivedReport(rec);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('rrn:lan:event:report-received', saved);
        }
      },
      onPhotoReceived: async (rec) => {
        const rawB64 = fs.readFileSync(rec.filePath).toString('base64');
        const ext = path.extname(rec.fileName).toLowerCase();
        const mime =
          rec.mimeType && rec.mimeType.startsWith('image/')
            ? rec.mimeType
            : ext === '.png'
            ? 'image/png'
            : ext === '.webp'
            ? 'image/webp'
            : 'image/jpeg';
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('rrn:lan:event:photo-received', {
            ...rec,
            mimeType: mime,
            dataUrl: `data:${mime};base64,${rawB64}`,
          });
        }
      },
    });

    const emitLanEvent = (name, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(`rrn:lan:event:${name}`, payload);
      }
    };
    lanShareEngine.on('peers-updated', (d) => emitLanEvent('peers-updated', d));
    lanShareEngine.on('consent-request', (d) => emitLanEvent('consent-request', d));
    lanShareEngine.on('send-awaiting-consent', (d) => emitLanEvent('send-awaiting-consent', d));
    lanShareEngine.on('transfer-progress', (d) => emitLanEvent('transfer-progress', d));
    lanShareEngine.on('transfer-complete', (d) => emitLanEvent('transfer-complete', d));
    lanShareEngine.on('transfer-error', (d) => emitLanEvent('transfer-error', d));
    lanShareEngine.on('receive-state', (d) => emitLanEvent('receive-state', d));

    registerIpcHandlers();
    createMainWindow();
    updaterService.startAutomaticSchedule();
  });

  app.on('before-quit', async () => {
    try {
      autoBackupService?.stopScheduler();
      oauthService?.shutdown();
      await lanShareEngine?.shutdown();
      updaterService?.stopAutomaticSchedule();
      await sqliteStore?.close();
    } catch (err) {
      log.error('[Desktop] Error shutting down cleanly:', err);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

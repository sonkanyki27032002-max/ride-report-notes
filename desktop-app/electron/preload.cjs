const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rideDesktop', {
  isDesktopElectron: true,
  getUpdaterState: () => ipcRenderer.invoke('rrn:updater:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('rrn:updater:check'),
  startOneClickUpdate: () => ipcRenderer.invoke('rrn:updater:start'),
  probeRepository: () => ipcRenderer.invoke('rrn:updater:probe-repo'),
  getDbHealth: () => ipcRenderer.invoke('rrn:db:health'),
  getBackups: () => ipcRenderer.invoke('rrn:db:backups'),
  getUpdateHistory: () => ipcRenderer.invoke('rrn:db:history'),
  saveRendererSnapshot: (snapshot) => ipcRenderer.invoke('rrn:db:save-snapshot', snapshot),
  onUpdateState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('rrn:updater:state', handler);
    return () => ipcRenderer.removeListener('rrn:updater:state', handler);
  },
  onPrepareForUpdate: (callback) => {
    const handler = (_event, reqId) => callback(reqId);
    ipcRenderer.on('rrn:updater:flush-request', handler);
    return () => ipcRenderer.removeListener('rrn:updater:flush-request', handler);
  },
  notifyFlushComplete: (reqId, payload) => {
    ipcRenderer.send('rrn:updater:flush-response', { reqId, payload });
  },
  lanShare: {
    getLocalInfo: () => ipcRenderer.invoke('rrn:lan:info'),
    startReceive: () => ipcRenderer.invoke('rrn:lan:start-receive'),
    stopReceive: () => ipcRenderer.invoke('rrn:lan:stop-receive'),
    startDiscovery: () => ipcRenderer.invoke('rrn:lan:start-discovery'),
    stopDiscovery: () => ipcRenderer.invoke('rrn:lan:stop-discovery'),
    getPeers: () => ipcRenderer.invoke('rrn:lan:get-peers'),
    pickReportFiles: () => ipcRenderer.invoke('rrn:lan:pick-reports'),
    sendItems: (opts) => ipcRenderer.invoke('rrn:lan:send', opts),
    respondConsent: (transferId, accepted) =>
      ipcRenderer.invoke('rrn:lan:consent', { transferId, accepted }),
    listReceivedReports: () => ipcRenderer.invoke('rrn:lan:list-received-reports'),
    openReceivedReport: (filePath) => ipcRenderer.invoke('rrn:lan:open-report', filePath),
    deleteReceivedReport: (id) => ipcRenderer.invoke('rrn:lan:delete-report', id),
    stageBase64ForSend: (opts) => ipcRenderer.invoke('rrn:lan:stage-base64', opts),
    onEvent: (eventName, callback) => {
      const channel = `rrn:lan:event:${eventName}`;
      const handler = (_e, data) => callback(data);
      ipcRenderer.on(channel, handler);
      return () => ipcRenderer.removeListener(channel, handler);
    },
  },
});

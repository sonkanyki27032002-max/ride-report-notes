import { RideLanShare, isNativeAndroid } from '../native/plugins';
import { savePhotoFromDataUrl } from './repository';
import type { PhotoRecord } from '../types/models';

export interface LanPeerDevice {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'windows';
  appVersion: string;
  ip: string;
  tcpPort: number;
  lastSeenAt: number;
}

export interface LanLocalInfo {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'windows';
  receiveActive: boolean;
  tcpPort: number;
  addresses: string[];
}

export interface LanConsentRequest {
  transferId: string;
  sasCode: string;
  senderName: string;
  senderPlatform: string;
  senderIp: string;
  totalBytes: number;
  items: Array<{
    itemId: string;
    category: 'report' | 'unclassified_photo';
    fileName: string;
    sizeBytes: number;
  }>;
}

export interface LanTransferProgress {
  direction: 'send' | 'receive';
  transferId: string;
  currentFile: string;
  fileIndex: number;
  totalFiles: number;
  transferredBytes: number;
  totalBytes: number;
  percent: number;
}

export interface LanReceivedReport {
  id: string;
  fileName: string;
  originalName: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  senderName: string;
  senderPlatform: string;
  receivedAt: number;
}

export interface LanStagedReportFile {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  category: 'report';
}

interface DesktopLanBridge {
  getLocalInfo: () => Promise<LanLocalInfo>;
  startReceive: () => Promise<LanLocalInfo>;
  stopReceive: () => Promise<LanLocalInfo>;
  startDiscovery: () => Promise<LanPeerDevice[]>;
  stopDiscovery: () => Promise<{ ok: boolean }>;
  getPeers: () => Promise<LanPeerDevice[]>;
  pickReportFiles: () => Promise<{ cancelled: boolean; files: LanStagedReportFile[] }>;
  stageBase64ForSend: (opts: {
    fileName: string;
    base64Data: string;
    category: 'report' | 'unclassified_photo';
  }) => Promise<{ filePath: string; sizeBytes: number; category: string }>;
  sendItems: (opts: {
    targetIp: string;
    targetPort: number;
    items: Array<Record<string, unknown>>;
  }) => Promise<{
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
  respondConsent: (transferId: string, accepted: boolean) => Promise<{ ok: boolean }>;
  listReceivedReports: () => Promise<LanReceivedReport[]>;
  openReceivedReport: (filePath: string) => Promise<{ ok: boolean }>;
  deleteReceivedReport: (id: string) => Promise<void>;
  onEvent: (eventName: string, cb: (data: unknown) => void) => () => void;
}

function getDesktopBridge(): DesktopLanBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { rideDesktop?: { lanShare?: DesktopLanBridge } })
    .rideDesktop?.lanShare;
  return bridge || null;
}

export function isLanShareSupported(): boolean {
  return isNativeAndroid() || Boolean(getDesktopBridge());
}

export async function getLanLocalInfo(): Promise<LanLocalInfo | null> {
  const desktop = getDesktopBridge();
  if (desktop) return desktop.getLocalInfo();
  if (isNativeAndroid()) return RideLanShare.getLocalInfo();
  return null;
}

export async function startLanReceiveMode(): Promise<LanLocalInfo> {
  const desktop = getDesktopBridge();
  if (desktop) return desktop.startReceive();
  if (isNativeAndroid()) return RideLanShare.startReceive();
  throw new Error('Chia sẻ mạng nội bộ trực tiếp chỉ hỗ trợ trên Android APK và Windows Desktop.');
}

export async function stopLanReceiveMode(): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.stopReceive();
    return;
  }
  if (isNativeAndroid()) {
    await RideLanShare.stopReceive();
  }
}

export async function startLanDiscovery(): Promise<LanPeerDevice[]> {
  const desktop = getDesktopBridge();
  if (desktop) return desktop.startDiscovery();
  if (isNativeAndroid()) {
    const res = await RideLanShare.startDiscovery();
    return (res.peers || []) as LanPeerDevice[];
  }
  return [];
}

export async function stopLanDiscovery(): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.stopDiscovery();
    return;
  }
  if (isNativeAndroid()) {
    await RideLanShare.stopDiscovery();
  }
}

export async function pickLanReportFiles(): Promise<LanStagedReportFile[]> {
  const desktop = getDesktopBridge();
  if (desktop) {
    const res = await desktop.pickReportFiles();
    return res.cancelled ? [] : res.files || [];
  }
  if (isNativeAndroid()) {
    const res = await RideLanShare.pickReportFiles();
    return res.cancelled ? [] : res.files || [];
  }
  return [];
}

export async function stageLanBase64File(opts: {
  fileName: string;
  base64Data: string;
  category: 'report' | 'unclassified_photo';
}): Promise<{ filePath: string; sizeBytes: number }> {
  const desktop = getDesktopBridge();
  if (desktop) return desktop.stageBase64ForSend(opts);
  if (isNativeAndroid()) return RideLanShare.stageBase64ForSend(opts);
  throw new Error('Nền tảng hiện tại không hỗ trợ gửi LAN trực tiếp.');
}

export async function sendLanItems(opts: {
  targetIp: string;
  targetPort: number;
  reportFiles: LanStagedReportFile[];
  unclassifiedPhotos: PhotoRecord[];
}) {
  const desktop = getDesktopBridge();
  const payloadItems: Array<Record<string, unknown>> = [];

  for (let i = 0; i < opts.reportFiles.length; i++) {
    const rf = opts.reportFiles[i];
    payloadItems.push({
      itemId: `rep-${i + 1}`,
      category: 'report',
      filePath: rf.filePath,
      fileName: rf.fileName,
      mimeType: rf.mimeType,
      metadata: { originalName: rf.fileName },
    });
  }

  for (let i = 0; i < opts.unclassifiedPhotos.length; i++) {
    const photo = opts.unclassifiedPhotos[i];
    if (isNativeAndroid()) {
      // Android plugin reads exact original photo bytes directly from App Storage by photoId (ZERO re-compression!)
      payloadItems.push({
        itemId: `photo-${i + 1}`,
        category: 'unclassified_photo',
        photoId: photo.id,
        fileName: photo.originalName || `${photo.id}.jpg`,
        mimeType: photo.mimeType || 'image/jpeg',
      });
    } else if (desktop) {
      const dataUrl = photo.originalDataUrl || photo.displayUrl || photo.thumbnail || '';
      if (!dataUrl) continue;
      const staged = await desktop.stageBase64ForSend({
        fileName: photo.originalName || `${photo.id}.jpg`,
        base64Data: dataUrl,
        category: 'unclassified_photo',
      });
      payloadItems.push({
        itemId: `photo-${i + 1}`,
        category: 'unclassified_photo',
        filePath: staged.filePath,
        fileName: photo.originalName || `${photo.id}.jpg`,
        mimeType: photo.mimeType || 'image/jpeg',
        metadata: {
          originalName: photo.originalName || `${photo.id}.jpg`,
          capturedAt: photo.capturedAt,
          width: photo.width || 0,
          height: photo.height || 0,
          caption: photo.caption || '',
        },
      });
    }
  }

  if (payloadItems.length === 0) {
    throw new Error('Không có tệp báo cáo hoặc ảnh hợp lệ nào được chọn để chia sẻ.');
  }

  if (desktop) {
    return desktop.sendItems({
      targetIp: opts.targetIp,
      targetPort: opts.targetPort,
      items: payloadItems,
    });
  }
  if (isNativeAndroid()) {
    return RideLanShare.sendItems({
      targetIp: opts.targetIp,
      targetPort: opts.targetPort,
      items: payloadItems,
    });
  }
  throw new Error('Nền tảng hiện tại không hỗ trợ truyền LAN trực tiếp.');
}

export async function respondLanConsent(transferId: string, accepted: boolean): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.respondConsent(transferId, accepted);
    return;
  }
  if (isNativeAndroid()) {
    await RideLanShare.respondConsent({ transferId, accepted });
  }
}

export async function listLanReceivedReports(): Promise<LanReceivedReport[]> {
  const desktop = getDesktopBridge();
  if (desktop) return desktop.listReceivedReports();
  if (isNativeAndroid()) {
    const res = await RideLanShare.listReceivedReports();
    return (res.reports || []) as LanReceivedReport[];
  }
  return [];
}

export async function openLanReceivedReport(report: LanReceivedReport): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.openReceivedReport(report.filePath);
    return;
  }
  if (isNativeAndroid()) {
    await RideLanShare.openReceivedReport({
      filePath: report.filePath,
      mimeType: report.mimeType,
    });
  }
}

export async function deleteLanReceivedReport(id: string): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.deleteReceivedReport(id);
    return;
  }
  if (isNativeAndroid()) {
    await RideLanShare.deleteReceivedReport({ id });
  }
}

/**
 * Subscribe to real-time LAN transfer events across both Windows Desktop Electron & Android Capacitor.
 * Automatically persists received Desktop photos into UNCLASSIFIED IndexedDB vault preserving original bytes & metadata.
 */
export function subscribeLanEvents(handlers: {
  onPeersUpdated?: (peers: LanPeerDevice[]) => void;
  onConsentRequest?: (req: LanConsentRequest) => void;
  onSendAwaitingConsent?: (info: { sasCode: string; receiverName: string }) => void;
  onProgress?: (prog: LanTransferProgress) => void;
  onReportReceived?: (report: LanReceivedReport) => void;
  onPhotoReceived?: () => void;
  onComplete?: (summary: Record<string, unknown>) => void;
  onError?: (err: { direction: string; message: string }) => void;
}): () => void {
  const unsubs: Array<() => void> = [];
  const desktop = getDesktopBridge();

  if (desktop) {
    if (handlers.onPeersUpdated) {
      unsubs.push(desktop.onEvent('peers-updated', (d) => handlers.onPeersUpdated!(d as LanPeerDevice[])));
    }
    if (handlers.onConsentRequest) {
      unsubs.push(desktop.onEvent('consent-request', (d) => handlers.onConsentRequest!(d as LanConsentRequest)));
    }
    if (handlers.onSendAwaitingConsent) {
      unsubs.push(
        desktop.onEvent('send-awaiting-consent', (d) =>
          handlers.onSendAwaitingConsent!(d as { sasCode: string; receiverName: string })
        )
      );
    }
    if (handlers.onProgress) {
      unsubs.push(desktop.onEvent('transfer-progress', (d) => handlers.onProgress!(d as LanTransferProgress)));
    }
    if (handlers.onReportReceived) {
      unsubs.push(desktop.onEvent('report-received', (d) => handlers.onReportReceived!(d as LanReceivedReport)));
    }
    unsubs.push(
      desktop.onEvent('photo-received', async (raw) => {
        const rec = raw as {
          dataUrl?: string;
          originalName?: string;
          fileName?: string;
          sizeBytes?: number;
          sha256?: string;
          metadata?: { capturedAt?: number; caption?: string; width?: number; height?: number };
        };
        if (rec?.dataUrl) {
          await savePhotoFromDataUrl({
            dataUrl: rec.dataUrl,
            originalName: rec.originalName || rec.fileName || `LAN_${Date.now()}.jpg`,
            status: 'UNCLASSIFIED',
            reportId: null,
            findingId: null,
            caption: rec.metadata?.caption || '',
            capturedAt: rec.metadata?.capturedAt || Date.now(),
            width: rec.metadata?.width,
            height: rec.metadata?.height,
            sha256: rec.sha256,
            fileSize: rec.sizeBytes,
          });
          window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
          handlers.onPhotoReceived?.();
        }
      })
    );
    if (handlers.onComplete) {
      unsubs.push(desktop.onEvent('transfer-complete', (d) => handlers.onComplete!(d as Record<string, unknown>)));
    }
    if (handlers.onError) {
      unsubs.push(
        desktop.onEvent('transfer-error', (d) =>
          handlers.onError!(d as { direction: string; message: string })
        )
      );
    }
    return () => unsubs.forEach((fn) => fn());
  }

  if (isNativeAndroid()) {
    const add = (ev: string, fn: (data: Record<string, unknown>) => void) => {
      const p = RideLanShare.addListener(ev, fn);
      unsubs.push(() => {
        p.then((h) => h.remove()).catch(() => {});
      });
    };
    if (handlers.onPeersUpdated) {
      add('peers-updated', (d) => handlers.onPeersUpdated!((d.peers || []) as LanPeerDevice[]));
    }
    if (handlers.onConsentRequest) {
      add('consent-request', (d) => handlers.onConsentRequest!(d as unknown as LanConsentRequest));
    }
    if (handlers.onSendAwaitingConsent) {
      add('send-awaiting-consent', (d) =>
        handlers.onSendAwaitingConsent!(d as unknown as { sasCode: string; receiverName: string })
      );
    }
    if (handlers.onProgress) {
      add('transfer-progress', (d) => handlers.onProgress!(d as unknown as LanTransferProgress));
    }
    if (handlers.onReportReceived) {
      add('report-received', (d) => handlers.onReportReceived!(d as unknown as LanReceivedReport));
    }
    add('photo-received', () => {
      window.dispatchEvent(new CustomEvent('rrn_data_reloaded'));
      handlers.onPhotoReceived?.();
    });
    if (handlers.onComplete) {
      add('transfer-complete', (d) => handlers.onComplete!(d));
    }
    if (handlers.onError) {
      add('transfer-error', (d) =>
        handlers.onError!(d as unknown as { direction: string; message: string })
      );
    }
  }

  return () => unsubs.forEach((fn) => fn());
}

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Images,
  Laptop,
  Loader2,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { buildPrintableReportHtml, generateExcelBytes } from '../services/exportService';
import {
  deleteLanReceivedReport,
  getLanLocalInfo,
  isLanShareSupported,
  listLanReceivedReports,
  openLanReceivedReport,
  pickLanReportFiles,
  respondLanConsent,
  sendLanItems,
  stageLanBase64File,
  startLanDiscovery,
  startLanReceiveMode,
  stopLanDiscovery,
  stopLanReceiveMode,
  subscribeLanEvents,
  type LanConsentRequest,
  type LanLocalInfo,
  type LanPeerDevice,
  type LanReceivedReport,
  type LanStagedReportFile,
  type LanTransferProgress,
} from '../services/lanShareService';
import type {
  InspectionArea,
  InspectionFinding,
  InspectionReport,
  PhotoRecord,
} from '../types/models';
import { sanitizeFileName, uint8ToBase64 } from '../utils/fileUtils';
import { useConfirm } from './ui/ConfirmContext';
import { EmptyState, ModalSheet, PageHeader } from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';

interface LanShareScreenProps {
  reports: InspectionReport[];
  areas: InspectionArea[];
  findings: InspectionFinding[];
  unclassifiedPhotos: PhotoRecord[];
  onBack: () => void;
  onOpenUnclassified: () => void;
  onDataChanged: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function LanShareScreen({
  reports,
  areas,
  findings,
  unclassifiedPhotos,
  onBack,
  onOpenUnclassified,
  onDataChanged,
}: LanShareScreenProps) {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const supported = isLanShareSupported();

  const [mode, setMode] = useState<'send' | 'receive'>('send');
  const [localInfo, setLocalInfo] = useState<LanLocalInfo | null>(null);
  const [peers, setPeers] = useState<LanPeerDevice[]>([]);
  const [isScanning, setIsScanning] = useState(false);

  // Send selection state
  const [selectedReportFiles, setSelectedReportFiles] = useState<LanStagedReportFile[]>([]);
  const [photoSourceTab, setPhotoSourceTab] = useState<'unclassified' | 'report_photos'>('unclassified');
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [quickReportId, setQuickReportId] = useState<string>(reports[0]?.id || '');
  const [isStagingReport, setIsStagingReport] = useState(false);
  const [manualIp, setManualIp] = useState('');
  const [manualPort, setManualPort] = useState('48732');
  const [showManualConnect, setShowManualConnect] = useState(false);

  // Transfer live state
  const [isSending, setIsSending] = useState(false);
  const [lastFailedTransfer, setLastFailedTransfer] = useState<{
    targetIp: string;
    targetPort: number;
    peerName: string;
    error: string;
  } | null>(null);
  const [awaitingConsentInfo, setAwaitingConsentInfo] = useState<{
    sasCode: string;
    receiverName: string;
  } | null>(null);
  const [progress, setProgress] = useState<LanTransferProgress | null>(null);
  const [incomingConsent, setIncomingConsent] = useState<LanConsentRequest | null>(null);
  const [receivedReports, setReceivedReports] = useState<LanReceivedReport[]>([]);
  const [lastSummary, setLastSummary] = useState<{
    direction: 'send' | 'receive';
    count: number;
    skippedDuplicates: number;
    totalBytes: number;
    peerName: string;
  } | null>(null);

  // All classified finding photos across reports (so users can share both unclassified AND report evidence photos)
  const reportPhotos: PhotoRecord[] = findings.flatMap((f) => f.photos || []);
  const allShareablePhotos: PhotoRecord[] = [
    ...unclassifiedPhotos,
    ...reportPhotos.filter((rp) => !unclassifiedPhotos.some((up) => up.id === rp.id)),
  ];
  const visiblePhotos = photoSourceTab === 'unclassified' ? unclassifiedPhotos : reportPhotos;

  const refreshVaults = async () => {
    if (!supported) return;
    const [info, reps] = await Promise.all([getLanLocalInfo(), listLanReceivedReports()]);
    setLocalInfo(info);
    setReceivedReports(reps);
  };

  useEffect(() => {
    refreshVaults().catch(() => {});
    if (!supported) return;

    const unsubscribe = subscribeLanEvents({
      onPeersUpdated: (list) => setPeers(list),
      onConsentRequest: (req) => setIncomingConsent(req),
      onSendAwaitingConsent: (info) => setAwaitingConsentInfo(info),
      onProgress: (prog) => {
        setAwaitingConsentInfo(null);
        setProgress(prog);
      },
      onReportReceived: (rep) => {
        setReceivedReports((prev) => [rep, ...prev.filter((r) => r.id !== rep.id)]);
      },
      onPhotoReceived: () => {
        onDataChanged().catch(() => {});
      },
      onComplete: (summary) => {
        setAwaitingConsentInfo(null);
        setProgress(null);
        setIsSending(false);
        const items = Array.isArray(summary.items) ? summary.items : [];
        const skippedDuplicates = items.filter(
          (it: unknown) => Boolean((it as { duplicateSkipped?: boolean })?.duplicateSkipped)
        ).length;
        const dir = summary.direction === 'receive' ? 'receive' : 'send';
        setLastFailedTransfer(null);
        setLastSummary({
          direction: dir,
          count: items.length,
          skippedDuplicates,
          totalBytes: Number(summary.totalBytes || 0),
          peerName: String(
            dir === 'receive' ? summary.senderName || '' : summary.receiverName || ''
          ),
        });
        refreshVaults().catch(() => {});
        onDataChanged().catch(() => {});
        const dupNote =
          skippedDuplicates > 0 ? ` (${skippedDuplicates} tệp trùng SHA-256 đã tự bỏ qua)` : '';
        showToast(
          dir === 'receive'
            ? `Đã nhận thành công ${items.length} tệp (SHA-256 hợp lệ 100%)${dupNote}.`
            : `Đã gửi thành công ${items.length} tệp (SHA-256 khớp 100%)${dupNote}.`,
          'success',
          4500
        );
      },
      onError: (err) => {
        setAwaitingConsentInfo(null);
        setProgress(null);
        setIsSending(false);
        showToast(err.message, 'error', 5000);
      },
    });

    return () => {
      unsubscribe();
      stopLanDiscovery().catch(() => {});
      stopLanReceiveMode().catch(() => {});
    };
  }, [supported]);

  // Auto-start discovery when on Send tab
  useEffect(() => {
    if (!supported) return;
    if (mode === 'send') {
      setIsScanning(true);
      startLanDiscovery()
        .then((list) => setPeers(list))
        .catch(() => {})
        .finally(() => setIsScanning(false));
      return () => {
        stopLanDiscovery().catch(() => {});
      };
    }
  }, [mode, supported]);

  const handleToggleReceive = async () => {
    try {
      if (localInfo?.receiveActive) {
        await stopLanReceiveMode();
        await refreshVaults();
        showToast('Đã tắt chế độ nhận dữ liệu.', 'info');
      } else {
        const info = await startLanReceiveMode();
        setLocalInfo(info);
        showToast('Đã bật chế độ nhận dữ liệu trên mạng Wi-Fi nội bộ.', 'success');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể đổi trạng thái nhận.', 'error');
    }
  };

  const handlePickReports = async () => {
    try {
      const picked = await pickLanReportFiles();
      if (picked.length > 0) {
        setSelectedReportFiles((prev) => [...prev, ...picked]);
        showToast(`Đã chọn ${picked.length} tệp báo cáo để chia sẻ.`, 'success', 2500);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể chọn tệp báo cáo.', 'error');
    }
  };

  const handleAttachGeneratedReport = async (format: 'excel' | 'word') => {
    const rep = reports.find((r) => r.id === quickReportId) || reports[0];
    if (!rep) return;
    setIsStagingReport(true);
    try {
      const repAreas = areas.filter((a) => a.reportId === rep.id);
      const repFindings = findings.filter((f) => f.reportId === rep.id);
      const safe = sanitizeFileName(rep.title, 'RideReport');

      if (format === 'excel') {
        const bytes = await generateExcelBytes(rep, repAreas, repFindings);
        const fileName = `${safe}_V1.xlsx`;
        const staged = await stageLanBase64File({
          fileName,
          base64Data: uint8ToBase64(bytes),
          category: 'report',
        });
        setSelectedReportFiles((prev) => [
          ...prev,
          {
            filePath: staged.filePath,
            fileName,
            sizeBytes: staged.sizeBytes,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            category: 'report',
          },
        ]);
      } else {
        const html = await buildPrintableReportHtml(rep, repAreas, repFindings);
        const bytes = new TextEncoder().encode('\uFEFF' + html);
        const fileName = `${safe}.doc`;
        const staged = await stageLanBase64File({
          fileName,
          base64Data: uint8ToBase64(bytes),
          category: 'report',
        });
        setSelectedReportFiles((prev) => [
          ...prev,
          {
            filePath: staged.filePath,
            fileName,
            sizeBytes: staged.sizeBytes,
            mimeType: 'application/msword',
            category: 'report',
          },
        ]);
      }
      showToast(`Đã chuẩn bị báo cáo ${format.toUpperCase()} để chia sẻ.`, 'success', 2500);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể tạo tệp báo cáo.', 'error');
    } finally {
      setIsStagingReport(false);
    }
  };

  const togglePhoto = (id: string) => {
    setSelectedPhotoIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allPhotosSelected =
    visiblePhotos.length > 0 && visiblePhotos.every((p) => selectedPhotoIds.includes(p.id));

  const totalSelectedCount = selectedReportFiles.length + selectedPhotoIds.length;

  const handleSendToPeer = async (targetIp: string, targetPort: number, peerName = targetIp) => {
    if (isSending) return;
    if (totalSelectedCount === 0) {
      showToast('Hãy chọn ít nhất 1 báo cáo hoặc ảnh trước khi gửi.', 'warning');
      return;
    }
    setIsSending(true);
    setLastSummary(null);
    setLastFailedTransfer(null);
    try {
      const photos = allShareablePhotos.filter((p) => selectedPhotoIds.includes(p.id));
      await sendLanItems({
        targetIp: targetIp.trim(),
        targetPort,
        reportFiles: selectedReportFiles,
        unclassifiedPhotos: photos,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gửi dữ liệu thất bại.';
      setIsSending(false);
      setAwaitingConsentInfo(null);
      setProgress(null);
      setLastFailedTransfer({
        targetIp: targetIp.trim(),
        targetPort,
        peerName,
        error: msg,
      });
      showToast(msg, 'error', 5000);
    }
  };

  const handleConsentDecision = async (accepted: boolean) => {
    if (!incomingConsent) return;
    const tid = incomingConsent.transferId;
    setIncomingConsent(null);
    await respondLanConsent(tid, accepted);
    if (!accepted) {
      showToast('Đã từ chối yêu cầu kết nối.', 'info');
    }
  };

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title="Chia Sẻ Dữ Liệu Trực Tiếp (Wi-Fi / LAN)"
        subtitle="Android ↔ Android • Android ↔ Windows • Windows ↔ Windows • Không Cloud • Mã hóa AES-256-GCM"
        onBack={onBack}
        right={
          <div className="inline-flex rounded-xl border border-subtle bg-surface-subtle p-1">
            <button
              type="button"
              onClick={() => setMode('send')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                mode === 'send'
                  ? 'bg-accent text-accent-fg shadow-sm'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              Chia sẻ
            </button>
            <button
              type="button"
              onClick={() => setMode('receive')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                mode === 'receive'
                  ? 'bg-accent text-accent-fg shadow-sm'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              Nhận
            </button>
          </div>
        }
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {!supported ? (
          <EmptyState
            icon={<Wifi className="w-7 h-7" />}
            title="Chia sẻ LAN trực tiếp hỗ trợ trên Android APK & Windows Desktop"
            description="Trình duyệt Web không cho phép mở cổng TCP/UDP mạng nội bộ trực tiếp. Vui lòng mở ứng dụng Ride Report Notes trên điện thoại Android hoặc Windows Desktop để chia sẻ trực tiếp không cần Internet."
          />
        ) : (
          <>
            {/* Live Transfer Progress / Awaiting Consent / Completion Banner */}
            {awaitingConsentInfo && (
              <div className="rrn-card rounded-3xl p-4 border-accent-border bg-accent-soft/50 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
                <div className="flex items-center gap-3">
                  <Loader2 className="w-5 h-5 animate-spin text-accent-text shrink-0" />
                  <div>
                    <div className="text-sm font-extrabold text-primary">
                      Đang chờ "{awaitingConsentInfo.receiverName}" bấm Đồng ý nhận...
                    </div>
                    <div className="text-xs text-secondary mt-0.5">
                      Đối chiếu mã xác thực 6 số trên cả hai thiết bị:{' '}
                      <strong className="font-mono text-base text-accent-text tracking-widest">
                        {awaitingConsentInfo.sasCode}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {progress && (
              <div className="rrn-card rounded-3xl p-4 space-y-2.5 border-accent-border">
                <div className="flex items-center justify-between text-xs font-bold text-primary">
                  <span className="truncate">
                    {progress.direction === 'send' ? 'Đang gửi' : 'Đang nhận'} ({progress.fileIndex}/
                    {progress.totalFiles}): {progress.currentFile}
                  </span>
                  <span className="tabular-nums shrink-0 ml-2">{progress.percent}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-surface-subtle overflow-hidden border border-subtle">
                  <div
                    className="h-full bg-accent transition-all duration-150"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
                <div className="text-[11px] text-muted flex justify-between">
                  <span>Mã hóa ECDH P-256 + AES-256-GCM • Kiểm tra SHA-256</span>
                  <span>
                    {formatBytes(progress.transferredBytes)} / {formatBytes(progress.totalBytes)}
                  </span>
                </div>
              </div>
            )}

            {lastFailedTransfer && !isSending && !progress && (
              <div className="rounded-3xl p-4 bg-[var(--rrn-danger-bg)] border border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs sm:text-sm min-w-0 flex-1">
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-extrabold">
                      Mất kết nối hoặc truyền thất bại tới {lastFailedTransfer.peerName} (
                      {lastFailedTransfer.targetIp}:{lastFailedTransfer.targetPort})
                    </div>
                    <div className="text-xs opacity-90 mt-0.5 break-words">
                      {lastFailedTransfer.error}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleSendToPeer(
                        lastFailedTransfer.targetIp,
                        lastFailedTransfer.targetPort,
                        lastFailedTransfer.peerName
                      )
                    }
                    className="min-h-[40px] px-4 rounded-xl bg-accent text-accent-fg text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Thử gửi lại
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastFailedTransfer(null)}
                    className="text-xs font-bold underline px-1"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            )}

            {lastSummary && !progress && (
              <div className="rounded-3xl p-4 bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)] text-[var(--rrn-success-text)] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    {lastSummary.direction === 'send' ? 'Đã gửi' : 'Đã nhận'} thành công{' '}
                    {lastSummary.count} tệp ({formatBytes(lastSummary.totalBytes)}) • SHA-256 khớp
                    100%
                    {lastSummary.skippedDuplicates > 0
                      ? ` • ${lastSummary.skippedDuplicates} tệp trùng tự bỏ qua`
                      : ''}
                    {lastSummary.peerName ? ` • Đối tác: ${lastSummary.peerName}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setLastSummary(null)}
                  className="text-xs font-bold underline"
                >
                  Đóng
                </button>
              </div>
            )}

            {/* ==================== TAB 1: SEND (CHIA SẺ) ==================== */}
            {mode === 'send' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left: Select Reports & Unclassified Photos */}
                <div className="lg:col-span-7 space-y-4">
                  {/* 1. Reports (Word / Excel / PDF) */}
                  <section className="rrn-card rounded-3xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-extrabold text-primary flex items-center gap-2">
                          <FileSpreadsheet className="w-5 h-5 text-accent-text" />
                          1. Báo cáo cần chia sẻ (Word, Excel, PDF)
                        </h2>
                        <p className="text-xs text-muted mt-0.5">
                          Hỗ trợ nhiều file cùng lúc, không nén giảm chất lượng, không xóa dữ liệu gốc.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handlePickReports}
                        className="min-h-[40px] px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <FileText className="w-4 h-4" />
                        Chọn File Từ Máy
                      </button>
                    </div>

                    {/* Quick export & attach from existing inspection reports */}
                    {reports.length > 0 && (
                      <div className="rounded-2xl p-3 bg-surface-subtle border border-subtle flex flex-col sm:flex-row gap-2">
                        <select
                          value={quickReportId}
                          onChange={(e) => setQuickReportId(e.target.value)}
                          className="flex-1 min-h-[40px] rrn-input rounded-xl px-3 text-xs font-semibold"
                        >
                          {reports.map((r) => (
                            <option key={r.id} value={r.id}>
                              [{r.unit}] {r.title} ({r.date})
                            </option>
                          ))}
                        </select>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={isStagingReport}
                            onClick={() => handleAttachGeneratedReport('excel')}
                            className="min-h-[40px] px-3 rounded-xl border border-strong bg-surface text-xs font-bold text-primary"
                          >
                            + Excel
                          </button>
                          <button
                            type="button"
                            disabled={isStagingReport}
                            onClick={() => handleAttachGeneratedReport('word')}
                            className="min-h-[40px] px-3 rounded-xl border border-strong bg-surface text-xs font-bold text-primary"
                          >
                            + Word
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Attach from Received Reports Vault too */}
                    {receivedReports.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {receivedReports.slice(0, 6).map((rr) => {
                          const added = selectedReportFiles.some((f) => f.filePath === rr.filePath);
                          return (
                            <button
                              key={rr.id}
                              type="button"
                              onClick={() => {
                                if (added) return;
                                setSelectedReportFiles((prev) => [
                                  ...prev,
                                  {
                                    filePath: rr.filePath,
                                    fileName: rr.fileName,
                                    sizeBytes: rr.sizeBytes,
                                    mimeType: rr.mimeType,
                                    category: 'report',
                                  },
                                ]);
                              }}
                              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border ${
                                added
                                  ? 'bg-accent-soft border-accent-border text-accent-text'
                                  : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                              }`}
                            >
                              {added ? '✓ ' : '+ '}
                              {rr.fileName}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {selectedReportFiles.length > 0 && (
                      <div className="space-y-1.5">
                        {selectedReportFiles.map((f, idx) => (
                          <div
                            key={`${f.filePath}-${idx}`}
                            className="rounded-xl px-3 py-2 bg-surface-subtle border border-subtle flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-primary truncate">{f.fileName}</div>
                              <div className="text-muted">{formatBytes(f.sizeBytes)}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedReportFiles((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label="Bỏ chọn tệp"
                              className="w-8 h-8 rounded-lg text-muted hover:text-[var(--rrn-danger-text)] flex items-center justify-center"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* 2. Photos (Unclassified + Report Evidence Photos) */}
                  <section className="rrn-card rounded-3xl p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-extrabold text-primary flex items-center gap-2">
                          <Images className="w-5 h-5 text-accent-text" />
                          2. Hình ảnh cần chia sẻ ({selectedPhotoIds.length} đã chọn)
                        </h2>
                        <p className="text-xs text-muted mt-0.5">
                          Giữ nguyên 100% chất lượng gốc & metadata. Chống trùng SHA-256, không xóa ảnh nguồn.
                        </p>
                      </div>
                      {visiblePhotos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const visibleIds = visiblePhotos.map((p) => p.id);
                            if (allPhotosSelected) {
                              setSelectedPhotoIds((prev) =>
                                prev.filter((id) => !visibleIds.includes(id))
                              );
                            } else {
                              setSelectedPhotoIds((prev) =>
                                Array.from(new Set([...prev, ...visibleIds]))
                              );
                            }
                          }}
                          className="min-h-[38px] px-3 rounded-xl border border-subtle bg-surface-subtle text-xs font-bold text-secondary inline-flex items-center gap-1.5"
                        >
                          {allPhotosSelected ? (
                            <CheckSquare className="w-4 h-4 text-accent-text" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                          {allPhotosSelected ? 'Bỏ chọn mục này' : 'Chọn tất cả'}
                        </button>
                      )}
                    </div>

                    <div className="inline-flex rounded-xl border border-subtle bg-surface-subtle p-1">
                      <button
                        type="button"
                        onClick={() => setPhotoSourceTab('unclassified')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors ${
                          photoSourceTab === 'unclassified'
                            ? 'bg-accent text-accent-fg shadow-sm'
                            : 'text-secondary hover:text-primary'
                        }`}
                      >
                        Chưa phân loại ({unclassifiedPhotos.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPhotoSourceTab('report_photos')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors ${
                          photoSourceTab === 'report_photos'
                            ? 'bg-accent text-accent-fg shadow-sm'
                            : 'text-secondary hover:text-primary'
                        }`}
                      >
                        Ảnh báo cáo ({reportPhotos.length})
                      </button>
                    </div>

                    {visiblePhotos.length === 0 ? (
                      <p className="text-xs text-muted bg-surface-subtle border border-subtle rounded-2xl p-4">
                        {photoSourceTab === 'unclassified'
                          ? 'Kho ảnh chưa phân loại đang trống.'
                          : 'Chưa có ảnh đính kèm trong các báo cáo hiện tại.'}
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 max-h-64 overflow-y-auto pr-1">
                        {visiblePhotos.map((p) => {
                          const selected = selectedPhotoIds.includes(p.id);
                          const src =
                            p.thumbDisplayUrl || p.displayUrl || p.thumbnail || p.originalDataUrl;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => togglePhoto(p.id)}
                              className={`relative aspect-square rounded-xl overflow-hidden border-2 transition-all bg-surface-subtle ${
                                selected
                                  ? 'border-accent ring-2 ring-accent/40 scale-[0.97]'
                                  : 'border-subtle hover:border-strong'
                              }`}
                            >
                              {src && (
                                <img
                                  src={src}
                                  alt={p.originalName}
                                  className="w-full h-full object-cover"
                                />
                              )}
                              <div
                                className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center border-2 ${
                                  selected
                                    ? 'bg-accent border-accent text-accent-fg'
                                    : 'bg-slate-900/70 border-white/80 text-transparent'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>

                {/* Right: Nearby Devices Discovery & Send */}
                <div className="lg:col-span-5 space-y-4">
                  <section className="rrn-card rounded-3xl p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-extrabold text-primary flex items-center gap-2">
                          <Wifi className="w-5 h-5 text-accent-text" />
                          3. Thiết bị gần đây cùng Wi-Fi
                        </h2>
                        <p className="text-xs text-muted mt-0.5">
                          Thiết bị nhận cần mở mục <strong>Chia sẻ dữ liệu → Nhận</strong>.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsScanning(true);
                          stopLanDiscovery()
                            .then(() => startLanDiscovery())
                            .then((list) => setPeers(list))
                            .finally(() => setIsScanning(false));
                        }}
                        className="w-10 h-10 rounded-xl border border-subtle bg-surface-subtle text-secondary flex items-center justify-center"
                        aria-label="Quét lại thiết bị"
                      >
                        <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin' : ''}`} />
                      </button>
                    </div>

                    <div className="rounded-2xl px-3.5 py-2.5 bg-surface-subtle border border-subtle text-xs font-semibold text-secondary flex items-center justify-between">
                      <span>Đã chọn gửi:</span>
                      <span className="font-extrabold text-primary">
                        {selectedReportFiles.length} báo cáo • {selectedPhotoIds.length} ảnh
                      </span>
                    </div>

                    {peers.length === 0 ? (
                      <div className="rounded-2xl p-6 bg-surface-subtle border border-subtle text-center space-y-2">
                        <Radio className="w-7 h-7 mx-auto text-accent-text animate-pulse" />
                        <p className="text-sm font-bold text-primary">
                          Đang dò tìm thiết bị trên mạng nội bộ...
                        </p>
                        <p className="text-xs text-muted leading-relaxed">
                          Đảm bảo thiết bị nhận (Android hoặc Windows) đã kết nối cùng Wi-Fi / Hotspot và bật <strong>Chế độ nhận</strong>.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {peers.map((peer) => (
                          <div
                            key={peer.deviceId}
                            className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-xl bg-accent-soft border border-accent-border text-accent-text flex items-center justify-center shrink-0">
                                {peer.platform === 'windows' ? (
                                  <Laptop className="w-5 h-5" />
                                ) : (
                                  <Smartphone className="w-5 h-5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-extrabold text-primary truncate">
                                  {peer.deviceName}
                                </div>
                                <div className="text-xs text-muted">
                                  {peer.platform === 'windows' ? 'Windows Desktop' : 'Android'} •{' '}
                                  {peer.ip}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={isSending || totalSelectedCount === 0}
                              onClick={() => handleSendToPeer(peer.ip, peer.tcpPort, peer.deviceName)}
                              className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-45 text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Gửi ngay
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Manual IP fallback for restricted Hotspot networks */}
                    <div className="pt-2 border-t border-subtle">
                      <button
                        type="button"
                        onClick={() => setShowManualConnect((v) => !v)}
                        className="text-xs font-bold text-accent-text hover:underline"
                      >
                        {showManualConnect
                          ? 'Ẩn kết nối bằng địa chỉ IP'
                          : 'Không thấy thiết bị? Nhập IP thủ công (Hotspot)'}
                      </button>
                      {showManualConnect && (
                        <div className="mt-2.5 flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={manualIp}
                            onChange={(e) => setManualIp(e.target.value)}
                            placeholder="VD: 192.168.43.1"
                            className="flex-1 min-h-[42px] rrn-input rounded-xl px-3 text-xs font-mono"
                          />
                          <input
                            type="number"
                            value={manualPort}
                            onChange={(e) => setManualPort(e.target.value)}
                            className="w-24 min-h-[42px] rrn-input rounded-xl px-3 text-xs font-mono"
                          />
                          <button
                            type="button"
                            disabled={isSending || !manualIp.trim() || totalSelectedCount === 0}
                            onClick={() =>
                              handleSendToPeer(manualIp.trim(), Number(manualPort) || 48732)
                            }
                            className="min-h-[42px] px-4 rounded-xl bg-accent text-accent-fg text-xs font-bold disabled:opacity-45"
                          >
                            Gửi
                          </button>
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            )}

            {/* ==================== TAB 2: RECEIVE (NHẬN DỮ LIỆU) ==================== */}
            {mode === 'receive' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Receive Control Card */}
                <section className="lg:col-span-5 rrn-card rounded-3xl p-5 space-y-4">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${
                        localInfo?.receiveActive
                          ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                          : 'bg-surface-subtle border-subtle text-muted'
                      }`}
                    >
                      <Radio
                        className={`w-6 h-6 ${localInfo?.receiveActive ? 'animate-pulse' : ''}`}
                      />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-base font-extrabold text-primary truncate">
                        {localInfo?.deviceName || 'Thiết bị này'}
                      </h2>
                      <p className="text-xs text-muted">
                        {localInfo?.receiveActive
                          ? `Đang mở chế độ nhận • Cổng ${localInfo.tcpPort}`
                          : 'Chế độ nhận đang tắt (thiết bị lạ không thể kết nối)'}
                      </p>
                    </div>
                  </div>

                  {localInfo?.addresses && localInfo.addresses.length > 0 && (
                    <div className="rounded-2xl p-3 bg-surface-subtle border border-subtle text-xs font-mono flex items-center justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="text-muted font-sans font-bold">
                          Địa chỉ IP Wi-Fi / Hotspot:
                        </div>
                        <div className="text-primary font-bold break-all">
                          {localInfo.addresses.join('  •  ')}
                          {localInfo.tcpPort ? ` (Port ${localInfo.tcpPort})` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const primaryIp = localInfo.addresses[0];
                          navigator.clipboard?.writeText(primaryIp).catch(() => {});
                          showToast(`Đã sao chép IP: ${primaryIp}`, 'success', 2000);
                        }}
                        aria-label="Sao chép IP"
                        className="min-h-[38px] px-3 rounded-xl border border-strong bg-surface text-primary font-sans text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Chép IP
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleReceive}
                    className={`w-full min-h-[48px] rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 transition-colors ${
                      localInfo?.receiveActive
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-accent hover:bg-accent-hover text-accent-fg shadow-sm'
                    }`}
                  >
                    <Radio className="w-5 h-5" />
                    {localInfo?.receiveActive ? 'Tắt Chế Độ Nhận' : 'Bật Chế Độ Nhận Dữ Liệu'}
                  </button>

                  <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle text-xs text-secondary space-y-1.5 leading-relaxed">
                    <div className="font-bold text-primary flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[var(--rrn-success-text)]" />
                      Cam kết bảo mật & lưu trữ đúng kho
                    </div>
                    <p>• Luôn yêu cầu bạn bấm <strong>Đồng ý</strong> và đối chiếu mã 6 số trước khi nhận.</p>
                    <p>• Báo cáo (Word, Excel, PDF) → <strong>Kho báo cáo đã nhận</strong> (không ghi đè file trùng).</p>
                    <p>• Hình ảnh → <strong>Kho ảnh chưa phân loại</strong> (giữ 100% chất lượng gốc, không tự phân loại).</p>
                  </div>

                  <button
                    type="button"
                    onClick={onOpenUnclassified}
                    className="w-full min-h-[44px] rounded-2xl border border-strong bg-surface hover:bg-surface-subtle text-primary text-xs font-bold inline-flex items-center justify-center gap-2"
                  >
                    <Images className="w-4 h-4 text-accent-text" />
                    Mở Kho Ảnh Chưa Phân Loại ({unclassifiedPhotos.length} ảnh)
                  </button>
                </section>

                {/* Received Reports Vault */}
                <section className="lg:col-span-7 rrn-card rounded-3xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-extrabold text-primary flex items-center gap-2">
                        <Share2 className="w-5 h-5 text-accent-text" />
                        Kho Báo Cáo Đã Nhận ({receivedReports.length})
                      </h2>
                      <p className="text-xs text-muted mt-0.5">
                        Word (.doc/.docx), Excel (.xls/.xlsx), PDF nhận trực tiếp qua Wi-Fi • Đã xác minh SHA-256.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => refreshVaults()}
                      aria-label="Làm mới danh sách"
                      className="w-10 h-10 rounded-xl border border-subtle bg-surface-subtle text-secondary flex items-center justify-center"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>

                  {receivedReports.length === 0 ? (
                    <EmptyState
                      icon={<FileText className="w-6 h-6" />}
                      title="Chưa có báo cáo nào được nhận"
                      description="Bật Chế độ nhận và gửi file Word, Excel hoặc PDF từ thiết bị Android/Windows khác cùng mạng Wi-Fi."
                    />
                  ) : (
                    <div className="space-y-2.5">
                      {receivedReports.map((rep) => (
                        <div
                          key={rep.id}
                          className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-extrabold text-primary truncate">
                              {rep.fileName}
                            </div>
                            <div className="text-xs text-muted mt-0.5">
                              {formatBytes(rep.sizeBytes)} • Từ: {rep.senderName || 'LAN Peer'} •{' '}
                              {new Date(rep.receivedAt).toLocaleString('vi-VN')}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--rrn-success-text)] mt-0.5 truncate">
                              SHA-256: {rep.sha256.slice(0, 24)}...
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                openLanReceivedReport(rep).catch((e) =>
                                  showToast(e instanceof Error ? e.message : 'Không thể mở tệp.', 'error')
                                )
                              }
                              className="min-h-[38px] px-3.5 rounded-xl bg-accent text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Mở
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await confirm({
                                  title: 'Xóa tệp báo cáo đã nhận?',
                                  message: `Xóa "${rep.fileName}" khỏi Kho báo cáo đã nhận?`,
                                  confirmLabel: 'Xóa',
                                  tone: 'danger',
                                });
                                if (!ok) return;
                                await deleteLanReceivedReport(rep.id);
                                await refreshVaults();
                                showToast('Đã xóa tệp khỏi Kho báo cáo đã nhận.', 'info');
                              }}
                              aria-label="Xóa tệp báo cáo"
                              className="w-9 h-9 rounded-xl border border-subtle bg-surface hover:bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)] flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </div>

      {/* Explicit Receiver Consent Modal (NEVER auto-accepts!) */}
      <ModalSheet
        open={incomingConsent !== null}
        disableClose
        onClose={() => handleConsentDecision(false)}
        title="Yêu Cầu Chia Sẻ Dữ Liệu Đến"
        subtitle={
          incomingConsent
            ? `Từ: ${incomingConsent.senderName} (${incomingConsent.senderPlatform}) • IP ${incomingConsent.senderIp}`
            : undefined
        }
        footer={
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => handleConsentDecision(false)}
              className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary text-sm font-bold"
            >
              Từ Chối
            </button>
            <button
              type="button"
              onClick={() => handleConsentDecision(true)}
              className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold"
            >
              Đồng Ý Nhận
            </button>
          </div>
        }
      >
        {incomingConsent && (
          <div className="space-y-4">
            <div className="rounded-2xl p-4 bg-accent-soft border border-accent-border text-center">
              <div className="text-xs font-bold text-secondary">
                Mã xác thực kết nối mã hóa (đối chiếu với máy gửi)
              </div>
              <div className="text-3xl font-black font-mono tracking-[0.25em] text-accent-text mt-1">
                {incomingConsent.sasCode}
              </div>
            </div>

            <div className="text-xs font-bold text-secondary">
              Danh sách tệp đề nghị ({incomingConsent.items.length} tệp •{' '}
              {formatBytes(incomingConsent.totalBytes)}):
            </div>
            <div className="max-h-52 overflow-y-auto space-y-1.5">
              {incomingConsent.items.map((item) => (
                <div
                  key={item.itemId}
                  className="rounded-xl px-3 py-2 bg-surface-subtle border border-subtle flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-primary truncate">{item.fileName}</div>
                    <div className="text-muted">
                      {item.category === 'report'
                        ? 'Lưu vào: Kho báo cáo đã nhận'
                        : 'Lưu vào: Kho ảnh chưa phân loại (chất lượng gốc)'}
                    </div>
                  </div>
                  <span className="font-semibold text-secondary shrink-0">
                    {formatBytes(item.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </ModalSheet>
    </div>
  );
}

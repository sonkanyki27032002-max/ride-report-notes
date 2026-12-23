import { useMemo, useState } from 'react';
import {
  Archive,
  Download,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDriveDownload,
  Images,
  Loader2,
  Printer,
  Share2,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { isNativeAndroid } from '../native/plugins';
import { createAndSaveFullZipBackup } from '../services/backupService';
import {
  buildPrintableReportHtml,
  exportReportExcel,
  exportReportPhotosZip,
  exportReportWord,
  exportSingleReportPackageZip,
  type SaveDestination,
} from '../services/exportService';
import { getUserProfile } from '../services/repository';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type InspectionReport,
} from '../types/models';
import {
  EmptyState,
  ImageLightbox,
  ModalSheet,
  PageHeader,
  PriorityBadge,
  PriorityKpiGrid,
} from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';

interface ExportCenterProps {
  reports: InspectionReport[];
  areas: InspectionArea[];
  findings: InspectionFinding[];
}

type ExportActionKey = 'excel' | 'word' | 'photos' | 'package' | 'fullzip' | 'print';

export function ExportCenter({ reports, areas, findings }: ExportCenterProps) {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const nativeAndroid = isNativeAndroid();

  const [selectedReportId, setSelectedReportId] = useState<string>(reports[0]?.id || '');
  const [destination, setDestination] = useState<SaveDestination>('SAF');
  const [busyKey, setBusyKey] = useState<ExportActionKey | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState<'summary' | 'findings'>('summary');
  const [previewAreaFilter, setPreviewAreaFilter] = useState<string>('ALL');
  const [zoomPhoto, setZoomPhoto] = useState<{ src: string; caption?: string } | null>(null);

  const selectedReport = useMemo(
    () => reports.find((r) => r.id === selectedReportId) || reports[0] || null,
    [reports, selectedReportId]
  );

  const reportAreas = useMemo(
    () => (selectedReport ? areas.filter((a) => a.reportId === selectedReport.id) : []),
    [areas, selectedReport]
  );

  const reportFindings = useMemo(
    () => (selectedReport ? findings.filter((f) => f.reportId === selectedReport.id) : []),
    [findings, selectedReport]
  );

  const priorityCounts = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    let p4 = 0;
    for (const f of reportFindings) {
      const p = normalizePriority(f.priority);
      if (p === 'TYPE 1') p1++;
      else if (p === 'TYPE 2') p2++;
      else if (p === 'THEO DÕI') p4++;
      else p3++;
    }
    return { p1, p2, p3, p4 };
  }, [reportFindings]);

  const areaSummaryRows = useMemo(() => {
    const uniqueNames = Array.from(
      new Set([
        ...reportAreas.map((a) => a.name.trim()),
        ...reportFindings.map((f) => f.areaName.trim()),
      ])
    ).filter(Boolean);

    return uniqueNames.map((name, idx) => {
      const areaObj = reportAreas.find((a) => a.name.trim() === name);
      const list = reportFindings.filter((f) => f.areaName.trim() === name);
      const t1 = list.filter((f) => normalizePriority(f.priority) === 'TYPE 1').length;
      const t2 = list.filter((f) => normalizePriority(f.priority) === 'TYPE 2').length;
      const t3 = list.filter((f) => normalizePriority(f.priority) === 'TYPE 3').length;
      const td = list.filter((f) => normalizePriority(f.priority) === 'THEO DÕI').length;
      const grade = t1 > 0 ? 'C' : t2 > 0 ? 'B' : 'A';
      return {
        index: idx + 1,
        name,
        date: areaObj?.date || selectedReport?.date || '',
        t1,
        t2,
        t3,
        td,
        total: list.length,
        grade,
      };
    });
  }, [reportAreas, reportFindings, selectedReport]);

  const previewFindings = useMemo(() => {
    if (previewAreaFilter === 'ALL') return reportFindings;
    return reportFindings.filter((f) => f.areaName.trim() === previewAreaFilter);
  }, [reportFindings, previewAreaFilter]);

  const runAction = async (
    key: ExportActionKey,
    fn: () => Promise<{ saved?: boolean; cancelled?: boolean; message: string }>
  ) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      const res = await fn();
      if (res.cancelled) {
        showToast(res.message, 'info');
      } else if (res.saved) {
        showToast(res.message, 'success');
      } else {
        showToast(res.message, 'warning');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Xuất dữ liệu thất bại.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePrintReport = async () => {
    if (!selectedReport || busyKey) return;
    setBusyKey('print');
    try {
      const html = await buildPrintableReportHtml(selectedReport, reportAreas, reportFindings);
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);

      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc || !iframe.contentWindow) {
        document.body.removeChild(iframe);
        showToast('Trình duyệt không hỗ trợ in trực tiếp. Vui lòng xuất file Word (.doc) hoặc Excel.', 'warning');
        return;
      }
      doc.open();
      doc.write(html);
      doc.close();

      window.setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          window.setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          }, 1500);
        }
      }, 300);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể chuẩn bị bản in PDF.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const exportActions: Array<{
    key: ExportActionKey;
    title: string;
    desc: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
    accentClass: string;
    disabled: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'excel',
      title: 'Xuất Excel Chuẩn Sun Group',
      desc: 'Đủ sheet Tổng Hợp, Tất Cả Phát Hiện & từng khu vực kèm ảnh nhúng độ nét cao.',
      badge: '.XLSX',
      icon: FileSpreadsheet,
      accentClass:
        'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]',
      disabled: !selectedReport,
      onClick: () =>
        selectedReport &&
        runAction('excel', () =>
          exportReportExcel(selectedReport, reportAreas, reportFindings, destination)
        ),
    },
    {
      key: 'word',
      title: 'Xuất Báo Cáo Word',
      desc: 'Tài liệu định dạng bảng theo khu vực kèm màu ưu tiên Type 1/2/3/Theo Dõi.',
      badge: '.DOC',
      icon: FileText,
      accentClass:
        'bg-[var(--rrn-info-bg)] border-[var(--rrn-info-border)] text-[var(--rrn-info-text)]',
      disabled: !selectedReport,
      onClick: () =>
        selectedReport &&
        runAction('word', () =>
          exportReportWord(selectedReport, reportAreas, reportFindings, destination)
        ),
    },
    {
      key: 'package',
      title: 'Gói Báo Cáo Trọn Bộ',
      desc: 'Gồm Excel + JSON khôi phục + thư mục ảnh của riêng báo cáo đang chọn.',
      badge: '.ZIP',
      icon: FileArchive,
      accentClass:
        'bg-[var(--rrn-p4-bg)] border-[var(--rrn-p4-border)] text-[var(--rrn-p4-text)]',
      disabled: !selectedReport,
      onClick: () =>
        selectedReport &&
        runAction('package', async () => {
          const prof = await getUserProfile();
          return exportSingleReportPackageZip(
            selectedReport,
            reportAreas,
            reportFindings,
            prof,
            destination
          );
        }),
    },
    {
      key: 'photos',
      title: 'Xuất Toàn Bộ Ảnh Báo Cáo',
      desc: 'Nén tất cả ảnh hiện trường (không giới hạn số lượng) phân theo thư mục khu vực.',
      badge: 'PHOTOS ZIP',
      icon: Images,
      accentClass:
        'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]',
      disabled: !selectedReport,
      onClick: () =>
        selectedReport &&
        runAction('photos', () =>
          exportReportPhotosZip(selectedReport, reportFindings, destination)
        ),
    },
    {
      key: 'print',
      title: 'In Báo Cáo / Lưu PDF',
      desc: 'Tạo trang in báo cáo kiểm tra đầy đủ (không in giao diện ứng dụng).',
      badge: 'PDF / PRINT',
      icon: Printer,
      accentClass: 'bg-surface-subtle border-subtle text-primary',
      disabled: !selectedReport,
      onClick: handlePrintReport,
    },
    {
      key: 'fullzip',
      title: 'Sao Lưu Toàn Bộ Dữ Liệu (ZIP v3)',
      desc: 'Sao lưu toàn bộ báo cáo, khu vực, ảnh đã & chưa phân loại kèm SHA-256.',
      badge: 'FULL BACKUP',
      icon: Archive,
      accentClass: 'bg-accent-soft border-accent-border text-accent-text',
      disabled: false,
      onClick: () => runAction('fullzip', () => createAndSaveFullZipBackup(destination)),
    },
  ];

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title={t.exportCenterTitle}
        subtitle="Xuất báo cáo chuyên nghiệp chuẩn Sun Group & sao lưu ngoại tuyến"
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        {reports.length === 0 ? (
          <EmptyState
            icon={<Download className="w-7 h-7" />}
            title="Chưa có báo cáo nào để xuất"
            description="Hãy tạo ít nhất một báo cáo kiểm tra trong mục Báo Cáo để sử dụng các công cụ xuất Excel, Word, PDF và ZIP."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column: Report Selector, KPI Summary & Save Destination */}
            <div className="lg:col-span-5 space-y-4">
              <section className="rrn-card rounded-3xl p-4 sm:p-5 space-y-4">
                <div>
                  <label
                    htmlFor="export-report-select"
                    className="text-xs font-extrabold uppercase tracking-wide text-muted block mb-1.5"
                  >
                    Báo cáo cần xuất
                  </label>
                  <select
                    id="export-report-select"
                    value={selectedReport?.id || ''}
                    onChange={(e) => {
                      setSelectedReportId(e.target.value);
                      setPreviewAreaFilter('ALL');
                    }}
                    className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm font-semibold"
                  >
                    {reports.map((r) => (
                      <option key={r.id} value={r.id}>
                        [{r.unit}] {r.title} • {r.date}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedReport && (
                  <div className="space-y-3">
                    <div className="rounded-2xl p-3.5 bg-surface-subtle border border-subtle flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold text-primary truncate">
                          {selectedReport.title}
                        </div>
                        <div className="text-xs text-muted mt-0.5">
                          {reportAreas.length} khu vực • {reportFindings.length} phát hiện •{' '}
                          {selectedReport.date}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-accent-soft border border-accent-border text-accent-text text-xs font-extrabold shrink-0">
                        {selectedReport.unit}
                      </span>
                    </div>

                    <PriorityKpiGrid
                      p1={priorityCounts.p1}
                      p2={priorityCounts.p2}
                      p3={priorityCounts.p3}
                      p4={priorityCounts.p4}
                      compact
                    />

                    <button
                      type="button"
                      onClick={() => setPreviewOpen(true)}
                      className="w-full min-h-[46px] rounded-2xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                    >
                      <Eye className="w-4 h-4" />
                      Xem Trước Bảng Báo Cáo (Preview)
                    </button>
                  </div>
                )}
              </section>

              {/* Save Destination Selector (Contextual to Android vs Web) */}
              <section className="rrn-card rounded-3xl p-4 sm:p-5 space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wide text-muted">
                  {nativeAndroid ? 'Phương thức lưu file trên Android' : 'Phương thức tải file trên Web'}
                </div>
                {nativeAndroid ? (
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'SAF', label: 'Chọn Thư Mục', icon: FolderOpen },
                        { id: 'DOWNLOADS', label: 'Downloads', icon: HardDriveDownload },
                        { id: 'SHARE', label: 'Chia Sẻ', icon: Share2 },
                      ] as const
                    ).map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setDestination(id)}
                        className={`min-h-[54px] rounded-2xl border p-2 text-xs font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                          destination === id
                            ? 'bg-accent-soft border-accent-border text-accent-text'
                            : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-secondary leading-relaxed">
                    File xuất trên trình duyệt Web sẽ được tải trực tiếp xuống thư mục{' '}
                    <strong>Downloads</strong> mặc định của thiết bị, đảm bảo 100% xử lý cục bộ.
                  </p>
                )}
              </section>
            </div>

            {/* Right Column: Export Actions Grid */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {exportActions.map((item) => {
                const Icon = item.icon;
                const isThisBusy = busyKey === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={item.disabled || busyKey !== null}
                    onClick={item.onClick}
                    className="rrn-card rounded-3xl p-4 sm:p-5 text-left hover:border-strong disabled:opacity-55 transition-all active:scale-99 flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${item.accentClass}`}
                      >
                        {isThisBusy ? (
                          <Loader2 className="w-6 h-6 animate-spin" />
                        ) : (
                          <Icon className="w-6 h-6" />
                        )}
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-surface-subtle border border-subtle text-[10px] font-extrabold text-muted">
                        {item.badge}
                      </span>
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-extrabold text-primary">
                        {isThisBusy ? 'Đang tạo file...' : item.title}
                      </h3>
                      <p className="text-xs text-muted mt-1 leading-relaxed">{item.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Report Preview Modal */}
      <ModalSheet
        open={previewOpen && Boolean(selectedReport)}
        onClose={() => setPreviewOpen(false)}
        title={selectedReport ? `Xem Trước: ${selectedReport.title}` : 'Xem Trước'}
        subtitle={`${reportAreas.length} khu vực • ${reportFindings.length} phát hiện`}
        maxWidthClass="max-w-5xl"
        footer={
          selectedReport ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl border border-subtle bg-surface p-1">
                <button
                  type="button"
                  onClick={() => setPreviewTab('summary')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-bold ${
                    previewTab === 'summary'
                      ? 'bg-accent text-accent-fg'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  Sheet 1: Tổng Hợp ({areaSummaryRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('findings')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-bold ${
                    previewTab === 'findings'
                      ? 'bg-accent text-accent-fg'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  Sheet 2: Chi Tiết ({reportFindings.length})
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={handlePrintReport}
                  className="min-h-[40px] px-3.5 rounded-xl border border-strong bg-surface text-primary text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  In / PDF
                </button>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() =>
                    runAction('excel', () =>
                      exportReportExcel(selectedReport, reportAreas, reportFindings, destination)
                    )
                  }
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Xuất Excel
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {previewTab === 'summary' ? (
          areaSummaryRows.length === 0 ? (
            <EmptyState
              icon={<FileSpreadsheet className="w-6 h-6" />}
              title="Chưa có dữ liệu tổng hợp"
              description="Báo cáo này chưa có khu vực hoặc phát hiện nào."
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-subtle">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-surface-subtle border-b border-subtle text-[11px] font-extrabold uppercase text-muted">
                    <th className="py-3 px-3 text-center">#</th>
                    <th className="py-3 px-3">Khu Vực / Trò Chơi</th>
                    <th className="py-3 px-3 whitespace-nowrap">Ngày KT</th>
                    <th className="py-3 px-2 text-center">T1</th>
                    <th className="py-3 px-2 text-center">T2</th>
                    <th className="py-3 px-2 text-center">T3</th>
                    <th className="py-3 px-2 text-center">TD</th>
                    <th className="py-3 px-3 text-center">Tổng</th>
                    <th className="py-3 px-3 text-center">Xếp Loại</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {areaSummaryRows.map((row) => (
                    <tr key={row.name} className="hover:bg-surface-subtle/50">
                      <td className="py-2.5 px-3 text-center font-bold text-muted">{row.index}</td>
                      <td className="py-2.5 px-3 font-bold text-primary">{row.name}</td>
                      <td className="py-2.5 px-3 text-secondary whitespace-nowrap">{row.date}</td>
                      <td className="py-2.5 px-2 text-center font-bold text-[var(--rrn-p1-text)]">
                        {row.t1}
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-[var(--rrn-p2-text)]">
                        {row.t2}
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-[var(--rrn-p3-text)]">
                        {row.t3}
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-[var(--rrn-p4-text)]">
                        {row.td}
                      </td>
                      <td className="py-2.5 px-3 text-center font-black text-primary">
                        {row.total}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md text-xs font-extrabold ${
                            row.grade === 'C'
                              ? 'bg-[var(--rrn-p1-bg)] text-[var(--rrn-p1-text)]'
                              : row.grade === 'B'
                              ? 'bg-[var(--rrn-p2-bg)] text-[var(--rrn-p2-text)]'
                              : 'bg-[var(--rrn-success-bg)] text-[var(--rrn-success-text)]'
                          }`}
                        >
                          Loại {row.grade}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-muted shrink-0">Lọc khu vực:</label>
              <select
                value={previewAreaFilter}
                onChange={(e) => setPreviewAreaFilter(e.target.value)}
                className="min-h-[40px] rrn-input rounded-xl px-3 text-xs font-semibold"
              >
                <option value="ALL">Tất cả ({reportFindings.length})</option>
                {areaSummaryRows.map((r) => (
                  <option key={r.name} value={r.name}>
                    {r.name} ({r.total})
                  </option>
                ))}
              </select>
            </div>

            {previewFindings.length === 0 ? (
              <EmptyState
                icon={<FileText className="w-6 h-6" />}
                title="Chưa có phát hiện nào"
                description="Không có phát hiện nào khớp với khu vực đã chọn."
              />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-subtle">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-surface-subtle border-b border-subtle text-[11px] font-extrabold uppercase text-muted">
                      <th className="py-2.5 px-3">Mã / Ngày</th>
                      <th className="py-2.5 px-3">Khu Vực & Thiết Bị</th>
                      <th className="py-2.5 px-3">Mô Tả Lỗi</th>
                      <th className="py-2.5 px-3">Ảnh</th>
                      <th className="py-2.5 px-3">Mức Độ</th>
                      <th className="py-2.5 px-3">Đề Xuất</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-subtle">
                    {previewFindings.map((f) => {
                      const p0 = f.photos?.[0];
                      const thumb =
                        p0?.annotatedDisplayUrl ||
                        p0?.thumbDisplayUrl ||
                        p0?.displayUrl ||
                        p0?.thumbnail ||
                        f.thumbnail;
                      return (
                        <tr key={f.id} className="align-top hover:bg-surface-subtle/40">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono font-extrabold text-primary">{f.id}</div>
                            <div className="text-muted">{f.date}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-primary">{f.areaName}</div>
                            <div className="text-secondary">{f.equipment}</div>
                          </td>
                          <td className="py-2.5 px-3 max-w-xs text-secondary whitespace-pre-line">
                            {f.findingDescription}
                          </td>
                          <td className="py-2.5 px-3">
                            {thumb ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setZoomPhoto({ src: thumb, caption: `${f.id} • ${f.equipment}` })
                                }
                                className="w-16 h-12 rounded-lg overflow-hidden border border-subtle block"
                              >
                                <img src={thumb} alt={f.id} className="w-full h-full object-cover" />
                              </button>
                            ) : (
                              <span className="text-muted italic">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <PriorityBadge priority={f.priority} size="xs" />
                          </td>
                          <td className="py-2.5 px-3 max-w-xs text-[var(--rrn-success-text)] whitespace-pre-line">
                            {f.recommendation || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </ModalSheet>

      <ImageLightbox
        src={zoomPhoto?.src || null}
        caption={zoomPhoto?.caption}
        onClose={() => setZoomPhoto(null)}
      />
    </div>
  );
}

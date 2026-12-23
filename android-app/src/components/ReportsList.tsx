import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  Loader2,
  Pen,
  Plus,
  Table as TableIcon,
  Trash2,
  User,
} from 'lucide-react';
import { UNIT_PRESETS } from '../constants/presets';
import { useLanguage } from '../i18n/LanguageContext';
import { getUserProfile } from '../services/repository';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type InspectionReport,
} from '../types/models';
import { useConfirm } from './ui/ConfirmContext';
import {
  EmptyState,
  ModalSheet,
  PageHeader,
  SearchInput,
} from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';

interface ReportsListProps {
  reports: InspectionReport[];
  areas: InspectionArea[];
  findings: InspectionFinding[];
  autoOpenCreate?: boolean;
  onConsumeAutoOpenCreate?: () => void;
  onSelectReport: (report: InspectionReport) => void;
  onCreateReport: (data: {
    title: string;
    unit: string;
    inspectorName: string;
    date: string;
  }) => Promise<void> | void;
  onUpdateReport: (report: InspectionReport) => Promise<void> | void;
  onDeleteReport: (reportId: string) => Promise<void> | void;
  onExportReport: (report: InspectionReport) => Promise<void> | void;
}

function buildDynamicTitlePresets(): string[] {
  const now = new Date();
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return [0, 1, 2].map((offset) => {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return `Report Rides BNC ${months[d.getMonth()]} ${d.getFullYear()}`;
  });
}

export function ReportsList({
  reports,
  areas,
  findings,
  autoOpenCreate = false,
  onConsumeAutoOpenCreate,
  onSelectReport,
  onCreateReport,
  onUpdateReport,
  onDeleteReport,
  onExportReport,
}: ReportsListProps) {
  const { t } = useLanguage();
  const { confirm } = useConfirm();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [exportingId, setExportingId] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingReport, setEditingReport] = useState<InspectionReport | null>(null);
  const [title, setTitle] = useState('');
  const [unit, setUnit] = useState('BNC');
  const [inspectorName, setInspectorName] = useState('Trịnh Văn Sơn (SHE)');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [saving, setSaving] = useState(false);

  const titlePresets = useMemo(() => buildDynamicTitlePresets(), []);

  useEffect(() => {
    getUserProfile()
      .then((prof) => {
        if (prof?.name) setInspectorName(prof.name);
        if (prof?.unit) setUnit(prof.unit);
      })
      .catch(() => {});
  }, []);

  const openCreateModal = () => {
    setEditingReport(null);
    setTitle('');
    setDate(new Date().toISOString().split('T')[0]);
    setModalOpen(true);
  };

  const openEditModal = (rep: InspectionReport) => {
    setEditingReport(rep);
    setTitle(rep.title);
    setUnit(rep.unit);
    setInspectorName(rep.inspectorName);
    setDate(rep.date);
    setModalOpen(true);
  };

  useEffect(() => {
    if (autoOpenCreate) {
      openCreateModal();
      onConsumeAutoOpenCreate?.();
    }
  }, [autoOpenCreate, onConsumeAutoOpenCreate]);

  const unitCounts = useMemo(() => {
    const map = new Map<string, number>();
    reports.forEach((r) => {
      const u = (r.unit || 'SHE').trim();
      map.set(u, (map.get(u) || 0) + 1);
    });
    return Array.from(map.entries());
  }, [reports]);

  const filteredReports = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (unitFilter !== 'ALL' && (r.unit || 'SHE').trim() !== unitFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.unit.toLowerCase().includes(q) ||
        r.date.toLowerCase().includes(q) ||
        (r.inspectorName || '').toLowerCase().includes(q)
      );
    });
  }, [reports, search, unitFilter]);

  const reportMetrics = useMemo(() => {
    const map = new Map<
      string,
      { areasCount: number; findingsCount: number; p1: number; p2: number; p3: number; p4: number }
    >();
    reports.forEach((r) =>
      map.set(r.id, { areasCount: 0, findingsCount: 0, p1: 0, p2: 0, p3: 0, p4: 0 })
    );
    areas.forEach((a) => {
      const m = map.get(a.reportId);
      if (m) m.areasCount++;
    });
    findings.forEach((f) => {
      const m = map.get(f.reportId);
      if (!m) return;
      m.findingsCount++;
      const p = normalizePriority(f.priority);
      if (p === 'TYPE 1') m.p1++;
      else if (p === 'TYPE 2') m.p2++;
      else if (p === 'THEO DÕI') m.p4++;
      else m.p3++;
    });
    return map;
  }, [reports, areas, findings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Vui lòng nhập tên báo cáo.', 'warning');
      return;
    }
    setSaving(true);
    try {
      if (editingReport) {
        await onUpdateReport({
          ...editingReport,
          title: title.trim(),
          unit: unit.trim() || 'SHE',
          inspectorName: inspectorName.trim() || 'Trịnh Văn Sơn',
          date,
          updatedAt: Date.now(),
        });
        showToast('Đã cập nhật thông tin báo cáo.', 'success');
      } else {
        await onCreateReport({
          title: title.trim(),
          unit: unit.trim() || 'SHE',
          inspectorName: inspectorName.trim() || 'Trịnh Văn Sơn',
          date,
        });
        showToast('Đã tạo báo cáo kiểm định mới.', 'success');
      }
      setModalOpen(false);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể lưu báo cáo.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rep: InspectionReport) => {
    const m = reportMetrics.get(rep.id);
    const ok = await confirm({
      title: 'Xóa báo cáo kiểm định?',
      message: `Xóa báo cáo "${rep.title}" (${m?.areasCount || 0} khu vực, ${m?.findingsCount || 0} phát hiện)?\n\nẢnh trong kho "Ảnh chưa phân loại" vẫn được giữ nguyên an toàn.`,
      confirmLabel: 'Xóa Báo Cáo',
      tone: 'danger',
    });
    if (!ok) return;
    await onDeleteReport(rep.id);
    showToast(`Đã xóa báo cáo "${rep.title}".`, 'info');
  };

  const handleExport = async (rep: InspectionReport) => {
    setExportingId(rep.id);
    try {
      await onExportReport(rep);
    } finally {
      setExportingId(null);
    }
  };

  const hasActiveFilter = Boolean(search.trim()) || unitFilter !== 'ALL';

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title={t.reportsListTitle}
        subtitle={`${filteredReports.length}/${reports.length} ${t.reportsLabel}`}
        right={
          <div className="flex items-center gap-2">
            {/* Desktop Table / Card View Switch */}
            <div className="hidden md:inline-flex items-center rounded-xl border border-subtle bg-surface-subtle p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Hiển thị dạng thẻ"
                className={`min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-surface text-primary shadow-sm'
                    : 'text-muted hover:text-primary'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Thẻ
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Hiển thị dạng bảng"
                className={`min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold transition-colors ${
                  viewMode === 'table'
                    ? 'bg-surface text-primary shadow-sm'
                    : 'text-muted hover:text-primary'
                }`}
              >
                <TableIcon className="w-3.5 h-3.5" />
                Bảng
              </button>
            </div>

            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors active:scale-98"
            >
              <Plus className="w-4 h-4" />
              <span>{t.createReportBtn}</span>
            </button>
          </div>
        }
      >
        <div className="flex flex-col sm:flex-row gap-2.5">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t.searchPlaceholder}
            className="flex-1"
          />
          {unitCounts.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setUnitFilter('ALL')}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors ${
                  unitFilter === 'ALL'
                    ? 'bg-accent text-accent-fg border-transparent'
                    : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                }`}
              >
                {t.allUnits} ({reports.length})
              </button>
              {unitCounts.map(([u, count]) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnitFilter(u)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors ${
                    unitFilter === u
                      ? 'bg-accent text-accent-fg border-transparent'
                      : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                  }`}
                >
                  {u} ({count})
                </button>
              ))}
            </div>
          )}
        </div>
      </PageHeader>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        {filteredReports.length === 0 ? (
          <EmptyState
            icon={<FileText className="w-7 h-7" />}
            title={
              hasActiveFilter
                ? 'Không tìm thấy báo cáo phù hợp'
                : 'Chưa có báo cáo kiểm định nào'
            }
            description={
              hasActiveFilter
                ? 'Thử thay đổi từ khóa tìm kiếm hoặc bỏ lọc đơn vị.'
                : 'Tạo báo cáo đầu tiên để bắt đầu ghi nhận các hạng mục kiểm tra an toàn trò chơi.'
            }
            action={
              hasActiveFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setUnitFilter('ALL');
                  }}
                  className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-bold"
                >
                  Xóa bộ lọc
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  {t.createReportBtn}
                </button>
              )
            }
          />
        ) : viewMode === 'table' ? (
          /* Desktop Data Table View */
          <div className="hidden md:block rrn-card rounded-3xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-subtle text-[11px] font-extrabold uppercase tracking-wider text-muted">
                    <th className="py-3.5 px-4">Tên Báo Cáo</th>
                    <th className="py-3.5 px-3">Đơn Vị</th>
                    <th className="py-3.5 px-3">Ngày</th>
                    <th className="py-3.5 px-3">Thanh Tra</th>
                    <th className="py-3.5 px-3 text-center">Khu Vực</th>
                    <th className="py-3.5 px-3">Phân Loại Lỗi</th>
                    <th className="py-3.5 px-4 text-right">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle text-sm">
                  {filteredReports.map((rep) => {
                    const m = reportMetrics.get(rep.id) || {
                      areasCount: 0,
                      findingsCount: 0,
                      p1: 0,
                      p2: 0,
                      p3: 0,
                      p4: 0,
                    };
                    return (
                      <tr
                        key={rep.id}
                        className="hover:bg-surface-subtle/70 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => onSelectReport(rep)}
                            className="font-bold text-primary hover:text-accent-text text-left transition-colors"
                          >
                            {rep.title}
                          </button>
                        </td>
                        <td className="py-3.5 px-3">
                          <span className="inline-flex px-2.5 py-0.5 rounded-lg bg-accent-soft border border-accent-border text-accent-text text-xs font-extrabold">
                            {rep.unit}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-secondary whitespace-nowrap">{rep.date}</td>
                        <td className="py-3.5 px-3 text-secondary">{rep.inspectorName}</td>
                        <td className="py-3.5 px-3 text-center font-bold text-primary tabular-nums">
                          {m.areasCount}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-1.5 text-xs font-bold">
                            <span className="px-2 py-0.5 rounded-md bg-[var(--rrn-p1-bg)] text-[var(--rrn-p1-text)]">
                              T1: {m.p1}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[var(--rrn-p2-bg)] text-[var(--rrn-p2-text)]">
                              T2: {m.p2}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[var(--rrn-p3-bg)] text-[var(--rrn-p3-text)]">
                              T3: {m.p3}
                            </span>
                            {m.p4 > 0 && (
                              <span className="px-2 py-0.5 rounded-md bg-[var(--rrn-p4-bg)] text-[var(--rrn-p4-text)]">
                                TD: {m.p4}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectReport(rep)}
                              className="min-h-[36px] px-3 rounded-lg bg-accent-soft text-accent-text hover:bg-accent hover:text-accent-fg text-xs font-bold transition-colors"
                            >
                              Mở
                            </button>
                            <button
                              type="button"
                              disabled={exportingId === rep.id}
                              onClick={() => handleExport(rep)}
                              title="Xuất Excel"
                              className="w-9 h-9 rounded-lg border border-subtle bg-surface hover:bg-surface-subtle text-secondary flex items-center justify-center"
                            >
                              {exportingId === rep.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Download className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(rep)}
                              title="Sửa thông tin báo cáo"
                              className="w-9 h-9 rounded-lg border border-subtle bg-surface hover:bg-surface-subtle text-secondary flex items-center justify-center"
                            >
                              <Pen className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(rep)}
                              title="Xóa báo cáo"
                              className="w-9 h-9 rounded-lg border border-subtle bg-surface hover:bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)] flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* Responsive Card Grid (always shown on mobile, and on desktop when viewMode === 'grid') */}
        {filteredReports.length > 0 && (
          <div
            className={`${
              viewMode === 'table' ? 'grid md:hidden' : 'grid'
            } grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5`}
          >
            {filteredReports.map((rep) => {
              const m = reportMetrics.get(rep.id) || {
                areasCount: 0,
                findingsCount: 0,
                p1: 0,
                p2: 0,
                p3: 0,
                p4: 0,
              };
              return (
                <article
                  key={rep.id}
                  className="rrn-card rounded-3xl overflow-hidden flex flex-col hover:border-strong transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectReport(rep)}
                    className="p-4 sm:p-5 text-left flex-1 space-y-3 group"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex px-2.5 py-1 rounded-lg bg-accent-soft border border-accent-border text-accent-text text-xs font-extrabold">
                        {rep.unit}
                      </span>
                      <span className="text-xs font-semibold text-muted inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        {rep.date}
                      </span>
                    </div>

                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-base font-extrabold text-primary group-hover:text-accent-text transition-colors leading-snug">
                        {rep.title}
                      </h2>
                      <ChevronRight className="w-5 h-5 text-muted group-hover:text-accent-text shrink-0 mt-0.5 transition-colors" />
                    </div>

                    <div className="flex items-center gap-3 text-xs text-muted">
                      <span className="inline-flex items-center gap-1 truncate">
                        <User className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{rep.inspectorName}</span>
                      </span>
                      <span>•</span>
                      <span className="shrink-0 font-semibold text-secondary">
                        {m.areasCount} {t.areasTotal}
                      </span>
                      <span>•</span>
                      <span className="shrink-0 font-semibold text-secondary">
                        {m.findingsCount} {t.findingsTotal}
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p1-bg)] border border-[var(--rrn-p1-border)] text-[var(--rrn-p1-text)]">
                        <div className="text-[10px] font-bold">T1</div>
                        <div className="text-sm font-black tabular-nums">{m.p1}</div>
                      </div>
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]">
                        <div className="text-[10px] font-bold">T2</div>
                        <div className="text-sm font-black tabular-nums">{m.p2}</div>
                      </div>
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p3-bg)] border border-[var(--rrn-p3-border)] text-[var(--rrn-p3-text)]">
                        <div className="text-[10px] font-bold">T3</div>
                        <div className="text-sm font-black tabular-nums">{m.p3}</div>
                      </div>
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p4-bg)] border border-[var(--rrn-p4-border)] text-[var(--rrn-p4-text)]">
                        <div className="text-[10px] font-bold">TD</div>
                        <div className="text-sm font-black tabular-nums">{m.p4}</div>
                      </div>
                    </div>
                  </button>

                  <div className="px-4 py-2.5 bg-surface-subtle border-t border-subtle flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={exportingId === rep.id}
                      onClick={() => handleExport(rep)}
                      className="min-h-[40px] px-3 rounded-xl bg-surface hover:bg-[var(--rrn-success-bg)] border border-subtle text-xs font-bold text-[var(--rrn-success-text)] inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                    >
                      {exportingId === rep.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <FileSpreadsheet className="w-4 h-4" />
                      )}
                      {exportingId === rep.id ? 'Đang xuất...' : 'Xuất Excel'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(rep)}
                        aria-label={`Sửa báo cáo ${rep.title}`}
                        className="w-10 h-10 rounded-xl border border-subtle bg-surface hover:bg-surface-subtle text-secondary hover:text-primary flex items-center justify-center transition-colors"
                      >
                        <Pen className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(rep)}
                        aria-label={`Xóa báo cáo ${rep.title}`}
                        className="w-10 h-10 rounded-xl border border-subtle bg-surface hover:bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)] flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Report Modal */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingReport ? 'Chỉnh Sửa Báo Cáo' : 'Tạo Báo Cáo Kiểm Định Mới'}
        subtitle="Thiết lập thông tin chung cho đợt kiểm tra trò chơi"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-secondary block mb-1.5">
              Tên báo cáo *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Report Rides BNC April 2026"
              className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
            />
            {!editingReport && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {titlePresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTitle(preset)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-surface-subtle hover:bg-surface border border-subtle text-xs font-semibold text-secondary"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="text-xs font-bold text-secondary block mb-1.5">
              Đơn vị / Công viên *
            </label>
            <input
              type="text"
              required
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="BNC, SHE, Sun World..."
              className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {UNIT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setUnit(preset)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                    unit === preset
                      ? 'bg-accent text-accent-fg border-transparent'
                      : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-secondary block mb-1.5">
                Thanh tra viên
              </label>
              <input
                type="text"
                value={inspectorName}
                onChange={(e) => setInspectorName(e.target.value)}
                className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-secondary block mb-1.5">
                Ngày kiểm tra
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold disabled:opacity-50"
            >
              {saving ? 'Đang lưu...' : editingReport ? 'Lưu Thay Đổi' : 'Tạo Báo Cáo'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}

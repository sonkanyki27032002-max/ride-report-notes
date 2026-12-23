import { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronRight,
  FileSpreadsheet,
  Images,
  Layers,
  Loader2,
  Pen,
  Plus,
  Trash2,
  User,
} from 'lucide-react';
import { QUICK_AREA_SUGGESTIONS } from '../constants/presets';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type InspectionReport,
  type PhotoRecord,
} from '../types/models';
import { useConfirm } from './ui/ConfirmContext';
import {
  AreaModal,
  EmptyState,
  PageHeader,
  SearchInput,
} from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';
import { UnclassifiedPickerModal } from './UnclassifiedPickerModal';

interface AreaListProps {
  report: InspectionReport;
  areas: InspectionArea[];
  findings: InspectionFinding[];
  unclassifiedPhotos: PhotoRecord[];
  onBack: () => void;
  onSelectArea: (area: InspectionArea) => void;
  onCreateArea: (name: string, date: string) => Promise<void> | void;
  onDeleteArea: (areaId: string) => Promise<void> | void;
  onUpdateArea: (area: InspectionArea, newName: string, newDate: string) => Promise<void> | void;
  onExportReport: () => Promise<void> | void;
  onAddFindingDirect: (area?: InspectionArea, preselectedPhotos?: PhotoRecord[]) => void;
}

export function AreaList({
  report,
  areas,
  findings,
  unclassifiedPhotos,
  onBack,
  onSelectArea,
  onCreateArea,
  onDeleteArea,
  onUpdateArea,
  onExportReport,
  onAddFindingDirect,
}: AreaListProps) {
  const { confirm } = useConfirm();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingArea, setEditingArea] = useState<InspectionArea | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const filteredAreas = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return areas;
    return areas.filter((a) => a.name.toLowerCase().includes(q));
  }, [areas, search]);

  const statsByAreaId = useMemo(() => {
    const map = new Map<
      string,
      { total: number; p1: number; p2: number; p3: number; p4: number }
    >();
    areas.forEach((a) => map.set(a.id, { total: 0, p1: 0, p2: 0, p3: 0, p4: 0 }));

    findings.forEach((f) => {
      const target =
        areas.find((a) => a.id === f.areaId) ||
        areas.find((a) => a.name.trim().toLowerCase() === f.areaName.trim().toLowerCase());
      if (!target) return;
      const s = map.get(target.id)!;
      s.total++;
      const p = normalizePriority(f.priority);
      if (p === 'TYPE 1') s.p1++;
      else if (p === 'TYPE 2') s.p2++;
      else if (p === 'THEO DÕI') s.p4++;
      else s.p3++;
    });
    return map;
  }, [areas, findings]);

  const handleDelete = async (area: InspectionArea) => {
    const s = statsByAreaId.get(area.id);
    const ok = await confirm({
      title: 'Xóa khu vực kiểm tra?',
      message: `Xóa khu vực "${area.name}" cùng ${s?.total || 0} phát hiện thuộc khu vực này?\n\nẢnh chưa phân loại không bị ảnh hưởng.`,
      confirmLabel: 'Xóa Khu Vực',
      tone: 'danger',
    });
    if (!ok) return;
    await onDeleteArea(area.id);
    showToast(`Đã xóa khu vực "${area.name}".`, 'info');
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await onExportReport();
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title={report.title}
        subtitle={
          <span className="inline-flex items-center flex-wrap gap-2">
            <span className="px-2 py-0.5 rounded-md bg-accent-soft text-accent-text font-extrabold text-[11px]">
              {report.unit}
            </span>
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3 h-3" /> {report.date}
            </span>
            <span className="inline-flex items-center gap-1">
              <User className="w-3 h-3" /> {report.inspectorName}
            </span>
          </span>
        }
        onBack={onBack}
        backLabel="Quay lại danh sách báo cáo"
        right={
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={handleExport}
              className="min-h-[40px] px-3 rounded-xl border border-subtle bg-surface hover:bg-[var(--rrn-success-bg)] text-[var(--rrn-success-text)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              <span className="hidden sm:inline">Xuất Excel</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingArea(null);
                setModalMode('create');
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm Area</span>
            </button>
          </div>
        }
      >
        <div className="flex flex-col sm:flex-row gap-2.5">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Tìm khu vực / tên trò chơi..."
            className="flex-1"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onAddFindingDirect(areas[0])}
              className="flex-1 sm:flex-none min-h-[44px] px-4 rounded-xl bg-surface hover:bg-surface-subtle border border-strong text-xs font-bold text-primary inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4 text-accent-text" />
              Ghi Lỗi Nhanh
            </button>
            {unclassifiedPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="flex-1 sm:flex-none min-h-[44px] px-3.5 rounded-xl bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Images className="w-4 h-4" />
                Gắn Ảnh Nhanh ({unclassifiedPhotos.length})
              </button>
            )}
          </div>
        </div>
      </PageHeader>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        {filteredAreas.length === 0 ? (
          search.trim() ? (
            <EmptyState
              icon={<Layers className="w-7 h-7" />}
              title={`Không tìm thấy khu vực "${search.trim()}"`}
              description="Thử từ khóa khác hoặc tạo nhanh khu vực mới với tên này."
              action={
                <>
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary text-sm font-bold"
                  >
                    Xóa tìm kiếm
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onCreateArea(search.trim(), new Date().toISOString().split('T')[0]);
                      setSearch('');
                      showToast('Đã thêm khu vực mới.', 'success');
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold"
                  >
                    + Tạo "{search.trim()}"
                  </button>
                </>
              }
            />
          ) : (
            <div className="rrn-card rounded-3xl p-6 sm:p-8 space-y-5">
              <div className="text-center max-w-md mx-auto">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-surface-subtle border border-subtle flex items-center justify-center text-muted mb-3">
                  <Layers className="w-7 h-7" />
                </div>
                <h2 className="text-base font-extrabold text-primary">
                  Chưa có Khu Vực / Trò Chơi nào
                </h2>
                <p className="text-sm text-muted mt-1">
                  Chọn nhanh từ danh sách Sun World bên dưới hoặc nhấn "Thêm Area" để tạo tên riêng.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {QUICK_AREA_SUGGESTIONS.slice(0, 12).map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={async () => {
                      await onCreateArea(name, new Date().toISOString().split('T')[0]);
                      showToast(`Đã thêm khu vực "${name}".`, 'success');
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-surface-subtle hover:bg-accent hover:text-accent-fg border border-subtle text-xs font-bold text-secondary transition-colors"
                  >
                    + {name}
                  </button>
                ))}
              </div>
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredAreas.map((area) => {
              const s = statsByAreaId.get(area.id) || {
                total: 0,
                p1: 0,
                p2: 0,
                p3: 0,
                p4: 0,
              };
              return (
                <article
                  key={area.id}
                  className="rrn-card rounded-3xl overflow-hidden flex flex-col hover:border-strong transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectArea(area)}
                    className="p-4 sm:p-5 text-left flex-1 space-y-3 group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-extrabold text-primary group-hover:text-accent-text transition-colors leading-snug">
                          {area.name}
                        </h3>
                        <p className="text-xs text-muted mt-1 flex items-center gap-2">
                          <span>{area.date || report.date}</span>
                          <span>•</span>
                          <span className="font-semibold text-secondary">{s.total} phát hiện</span>
                        </p>
                      </div>
                      <ChevronRight className="w-5 h-5 text-muted group-hover:text-accent-text shrink-0 mt-0.5" />
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p1-bg)] border border-[var(--rrn-p1-border)] text-[var(--rrn-p1-text)]">
                        <div className="text-[10px] font-bold">T1</div>
                        <div className="text-sm font-black tabular-nums">{s.p1}</div>
                      </div>
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]">
                        <div className="text-[10px] font-bold">T2</div>
                        <div className="text-sm font-black tabular-nums">{s.p2}</div>
                      </div>
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p3-bg)] border border-[var(--rrn-p3-border)] text-[var(--rrn-p3-text)]">
                        <div className="text-[10px] font-bold">T3</div>
                        <div className="text-sm font-black tabular-nums">{s.p3}</div>
                      </div>
                      <div className="rounded-xl px-2 py-1.5 text-center bg-[var(--rrn-p4-bg)] border border-[var(--rrn-p4-border)] text-[var(--rrn-p4-text)]">
                        <div className="text-[10px] font-bold">TD</div>
                        <div className="text-sm font-black tabular-nums">{s.p4}</div>
                      </div>
                    </div>
                  </button>

                  <div className="px-4 py-2.5 bg-surface-subtle border-t border-subtle flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onAddFindingDirect(area)}
                      className="min-h-[40px] px-3 rounded-xl bg-surface hover:bg-accent hover:text-accent-fg border border-subtle text-xs font-bold text-primary inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      Ghi Lỗi
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingArea(area);
                          setModalMode('edit');
                        }}
                        aria-label={`Sửa khu vực ${area.name}`}
                        className="w-10 h-10 rounded-xl border border-subtle bg-surface hover:bg-surface-subtle text-secondary hover:text-primary flex items-center justify-center transition-colors"
                      >
                        <Pen className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(area)}
                        aria-label={`Xóa khu vực ${area.name}`}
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

      <AreaModal
        open={modalMode !== null}
        mode={modalMode || 'create'}
        initialArea={editingArea}
        existingAreas={areas}
        quickSuggestions={QUICK_AREA_SUGGESTIONS}
        onClose={() => {
          setModalMode(null);
          setEditingArea(null);
        }}
        onSubmit={async (name, date, isMergeTarget) => {
          if (modalMode === 'edit' && editingArea) {
            if (isMergeTarget) {
              const ok = await confirm({
                title: 'Gộp hai khu vực?',
                message: `Tên "${name}" đã tồn tại trong báo cáo. Tất cả phát hiện từ "${editingArea.name}" sẽ được chuyển sang "${name}".`,
                confirmLabel: 'Gộp Khu Vực',
                tone: 'warning',
              });
              if (!ok) return;
            }
            await onUpdateArea(editingArea, name, date);
            showToast(isMergeTarget ? 'Đã gộp khu vực thành công.' : 'Đã cập nhật khu vực.', 'success');
          } else {
            await onCreateArea(name, date);
            showToast(`Đã thêm khu vực "${name}".`, 'success');
          }
        }}
      />

      <UnclassifiedPickerModal
        open={pickerOpen}
        photos={unclassifiedPhotos}
        title="Chọn ảnh chưa phân loại để tạo Finding mới"
        onClose={() => setPickerOpen(false)}
        onConfirm={(chosen) => {
          setPickerOpen(false);
          onAddFindingDirect(areas[0], chosen);
        }}
      />
    </div>
  );
}

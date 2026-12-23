import { useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CircleDot,
  ClipboardList,
  Images,
  LayoutGrid,
  Pen,
  Plus,
  Table as TableIcon,
  Trash2,
  User,
} from 'lucide-react';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type PhotoRecord,
  type PriorityLevel,
} from '../types/models';
import { useConfirm } from './ui/ConfirmContext';
import {
  AreaModal,
  EmptyState,
  ImageLightbox,
  PageHeader,
  PriorityBadge,
  SearchInput,
} from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';
import { UnclassifiedPickerModal } from './UnclassifiedPickerModal';

interface FindingListProps {
  area: InspectionArea;
  areas: InspectionArea[];
  findings: InspectionFinding[];
  unclassifiedPhotos: PhotoRecord[];
  onBack: () => void;
  onAddFinding: (preselectedPhotos?: PhotoRecord[]) => void;
  onEditFinding: (finding: InspectionFinding) => void;
  onDeleteFinding: (findingId: string) => Promise<void> | void;
  onToggleStatus: (finding: InspectionFinding) => Promise<void> | void;
  onUpdateArea: (area: InspectionArea, newName: string, newDate: string) => Promise<void> | void;
  onAttachUnclassifiedToFinding: (finding: InspectionFinding, photoIds: string[]) => Promise<void>;
}

export function FindingList({
  area,
  areas,
  findings,
  unclassifiedPhotos,
  onBack,
  onAddFinding,
  onEditFinding,
  onDeleteFinding,
  onToggleStatus,
  onUpdateArea,
  onAttachUnclassifiedToFinding,
}: FindingListProps) {
  const { confirm } = useConfirm();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PriorityLevel>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Open' | 'Closed'>('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const [renameOpen, setRenameOpen] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<{ src: string; caption?: string } | null>(null);
  const [pickerTarget, setPickerTarget] = useState<{
    mode: 'new' | 'attach';
    finding?: InspectionFinding;
  } | null>(null);

  const filteredFindings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return findings.filter((f) => {
      if (priorityFilter !== 'ALL' && normalizePriority(f.priority) !== priorityFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && f.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        f.id.toLowerCase().includes(q) ||
        (f.equipment || '').toLowerCase().includes(q) ||
        (f.findingDescription || '').toLowerCase().includes(q) ||
        (f.recommendation || '').toLowerCase().includes(q) ||
        (f.inspectedBy || '').toLowerCase().includes(q)
      );
    });
  }, [findings, search, priorityFilter, statusFilter]);

  const handleDelete = async (f: InspectionFinding) => {
    const ok = await confirm({
      title: `Xóa phát hiện ${f.id}?`,
      message: `Bạn có chắc chắn muốn xóa phát hiện "${f.equipment || f.findingDescription.slice(0, 60)}"? Thao tác này không thể hoàn tác.`,
      confirmLabel: 'Xóa Phát Hiện',
      tone: 'danger',
    });
    if (!ok) return;
    await onDeleteFinding(f.id);
    showToast(`Đã xóa phát hiện ${f.id}.`, 'info');
  };

  const handleToggleStatus = async (f: InspectionFinding) => {
    await onToggleStatus(f);
    const nextLabel = f.status === 'Closed' ? 'Chưa xử lý (Open)' : 'Đã khắc phục (Closed)';
    showToast(`${f.id} → ${nextLabel}`, 'success', 2200);
  };

  const hasFilter = Boolean(search.trim()) || priorityFilter !== 'ALL' || statusFilter !== 'ALL';

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2 max-w-full">
            <span className="truncate">{area.name}</span>
            <button
              type="button"
              onClick={() => setRenameOpen(true)}
              aria-label="Đổi tên khu vực"
              title="Đổi tên hoặc ngày kiểm tra khu vực"
              className="w-8 h-8 rounded-lg border border-subtle bg-surface-subtle hover:bg-surface text-muted hover:text-primary flex items-center justify-center shrink-0"
            >
              <Pen className="w-3.5 h-3.5" />
            </button>
          </span>
        }
        subtitle={`${filteredFindings.length}/${findings.length} phát hiện • ${area.date || ''}`}
        onBack={onBack}
        backLabel="Quay lại danh sách khu vực"
        right={
          <div className="flex items-center gap-2">
            <div className="hidden md:inline-flex items-center rounded-xl border border-subtle bg-surface-subtle p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold ${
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
                className={`min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold ${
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
              onClick={() => onAddFinding()}
              className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm active:scale-98"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm Lỗi</span>
            </button>
          </div>
        }
      >
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Tìm mã lỗi, thiết bị, mô tả, khuyến nghị..."
              className="flex-1"
            />
            {unclassifiedPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => setPickerTarget({ mode: 'new' })}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Images className="w-4 h-4" />
                Tạo Lỗi Từ Ảnh Nhanh ({unclassifiedPhotos.length})
              </button>
            )}
          </div>

          {/* Priority + Status Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(['ALL', 'TYPE 1', 'TYPE 2', 'TYPE 3', 'THEO DÕI'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setPriorityFilter(level)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors ${
                    priorityFilter === level
                      ? 'bg-accent text-accent-fg border-transparent'
                      : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                  }`}
                >
                  {level === 'ALL' ? 'Tất cả mức độ' : level}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-xl border border-subtle bg-surface-subtle p-0.5">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'Open', label: 'Chưa xử lý' },
                  { id: 'Closed', label: 'Đã xong' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id)}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold transition-colors ${
                    statusFilter === item.id
                      ? 'bg-surface text-primary shadow-sm'
                      : 'text-muted hover:text-primary'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </PageHeader>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        {filteredFindings.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="w-7 h-7" />}
            title={
              hasFilter
                ? 'Không có phát hiện nào khớp bộ lọc'
                : 'Chưa có phát hiện nào trong khu vực này'
            }
            description={
              hasFilter
                ? 'Hãy thử xóa bộ lọc hoặc đổi từ khóa tìm kiếm.'
                : 'Nhấn "Thêm Lỗi" để chụp ảnh hiện trường và ghi nhận lỗi mới.'
            }
            action={
              hasFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPriorityFilter('ALL');
                    setStatusFilter('ALL');
                  }}
                  className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary text-sm font-bold"
                >
                  Xóa bộ lọc
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onAddFinding()}
                  className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Ghi Nhận Phát Hiện Đầu Tiên
                </button>
              )
            }
          />
        ) : viewMode === 'table' ? (
          /* Desktop Table View */
          <div className="hidden md:block rrn-card rounded-3xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-subtle text-[11px] font-extrabold uppercase tracking-wider text-muted">
                    <th className="py-3 px-4">Mã / Ngày</th>
                    <th className="py-3 px-3">Ảnh</th>
                    <th className="py-3 px-3">Thiết Bị & Mô Tả Lỗi</th>
                    <th className="py-3 px-3">Mức Độ</th>
                    <th className="py-3 px-3">Trạng Thái</th>
                    <th className="py-3 px-4 text-right">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle text-sm">
                  {filteredFindings.map((f) => {
                    const p0 = f.photos?.[0];
                    const imgSrc =
                      p0?.annotatedDisplayUrl ||
                      p0?.displayUrl ||
                      p0?.thumbDisplayUrl ||
                      p0?.thumbnail ||
                      f.thumbnail;
                    return (
                      <tr key={f.id} className="hover:bg-surface-subtle/60 align-top">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono text-xs font-extrabold text-primary">{f.id}</div>
                          <div className="text-xs text-muted mt-0.5">{f.date}</div>
                        </td>
                        <td className="py-3 px-3">
                          {imgSrc ? (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomPhoto({ src: imgSrc, caption: `${f.id} • ${f.equipment}` })
                              }
                              className="relative w-16 h-12 rounded-lg overflow-hidden border border-subtle block"
                            >
                              <img src={imgSrc} alt={f.id} className="w-full h-full object-cover" />
                              {f.photos.length > 1 && (
                                <span className="absolute bottom-0.5 right-0.5 bg-slate-950/80 text-white text-[9px] font-bold px-1 rounded">
                                  +{f.photos.length - 1}
                                </span>
                              )}
                            </button>
                          ) : (
                            <span className="text-xs text-muted italic">Không ảnh</span>
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-md">
                          <div className="font-bold text-primary">{f.equipment || 'Chưa ghi thiết bị'}</div>
                          <p className="text-xs text-secondary line-clamp-2 mt-0.5">
                            {f.findingDescription}
                          </p>
                          {f.recommendation && (
                            <p className="text-xs text-[var(--rrn-success-text)] line-clamp-1 mt-1">
                              → {f.recommendation}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <PriorityBadge priority={f.priority} />
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(f)}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1 whitespace-nowrap ${
                              f.status === 'Closed'
                                ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                                : 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                            }`}
                          >
                            {f.status === 'Closed' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <CircleDot className="w-3.5 h-3.5" />
                            )}
                            {f.status === 'Closed' ? 'Đã xong' : 'Chưa xử lý'}
                          </button>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onEditFinding(f)}
                              className="min-h-[36px] px-3 rounded-lg bg-accent-soft text-accent-text hover:bg-accent hover:text-accent-fg text-xs font-bold transition-colors"
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(f)}
                              aria-label={`Xóa ${f.id}`}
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

        {/* Card Grid */}
        {filteredFindings.length > 0 && (
          <div
            className={`${
              viewMode === 'table' ? 'grid md:hidden' : 'grid'
            } grid-cols-1 md:grid-cols-2 gap-4`}
          >
            {filteredFindings.map((f) => {
              const p0 = f.photos?.[0];
              const heroSrc =
                p0?.annotatedDisplayUrl ||
                p0?.displayUrl ||
                p0?.originalDataUrl ||
                p0?.thumbDisplayUrl ||
                p0?.thumbnail ||
                f.thumbnail;

              return (
                <article
                  key={f.id}
                  className="rrn-card rounded-3xl overflow-hidden flex flex-col hover:border-strong transition-colors"
                >
                  {heroSrc && (
                    <button
                      type="button"
                      onClick={() =>
                        setZoomPhoto({ src: heroSrc, caption: `${f.id} • ${f.equipment || area.name}` })
                      }
                      className="relative w-full h-52 bg-slate-950 overflow-hidden group"
                    >
                      <img
                        src={heroSrc}
                        alt={f.equipment || f.id}
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                      />
                      <div className="absolute top-3 left-3">
                        <PriorityBadge priority={f.priority} solid />
                      </div>
                      <span className="absolute top-3 right-3 bg-slate-950/80 text-white text-xs font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1">
                        <Camera className="w-3.5 h-3.5" />
                        {f.photos.length || 1}
                      </span>
                    </button>
                  )}

                  <div className="p-4 flex-1 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded-lg bg-surface-subtle border border-subtle text-primary">
                          {f.id}
                        </span>
                        {!heroSrc && <PriorityBadge priority={f.priority} />}
                        <span className="text-xs text-muted">{f.date}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleStatus(f)}
                        className={`min-h-[34px] px-2.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1 shrink-0 transition-colors ${
                          f.status === 'Closed'
                            ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                            : 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                        }`}
                      >
                        {f.status === 'Closed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <CircleDot className="w-3.5 h-3.5" />
                        )}
                        {f.status === 'Closed' ? 'Đã khắc phục' : 'Chưa xử lý'}
                      </button>
                    </div>

                    <div>
                      <h3 className="text-base font-extrabold text-primary leading-snug">
                        {f.equipment || 'Thiết bị / hạng mục chung'}
                      </h3>
                      <p className="text-sm text-secondary mt-1.5 whitespace-pre-line leading-relaxed">
                        {f.findingDescription}
                      </p>
                    </div>

                    {f.recommendation && (
                      <div className="rounded-2xl p-3 bg-[var(--rrn-success-bg)] border border-[var(--rrn-success-border)]">
                        <div className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--rrn-success-text)]">
                          Đề xuất khắc phục
                        </div>
                        <p className="text-xs text-primary mt-1 whitespace-pre-line leading-relaxed">
                          {f.recommendation}
                        </p>
                      </div>
                    )}

                    <div className="text-xs text-muted flex items-center gap-1.5 pt-0.5">
                      <User className="w-3.5 h-3.5" />
                      <span>{f.inspectedBy || 'S.H.E Inspector'}</span>
                    </div>
                  </div>

                  <div className="px-4 py-2.5 bg-surface-subtle border-t border-subtle flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onEditFinding(f)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Pen className="w-3.5 h-3.5" />
                        Chỉnh sửa
                      </button>
                      {unclassifiedPhotos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPickerTarget({ mode: 'attach', finding: f })}
                          className="min-h-[40px] px-3 rounded-xl bg-surface hover:bg-surface-subtle border border-subtle text-xs font-bold text-secondary inline-flex items-center gap-1.5"
                        >
                          <Images className="w-3.5 h-3.5 text-accent-text" />
                          + Ảnh
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDelete(f)}
                      aria-label={`Xóa phát hiện ${f.id}`}
                      className="w-10 h-10 rounded-xl border border-subtle bg-surface hover:bg-[var(--rrn-danger-bg)] text-[var(--rrn-danger-text)] flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <AreaModal
        open={renameOpen}
        mode="edit"
        initialArea={area}
        existingAreas={areas}
        onClose={() => setRenameOpen(false)}
        onSubmit={async (newName, newDate, isMergeTarget) => {
          if (isMergeTarget) {
            const ok = await confirm({
              title: 'Gộp hai khu vực?',
              message: `Tên "${newName}" đã tồn tại. Toàn bộ phát hiện từ "${area.name}" sẽ được gộp vào "${newName}".`,
              confirmLabel: 'Gộp Khu Vực',
              tone: 'warning',
            });
            if (!ok) return;
          }
          await onUpdateArea(area, newName, newDate);
          showToast('Đã cập nhật khu vực.', 'success');
        }}
      />

      <ImageLightbox
        src={zoomPhoto?.src || null}
        caption={zoomPhoto?.caption}
        onClose={() => setZoomPhoto(null)}
      />

      <UnclassifiedPickerModal
        open={pickerTarget !== null}
        photos={unclassifiedPhotos}
        title={
          pickerTarget?.mode === 'attach'
            ? `Gắn thêm ảnh vào ${pickerTarget.finding?.id}`
            : 'Chọn ảnh để tạo Phát Hiện mới'
        }
        onClose={() => setPickerTarget(null)}
        onConfirm={async (chosen) => {
          const target = pickerTarget;
          setPickerTarget(null);
          if (!target) return;
          if (target.mode === 'attach' && target.finding) {
            await onAttachUnclassifiedToFinding(
              target.finding,
              chosen.map((p) => p.id)
            );
            showToast(`Đã gắn ${chosen.length} ảnh vào ${target.finding.id}.`, 'success');
          } else {
            onAddFinding(chosen);
          }
        }}
      />
    </div>
  );
}

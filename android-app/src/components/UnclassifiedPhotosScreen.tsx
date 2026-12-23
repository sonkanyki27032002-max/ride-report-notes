import { useMemo, useState } from 'react';
import {
  Camera,
  Check,
  CheckSquare,
  FolderPlus,
  ImagePlus,
  Images,
  Square,
  Trash2,
} from 'lucide-react';
import { SUN_WORLD_RIDES, UNIT_PRESETS } from '../constants/presets';
import { getPlatformCapabilities } from '../platform/capabilities';
import { importPhotosFromFiles } from '../services/mediaService';
import { classifyUnclassifiedPhotos, deletePhoto } from '../services/repository';
import type {
  InspectionArea,
  InspectionFinding,
  InspectionReport,
  PhotoRecord,
  PriorityLevel,
} from '../types/models';
import { useConfirm } from './ui/ConfirmContext';
import {
  EmptyState,
  ImageLightbox,
  ModalSheet,
  PageHeader,
  PrioritySelector,
} from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';

interface UnclassifiedPhotosScreenProps {
  photos: PhotoRecord[];
  reports: InspectionReport[];
  areas: InspectionArea[];
  findings: InspectionFinding[];
  onBack: () => void;
  onQuickCapture: () => void;
  onPickFromGallery: () => void;
  onCreateQuickReport: (data: {
    title: string;
    unit: string;
    inspectorName: string;
    date: string;
  }) => Promise<InspectionReport>;
  onDataChanged: () => Promise<void>;
}

export function UnclassifiedPhotosScreen({
  photos,
  reports,
  areas,
  findings,
  onBack,
  onQuickCapture,
  onPickFromGallery,
  onCreateQuickReport,
  onDataChanged,
}: UnclassifiedPhotosScreenProps) {
  const { confirm } = useConfirm();
  const { showToast } = useToast();
  const caps = useMemo(() => getPlatformCapabilities(), []);
  const [isDragging, setIsDragging] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewingPhoto, setViewingPhoto] = useState<PhotoRecord | null>(null);

  // Assign Modal State
  const [assignPhotoIds, setAssignPhotoIds] = useState<string[] | null>(null);
  const [reportMode, setReportMode] = useState<'existing' | 'new'>('existing');
  const [selectedReportId, setSelectedReportId] = useState<string>('');
  const [newReportTitle, setNewReportTitle] = useState('');
  const [newReportUnit, setNewReportUnit] = useState('BNC');
  const [areaName, setAreaName] = useState('');
  const [findingMode, setFindingMode] = useState<'new' | 'existing'>('new');
  const [targetFindingId, setTargetFindingId] = useState<string>('');
  const [equipment, setEquipment] = useState('');
  const [priority, setPriority] = useState<PriorityLevel>('TYPE 2');
  const [description, setDescription] = useState('');
  const [isAssigning, setIsAssigning] = useState(false);

  const reportAreas = useMemo(
    () => areas.filter((a) => a.reportId === selectedReportId),
    [areas, selectedReportId]
  );

  const reportFindings = useMemo(
    () => findings.filter((f) => f.reportId === selectedReportId),
    [findings, selectedReportId]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allSelected = photos.length > 0 && selectedIds.length === photos.length;

  const openAssignModal = (ids: string[]) => {
    if (ids.length === 0) return;
    // Close lightbox first to guarantee zero popup-on-popup stacking
    setViewingPhoto(null);

    const firstReport = reports[0];
    setReportMode(firstReport ? 'existing' : 'new');
    setSelectedReportId(firstReport?.id || '');
    setNewReportTitle('');
    setNewReportUnit('BNC');
    const firstArea = firstReport
      ? areas.find((a) => a.reportId === firstReport.id)?.name || ''
      : '';
    setAreaName(firstArea);
    setFindingMode('new');
    setTargetFindingId('');
    setEquipment('');
    setPriority('TYPE 2');
    setDescription('');
    setAssignPhotoIds(ids);
  };

  const handleDeletePhotos = async (ids: string[]) => {
    if (ids.length === 0) return;
    const ok = await confirm({
      title: `Xóa ${ids.length} ảnh chưa phân loại?`,
      message: 'Ảnh sẽ bị xóa vĩnh viễn khỏi bộ nhớ ứng dụng và không thể hoàn tác.',
      confirmLabel: 'Xóa Ảnh',
      tone: 'danger',
    });
    if (!ok) return;
    for (const id of ids) {
      await deletePhoto(id);
    }
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
    if (viewingPhoto && ids.includes(viewingPhoto.id)) setViewingPhoto(null);
    await onDataChanged();
    showToast(`Đã xóa ${ids.length} ảnh.`, 'info');
  };

  const handleConfirmAssign = async () => {
    if (!assignPhotoIds || assignPhotoIds.length === 0) return;
    setIsAssigning(true);
    try {
      let reportId = selectedReportId;
      if (reportMode === 'new' || !reportId) {
        const title =
          newReportTitle.trim() || `Report Rides ${new Date().toISOString().split('T')[0]}`;
        const created = await onCreateQuickReport({
          title,
          unit: newReportUnit.trim() || 'BNC',
          inspectorName: '',
          date: new Date().toISOString().split('T')[0],
        });
        reportId = created.id;
      }

      if (findingMode === 'existing' && targetFindingId) {
        const existingFinding = findings.find((f) => f.id === targetFindingId);
        await classifyUnclassifiedPhotos({
          photoIds: assignPhotoIds,
          reportId,
          areaId: existingFinding?.areaId,
          areaName: existingFinding?.areaName || areaName.trim() || 'Khu vực chung',
          targetFindingId,
        });
      } else {
        const chosenArea = areaName.trim() || 'Khu vực chung';
        const matchedArea = areas.find(
          (a) => a.reportId === reportId && a.name.toLowerCase() === chosenArea.toLowerCase()
        );
        await classifyUnclassifiedPhotos({
          photoIds: assignPhotoIds,
          reportId,
          areaId: matchedArea?.id,
          areaName: chosenArea,
          newFinding: {
            equipment: equipment.trim() || 'Kiểm tra hiện trường',
            findingDescription: description.trim() || 'Ảnh chụp nhanh hiện trường cần kiểm tra',
            priority,
          },
        });
      }

      const count = assignPhotoIds.length;
      setAssignPhotoIds(null);
      setSelectedIds([]);
      setSelectMode(false);
      await onDataChanged();
      showToast(`Đã gắn ${count} ảnh vào báo cáo thành công.`, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể phân loại ảnh.', 'error');
    } finally {
      setIsAssigning(false);
    }
  };

  const viewingSrc = viewingPhoto
    ? viewingPhoto.annotatedDisplayUrl ||
      viewingPhoto.displayUrl ||
      viewingPhoto.originalDataUrl ||
      viewingPhoto.thumbnail ||
      null
    : null;

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      <PageHeader
        title="Ảnh Chưa Phân Loại"
        subtitle={`${photos.length} ảnh chụp nhanh đang chờ gắn vào báo cáo`}
        onBack={onBack}
        backLabel="Quay lại Trang chủ"
        right={
          photos.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedIds([]);
              }}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border transition-colors ${
                selectMode
                  ? 'bg-accent text-accent-fg border-transparent'
                  : 'bg-surface-subtle border-subtle text-secondary hover:text-primary'
              }`}
            >
              {selectMode ? 'Hủy chọn' : 'Chọn nhiều'}
            </button>
          )
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {caps.supportsCameraCapture && (
            <button
              type="button"
              onClick={onQuickCapture}
              className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
            >
              <Camera className="w-4 h-4" />
              Chụp Thêm
            </button>
          )}
          <button
            type="button"
            onClick={onPickFromGallery}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
              caps.supportsCameraCapture
                ? 'bg-surface hover:bg-surface-subtle border border-strong text-primary'
                : 'bg-accent hover:bg-accent-hover text-accent-fg shadow-sm'
            }`}
          >
            <ImagePlus className="w-4 h-4" />
            {caps.isDesktopWeb ? 'Tải Nhiều Ảnh Từ Máy' : 'Thêm Từ Thư Viện'}
          </button>
          {photos.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectMode(true);
                setSelectedIds(allSelected ? [] : photos.map((p) => p.id));
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-surface-subtle hover:bg-surface border border-subtle text-secondary text-xs font-bold inline-flex items-center gap-1.5 ml-auto"
            >
              {allSelected ? (
                <CheckSquare className="w-4 h-4 text-accent-text" />
              ) : (
                <Square className="w-4 h-4" />
              )}
              {allSelected ? 'Bỏ chọn hết' : 'Chọn tất cả'}
            </button>
          )}
        </div>
      </PageHeader>

      <div
        className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-4"
        onDragOver={(e) => {
          if (!caps.supportsDragAndDrop) return;
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={async (e) => {
          if (!caps.supportsDragAndDrop) return;
          e.preventDefault();
          setIsDragging(false);
          const dropped = Array.from(e.dataTransfer.files || []);
          if (dropped.length === 0) return;
          const imported = await importPhotosFromFiles(dropped, {
            status: 'UNCLASSIFIED',
            reportId: null,
            findingId: null,
          });
          if (imported.length > 0) {
            await onDataChanged();
            showToast(`Đã tải ${imported.length} ảnh vào kho chờ phân loại.`, 'success');
          }
        }}
      >
        {caps.supportsDragAndDrop && isDragging && (
          <div className="rounded-3xl border-2 border-dashed border-accent bg-accent-soft/60 p-6 text-center text-sm font-extrabold text-accent-text">
            Thả ảnh vào đây để thêm nhanh vào Kho Ảnh Chưa Phân Loại
          </div>
        )}
        {/* Contextual Multi-Select Action Bar */}
        {selectedIds.length > 0 && (
          <div className="sticky top-[132px] z-20 rounded-2xl p-3 bg-accent-soft border border-accent-border shadow-md flex items-center justify-between gap-3 animate-fade-in">
            <span className="text-sm font-extrabold text-primary">
              Đã chọn {selectedIds.length} ảnh
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openAssignModal(selectedIds)}
                className="min-h-[40px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <FolderPlus className="w-4 h-4" />
                Gắn Vào Báo Cáo
              </button>
              <button
                type="button"
                onClick={() => handleDeletePhotos(selectedIds)}
                aria-label="Xóa ảnh đã chọn"
                className="w-10 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {photos.length === 0 ? (
          <EmptyState
            icon={<Images className="w-7 h-7" />}
            title="Chưa có ảnh nào đang chờ phân loại"
            description={
              caps.supportsCameraCapture
                ? 'Nhấn "Chụp Thêm" để chụp ảnh hiện trường cực nhanh mà không cần chọn báo cáo hay khu vực trước.'
                : 'Nhấn "Tải Nhiều Ảnh Từ Máy" hoặc kéo thả nhiều ảnh từ máy tính vào đây để phân loại vào báo cáo sau.'
            }
            action={
              <button
                type="button"
                onClick={caps.supportsCameraCapture ? onQuickCapture : onPickFromGallery}
                className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center gap-2"
              >
                {caps.supportsCameraCapture ? (
                  <Camera className="w-4 h-4" />
                ) : (
                  <ImagePlus className="w-4 h-4" />
                )}
                {caps.supportsCameraCapture ? 'Chụp Ảnh Ngay' : 'Tải Ảnh Từ Máy Tính'}
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {photos.map((photo) => {
              const isSelected = selectedIds.includes(photo.id);
              const thumb =
                photo.thumbDisplayUrl ||
                photo.displayUrl ||
                photo.thumbnail ||
                photo.originalDataUrl;
              return (
                <div
                  key={photo.id}
                  className={`group relative aspect-square rounded-2xl overflow-hidden border-2 bg-surface transition-all ${
                    isSelected
                      ? 'border-accent ring-2 ring-accent/40 scale-[0.98]'
                      : 'border-subtle hover:border-strong'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (selectMode) toggleSelect(photo.id);
                      else setViewingPhoto(photo);
                    }}
                    className="w-full h-full block text-left"
                  >
                    {thumb && (
                      <img
                        src={thumb}
                        alt={photo.originalName}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      />
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent p-2.5 pt-6">
                      <div className="text-[11px] font-bold text-white truncate">
                        {new Date(photo.capturedAt).toLocaleString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          day: '2-digit',
                          month: '2-digit',
                        })}
                      </div>
                      <div className="text-[10px] text-slate-300 truncate">
                        {photo.originalName}
                      </div>
                    </div>
                  </button>

                  {/* >= 36px touch target selection circle */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!selectMode) setSelectMode(true);
                      toggleSelect(photo.id);
                    }}
                    aria-label={isSelected ? 'Bỏ chọn ảnh' : 'Chọn ảnh'}
                    className="absolute top-1.5 right-1.5 w-9 h-9 rounded-full flex items-center justify-center"
                  >
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center border-2 shadow transition-colors ${
                        isSelected
                          ? 'bg-accent border-accent text-accent-fg'
                          : 'bg-slate-900/70 border-white/85 text-transparent hover:bg-slate-900'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Fullscreen Photo Viewer */}
      <ImageLightbox
        src={viewingSrc}
        caption={viewingPhoto?.originalName}
        subtitle={
          viewingPhoto
            ? `${new Date(viewingPhoto.capturedAt).toLocaleString('vi-VN')} • ${Math.max(
                1,
                Math.round((viewingPhoto.fileSize || 0) / 1024)
              )} KB`
            : undefined
        }
        onClose={() => setViewingPhoto(null)}
        footer={
          viewingPhoto ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => openAssignModal([viewingPhoto.id])}
                className="flex-1 min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-extrabold inline-flex items-center justify-center gap-2"
              >
                <FolderPlus className="w-4 h-4" />
                Thêm Vào Báo Cáo
              </button>
              <button
                type="button"
                onClick={() => handleDeletePhotos([viewingPhoto.id])}
                className="min-h-[46px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                Xóa
              </button>
            </div>
          ) : undefined
        }
      />

      {/* Assign to Report / Finding Sheet */}
      <ModalSheet
        open={assignPhotoIds !== null}
        onClose={() => setAssignPhotoIds(null)}
        disableClose={isAssigning}
        title={`Gắn ${assignPhotoIds?.length || 0} Ảnh Vào Báo Cáo`}
        subtitle="Chọn báo cáo, khu vực và tạo mới hoặc gắn vào phát hiện có sẵn"
        maxWidthClass="max-w-xl"
        footer={
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isAssigning}
              onClick={() => setAssignPhotoIds(null)}
              className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={isAssigning}
              onClick={handleConfirmAssign}
              className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-sm font-bold"
            >
              {isAssigning ? 'Đang gắn ảnh...' : `Xác Nhận Gắn ${assignPhotoIds?.length || 0} Ảnh`}
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Step 1: Report */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-extrabold uppercase tracking-wide text-secondary">
                1. Chọn Báo Cáo
              </label>
              <div className="inline-flex rounded-lg border border-subtle bg-surface-subtle p-0.5 text-xs">
                <button
                  type="button"
                  disabled={reports.length === 0}
                  onClick={() => setReportMode('existing')}
                  className={`px-2.5 py-1 rounded-md font-bold disabled:opacity-40 ${
                    reportMode === 'existing'
                      ? 'bg-surface text-primary shadow-sm'
                      : 'text-muted'
                  }`}
                >
                  Có sẵn ({reports.length})
                </button>
                <button
                  type="button"
                  onClick={() => setReportMode('new')}
                  className={`px-2.5 py-1 rounded-md font-bold ${
                    reportMode === 'new' ? 'bg-surface text-primary shadow-sm' : 'text-muted'
                  }`}
                >
                  + Tạo mới
                </button>
              </div>
            </div>

            {reportMode === 'existing' && reports.length > 0 ? (
              <select
                value={selectedReportId}
                onChange={(e) => {
                  setSelectedReportId(e.target.value);
                  setTargetFindingId('');
                }}
                className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm font-semibold"
              >
                {reports.map((r) => (
                  <option key={r.id} value={r.id}>
                    [{r.unit}] {r.title} ({r.date})
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={newReportTitle}
                  onChange={(e) => setNewReportTitle(e.target.value)}
                  placeholder="Tên báo cáo mới (VD: Report Rides BNC...)"
                  className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                />
                <div className="flex flex-wrap gap-1.5">
                  {UNIT_PRESETS.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setNewReportUnit(u)}
                      className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold border ${
                        newReportUnit === u
                          ? 'bg-accent text-accent-fg border-transparent'
                          : 'bg-surface-subtle border-subtle text-secondary'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Area */}
          <div className="space-y-2">
            <label className="text-xs font-extrabold uppercase tracking-wide text-secondary block">
              2. Khu Vực / Trò Chơi
            </label>
            <input
              type="text"
              value={areaName}
              onChange={(e) => setAreaName(e.target.value)}
              placeholder="Nhập tên trò chơi hoặc chọn gợi ý..."
              className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
            />
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
              {[...reportAreas.map((a) => a.name), ...SUN_WORLD_RIDES.slice(0, 8)]
                .filter((v, i, arr) => arr.indexOf(v) === i)
                .slice(0, 10)
                .map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setAreaName(name)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold border ${
                      areaName === name
                        ? 'bg-accent text-accent-fg border-transparent'
                        : 'bg-surface-subtle border-subtle text-secondary'
                    }`}
                  >
                    {name}
                  </button>
                ))}
            </div>
          </div>

          {/* Step 3: Target Finding */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-extrabold uppercase tracking-wide text-secondary">
                3. Phát Hiện (Finding)
              </label>
              {reportMode === 'existing' && reportFindings.length > 0 && (
                <div className="inline-flex rounded-lg border border-subtle bg-surface-subtle p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFindingMode('new')}
                    className={`px-2.5 py-1 rounded-md font-bold ${
                      findingMode === 'new' ? 'bg-surface text-primary shadow-sm' : 'text-muted'
                    }`}
                  >
                    Tạo mới
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFindingMode('existing');
                      if (!targetFindingId && reportFindings[0]) {
                        setTargetFindingId(reportFindings[0].id);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md font-bold ${
                      findingMode === 'existing'
                        ? 'bg-surface text-primary shadow-sm'
                        : 'text-muted'
                    }`}
                  >
                    Gắn vào lỗi cũ
                  </button>
                </div>
              )}
            </div>

            {findingMode === 'existing' && reportFindings.length > 0 ? (
              <select
                value={targetFindingId}
                onChange={(e) => setTargetFindingId(e.target.value)}
                className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
              >
                {reportFindings.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.id} • {f.areaName} — {f.equipment || f.findingDescription.slice(0, 40)}
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-3">
                <input
                  type="text"
                  value={equipment}
                  onChange={(e) => setEquipment(e.target.value)}
                  placeholder="Tên thiết bị / bộ phận (VD: Bulông chân ghế, Dây đai...)"
                  className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                />
                <PrioritySelector value={priority} onChange={setPriority} compact />
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Mô tả nhanh rủi ro hoặc ghi chú hiện trường..."
                  className="w-full rrn-input rounded-xl p-3 text-sm"
                />
              </div>
            )}
          </div>
        </div>
      </ModalSheet>
    </div>
  );
}

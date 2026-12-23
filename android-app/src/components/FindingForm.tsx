import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  History,
  ImagePlus,
  Images,
  Loader2,
  Mic,
  MicOff,
  PenLine,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
  Upload,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { EQUIPMENT_PRESETS, SUN_WORLD_RIDES, TEAM_PRESETS } from '../constants/presets';
import { isNativeAndroid } from '../native/plugins';
import { getPlatformCapabilities } from '../platform/capabilities';
import {
  clearFindingDraft,
  loadFindingDraft,
  saveFindingDraft,
  type DraftSaveStatus,
  type FindingDraft,
} from '../services/draftService';
import {
  capturePhoto,
  importPhotosFromFiles,
  pickPhotosFromDevice,
  recognizeSpeechVietnamese,
  savePhotoCopyToGallery,
} from '../services/mediaService';
import {
  deletePhoto,
  generateNextFindingId,
  getKnownKeywords,
  getPhotoFullSrc,
  getPhotoPreviewSrc,
  getPhotos,
  getUserProfile,
  saveAnnotatedPhoto,
  unlinkPhotoToUnclassified,
} from '../services/repository';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type PhotoRecord,
  type PriorityLevel,
  type UserProfile,
} from '../types/models';
import { PermissionDialog } from './PermissionDialog';
import { PhotoAnnotator } from './PhotoAnnotator';
import { useConfirm } from './ui/ConfirmContext';
import {
  ModalSheet,
  PageHeader,
  PrioritySelector,
  SearchInput,
} from './ui/DesignSystem';
import { useToast } from './ui/ToastContext';
import { UnclassifiedPickerModal } from './UnclassifiedPickerModal';

interface Props {
  reportId: string;
  reportUnit?: string;
  currentArea?: InspectionArea;
  areas: InspectionArea[];
  unclassifiedPhotos: PhotoRecord[];
  initialFinding?: InspectionFinding;
  initialPreselectedPhotos?: PhotoRecord[];
  onSave: (finding: InspectionFinding, addAnother: boolean) => Promise<void>;
  onCancel: () => void;
  onPhotosChanged: () => Promise<void>;
}

export const FindingForm: React.FC<Props> = ({
  reportId,
  reportUnit,
  currentArea,
  areas,
  unclassifiedPhotos,
  initialFinding,
  initialPreselectedPhotos,
  onSave,
  onCancel,
  onPhotosChanged,
}) => {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const caps = useMemo(() => getPlatformCapabilities(), []);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isDraggingPhoto, setIsDraggingPhoto] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [draftStatus, setDraftStatus] = useState<DraftSaveStatus>({ state: 'idle' });
  const [recoverableDraft, setRecoverableDraft] = useState<FindingDraft | null>(null);
  const hydratedRef = useRef(false);
  const today = useMemo(() => new Date().toISOString().split('T')[0], []);
  const defaultDate = useMemo(
    () =>
      initialFinding?.date ||
      currentArea?.date ||
      (currentArea?.createdAt
        ? new Date(currentArea.createdAt).toISOString().split('T')[0]
        : today),
    [initialFinding, currentArea, today]
  );

  const [date, setDate] = useState(defaultDate);
  const [areaName, setAreaName] = useState(initialFinding?.areaName || currentArea?.name || '');
  const [showAreaPicker, setShowAreaPicker] = useState(false);
  const [areaSearch, setAreaSearch] = useState('');
  const [areaKeywords, setAreaKeywords] = useState<string[]>([]);

  const [equipment, setEquipment] = useState(initialFinding?.equipment || '');
  const [equipmentKeywords, setEquipmentKeywords] = useState<string[]>([]);
  const [findingDescription, setFindingDescription] = useState(
    initialFinding?.findingDescription || ''
  );
  const [priority, setPriority] = useState<PriorityLevel>(
    normalizePriority(initialFinding?.priority)
  );
  const [recommendation, setRecommendation] = useState(initialFinding?.recommendation || '');
  const [inspectedBy, setInspectedBy] = useState(initialFinding?.inspectedBy || '');

  const [photos, setPhotos] = useState<PhotoRecord[]>(() => {
    const base = initialFinding?.photos || [];
    if (initialPreselectedPhotos && initialPreselectedPhotos.length > 0) {
      const ids = new Set(base.map((p) => p.id));
      return [...base, ...initialPreselectedPhotos.filter((p) => !ids.has(p.id))];
    }
    return base;
  });
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [annotatingIdx, setAnnotatingIdx] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [showUnclassifiedPicker, setShowUnclassifiedPicker] = useState(false);
  const [permDialog, setPermDialog] = useState<{
    open: boolean;
    permission: 'camera' | 'microphone';
    permanentlyDenied: boolean;
  }>({ open: false, permission: 'camera', permanentlyDenied: false });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const webSpeechRef = useRef<any>(null);

  useEffect(() => {
    getUserProfile().then((p) => {
      setProfile(p);
      if (!initialFinding?.inspectedBy) {
        setInspectedBy(
          p?.name ? `${p.name}${p.unit ? ` (${p.unit})` : ''}` : 'Trịnh Văn Sơn (SHE)'
        );
      }
    });
    getKnownKeywords().then(({ areas: areaKw, equipment: eqKw }) => {
      setAreaKeywords(
        Array.from(new Set([...areas.map((a) => a.name), ...areaKw, ...SUN_WORLD_RIDES]))
      );
      setEquipmentKeywords(Array.from(new Set([...eqKw, ...EQUIPMENT_PRESETS])));
    });
    // Check if an unsaved draft exists from a previous session / refresh
    loadFindingDraft(reportId, initialFinding?.id)
      .then((draft) => {
        if (
          draft &&
          (draft.equipment || draft.findingDescription || draft.recommendation || draft.photoIds.length > 0)
        ) {
          setRecoverableDraft(draft);
        }
      })
      .catch(() => {})
      .finally(() => {
        hydratedRef.current = true;
      });
  }, [areas, initialFinding, reportId]);

  // Auto-save draft on form edits (debounced 800ms; NEVER claims saved if storage write fails!)
  useEffect(() => {
    if (!hydratedRef.current || !isDirty) return;
    setDraftStatus({ state: 'saving' });
    const timer = window.setTimeout(async () => {
      try {
        const savedAt = await saveFindingDraft({
          reportId,
          findingId: initialFinding?.id,
          date,
          areaName,
          equipment,
          findingDescription,
          priority,
          recommendation,
          inspectedBy,
          photoIds: photos.map((p) => p.id),
          savedAt: Date.now(),
        });
        setDraftStatus({ state: 'saved', savedAt });
      } catch (err: unknown) {
        setDraftStatus({
          state: 'error',
          message: err instanceof Error ? err.message : 'Không thể lưu bản nháp.',
        });
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    isDirty,
    reportId,
    initialFinding?.id,
    date,
    areaName,
    equipment,
    findingDescription,
    priority,
    recommendation,
    inspectedBy,
    photos,
  ]);

  // Warn before closing/reloading browser tab if user has unsaved edits
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const handleRestoreDraft = async () => {
    if (!recoverableDraft) return;
    setDate(recoverableDraft.date || defaultDate);
    setAreaName(recoverableDraft.areaName || areaName);
    setEquipment(recoverableDraft.equipment || '');
    setFindingDescription(recoverableDraft.findingDescription || '');
    setPriority(normalizePriority(recoverableDraft.priority));
    setRecommendation(recoverableDraft.recommendation || '');
    if (recoverableDraft.inspectedBy) setInspectedBy(recoverableDraft.inspectedBy);
    if (recoverableDraft.photoIds.length > 0) {
      try {
        const all = await getPhotos();
        const byId = new Map(all.map((p) => [p.id, p]));
        const restoredPhotos = recoverableDraft.photoIds
          .map((id) => byId.get(id))
          .filter((p): p is PhotoRecord => Boolean(p));
        if (restoredPhotos.length > 0) setPhotos(restoredPhotos);
      } catch {
        // ignore missing photo lookup
      }
    }
    setRecoverableDraft(null);
    setIsDirty(true);
    showToast('Đã khôi phục bản nháp chưa lưu.', 'success');
  };

  const handleDismissDraft = async () => {
    setRecoverableDraft(null);
    await clearFindingDraft(reportId, initialFinding?.id).catch(() => {});
  };

  const handleSafeCancel = async () => {
    if (isDirty) {
      const ok = await confirm({
        title: 'Rời khỏi biểu mẫu chưa lưu?',
        message:
          'Bạn đang có thay đổi chưa nhấn "Lưu Phát Hiện". Bản nháp gần nhất vẫn được lưu tạm, bạn có chắc muốn quay lại?',
        confirmLabel: 'Quay Lại',
        tone: 'warning',
      });
      if (!ok) return;
    }
    onCancel();
  };

  const handleDropDesktopPhotos = async (files: File[]) => {
    if (files.length === 0) return;
    const imported = await importPhotosFromFiles(files, {
      status: 'UNCLASSIFIED',
      reportId: null,
      findingId: null,
    });
    if (imported.length > 0) {
      setPhotos((prev) => {
        const next = [...prev, ...imported];
        setActivePhotoIdx(next.length - 1);
        return next;
      });
      setIsDirty(true);
      await onPhotosChanged();
      showToast(`Đã tải ${imported.length} ảnh từ máy tính.`, 'success', 2200);
    }
  };

  // Fixed Web Speech API handler: only commit final results to avoid duplicating interim words
  useEffect(() => {
    if (isNativeAndroid()) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'vi-VN';
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onresult = (ev: any) => {
        const finals: string[] = [];
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          if (ev.results[i].isFinal && ev.results[i][0]?.transcript) {
            finals.push(String(ev.results[i][0].transcript).trim());
          }
        }
        const chunk = finals.join(' ').trim();
        if (chunk) {
          setFindingDescription((prev) => (prev ? `${prev} ${chunk}` : chunk));
        }
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onerror = (ev: any) => {
        setIsListening(false);
        if (ev?.error === 'not-allowed') {
          setPermDialog({ open: true, permission: 'microphone', permanentlyDenied: true });
        }
      };
      rec.onend = () => setIsListening(false);
      webSpeechRef.current = rec;
    }
    return () => {
      try {
        webSpeechRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const handleSelectAreaName = (val: string) => {
    setAreaName(val);
    setIsDirty(true);
    const found = areas.find((a) => a.name.toLowerCase() === val.trim().toLowerCase());
    if (found) {
      const d =
        found.date ||
        (found.createdAt ? new Date(found.createdAt).toISOString().split('T')[0] : '');
      if (d) setDate(d);
    }
  };

  const handleCaptureCamera = async () => {
    const res = await capturePhoto({
      status: 'UNCLASSIFIED',
      reportId: null,
      findingId: null,
    });
    if (res.permissionDenied) {
      setPermDialog({
        open: true,
        permission: 'camera',
        permanentlyDenied: !!res.permanentlyDenied,
      });
      return;
    }
    if (res.cancelled) return;
    if (res.error) {
      showToast(res.error, 'error');
      return;
    }
    if (res.photo) {
      setPhotos((prev) => {
        const next = [...prev, res.photo!];
        setActivePhotoIdx(next.length - 1);
        return next;
      });
      await onPhotosChanged();
      showToast('Đã chụp và lưu ảnh vào phát hiện.', 'success', 2200);
    }
  };

  const handlePickGallery = async () => {
    const res = await pickPhotosFromDevice({
      multiple: true,
      status: 'UNCLASSIFIED',
      reportId: null,
      findingId: null,
    });
    if (res.cancelled) return;
    if (res.error) {
      showToast(res.error, 'error');
      return;
    }
    if (res.photos.length > 0) {
      setPhotos((prev) => {
        const next = [...prev, ...res.photos];
        setActivePhotoIdx(next.length - 1);
        return next;
      });
      setIsDirty(true);
      await onPhotosChanged();
      showToast(`Đã thêm ${res.photos.length} ảnh.`, 'success', 2200);
    }
  };

  const handleSpeechToggle = async () => {
    if (isNativeAndroid()) {
      setIsListening(true);
      try {
        const res = await recognizeSpeechVietnamese();
        if (!res.cancelled && res.text) {
          setFindingDescription((prev) => (prev ? `${prev} ${res.text}` : res.text!));
          showToast('Đã ghi nhận giọng nói tiếng Việt.', 'success', 2000);
        } else if (res.error) {
          showToast(res.error, 'warning');
        }
      } finally {
        setIsListening(false);
      }
      return;
    }

    if (!webSpeechRef.current) {
      showToast('Trình duyệt hiện tại không hỗ trợ nhận diện giọng nói.', 'warning');
      return;
    }
    if (isListening) {
      try {
        webSpeechRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
    } else {
      try {
        webSpeechRef.current.start();
        setIsListening(true);
      } catch {
        setIsListening(false);
      }
    }
  };

  const activePhoto = photos[activePhotoIdx] || photos[0] || null;

  const handleSaveAnnotated = async (annotatedDataUrl: string) => {
    if (annotatingIdx === null || !photos[annotatingIdx]) return;
    const target = photos[annotatingIdx];
    try {
      const updated = await saveAnnotatedPhoto(target.id, annotatedDataUrl);
      setPhotos((prev) => prev.map((p, idx) => (idx === annotatingIdx ? updated : p)));
      setAnnotatingIdx(null);
      await onPhotosChanged();
      showToast('Đã lưu ảnh đánh dấu lỗi.', 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Lỗi lưu ảnh đánh dấu.', 'error');
    }
  };

  const handleSaveCopyToGallery = async () => {
    if (!activePhoto) return;
    const res = await savePhotoCopyToGallery(activePhoto);
    showToast(res.message, res.ok ? 'success' : 'error');
  };

  const handleUnlinkActivePhoto = async () => {
    if (!activePhoto) return;
    await unlinkPhotoToUnclassified(activePhoto.id);
    setPhotos((prev) => {
      const next = prev.filter((p) => p.id !== activePhoto.id);
      setActivePhotoIdx((idx) => Math.max(0, Math.min(idx, next.length - 1)));
      return next;
    });
    await onPhotosChanged();
    showToast('Đã đưa ảnh về kho "Ảnh chưa phân loại".', 'info');
  };

  const handleDeleteActivePhoto = async () => {
    if (!activePhoto) return;
    const ok = await confirm({
      title: 'Xóa ảnh này?',
      message: 'Ảnh sẽ bị xóa khỏi thiết bị và khỏi phát hiện hiện tại.',
      confirmLabel: 'Xóa Ảnh',
      tone: 'danger',
    });
    if (!ok) return;
    await deletePhoto(activePhoto.id);
    setPhotos((prev) => {
      const next = prev.filter((p) => p.id !== activePhoto.id);
      setActivePhotoIdx((idx) => Math.max(0, Math.min(idx, next.length - 1)));
      return next;
    });
    await onPhotosChanged();
    showToast('Đã xóa ảnh.', 'info');
  };

  const handleSubmit = async (addAnother: boolean) => {
    const cleanArea = areaName.trim();
    if (!cleanArea) {
      showToast('Vui lòng nhập hoặc chọn Khu Vực / Trò Chơi (Area).', 'warning');
      return;
    }
    if (!findingDescription.trim() && !equipment.trim()) {
      showToast('Vui lòng nhập tên thiết bị hoặc mô tả lỗi.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const id =
        initialFinding?.id || (await generateNextFindingId(reportId, reportUnit || profile?.unit));
      const matchedArea = areas.find((a) => a.name.toLowerCase() === cleanArea.toLowerCase());
      const finding: InspectionFinding = {
        id,
        reportId,
        areaId: matchedArea?.id || initialFinding?.areaId || currentArea?.id || '',
        areaName: cleanArea,
        equipment: equipment.trim(),
        findingDescription: findingDescription.trim(),
        priority,
        recommendation: recommendation.trim(),
        inspectedBy: inspectedBy.trim() || profile?.name || 'Trịnh Văn Sơn (SHE)',
        date: date || today,
        status: initialFinding?.status || 'Open',
        createdTime: initialFinding?.createdTime || Date.now(),
        updatedAt: Date.now(),
        photos: photos.map((p, idx) => ({
          ...p,
          status: 'CLASSIFIED',
          reportId,
          findingId: id,
          sortOrder: idx,
        })),
      };

      await onSave(finding, addAnother);
      await clearFindingDraft(reportId, initialFinding?.id).catch(() => {});
      setIsDirty(false);
      setDraftStatus({ state: 'idle' });
      setRecoverableDraft(null);
      if (addAnother) {
        setEquipment('');
        setFindingDescription('');
        setRecommendation('');
        setPhotos([]);
        setActivePhotoIdx(0);
        showToast(`Đã lưu ${id}! Sẵn sàng ghi nhận phát hiện tiếp theo.`, 'success');
      } else {
        showToast(initialFinding ? `Đã cập nhật ${id}.` : `Đã lưu phát hiện ${id}.`, 'success');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Không thể lưu phát hiện.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const filteredAreaKeywords = useMemo(() => {
    const q = areaSearch.trim().toLowerCase();
    if (!q) return areaKeywords;
    return areaKeywords.filter((k) => k.toLowerCase().includes(q));
  }, [areaKeywords, areaSearch]);

  const activePreviewUrl = activePhoto ? getPhotoPreviewSrc(activePhoto) : '';

  return (
    <div className="min-h-screen bg-app pb-8">
      <PageHeader
        title={initialFinding ? `Chỉnh Sửa ${initialFinding.id}` : 'Ghi Nhận Phát Hiện Mới'}
        subtitle={
          <span className="inline-flex items-center flex-wrap gap-2">
            <span>{areaName ? `Khu vực: ${areaName}` : 'Ghi nhận rủi ro hiện trường'}</span>
            {draftStatus.state === 'saving' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-accent-text">
                <Loader2 className="w-3 h-3 animate-spin" />
                Đang lưu nháp...
              </span>
            )}
            {draftStatus.state === 'saved' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rrn-success-text)]">
                <Clock className="w-3 h-3" />
                Đã tự lưu nháp lúc{' '}
                {new Date(draftStatus.savedAt).toLocaleTimeString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            )}
            {draftStatus.state === 'error' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rrn-danger-text)]">
                <AlertCircle className="w-3 h-3" />
                Lỗi lưu nháp: {draftStatus.message}
              </span>
            )}
          </span>
        }
        onBack={handleSafeCancel}
        backLabel="Quay lại"
        right={
          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSubmit(false)}
            className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-sm font-bold inline-flex items-center gap-1.5 shadow-sm"
          >
            <Check className="w-4 h-4" />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu'}</span>
          </button>
        }
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
        {/* Draft Recovery Banner */}
        {recoverableDraft && (
          <div className="rounded-2xl p-3.5 bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] flex flex-wrap items-center justify-between gap-3 animate-fade-in">
            <div className="flex items-center gap-2.5 text-xs font-bold">
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>
                Phát hiện bản nháp tự lưu lúc{' '}
                {new Date(recoverableDraft.savedAt).toLocaleString('vi-VN')} (
                {recoverableDraft.equipment || recoverableDraft.findingDescription.slice(0, 40) || 'Có dữ liệu'}).
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRestoreDraft}
                className="min-h-[36px] px-3.5 rounded-xl bg-accent text-accent-fg text-xs font-bold"
              >
                Khôi Phục Bản Nháp
              </button>
              <button
                type="button"
                onClick={handleDismissDraft}
                className="min-h-[36px] px-3 rounded-xl border border-strong bg-surface text-secondary text-xs font-semibold"
              >
                Bỏ qua
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN (Sticky on Desktop): Photo Stage & Platform-Adapted Controls */}
          <section
            className="lg:col-span-5 lg:sticky lg:top-24 space-y-3"
            onDragOver={(e) => {
              if (!caps.supportsDragAndDrop) return;
              e.preventDefault();
              setIsDraggingPhoto(true);
            }}
            onDragLeave={() => setIsDraggingPhoto(false)}
            onDrop={(e) => {
              if (!caps.supportsDragAndDrop) return;
              e.preventDefault();
              setIsDraggingPhoto(false);
              handleDropDesktopPhotos(Array.from(e.dataTransfer.files || []));
            }}
          >
            <div
              className={`rrn-card rounded-3xl overflow-hidden transition-all ${
                isDraggingPhoto ? 'ring-2 ring-accent border-accent' : ''
              }`}
            >
              {/* Photo Stage */}
              <div className="relative bg-slate-950 aspect-[4/3] flex items-center justify-center overflow-hidden">
                {activePhoto && activePreviewUrl ? (
                  <>
                    <img
                      src={activePreviewUrl}
                      alt={activePhoto.originalName}
                      className="w-full h-full object-contain"
                    />
                    {/* Top Left Badges */}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span className="px-2.5 py-1 rounded-full bg-slate-950/80 text-white text-xs font-bold">
                        {activePhotoIdx + 1} / {photos.length}
                      </span>
                      {(activePhoto.annotatedPath || activePhoto.annotatedDataUrl) && (
                        <span className="px-2.5 py-1 rounded-full bg-emerald-600/95 text-white text-[11px] font-bold">
                          Đã đánh dấu
                        </span>
                      )}
                    </div>

                    {/* Carousel Prev / Next */}
                    {photos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setActivePhotoIdx((i) => (i - 1 + photos.length) % photos.length)
                          }
                          aria-label="Ảnh trước"
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-slate-950/75 hover:bg-slate-900 text-white flex items-center justify-center"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setActivePhotoIdx((i) => (i + 1) % photos.length)}
                          aria-label="Ảnh tiếp theo"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-slate-950/75 hover:bg-slate-900 text-white flex items-center justify-center"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <div className="text-center p-6 space-y-2 text-slate-300">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-amber-400">
                      {caps.supportsCameraCapture ? (
                        <Camera className="w-7 h-7" />
                      ) : (
                        <ImagePlus className="w-7 h-7" />
                      )}
                    </div>
                    <p className="text-sm font-bold text-white">
                      {isDraggingPhoto
                        ? 'Thả ảnh vào đây để đính kèm ngay'
                        : 'Chưa có ảnh minh chứng'}
                    </p>
                    <p className="text-xs text-slate-400 max-w-xs mx-auto">
                      {caps.supportsCameraCapture
                        ? 'Chụp ảnh bằng Camera, chọn từ Thư viện hoặc lấy từ kho Ảnh chưa phân loại.'
                        : 'Kéo thả nhiều ảnh từ máy tính vào đây, hoặc nhấn Tải Ảnh Từ Máy bên dưới.'}
                    </p>
                  </div>
                )}
              </div>

              {/* Photo Add Actions: Desktop Web shows Upload + Kho ONLY (ZERO Camera button!); Android/iOS shows Camera + Gallery + Kho */}
              <div
                className={`p-3 border-t border-subtle bg-surface grid gap-2 ${
                  caps.supportsCameraCapture ? 'grid-cols-3' : 'grid-cols-2'
                }`}
              >
                {caps.supportsCameraCapture && (
                  <button
                    type="button"
                    onClick={handleCaptureCamera}
                    className="min-h-[44px] px-2.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>Chụp Ảnh</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handlePickGallery}
                  className={`min-h-[44px] px-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                    caps.supportsCameraCapture
                      ? 'bg-surface-subtle hover:bg-surface border border-subtle text-primary'
                      : 'bg-accent hover:bg-accent-hover text-accent-fg'
                  }`}
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>{caps.isDesktopWeb ? 'Tải Ảnh Từ Máy' : 'Thư Viện'}</span>
                </button>
                <button
                  type="button"
                  disabled={unclassifiedPhotos.length === 0}
                  onClick={() => setShowUnclassifiedPicker(true)}
                  className="min-h-[44px] px-2.5 rounded-xl bg-[var(--rrn-p2-bg)] border border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] disabled:opacity-45 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Images className="w-4 h-4 shrink-0" />
                  <span>Kho ({unclassifiedPhotos.length})</span>
                </button>
              </div>

              {/* Active Photo Tools (Clean row, >=40px buttons) */}
              {activePhoto && (
                <div className="px-3 pb-3 pt-0 bg-surface space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => setAnnotatingIdx(activePhotoIdx)}
                      className="min-h-[40px] px-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <PenLine className="w-3.5 h-3.5" />
                      Đánh Dấu
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCopyToGallery}
                      className="min-h-[40px] px-2.5 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-secondary text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Lưu Máy
                    </button>
                    <button
                      type="button"
                      onClick={handleUnlinkActivePhoto}
                      className="min-h-[40px] px-2.5 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-secondary text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Gỡ Ảnh
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteActivePhoto}
                      className="min-h-[40px] px-2.5 rounded-xl bg-[var(--rrn-danger-bg)] border border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa Ảnh
                    </button>
                  </div>

                  {/* Filmstrip thumbnails */}
                  {photos.length > 1 && (
                    <div className="flex gap-2 overflow-x-auto no-scrollbar pt-1">
                      {photos.map((p, idx) => {
                        const thumb = getPhotoPreviewSrc(p);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setActivePhotoIdx(idx)}
                            className={`w-14 h-14 rounded-xl overflow-hidden border-2 shrink-0 ${
                              idx === activePhotoIdx
                                ? 'border-accent ring-2 ring-accent/40'
                                : 'border-subtle opacity-75 hover:opacity-100'
                            }`}
                          >
                            {thumb && (
                              <img src={thumb} alt="" className="w-full h-full object-cover" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* RIGHT COLUMN: Structured Inspection Form */}
          <section className="lg:col-span-7 space-y-4">
            <div className="rrn-card rounded-3xl p-4 sm:p-6 space-y-5">
              {/* Row 1: Area & Date */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                <div className="sm:col-span-8 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-extrabold uppercase tracking-wide text-secondary">
                      Khu vực / Trò chơi (Area) *
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowAreaPicker(true)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-accent-soft text-accent-text text-xs font-bold inline-flex items-center gap-1"
                    >
                      <History className="w-3.5 h-3.5" />
                      Chọn từ danh sách
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={areaName}
                      onChange={(e) => handleSelectAreaName(e.target.value)}
                      placeholder="Nhập hoặc chọn khu vực / trò chơi..."
                      className="w-full min-h-[44px] rrn-input rounded-xl pl-3.5 pr-10 text-sm font-semibold"
                    />
                    {areaName && (
                      <button
                        type="button"
                        onClick={() => setAreaName('')}
                        aria-label="Xóa tên khu vực"
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-muted hover:text-primary absolute right-1 top-1/2 -translate-y-1/2"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {areaKeywords.slice(0, 6).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => handleSelectAreaName(item)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                          areaName === item
                            ? 'bg-accent text-accent-fg border-transparent'
                            : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sm:col-span-4 space-y-2">
                  <label className="text-xs font-extrabold uppercase tracking-wide text-secondary flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-accent-text" />
                    Ngày kiểm tra
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm font-semibold"
                  />
                </div>
              </div>

              {/* Row 2: Equipment */}
              <div className="space-y-2">
                <label className="text-xs font-extrabold uppercase tracking-wide text-secondary flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-accent-text" />
                  Tên bộ phận / Thiết bị (Equipment)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={equipment}
                    onChange={(e) => {
                      setEquipment(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="VD: Cơ cấu khóa ghế, Bulông bắt ghế, Tủ điện..."
                    className="w-full min-h-[44px] rrn-input rounded-xl pl-3.5 pr-10 text-sm"
                  />
                  {equipment && (
                    <button
                      type="button"
                      onClick={() => setEquipment('')}
                      aria-label="Xóa tên thiết bị"
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-muted hover:text-primary absolute right-1 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {equipmentKeywords.slice(0, 6).map((eq) => (
                    <button
                      key={eq}
                      type="button"
                      onClick={() => setEquipment(eq)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-surface-subtle hover:bg-surface border border-subtle text-xs font-medium text-secondary"
                    >
                      {eq}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 3: Priority Level */}
              <div className="space-y-2">
                <label className="text-xs font-extrabold uppercase tracking-wide text-secondary block">
                  Cấp độ ưu tiên (Priority Level) *
                </label>
                <PrioritySelector
                  value={priority}
                  onChange={(val) => {
                    setPriority(val);
                    setIsDirty(true);
                  }}
                />
              </div>

              {/* Row 4: Finding Description + Speech-to-Text */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-extrabold uppercase tracking-wide text-secondary">
                    Mô tả rủi ro / Phát hiện (Findings) *
                  </label>
                  <button
                    type="button"
                    onClick={handleSpeechToggle}
                    className={`min-h-[36px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                      isListening
                        ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                        : 'bg-surface-subtle border-subtle text-secondary hover:text-primary hover:border-strong'
                    }`}
                  >
                    {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    {isListening ? 'Đang nghe... (Nhấn dừng)' : 'Nói Tiếng Việt'}
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={findingDescription}
                  onChange={(e) => {
                    setFindingDescription(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Mô tả chi tiết vị trí, tình trạng hư hỏng, mức độ rủi ro an toàn..."
                  className="w-full rrn-input rounded-2xl p-3.5 text-sm leading-relaxed"
                />
              </div>

              {/* Row 5: Recommendations + Team Presets */}
              <div className="space-y-2">
                <label className="text-xs font-extrabold uppercase tracking-wide text-secondary block">
                  Đề xuất khắc phục (Recommendations)
                </label>
                <textarea
                  rows={3}
                  value={recommendation}
                  onChange={(e) => {
                    setRecommendation(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Biện pháp xử lý đề xuất & đơn vị phụ trách khắc phục..."
                  className="w-full rrn-input rounded-2xl p-3.5 text-sm leading-relaxed"
                />
                <div className="flex flex-wrap gap-1.5">
                  {TEAM_PRESETS.map((team) => (
                    <button
                      key={team}
                      type="button"
                      onClick={() =>
                        setRecommendation((prev) =>
                          prev ? `${prev}\n• Phụ trách: ${team}` : `Phụ trách: ${team}`
                        )
                      }
                      className="min-h-[32px] px-2.5 rounded-lg bg-surface-subtle hover:bg-surface border border-subtle text-xs font-medium text-secondary"
                    >
                      + {team.split('/')[0].trim()}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 6: Inspected By */}
              <div className="space-y-2">
                <label className="text-xs font-extrabold uppercase tracking-wide text-secondary flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-accent-text" />
                  Thanh tra viên ghi nhận (Inspected By)
                </label>
                <input
                  type="text"
                  value={inspectedBy}
                  onChange={(e) => {
                    setInspectedBy(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
                />
              </div>

              {/* Submit Action Row */}
              <div className="pt-2 border-t border-subtle flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSubmit(false)}
                  className="flex-1 min-h-[48px] px-5 rounded-2xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-fg text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm"
                >
                  <Check className="w-5 h-5" />
                  {isSaving
                    ? 'Đang lưu...'
                    : initialFinding
                    ? 'Lưu Thay Đổi'
                    : 'Lưu Phát Hiện'}
                </button>
                {!initialFinding && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSubmit(true)}
                    className="flex-1 min-h-[48px] px-5 rounded-2xl bg-surface hover:bg-surface-subtle border border-strong text-primary text-sm font-bold inline-flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4 text-accent-text" />
                    Lưu & Ghi Lỗi Tiếp Theo
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Saved Area Keywords Picker Modal */}
      <ModalSheet
        open={showAreaPicker}
        onClose={() => setShowAreaPicker(false)}
        title="Chọn Khu Vực / Trò Chơi"
        subtitle="Danh sách khu vực đã dùng và gợi ý chuẩn Sun World"
      >
        <div className="space-y-3">
          <SearchInput
            value={areaSearch}
            onChange={setAreaSearch}
            placeholder="Tìm tên trò chơi..."
          />
          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {filteredAreaKeywords.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  handleSelectAreaName(item);
                  setShowAreaPicker(false);
                }}
                className={`w-full min-h-[44px] px-3.5 rounded-xl text-left text-sm font-semibold border transition-colors ${
                  areaName === item
                    ? 'bg-accent-soft border-accent-border text-accent-text'
                    : 'bg-surface-subtle border-subtle text-primary hover:border-strong'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      </ModalSheet>

      {/* Photo Annotator Fullscreen Overlay */}
      {annotatingIdx !== null && photos[annotatingIdx] && (
        <PhotoAnnotator
          imageUrl={getPhotoFullSrc(photos[annotatingIdx])}
          onSave={handleSaveAnnotated}
          onClose={() => setAnnotatingIdx(null)}
        />
      )}

      {/* Unclassified Photo Picker */}
      <UnclassifiedPickerModal
        open={showUnclassifiedPicker}
        photos={unclassifiedPhotos}
        title="Gắn Ảnh Từ Kho Chưa Phân Loại"
        onClose={() => setShowUnclassifiedPicker(false)}
        onConfirm={(chosen) => {
          setShowUnclassifiedPicker(false);
          setPhotos((prev) => {
            const ids = new Set(prev.map((p) => p.id));
            const merged = [...prev, ...chosen.filter((p) => !ids.has(p.id))];
            setActivePhotoIdx(merged.length - 1);
            return merged;
          });
          showToast(`Đã chọn thêm ${chosen.length} ảnh.`, 'success', 2000);
        }}
      />

      {/* Camera / Microphone Permission Dialog */}
      <PermissionDialog
        open={permDialog.open}
        permissionName={permDialog.permission}
        permanentlyDenied={permDialog.permanentlyDenied}
        onRetry={() => {
          if (permDialog.permission === 'camera') handleCaptureCamera();
          else handleSpeechToggle();
        }}
        onClose={() =>
          setPermDialog({ open: false, permission: 'camera', permanentlyDenied: false })
        }
      />
    </div>
  );
};

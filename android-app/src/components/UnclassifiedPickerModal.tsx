import { useEffect, useState } from 'react';
import { Check, CheckSquare, Images, Square } from 'lucide-react';
import type { PhotoRecord } from '../types/models';
import { EmptyState, ModalSheet } from './ui/DesignSystem';

interface UnclassifiedPickerModalProps {
  open: boolean;
  photos: PhotoRecord[];
  title?: string;
  onConfirm: (selected: PhotoRecord[]) => void;
  onClose: () => void;
}

export function UnclassifiedPickerModal({
  open,
  photos,
  title = 'Chọn từ Ảnh chưa phân loại',
  onConfirm,
  onClose,
}: UnclassifiedPickerModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Reset stale selections whenever modal opens or closes
  useEffect(() => {
    if (!open) {
      setSelectedIds([]);
      return;
    }
    const validIds = new Set(photos.map((p) => p.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [open, photos]);

  const toggle = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allSelected = photos.length > 0 && selectedIds.length === photos.length;
  const toggleAll = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(photos.map((p) => p.id));
  };

  const handleConfirm = () => {
    const selected = photos.filter((p) => selectedIds.includes(p.id));
    setSelectedIds([]);
    onConfirm(selected);
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={title}
      subtitle={`${photos.length} ảnh đang chờ phân loại`}
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-secondary">
            Đã chọn: <strong className="text-accent-text">{selectedIds.length}</strong> ảnh
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={handleConfirm}
              className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 text-accent-fg text-sm font-bold"
            >
              Gắn {selectedIds.length || ''} Ảnh
            </button>
          </div>
        </div>
      }
    >
      {photos.length === 0 ? (
        <EmptyState
          icon={<Images className="w-7 h-7" />}
          title="Chưa có ảnh nào trong kho chờ phân loại"
          description="Nhấn nút Chụp Nhanh để chụp ảnh hiện trường trước rồi gắn vào báo cáo sau."
        />
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={toggleAll}
              className="min-h-[38px] px-3 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-xs font-bold text-secondary inline-flex items-center gap-1.5"
            >
              {allSelected ? <CheckSquare className="w-4 h-4 text-accent-text" /> : <Square className="w-4 h-4" />}
              {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
            </button>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
            {photos.map((photo) => {
              const isSelected = selectedIds.includes(photo.id);
              const src =
                photo.thumbDisplayUrl ||
                photo.displayUrl ||
                photo.thumbnail ||
                photo.originalDataUrl;
              return (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => toggle(photo.id)}
                  aria-pressed={isSelected}
                  className={`relative aspect-square rounded-2xl overflow-hidden border-2 transition-all bg-surface-subtle ${
                    isSelected
                      ? 'border-accent ring-2 ring-accent/40 scale-[0.98]'
                      : 'border-subtle hover:border-strong'
                  }`}
                >
                  {src && (
                    <img src={src} alt={photo.originalName} className="w-full h-full object-cover" />
                  )}
                  <div
                    className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center border-2 shadow ${
                      isSelected
                        ? 'bg-accent border-accent text-accent-fg'
                        : 'bg-slate-900/70 border-white/80 text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </div>
                  <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-slate-950/85 to-transparent px-1.5 py-1 text-[10px] text-slate-100 font-medium text-left truncate">
                    {new Date(photo.capturedAt).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </ModalSheet>
  );
}

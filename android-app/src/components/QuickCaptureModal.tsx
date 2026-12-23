import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, FolderOpen, Trash2, X } from 'lucide-react';
import type { PhotoRecord } from '../types/models';
import { useOverlayBackHandler } from './ui/BackStackContext';

interface QuickCaptureModalProps {
  open: boolean;
  capturedPhotos: PhotoRecord[];
  totalUnclassifiedCount: number;
  isCapturing: boolean;
  errorMessage?: string | null;
  onCaptureAnother: () => void;
  onDeletePhoto?: (photoId: string) => void;
  onOpenUnclassified: () => void;
  onClose: () => void;
}

export function QuickCaptureModal({
  open,
  capturedPhotos,
  totalUnclassifiedCount,
  isCapturing,
  errorMessage,
  onCaptureAnother,
  onDeletePhoto,
  onOpenUnclassified,
  onClose,
}: QuickCaptureModalProps) {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (capturedPhotos.length > 0) {
      setActiveIndex(capturedPhotos.length - 1);
    } else {
      setActiveIndex(0);
    }
  }, [capturedPhotos.length]);

  useOverlayBackHandler(open, onClose, 'quick-capture-modal');

  if (!open) return null;

  const activePhoto = capturedPhotos[activeIndex] || capturedPhotos[capturedPhotos.length - 1];
  const displaySrc =
    activePhoto?.annotatedDisplayUrl ||
    activePhoto?.displayUrl ||
    activePhoto?.originalDataUrl ||
    activePhoto?.thumbnail;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col animate-fade-in"
    >
      {/* Top Bar (Dark media viewer aesthetic appropriate for photo review) */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 pt-safe">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
            <Camera className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold text-white truncate">
              Chụp Nhanh Hiện Trường
            </div>
            <div className="text-xs text-amber-300 font-medium truncate">
              Phiên này: {capturedPhotos.length} ảnh • Kho chờ phân loại: {totalUnclassifiedCount}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng cửa sổ chụp nhanh"
          className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Preview Stage */}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center justify-center gap-4">
        {errorMessage && (
          <div className="w-full max-w-md bg-rose-950/90 border border-rose-700 text-rose-100 rounded-2xl px-4 py-3 text-xs font-semibold">
            {errorMessage}
          </div>
        )}

        {activePhoto && displaySrc ? (
          <div className="w-full max-w-md space-y-2.5">
            <div className="relative rounded-2xl overflow-hidden border border-slate-700 bg-black aspect-[4/3] flex items-center justify-center shadow-2xl">
              <img
                src={displaySrc}
                alt={activePhoto.originalName}
                className="w-full h-full object-contain"
              />
              <span className="absolute top-3 left-3 bg-emerald-600/95 text-white text-[11px] font-bold px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Đã lưu Offline
              </span>
              {onDeletePhoto && (
                <button
                  type="button"
                  onClick={() => onDeletePhoto(activePhoto.id)}
                  title="Xóa ảnh vừa chụp"
                  aria-label="Xóa ảnh vừa chụp"
                  className="absolute top-3 right-3 min-h-[36px] px-2.5 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1 shadow"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa
                </button>
              )}
            </div>
            <div className="flex items-center justify-between text-xs text-slate-400 px-1">
              <span className="truncate max-w-[65%]">{activePhoto.originalName}</span>
              <span>{new Date(activePhoto.capturedAt).toLocaleTimeString('vi-VN')}</span>
            </div>
          </div>
        ) : (
          <div className="text-center space-y-3 py-10 max-w-xs">
            <div className="w-16 h-16 mx-auto rounded-3xl bg-slate-900 border border-slate-800 flex items-center justify-center">
              <Camera className="w-8 h-8 text-amber-400" />
            </div>
            <p className="text-sm font-semibold text-slate-200">
              {isCapturing ? 'Đang mở máy ảnh...' : 'Sẵn sàng chụp ảnh hiện trường'}
            </p>
            <p className="text-xs text-slate-400">
              Ảnh sẽ được lưu trực tiếp vào thư mục Ảnh chưa phân loại để bạn gắn vào báo cáo sau.
            </p>
          </div>
        )}

        {/* Interactive Session Filmstrip */}
        {capturedPhotos.length > 1 && (
          <div className="w-full max-w-md">
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {capturedPhotos.map((p, idx) => {
                const thumb = p.thumbDisplayUrl || p.displayUrl || p.thumbnail || p.originalDataUrl;
                const selected = idx === activeIndex;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    aria-label={`Xem ảnh số ${idx + 1}`}
                    className={`w-16 h-16 rounded-xl overflow-hidden border-2 shrink-0 bg-slate-900 transition-all ${
                      selected
                        ? 'border-amber-400 ring-2 ring-amber-400/40 scale-105'
                        : 'border-slate-700 opacity-75 hover:opacity-100'
                    }`}
                  >
                    {thumb && (
                      <img src={thumb} alt={p.originalName} className="w-full h-full object-cover" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Thumb-friendly Bottom Controls */}
      <div className="p-4 border-t border-slate-800 bg-slate-950 pb-safe">
        <div className="max-w-md mx-auto space-y-2.5">
          <button
            type="button"
            disabled={isCapturing}
            onClick={onCaptureAnother}
            className="w-full min-h-[52px] rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-98 disabled:opacity-60 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition-all"
          >
            <Camera className="w-5 h-5" />
            {isCapturing ? 'Đang mở máy ảnh...' : 'CHỤP TIẾP NGAY'}
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onOpenUnclassified}
              className="min-h-[46px] rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-700"
            >
              <FolderOpen className="w-4 h-4" />
              Phân Loại ({totalUnclassifiedCount})
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-200 font-bold text-xs border border-slate-700"
            >
              Xong
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

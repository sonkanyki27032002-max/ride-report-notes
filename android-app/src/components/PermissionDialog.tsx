import { Camera, Mic, Settings } from 'lucide-react';
import { openAndroidAppSettings } from '../services/mediaService';
import { ModalSheet } from './ui/DesignSystem';

interface PermissionDialogProps {
  open: boolean;
  permissionName: 'camera' | 'microphone';
  permanentlyDenied: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export function PermissionDialog({
  open,
  permissionName,
  permanentlyDenied,
  onRetry,
  onClose,
}: PermissionDialogProps) {
  const isCamera = permissionName === 'camera';

  const title = isCamera ? 'Cần quyền truy cập Máy ảnh' : 'Cần quyền truy cập Micro';
  const description = isCamera
    ? permanentlyDenied
      ? 'Quyền Máy ảnh đang bị tắt trong Cài đặt Android. Vui lòng mở Cài đặt Ứng dụng → Quyền → Máy ảnh → Chọn "Cho phép khi dùng ứng dụng" để chụp ảnh hiện trường.'
      : 'Ride Report Notes cần quyền Máy ảnh để chụp ảnh hiện trường và lưu trực tiếp vào bộ nhớ ứng dụng khi làm việc Offline.'
    : permanentlyDenied
    ? 'Quyền Micro đang bị tắt trong Cài đặt Android. Vui lòng mở Cài đặt Ứng dụng → Quyền → Micro → Cho phép để dùng nhập liệu giọng nói.'
    : 'Ride Report Notes cần quyền Micro để chuyển giọng nói tiếng Việt thành nội dung mô tả lỗi nhanh tại hiện trường.';

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={title}
      maxWidthClass="max-w-md"
      footer={
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-semibold"
          >
            Để sau
          </button>
          {permanentlyDenied ? (
            <button
              type="button"
              onClick={async () => {
                await openAndroidAppSettings();
                onClose();
              }}
              className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center gap-2"
            >
              <Settings className="w-4 h-4" />
              Mở Cài Đặt
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onRetry();
              }}
              className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold"
            >
              Cấp Quyền & Thử Lại
            </button>
          )}
        </div>
      }
    >
      <div className="flex items-start gap-3.5">
        <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent-border text-accent-text flex items-center justify-center shrink-0">
          {isCamera ? <Camera className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </div>
        <div className="space-y-2">
          <p className="text-sm text-secondary leading-relaxed">{description}</p>
          <p className="text-xs text-muted">
            Ứng dụng chỉ sử dụng quyền này khi bạn chủ động thao tác và không thu thập dữ liệu nền.
          </p>
        </div>
      </div>
    </ModalSheet>
  );
}

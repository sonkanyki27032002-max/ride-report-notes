import { RideMedia, isNativeAndroid } from '../native/plugins';
import { getPlatformCapabilities } from '../platform/capabilities';
import { hydratePhotoUrls, savePhotoFromDataUrl } from './repository';
import type { PhotoRecord, PhotoStatus } from '../types/models';

export interface CaptureResult {
  cancelled: boolean;
  photo?: PhotoRecord;
  permissionDenied?: boolean;
  permanentlyDenied?: boolean;
  error?: string;
}

export interface PickPhotosResult {
  cancelled: boolean;
  photos: PhotoRecord[];
  error?: string;
}

function hydrateNativePhoto(p?: PhotoRecord): PhotoRecord | undefined {
  if (!p) return undefined;
  return hydratePhotoUrls(p);
}

export async function checkCameraPermissionStatus(): Promise<
  'granted' | 'denied' | 'permanently_denied' | 'prompt'
> {
  if (!isNativeAndroid()) return 'granted';
  const res = await RideMedia.checkCameraPermission();
  return res.status;
}

export async function requestCameraPermission(): Promise<
  'granted' | 'denied' | 'permanently_denied'
> {
  if (!isNativeAndroid()) return 'granted';
  const res = await RideMedia.requestCameraPermission();
  return res.status;
}

export async function openAndroidAppSettings(): Promise<void> {
  if (isNativeAndroid()) {
    await RideMedia.openAppSettings();
  }
}

/**
 * Capture photo using Android Camera (with runtime permission check) and store
 * directly in Android App-Specific Storage + SQLite.
 */
export async function capturePhoto(opts?: {
  status?: PhotoStatus;
  reportId?: string | null;
  findingId?: string | null;
}): Promise<CaptureResult> {
  if (isNativeAndroid()) {
    try {
      const res = await RideMedia.capturePhotoToAppStorage({
        status: opts?.status || 'UNCLASSIFIED',
        reportId: opts?.reportId ?? null,
        findingId: opts?.findingId ?? null,
      });
      return {
        cancelled: !!res.cancelled,
        photo: hydrateNativePhoto(res.photo),
        permissionDenied: res.permissionDenied,
        permanentlyDenied: res.permanentlyDenied,
        error: res.error,
      };
    } catch (err: unknown) {
      return {
        cancelled: false,
        error: err instanceof Error ? err.message : 'Không thể mở máy ảnh Android.',
      };
    }
  }

  // Web / iOS Safari fallback: ONLY attach capture=environment when platform supports camera capture (iOS / Mobile Web).
  // Desktop Web NEVER requests camera capture.
  const caps = getPlatformCapabilities();
  return new Promise<CaptureResult>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (caps.supportsCameraCapture) {
      input.setAttribute('capture', 'environment');
    }
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('focus', onFocus);
      input.removeEventListener('cancel', onCancel);
    };

    const onCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ cancelled: true });
    };

    const onFocus = () => {
      setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          settled = true;
          cleanup();
          resolve({ cancelled: true });
        }
      }, 650);
    };

    input.addEventListener('cancel', onCancel);

    input.onchange = async () => {
      if (settled) return;
      settled = true;
      cleanup();
      const file = input.files?.[0];
      if (!file) {
        resolve({ cancelled: true });
        return;
      }
      try {
        const dataUrl = await compressWebFileToDataUrl(file, 1600, 0.85);
        const photo = await savePhotoFromDataUrl({
          dataUrl,
          originalName: file.name,
          status: opts?.status || 'UNCLASSIFIED',
          reportId: opts?.reportId ?? null,
          findingId: opts?.findingId ?? null,
        });
        resolve({ cancelled: false, photo });
      } catch (e: unknown) {
        resolve({
          cancelled: false,
          error: e instanceof Error ? e.message : 'Không thể xử lý ảnh vừa chụp.',
        });
      }
    };

    window.addEventListener('focus', onFocus);
    input.click();
  });
}

/**
 * Pick 1 or multiple images using Android Photo Picker (no broad gallery permissions)
 * and copy them into Android App-Specific Storage + SQLite.
 */
export async function pickPhotosFromDevice(opts?: {
  multiple?: boolean;
  status?: PhotoStatus;
  reportId?: string | null;
  findingId?: string | null;
}): Promise<PickPhotosResult> {
  if (isNativeAndroid()) {
    try {
      const res = await RideMedia.pickPhotosToAppStorage({
        multiple: opts?.multiple ?? true,
        status: opts?.status || 'CLASSIFIED',
        reportId: opts?.reportId ?? null,
        findingId: opts?.findingId ?? null,
      });
      return {
        cancelled: !!res.cancelled,
        photos: (res.photos || []).map((p) => hydrateNativePhoto(p)!).filter(Boolean),
        error: res.error,
      };
    } catch (err: unknown) {
      return {
        cancelled: false,
        photos: [],
        error: err instanceof Error ? err.message : 'Không thể mở trình chọn ảnh.',
      };
    }
  }

  // Web fallback
  return new Promise<PickPhotosResult>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = opts?.multiple ?? true;
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('focus', onFocus);
      input.removeEventListener('cancel', onCancel);
    };

    const onCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ cancelled: true, photos: [] });
    };

    const onFocus = () => {
      setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          settled = true;
          cleanup();
          resolve({ cancelled: true, photos: [] });
        }
      }, 650);
    };

    input.addEventListener('cancel', onCancel);
    input.onchange = async () => {
      if (settled) return;
      settled = true;
      cleanup();
      const files = Array.from(input.files || []);
      if (files.length === 0) {
        resolve({ cancelled: true, photos: [] });
        return;
      }
      const saved = await importPhotosFromFiles(files, opts);
      resolve({ cancelled: false, photos: saved });
    };
    window.addEventListener('focus', onFocus);
    input.click();
  });
}

/**
 * Imports one or more browser File objects (from drag-and-drop or file picker) cleanly
 * into local IndexedDB storage with automatic quality-preserving resize compression.
 */
export async function importPhotosFromFiles(
  files: File[],
  opts?: {
    status?: PhotoStatus;
    reportId?: string | null;
    findingId?: string | null;
  }
): Promise<PhotoRecord[]> {
  const imageFiles = files.filter((f) => !f.type || f.type.startsWith('image/'));
  const saved: PhotoRecord[] = [];
  for (const file of imageFiles) {
    try {
      const dataUrl = await compressWebFileToDataUrl(file, 1600, 0.85);
      const photo = await savePhotoFromDataUrl({
        dataUrl,
        originalName: file.name,
        status: opts?.status || 'CLASSIFIED',
        reportId: opts?.reportId ?? null,
        findingId: opts?.findingId ?? null,
      });
      saved.push(photo);
    } catch (err) {
      console.warn('Error importing photo:', err);
    }
  }
  return saved;
}

export async function savePhotoCopyToGallery(photo: PhotoRecord): Promise<{ ok: boolean; message: string }> {
  if (isNativeAndroid()) {
    const rel = photo.annotatedPath || photo.filePath;
    const res = await RideMedia.exportPhotoToGallery({
      relativePath: rel,
      fileName: photo.originalName || `${photo.id}.jpg`,
    });
    return {
      ok: res.ok,
      message: res.ok
        ? `Đã lưu ảnh vào thư viện (${res.savedPath || 'Pictures/RideReportNotes'})`
        : res.error || 'Không thể lưu ảnh vào thư viện.',
    };
  }
  const src = photo.annotatedDataUrl || photo.originalDataUrl || photo.thumbnail;
  if (!src) return { ok: false, message: 'Không tìm thấy dữ liệu ảnh.' };
  const a = document.createElement('a');
  a.href = src;
  a.download = photo.originalName || `${photo.id}.jpg`;
  a.click();
  return { ok: true, message: 'Đã tải ảnh về máy.' };
}

export async function recognizeSpeechVietnamese(): Promise<{
  cancelled: boolean;
  text?: string;
  error?: string;
}> {
  if (isNativeAndroid()) {
    return RideMedia.startSpeechRecognition({ language: 'vi-VN' });
  }
  return {
    cancelled: false,
    error: 'Trình duyệt web sử dụng Web Speech API trực tiếp trong biểu mẫu.',
  };
}

export function compressWebFileToDataUrl(
  file: Blob | string,
  maxDim = 1600,
  quality = 0.85
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas 2D không khả dụng'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      canvas.width = 0;
      canvas.height = 0;
      resolve(dataUrl);
    };
    img.onerror = () => reject(new Error('Không thể đọc hình ảnh'));
    if (typeof file === 'string') {
      img.src = file;
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        img.src = String(reader.result || '');
      };
      reader.onerror = () => reject(new Error('Lỗi đọc file ảnh'));
      reader.readAsDataURL(file);
    }
  });
}

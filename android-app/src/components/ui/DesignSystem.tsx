import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Monitor,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { useTheme, type ThemeMode } from '../../theme/ThemeContext';
import { normalizePriority, type InspectionArea, type PriorityLevel } from '../../types/models';
import { useOverlayBackHandler } from './BackStackContext';

/* ==========================================================================
   PRIORITY TOKENS & COMPONENTS
   ========================================================================== */

export const PRIORITY_META: Record<
  PriorityLevel,
  {
    short: string;
    label: string;
    subtitle: string;
    badgeClass: string;
    solidClass: string;
    cardClass: string;
    activeRing: string;
  }
> = {
  'TYPE 1': {
    short: 'TYPE 1',
    label: 'Type 1 (P1)',
    subtitle: 'Bắt buộc • Nguy hiểm',
    badgeClass:
      'bg-[var(--rrn-p1-bg)] border-[var(--rrn-p1-border)] text-[var(--rrn-p1-text)]',
    solidClass: 'bg-rose-600 text-white',
    cardClass:
      'bg-[var(--rrn-p1-bg)] border-[var(--rrn-p1-border)] text-[var(--rrn-p1-text)]',
    activeRing: 'ring-2 ring-rose-500 border-rose-500',
  },
  'TYPE 2': {
    short: 'TYPE 2',
    label: 'Type 2 (P2)',
    subtitle: 'Cần sửa chữa',
    badgeClass:
      'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]',
    solidClass: 'bg-amber-600 text-white',
    cardClass:
      'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]',
    activeRing: 'ring-2 ring-amber-500 border-amber-500',
  },
  'TYPE 3': {
    short: 'TYPE 3',
    label: 'Type 3 (P3)',
    subtitle: 'Đề xuất cải tiến',
    badgeClass:
      'bg-[var(--rrn-p3-bg)] border-[var(--rrn-p3-border)] text-[var(--rrn-p3-text)]',
    solidClass: 'bg-blue-600 text-white',
    cardClass:
      'bg-[var(--rrn-p3-bg)] border-[var(--rrn-p3-border)] text-[var(--rrn-p3-text)]',
    activeRing: 'ring-2 ring-blue-500 border-blue-500',
  },
  'THEO DÕI': {
    short: 'THEO DÕI',
    label: 'Theo Dõi',
    subtitle: 'Ghi chú giám sát',
    badgeClass:
      'bg-[var(--rrn-p4-bg)] border-[var(--rrn-p4-border)] text-[var(--rrn-p4-text)]',
    solidClass: 'bg-violet-600 text-white',
    cardClass:
      'bg-[var(--rrn-p4-bg)] border-[var(--rrn-p4-border)] text-[var(--rrn-p4-text)]',
    activeRing: 'ring-2 ring-violet-500 border-violet-500',
  },
};

export function PriorityBadge({
  priority,
  solid = false,
  size = 'sm',
}: {
  priority: string;
  solid?: boolean;
  size?: 'xs' | 'sm';
}) {
  const norm = normalizePriority(priority);
  const meta = PRIORITY_META[norm];
  return (
    <span
      className={`inline-flex items-center font-bold uppercase tracking-wide rounded-lg border shrink-0 ${
        size === 'xs' ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-0.5'
      } ${solid ? `${meta.solidClass} border-transparent shadow-sm` : meta.badgeClass}`}
    >
      {meta.short}
    </span>
  );
}

export function PriorityKpiGrid({
  p1,
  p2,
  p3,
  p4,
  compact = false,
  onSelectPriority,
}: {
  p1: number;
  p2: number;
  p3: number;
  p4: number;
  compact?: boolean;
  onSelectPriority?: (p: PriorityLevel) => void;
}) {
  const items: Array<{ key: PriorityLevel; count: number; title: string; sub: string }> = [
    { key: 'TYPE 1', count: p1, title: 'TYPE 1', sub: 'Bắt buộc' },
    { key: 'TYPE 2', count: p2, title: 'TYPE 2', sub: 'Cần sửa' },
    { key: 'TYPE 3', count: p3, title: 'TYPE 3', sub: 'Cải tiến' },
    { key: 'THEO DÕI', count: p4, title: 'THEO DÕI', sub: 'Ghi chú' },
  ];

  return (
    <div className={`grid grid-cols-2 sm:grid-cols-4 ${compact ? 'gap-2' : 'gap-2.5 sm:gap-3'}`}>
      {items.map((item) => {
        const meta = PRIORITY_META[item.key];
        const Tag = onSelectPriority ? 'button' : 'div';
        return (
          <Tag
            key={item.key}
            {...(onSelectPriority
              ? { type: 'button' as const, onClick: () => onSelectPriority(item.key) }
              : {})}
            className={`rounded-2xl border text-left transition-all ${meta.cardClass} ${
              compact ? 'px-2.5 py-2' : 'p-3.5'
            } ${onSelectPriority ? 'hover:brightness-95 dark:hover:brightness-110 active:scale-98 cursor-pointer' : ''}`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-extrabold tracking-wide">{item.title}</span>
              <span className={`font-black tabular-nums ${compact ? 'text-base' : 'text-2xl'}`}>
                {item.count}
              </span>
            </div>
            {!compact && <p className="text-[11px] opacity-80 mt-0.5 font-medium">{item.sub}</p>}
          </Tag>
        );
      })}
    </div>
  );
}

export function PrioritySelector({
  value,
  onChange,
  compact = false,
}: {
  value: PriorityLevel;
  onChange: (level: PriorityLevel) => void;
  compact?: boolean;
}) {
  const levels: PriorityLevel[] = ['TYPE 1', 'TYPE 2', 'TYPE 3', 'THEO DÕI'];
  return (
    <div className={`grid grid-cols-2 ${compact ? 'gap-2' : 'sm:grid-cols-4 gap-2.5'}`}>
      {levels.map((level) => {
        const meta = PRIORITY_META[level];
        const active = value === level;
        return (
          <button
            key={level}
            type="button"
            onClick={() => onChange(level)}
            aria-pressed={active}
            className={`min-h-[48px] rounded-2xl border text-left transition-all px-3 py-2.5 ${
              active
                ? `${meta.cardClass} ${meta.activeRing} shadow-sm`
                : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-extrabold">{meta.short}</span>
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  active ? meta.solidClass.split(' ')[0] : 'bg-strong'
                }`}
              />
            </div>
            {!compact && (
              <p className="text-[11px] opacity-80 mt-0.5 truncate">{meta.subtitle}</p>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ==========================================================================
   THEME SWITCHER CONTROLS (COMPACT BUTTON & FULL 3-OPTION CARDS)
   ========================================================================== */

export function ThemeQuickToggle({ showLabel = false }: { showLabel?: boolean }) {
  const { themeMode, resolvedTheme, cycleThemeMode } = useTheme();
  const label =
    themeMode === 'system'
      ? `Hệ thống (${resolvedTheme === 'dark' ? 'Tối' : 'Sáng'})`
      : themeMode === 'dark'
      ? 'Chế độ tối'
      : 'Chế độ sáng';

  return (
    <button
      type="button"
      onClick={cycleThemeMode}
      title={`Giao diện: ${label} — Nhấn để chuyển`}
      aria-label={`Chuyển giao diện, hiện tại: ${label}`}
      className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-secondary hover:text-primary inline-flex items-center justify-center gap-2 transition-colors active:scale-98"
    >
      {themeMode === 'system' ? (
        <Monitor className="w-4 h-4 text-accent-text" />
      ) : themeMode === 'dark' ? (
        <Moon className="w-4 h-4 text-accent-text" />
      ) : (
        <Sun className="w-4 h-4 text-accent-text" />
      )}
      {showLabel && <span className="text-xs font-semibold truncate">{label}</span>}
    </button>
  );
}

export function ThemeModeSelector({
  labels,
}: {
  labels?: { light: string; dark: string; system: string; lightDesc: string; darkDesc: string; systemDesc: string };
}) {
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();

  const options: Array<{
    mode: ThemeMode;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      mode: 'light',
      label: labels?.light || 'Sáng (Light)',
      desc: labels?.lightDesc || 'Rõ nét ngoài trời & văn phòng',
      icon: Sun,
    },
    {
      mode: 'dark',
      label: labels?.dark || 'Tối (Dark)',
      desc: labels?.darkDesc || 'Dịu mắt khi làm việc ban đêm',
      icon: Moon,
    },
    {
      mode: 'system',
      label: labels?.system || 'Hệ thống (System)',
      desc:
        labels?.systemDesc ||
        `Tự động theo thiết bị (${resolvedTheme === 'dark' ? 'Đang Tối' : 'Đang Sáng'})`,
      icon: Monitor,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5" role="radiogroup" aria-label="Chế độ giao diện">
      {options.map(({ mode, label, desc, icon: Icon }) => {
        const active = themeMode === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setThemeMode(mode)}
            className={`min-h-[68px] p-3.5 rounded-2xl border text-left transition-all flex items-start gap-3 ${
              active
                ? 'bg-accent-soft border-accent-border ring-2 ring-accent/40 text-primary'
                : 'bg-surface-subtle border-subtle text-secondary hover:border-strong hover:bg-surface'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                active
                  ? 'bg-accent text-accent-fg shadow-sm'
                  : 'bg-surface border border-subtle text-muted'
              }`}
            >
              <Icon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-primary leading-tight">{label}</div>
              <div className="text-[11px] text-muted mt-0.5 leading-snug">{desc}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/* ==========================================================================
   COMMON LAYOUT & FORM PRIMITIVES
   ========================================================================== */

export function PageHeader({
  title,
  subtitle,
  onBack,
  backLabel = 'Quay lại',
  right,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 rrn-topbar header-safe">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={backLabel}
                className="w-10 h-10 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-secondary hover:text-primary flex items-center justify-center shrink-0 transition-colors active:scale-95"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-primary truncate leading-tight">
                {title}
              </h1>
              {subtitle && (
                <div className="text-xs text-muted truncate mt-0.5">{subtitle}</div>
              )}
            </div>
          </div>
          {right && <div className="flex items-center gap-2 shrink-0">{right}</div>}
        </div>
        {children && <div className="mt-3">{children}</div>}
      </div>
    </header>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel = 'Tìm kiếm',
  className = '',
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="w-full min-h-[44px] rrn-input rounded-xl pl-10 pr-10 text-sm"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Xóa tìm kiếm"
          className="w-9 h-9 rounded-lg flex items-center justify-center text-muted hover:text-primary absolute right-1 top-1/2 -translate-y-1/2"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rrn-card rounded-3xl p-8 sm:p-10 text-center flex flex-col items-center justify-center">
      <div className="w-14 h-14 rounded-2xl bg-surface-subtle border border-subtle flex items-center justify-center text-muted mb-3.5">
        {icon}
      </div>
      <h3 className="text-base font-bold text-primary">{title}</h3>
      {description && (
        <p className="text-sm text-muted mt-1.5 max-w-md leading-relaxed">{description}</p>
      )}
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">{action}</div>}
    </div>
  );
}

/* ==========================================================================
   MODAL SHEET & IMAGE LIGHTBOX & SHARED AREA MODAL
   ========================================================================== */

export function ModalSheet({
  open,
  title,
  subtitle,
  onClose,
  disableClose = false,
  maxWidthClass = 'max-w-lg',
  footer,
  children,
}: {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  disableClose?: boolean;
  maxWidthClass?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useOverlayBackHandler(
    open,
    () => {
      if (!disableClose) onClose();
    },
    'modal-sheet'
  );

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-[var(--rrn-bg-overlay)] backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={() => {
        if (!disableClose) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl rrn-card-elevated overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-subtle shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-primary truncate">{title}</h2>
            {subtitle && <p className="text-xs text-muted truncate mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            disabled={disableClose}
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-muted hover:text-primary hover:bg-surface-subtle disabled:opacity-40 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 bg-surface-subtle border-t border-subtle pb-safe shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ImageLightbox({
  src,
  caption,
  subtitle,
  onClose,
  footer,
}: {
  src: string | null;
  caption?: string;
  subtitle?: string;
  onClose: () => void;
  footer?: React.ReactNode;
}) {
  useOverlayBackHandler(Boolean(src), onClose, 'image-lightbox');

  if (!src) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] bg-slate-950/95 flex flex-col animate-fade-in"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 pt-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 text-white">
          <div className="text-sm font-bold truncate">{caption || 'Xem ảnh hiện trường'}</div>
          {subtitle && <div className="text-xs text-slate-400 truncate">{subtitle}</div>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng ảnh"
          className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div
        className="flex-1 flex items-center justify-center p-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={src}
          alt={caption || 'Ảnh phóng to'}
          className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
        />
      </div>

      {footer && (
        <div
          className="p-4 border-t border-slate-800 bg-slate-950 pb-safe"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-lg mx-auto">{footer}</div>
        </div>
      )}
    </div>
  );
}

export function AreaModal({
  open,
  mode,
  initialArea,
  existingAreas,
  quickSuggestions = [],
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initialArea?: InspectionArea | null;
  existingAreas: InspectionArea[];
  quickSuggestions?: string[];
  onClose: () => void;
  onSubmit: (name: string, date: string, isMergeTarget: boolean) => Promise<void> | void;
}) {
  const [name, setName] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialArea) {
      setName(initialArea.name);
      setDate(initialArea.date || new Date().toISOString().split('T')[0]);
    } else {
      setName('');
      setDate(new Date().toISOString().split('T')[0]);
    }
  }, [open, mode, initialArea]);

  const trimmed = name.trim();
  const duplicateTarget =
    mode === 'edit' && initialArea
      ? existingAreas.find(
          (a) => a.id !== initialArea.id && a.name.toLowerCase() === trimmed.toLowerCase()
        )
      : undefined;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onSubmit(trimmed, date, Boolean(duplicateTarget));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Thêm Khu Vực / Trò Chơi' : 'Chỉnh Sửa Khu Vực'}
      subtitle={
        mode === 'edit' && duplicateTarget
          ? `Tên trùng với "${duplicateTarget.name}" — sẽ tự động gộp các phát hiện`
          : undefined
      }
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label className="text-xs font-bold text-secondary flex items-center gap-1.5 mb-1.5">
            <MapPin className="w-3.5 h-3.5 text-accent-text" />
            Tên khu vực / trò chơi *
          </label>
          <input
            type="text"
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ví dụ: Alpine Coaster 3, Moon Castle..."
            className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
          />
        </div>

        {mode === 'create' && quickSuggestions.length > 0 && (
          <div>
            <span className="text-[11px] font-semibold text-muted block mb-1.5">
              Gợi ý nhanh:
            </span>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {quickSuggestions.slice(0, 12).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setName(s)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    name === s
                      ? 'bg-accent text-accent-fg border-transparent'
                      : 'bg-surface-subtle border-subtle text-secondary hover:border-strong'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <label className="text-xs font-bold text-secondary flex items-center gap-1.5 mb-1.5">
            <Calendar className="w-3.5 h-3.5 text-accent-text" />
            Ngày kiểm tra
          </label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full min-h-[44px] rrn-input rounded-xl px-3.5 text-sm"
          />
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-strong bg-surface text-secondary hover:text-primary text-sm font-semibold"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={!trimmed || saving}
            className="min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold disabled:opacity-50 transition-colors"
          >
            {saving
              ? 'Đang lưu...'
              : duplicateTarget
              ? 'Gộp Khu Vực'
              : mode === 'create'
              ? 'Thêm Khu Vực'
              : 'Lưu Thay Đổi'}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}

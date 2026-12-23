import React, { useMemo, useState } from 'react';
import {
  Camera,
  Download,
  FileText,
  Home,
  Images,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Share2,
  ShieldCheck,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { getPlatformCapabilities } from '../platform/capabilities';
import { APP_VERSION } from '../utils/fileUtils';
import { BottomNav, type NavTab } from './BottomNav';
import { ThemeQuickToggle } from './ui/DesignSystem';

interface AppShellProps {
  currentTab: NavTab;
  activeScreen: string;
  unclassifiedCount: number;
  isOnline: boolean;
  hideBottomNav?: boolean;
  onTabChange: (tab: NavTab) => void;
  onOpenUnclassified: () => void;
  onOpenLanShare: () => void;
  onQuickCamera: () => void;
  children: React.ReactNode;
}

export function AppShell({
  currentTab,
  activeScreen,
  unclassifiedCount,
  isOnline,
  hideBottomNav = false,
  onTabChange,
  onOpenUnclassified,
  onOpenLanShare,
  onQuickCamera,
  children,
}: AppShellProps) {
  const { t, lang, toggleLanguage } = useLanguage();
  const [collapsed, setCollapsed] = useState(false);
  const caps = useMemo(() => getPlatformCapabilities(), []);
  const quickActionLabel = caps.supportsCameraCapture ? t.quickPhoto : 'TẢI ẢNH TỪ MÁY';

  const navItems: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
    badge?: number;
    onClick: () => void;
  }> = [
    {
      id: 'home',
      label: t.navHome,
      icon: Home,
      active: activeScreen === 'home',
      onClick: () => onTabChange('home'),
    },
    {
      id: 'reports',
      label: t.navReports,
      icon: FileText,
      active:
        activeScreen === 'reports-list' ||
        activeScreen === 'area-list' ||
        activeScreen === 'finding-list' ||
        activeScreen === 'add-finding',
      onClick: () => onTabChange('reports'),
    },
    {
      id: 'unclassified',
      label: t.navUnclassified,
      icon: Images,
      active: activeScreen === 'unclassified-photos',
      badge: unclassifiedCount,
      onClick: onOpenUnclassified,
    },
    {
      id: 'lan-share',
      label: 'Chia sẻ dữ liệu',
      icon: Share2,
      active: activeScreen === 'lan-share',
      onClick: onOpenLanShare,
    },
    {
      id: 'export',
      label: t.navExport,
      icon: Download,
      active: activeScreen === 'export',
      onClick: () => onTabChange('export'),
    },
    {
      id: 'settings',
      label: t.navSettings,
      icon: Settings,
      active: activeScreen === 'settings',
      onClick: () => onTabChange('settings'),
    },
  ];

  return (
    <div className="min-h-screen bg-app text-primary flex">
      {/* Desktop / Wide Tablet Collapsible Sidebar */}
      <aside
        aria-label="Thanh điều hướng chính"
        className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen bg-sidebar border-r border-subtle transition-all duration-200 z-40 no-print ${
          collapsed ? 'w-[80px]' : 'w-[264px]'
        }`}
      >
        {/* Brand Row */}
        <div className="px-4 py-4 border-b border-subtle flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-accent text-accent-fg flex items-center justify-center shrink-0 shadow-sm">
              <ShieldCheck className="w-5 h-5" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-sm font-black tracking-tight text-primary truncate">
                  {t.appName}
                </div>
                <div className="text-[11px] font-medium text-muted truncate">
                  S.H.E Technical • v
                  {(typeof window !== 'undefined' &&
                    (window as unknown as { rideDesktop?: { appVersion?: string } }).rideDesktop
                      ?.appVersion) ||
                    APP_VERSION}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            className="w-9 h-9 rounded-xl text-muted hover:text-primary hover:bg-surface-subtle flex items-center justify-center shrink-0 transition-colors"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Primary Quick Media CTA (Camera on Android/iOS, Multi-Image Upload on Desktop Web) */}
        <div className="p-3">
          <button
            type="button"
            onClick={onQuickCamera}
            title={quickActionLabel}
            className={`w-full min-h-[46px] rounded-2xl bg-accent hover:bg-accent-hover text-accent-fg font-bold text-sm shadow-sm flex items-center justify-center gap-2 transition-colors active:scale-98 ${
              collapsed ? 'px-0' : 'px-4'
            }`}
          >
            {caps.supportsCameraCapture ? (
              <Camera className="w-5 h-5 shrink-0" />
            ) : (
              <Upload className="w-5 h-5 shrink-0" />
            )}
            {!collapsed && <span className="truncate">{quickActionLabel}</span>}
          </button>
        </div>

        {/* Nav Links */}
        <nav className="flex-1 px-3 py-1 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                title={collapsed ? item.label : undefined}
                aria-current={item.active ? 'page' : undefined}
                className={`w-full min-h-[44px] rounded-xl flex items-center gap-3 transition-colors ${
                  collapsed ? 'justify-center px-0' : 'px-3.5'
                } ${
                  item.active
                    ? 'bg-accent-soft text-accent-text font-bold border border-accent-border'
                    : 'text-secondary hover:text-primary hover:bg-surface-subtle font-medium border border-transparent'
                }`}
              >
                <div className="relative shrink-0">
                  <Icon className="w-5 h-5" />
                  {collapsed && item.badge && item.badge > 0 ? (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold flex items-center justify-center">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </div>
                {!collapsed && (
                  <>
                    <span className="flex-1 text-left text-sm truncate">{item.label}</span>
                    {item.badge && item.badge > 0 ? (
                      <span className="min-w-[22px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-extrabold flex items-center justify-center">
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    ) : null}
                  </>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Utility Strip: Network Status + Theme + Language */}
        <div className="p-3 border-t border-subtle space-y-2">
          <div
            className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold border ${
              collapsed ? 'justify-center px-0' : ''
            } ${
              isOnline
                ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                : 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
            }`}
            title={isOnline ? t.online : t.offline}
          >
            {isOnline ? (
              <Wifi className="w-4 h-4 shrink-0" />
            ) : (
              <WifiOff className="w-4 h-4 shrink-0" />
            )}
            {!collapsed && <span>{isOnline ? t.online : t.offline}</span>}
          </div>

          <div className={`flex items-center gap-2 ${collapsed ? 'flex-col' : ''}`}>
            <ThemeQuickToggle showLabel={!collapsed} />
            <button
              type="button"
              onClick={toggleLanguage}
              title={t.switchLanguage}
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-xs font-bold text-secondary hover:text-primary transition-colors"
            >
              {lang.toUpperCase()}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Fluid Content Area */}
      <main className="flex-1 min-w-0 flex flex-col">
        {children}
      </main>

      {/* Mobile / Narrow Tablet Bottom Navigation */}
      {!hideBottomNav && (
        <BottomNav
          currentTab={currentTab}
          unclassifiedCount={unclassifiedCount}
          onTabChange={onTabChange}
          onQuickCamera={onQuickCamera}
        />
      )}
    </div>
  );
}

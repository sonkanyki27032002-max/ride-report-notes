import { Camera, Download, FileText, Home, Settings, Upload } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { getPlatformCapabilities } from '../platform/capabilities';

export type NavTab = 'home' | 'reports' | 'export' | 'settings';

interface BottomNavProps {
  currentTab: NavTab;
  unclassifiedCount: number;
  onTabChange: (tab: NavTab) => void;
  onQuickCamera: () => void;
}

export function BottomNav({
  currentTab,
  unclassifiedCount,
  onTabChange,
  onQuickCamera,
}: BottomNavProps) {
  const { t } = useLanguage();
  const caps = getPlatformCapabilities();

  const tabClass = (active: boolean) =>
    `flex-1 min-h-[54px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors active:scale-95 ${
      active ? 'text-accent-text font-bold' : 'text-muted hover:text-primary font-medium'
    }`;

  return (
    <nav
      aria-label="Điều hướng chính"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 rrn-topbar border-t border-subtle border-b-0 bottom-nav-safe no-print"
    >
      <div className="max-w-lg mx-auto px-2 pt-1.5 flex items-end justify-around">
        <button
          type="button"
          onClick={() => onTabChange('home')}
          aria-current={currentTab === 'home' ? 'page' : undefined}
          className={tabClass(currentTab === 'home')}
        >
          <Home className="w-5 h-5" />
          <span className="text-[11px] leading-tight">{t.navHome}</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('reports')}
          aria-current={currentTab === 'reports' ? 'page' : undefined}
          className={tabClass(currentTab === 'reports')}
        >
          <FileText className="w-5 h-5" />
          <span className="text-[11px] leading-tight">{t.navReports}</span>
        </button>

        {/* Raised center Quick Media button (Camera on mobile/iOS/Android, Upload on Desktop) */}
        <div className="flex-1 flex flex-col items-center justify-end -mt-4 pb-0.5">
          <button
            type="button"
            onClick={onQuickCamera}
            aria-label={caps.supportsCameraCapture ? t.navCamera : 'Tải ảnh'}
            className="relative w-14 h-14 rounded-2xl bg-accent hover:bg-accent-hover text-accent-fg shadow-lg flex items-center justify-center border-4 border-app active:scale-95 transition-transform"
          >
            {caps.supportsCameraCapture ? (
              <Camera className="w-6 h-6" />
            ) : (
              <Upload className="w-6 h-6" />
            )}
            {unclassifiedCount > 0 && (
              <span
                title={`${unclassifiedCount} ảnh chưa phân loại`}
                className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold flex items-center justify-center border-2 border-app shadow"
              >
                {unclassifiedCount > 99 ? '99+' : unclassifiedCount}
              </span>
            )}
          </button>
          <span className="text-[10px] font-bold text-accent-text mt-1 leading-none">
            {caps.supportsCameraCapture ? t.navCamera : 'Tải Ảnh'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onTabChange('export')}
          aria-current={currentTab === 'export' ? 'page' : undefined}
          className={tabClass(currentTab === 'export')}
        >
          <Download className="w-5 h-5" />
          <span className="text-[11px] leading-tight">{t.navExport}</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('settings')}
          aria-current={currentTab === 'settings' ? 'page' : undefined}
          className={tabClass(currentTab === 'settings')}
        >
          <Settings className="w-5 h-5" />
          <span className="text-[11px] leading-tight">{t.navSettings}</span>
        </button>
      </div>
    </nav>
  );
}

import { useMemo } from 'react';
import {
  AlertCircle,
  Camera,
  ChevronRight,
  ClipboardList,
  FolderPlus,
  Images,
  Layers,
  Plus,
  Share2,
  ShieldCheck,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { getPlatformCapabilities } from '../platform/capabilities';
import {
  normalizePriority,
  type InspectionArea,
  type InspectionFinding,
  type InspectionReport,
} from '../types/models';
import {
  EmptyState,
  PriorityBadge,
  PriorityKpiGrid,
  ThemeQuickToggle,
} from './ui/DesignSystem';

interface DashboardProps {
  reports: InspectionReport[];
  areas: InspectionArea[];
  findings: InspectionFinding[];
  unclassifiedCount: number;
  isOnline: boolean;
  selectedReport: InspectionReport | null;
  onSelectReport: (report: InspectionReport | null) => void;
  onOpenQuickCamera: () => void;
  onOpenUnclassified: () => void;
  onOpenLanShare: () => void;
  onCreateReport: () => void;
  onNavigateReports: () => void;
  onSelectFinding: (finding: InspectionFinding) => void;
  onSelectArea: (area: InspectionArea, report?: InspectionReport) => void;
  onAddFindingForArea: (area: InspectionArea, report?: InspectionReport) => void;
}

export function Dashboard({
  reports,
  areas,
  findings,
  unclassifiedCount,
  isOnline,
  selectedReport,
  onSelectReport,
  onOpenQuickCamera,
  onOpenUnclassified,
  onOpenLanShare,
  onCreateReport,
  onNavigateReports,
  onSelectFinding,
  onSelectArea,
  onAddFindingForArea,
}: DashboardProps) {
  const { t, lang, toggleLanguage } = useLanguage();
  const caps = useMemo(() => getPlatformCapabilities(), []);

  const filteredAreas = useMemo(() => {
    if (!selectedReport) return areas;
    return areas.filter((a) => a.reportId === selectedReport.id);
  }, [areas, selectedReport]);

  const filteredFindings = useMemo(() => {
    if (!selectedReport) return findings;
    return findings.filter((f) => f.reportId === selectedReport.id);
  }, [findings, selectedReport]);

  const stats = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    let p4 = 0;
    let open = 0;
    let closed = 0;
    for (const f of filteredFindings) {
      const p = normalizePriority(f.priority);
      if (p === 'TYPE 1') p1++;
      else if (p === 'TYPE 2') p2++;
      else if (p === 'THEO DÕI') p4++;
      else p3++;
      if (f.status === 'Closed') closed++;
      else open++;
    }
    return { p1, p2, p3, p4, open, closed, total: filteredFindings.length };
  }, [filteredFindings]);

  const areaStats = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        area: InspectionArea;
        report?: InspectionReport;
        total: number;
        p1: number;
        p2: number;
        p3: number;
        p4: number;
      }
    >();

    const reportById = new Map(reports.map((r) => [r.id, r]));

    for (const a of filteredAreas) {
      const key = `${a.reportId}::${a.name.trim().toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          area: a,
          report: reportById.get(a.reportId),
          total: 0,
          p1: 0,
          p2: 0,
          p3: 0,
          p4: 0,
        });
      }
    }

    for (const f of filteredFindings) {
      const key = `${f.reportId}::${(f.areaName || 'Khu vực chung').trim().toLowerCase()}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          area: {
            id: f.areaId || `area-virtual-${key}`,
            reportId: f.reportId,
            name: f.areaName || 'Khu vực chung',
            date: f.date,
            createdAt: f.createdTime,
          },
          report: reportById.get(f.reportId),
          total: 0,
          p1: 0,
          p2: 0,
          p3: 0,
          p4: 0,
        };
        map.set(key, entry);
      }
      entry.total++;
      const p = normalizePriority(f.priority);
      if (p === 'TYPE 1') entry.p1++;
      else if (p === 'TYPE 2') entry.p2++;
      else if (p === 'THEO DÕI') entry.p4++;
      else entry.p3++;
    }

    return Array.from(map.values())
      .sort((a, b) => b.p1 - a.p1 || b.total - a.total || a.area.name.localeCompare(b.area.name))
      .slice(0, 8);
  }, [filteredAreas, filteredFindings, reports]);

  const maxAreaCount = Math.max(1, ...areaStats.map((s) => s.total));
  const recentFindings = useMemo(() => filteredFindings.slice(0, 6), [filteredFindings]);

  return (
    <div className="min-h-screen bg-app screen-safe-bottom">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 rrn-topbar header-safe">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden w-10 h-10 rounded-2xl bg-accent text-accent-fg flex items-center justify-center shrink-0 shadow-sm">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base sm:text-xl font-black tracking-tight text-primary truncate">
                  {t.appName}
                </h1>
                <p className="text-xs text-muted truncate">{t.department}</p>
              </div>
            </div>

            {/* Mobile Quick Controls (Desktop has these in sidebar) */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="lg:hidden flex items-center gap-1.5">
                <ThemeQuickToggle />
                <button
                  type="button"
                  onClick={toggleLanguage}
                  title={t.switchLanguage}
                  className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-subtle bg-surface-subtle hover:bg-surface text-xs font-bold text-secondary hover:text-primary transition-colors"
                >
                  {lang.toUpperCase()}
                </button>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-bold border ${
                  isOnline
                    ? 'bg-[var(--rrn-success-bg)] border-[var(--rrn-success-border)] text-[var(--rrn-success-text)]'
                    : 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                }`}
              >
                {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                {isOnline ? t.online : t.offline}
              </span>
            </div>
          </div>

          {/* Active Report Filter Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label
              htmlFor="dashboard-report-select"
              className="text-[11px] font-bold uppercase tracking-wider text-muted shrink-0"
            >
              {t.selectActiveReport}
            </label>
            <select
              id="dashboard-report-select"
              value={selectedReport?.id || 'ALL'}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'ALL') onSelectReport(null);
                else onSelectReport(reports.find((r) => r.id === val) || null);
              }}
              className="w-full sm:max-w-md min-h-[44px] rrn-input rounded-xl px-3.5 text-sm font-semibold"
            >
              <option value="ALL">
                {t.allReports} ({reports.length} {t.reportsLabel})
              </option>
              {reports.map((r) => (
                <option key={r.id} value={r.id}>
                  [{r.unit}] {r.title} • {r.date}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      {/* Main Responsive Workspace */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {/* Hero Quick Actions + Unclassified Banner + LAN P2P Share */}
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={onOpenQuickCamera}
            className="min-h-[76px] p-4 rounded-2xl bg-accent hover:bg-accent-hover text-accent-fg shadow-sm flex items-center gap-3.5 text-left transition-all active:scale-98"
          >
            <div className="w-12 h-12 rounded-2xl bg-black/15 flex items-center justify-center shrink-0">
              {caps.supportsCameraCapture ? (
                <Camera className="w-6 h-6" />
              ) : (
                <Upload className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-black tracking-tight truncate">
                {caps.supportsCameraCapture ? t.quickPhoto : 'TẢI ẢNH TỪ MÁY TÍNH'}
              </div>
              <div className="text-xs opacity-90 truncate mt-0.5">
                {caps.supportsCameraCapture
                  ? t.quickPhotoDesc
                  : 'Chọn nhiều ảnh hiện trường — phân loại sau'}
              </div>
            </div>
            <ChevronRight className="w-5 h-5 opacity-80 shrink-0" />
          </button>

          <button
            type="button"
            onClick={onCreateReport}
            className="min-h-[76px] p-4 rounded-2xl rrn-card hover:border-accent-border flex items-center gap-3.5 text-left transition-all active:scale-98"
          >
            <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent-border text-accent-text flex items-center justify-center shrink-0">
              <FolderPlus className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold text-primary truncate">{t.createReport}</div>
              <div className="text-xs text-muted truncate mt-0.5">{t.createReportDesc}</div>
            </div>
            <ChevronRight className="w-5 h-5 text-muted shrink-0" />
          </button>

          <button
            type="button"
            onClick={onOpenUnclassified}
            className={`min-h-[76px] p-4 rounded-2xl border flex items-center gap-3.5 text-left transition-all active:scale-98 ${
              unclassifiedCount > 0
                ? 'bg-[var(--rrn-p2-bg)] border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)]'
                : 'rrn-card hover:border-strong text-primary'
            }`}
          >
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                unclassifiedCount > 0
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'bg-surface-subtle border border-subtle text-muted'
              }`}
            >
              <Images className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold text-primary truncate">
                  {t.unclassifiedTitle}
                </span>
                {unclassifiedCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-extrabold shrink-0">
                    {unclassifiedCount}
                  </span>
                )}
              </div>
              <div className="text-xs text-muted truncate mt-0.5">
                {unclassifiedCount > 0
                  ? `${unclassifiedCount} ảnh đang chờ gắn vào báo cáo`
                  : t.unclassifiedDesc}
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-muted shrink-0" />
          </button>

          <button
            type="button"
            onClick={onOpenLanShare}
            className="min-h-[76px] p-4 rounded-2xl rrn-card hover:border-accent-border flex items-center gap-3.5 text-left transition-all active:scale-98"
          >
            <div className="w-12 h-12 rounded-2xl bg-[var(--rrn-info-bg)] border border-[var(--rrn-info-border)] text-[var(--rrn-info-text)] flex items-center justify-center shrink-0">
              <Share2 className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold text-primary truncate">Chia sẻ dữ liệu</div>
              <div className="text-xs text-muted truncate mt-0.5">
                Truyền LAN trực tiếp Android ↔ PC
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-muted shrink-0" />
          </button>
        </section>

        {/* Overview KPI Strip */}
        <section className="space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rrn-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-muted">
                <span className="text-xs font-bold uppercase tracking-wide">
                  {selectedReport ? t.reportAreas : t.totalReports}
                </span>
                <Layers className="w-4 h-4 text-accent-text" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-primary mt-1.5 tabular-nums">
                {selectedReport ? filteredAreas.length : reports.length}
              </div>
              <p className="text-xs text-muted mt-0.5">
                {selectedReport
                  ? `${filteredAreas.length} ${t.areasTotal}`
                  : `${filteredAreas.length} ${t.areasTotal}`}
              </p>
            </div>

            <div className="rrn-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-muted">
                <span className="text-xs font-bold uppercase tracking-wide">{t.totalFindings}</span>
                <ClipboardList className="w-4 h-4 text-accent-text" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-primary mt-1.5 tabular-nums">
                {stats.total}
              </div>
              <p className="text-xs text-muted mt-0.5">
                {stats.closed} {t.closed}
              </p>
            </div>

            <div className="rrn-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-muted">
                <span className="text-xs font-bold uppercase tracking-wide">{t.needsAction}</span>
                <AlertCircle className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-[var(--rrn-p1-text)] mt-1.5 tabular-nums">
                {stats.open}
              </div>
              <p className="text-xs text-muted mt-0.5">{t.open}</p>
            </div>

            <div className="rrn-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-muted">
                <span className="text-xs font-bold uppercase tracking-wide">{t.closed}</span>
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-[var(--rrn-success-text)] mt-1.5 tabular-nums">
                {stats.total > 0 ? `${Math.round((stats.closed / stats.total) * 100)}%` : '0%'}
              </div>
              <p className="text-xs text-muted mt-0.5">
                {stats.closed}/{stats.total} hoàn thành
              </p>
            </div>
          </div>

          <PriorityKpiGrid p1={stats.p1} p2={stats.p2} p3={stats.p3} p4={stats.p4} />
        </section>

        {/* Desktop 2-Column Workspace: Area Distribution (Left) + Recent Findings (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Area Distribution */}
          <section className="lg:col-span-7 rrn-card rounded-3xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-extrabold text-primary">
                {t.areaDistribution}
              </h2>
              <button
                type="button"
                onClick={onNavigateReports}
                className="min-h-[36px] px-3 rounded-xl text-xs font-bold text-accent-text hover:bg-accent-soft transition-colors"
              >
                {t.viewAll}
              </button>
            </div>

            {areaStats.length === 0 ? (
              <EmptyState
                icon={<Layers className="w-6 h-6" />}
                title={t.noStatsData}
                description="Tạo báo cáo kiểm tra hoặc thêm khu vực trò chơi để xem phân bổ lỗi theo khu vực."
                action={
                  <button
                    type="button"
                    onClick={onCreateReport}
                    className="min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold"
                  >
                    {t.createReportBtn}
                  </button>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {areaStats.map((item) => {
                  const pct = Math.round((item.total / maxAreaCount) * 100);
                  return (
                    <div
                      key={item.key}
                      className="rounded-2xl border border-subtle bg-surface-subtle/70 hover:border-strong transition-colors p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectArea(item.area, item.report)}
                          className="min-w-0 flex-1 text-left group"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-bold text-primary group-hover:text-accent-text truncate transition-colors">
                              {item.area.name}
                            </span>
                            {!selectedReport && item.report && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-surface border border-subtle text-muted shrink-0">
                                {item.report.unit}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center flex-wrap gap-1.5 mt-1 text-[11px] font-semibold">
                            <span className="text-muted">
                              {item.total} {t.errorsCount}
                            </span>
                            {item.p1 > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[var(--rrn-p1-bg)] text-[var(--rrn-p1-text)]">
                                T1: {item.p1}
                              </span>
                            )}
                            {item.p2 > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[var(--rrn-p2-bg)] text-[var(--rrn-p2-text)]">
                                T2: {item.p2}
                              </span>
                            )}
                            {item.p3 > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[var(--rrn-p3-bg)] text-[var(--rrn-p3-text)]">
                                T3: {item.p3}
                              </span>
                            )}
                            {item.p4 > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[var(--rrn-p4-bg)] text-[var(--rrn-p4-text)]">
                                TD: {item.p4}
                              </span>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onAddFindingForArea(item.area, item.report)}
                          className="min-h-[40px] px-3 rounded-xl bg-surface hover:bg-accent hover:text-accent-fg border border-subtle text-xs font-bold text-secondary inline-flex items-center gap-1 shrink-0 transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {t.recordFindingQuick}
                        </button>
                      </div>

                      <div className="w-full h-2 rounded-full bg-surface overflow-hidden mt-2.5 border border-subtle">
                        <div
                          className={`h-full rounded-full transition-all ${
                            item.p1 > 0 ? 'bg-rose-500' : item.p2 > 0 ? 'bg-amber-500' : 'bg-blue-500'
                          }`}
                          style={{ width: `${Math.max(item.total > 0 ? 6 : 0, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recent Findings */}
          <section className="lg:col-span-5 rrn-card rounded-3xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-extrabold text-primary">
                {t.recentFindings}
              </h2>
              <button
                type="button"
                onClick={onNavigateReports}
                className="min-h-[36px] px-3 rounded-xl text-xs font-bold text-accent-text hover:bg-accent-soft transition-colors"
              >
                {t.manage}
              </button>
            </div>

            {recentFindings.length === 0 ? (
              <EmptyState
                icon={<ClipboardList className="w-6 h-6" />}
                title={t.noRecentFindings}
                description="Các phát hiện hiện trường mới nhất sẽ xuất hiện tại đây để bạn mở sửa nhanh."
              />
            ) : (
              <div className="space-y-2.5">
                {recentFindings.map((f) => {
                  const firstPhoto = f.photos?.[0];
                  const thumb =
                    firstPhoto?.annotatedDisplayUrl ||
                    firstPhoto?.thumbDisplayUrl ||
                    firstPhoto?.displayUrl ||
                    firstPhoto?.thumbnail ||
                    f.thumbnail;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onSelectFinding(f)}
                      className="w-full p-3 rounded-2xl border border-subtle bg-surface-subtle/60 hover:bg-surface hover:border-strong flex items-start gap-3 text-left transition-all active:scale-99"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={f.equipment || f.id}
                          className="w-14 h-14 rounded-xl object-cover shrink-0 border border-subtle bg-surface"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-surface border border-subtle flex items-center justify-center text-muted shrink-0">
                          <ClipboardList className="w-5 h-5" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-primary truncate">
                            {f.areaName}
                          </span>
                          <PriorityBadge priority={f.priority} size="xs" />
                        </div>
                        <p className="text-xs font-semibold text-secondary truncate mt-0.5">
                          {f.equipment || f.id}
                        </p>
                        <p className="text-xs text-muted line-clamp-2 mt-0.5 leading-snug">
                          {f.findingDescription}
                        </p>
                        <div className="flex items-center gap-2 mt-1.5 text-[11px] text-muted">
                          <span className="font-mono font-semibold">{f.id}</span>
                          <span>•</span>
                          <span>{f.date}</span>
                          <span>•</span>
                          <span
                            className={
                              f.status === 'Closed'
                                ? 'text-[var(--rrn-success-text)] font-bold'
                                : 'text-[var(--rrn-p2-text)] font-bold'
                            }
                          >
                            {f.status === 'Closed' ? t.closed : t.open}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

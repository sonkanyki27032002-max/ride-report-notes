import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Network } from '@capacitor/network';
import { AppShell } from './components/AppShell';
import { AreaList } from './components/AreaList';
import type { NavTab } from './components/BottomNav';
import { Dashboard } from './components/Dashboard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExportCenter } from './components/ExportCenter';
import { FindingForm } from './components/FindingForm';
import { FindingList } from './components/FindingList';
import { LanShareScreen } from './components/LanShareScreen';
import { PermissionDialog } from './components/PermissionDialog';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { ReportsList } from './components/ReportsList';
import { SettingsScreen } from './components/SettingsScreen';
import { UnclassifiedPhotosScreen } from './components/UnclassifiedPhotosScreen';
import { BackStackProvider, useBackStack } from './components/ui/BackStackContext';
import { ConfirmProvider } from './components/ui/ConfirmContext';
import { ToastProvider, useToast } from './components/ui/ToastContext';
import { LanguageProvider } from './i18n/LanguageContext';
import { isNativeAndroid } from './native/plugins';
import { getPlatformCapabilities } from './platform/capabilities';
import {
  checkAndroidApkUpdate,
  type AndroidUpdateCheckResult,
} from './services/androidUpdateService';
import { buildPortableV3BackupZipBytes } from './services/backupService';
import { exportReportExcel } from './services/exportService';
import {
  getDesktopAutoBackupBridge,
  preloadWebGoogleIdentityServices,
} from './services/googleDriveService';
import { uint8ToBase64 } from './utils/fileUtils';
import {
  scanLegacyBrowserDatabases,
  type LegacyDbDiscovery,
} from './services/legacyRecoveryService';
import { capturePhoto, pickPhotosFromDevice } from './services/mediaService';
import { schedulePcAutoBackupIfEnabled } from './services/pcBackupService';
import {
  classifyUnclassifiedPhotos,
  deleteArea,
  deleteFinding,
  deletePhoto,
  deleteReport,
  ensureArea,
  getAreas,
  getFindings,
  getReports,
  getUnclassifiedPhotos,
  getUserProfile,
  initializeDatabase,
  loadSunGroupSampleData,
  renameArea,
  saveArea,
  saveFinding,
  saveReport,
  toggleFindingStatus,
} from './services/repository';
import { ThemeProvider } from './theme/ThemeContext';
import type {
  InspectionArea,
  InspectionFinding,
  InspectionReport,
  PhotoRecord,
} from './types/models';

type ScreenName =
  | 'home'
  | 'reports-list'
  | 'area-list'
  | 'finding-list'
  | 'add-finding'
  | 'unclassified-photos'
  | 'lan-share'
  | 'export'
  | 'settings';

function RideReportAppInner() {
  const { handleHardwareBack } = useBackStack();
  const { showToast } = useToast();
  const caps = getPlatformCapabilities();

  const [currentTab, setCurrentTab] = useState<NavTab>('home');
  const [screen, setScreen] = useState<ScreenName>('home');
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'backup' | 'storage' | 'advanced'>('general');
  const [legacyDbs, setLegacyDbs] = useState<LegacyDbDiscovery[]>([]);
  const [reports, setReports] = useState<InspectionReport[]>([]);
  const [areas, setAreas] = useState<InspectionArea[]>([]);
  const [findings, setFindings] = useState<InspectionFinding[]>([]);
  const [unclassifiedPhotos, setUnclassifiedPhotos] = useState<PhotoRecord[]>([]);

  const [selectedReport, setSelectedReport] = useState<InspectionReport | null>(null);
  const [selectedArea, setSelectedArea] = useState<InspectionArea | null>(null);
  const [editingFinding, setEditingFinding] = useState<InspectionFinding | undefined>(undefined);
  const [preselectedPhotos, setPreselectedPhotos] = useState<PhotoRecord[] | undefined>(undefined);
  const [autoOpenCreateReport, setAutoOpenCreateReport] = useState(false);

  const [isInitializing, setIsInitializing] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [androidUpdateBanner, setAndroidUpdateBanner] = useState<AndroidUpdateCheckResult | null>(
    null
  );

  // Quick Capture modal state
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCapturedSession, setQuickCapturedSession] = useState<PhotoRecord[]>([]);
  const [isQuickCapturing, setIsQuickCapturing] = useState(false);
  const [quickCaptureError, setQuickCaptureError] = useState<string | null>(null);

  // Camera Permission Dialog
  const [permDialog, setPermDialog] = useState<{ open: boolean; permanentlyDenied: boolean }>({
    open: false,
    permanentlyDenied: false,
  });

  const reloadAll = useCallback(async () => {
    try {
      const [reps, ars, fnds, uncls] = await Promise.all([
        getReports(),
        getAreas(),
        getFindings(),
        getUnclassifiedPhotos(),
      ]);
      setReports(reps);
      setAreas(ars);
      setFindings(fnds);
      setUnclassifiedPhotos(uncls);

      // Notify Desktop Auto Backup engine of deterministic saved-data fingerprint (never unsaved drafts)
      const desktopAutoBackup = getDesktopAutoBackupBridge();
      if (desktopAutoBackup && (reps.length > 0 || fnds.length > 0 || uncls.length > 0)) {
        const fp = [
          `r:${reps.length}:${reps.map((r) => `${r.id}@${r.updatedAt}`).join(',')}`,
          `a:${ars.length}:${ars.map((a) => `${a.id}@${a.updatedAt || a.createdAt}`).join(',')}`,
          `f:${fnds.length}:${fnds.map((f) => `${f.id}@${f.updatedAt || f.createdTime}`).join(',')}`,
          `u:${uncls.length}:${uncls.map((p) => `${p.id}@${p.updatedAt || p.capturedAt}`).join(',')}`,
        ].join('|');
        desktopAutoBackup.notifyDataChanged({ fingerprint: fp }).catch(() => {});
      }
    } catch (err: unknown) {
      console.error('Error reloading database:', err);
      setDbError(err instanceof Error ? err.message : 'Lỗi đọc cơ sở dữ liệu.');
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        preloadWebGoogleIdentityServices();
        const initRes = await initializeDatabase();
        if (!initRes.integrityOk) {
          setDbError(`Cảnh báo toàn vẹn SQLite: ${initRes.integrityMessage}`);
        }
        await reloadAll();
        if (!isNativeAndroid()) {
          scanLegacyBrowserDatabases()
            .then((found) => setLegacyDbs(found))
            .catch(() => {});
        }
      } catch (err: unknown) {
        setDbError(err instanceof Error ? err.message : 'Lỗi khởi tạo cơ sở dữ liệu.');
      } finally {
        setIsInitializing(false);
      }
    })();

    if (isNativeAndroid()) {
      Network.getStatus()
        .then((s) => {
          setIsOnline(s.connected);
          if (s.connected) {
            checkAndroidApkUpdate()
              .then((upd) => {
                if (upd.hasUpdate && upd.latestRelease) {
                  setAndroidUpdateBanner(upd);
                }
              })
              .catch(() => {});
          }
        })
        .catch(() => {});
      const netHandle = Network.addListener('networkStatusChange', (s) => setIsOnline(s.connected));
      return () => {
        netHandle.then((h) => h.remove()).catch(() => {});
      };
    } else {
      setIsOnline(navigator.onLine);
      const onOn = () => {
        setIsOnline(true);
        getDesktopAutoBackupBridge()?.notifyOnline().catch(() => {});
      };
      const onOff = () => setIsOnline(false);
      window.addEventListener('online', onOn);
      window.addEventListener('offline', onOff);

      const desktopAutoBackup = getDesktopAutoBackupBridge();
      const unsubBuild = desktopAutoBackup
        ? desktopAutoBackup.onBuildArchiveRequest(async (reqId) => {
            try {
              const built = await buildPortableV3BackupZipBytes();
              desktopAutoBackup.sendArchiveResponse(reqId, {
                base64Zip: uint8ToBase64(built.bytes),
                reportsCount: built.stats.reportsCount,
                findingsCount: built.stats.findingsCount,
                photosCount: built.stats.photosCount,
              });
            } catch (err: unknown) {
              desktopAutoBackup.sendArchiveResponse(reqId, {
                error: err instanceof Error ? err.message : 'Lỗi đóng gói ZIP sao lưu.',
              });
            }
          })
        : null;

      return () => {
        window.removeEventListener('online', onOn);
        window.removeEventListener('offline', onOff);
        unsubBuild?.();
      };
    }
  }, [reloadAll]);

  useEffect(() => {
    const handler = () => {
      reloadAll();
    };
    window.addEventListener('rrn_data_reloaded', handler);
    return () => window.removeEventListener('rrn_data_reloaded', handler);
  }, [reloadAll]);

  // Stable Android Hardware Back Button handler (checks LIFO modal stack first, zero listener churn)
  const navStateRef = useRef({ screen, selectedArea, handleHardwareBack });
  navStateRef.current = { screen, selectedArea, handleHardwareBack };

  useEffect(() => {
    if (!isNativeAndroid()) return;
    const listener = CapApp.addListener('backButton', () => {
      const state = navStateRef.current;
      // 1. Close topmost open modal / lightbox / annotator / confirm dialog first
      if (state.handleHardwareBack()) {
        return;
      }
      // 2. Step back through screen hierarchy
      if (state.screen === 'add-finding') {
        setEditingFinding(undefined);
        setPreselectedPhotos(undefined);
        setScreen(state.selectedArea ? 'finding-list' : 'area-list');
        return;
      }
      if (state.screen === 'finding-list') {
        setScreen('area-list');
        return;
      }
      if (state.screen === 'area-list') {
        setScreen('reports-list');
        return;
      }
      if (state.screen !== 'home') {
        setCurrentTab('home');
        setScreen('home');
        return;
      }
      CapApp.minimizeApp().catch(() => {});
    });
    return () => {
      listener.then((h) => h.remove()).catch(() => {});
    };
  }, []);

  // --- QUICK CAPTURE (UNCLASSIFIED) ---
  const triggerQuickCaptureOnce = async (openModalAfter = true) => {
    setIsQuickCapturing(true);
    setQuickCaptureError(null);
    try {
      const res = await capturePhoto({
        status: 'UNCLASSIFIED',
        reportId: null,
        findingId: null,
      });
      if (res.permissionDenied) {
        setPermDialog({ open: true, permanentlyDenied: !!res.permanentlyDenied });
        return;
      }
      if (res.cancelled) return;
      if (res.error) {
        setQuickCaptureError(res.error);
        if (openModalAfter) setQuickCaptureOpen(true);
        return;
      }
      if (res.photo) {
        setQuickCapturedSession((prev) => [...prev, res.photo!]);
        await reloadAll();
        if (openModalAfter) setQuickCaptureOpen(true);
      }
    } finally {
      setIsQuickCapturing(false);
    }
  };

  const handleOpenQuickCamera = async () => {
    // Desktop Web: NEVER open Camera — launch multi-image uploader from computer directly
    if (!caps.supportsCameraCapture) {
      const res = await pickPhotosFromDevice({
        multiple: true,
        status: 'UNCLASSIFIED',
        reportId: null,
        findingId: null,
      });
      if (!res.cancelled && res.photos.length > 0) {
        await reloadAll();
        schedulePcAutoBackupIfEnabled();
        showToast(
          `Đã tải ${res.photos.length} ảnh từ máy tính vào Kho Ảnh Chưa Phân Loại.`,
          'success'
        );
        setScreen('unclassified-photos');
      }
      return;
    }
    setQuickCapturedSession([]);
    triggerQuickCaptureOnce(true);
  };

  const handleDeleteQuickCapturedPhoto = async (photoId: string) => {
    await deletePhoto(photoId);
    setQuickCapturedSession((prev) => prev.filter((p) => p.id !== photoId));
    await reloadAll();
    showToast('Đã xóa ảnh vừa chụp.', 'info', 2000);
  };

  // --- CRUD HANDLERS ---
  const handleCreateReport = async (data: {
    title: string;
    unit: string;
    inspectorName: string;
    date: string;
    status?: string;
  }): Promise<InspectionReport> => {
    const prof = await getUserProfile();
    const report: InspectionReport = {
      id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: data.title || 'Report Rides',
      unit: data.unit || prof?.unit || 'SHE',
      date: data.date || new Date().toISOString().split('T')[0],
      inspectorName: data.inspectorName || prof?.name || 'Trịnh Văn Sơn',
      status: data.status || 'In Progress',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveReport(report);
    await reloadAll();
    schedulePcAutoBackupIfEnabled();
    return report;
  };

  const handleUpdateReport = async (report: InspectionReport) => {
    await saveReport(report);
    if (selectedReport?.id === report.id) {
      setSelectedReport(report);
    }
    await reloadAll();
    schedulePcAutoBackupIfEnabled();
  };

  const handleTabChange = (tab: NavTab) => {
    setCurrentTab(tab);
    if (tab === 'home') setScreen('home');
    else if (tab === 'reports') setScreen('reports-list');
    else if (tab === 'export') setScreen('export');
    else if (tab === 'settings') setScreen('settings');
  };

  if (isInitializing) {
    return (
      <div className="min-h-screen bg-app text-primary flex flex-col items-center justify-center p-6">
        <div className="w-11 h-11 border-4 border-accent border-t-transparent rounded-full animate-spin mb-4" />
        <h2 className="text-base font-black text-primary tracking-tight">RIDE REPORT NOTES</h2>
        <p className="text-xs text-muted mt-1">Đang khởi tạo cơ sở dữ liệu cục bộ...</p>
      </div>
    );
  }

  const activeReport = selectedReport || reports[0] || null;
  const activeReportAreas = activeReport ? areas.filter((a) => a.reportId === activeReport.id) : [];
  const activeReportFindings = activeReport
    ? findings.filter((f) => f.reportId === activeReport.id)
    : [];
  const activeAreaFindings = selectedArea
    ? activeReportFindings.filter(
        (f) => f.areaId === selectedArea.id || f.areaName === selectedArea.name
      )
    : [];

  return (
    <AppShell
      currentTab={currentTab}
      activeScreen={screen}
      unclassifiedCount={unclassifiedPhotos.length}
      isOnline={isOnline}
      hideBottomNav={screen === 'add-finding'}
      onTabChange={handleTabChange}
      onOpenUnclassified={() => setScreen('unclassified-photos')}
      onOpenLanShare={() => setScreen('lan-share')}
      onQuickCamera={handleOpenQuickCamera}
    >
      {dbError && (
        <div className="bg-[var(--rrn-danger-bg)] border-b border-[var(--rrn-danger-border)] text-[var(--rrn-danger-text)] text-xs font-bold px-4 py-2.5 text-center pt-safe">
          ⚠️ {dbError}
        </div>
      )}

      {isNativeAndroid() && androidUpdateBanner?.hasUpdate && androidUpdateBanner.latestRelease && screen !== 'settings' && (
        <div className="bg-accent-soft border-b border-accent-border text-primary px-4 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 pt-safe">
          <span>
            ⬆️ Đã có bản cập nhật Android mới{' '}
            <strong>v{androidUpdateBanner.latestRelease.versionName}</strong> trên GitHub Releases.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSettingsInitialTab('general');
                setCurrentTab('settings');
                setScreen('settings');
              }}
              className="min-h-[34px] px-3 rounded-lg bg-accent text-accent-fg font-bold"
            >
              Cập nhật ngay
            </button>
            <button
              type="button"
              onClick={() => setAndroidUpdateBanner(null)}
              className="min-h-[34px] px-2 text-muted font-bold"
            >
              Để sau
            </button>
          </div>
        </div>
      )}

      {!isNativeAndroid() && legacyDbs.length > 0 && reports.length === 0 && screen !== 'settings' && (
        <div className="bg-[var(--rrn-p2-bg)] border-b border-[var(--rrn-p2-border)] text-[var(--rrn-p2-text)] px-4 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-center gap-3">
          <span>
            🛡️ Phát hiện dữ liệu bản Web cũ trong trình duyệt ({legacyDbs[0].dbName}:{' '}
            {legacyDbs[0].reportsCount} báo cáo, {legacyDbs[0].findingsCount} lỗi). Dữ liệu gốc vẫn nguyên vẹn.
          </span>
          <button
            type="button"
            onClick={() => {
              setSettingsInitialTab('storage');
              setCurrentTab('settings');
              setScreen('settings');
            }}
            className="px-3 py-1 rounded-lg bg-accent text-accent-fg font-bold text-xs"
          >
            Xem & Khôi Phục An Toàn
          </button>
        </div>
      )}

      {screen === 'home' && (
        <Dashboard
          reports={reports}
          areas={areas}
          findings={findings}
          unclassifiedCount={unclassifiedPhotos.length}
          isOnline={isOnline}
          selectedReport={selectedReport}
          onSelectReport={setSelectedReport}
          onOpenQuickCamera={handleOpenQuickCamera}
          onOpenUnclassified={() => setScreen('unclassified-photos')}
          onOpenLanShare={() => setScreen('lan-share')}
          onCreateReport={() => {
            setCurrentTab('reports');
            setAutoOpenCreateReport(true);
            setScreen('reports-list');
          }}
          onNavigateReports={() => {
            setCurrentTab('reports');
            setScreen('reports-list');
          }}
          onSelectFinding={(f) => {
            const rep = reports.find((r) => r.id === f.reportId) || null;
            const ar = areas.find((a) => a.id === f.areaId || a.name === f.areaName) || null;
            if (rep) setSelectedReport(rep);
            if (ar) setSelectedArea(ar);
            setEditingFinding(f);
            setPreselectedPhotos(undefined);
            setScreen('add-finding');
          }}
          onSelectArea={(ar, rep) => {
            if (rep) setSelectedReport(rep);
            setSelectedArea(ar);
            setCurrentTab('reports');
            setScreen('finding-list');
          }}
          onAddFindingForArea={(ar, rep) => {
            if (rep) setSelectedReport(rep);
            setSelectedArea(ar);
            setEditingFinding(undefined);
            setPreselectedPhotos(undefined);
            setCurrentTab('reports');
            setScreen('add-finding');
          }}
        />
      )}

      {screen === 'unclassified-photos' && (
        <UnclassifiedPhotosScreen
          photos={unclassifiedPhotos}
          reports={reports}
          areas={areas}
          findings={findings}
          onBack={() => {
            setCurrentTab('home');
            setScreen('home');
          }}
          onQuickCapture={() => triggerQuickCaptureOnce(true)}
          onPickFromGallery={async () => {
            const res = await pickPhotosFromDevice({
              multiple: true,
              status: 'UNCLASSIFIED',
              reportId: null,
              findingId: null,
            });
            if (!res.cancelled && res.photos.length > 0) {
              await reloadAll();
              showToast(`Đã thêm ${res.photos.length} ảnh vào kho chờ phân loại.`, 'success');
            }
          }}
          onCreateQuickReport={handleCreateReport}
          onDataChanged={reloadAll}
        />
      )}

      {screen === 'reports-list' && (
        <ReportsList
          reports={reports}
          areas={areas}
          findings={findings}
          autoOpenCreate={autoOpenCreateReport}
          onConsumeAutoOpenCreate={() => setAutoOpenCreateReport(false)}
          onSelectReport={(rep) => {
            setSelectedReport(rep);
            setSelectedArea(null);
            setScreen('area-list');
          }}
          onCreateReport={async (data) => {
            const rep = await handleCreateReport(data);
            setSelectedReport(rep);
            setSelectedArea(null);
            setScreen('area-list');
          }}
          onUpdateReport={handleUpdateReport}
          onDeleteReport={async (repId) => {
            await deleteReport(repId);
            if (selectedReport?.id === repId) {
              setSelectedReport(null);
              setSelectedArea(null);
            }
            await reloadAll();
          }}
          onExportReport={async (rep) => {
            try {
              const res = await exportReportExcel(
                rep,
                areas.filter((a) => a.reportId === rep.id),
                findings.filter((f) => f.reportId === rep.id),
                'SAF'
              );
              showToast(res.message, res.saved ? 'success' : 'info');
            } catch (e: unknown) {
              showToast(e instanceof Error ? e.message : 'Lỗi xuất Excel', 'error');
            }
          }}
        />
      )}

      {screen === 'area-list' && activeReport && (
        <AreaList
          report={activeReport}
          areas={activeReportAreas}
          findings={activeReportFindings}
          unclassifiedPhotos={unclassifiedPhotos}
          onBack={() => setScreen('reports-list')}
          onSelectArea={(ar) => {
            setSelectedArea(ar);
            setScreen('finding-list');
          }}
          onCreateArea={async (name, date) => {
            const today = new Date().toISOString().split('T')[0];
            await saveArea({
              id: `area-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              reportId: activeReport.id,
              name: name.trim(),
              date: date || today,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
            await reloadAll();
          }}
          onDeleteArea={async (areaId) => {
            await deleteArea(areaId);
            if (selectedArea?.id === areaId) setSelectedArea(null);
            await reloadAll();
          }}
          onUpdateArea={async (ar, newName, newDate) => {
            const updated = await renameArea(ar, newName, newDate);
            if (selectedArea && (selectedArea.id === ar.id || selectedArea.id === updated.id)) {
              setSelectedArea(updated);
            }
            await reloadAll();
          }}
          onExportReport={async () => {
            try {
              const res = await exportReportExcel(
                activeReport,
                activeReportAreas,
                activeReportFindings,
                'SAF'
              );
              showToast(res.message, res.saved ? 'success' : 'info');
            } catch (e: unknown) {
              showToast(e instanceof Error ? e.message : 'Lỗi xuất Excel', 'error');
            }
          }}
          onAddFindingDirect={(ar, chosenPhotos) => {
            if (ar) setSelectedArea(ar);
            setEditingFinding(undefined);
            setPreselectedPhotos(chosenPhotos);
            setScreen('add-finding');
          }}
        />
      )}

      {screen === 'finding-list' && selectedArea && activeReport && (
        <FindingList
          area={selectedArea}
          areas={activeReportAreas}
          findings={activeAreaFindings}
          unclassifiedPhotos={unclassifiedPhotos}
          onBack={() => setScreen('area-list')}
          onAddFinding={(chosenPhotos) => {
            setEditingFinding(undefined);
            setPreselectedPhotos(chosenPhotos);
            setScreen('add-finding');
          }}
          onEditFinding={(f) => {
            setEditingFinding(f);
            setPreselectedPhotos(undefined);
            setScreen('add-finding');
          }}
          onDeleteFinding={async (fid) => {
            await deleteFinding(fid);
            await reloadAll();
          }}
          onToggleStatus={async (f) => {
            await toggleFindingStatus(f);
            await reloadAll();
          }}
          onUpdateArea={async (ar, newName, newDate) => {
            const updated = await renameArea(ar, newName, newDate);
            setSelectedArea(updated);
            await reloadAll();
          }}
          onAttachUnclassifiedToFinding={async (finding, photoIds) => {
            await classifyUnclassifiedPhotos({
              photoIds,
              reportId: finding.reportId,
              areaId: finding.areaId,
              areaName: finding.areaName,
              targetFindingId: finding.id,
            });
            await reloadAll();
          }}
        />
      )}

      {screen === 'add-finding' && activeReport && (
        <FindingForm
          reportId={activeReport.id}
          reportUnit={activeReport.unit}
          currentArea={selectedArea || undefined}
          areas={activeReportAreas}
          unclassifiedPhotos={unclassifiedPhotos}
          initialFinding={editingFinding}
          initialPreselectedPhotos={preselectedPhotos}
          onSave={async (finding, addAnother) => {
            const area = await ensureArea(finding.reportId, finding.areaName, finding.date);
            await saveFinding({
              ...finding,
              areaId: area.id,
              areaName: area.name,
            });
            await reloadAll();
            schedulePcAutoBackupIfEnabled();
            if (!addAnother) {
              setSelectedArea(area);
              setEditingFinding(undefined);
              setPreselectedPhotos(undefined);
              setScreen('finding-list');
            }
          }}
          onCancel={() => {
            setEditingFinding(undefined);
            setPreselectedPhotos(undefined);
            setScreen(selectedArea ? 'finding-list' : 'area-list');
          }}
          onPhotosChanged={reloadAll}
        />
      )}

      {screen === 'lan-share' && (
        <LanShareScreen
          reports={reports}
          areas={areas}
          findings={findings}
          unclassifiedPhotos={unclassifiedPhotos}
          onBack={() => {
            setCurrentTab('home');
            setScreen('home');
          }}
          onOpenUnclassified={() => setScreen('unclassified-photos')}
          onDataChanged={reloadAll}
        />
      )}

      {screen === 'export' && (
        <ExportCenter reports={reports} areas={areas} findings={findings} />
      )}

      {screen === 'settings' && (
        <SettingsScreen
          initialTab={settingsInitialTab}
          onResetSampleData={async () => {
            await loadSunGroupSampleData();
            await reloadAll();
            schedulePcAutoBackupIfEnabled();
          }}
          onDataReloaded={reloadAll}
        />
      )}

      <QuickCaptureModal
        open={quickCaptureOpen}
        capturedPhotos={quickCapturedSession}
        totalUnclassifiedCount={unclassifiedPhotos.length}
        isCapturing={isQuickCapturing}
        errorMessage={quickCaptureError}
        onCaptureAnother={() => triggerQuickCaptureOnce(true)}
        onDeletePhoto={handleDeleteQuickCapturedPhoto}
        onOpenUnclassified={() => {
          setQuickCaptureOpen(false);
          setScreen('unclassified-photos');
        }}
        onClose={() => setQuickCaptureOpen(false)}
      />

      <PermissionDialog
        open={permDialog.open}
        permissionName="camera"
        permanentlyDenied={permDialog.permanentlyDenied}
        onRetry={() => triggerQuickCaptureOnce(true)}
        onClose={() => setPermDialog({ open: false, permanentlyDenied: false })}
      />
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <LanguageProvider>
          <BackStackProvider>
            <ToastProvider>
              <ConfirmProvider>
                <RideReportAppInner />
              </ConfirmProvider>
            </ToastProvider>
          </BackStackProvider>
        </LanguageProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

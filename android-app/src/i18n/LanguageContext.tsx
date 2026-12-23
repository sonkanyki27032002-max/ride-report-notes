import React, { createContext, useContext, useEffect, useState } from 'react';
import { getAppSetting, setAppSetting } from '../services/repository';

export type AppLanguage = 'vi' | 'en';

export const translations = {
  vi: {
    navHome: 'Trang Chủ',
    navReports: 'Báo Cáo',
    navCamera: 'Chụp Nhanh',
    navUnclassified: 'Kho Ảnh Nhanh',
    navExport: 'Xuất File',
    navSettings: 'Cài Đặt',
    appearanceTitle: 'Giao Diện Sáng / Tối',
    themeLight: 'Sáng (Light)',
    themeDark: 'Tối (Dark)',
    themeSystem: 'Hệ thống (System)',
    themeLightDesc: 'Rõ nét ngoài trời & văn phòng',
    themeDarkDesc: 'Dịu mắt khi làm việc ban đêm',
    themeSystemDesc: 'Tự động theo cài đặt thiết bị',
    languageTitle: 'Ngôn Ngữ Hiển Thị',
    appName: 'RIDE REPORT NOTES',
    department: 'S.H.E • Technical Department',
    offline: 'Offline',
    online: 'Online',
    selectActiveReport: 'CHỌN BÁO CÁO ĐANG LÀM:',
    allReports: 'Tất Cả Báo Cáo',
    reportsLabel: 'Báo Cáo',
    totalFindings: 'Tổng Phát Hiện',
    open: 'Chưa Xử Lý',
    closed: 'Đã Khắc Phục',
    areaDistribution: 'Phân Bổ Lỗi Theo Khu Vực (By Area)',
    viewAll: 'Xem Tất Cả',
    recentFindings: 'Các Phát Hiện Gần Đây',
    manage: 'Quản Lý',
    recordFindingQuick: 'Ghi Lỗi',
    errorsCount: 'lỗi',
    noStatsData: 'Chưa có dữ liệu thống kê cho báo cáo này',
    noRecentFindings: 'Chưa có phát hiện nào được ghi nhận',
    quickPhoto: 'CHỤP ẢNH NGAY',
    quickPhotoDesc: 'Chụp nhanh - phân loại sau',
    createReport: 'TẠO BÁO CÁO',
    createReportDesc: 'Báo cáo kiểm định mới',
    unclassifiedTitle: 'Ảnh chưa phân loại',
    unclassifiedDesc: 'Ảnh chụp nhanh đang chờ gắn vào báo cáo',
    unclassifiedEmpty: 'Chưa có ảnh nào đang chờ phân loại',
    unclassifiedEmptyHint: 'Nhấn "Chụp ảnh ngay" để chụp hiện trường cực nhanh mà không cần chọn báo cáo trước.',
    addToReport: 'Thêm vào báo cáo',
    addFromUnclassified: 'Thêm từ ảnh chưa phân loại',
    continueCapture: 'Chụp tiếp ảnh khác',
    finishCapture: 'Xem ảnh chưa phân loại',
    returnToUnclassified: 'Đưa về chưa phân loại',
    reportAreas: 'Khu Vực Báo Cáo',
    totalReports: 'Tổng Báo Cáo',
    needsAction: 'Cần Xử Lý',
    p1Sub: 'ĐỎ • Bắt Buộc',
    p2Sub: 'CAM • Cần Sửa',
    p3Sub: 'XANH • Cải Tiến',
    p4Sub: 'TÍM • Ghi Chú',
    switchLanguage: 'Switch to English',
    type1: 'Type 1 (P1)',
    type2: 'Type 2 (P2)',
    type3: 'Type 3 (P3)',
    typeFollowUp: 'Theo Dõi',
    mandatory: 'Bắt Buộc',
    needed: 'Cần Sửa',
    improvement: 'Cải Tiến',
    monitoring: 'Ghi Chú',
    reportsListTitle: 'Danh Sách Báo Cáo',
    createReportBtn: 'Tạo Báo Cáo',
    searchPlaceholder: 'Tìm kiếm báo cáo / ngày / đơn vị...',
    allUnits: 'TẤT CẢ',
    findingsTotal: 'phát hiện',
    areasTotal: 'khu vực',
    areasListTitle: 'Danh Sách Khu Vực / Trò Chơi',
    addAreaBtn: '+ Thêm Area',
    unitLabel: 'Đơn Vị',
    exportReportBtn: 'Xuất Báo Cáo',
    findingsListTitle: 'Danh Sách Phát Hiện',
    addFindingBtn: '+ Thêm Mới',
    backBtn: 'Quay Lại',
    addFindingTitle: 'Ghi Nhận Hiện Trường',
    editFindingTitle: 'Chỉnh Sửa Phát Hiện',
    areaInputLabel: 'KHU VỰC (AREA)',
    equipmentLabel: 'TÊN BỘ PHẬN/ THIẾT BỊ (NAME OF PART/ EQUIPMENT)',
    findingDescLabel: 'MÔ TẢ RỦI RO / FINDINGS',
    priorityLabel: 'CẤP ĐỘ ƯU TIÊN / PRIORITY LEVEL',
    recommendationLabel: 'ĐỀ XUẤT / RECOMMENDATIONS',
    inspectedByLabel: 'NHẬN XÉT BỞI / INSPECTED BY',
    dateLabel: 'NGÀY (DATE)',
    takePhotoBtn: 'Chụp Ảnh',
    uploadPhotoBtn: 'Tải Ảnh',
    saveFindingBtn: 'Lưu Phát Hiện',
    saveAndAddAnotherBtn: 'Lưu & Thêm Tiếp',
    cancelBtn: 'Hủy',
    exportCenterTitle: 'Trung Tâm Xuất Báo Cáo',
    exportExcelBtn: 'Xuất Excel Sun Group',
    exportQuickZip: 'Quick Backup To File',
    settingsTitle: 'Cài Đặt & Lưu Trữ An Toàn',
    googleDriveTitle: 'Sao Lưu & Khôi Phục Google Drive',
    connectDriveBtn: 'Đăng Nhập Google Drive',
    disconnectDriveBtn: 'Ngắt Kết Nối',
    backupDriveBtn: 'SAO LƯU LÊN GOOGLE DRIVE',
    restoreDriveTitle: 'KHÔI PHỤC TỪ GOOGLE DRIVE',
    backupAllZipBtn: 'SAO LƯU TOÀN BỘ (ZIP)',
    restoreAllZipBtn: 'KHÔI PHỤC DỮ LIỆU (ZIP)',
    webMigrationTitle: 'DI CHUYỂN DỮ LIỆU WEB SANG ANDROID',
    importWebDataBtn: 'NHẬP DỮ LIỆU TỪ WEB',
    profileTitle: 'Hồ Sơ Thanh Tra Viên (Profile)',
    storageDashboardTitle: 'Bộ Nhớ Android & SQLite',
    cloudBrowserTitle: 'Duyệt Báo Cáo Trên Google Drive',
    cloudBrowserDesc: 'Xem và khôi phục báo cáo lưu trong thư mục Ride Inspection Notes',
    restoreReportBtn: 'Khôi Phục',
    downloadReportBtn: 'Tải File',
    deleteCloudBtn: 'Xóa',
    noCloudReports: 'Chưa có báo cáo nào trên Google Drive',
    scanDriveFolder: 'Quét Google Drive',
  },
  en: {
    navHome: 'Home',
    navReports: 'Reports',
    navCamera: 'Quick Snap',
    navUnclassified: 'Quick Photos',
    navExport: 'Export',
    navSettings: 'Settings',
    appearanceTitle: 'Appearance & Theme',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeSystem: 'System',
    themeLightDesc: 'Crisp clarity outdoors & office',
    themeDarkDesc: 'Comfortable low-light viewing',
    themeSystemDesc: 'Matches your device appearance',
    languageTitle: 'Display Language',
    appName: 'RIDE REPORT NOTES',
    department: 'S.H.E • Technical Department',
    offline: 'Offline',
    online: 'Online',
    selectActiveReport: 'SELECT ACTIVE REPORT:',
    allReports: 'All Reports',
    reportsLabel: 'Reports',
    totalFindings: 'Total Findings',
    open: 'Open',
    closed: 'Closed',
    areaDistribution: 'Fault Distribution by Area',
    viewAll: 'View All',
    recentFindings: 'Recent Field Findings',
    manage: 'Manage',
    recordFindingQuick: 'Add Log',
    errorsCount: 'issues',
    noStatsData: 'No inspection statistics available for this report',
    noRecentFindings: 'No findings recorded yet',
    quickPhoto: 'TAKE PHOTO NOW',
    quickPhotoDesc: 'Quick capture - classify later',
    createReport: 'NEW REPORT',
    createReportDesc: 'New inspection report',
    unclassifiedTitle: 'Unclassified Photos',
    unclassifiedDesc: 'Quick-captured photos waiting to be assigned',
    unclassifiedEmpty: 'No unclassified photos waiting',
    unclassifiedEmptyHint: 'Tap "Take Photo Now" to rapidly capture field photos without picking a report first.',
    addToReport: 'Add to Report',
    addFromUnclassified: 'Add from Unclassified Photos',
    continueCapture: 'Capture Another',
    finishCapture: 'View Unclassified Photos',
    returnToUnclassified: 'Move to Unclassified',
    reportAreas: 'Report Areas',
    totalReports: 'Total Reports',
    needsAction: 'Open Issues',
    p1Sub: 'RED • Mandatory',
    p2Sub: 'ORANGE • Required',
    p3Sub: 'BLUE • Improvement',
    p4Sub: 'PURPLE • Observation',
    switchLanguage: 'Chuyển sang Tiếng Việt',
    type1: 'Type 1 (P1)',
    type2: 'Type 2 (P2)',
    type3: 'Type 3 (P3)',
    typeFollowUp: 'Monitoring',
    mandatory: 'Mandatory',
    needed: 'Required',
    improvement: 'Improvement',
    monitoring: 'Monitoring',
    reportsListTitle: 'Inspection Reports',
    createReportBtn: 'New Report',
    searchPlaceholder: 'Search reports, date, unit...',
    allUnits: 'ALL',
    findingsTotal: 'findings',
    areasTotal: 'areas',
    areasListTitle: 'Areas & Rides List',
    addAreaBtn: '+ Add Area',
    unitLabel: 'Unit',
    exportReportBtn: 'Export Report',
    findingsListTitle: 'Findings List',
    addFindingBtn: '+ New Finding',
    backBtn: 'Back',
    addFindingTitle: 'Record Field Finding',
    editFindingTitle: 'Edit Finding',
    areaInputLabel: 'AREA / ATTRACTION',
    equipmentLabel: 'NAME OF PART / EQUIPMENT',
    findingDescLabel: 'RISK DESCRIPTION / FINDINGS',
    priorityLabel: 'PRIORITY LEVEL',
    recommendationLabel: 'RECOMMENDATIONS',
    inspectedByLabel: 'INSPECTED BY',
    dateLabel: 'DATE',
    takePhotoBtn: 'Take Photo',
    uploadPhotoBtn: 'Pick Photo',
    saveFindingBtn: 'Save Finding',
    saveAndAddAnotherBtn: 'Save & Add Another',
    cancelBtn: 'Cancel',
    exportCenterTitle: 'Report Export Center',
    exportExcelBtn: 'Export Sun Group Excel',
    exportQuickZip: 'Quick Backup To File',
    settingsTitle: 'Settings & Secure Storage',
    googleDriveTitle: 'Google Drive Backup & Restore',
    connectDriveBtn: 'Sign in with Google Drive',
    disconnectDriveBtn: 'Disconnect',
    backupDriveBtn: 'BACKUP TO GOOGLE DRIVE',
    restoreDriveTitle: 'RESTORE FROM GOOGLE DRIVE',
    backupAllZipBtn: 'FULL BACKUP (ZIP)',
    restoreAllZipBtn: 'RESTORE DATA (ZIP)',
    webMigrationTitle: 'WEB TO ANDROID MIGRATION',
    importWebDataBtn: 'IMPORT DATA FROM WEB',
    profileTitle: 'Inspector Profile',
    storageDashboardTitle: 'Android Storage & SQLite',
    cloudBrowserTitle: 'Google Drive Cloud Browser',
    cloudBrowserDesc: 'Reports available in Ride Inspection Notes folder',
    restoreReportBtn: 'Restore',
    downloadReportBtn: 'Download',
    deleteCloudBtn: 'Delete',
    noCloudReports: 'No reports available in Google Drive',
    scanDriveFolder: 'Scan Google Drive',
  },
} as const;

export type TranslationKeys = Record<keyof typeof translations.vi, string>;

interface LanguageContextValue {
  lang: AppLanguage;
  t: TranslationKeys;
  toggleLanguage: () => void;
  setLanguage: (lang: AppLanguage) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>('vi');

  useEffect(() => {
    getAppSetting('app_language')
      .then((val) => {
        if (val === 'en' || val === 'vi') setLangState(val);
      })
      .catch(() => {});
  }, []);

  const setLanguage = (next: AppLanguage) => {
    setLangState(next);
    setAppSetting('app_language', next).catch(() => {});
  };

  const toggleLanguage = () => {
    setLanguage(lang === 'vi' ? 'en' : 'vi');
  };

  return (
    <LanguageContext.Provider
      value={{
        lang,
        t: translations[lang],
        toggleLanguage,
        setLanguage,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: 'vi',
      t: translations.vi,
      toggleLanguage: () => {},
      setLanguage: () => {},
    };
  }
  return ctx;
}

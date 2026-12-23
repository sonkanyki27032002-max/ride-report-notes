# 🎡 RIDE REPORT NOTES v2.2.0 — BÁO CÁO KIỂM TOÁN, ĐẠI TU UX/UI, KIỂM THỬ & BÀN GIAO

**Ngày bàn giao:** 2026-12-23  
**Workspace thực tế:** `E:\app\report and run\android-app` *(Lưu ý: đường dẫn `F:\Apps\ride-report-notes-main` không tồn tại trên máy hiện tại; mã nguồn hợp nhất Web + Capacitor Android nằm tại `E:\app\report and run\android-app`)*  
**Nhánh Git:** `ux-redesign-v2.2` *(Checkpoint trước sửa: tag `checkpoint-pre-redesign` tại commit `abd927e`; nhánh `android-apk` và `main` giữ nguyên 100%)*  
**Phiên bản mới:** `2.2.0` (`versionCode: 20200`) — **Application ID giữ nguyên:** `com.sungroup.ridereportnotes`  
**Web Build:** `E:\app\report and run\android-app\dist\` (`index.html`, CSS 51.33 kB, JS bundle sạch 0 lỗi)  
**Android APK thử nghiệm:** `E:\app\report and run\android-app\release\RideReportNotes-v2.2.0-debug.apk` (**8.47 MB** — `8,878,979 bytes`, KHÔNG ghi đè bản `RideReportNotes-debug.apk` v2.1.0 cũ)  
**APK SHA-256:** `C762802BFDC2DC70BF4739D277D1587B35E073EC0F17126958DC8AD1412339BE`  
**APK Signing Scheme:** Verified APK Signature Scheme v2 (`apksigner verify` PASS)  
**Debug Signing SHA-1 (máy build hiện tại):** `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6`

> [!WARNING]
> **Lưu ý quan trọng về Chứng chỉ ký Debug & Google OAuth trên Android:**  
> Bản APK v2.2.0 được biên dịch bằng Debug Keystore của máy hiện tại (`C:\Users\lienq\.android\debug.keystore`) có **SHA-1: `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6`**, khác với SHA-1 của máy cũ (`23:47:F5:F7:1C:E1:C0:F2:0A:A0:6B:7D:18:B8:B3:F2:22:CE:DF:7B`).
> - Không thay đổi Google Cloud Project, OAuth Client ID hay Package Name trong mã nguồn.
> - Để đăng nhập Google Drive trực tiếp trên bản `v2.2.0-debug.apk` này, cần thêm một Android OAuth Client (hoặc cập nhật SHA-1) trong Google Cloud Console khớp `8A:F8:D3:...`, HOẶC ký bản Release bằng cùng file `ride-report-release.jks` dùng chung.
> - Nếu điện thoại đang cài bản `v2.1.0-debug.apk` ký từ máy khác, hãy **Sao lưu ZIP** trước khi gỡ bản cũ và cài bản v2.2.0.

---

## 1. Báo Cáo Kiểm Toán Toàn Diện (PHASE 1 — Multi-Agent Audit)

Toàn bộ mã nguồn (14 component UI, 6 dịch vụ lõi, 4 plugin Android Native + SQLite/FileStore, cấu hình Gradle/Manifest/Styles) đã được 3 agent chuyên trách rà soát và phân loại theo chuẩn **KEEP / IMPROVE / MERGE / REMOVE / FIX**:

| Hạng mục / Màn hình / Dịch vụ | Phân loại | Hiện trạng phát hiện & Hành động đã triển khai |
|---|---|---|
| Dual Storage Engine (SQLite Android + Dexie Web), Finding ID duy nhất toàn cục, UNCLASSIFIED Photo isolation | **KEEP** | Giữ nguyên nền tảng lưu trữ an toàn, tương thích ngược 100% dữ liệu và backup cũ. |
| Google OAuth Platform Isolation & POST-only Non-Overwrite Drive | **KEEP + FIX** | Giữ nguyên Android/Web Client ID, 0 Client Secret, scope tối thiểu `drive.file`. Sửa lỗi ghi đè Custom Client ID Android, clear `webMemorySession` khi HTTP 401, thêm `AbortController` timeout 30s/120s, khóa chống race condition trong `ensureDriveFolders`, phát sự kiện `rrn_data_reloaded` trên Web. |
| `Dashboard.tsx` — Badge Online/Offline (`L160`) | **FIX** | **Đã sửa:** Bản cũ luôn hiển thị chữ "Offline" ngay cả khi đang Online. Đã sửa hiển thị đúng `Online`/`Offline`, sửa CTA "Tạo Báo Cáo" mở thẳng modal tạo mới, sửa gom nhóm `areaStats` theo `${reportId}::${areaName}` và tách riêng `THEO DÕI` (`p4`). |
| `ExportCenter.tsx` — Tính năng In / Xuất PDF (`L339`) | **FIX** | **Đã sửa:** Bản cũ gọi `window.print()` in luôn giao diện nút bấm của app! Đã xây dựng `buildPrintableReportHtml()` và in qua iframe ẩn chứa báo cáo chuẩn. |
| `FindingForm.tsx` — Toast & Web Speech API | **FIX** | **Đã sửa:** Chuyển toast sang `ToastProvider` nổi cố định trên cùng (không bị cuộn khuất); sửa `interimResults = false` chỉ lấy `isFinal` tránh lặp chữ khi nói trên Web; thêm quyền Micro vào `PermissionDialog`. |
| `PhotoAnnotator.tsx` — Hiệu năng vẽ & tương thích WebView | **FIX + IMPROVE** | **Đã sửa:** Thêm fallback `drawRoundRect` cho WebView < Chromium 99; dùng `ImageData` snapshot khi kéo vẽ giúp mượt hơn; thêm trạng thái Loading/Error, xác nhận trước khi Xóa Hết, thanh nhập chữ nội tuyến (xóa popup chồng popup), phóng to toàn bộ nút công cụ ≥ 40–44px. |
| `UnclassifiedPickerModal.tsx` & `UnclassifiedPhotosScreen.tsx` | **FIX + IMPROVE** | **Đã sửa:** Xóa rò rỉ `selectedIds` khi đóng modal; thêm nút Chọn Tất Cả; đóng `ImageLightbox` trước khi mở hộp thoại Gắn Báo Cáo (triệt tiêu popup chồng popup); reset state modal sạch mỗi lần mở; mở rộng lưới ảnh 2→5 cột. |
| `backupService.ts` — V3 Backup/Restore & Checksum | **FIX** | **Đã sửa:** Lưu tách biệt ảnh gốc (`filePath`) và ảnh đánh dấu (`annotatedPath`) trong V3 ZIP; chống nhân bản ảnh khi `MERGE`; xóa sạch ảnh `UNCLASSIFIED` cũ khi `REPLACE`; bắt buộc tồn tại `manifest.checksums['data.json']`. |
| `exportService.ts` & `repository.ts` & `mediaService.ts` | **FIX** | **Đã sửa:** Khử nhân đôi nhúng ảnh `wb.addImage` trong Excel; xử lý tên sheet trùng không phân biệt hoa/thường & dấu `'`; giữ xuống dòng `\n` thành `<br/>` trong Word/Print; gỡ giới hạn 5 ảnh ở Photos ZIP; sửa căn chỉnh ảnh 1-1 ở Report Package ZIP; sửa sort giảm dần `getFindings(reportId)` trên Dexie; thêm listener `cancel` ở Web file picker tránh treo Promise & giải phóng bộ nhớ canvas. |
| Android Native (`styles.xml`, `MainActivity.java`, `PhotoFileStore.java`, `RideBackupPlugin.java`) | **FIX + IMPROVE** | **Đã sửa:** Tạo `values/colors.xml`, `values-night/colors.xml`, `values-night/styles.xml`, cài `SplashScreen.installSplashScreen(this)`; tạo **`RideSystemUiPlugin.java`** đồng bộ cả **StatusBar + NavigationBar + Window/WebView background** chống nháy khi mở app & khi đổi giao diện hệ thống; stream `InputStream -> FileOutputStream` trong `PhotoFileStore` chống OOM ảnh 50MP; dùng `BuildConfig.VERSION_NAME`; sửa `local.properties` và `signingConfigs` trong `build.gradle`. |
| `SettingsScreen.tsx` (monolith 1,316 dòng) | **IMPROVE** | **Đã đại tu:** Tách thành **4 tab khoa học** (Chung & Giao Diện, Google Drive & Backup, Bộ Nhớ & Di Chuyển, Nâng Cao OAuth); đưa Giao Diện Sáng/Tối, Ngôn Ngữ và Hồ Sơ Thanh Tra lên đầu; khóa nút `X` khi đang khôi phục (`disableClose={isBusy}`). |
| Các mẫu UI trùng lặp (`AreaModal`, `ImageLightbox`, `PriorityBadge`, `ModalSheet`, 13 `window.confirm`/`alert`) | **MERGE** | **Đã hợp nhất** vào hệ thống Design System chung (`src/components/ui/DesignSystem.tsx`, `ToastContext.tsx`, `ConfirmContext.tsx`, `BackStackContext.tsx`) và `src/utils/fileUtils.ts`. |
| Các nút FAB trùng lặp ở `ReportsList`, `FindingList` & banner trùng ở `FindingForm` | **REMOVE** | **Đã gỡ bỏ** các nút tạo trùng lặp và nhãn `++` thừa, giữ 1 CTA rõ ràng nhất quán trên mỗi màn hình. |

---

## 2. Hệ Thống Giao Diện Sáng / Tối / Theo Hệ Thống (Light / Dark / System)

- **Kiến trúc thống nhất Web & Android:** Toàn bộ màu nền, bề mặt card, đường viền, chữ, màu thương hiệu và 4 cấp độ ưu tiên (`TYPE 1`, `TYPE 2`, `TYPE 3`, `THEO DÕI`) được định nghĩa duy nhất qua CSS Variables (`--rrn-*`) trong [index.css](file:///E:/app/report%20and%20run/android-app/src/index.css) (`:root` cho Light Mode, `:root.dark` cho Dark Mode) — không trùng lặp hệ thống giao diện và không hard-code màu tối rải rác.
- **Độ tương phản chuẩn WCAG AA:** Chữ chính đạt tương phản > 15:1, chữ phụ > 6.3:1, các badge trạng thái giữ nguyên sắc phân biệt rõ ràng ở cả 2 chế độ.
- **Chuyển đổi tức thì & tự ghi nhớ cục bộ:**
  - Chuyển nhanh bằng nút gọn trên Sidebar (Desktop) / Header (Mobile) hoặc chọn 3 chế độ (`Sáng (Light)`, `Tối (Dark)`, `Hệ thống (System)`) trong **Cài Đặt → Chung & Giao Diện**.
  - Lưu độc lập trên từng thiết bị qua `localStorage` (`rrn_theme_mode`) + SQLite `app_settings` (`app_theme_mode`) + Android `SharedPreferences` (`rrn_ui_prefs`) — không cần Google Drive, không tác động dữ liệu báo cáo hay OAuth.
  - Chế độ **System** lắng nghe `matchMedia('(prefers-color-scheme: dark)')` và `onConfigurationChanged` trên Android để tự cập nhật ngay lập tức.
- **Chống nháy khi khởi động (Zero FOUC):** Script đồng bộ trong `<head>` của [index.html](file:///E:/app/report%20and%20run/android-app/index.html) áp dụng class `.dark` và `backgroundColor` trước khi React render; phía Android `RideSystemUiPlugin.applySavedSystemUi()` đồng bộ màu cửa sổ, WebView, StatusBar và NavigationBar ngay trong `MainActivity.onCreate()`.

---

## 3. Báo Cáo UX/UI Trước & Sau (Kèm Ảnh Minh Chứng Light / Dark)

### Điểm khác biệt chính Trước ➔ Sau
| Khía cạnh | Phiên bản cũ (v2.1.0) | Phiên bản mới (v2.2.0) |
|---|---|---|
| **Bố cục Web Desktop** | Bóp hẹp `max-w-lg` ở giữa màn hình hoặc kéo giãn tràn viền; BottomNav nằm lơ lửng dưới đáy màn hình laptop. | **AppShell thông minh:** Thanh điều hướng bên trái có thể thu gọn (**Collapsible Sidebar**), không gian làm việc đa cột (`max-w-7xl`), chế độ **Bảng dữ liệu (Data Table)** cho Báo Cáo & Phát Hiện, **Form 2 cột** (ảnh cố định trái, biểu mẫu phải). |
| **Bố cục Mobile / Android** | Nhiều FAB trùng lặp, nút sửa/xóa nhỏ 22–28px, nút Back không đóng modal/annotator, hộp thoại `window.confirm` rời rạc. | **BottomNav gọn gàng** với nút Chụp Nhanh trung tâm, vùng chạm ≥ 40–44px, **LIFO BackStack** đóng từng modal/lightbox/annotator bằng nút Back phần cứng, hộp thoại xác nhận & Toast theo theme. |
| **Màu sắc & Theme** | Khóa cứng Dark Mode ở 14/14 component, StatusBar/NavBar Android không đồng bộ. | **Light / Dark / System** hoàn chỉnh với Design Tokens thống nhất Web & Android. |
| **Trang Cài Đặt** | 1 trang dài 1,316 dòng, Hồ sơ cá nhân bị chôn tận cuối cùng dưới thông số debug OAuth. | **4 tab mạch lạc** (`Chung & Giao Diện`, `Google Drive & Backup`, `Bộ Nhớ & Di Chuyển`, `Nâng Cao OAuth`). |

### Ảnh chụp minh chứng thực tế (Light Mode vs Dark Mode — Desktop & Mobile)

````carousel
![Dashboard Desktop — Light Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\desktop_dashboard_light.png)
<!-- slide -->
![Dashboard Desktop — Dark Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\desktop_dashboard_dark.png)
<!-- slide -->
![Settings Desktop — Light Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\desktop_settings_light.png)
<!-- slide -->
![Settings Desktop — Dark Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\desktop_settings_dark.png)
````

````carousel
![Dashboard Mobile (390x844) — Light Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\mobile_dashboard_light.png)
<!-- slide -->
![Dashboard Mobile (390x844) — Dark Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\mobile_dashboard_dark.png)
<!-- slide -->
![FindingForm Desktop 2-Column — Light Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\desktop_finding_form_light.png)
<!-- slide -->
![Reports Data Table & Export Preview — Light Mode](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\desktop_export_preview_light.png)
````

---

## 4. Kết Quả Kiểm Thử Thực Tế (PASS / FAIL / BLOCKED)

| Nhóm kiểm thử | Hạng mục kiểm thử | Kết quả | Bằng chứng thực tế |
|---|---|---|---|
| **Automated Unit & Data Safety (Vitest)** | 9/9 bài test (`tests/rideReport.test.ts`): CRUD, Finding ID duy nhất, Quick Capture, Migration dữ liệu thật `BNC_Inspection2027.json` (74 findings, 17 areas, 19 sheets Excel), V3 Backup/Restore + ảnh đánh dấu + MERGE dedupe + REPLACE clear UNCLASSIFIED + chống Path Traversal/tampered checksum, descending sort, Printable HTML, OAuth security (0 Client Secret, 0 PATCH/DELETE), Theme tokens & Android config | **PASS** | `npm test` → **9 passed (9)** trong 4.50s. |
| **Web Build** | TypeScript strict build (`tsc -b`) & Vite production bundle (`vite build`) | **PASS** | `dist/` sạch 0 lỗi, built trong 3.27s. |
| **Web Live Browser QA (Edge Chromium CDP)** | Desktop `1440×900` & Mobile `390×844`: 0 console error, 0 page error, nạp Sample Data qua Confirm Dialog mới, Online badge chính xác, chuyển đổi tức thì Light/Dark/System, giữ nguyên Dark Mode sau `location.reload()`, System Mode tự cập nhật khi đổi `prefers-color-scheme`, Reports Table & Card view, Area/Finding/FindingForm 2 cột, Export Preview Modal, Mobile BottomNav & 0 tràn ngang (`scrollWidth <= 390`) | **PASS** | Chạy thực tế qua Chromium CDP + xác minh trực quan 10 ảnh PNG chụp thật. |
| **Android Build & JUnit** | Capacitor sync (`cap sync android`), Gradle `testDebugUnitTest assembleDebug` (JDK 17 + Android SDK 34), `apksigner verify` | **PASS** | `BUILD SUCCESSFUL in 2m 2s`, APK Signature Scheme v2 verified (`RideReportNotes-v2.2.0-debug.apk`, 8.47 MB). |
| **Android Device Runtime (Phần cứng thật)** | Cài đặt APK, khởi động, Camera/Photo Picker, bàn phím thật, nút Back vật lý, StatusBar/NavBar thực tế, xoay ngang/dọc, Google Sign-In & Drive Backup/Restore trực tiếp trên điện thoại | **BLOCKED (Chưa kiểm chứng trên thiết bị thật)** | `adb devices` trống — môi trường hiện tại không kết nối điện thoại Android thật hoặc Android Emulator. Cần cài đặt và xác nhận trực tiếp trên máy Android. |

---

## 5. Danh Sách Hạn Chế / Lưu Ý Còn Tồn Tại

1. **Chưa kiểm thử trực tiếp trên phần cứng Android thật / Emulator:** Do không có thiết bị kết nối ADB, các tương tác phần cứng (Camera, bàn phím ảo, nút Back phần cứng, màu StatusBar/NavBar thực tế, đăng nhập Google Drive live) được đánh dấu **BLOCKED** và cần kiểm tra nhanh sau khi cài APK lên điện thoại.
2. **Khác biệt Debug Keystore SHA-1 giữa hai máy build:** Debug APK v2.2.0 ký bằng keystore máy hiện tại có SHA-1 `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6` (khác SHA-1 `23:47:F5:...` của v2.1.0). Cần đồng bộ Release Keystore hoặc thêm SHA-1 này vào Google Cloud Console nếu test Google Sign-In bằng bản debug này.
3. **Kích thước bundle Web (`index-*.js` ~1.70 MB / 492 kB gzip):** Chủ yếu do thư viện `exceljs` + `jszip` đóng gói offline hoàn toàn (không phụ thuộc CDN). Có thể tách `exceljs` bằng dynamic `import('exceljs')` ở giai đoạn tối ưu tiếp theo nếu muốn giảm tải lần đầu trên mạng 3G yếu.

---

## 6. Hướng Dẫn Kiểm Tra Bản Web & Cài Đặt Android APK v2.2.0

### A. Kiểm tra nhanh bản Web trên máy tính
```powershell
cd "E:\app\report and run\android-app"
npm.cmd run preview -- --port 4173 --host 127.0.0.1
```
Mở trình duyệt tại `http://127.0.0.1:4173/`:
1. Vào **Cài Đặt → Bộ Nhớ & Di Chuyển → Tải Dữ Liệu Mẫu Sun Group** (hoặc nhập file backup JSON/ZIP).
2. Vào **Cài Đặt → Chung & Giao Diện** (hoặc bấm nút biểu tượng mặt trời/mặt trăng ở góc dưới Sidebar) để chuyển thử **Light / Dark / System** và bấm F5 để kiểm tra ghi nhớ giao diện.
3. Thử thu nhỏ cửa sổ trình duyệt xuống `< 1024px` (hoặc bật DevTools Mobile `390×844`) để xem giao diện tự chuyển sang Mobile BottomNav mượt mà.

### B. Cài đặt Android APK thử nghiệm v2.2.0
- File APK: `E:\app\report and run\android-app\release\RideReportNotes-v2.2.0-debug.apk`
- **Trước khi cài nếu điện thoại đang dùng v2.1.0 từ máy build khác:** Mở app cũ → **Cài Đặt → SAO LƯU TOÀN BỘ (ZIP)** để lưu an toàn ra Downloads/Google Drive trước khi cài bản mới (do khác chữ ký Debug Keystore).
- Copy file `RideReportNotes-v2.2.0-debug.apk` vào điện thoại và mở cài đặt, hoặc chạy qua ADB khi cắm cáp USB:
  ```powershell
  & "C:\Android\sdk\platform-tools\adb.exe" install -r "E:\app\report and run\android-app\release\RideReportNotes-v2.2.0-debug.apk"
  ```
- Khuyến nghị lâu dài: tạo 1 file `ride-report-release.jks` dùng chung theo hướng dẫn trong `android/keystore.properties.example` để từ các bản Release sau cài đè trực tiếp không cần gỡ và không mất dữ liệu.

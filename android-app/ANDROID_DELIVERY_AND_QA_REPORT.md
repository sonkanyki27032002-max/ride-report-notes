# 🎡 RIDE REPORT NOTES — ANDROID APK ARCHITECTURE, QA & HANDOVER REPORT

**Ngày bàn giao:** 2026-12-14  
**Phiên bản:** `2.1.0` (`versionCode: 20100`)  
**Application ID:** `com.sungroup.ridereportnotes`  
**Nhánh Git:** `android-apk` (nhánh `main` giữ nguyên 100% Web App/PWA gốc tại commit `fd6256f`)  
**File APK bàn giao:** `android-app/release/RideReportNotes-debug.apk` (8.98 MB — Verified APK Signature Scheme v2)  
**APK SHA-256:** `6B9B725CD92008ABD3AED9767FB320DF77B5CB8C621760E5B2986CAC91E043D2`  
**Debug Signing SHA-1:** `23:47:F5:F7:1C:E1:C0:F2:0A:A0:6B:7D:18:B8:B3:F2:22:CE:DF:7B`  
**Android OAuth Client ID:** `182926987961-p28rndtdo6lj51ihb100f14b8p3927tp.apps.googleusercontent.com`  
**Web OAuth Client ID (giữ nguyên):** `182926987961-a4md0olp6mi0ulmttse4uhnhop4sikq9.apps.googleusercontent.com`

---

## 1. Kiến Trúc Hệ Thống Android Đã Triển Khai

```
android-app/
├── src/                               # Source code modular React 19 + TypeScript + Tailwind v4
│   ├── config/oauthConfig.ts          # Tách biệt OAuth Client ID theo nền tảng (Android vs Web, 0 Client Secret)
│   ├── types/models.ts                # Mô hình dữ liệu chuẩn (Report, Area, Finding, PhotoRecord)
│   ├── constants/presets.ts           # Danh sách 22 trò chơi Sun World, thiết bị, tổ phụ trách
│   ├── i18n/LanguageContext.tsx       # Song ngữ VI / EN (lưu trong SQLite app_settings)
│   ├── native/plugins.ts              # Bridge TypeScript tới 4 Native Android Plugins
│   ├── services/
│   │   ├── repository.ts              # Tầng dữ liệu SQLite + File ảnh + Quick Capture
│   │   ├── mediaService.ts            # Camera, quyền Android, Photo Picker, Speech-to-Text
│   │   ├── exportService.ts           # Xuất Excel chuẩn Sun Group, Word .doc (đã sửa lỗi Type 1/2/3), Photos ZIP
│   │   ├── backupService.ts           # Backup/Restore ZIP v3 (SHA-256) + Web Migration Tool
│   │   └── googleDriveService.ts      # Sao lưu & Khôi phục Google Drive + Cloud Browser
│   └── components/                    # Giao diện tối ưu cho Android (Xiaomi 14 Ultra / màn dọc / Back button)
│       ├── Dashboard.tsx              # Giữ phong cách gốc + nút Chụp Nhanh + lối vào "Ảnh chưa phân loại"
│       ├── QuickCaptureModal.tsx      # Chụp ảnh liên tục 1-chạm lưu thẳng vào UNCLASSIFIED
│       ├── UnclassifiedPhotosScreen.tsx # Quản lý ảnh chưa phân loại (lưới, chọn nhiều, gắn báo cáo/finding)
│       ├── UnclassifiedPickerModal.tsx  # Gắn ảnh chưa phân loại ngay từ Báo cáo / Finding
│       ├── PermissionDialog.tsx       # Hướng dẫn cấp quyền Camera / mở Android Settings
│       ├── ReportsList.tsx / AreaList.tsx / FindingList.tsx / FindingForm.tsx / PhotoAnnotator.tsx
│       ├── ExportCenter.tsx / SettingsScreen.tsx / BottomNav.tsx / ErrorBoundary.tsx
├── tools/
│   └── web-migration-export.html      # Công cụ "XUẤT DỮ LIỆU TỪ WEB" (đọc IndexedDB gốc, không xóa dữ liệu nguồn)
├── tests/
│   └── rideReport.test.ts             # Bộ kiểm thử tự động Vitest (gồm dữ liệu thật BNC 2027 29MB)
├── android/                           # Capacitor 6 Android Native Project (compileSdk/targetSdk 34, minSdk 24)
│   └── app/src/main/java/com/sungroup/ridereportnotes/
│       ├── MainActivity.java          # Đăng ký 4 native plugins + xử lý OAuth PKCE deep link
│       ├── storage/
│       │   ├── RideDatabaseHelper.java  # SQLiteOpenHelper (WAL + FULL sync + FK + migrations + integrity_check)
│       │   ├── PhotoFileStore.java      # Lưu ảnh nội bộ App Storage + EXIF rotate + 2048px JPEG + StatFs check
│       │   └── ZipSecurityUtils.java    # Chống Path Traversal (Zip Slip), SHA-256, ghi file nguyên tử (atomic)
│       └── plugins/
│           ├── RideStoragePlugin.java   # Bridge SQLite & Ảnh (chạy trên background ExecutorService)
│           ├── RideMediaPlugin.java     # Quyền Camera on-demand, Camera, Android Photo Picker, Speech-to-Text
│           ├── RideBackupPlugin.java    # Backup ZIP v3, SAF Save/Open, Downloads, Share, Verify/Rollback Restore, Web Migration
│           └── RideDriveAuthPlugin.java # Mã hóa token bằng AndroidKeyStore AES-256-GCM + Play Services/PKCE + Streaming Drive
└── release/
    └── RideReportNotes-debug.apk      # File APK cài trực tiếp trên Android
```

### Nguyên tắc lưu trữ đã áp dụng
- **SQLite (`ride_report_notes.db`)**: Lưu toàn bộ dữ liệu nghiệp vụ (`reports`, `areas`, `findings`, `photos` metadata, `user_profile`, `app_settings`, `backup_history`, `schema_migrations`). Bật WAL mode, `PRAGMA synchronous = FULL`, `PRAGMA foreign_keys = ON`. **Không dùng LocalStorage cho dữ liệu nghiệp vụ.**
- **Android App-Specific Storage (`files/photos/`, `files/thumbs/`)**: Lưu ảnh gốc độ nét cao (tối ưu tối đa 2048px @ 88% JPEG + tự xoay EXIF cho Xiaomi 14 Ultra), ảnh đánh dấu (`_ann.jpg`) và ảnh thu nhỏ (`_thumb.jpg`) bằng cơ chế ghi nguyên tử (`.tmp` + `fsync` + `rename`).
- **Google Drive**: Giữ nguyên cấu trúc thư mục `Ride Inspection Notes/` (`Reports/`, `Photos/`, `Exports/`, `Backups/`). Tạo bản sao lưu mới có timestamp — **không tự động ghi đè hay xóa bản sao lưu cũ**. Token được mã hóa AES-256-GCM trong **AndroidKeyStore**, không nhúng Client Secret vào APK.

---

## 2. Các Lỗi Nghiêm Trọng Trong Bản Web Cũ Đã Phát Hiện & Sửa Triệt Để

1. **Lỗi ghi đè Finding ID giữa các báo cáo và sau khi xóa (CRITICAL):** Bản Web cũ dùng `F-${count + 1}` làm khóa chính toàn cục, khiến Báo cáo 2 tạo `F-001` ghi đè `F-001` của Báo cáo 1, hoặc xóa `F-001` làm finding tiếp theo ghi đè `F-002`. **Đã sửa:** Sinh ID duy nhất toàn cục trong `RideDatabaseHelper.generateNextFindingId` và `repository.ts`.
2. **Lỗi xuất Word (.doc) sai toàn bộ thống kê Type 1/2/3/Theo Dõi:** Bản Web cũ chỉ kiểm tra `P1/P2/P3`, bỏ qua `TYPE 1/2/3/THEO DÕI`. **Đã sửa:** Chuẩn hóa qua `normalizePriority()` hỗ trợ cả hai chuẩn.
3. **Lỗi Google Drive Sync làm hỏng `userProfile`:** Bản Web cũ bị che khuất biến cục bộ (`let a = g(i)` ghi đè `userProfile` bằng số nguyên `photosCount`). **Đã sửa:** Gửi đúng đối tượng `UserProfile`.
4. **Lỗi `Export Backup ZIP` trong Cài đặt chỉ sao lưu `reports[0]`:** Bỏ sót mọi báo cáo khác. **Đã sửa:** Sao lưu toàn bộ SQLite + tất cả báo cáo + tất cả ảnh đã phân loại & chưa phân loại + SHA-256 manifest.
5. **Lỗi tự động xóa báo cáo mẫu khi khởi động:** Đã gỡ bỏ đoạn code tự xóa `rep-bnc-sep-2026` khi mở app.
6. **Lỗi lưu OAuth token dạng văn bản thuần trong `localStorage` & Web OAuth popup bị chặn trên Android WebView:** **Đã sửa:** Chuyển sang Native Android OAuth (`Play Services AuthorizationClient` + `Chrome Custom Tabs PKCE`) và mã hóa token bằng `AndroidKeyStore AES-256-GCM`.
7. **Ảnh hiện trường bản Web cũ chỉ lưu trong RAM (`Map`) và mất khi đóng app:** **Đã sửa:** Lưu thẳng file ảnh thực trong Android App-Specific Storage + metadata trong SQLite.
8. **Lỗi không hiển thị ảnh chụp trên WebView Android (biểu tượng ảnh vỡ):** Bản APK đầu trả về đường dẫn filesystem thô `/data/user/0/...` trong `displayUrl` thay vì chuyển qua `Capacitor.convertFileSrc(...)`. **Đã sửa (commit `bf67479`):** Toàn bộ ảnh gốc & thumbnail tự động chuyển sang `https://localhost/_capacitor_file_/...` kèm `?v=updatedAt` chống cache ảnh cũ sau khi đánh dấu.
9. **Hoàn thiện tích hợp Android OAuth Client ID + Tự động làm mới phiên (Silent Refresh):** Gắn chính thức Android OAuth Client ID (`182926987961-p28rndtdo6lj51ihb100f14b8p3927tp.apps.googleusercontent.com`) + Reversed Client ID redirect URI trong `AndroidManifest.xml`, hỗ trợ cả Google Play Services (`AuthorizationClient`) và dự phòng Chrome Custom Tabs OAuth 2.0 PKCE (`S256` + `state` nonce), tự động làm mới access token khi hết hạn mà không bắt đăng nhập lại, loại bỏ hoàn toàn mọi `PATCH`/`DELETE` lên Google Drive (không bao giờ ghi đè/xóa dữ liệu Drive cũ), và bổ sung nút **Kiểm Tra Kết Nối Google Drive API & Quyền (Scopes)**.

---

## 3. Báo Cáo Kiểm Thử Thực Tế (Phân Loại Trung Thực)

> **Lưu ý môi trường:** Máy build Windows hiện có đầy đủ Node 24, JDK 17, Android SDK 34 (`build-tools 34.0.0`, `platform-tools`), đã build và ký APK thành công, chạy thành công toàn bộ **Vitest (6/6 PASS)** (gồm test dữ liệu thật BNC 2027, test hiển thị ảnh Android `convertFileSrc`, và test tách biệt OAuth Android/Web + kiểm tra 0 Client Secret + không ghi đè Drive) và **Gradle JUnit (5/5 PASS)**. Tuy nhiên **chưa có thiết bị Android vật lý (Xiaomi 14 Ultra) hoặc Android Emulator kết nối qua ADB** (`adb devices` trống), nên các kiểm thử cần phần cứng thật / đăng nhập Google trực tiếp trên điện thoại được ghi rõ là `NOT TESTED (cần thiết bị Android thật)`.

### A. Kiểm Thử Hệ Thống Chính (TEST 01 – TEST 32)

| Mã Test | Nội dung kiểm thử | Kết quả | Bằng chứng / Ghi chú thực tế |
|---|---|---|---|
| TEST 01 | Build APK thành công | **PASS** | `gradlew testDebugUnitTest assembleDebug` thành công (`8.98 MB`), `apksigner verify` PASS (v2, SHA-1 khớp `23:47:F5:...`). |
| TEST 02 | Cài đặt APK lên thiết bị | **NOT TESTED** | Cần điện thoại Android thật (Xiaomi 14 Ultra) kết nối ADB hoặc copy file cài trực tiếp. |
| TEST 03 | Mở ứng dụng không có Internet | **PASS (Static Audit) / NOT TESTED (Device)** | Kiểm tra `assets/public/*` trong APK: 100% JS/CSS/icon đóng gói cục bộ, 0 link CDN. Cần mở thử chế độ máy bay trên thiết bị thật. |
| TEST 04 | Tạo báo cáo Offline | **PASS** | Đã kiểm thử tự động trong `tests/rideReport.test.ts` (CRUD báo cáo offline). |
| TEST 05 | Tạo Finding Offline | **PASS** | Đã kiểm thử tự động trong `tests/rideReport.test.ts` + kiểm tra mã Finding duy nhất toàn cục. |
| TEST 06 | Chụp ảnh Finding (Native Camera) | **NOT TESTED** | Đã triển khai `RideMediaPlugin.capturePhotoToAppStorage` (EXIF + App Storage + SQLite). Cần test trên camera Xiaomi 14 Ultra. |
| TEST 07 | Cấp quyền Camera | **NOT TESTED** | Đã xác minh `aapt2 dump permissions` chỉ xin `CAMERA` runtime; cần kiểm chứng popup trên máy thật. |
| TEST 08 | Từ chối quyền Camera | **NOT TESTED** | Đã triển khai `PermissionDialog` (không crash, hiện giải thích + Thử lại / Mở Cài đặt). Cần test thực tế. |
| TEST 09 | Chọn ảnh từ thư viện (Photo Picker) | **NOT TESTED** | Đã triển khai `MediaStore.ACTION_PICK_IMAGES` (API 33+, không cần quyền thư viện). Cần test trên máy thật. |
| TEST 10 | Lưu dữ liệu SQLite | **PASS (Logic/Build) / NOT TESTED (Runtime Device)** | `RideDatabaseHelper.java` biên dịch sạch, WAL + FK + transaction + migrations; cần test ghi/đọc trên thiết bị Android thật. |
| TEST 11 | Đóng và mở lại ứng dụng | **NOT TESTED** | Cần kiểm chứng trên thiết bị Android thật. |
| TEST 12 | Khởi động lại thiết bị | **NOT TESTED** | Đã bật `PRAGMA synchronous = FULL` + `fsync` file ảnh; cần test reboot thiết bị thật. |
| TEST 13 | Chỉnh sửa báo cáo / Finding cũ | **PASS** | Đã kiểm thử cập nhật trạng thái Open/Closed và quản lý Finding/Area. |
| TEST 14 | Xuất báo cáo Excel & Word | **PASS** | Đã test sinh workbook Excel 19 sheets chuẩn Sun Group trên dữ liệu thật `BNC_Inspection2027` (74 findings, 17 areas). |
| TEST 15 | Sao lưu ZIP | **PASS** | Tạo thành công ZIP v3 gồm `data.json`, ảnh đã & chưa phân loại, `manifest.json` + SHA-256. |
| TEST 16 | Khôi phục ZIP | **PASS** | Xóa sạch DB rồi khôi phục lại toàn vẹn báo cáo, Finding, ảnh đã phân loại & chưa phân loại + thời gian chụp. |
| TEST 17 | Đăng nhập Google Drive (OAuth) | **PASS (Config/Security Audit) / NOT TESTED (Live Device)** | Đã tích hợp Android OAuth Client ID (`182926987961-p28rnd...`), giữ nguyên Web Client ID (`182926987961-a4md0...`), 0 Client Secret, mã hóa AES-256-GCM + silent refresh. Cần test đăng nhập thực tế trên điện thoại thật. |
| TEST 18 | Sao lưu Google Drive | **PASS (Static Non-Overwrite Audit) / NOT TESTED (Live Device)** | Đã triển khai streaming resumable upload (`POST` thuần, không ghi đè/xóa file Drive) + xác minh fileId/size + tự retry 401. Cần test thực tế trên thiết bị thật. |
| TEST 19 | Khôi phục Google Drive | **NOT TESTED (Live Device)** | Đã triển khai tải về staging + kiểm tra SHA-256/SQLite + hộp thoại xác nhận + safety backup rollback. Cần test thực tế trên thiết bị thật. |
| TEST 20 | Mất Internet khi sao lưu | **NOT TESTED** | Đã chặn trước qua `@capacitor/network` và bắt lỗi `HttpURLConnection`, giữ nguyên DB local & ghi log FAILED. Cần test cắt mạng thật. |
| TEST 21 | Cập nhật APK không mất dữ liệu | **NOT TESTED** | Đã cố định `applicationId = com.sungroup.ridereportnotes` + `schema_migrations`; cần test cài bản `versionCode` cao hơn cùng khóa ký. |
| TEST 22 | Kiểm tra toàn bộ hình ảnh sau migration | **PASS** | Đã kiểm thử trích xuất ảnh thật từ `Backup_All_Data_BNC_Inspection2027.json` (>50 ảnh) thành công. |
| TEST 23 | Kiểm tra chống trùng dữ liệu | **PASS** | Nhập file `BNC_Inspection2027.json` lần 2 chế độ MERGE: bỏ qua đúng 1 báo cáo & 74 findings trùng (0 bản ghi trùng). |
| TEST 24 | Kiểm tra database khi đóng đột ngột | **NOT TESTED** | Đã cấu hình WAL + `FULL` sync + atomic `.tmp` rename; cần test force-stop trên Android thật. |
| TEST 25 | Kiểm tra khi bộ nhớ điện thoại gần đầy | **NOT TESTED** | Đã triển khai `StatFs` guard trong `PhotoFileStore` (chặn ghi khi < 30MB, cảnh báo khi < 150MB). Cần test giả lập đầy bộ nhớ. |
| TEST 26 | Người dùng từ chối cấp quyền | **NOT TESTED** | Đã xử lý an toàn không crash qua `PermissionDialog`. Cần xác nhận trên thiết bị thật. |
| TEST 27 | Thu hồi quyền trong Android Settings | **NOT TESTED** | Kiểm tra `ContextCompat.checkSelfPermission` mỗi lần nhấn chụp; cần xác nhận trên thiết bị thật. |
| TEST 28 | Người dùng hủy thao tác chọn file/ảnh | **NOT TESTED** | Đã xử lý `RESULT_CANCELED` trả về `{ cancelled: true }` không báo lỗi. Cần xác nhận trên thiết bị thật. |
| TEST 29 | Khôi phục từ backup bị hỏng / độc hại | **PASS** | Đã test tự động cả **ZIP Path Traversal (`../escape.txt`)** lẫn **chỉnh sửa 1 byte làm sai SHA-256** (Vitest + JUnit): từ chối an toàn, dữ liệu đang có nguyên vẹn 100%. |
| TEST 30 | Dashboard & thống kê sau migration | **PASS** | Xác minh trên dữ liệu thật BNC 2027: đủ 1 báo cáo, 17 khu vực, 74 findings, tổng Type 1+2+3+Theo dõi = 74. |
| TEST 31 | Hoạt động với nhiều báo cáo & hình ảnh | **PASS** | Migration + xuất Excel 19 sheets với 74 findings và 29MB JSON hoàn tất trong 753ms trong Vitest. |
| TEST 32 | Không regression chức năng hiện có | **PASS (Build/Unit) / NOT TESTED (UI Device)** | Toàn bộ màn hình Dashboard, Reports, Areas, Findings, Annotator, Preview, Excel/Word/ZIP, VI/EN, Settings đều được tái dựng đầy đủ và biên dịch sạch. |

### B. Kiểm Thử Tính Năng "CHỤP NHANH - PHÂN LOẠI SAU"

| # | Kịch bản | Kết quả | Ghi chú |
|---|---|---|---|
| 1 | Chụp nhanh Offline (không cần chọn báo cáo/khu vực/Finding) | **PASS (Storage/Flow) / NOT TESTED (Camera HW)** | `savePhotoFromDataUrl` & `RideMediaPlugin` lưu thẳng `status = 'UNCLASSIFIED'`. |
| 2 | Chụp liên tục nhiều ảnh | **PASS (Logic) / NOT TESTED (Camera HW)** | `QuickCaptureModal` có nút "📷 CHỤP TIẾP NGAY" + đếm số ảnh + dải thumbnail phiên chụp. |
| 3 | Đóng ứng dụng không mất ảnh | **NOT TESTED** | Lưu trực tiếp vào SQLite + `files/photos/`; cần xác minh trên máy thật. |
| 4 | Khởi động lại điện thoại không mất ảnh | **NOT TESTED** | Cần xác minh trên máy thật. |
| 5 | Thêm ảnh vào báo cáo | **PASS** | Đã kiểm thử `classifyUnclassifiedPhotos` gắn ảnh vào Finding mới. |
| 6 | Thêm nhiều ảnh vào một Finding | **PASS** | Đã kiểm thử chọn 2 ảnh cùng lúc -> Finding có đủ 2 ảnh, còn lại 1 ảnh chưa phân loại. |
| 7 | Phân loại từ thư mục "Ảnh chưa phân loại" | **PASS (Logic/UI Build)** | `UnclassifiedPhotosScreen` hỗ trợ chọn 1/nhiều ảnh -> chọn/tạo báo cáo -> khu vực -> Finding mới/cũ. |
| 8 | Phân loại từ trong báo cáo ("Thêm từ ảnh chưa phân loại") | **PASS (Logic/UI Build)** | Đã tích hợp nút "Thêm từ ảnh chưa phân loại" trong `AreaList`, `FindingList` và `FindingForm`. |
| 9 | Không mất ảnh khi phân loại thất bại | **PASS** | Đã test truyền `reportId` không tồn tại -> transaction lỗi, toàn bộ 3 ảnh vẫn giữ nguyên `UNCLASSIFIED`. |
| 10 | Backup và Restore ảnh chưa phân loại | **PASS** | Đã test ZIP Backup & Restore: khôi phục đầy đủ ảnh `UNCLASSIFIED`, thời gian chụp gốc, và ảnh `CLASSIFIED` + liên kết Finding. |

---

## 4. Hướng Dẫn Cài Đặt APK Lên Điện Thoại (Xiaomi 14 Ultra / Android 14-15)

1. Copy file `android-app/release/RideReportNotes-debug.apk` vào bộ nhớ điện thoại (qua cáp USB, Zalo/Teams hoặc Google Drive).
2. Trên điện thoại **Xiaomi 14 Ultra (HyperOS)**:
   - Mở trình quản lý tệp (**File Manager**), chạm vào file `RideReportNotes-debug.apk`.
   - Nếu hệ thống hỏi, bật **"Cho phép cài đặt từ nguồn này"** cho File Manager.
   - Nhấn **Cài đặt (Install)**.
3. **Cách cài qua máy tính (ADB):**
   ```powershell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" install -r "F:\Apps\ride-report-notes-main\android-app\release\RideReportNotes-debug.apk"
   ```
4. Mở ứng dụng **Ride Report Notes** (logo S.H.E Technical Department). Thử bật **Chế độ máy bay** để xác nhận app hoạt động 100% Offline!

---

## 5. Hướng Dẫn Cập Nhật APK Lâu Dài & Quản Lý Khóa Ký (Không Mất Dữ Liệu)

> **QUAN TRỌNG:** Android CHỈ cho phép cài đè cập nhật (giữ nguyên toàn bộ SQLite & ảnh trong bộ nhớ ứng dụng) khi:
> 1. **`applicationId` giống hệt nhau:** `com.sungroup.ridereportnotes`
> 2. **`versionCode` bản mới > bản cũ** (hiện tại là `20100`)
> 3. **Ký bằng CÙNG MỘT KHÓA KÝ (Keystore)!** *(Không thể cài đè Release APK lên Debug APK trực tiếp — phải sao lưu ZIP trước khi chuyển từ Debug sang Release lần đầu!)*

### Quy trình tạo Release APK chính thức:
1. Tạo 1 khóa ký lâu dài duy nhất (cất ở kho bảo mật công ty, **TUYỆT ĐỐI KHÔNG đưa lên GitHub**):
   ```powershell
   keytool -genkeypair -v -keystore ride-report-release.jks -alias ridereport -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Sao chép `android-app/android/keystore.properties.example` thành `android-app/android/keystore.properties` (đã nằm trong `.gitignore`) và điền thông tin khóa.
3. Trước khi chuyển từ bản Debug sang bản Release lần đầu: vào **Cài Đặt → SAO LƯU TOÀN BỘ (ZIP)** để lưu file `.zip` ra Downloads.
4. Build Release APK:
   ```powershell
   cd F:\Apps\ride-report-notes-main\android-app
   npm run build
   npx cap sync android
   cd android
   .\gradlew.bat assembleRelease
   ```
5. Từ các phiên bản Release về sau, chỉ cần tăng `versionCode` + `versionName` trong `android/app/build.gradle` và ký bằng cùng `ride-report-release.jks` → cài đè trực tiếp **không mất dữ liệu**.

---

## 6. Cấu Hình Google OAuth & Hướng Dẫn Kiểm Tra Google Cloud Console

Bản APK và Web App dùng **2 OAuth Client ID độc lập trong cùng Google Cloud Project** (tuyệt đối không nhúng Client Secret):

| Nền tảng | OAuth Client ID | Cơ chế xác thực | Lưu trữ phiên |
|---|---|---|---|
| **Android APK (Debug)** | `182926987961-p28rndtdo6lj51ihb100f14b8p3927tp.apps.googleusercontent.com` | Google Play Services (`AuthorizationClient`) + dự phòng Custom Tabs PKCE (`S256`) | **AndroidKeyStore AES-256-GCM** + tự động silent refresh |
| **Web App / PWA (giữ nguyên)** | `182926987961-a4md0olp6mi0ulmttse4uhnhop4sikq9.apps.googleusercontent.com` | Google Identity Services (`accounts.google.com/gsi/client`) | Tách biệt hoàn toàn; bản Web gốc trên nhánh `main` không thay đổi |

### Checklist Google Cloud Console cần đảm bảo:
1. **Google Drive API đã bật (Enabled):** Google Cloud Console → **APIs & Services → Library** → tìm **Google Drive API** → đảm bảo trạng thái là **Enabled**.
2. **OAuth Consent Screen (Audience):** Nếu ứng dụng đang ở trạng thái **Testing**, cần thêm địa chỉ Gmail của thanh tra viên vào **Audience → Test users**.
3. **Scopes tối thiểu đã khai báo:** `drive.file`, `userinfo.profile`, `userinfo.email` (KHÔNG yêu cầu quyền truy cập toàn bộ Google Drive).
4. **(Tùy chọn) Nếu muốn dùng nút Đăng nhập dự phòng OAuth PKCE qua Trình duyệt:** Mở Android OAuth Client ID trong Google Cloud Console → bật **Enable custom URI scheme** (redirect URI đã khớp sẵn: `com.googleusercontent.apps.182926987961-p28rndtdo6lj51ihb100f14b8p3927tp:/oauth2redirect`).
5. **Khi chuyển sang APK Release sau này (SHA-1 Release sẽ KHÁC SHA-1 Debug!):**
   Sau khi tạo file `ride-report-release.jks`, chạy lệnh sau để lấy **Release SHA-1** rồi tạo thêm 1 Android OAuth Client ID thứ hai trong Google Cloud Console (cùng Package `com.sungroup.ridereportnotes`):
   ```powershell
   keytool -list -v -keystore ride-report-release.jks -alias ridereport | Select-String "SHA1:"
   ```
   *(Hoặc cài Release APK rồi xem trực tiếp tại **Cài Đặt → Google Drive → Chi tiết → APK SHA-1**).*

---

## 7. Hướng Dẫn Sao Lưu, Khôi Phục & Di Chuyển Dữ Liệu Từ Web Sang Android

### A. Chuyển dữ liệu từ Web App/PWA cũ sang Android APK (100% an toàn)
- **Cách 1 (Đã có file Backup từ Web App):** Copy file `Backup_All_Data_*.json` hoặc `*_Backup.zip` (ví dụ `lưu trữ data ngoại lệ/Backup_All_Data_BNC_Inspection2027.json`) vào điện thoại → Mở **Ride Report Notes APK → Cài Đặt → NHẬP DỮ LIỆU TỪ WEB VÀO ANDROID** → Chọn file → Chọn **Gộp Dữ Liệu (An toàn)** → Xác nhận → Xem Báo cáo Migration.
- **Cách 2 (Dữ liệu đang nằm trong trình duyệt Web chưa xuất):** Mở file `android-app/tools/web-migration-export.html` cùng nguồn Web để xuất file `RideReport_WebMigration_*.json` (không xóa dữ liệu nguồn), rồi nhập vào APK như Cách 1.

### B. Chuyển dữ liệu sang điện thoại Android khác
1. Trên máy cũ: **Cài Đặt → SAO LƯU TOÀN BỘ (ZIP)** → Lưu ra `Downloads` / `Chọn Thư Mục` / `Chia Sẻ` (hoặc nhấn **SAO LƯU LÊN GOOGLE DRIVE**).
2. Trên máy mới: Cài APK → **Cài Đặt → KHÔI PHỤC TỪ FILE ZIP** (hoặc **KHÔI PHỤC TỪ GOOGLE DRIVE**) → App tự động kiểm tra SHA-256 & SQLite → Xem bảng tóm tắt → Xác nhận khôi phục.

---

## 8. Danh Sách Hạn Chế Chưa Giải Quyết & Bước Tiếp Theo

1. **Chưa chạy kiểm thử tương tác trên thiết bị vật lý (Xiaomi 14 Ultra):** Do môi trường hiện tại không kết nối điện thoại/emulator qua ADB, các test phần cứng & Google Drive trực tiếp (TEST 02, 06–09, 11–12, 17–21, 24–28) cần được xác nhận trực tiếp trên điện thoại sau khi cài bản `RideReportNotes-debug.apk` mới nhất.
2. **Bản APK hiện tại là `debug` APK (SHA-1 Debug):** Đã khớp chính xác với Android OAuth Client ID bạn vừa tạo (`23:47:F5:...`). Khi chuyển sang **Release APK** trong tương lai, cần lấy SHA-1 của `ride-report-release.jks` và đăng ký bổ sung Android OAuth Client cho bản Release.
3. **Quyền `window.print()` trong WebView:** Tính năng in/xuất PDF dùng `window.print()`; trên một số ROM Android cần dịch vụ In mặc định (Default Print Service), trong khi Xuất Excel `.xlsx` và Xuất Word `.doc` hoạt động độc lập 100% qua SAF / Downloads / Share.

---

## 9. Lệnh Build & Tiếp Tục Phiên Làm Việc Sau

```powershell
# Chạy kiểm thử tự động TypeScript/Vitest (4 suites gồm dữ liệu thật BNC 2027)
cd F:\Apps\ride-report-notes-main\android-app
npm test

# Build giao diện Offline & đồng bộ sang Capacitor Android
npm run build
npx cap sync android

# Chạy kiểm thử JUnit Java & build lại Debug APK
cd F:\Apps\ride-report-notes-main\android-app\android
.\gradlew.bat testDebugUnitTest assembleDebug

# Copy APK bàn giao
Copy-Item "app\build\outputs\apk\debug\app-debug.apk" "..\release\RideReportNotes-debug.apk" -Force
```

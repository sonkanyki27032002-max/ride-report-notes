# 🛡️ RIDE REPORT NOTES v2.2.1 — BÁO CÁO KHẮC PHỤC GOOGLE SIGN-IN, BẢO VỆ DỮ LIỆU PC & ĐA NỀN TẢNG

**Ngày bàn giao:** 2026-12-23  
**Workspace thực tế:** `E:\app\report and run\android-app` *(Nhánh `ux-redesign-v2.2`, checkpoint an toàn: tag `checkpoint-pre-v2.3-auth-data`)*  
**Phiên bản mới:** `2.2.1` (`versionCode: 20201`, giữ nguyên Application ID `com.sungroup.ridereportnotes`)  
**Web Build:** `E:\app\report and run\android-app\dist\` *(đang chạy local preview tại `http://localhost:4173/`)*  
**Android APK thử nghiệm:** `E:\app\report and run\android-app\release\RideReportNotes-v2.2.1-debug.apk` (**8.48 MB** / `8,890,819 bytes`)  
**APK SHA-256:** `A652844A6EC9090BEFEC21EF6C85E73624132FAEE278A97539C2B7260ABAA6F8`  
**APK Signature Scheme v2:** VERIFIED (`apksigner verify` PASS)  
**Debug Signing SHA-1 thực tế của APK v2.2.1:** `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6`

---

## 1. Báo Cáo Nguyên Nhân Gốc Rễ Lỗi Google Sign-In (Desktop Web & Android APK)

> [!IMPORTANT]
> Không thay đổi Google Cloud Project, giữ nguyên 2 OAuth Client ID gốc, **0 Client Secret** trong frontend/APK, và **chưa tuyên bố hoàn tất đăng nhập thực tế** cho tới khi bạn chạy bước xác nhận Google Cloud Console bên dưới và đăng nhập thử bằng tài khoản Google của mình.

### A. Tại sao Google Sign-In lỗi trên Desktop Web & Safari iOS?
1. **Thiếu Authorized JavaScript Origins (`Error 400: origin_mismatch` / `redirect_uri_mismatch`):**
   - Web Client ID `182926987961-a4md0olp6mi0ulmttse4uhnhop4sikq9.apps.googleusercontent.com` trước đây đăng ký cho domain GitHub Pages (hoặc `http://localhost:5173`), **chưa đăng ký `http://localhost:4173`**!
   - Ngoài ra, Google OAuth **từ chối tuyệt đối địa chỉ IP** (`http://127.0.0.1:4173` hoặc `http://192.168.1.22:4173`) — bắt buộc phải mở qua `http://localhost:4173` hoặc domain HTTPS.
2. **Mất User Gesture gây chặn Popup trên Chrome/Edge & Safari iOS:**
   - Bản v2.2.0 cũ không preload `<script src="https://accounts.google.com/gsi/client">` trong `index.html`, và trong `signInGoogleDrive()` lại chạy 2 lệnh `await` (`await isDeviceOnline()` + `await loadGoogleIdentityServicesOnWeb()`) **trước** khi gọi `client.requestAccessToken()`. Trình duyệt (đặc biệt Safari iOS) hủy trạng thái kích hoạt người dùng sau `await` nên chặn popup OAuth.
3. **Nuốt mã lỗi `popup_failed_to_open` & mất phiên ngay khi bấm F5:**
   - `error_callback` cũ chỉ đọc `err?.message` (GIS không trả `.message`, chỉ trả `err.type = 'popup_failed_to_open' | 'popup_closed'`) nên báo nhầm là người dùng tự hủy. Token lưu hoàn toàn trong RAM (`webMemorySession`) khiến F5 bị đăng xuất ngay.
4. **Đã khắc phục trong mã nguồn v2.2.1 (`index.html`, `googleDriveService.ts`, `SettingsScreen.tsx`):**
   - Preload sẵn `https://accounts.google.com/gsi/client` trong `index.html` + `preloadWebGoogleIdentityServices()`.
   - Gọi `requestAccessToken({ prompt: 'select_account' })` **đồng bộ ngay trong sự kiện click** (0 `await` phía trước khi GIS đã sẵn sàng) → tương thích Popup trên Desktop Chrome/Edge/Firefox và Safari iOS.
   - Phát hiện tức thì địa chỉ IP (`127.0.0.1` / `192.168.*`) hoặc `file://`, hiển thị cảnh báo kèm nút **Sao chép Origin hiện tại**.
   - Giải mã chính xác `popup_failed_to_open`, `popup_closed`, `access_denied`; lưu phiên ngắn hạn theo tab (`sessionStorage`) có kiểm tra `expiresAt` (không lưu token vào `localStorage`, tự xóa khi đóng tab).

### B. Tại sao Google Sign-In lỗi trên Android APK v2.2.0/v2.2.1?
1. **Nguyên nhân chính — Sai lệch chứng chỉ ký Debug SHA-1 (`ApiException: 10 - DEVELOPER_ERROR`):**
   - Bản v2.1.0 cũ (build trên máy trước) ký bằng Debug Keystore có SHA-1: `23:47:F5:F7:1C:E1:C0:F2:0A:A0:6B:7D:18:B8:B3:F2:22:CE:DF:7B` (khớp với Android Client ID `182926987961-p28rndtdo6lj51ihb100f14b8p3927tp`).
   - Bản v2.2.0 & v2.2.1 (build trên máy hiện tại) ký bằng `C:\Users\lienq\.android\debug.keystore` có **SHA-1: `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6`**.
   - Google Play Services `AuthorizationClient` xác thực bằng cặp `(Package Name, SHA-1 thực tế của APK)` trên máy chủ Google → do SHA-1 mới chưa có trong Google Cloud Console nên Google trả lỗi **Code 10 (`DEVELOPER_ERROR`)**.
2. **Lỗi kẹt UI khi đóng Chrome Custom Tabs (OAuth PKCE fallback):**
   - Trong `RideDriveAuthPlugin.java` cũ, nếu người dùng bấm Back đóng trình duyệt PKCE (hoặc gặp lỗi trên trang Google không redirect về app), `pendingPkceCall` không bao giờ reject làm nút quay vòng mãi.
   - **Đã sửa trong v2.2.1:** Bổ sung `handleOnResume()` tự động hủy `pendingPkceCall` sau 1.5s nếu quay lại app không kèm redirect URI, đồng thời dọn sạch `playAuthLauncher`/`executor` trong `handleOnDestroy()`, và hiển thị cảnh báo SHA-1 kèm nút **Sao chép SHA-1 thực tế** ngay trong thẻ Google Drive.

---

## 2. Danh Sách Thao Tác Cần Làm Trên Google Cloud Console (Bắt Buộc Để Đăng Nhập Thực Tế)

Mở [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials) của **dự án hiện tại** (KHÔNG tạo project mới):

### A. Cho Desktop Web & iOS Web
1. Mở **OAuth 2.0 Client ID (Web application)**: `182926987961-a4md0olp6mi0ulmttse4uhnhop4sikq9.apps.googleusercontent.com`.
2. Tại mục **Authorized JavaScript origins**, đảm bảo đã thêm đầy đủ các origin bạn dùng (không có dấu `/` cuối):
   - `http://localhost:4173` *(để test bản local preview hiện tại)*
   - `http://localhost:5173` *(nếu chạy `npm run dev`)*
   - Origin production HTTPS của bạn (ví dụ `https://<username>.github.io`)
3. Nhấn **Save** (đợi 2–5 phút để Google cập nhật). Khi kiểm tra trên máy tính, luôn mở **`http://localhost:4173/`** (KHÔNG dùng `http://127.0.0.1:4173/`).

### B. Cho Android APK v2.2.1 (Debug trên máy hiện tại)
1. Trong cùng dự án Google Cloud → **Create Credentials → OAuth client ID → Application type: Android** *(giữ nguyên Client ID cũ của SHA-1 `23:47:F5:...` để không hỏng máy cũ)*:
   - **Package name:** `com.sungroup.ridereportnotes`
   - **SHA-1 certificate fingerprint:** `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6`
2. Kiểm tra **APIs & Services → Library → Google Drive API** đang ở trạng thái **Enabled**.
3. Kiểm tra **OAuth consent screen → Audience**: nếu app đang ở chế độ **Testing**, đảm bảo tài khoản Gmail bạn dùng đăng nhập đã có trong danh sách **Test users**.

---

## 3. Báo Cáo Kiểm Tra Dữ Liệu & Nguyên Nhân Mất Dữ Liệu Trên PC

### Phát hiện quan trọng khi đối chiếu bản Web gốc (`main`) vs v2.2.0
1. **Lệch tên IndexedDB giữa bản Web gốc và bản mới:**
   - Bản Web gốc (`assets/index-B5br-trA.js`) lưu dữ liệu trong IndexedDB tên **`SunGroupRideReportDB`** (các bản HTML rời dùng `RideReportNotes_android` / `RideReportNotes_ios`).
   - Bản `android-app` v2.1–v2.2.0 mở IndexedDB tên **`RideReportNotesFallbackDB`** → khi mở cùng trình duyệt, dữ liệu cũ trong `SunGroupRideReportDB` **không bị xóa nhưng không hiển thị**, khiến người dùng tưởng mất dữ liệu!
   - **Đã khắc phục an toàn (`legacyRecoveryService.ts`):** Tự động quét **CHỈ ĐỌC (Read-Only)** các DB cũ (`SunGroupRideReportDB`, `RideReportNotes_android`, `RideReportNotes_ios`). Nếu phát hiện dữ liệu cũ: hiển thị banner + thẻ phục hồi trong **Cài Đặt → Bộ Nhớ & Di Chuyển** cho phép **Xuất JSON Dự Phòng ra ổ cứng** và **Khôi Phục An Toàn (MERGE)** (tuyệt đối không tự động ghi đè, không xóa DB cũ).
2. **File dữ liệu backup sẵn có trên đĩa cứng (còn nguyên vẹn 100%):**
   - `E:\app\report and run\lưu trữ data ngoại lệ\Backup_All_Data_BNC_Inspection2027.json` (29.0 MB)
   - `E:\app\report and run\lưu trữ data ngoại lệ\BNC_Inspection2027_V1_6037_Backup.zip` (49.9 MB)
   - `E:\app\report and run\lưu trữ data ngoại lệ\BNC_Inspection2027_V1_6037.xlsx` (28.1 MB)
   - `E:\app\report and run\lưu trữ data ngoại lệ\Kiểm_tra_an_toàn_game_ride_BNC_V1.xlsx` (5.0 MB)
3. **Bảo vệ chống mất dữ liệu mới triển khai trên PC (`pcBackupService.ts` & `draftService.ts`):**
   - **Local PC Hard Drive Backup (File System Access API):** Chọn thư mục thật trên ổ cứng (ví dụ `D:\RideReportBackups`), lưu bản sao **ZIP v3 có timestamp** (`RideReport_PC_Backup_YYYYMMDD_HHMMSS.zip`, không bao giờ ghi đè bản cũ), hỗ trợ **Tự động sao lưu sau mỗi lần lưu báo cáo/finding**, liệt kê các phiên bản ngay trong thư mục PC và **Xem trước (SHA-256) trước khi Restore**. Trình duyệt không hỗ trợ (Firefox / Safari / iOS) tự chuyển sang nút **Tải Bản Sao Lưu ZIP Có Timestamp**.
   - **Auto-Save Bản Nháp & Cảnh báo rời trang (`FindingForm.tsx`):** Tự động lưu nháp sau 800ms khi nhập liệu (có kiểm tra đọc ngược — tuyệt đối không báo "Đã lưu" nếu ghi lỗi!), hiển thị trạng thái thực tế `"Đã tự lưu nháp lúc HH:MM:SS"`, cảnh báo `beforeunload` khi đóng tab/F5 nếu chưa lưu chính thức, và cho phép **Khôi Phục Bản Nháp** ngay khi mở lại.

---

## 4. Kiến Trúc Đa Nền Tảng (Feature Detection — 1 Codebase Dùng Chung)

| Tính năng | Desktop Web (Windows / macOS) | Android APK (Capacitor Native) | iOS Safari Web (iPhone / iPad) |
|---|---|---|---|
| **Nhận diện (`capabilities.ts`)** | `desktop-web` (`supportsCameraCapture = false`) | `android-native` (SQLite + Native Plugins) | `ios-web` (Feature detection, 0 Android plugin) |
| **Chụp ảnh / Tải ảnh** | **Ẩn hoàn toàn nút Camera**; chỉ hiển thị **Tải Ảnh Từ Máy** (chọn nhiều + **Kéo thả Drag & Drop** + xem trước + xóa trước khi lưu) | Camera Native (EXIF + App Storage) + Android Photo Picker | Camera HTML (`capture="environment"`) + chọn nhiều ảnh từ Photos + chống auto-zoom 16px |
| **Sao lưu cục bộ** | **Local PC Hard Drive Backup** (chọn thư mục ổ cứng qua File System Access API + Auto-Backup + Versioning) hoặc fallback ZIP | SQLite + App Storage + SAF / Downloads / Share ZIP v3 | Tải ZIP v3 có timestamp lưu vào Tệp / iCloud Drive |
| **Google Sign-In & Drive** | GIS preload + gọi đồng bộ chống chặn popup + kiểm tra Origin + `sessionStorage` | Play Services + PKCE Custom Tabs (đã sửa `handleOnResume`) + AndroidKeyStore AES-256-GCM | GIS đồng bộ tương thích Safari iOS + Drive Backup/Restore |
| **Giao diện Sáng / Tối** | Light / Dark / System + Collapsible Sidebar + Data Table + Form 2 cột | Light / Dark / System + StatusBar/NavBar native sync + LIFO Back button | Light / Dark / System + Safe Area + BottomNav cảm ứng |

````carousel
![Desktop Web v2.2.1 — Local PC Backup & Google Drive (Không nút Camera)](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\v221_desktop_pc_backup_and_drive.png)
<!-- slide -->
![Desktop Web v2.2.1 — FindingForm Drag-and-Drop + Auto-Save Draft Live](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\v221_desktop_finding_autosave.png)
<!-- slide -->
![iOS Safari Web v2.2.1 — Camera + ZIP Fallback + Safe Responsive](C:\Users\lienq\.gemini\antigravity\brain\1027b2bb-f543-4a6b-a0c8-074dd7f3564c\screenshots\v221_ios_web_backup_settings.png)
````

---

## 5. Báo Cáo Kiểm Thử Từng Nền Tảng (PASS / FAIL / BLOCKED)

| Nền tảng | Hạng mục kiểm thử | Trạng thái | Ghi chú thực tế |
|---|---|---|---|
| **Data Integrity & Automated Tests** | Vitest **10/10** (`tests/rideReport.test.ts`): CRUD, BNC 2027 29MB Migration, V3 Backup/Restore + MERGE dedupe + REPLACE clear UNCLASSIFIED, Platform capabilities, Auto-Save Draft round-trip, Legacy `SunGroupRideReportDB` read-only scan & safe MERGE recovery, OAuth static security audit | **PASS** | Chạy thực tế: 10 passed (10) trong 2.09s. |
| **Desktop Web (`http://localhost:4173/`)** | Ẩn 100% nút Camera trên Dashboard/Sidebar/FindingForm/Unclassified, hiển thị Upload + Drag & Drop, Auto-Save Draft hiển thị `"Đã tự lưu nháp lúc ..."`, thẻ Local PC Hard Drive Backup (`showDirectoryPicker`), GIS script preload, Light/Dark/System, 0 lỗi console/runtime | **PASS** | Xác minh trực tiếp qua Chromium Edge Headless CDP + kiểm tra ảnh chụp màn hình. |
| **Desktop Web — Google Sign-In Live** | Đăng nhập thực tế bằng tài khoản Google cá nhân & Upload/Restore Drive trực tiếp | **BLOCKED** | Cần bạn thêm `http://localhost:4173` vào Authorized JavaScript origins trong Google Cloud Console và đăng nhập trực tiếp bằng tài khoản Google của bạn. |
| **Desktop Web — Ghi file vào thư mục PC thật** | Thao tác bấm hộp thoại OS chọn thư mục ổ cứng (`showDirectoryPicker`) & kiểm tra file ZIP trên ổ đĩa | **BLOCKED (Cần thao tác tương tác người dùng)** | Hộp thoại chọn thư mục hệ điều hành yêu cầu người dùng bấm chọn thực tế trên trình duyệt Edge/Chrome tại `http://localhost:4173/`. |
| **iOS Web (Simulated iPhone 14 Pro Safari)** | Nhận diện `iOS Safari Web`, hiển thị Camera hero & BottomNav, ẩn File System Access API và hiển thị nút tải ZIP có timestamp, 0 tràn ngang (`scrollWidth <= 390`), 0 lỗi console | **PASS (Emulated)** / **BLOCKED (Real iPhone)** | Đã xác minh trên giả lập iPhone Safari UA + touch; cần xác nhận Camera/Google Sign-In trên iPhone thật qua HTTPS. |
| **Android APK v2.2.1** | Capacitor sync, Gradle `testDebugUnitTest assembleDebug`, `apksigner verify` v2 (`RideReportNotes-v2.2.1-debug.apk`, 8.48 MB) | **PASS** | `BUILD SUCCESSFUL in 12s`, APK Signature Scheme v2 verified. |
| **Android APK — Thiết bị thật & Google Sign-In Live** | Cài đặt APK, Camera, Gallery, Offline, Google Sign-In Play Services/PKCE, Backup/Restore Google Drive, cập nhật APK | **BLOCKED** | Chưa kết nối thiết bị Android/emulator qua ADB và cần đăng ký SHA-1 `8A:F8:D3:...` trên Google Cloud Console trước khi test đăng nhập Drive. |

---

## 6. Hướng Dẫn Sử Dụng Nhanh & Nâng Cấp An Toàn

### A. Sử dụng Local PC Backup trên Máy Tính (`http://localhost:4173/`)
1. Mở **Chrome** hoặc **Microsoft Edge** tại `http://localhost:4173/` (KHÔNG mở `127.0.0.1`).
2. Vào **Cài Đặt → Google Drive & Backup → Sao Lưu Ổ Cứng Máy Tính (Local PC Backup)**.
3. Nhấn **Chọn Thư Mục PC** → chọn 1 thư mục cố định ngoài ổ C (khuyên dùng `D:\RideReportBackups` hoặc thư mục đồng bộ OneDrive).
4. Bật dấu tích **Tự động tạo bản backup mới vào thư mục khi lưu báo cáo / finding** và nhấn **Lưu Backup Vào Ổ Cứng Ngay** để tạo phiên bản đầu tiên.
5. Nếu bạn có dữ liệu bản Web cũ trên cùng trình duyệt, vào **Cài Đặt → Bộ Nhớ & Di Chuyển** để xem hộp **Phục Hồi Dữ Liệu Bản Web Cũ (`SunGroupRideReportDB`)** → bấm **Xuất JSON Dự Phòng** rồi bấm **Khôi Phục An Toàn (MERGE)**.

### B. Nâng Cấp Android APK An Toàn (Không Mất Dữ Liệu)
1. **Bước bắt buộc khi đổi máy build Debug (khác SHA-1 `23:47:F5:...` vs `8A:F8:D3:...`):**
   - Trên app v2.1.0 cũ đang cài trên điện thoại: vào **Cài Đặt → SAO LƯU TOÀN BỘ (ZIP)** → lưu file ZIP ra `Downloads` (và/hoặc sao lưu Google Drive).
   - Gỡ bản Debug cũ, cài file [RideReportNotes-v2.2.1-debug.apk](file:///E:/app/report%20and%20run/android-app/release/RideReportNotes-v2.2.1-debug.apk).
   - Mở v2.2.1 → **Cài Đặt → Google Drive & Backup → KHÔI PHỤC DỮ LIỆU (ZIP)** → chọn file ZIP vừa lưu để phục hồi toàn vẹn 100% báo cáo, ảnh đã phân loại & ảnh chưa phân loại.
2. **Chiến lược lâu dài:** Tạo 1 khóa ký Release cố định (`ride-report-release.jks` theo `android/keystore.properties.example`), đăng ký SHA-1 Release 1 lần duy nhất lên Google Cloud Console → từ đó trở đi mọi bản cập nhật Release cài đè trực tiếp không bao giờ mất dữ liệu hay lỗi OAuth.

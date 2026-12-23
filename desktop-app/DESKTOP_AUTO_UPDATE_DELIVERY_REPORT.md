# 💻 RIDE REPORT NOTES DESKTOP (WINDOWS) — ONE-CLICK GITHUB AUTO UPDATE

**Ngày bàn giao:** 2026-12-23  
**Thư mục độc lập:** `E:\app\report and run\desktop-app\` *(Giữ nguyên 100% không sửa đổi `android-app/` — Android APK & Web App hoàn toàn không bị tác động)*  
**Phiên bản Desktop:** `2.2.1`  
**Bộ cài Windows NSIS:** `E:\app\report and run\desktop-app\release\RideReportNotes-Setup-2.2.1.exe` (**93.82 MB** / `98,379,832 bytes`)  
**Installer SHA-256:** `93B7EC86AD8A0DE8604797C8016D7243AD3848EDB244A5C40BAF81CDD42FAB46`  
**Tệp phát hành đi kèm:** `latest.yml` (kèm SHA-512) & `RideReportNotes-Setup-2.2.1.exe.blockmap`

---

## 1. Kiến Trúc One-Click GitHub Auto Update Đã Triển Khai

```
desktop-app/
├── package.json                        # Electron 35 + electron-builder 25 + electron-updater 6 + sql.js + semver
├── electron-builder.yml                # NSIS Windows x64 (deleteAppDataOnUninstall: false) + GitHub Releases publisher
├── update-config.json                  # Cấu hình nguồn phát hành duy nhất (0 GitHub Access Token!)
├── scripts/sync-web-dist.cjs           # Copy nguyên bản android-app/dist -> renderer-dist (0 chỉnh sửa Web/Android)
├── electron/
│   ├── main.cjs                        # Main Process: SQLite store, updater scheduler, IPC, single-instance lock
│   ├── preload.cjs                     # Secure contextBridge (window.rideDesktop), contextIsolation: true
│   ├── sqliteStore.cjs                 # SQLite3 trong %APPDATA%, write-queue drain, PRAGMA integrity_check, Pre-Update Backup + SHA-256
│   ├── updaterService.cjs              # electron-updater engine: startup/6h check, anti-downgrade, SHA-512, 4-step Pre-Install Safety
│   └── desktop-updater-overlay.js      # Tích hợp UI "Cài đặt -> Cập nhật phần mềm" + Banner thông báo bản mới theo Light/Dark/System
├── private-update-proxy/worker.js      # Cloudflare Worker Proxy an toàn cho Private GitHub Repo (giữ GH_TOKEN phía server)
├── tests/
│   ├── desktopUpdater.test.mjs         # Bộ kiểm thử Vitest (4 suites)
│   └── e2e-real-updater-runner.cjs     # Bộ kiểm thử E2E chạy trực tiếp trên Electron 35 + electron-updater thật
└── release/
    ├── RideReportNotes-Setup-2.2.1.exe
    ├── RideReportNotes-Setup-2.2.1.exe.blockmap
    └── latest.yml
.github/workflows/desktop-release.yml   # GitHub Actions tự động build & phát hành Windows NSIS lên GitHub Releases theo tag v*
```

### Đáp ứng đầy đủ 16 yêu cầu kỹ thuật & an toàn dữ liệu
- **Tự kiểm tra phiên bản:** Khi mở ứng dụng (sau 5 giây để không chậm khởi động), định kỳ **mỗi 6 giờ**, và khi nhấn **Kiểm tra cập nhật** tại **Cài đặt → Cập nhật phần mềm**.
- **Giao diện cập nhật 1 chạm:** Hiển thị số phiên bản mới, nội dung thay đổi (Release Notes), nút **Cập nhật ngay**, thanh tiến trình tải (`%`, `MB`, `MB/s`), và tiến trình 4 bước chuẩn bị trước cài đặt.
- **Quy trình 4 bước bảo vệ dữ liệu trước khi cài (`prepareAndInstallUpdate`):**
  1. Gửi IPC `rrn:updater:flush-request` xuống Renderer để lưu toàn bộ dữ liệu/bản nháp chưa lưu vào Desktop SQLite (`renderer_snapshots`).
  2. Chờ hàng đợi ghi `waitForWritesIdle()` đạt 0 tác vụ ghi dang dở.
  3. Chạy kiểm tra toàn vẹn SQLite thực tế (`PRAGMA integrity_check`).
  4. Tạo bản sao lưu trước nâng cấp có timestamp tại `%APPDATA%\Ride Report Notes\backups\pre-update-v<old>-to-v<new>-<timestamp>\` gồm SQLite DB + ảnh + cấu hình người dùng + `manifest.json` (SHA-256) rồi đóng DB an toàn và gọi `autoUpdater.quitAndInstall(true, true)` (cài đặt im lặng và tự khởi động lại).
- **Bảo toàn dữ liệu tuyệt đối:** `deleteAppDataOnUninstall: false` trong `electron-builder.yml`; toàn bộ Database, Ảnh, Báo cáo, Backup và Cấu hình nằm trong `%APPDATA%\Ride Report Notes\` tách biệt hoàn toàn với thư mục cài chương trình.
- **Chống hạ cấp & chỉ nhận bản chính thức:** Khóa cứng `allowDowngrade = false`, `allowPrerelease = false`, kết hợp kiểm tra `semver.gt(target, current)` + kiểm tra SHA-512 & chống Path Traversal.
- **Bảo mật Public / Private Repository (0 Token nhúng):**
  - `loadUpdateConfig()` chủ động từ chối khởi chạy nếu phát hiện bất kỳ chuỗi token `ghp_` / `github_pat_` nào trong cấu hình.
  - **Nếu Repo là Public:** Trỏ trực tiếp `provider: "github"` trong `update-config.json` & `electron-builder.yml`.
  - **Nếu Repo là Private:** Tuyệt đối KHÔNG nhúng `GH_TOKEN` vào `.exe`; triển khai sẵn mẫu proxy phía máy chủ tại `desktop-app/private-update-proxy/worker.js` (lưu `GH_TOKEN` dưới dạng server secret) và điền `repositoryVisibility: "private"`, `privateFeedUrl: "https://<worker>.workers.dev/win"`.

---

## 2. Kết Quả Kiểm Thử Thực Tế (PASS / FAIL / BLOCKED)

| Hạng mục kiểm thử | Kết quả | Bằng chứng thực tế |
|---|---|---|
| **Vitest Unit & Security Suite (`desktopUpdater.test.mjs`)** | **PASS (4/4)** | Kiểm thử phát hiện bản mới, chặn hạ cấp (`2.2.0 < 2.2.1`), chặn prerelease, chặn thiếu SHA-512/path traversal, 4-step Pre-Update Backup + `quitAndInstall(true, true)`, kiểm tra dữ liệu còn nguyên khi mở lại SQLite, lỗi offline + retry, chặn nhúng GitHub Token & dò Public/Private repo. |
| **Build Windows NSIS Installer (`npm run build:win`)** | **PASS** | `electron-builder 25.1.8` xuất thành công `RideReportNotes-Setup-2.2.1.exe` (93.82 MB), `.blockmap` và `latest.yml` kèm SHA-512. |
| **E2E Real Electron 35 + Real `electron-updater` (`e2e-real-updater-runner.cjs`)** | **PASS (8/8 checks)** | Chạy thực tế trong binary Electron 35 nối vào máy chủ HTTP phục vụ `latest.yml` v2.2.2 + file `.exe` 98 MB thật: `detectedNewVersion: true`, `realExeDownloadedAndSha512Verified: true`, `progressEventsReceived: 1`, `preUpdatePipelineOk: true`, `preUpdateManifestExists: true`, `dataPreservedAfterPipeline: true`, `offlineErrorHandledSafely: true`, `dataIntactAfterOfflineError: true`. |
| **Kiểm tra cô lập Web App & Android APK (Yêu cầu 16)** | **PASS** | `git diff android-app/src` và `android-app/android` = **0 thay đổi**. |
| **Cài đặt & Tự khởi động lại từ GitHub Releases thật trên Internet** | **BLOCKED (Chưa cấu hình GitHub `owner/repo` thật)** | Repo git cục bộ hiện chưa gắn remote `origin` (`git remote -v` trống). Sau khi bạn điền `owner`/`repo` vào `update-config.json` & `electron-builder.yml` và push tag `v2.2.2` lên GitHub Releases, cài đặt bản `v2.2.1` trên Windows rồi bấm **Cập nhật ngay** để xác nhận thực tế vòng lặp OS restart. |

---

## 3. Hướng Dẫn Kết Nối GitHub Releases & Phát Hành Bản Cập Nhật

1. **Điền tên GitHub Repository chính thức** (thay `YOUR_GITHUB_USERNAME` trong 2 tệp):
   - [update-config.json](file:///E:/app/report%20and%20run/desktop-app/update-config.json)
   - [electron-builder.yml](file:///E:/app/report%20and%20run/desktop-app/electron-builder.yml)
2. **Nếu Repository là Public:** chỉ cần push mã nguồn lên GitHub và đẩy tag phiên bản mới:
   ```powershell
   git tag v2.2.2
   git push origin v2.2.2
   ```
   Workflow [desktop-release.yml](file:///E:/app/report%20and%20run/.github/workflows/desktop-release.yml) sẽ tự động build Windows NSIS `.exe`, `.blockmap`, `latest.yml` và đăng lên **GitHub Releases**.
3. **Nếu Repository là Private:**
   - Triển khai [worker.js](file:///E:/app/report%20and%20run/desktop-app/private-update-proxy/worker.js) lên Cloudflare Workers với server secrets `GITHUB_OWNER`, `GITHUB_REPO`, `GH_TOKEN`.
   - Cập nhật `update-config.json`: `"repositoryVisibility": "private"` và `"privateFeedUrl": "https://<your-worker>.workers.dev/win"`.
4. **Chạy thử Desktop ngay trên máy tính hiện tại:**
   - Chạy trực tiếp bản cài đặt: [RideReportNotes-Setup-2.2.1.exe](file:///E:/app/report%20and%20run/desktop-app/release/RideReportNotes-Setup-2.2.1.exe) hoặc chạy bản giải nén tại `desktop-app\release\win-unpacked\Ride Report Notes.exe` → vào **Cài Đặt → Cập nhật phần mềm**.

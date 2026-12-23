# RIDE REPORT NOTES v2.3.0 — BÁO CÁO TRIỂN KHAI & KIỂM THỬ CHIA SẺ DỮ LIỆU TRỰC TIẾP (LAN P2P)

Xem bản đầy đủ tại thư mục báo cáo hoặc nội dung tóm tắt chi tiết dưới đây.

## 1. Giao thức chung `RRN-LAN-V1`
- Hỗ trợ đủ 4 chiều: `Android → Android`, `Android → Windows Desktop`, `Windows Desktop → Android`, `Windows Desktop → Windows Desktop`.
- Không cần Internet, không dùng Cloud trung gian.
- Bảo mật: Ephemeral ECDH P-256 + HKDF-SHA256 + AES-256-GCM + Mã xác thực SAS 6 chữ số + Bắt buộc xác nhận trên thiết bị nhận + Kiểm tra SHA-256 từng tệp + Chống ghi đè (`name (1).ext`) + Chống Path Traversal.

## 2. Kết quả kiểm thử thực tế
- **Windows ↔ Windows (`desktop-app/tests/lanShare.test.mjs`)**: **PASS** (5/5 tests: UDP discovery, Word/Excel/PDF, tệp lớn 12MB, ảnh gốc lossless + metadata, chống ghi đè, từ chối kết nối, mất kết nối, sai SHA-256, path traversal).
- **Android Java ↔ Android Java (`LanShareProtocolTest.java`)**: **PASS**.
- **Android Java → Windows Node Live TCP Interop (`LanShareProtocolTest.java`)**: **PASS**.
- **Windows Node → Android Java Live TCP Interop (`LanShareProtocolTest.java`)**: **PASS**.
- **Android APK v2.3.0 (`versionCode 20300`)**: **PASS** — `android-app/release/RideReportNotes-v2.3.0-debug.apk` (SHA-256: `C9808D03812809009DC33EE9A9AB575D40558694AC3FAC4FE921978528FDCFB3`, Signer SHA-1: `8A:F8:D3:C2:92:A6:BA:3D:5C:B4:E1:D2:F3:4A:9B:BD:1D:5B:67:E6`).
- **Windows Desktop Installer v2.3.0**: **PASS** — `desktop-app/release/RideReportNotes-Setup-2.3.0.exe` (SHA-256: `7AE130BF20F0BBDFE7AFED278D4442BD25BD1432D78BCABA7CEAAE30D56A41EA`, GitHub Auto Update feed: `sonkanyki27032002-max/ride-report-notes`).
- **Kiểm thử vật lý 2 thiết bị Android & Android ↔ PC qua Wi-Fi/Hotspot thật**: **BLOCKED** (`adb devices` trống, không có điện thoại Android vật lý kết nối).

# Ride Report Notes Windows Desktop v2.4.0 — Delivery Summary

- **Version:** `v2.4.0` (Windows Desktop only; Android APK & GitHub Pages Web Production untouched; `v2.3.0` artifacts preserved)
- **Installer:** `desktop-app/release/RideReportNotes-Setup-2.4.0.exe` (98,403,738 bytes, SHA-256: `F5309000BC8A82FC2D49CC977D4A96A8BB5798951AF7C2AE28C2EB3C58B51570`)
- **Features Delivered:**
  1. Native Windows Desktop OAuth 2.0 (Authorization Code + PKCE `S256` + Dynamic Loopback `127.0.0.1:<port>` + System Browser + Windows DPAPI `safeStorage` + Zero Client Secret + Auto-Restore/Refresh/Revoke).
  2. Google Drive Auto Backup (`2m` debounce + `5m` poll + Content Fingerprint + Device-Scoped Multi-Version Non-Overwrite ZIP v3 + Post-Upload MD5 Integrity Check + Offline Pending Queue + 401 Auto-Refresh + 6 Status Badges).
  3. GitHub One-Click Auto Update hardening (`desktop-updater-overlay.js` Settings sidebar fix + verified `v2.3.0` → `v2.4.0` E2E upgrade & anti-downgrade check).
- **Automated Verification:** `android-app` 10/10 PASS, `desktop-app` 12/12 PASS, Real Electron 35 + Windows DPAPI E2E PASS (`E2E_EXIT=0`).
- **Pending User Live Verification (`BLOCKED` in automated environment):** Live Google Account Sign-In & Drive Upload/Restore, Windows Reboot test, Live NSIS in-place upgrade over installed `v2.3.0`.

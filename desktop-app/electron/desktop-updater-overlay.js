/* eslint-disable */
/**
 * Ride Report Notes Desktop — Native Software Update UI Integration
 * Injected cleanly by Electron Main Process so android-app/ (Web & Android APK) stays 100% untouched.
 * Integrates:
 * 1) "Cài Đặt -> Cập nhật phần mềm" section & tab using exact --rrn-* Light/Dark/System tokens
 * 2) Subtle top notification banner when background startup / 6h check finds a new GitHub Release
 * 3) Pre-update IndexedDB -> Desktop SQLite snapshot flush listener
 */
(function () {
  if (window.__rrnDesktopOverlayInstalled || !window.rideDesktop) return;
  window.__rrnDesktopOverlayInstalled = true;

  let currentState = null;
  let bannerDismissedForVersion = null;
  let panelVisible = false;

  async function readIndexedDbSnapshot() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve({ reports: [], areas: [], findings: [], photos: [], exportedAt: new Date().toISOString() });
        return;
      }
      try {
        const req = indexedDB.open('RideReportNotesFallbackDB');
        req.onerror = () => resolve({ reports: [], areas: [], findings: [], photos: [] });
        req.onsuccess = () => {
          const db = req.result;
          const stores = ['reports', 'areas', 'findings', 'photos', 'userProfile', 'appSettings'].filter((s) =>
            db.objectStoreNames.contains(s)
          );
          if (stores.length === 0) {
            db.close();
            resolve({ reports: [], areas: [], findings: [], photos: [] });
            return;
          }
          const tx = db.transaction(stores, 'readonly');
          const out = { exportedAt: new Date().toISOString() };
          let remaining = stores.length;
          stores.forEach((name) => {
            const getReq = tx.objectStore(name).getAll();
            getReq.onsuccess = () => {
              out[name] = getReq.result || [];
              if (--remaining === 0) {
                db.close();
                resolve(out);
              }
            };
            getReq.onerror = () => {
              out[name] = [];
              if (--remaining === 0) {
                db.close();
                resolve(out);
              }
            };
          });
        };
      } catch {
        resolve({ reports: [], areas: [], findings: [], photos: [] });
      }
    });
  }

  // Handle pre-update flush request from Electron main process
  window.rideDesktop.onPrepareForUpdate(async (reqId) => {
    const snap = await readIndexedDbSnapshot();
    window.rideDesktop.notifyFlushComplete(reqId, snap);
  });

  function formatSpeed(bps) {
    if (!bps) return '';
    if (bps > 1048576) return `${(bps / 1048576).toFixed(2)} MB/s`;
    return `${Math.round(bps / 1024)} KB/s`;
  }

  function formatMB(bytes) {
    return `${(Number(bytes || 0) / 1048576).toFixed(2)} MB`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensureStyles() {
    if (document.getElementById('rrn-desktop-updater-css')) return;
    const style = document.createElement('style');
    style.id = 'rrn-desktop-updater-css';
    style.textContent = `
      #rrn-update-banner {
        position: fixed;
        top: 12px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 95;
        max-width: 720px;
        width: calc(100% - 32px);
        background: var(--rrn-bg-surface-elevated, #1a263d);
        color: var(--rrn-text-primary, #f8fafc);
        border: 1px solid var(--rrn-accent-border, #f59e0b);
        box-shadow: var(--rrn-shadow-elevated, 0 12px 32px rgba(0,0,0,0.35));
        border-radius: 18px;
        padding: 12px 16px;
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-family: inherit;
      }
      #rrn-update-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 98;
        background: var(--rrn-bg-overlay, rgba(2,6,23,0.72));
        backdrop-filter: blur(4px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      #rrn-update-modal-card {
        width: 100%;
        max-width: 680px;
        max-height: 90vh;
        overflow-y: auto;
        border-radius: 24px;
        background: var(--rrn-bg-surface, #131c2e);
        color: var(--rrn-text-primary, #f8fafc);
        border: 1px solid var(--rrn-border-strong, #334155);
        box-shadow: var(--rrn-shadow-elevated, 0 16px 40px rgba(0,0,0,0.5));
        padding: 22px;
      }
      .rrn-upd-btn {
        min-height: 40px;
        padding: 0 16px;
        border-radius: 12px;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        border: 1px solid transparent;
        transition: opacity 150ms ease, transform 120ms ease;
      }
      .rrn-upd-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .rrn-upd-btn-primary {
        background: var(--rrn-accent, #f59e0b);
        color: var(--rrn-accent-fg, #0f172a);
      }
      .rrn-upd-btn-secondary {
        background: var(--rrn-bg-surface-subtle, #0f172a);
        color: var(--rrn-text-primary, #f8fafc);
        border-color: var(--rrn-border-strong, #334155);
      }
      .rrn-upd-box {
        background: var(--rrn-bg-surface-subtle, #0f172a);
        border: 1px solid var(--rrn-border-subtle, #1e293b);
        border-radius: 16px;
        padding: 14px;
      }
    `;
    document.head.appendChild(style);
  }

  function renderBanner(state) {
    ensureStyles();
    let banner = document.getElementById('rrn-update-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'rrn-update-banner';
      document.body.appendChild(banner);
    }

    const shouldShow =
      state &&
      state.status === 'available' &&
      state.availableVersion &&
      bannerDismissedForVersion !== state.availableVersion &&
      !panelVisible;

    if (!shouldShow) {
      banner.style.display = 'none';
      return;
    }

    banner.style.display = 'flex';
    banner.innerHTML = `
      <div style="min-width:0;flex:1">
        <div style="font-size:13px;font-weight:800">
          🚀 Đã có bản cập nhật mới: v${escapeHtml(state.availableVersion)}
        </div>
        <div style="font-size:12px;color:var(--rrn-text-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
          ${escapeHtml(state.releaseNotes || 'Nhấn Cập nhật ngay để tải, sao lưu SQLite an toàn và khởi động lại.')}
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-shrink:0">
        <button id="rrn-banner-details" class="rrn-upd-btn rrn-upd-btn-secondary">Chi tiết</button>
        <button id="rrn-banner-update" class="rrn-upd-btn rrn-upd-btn-primary">Cập nhật ngay</button>
        <button id="rrn-banner-dismiss" class="rrn-upd-btn rrn-upd-btn-secondary" style="padding:0 10px">✕</button>
      </div>
    `;

    banner.querySelector('#rrn-banner-details').onclick = () => openSoftwareUpdatePanel();
    banner.querySelector('#rrn-banner-update').onclick = () => {
      openSoftwareUpdatePanel();
      window.rideDesktop.startOneClickUpdate().catch(() => {});
    };
    banner.querySelector('#rrn-banner-dismiss').onclick = () => {
      bannerDismissedForVersion = state.availableVersion;
      banner.style.display = 'none';
    };
  }

  async function renderSoftwareUpdatePanel() {
    ensureStyles();
    let backdrop = document.getElementById('rrn-update-modal-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'rrn-update-modal-backdrop';
      backdrop.innerHTML = `<div id="rrn-update-modal-card"></div>`;
      backdrop.onclick = (e) => {
        if (e.target === backdrop && currentState?.status !== 'preparing' && currentState?.status !== 'installing') {
          closeSoftwareUpdatePanel();
        }
      };
      document.body.appendChild(backdrop);
    }

    if (!panelVisible) {
      backdrop.style.display = 'none';
      return;
    }

    backdrop.style.display = 'flex';
    const card = backdrop.querySelector('#rrn-update-modal-card');
    const st = currentState || (await window.rideDesktop.getUpdaterState());
    const [health, backups, history] = await Promise.all([
      window.rideDesktop.getDbHealth(),
      window.rideDesktop.getBackups(),
      window.rideDesktop.getUpdateHistory(),
    ]);

    const busy =
      st.status === 'checking' ||
      st.status === 'downloading' ||
      st.status === 'preparing' ||
      st.status === 'installing';

    const statusBadge =
      st.status === 'available'
        ? `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;background:var(--rrn-accent-soft);color:var(--rrn-accent-text)">Đã có phiên bản mới v${escapeHtml(st.availableVersion)}</span>`
        : st.status === 'up-to-date'
        ? `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;background:var(--rrn-success-bg);color:var(--rrn-success-text)">Bạn đang sử dụng phiên bản mới nhất</span>`
        : st.status === 'error'
        ? `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;background:var(--rrn-danger-bg);color:var(--rrn-danger-text)">Lỗi cập nhật</span>`
        : st.status === 'checking'
        ? `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;background:var(--rrn-info-bg);color:var(--rrn-info-text)">Đang kiểm tra GitHub...</span>`
        : `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;background:var(--rrn-bg-surface-subtle);color:var(--rrn-text-muted)">Sẵn sàng kiểm tra</span>`;

    const latestVerLabel = st.availableVersion
      ? `v${escapeHtml(st.availableVersion)}`
      : st.latestVersion
      ? `v${escapeHtml(st.latestVersion)}`
      : 'Chưa kiểm tra';
    const releaseDateLabel = st.releaseDate
      ? new Date(st.releaseDate).toLocaleString('vi-VN')
      : '—';

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px">
        <div>
          <div style="font-size:17px;font-weight:900">Cài đặt → Cập nhật phần mềm</div>
          <div style="font-size:12px;color:var(--rrn-text-muted);margin-top:2px">
            Ride Report Notes Desktop • Phiên bản hiện tại: <strong>v${escapeHtml(st.currentVersion)}</strong>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          ${statusBadge}
          <button id="rrn-upd-close" class="rrn-upd-btn rrn-upd-btn-secondary" ${busy ? 'disabled' : ''} style="padding:0 12px">✕</button>
        </div>
      </div>

      <div style="display:grid;gap:14px">
        <div class="rrn-upd-box" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;font-size:12px">
          <div>
            <div style="color:var(--rrn-text-muted);font-size:11px;font-weight:700">PHIÊN BẢN HIỆN TẠI</div>
            <div style="font-size:16px;font-weight:900;margin-top:2px">v${escapeHtml(st.currentVersion)}</div>
          </div>
          <div>
            <div style="color:var(--rrn-text-muted);font-size:11px;font-weight:700">MỚI NHẤT TRÊN GITHUB</div>
            <div style="font-size:16px;font-weight:900;margin-top:2px">${latestVerLabel}</div>
          </div>
          <div>
            <div style="color:var(--rrn-text-muted);font-size:11px;font-weight:700">NGÀY PHÁT HÀNH</div>
            <div style="font-size:13px;font-weight:700;margin-top:4px">${releaseDateLabel}</div>
          </div>
        </div>

        <div class="rrn-upd-box" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
          <div style="font-size:12px;line-height:1.6">
            <div><strong>Nguồn phát hành:</strong> <code style="font-family:monospace">${escapeHtml(st.repository?.feedSource || '')}</code></div>
            <div><strong>Tự động kiểm tra:</strong> Khi mở ứng dụng • Định kỳ mỗi 6 giờ • Không hạ cấp • 0 GitHub Token</div>
            <div><strong>Kiểm tra gần nhất:</strong> ${st.lastCheckedAt ? new Date(st.lastCheckedAt).toLocaleString('vi-VN') : 'Chưa kiểm tra'}</div>
            <div><strong>SQLite Database:</strong> ${health.ok ? '✅ Toàn vẹn OK' : '❌ ' + escapeHtml(health.message)} (${(health.dbSizeBytes / 1024).toFixed(1)} KB)</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button id="rrn-upd-probe" class="rrn-upd-btn rrn-upd-btn-secondary" ${busy ? 'disabled' : ''}>Kiểm tra Repo</button>
            <button id="rrn-upd-check" class="rrn-upd-btn rrn-upd-btn-primary" ${busy ? 'disabled' : ''}>
              ${st.status === 'checking' ? 'Đang kiểm tra...' : 'KIỂM TRA CẬP NHẬT'}
            </button>
          </div>
          <div id="rrn-probe-result" style="display:none;width:100%;font-size:12px;padding:8px 10px;border-radius:10px;background:var(--rrn-bg-surface);border:1px solid var(--rrn-border-subtle)"></div>
        </div>

        ${
          st.status === 'up-to-date'
            ? `
          <div class="rrn-upd-box" style="border-color:var(--rrn-success-border);background:var(--rrn-success-bg);color:var(--rrn-success-text);font-size:13px;font-weight:800">
            ✅ Bạn đang sử dụng phiên bản mới nhất (v${escapeHtml(st.currentVersion)}).
          </div>`
            : ''
        }

        ${
          st.status === 'available' || st.status === 'ready-to-restart'
            ? `
          <div class="rrn-upd-box" style="border-color:var(--rrn-accent-border);background:var(--rrn-accent-soft)">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
              <div>
                <div style="font-size:15px;font-weight:900">Đã có phiên bản mới v${escapeHtml(st.availableVersion)}</div>
                <div style="font-size:12px;color:var(--rrn-text-secondary);margin-top:2px">${escapeHtml(st.releaseName || '')} ${st.releaseDate ? '• ' + escapeHtml(releaseDateLabel) : ''}</div>
              </div>
              <button id="rrn-upd-install-now" class="rrn-upd-btn rrn-upd-btn-primary">
                ${st.status === 'ready-to-restart' ? 'CÀI ĐẶT & KHỞI ĐỘNG LẠI NGAY' : 'CẬP NHẬT NGAY'}
              </button>
            </div>
            <div style="margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--rrn-bg-surface);border:1px solid var(--rrn-border-subtle);font-size:12px;white-space:pre-line;line-height:1.55">
              ${escapeHtml(st.releaseNotes || 'Cải thiện hiệu năng và độ ổn định.')}
            </div>
          </div>`
            : ''
        }

        ${
          st.status === 'downloading' || st.status === 'preparing' || st.status === 'installing'
            ? `
          <div class="rrn-upd-box">
            <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;margin-bottom:8px">
              <span>${escapeHtml(st.prepStep || 'Đang tải bản cập nhật...')}</span>
              <span>${st.downloadPercent}%</span>
            </div>
            <div style="height:10px;border-radius:999px;background:var(--rrn-bg-surface);border:1px solid var(--rrn-border-subtle);overflow:hidden">
              <div style="height:100%;width:${st.downloadPercent}%;background:var(--rrn-accent);transition:width 200ms ease"></div>
            </div>
            ${
              st.status === 'downloading' && st.totalBytes > 0
                ? `<div style="font-size:11px;color:var(--rrn-text-muted);margin-top:6px">${formatMB(st.transferredBytes)} / ${formatMB(st.totalBytes)} • ${formatSpeed(st.bytesPerSecond)}</div>`
                : ''
            }
          </div>`
            : ''
        }

        ${
          st.status === 'error' && st.errorMessage
            ? `
          <div class="rrn-upd-box" style="border-color:var(--rrn-danger-border);background:var(--rrn-danger-bg);color:var(--rrn-danger-text)">
            <div style="font-size:13px;font-weight:800;margin-bottom:4px">⚠️ Cập nhật chưa thành công (Dữ liệu & bản cũ vẫn an toàn 100%)</div>
            <div style="font-size:12px;line-height:1.55">${escapeHtml(st.errorMessage)}</div>
            <div style="margin-top:10px">
              <button id="rrn-upd-retry" class="rrn-upd-btn rrn-upd-btn-primary">Thử lại</button>
            </div>
          </div>`
            : ''
        }

        <div class="rrn-upd-box">
          <div style="font-size:12px;font-weight:800;margin-bottom:6px">
            Bản sao lưu trước cập nhật (${backups.length}) & Nhật ký cập nhật (${history.length})
          </div>
          ${
            backups.length === 0
              ? `<div style="font-size:12px;color:var(--rrn-text-muted)">Chưa có bản sao lưu trước nâng cấp nào. Hệ thống sẽ tự động tạo backup SQLite + ảnh trước mỗi lần cập nhật.</div>`
              : backups
                  .slice(0, 4)
                  .map(
                    (b) => `
                <div style="font-size:11px;padding:6px 0;border-top:1px solid var(--rrn-border-subtle);display:flex;justify-content:space-between;gap:8px">
                  <span style="font-weight:700">${escapeHtml(b.name)}</span>
                  <span style="color:var(--rrn-text-muted)">${b.filesCount} tệp</span>
                </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    card.querySelector('#rrn-upd-close').onclick = () => closeSoftwareUpdatePanel();
    card.querySelector('#rrn-upd-check').onclick = () => window.rideDesktop.checkForUpdates();
    card.querySelector('#rrn-upd-probe').onclick = async () => {
      const res = await window.rideDesktop.probeRepository();
      const box = card.querySelector('#rrn-probe-result');
      if (box) {
        box.style.display = 'block';
        box.textContent = res.message;
      }
    };
    const installBtn = card.querySelector('#rrn-upd-install-now');
    if (installBtn) {
      installBtn.onclick = () => window.rideDesktop.startOneClickUpdate().catch(() => {});
    }
    const retryBtn = card.querySelector('#rrn-upd-retry');
    if (retryBtn) {
      retryBtn.onclick = () => window.rideDesktop.checkForUpdates();
    }
  }

  function openSoftwareUpdatePanel() {
    panelVisible = true;
    renderBanner(currentState);
    renderSoftwareUpdatePanel();
  }

  function closeSoftwareUpdatePanel() {
    panelVisible = false;
    const backdrop = document.getElementById('rrn-update-modal-backdrop');
    if (backdrop) backdrop.style.display = 'none';
    renderBanner(currentState);
  }

  // Mount "Cập nhật phần mềm" button natively inside Settings screen tabs (Desktop & Mobile)
  function injectSettingsUpdateButton() {
    const headings = Array.from(document.querySelectorAll('h1'));
    const onSettings = headings.some(
      (h) => /Cài Đặt|Settings/i.test(h.textContent || '')
    );
    if (!onSettings) return;

    const settingsNavs = Array.from(document.querySelectorAll('aside')).filter((a) =>
      (a.textContent || '').includes('Nâng Cao (OAuth)')
    );
    for (const nav of settingsNavs) {
      if (nav.querySelector('#rrn-settings-software-update-btn')) continue;
      const btn = document.createElement('button');
      btn.id = 'rrn-settings-software-update-btn';
      btn.type = 'button';
      btn.className =
        'w-full min-h-[46px] px-3.5 rounded-2xl text-sm font-bold flex items-center gap-3 transition-colors text-secondary hover:text-primary hover:bg-surface-subtle border border-transparent';
      btn.innerHTML = `<span>🔄</span><span class="truncate">Cập nhật phần mềm</span>`;
      btn.onclick = () => openSoftwareUpdatePanel();
      nav.appendChild(btn);
    }
    // Also add pill button on narrow/responsive Settings tab strip (<1024px)
    const mobileTabStrips = Array.from(document.querySelectorAll('header div')).filter(
      (d) => d.children.length >= 4 && (d.textContent || '').includes('Nâng Cao (OAuth)')
    );
    for (const strip of mobileTabStrips) {
      if (strip.querySelector('#rrn-settings-software-update-pill')) continue;
      const pill = document.createElement('button');
      pill.id = 'rrn-settings-software-update-pill';
      pill.type = 'button';
      pill.className =
        'min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors bg-surface-subtle border-subtle text-secondary hover:border-strong';
      pill.textContent = '🔄 Cập nhật phần mềm';
      pill.onclick = () => openSoftwareUpdatePanel();
      strip.appendChild(pill);
    }
  }

  window.rideDesktop.onUpdateState((state) => {
    currentState = state;
    renderBanner(state);
    if (panelVisible) renderSoftwareUpdatePanel();
  });

  window.rideDesktop.getUpdaterState().then((st) => {
    currentState = st;
    renderBanner(st);
  });

  const observer = new MutationObserver(() => injectSettingsUpdateButton());
  observer.observe(document.body, { childList: true, subtree: true });
  injectSettingsUpdateButton();
})();

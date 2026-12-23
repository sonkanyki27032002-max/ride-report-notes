/**
 * Build-time OAuth Runtime Injector for Official Google Installed Desktop App.
 *
 * Security guarantees:
 *   - NEVER commits any Client Secret to Git (electron/.oauth-build-runtime.cjs is .gitignored)
 *   - NEVER prints or logs any secret
 *   - Reads secret from process.env.GOOGLE_DESKTOP_CLIENT_SECRET (GitHub Actions Secret)
 *     or process.env.RRN_GOOGLE_OAUTH_JSON (local Google Cloud JSON file path)
 *   - Packaged strictly inside Main Process app.asar (NEVER in renderer-dist/ or backups)
 *   - Run with `--clean` after electron-builder to wipe the transient file from workspace
 */

const fs = require('node:fs');
const path = require('node:path');

const OUT_PATH = path.resolve(__dirname, '../electron/.oauth-build-runtime.cjs');

function wipeTransientFile() {
  try {
    if (fs.existsSync(OUT_PATH)) {
      const sz = fs.statSync(OUT_PATH).size;
      if (sz > 0) fs.writeFileSync(OUT_PATH, Buffer.alloc(sz, 0));
      fs.unlinkSync(OUT_PATH);
      console.log('[prepare-oauth-runtime] Cleaned transient build-time runtime file.');
    }
  } catch (err) {
    console.warn('[prepare-oauth-runtime] Cleanup warning:', err.message);
  }
}

if (process.argv.includes('--clean')) {
  wipeTransientFile();
  process.exit(0);
}

let clientSecret = String(process.env.GOOGLE_DESKTOP_CLIENT_SECRET || '').trim();
let clientId = String(process.env.GOOGLE_DESKTOP_CLIENT_ID || '').trim();

if (!clientSecret && process.env.RRN_GOOGLE_OAUTH_JSON) {
  const jsonPath = path.resolve(process.env.RRN_GOOGLE_OAUTH_JSON);
  if (fs.existsSync(jsonPath)) {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const block = parsed.installed || parsed.desktop || {};
    if (block.client_secret) clientSecret = String(block.client_secret).trim();
    if (!clientId && block.client_id) clientId = String(block.client_id).trim();
  }
}

if (!clientSecret) {
  wipeTransientFile();
  console.log('[prepare-oauth-runtime] No build-time GOOGLE_DESKTOP_CLIENT_SECRET provided; building without built-in runtime secret.');
  process.exit(0);
}

// Store XOR-masked buffer in Main-Process-only module (prevents casual plaintext string grep;
// real security still relies on PKCE S256 + state CSRF + 127.0.0.1 loopback + per-PC Windows DPAPI tokens).
const mask = Buffer.from('RRN-DESKTOP-INSTALLED-APP-PKCE-V250', 'utf8');
const raw = Buffer.from(clientSecret, 'utf8');
const masked = Buffer.alloc(raw.length);
for (let i = 0; i < raw.length; i++) {
  masked[i] = raw[i] ^ mask[i % mask.length];
}

const code = `// Auto-generated build-time runtime module (GITIGNORED — NEVER COMMIT!)
const MASK = Buffer.from('RRN-DESKTOP-INSTALLED-APP-PKCE-V250', 'utf8');
const DATA = Buffer.from('${masked.toString('base64')}', 'base64');
function resolveInstalledAppSecret() {
  const out = Buffer.alloc(DATA.length);
  for (let i = 0; i < DATA.length; i++) {
    out[i] = DATA[i] ^ MASK[i % MASK.length];
  }
  return out.toString('utf8');
}
module.exports = {
  installedAppClientId: ${JSON.stringify(clientId)},
  resolveInstalledAppSecret,
};
`;

fs.writeFileSync(OUT_PATH, code, { mode: 0o600 });
console.log('[prepare-oauth-runtime] Prepared transient Main-Process OAuth runtime module (zero-config ready).');

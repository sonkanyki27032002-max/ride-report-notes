const fs = require('node:fs');
const path = require('node:path');

const desktopRoot = path.resolve(__dirname, '..');
const sourceWebDist = path.resolve(desktopRoot, '..', 'android-app', 'dist');
const targetRendererDist = path.resolve(desktopRoot, 'renderer-dist');
const sourceIcon = path.resolve(desktopRoot, '..', 'icons', 'icon-512.png');
const targetIcon = path.resolve(desktopRoot, 'build', 'icon.png');

if (!fs.existsSync(sourceWebDist)) {
  console.error(`[sync-web-dist] Missing untouched Web build at: ${sourceWebDist}`);
  process.exit(1);
}

fs.rmSync(targetRendererDist, { recursive: true, force: true });
fs.cpSync(sourceWebDist, targetRendererDist, { recursive: true });

fs.mkdirSync(path.dirname(targetIcon), { recursive: true });
if (fs.existsSync(sourceIcon)) {
  fs.copyFileSync(sourceIcon, targetIcon);
}

console.log(`[sync-web-dist] Synced untouched Web App dist -> ${targetRendererDist}`);

/**
 * Cross-platform Live TCP Interop Helper (Node Windows LanShareEngine <-> Java Android LanShareProtocol).
 * Modes:
 *   1) node lanInteropHelper.cjs receive <workDir>
 *      Starts a real LanShareEngine TCP server, auto-accepts consent, prints JSON lines to stdout:
 *        {"event":"ready","port":<port>}
 *        {"event":"consent","sasCode":"...","senderName":"..."}
 *        {"event":"complete","items":[...]}
 *   2) node lanInteropHelper.cjs send <workDir> <targetPort> <itemsJsonPath>
 *      Starts a real LanShareEngine sender, connects to Java LanShareProtocol on 127.0.0.1:<targetPort>,
 *      transfers all specified files, prints JSON summary to stdout and exits 0.
 */

const fs = require('node:fs');
const path = require('node:path');
const { LanShareEngine } = require('../electron/lanShareEngine.cjs');

const mode = process.argv[2];
const workDir = process.argv[3];

async function runReceive() {
  const reportsDir = path.join(workDir, 'node-rx-reports');
  const photosDir = path.join(workDir, 'node-rx-photos');
  const stagingDir = path.join(workDir, 'node-rx-staging');

  const received = [];
  const engine = new LanShareEngine({
    deviceName: 'Windows-Node-Receiver',
    platform: 'windows',
    appVersion: '2.3.0',
    reportsVaultDir: reportsDir,
    photosVaultDir: photosDir,
    stagingDir,
    discoveryPort: 0,
    tcpPort: 0,
    onReportReceived: async (rec) => {
      received.push(rec);
    },
    onPhotoReceived: async (rec) => {
      received.push(rec);
    },
  });

  engine.on('consent-request', (req) => {
    process.stdout.write(JSON.stringify({ event: 'consent', sasCode: req.sasCode, senderName: req.senderName }) + '\n');
    engine.respondToConsent(req.transferId, true);
  });

  engine.on('transfer-complete', async (summary) => {
    process.stdout.write(
      JSON.stringify({
        event: 'complete',
        sasCode: summary.sasCode,
        totalBytes: summary.totalBytes,
        items: received,
      }) + '\n'
    );
    setTimeout(async () => {
      await engine.shutdown().catch(() => {});
      process.exit(0);
    }, 150);
  });

  engine.on('transfer-error', async (err) => {
    process.stdout.write(JSON.stringify({ event: 'error', message: err.message }) + '\n');
    await engine.shutdown().catch(() => {});
    process.exit(2);
  });

  const info = await engine.startReceiveMode();
  process.stdout.write(JSON.stringify({ event: 'ready', port: info.tcpPort }) + '\n');
}

async function runSend() {
  const targetPort = Number(process.argv[4]);
  const itemsJsonPath = process.argv[5];
  const items = JSON.parse(fs.readFileSync(itemsJsonPath, 'utf8'));

  const engine = new LanShareEngine({
    deviceName: 'Windows-Node-Sender',
    platform: 'windows',
    appVersion: '2.3.0',
    reportsVaultDir: path.join(workDir, 'node-tx-reports'),
    photosVaultDir: path.join(workDir, 'node-tx-photos'),
    stagingDir: path.join(workDir, 'node-tx-staging'),
    discoveryPort: 0,
    tcpPort: 0,
  });

  try {
    const summary = await engine.sendItems({
      targetIp: '127.0.0.1',
      targetPort,
      items,
    });
    process.stdout.write(JSON.stringify({ event: 'sent', summary }) + '\n');
    await engine.shutdown().catch(() => {});
    process.exit(0);
  } catch (err) {
    process.stderr.write((err && err.stack) || String(err));
    await engine.shutdown().catch(() => {});
    process.exit(1);
  }
}

if (mode === 'receive') {
  runReceive().catch((e) => {
    process.stderr.write(String(e));
    process.exit(1);
  });
} else if (mode === 'send') {
  runSend().catch((e) => {
    process.stderr.write(String(e));
    process.exit(1);
  });
} else {
  process.stderr.write('Usage: lanInteropHelper.cjs <receive|send> ...\n');
  process.exit(1);
}

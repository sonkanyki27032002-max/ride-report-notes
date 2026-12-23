import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LanShareEngine,
  PROTO_VERSION,
  deriveSessionSecrets,
  encryptFrame,
  resolveNonOverwritePath,
  sanitizeInboundFileName,
  sha256FileStream,
} from '../electron/lanShareEngine.cjs';
import { DesktopSqliteStore } from '../electron/sqliteStore.cjs';

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// Minimal valid ZIP (PK\x03\x04) representing a real parseable Office OpenXML .xlsx/.docx container header
function buildFakeXlsxBuffer(label) {
  const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  const body = Buffer.from(`xl/worksheets/sheet1.xml::<sheet name="${label}"/>::RideReportNotes`, 'utf8');
  return Buffer.concat([header, body]);
}

function buildFakeDocBuffer(label) {
  return Buffer.from(
    `<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><h1>${label}</h1><p>Báo cáo kỹ thuật S.H.E</p></body></html>`,
    'utf8'
  );
}

function buildFakePdfBuffer(label) {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Title (${label}) >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`,
    'utf8'
  );
}

function buildFakeJpegBuffer(seedByte, sizeBytes = 4096) {
  const buf = Buffer.alloc(sizeBytes, seedByte);
  // Real JPEG SOI + APP0 EXIF marker + EOI
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe1;
  buf[sizeBytes - 2] = 0xff;
  buf[sizeBytes - 1] = 0xd9;
  return buf;
}

describe('Windows Desktop <-> Windows Desktop LAN P2P Share (RRN-LAN-V1)', () => {
  let rootDir;
  let sender;
  let receiver;

  beforeEach(() => {
    rootDir = makeTmpDir('rrn-lan-win-');
  });

  afterEach(async () => {
    if (sender) await sender.shutdown().catch(() => {});
    if (receiver) await receiver.shutdown().catch(() => {});
    sender = null;
    receiver = null;
    try {
      fs.rmSync(rootDir, { recursive: true, force: true });
    } catch {}
  });

  it('TEST WIN-1: Multi-file Word, Excel, PDF, Large 12MB PDF, and Lossless Unclassified Photos with SHA-256 & Metadata', async () => {
    const srcDir = path.join(rootDir, 'sender-files');
    fs.mkdirSync(srcDir, { recursive: true });

    const docPath = path.join(srcDir, 'BaoCao_KiemTra.doc');
    const xlsxPath = path.join(srcDir, 'BaoCao_TongHop.xlsx');
    const pdfPath = path.join(srcDir, 'BienBan_AnToan.pdf');
    const largePdfPath = path.join(srcDir, 'HoSo_Lon_12MB.pdf');
    const photo1Path = path.join(srcDir, 'IMG_20261223_090001.jpg');
    const photo2Path = path.join(srcDir, 'IMG_20261223_090002.png');

    fs.writeFileSync(docPath, buildFakeDocBuffer('Sun World Report'));
    fs.writeFileSync(xlsxPath, buildFakeXlsxBuffer('BaoCaoTongHop'));
    fs.writeFileSync(pdfPath, buildFakePdfBuffer('BienBanAnToan'));
    // 12 MB large report (streams across ~192 encrypted 64KB chunks)
    const largeBuf = Buffer.concat([
      Buffer.from('%PDF-1.4\n', 'utf8'),
      crypto.randomBytes(12 * 1024 * 1024),
      Buffer.from('\n%%EOF\n', 'utf8'),
    ]);
    fs.writeFileSync(largePdfPath, largeBuf);
    fs.writeFileSync(photo1Path, buildFakeJpegBuffer(0x42, 65537));
    fs.writeFileSync(photo2Path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), crypto.randomBytes(32000)]));

    const expectedHashes = {
      doc: await sha256FileStream(docPath),
      xlsx: await sha256FileStream(xlsxPath),
      pdf: await sha256FileStream(pdfPath),
      largePdf: await sha256FileStream(largePdfPath),
      photo1: await sha256FileStream(photo1Path),
      photo2: await sha256FileStream(photo2Path),
    };

    const receivedReports = [];
    const receivedPhotos = [];
    const store = new DesktopSqliteStore(path.join(rootDir, 'receiver-db'));
    await store.initialize();

    const discoveryPort = 48810 + Math.floor(Math.random() * 200);
    receiver = new LanShareEngine({
      deviceName: 'Windows-PC-Receiver',
      platform: 'windows',
      reportsVaultDir: path.join(rootDir, 'rx-reports'),
      photosVaultDir: path.join(rootDir, 'rx-photos'),
      stagingDir: path.join(rootDir, 'rx-staging'),
      discoveryPort,
      tcpPort: 0,
      onReportReceived: async (rec) => {
        receivedReports.push(rec);
        await store.recordReceivedReport({
          id: `rr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: rec.fileName,
          originalName: rec.originalName,
          filePath: rec.filePath,
          mimeType: rec.mimeType,
          sizeBytes: rec.sizeBytes,
          sha256: rec.sha256,
          senderName: rec.senderName,
          senderPlatform: rec.senderPlatform,
          receivedAt: rec.receivedAt,
        });
      },
      onPhotoReceived: async (rec) => {
        receivedPhotos.push(rec);
      },
    });

    sender = new LanShareEngine({
      deviceName: 'Windows-PC-Sender',
      platform: 'windows',
      reportsVaultDir: path.join(rootDir, 'tx-reports'),
      photosVaultDir: path.join(rootDir, 'tx-photos'),
      stagingDir: path.join(rootDir, 'tx-staging'),
      discoveryPort,
      tcpPort: 0,
    });

    let senderSas = '';
    let receiverSas = '';
    sender.on('send-awaiting-consent', (info) => {
      senderSas = info.sasCode;
    });
    receiver.on('consent-request', (req) => {
      receiverSas = req.sasCode;
      expect(req.senderName).toBe('Windows-PC-Sender');
      expect(req.items.length).toBe(6);
      receiver.respondToConsent(req.transferId, true);
    });

    const rxInfo = await receiver.startReceiveMode();
    expect(rxInfo.receiveActive).toBe(true);
    expect(rxInfo.tcpPort).toBeGreaterThan(0);

    // Verify real UDP auto-discovery finds receiver on LAN
    await sender.startDiscovery();
    const discovered = await new Promise((resolve) => {
      const check = () => {
        const list = sender.getDiscoveredPeers();
        if (list.some((p) => p.deviceName === 'Windows-PC-Receiver')) {
          resolve(list);
          return true;
        }
        return false;
      };
      if (check()) return;
      sender.on('peers-updated', () => check());
      setTimeout(() => resolve(sender.getDiscoveredPeers()), 3500);
    });
    expect(discovered.some((p) => p.deviceName === 'Windows-PC-Receiver')).toBe(true);

    const progressEvents = [];
    sender.on('transfer-progress', (p) => progressEvents.push(p));

    const summary = await sender.sendItems({
      targetIp: '127.0.0.1',
      targetPort: rxInfo.tcpPort,
      items: [
        { itemId: 'r1', category: 'report', filePath: docPath, fileName: 'BaoCao_KiemTra.doc', mimeType: 'application/msword' },
        { itemId: 'r2', category: 'report', filePath: xlsxPath, fileName: 'BaoCao_TongHop.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        { itemId: 'r3', category: 'report', filePath: pdfPath, fileName: 'BienBan_AnToan.pdf', mimeType: 'application/pdf' },
        { itemId: 'r4', category: 'report', filePath: largePdfPath, fileName: 'HoSo_Lon_12MB.pdf', mimeType: 'application/pdf' },
        {
          itemId: 'p1',
          category: 'unclassified_photo',
          filePath: photo1Path,
          fileName: 'IMG_20261223_090001.jpg',
          mimeType: 'image/jpeg',
          metadata: { originalName: 'IMG_20261223_090001.jpg', capturedAt: 1797220123456, width: 4032, height: 3024, caption: 'Bu lông ray 1' },
        },
        {
          itemId: 'p2',
          category: 'unclassified_photo',
          filePath: photo2Path,
          fileName: 'IMG_20261223_090002.png',
          mimeType: 'image/png',
          metadata: { originalName: 'IMG_20261223_090002.png', capturedAt: 1797220129999, width: 1920, height: 1080, caption: '' },
        },
      ],
    });

    expect(summary.ok).toBe(true);
    expect(senderSas).toMatch(/^\d{6}$/);
    expect(receiverSas).toBe(senderSas);
    expect(progressEvents.length).toBeGreaterThan(10);

    // 4 reports saved in Reports Vault & recorded in SQLite received_reports
    expect(receivedReports.length).toBe(4);
    expect(store.listReceivedReports().length).toBe(4);
    expect(await sha256FileStream(receivedReports[0].filePath)).toBe(expectedHashes.doc);
    expect(await sha256FileStream(receivedReports[1].filePath)).toBe(expectedHashes.xlsx);
    expect(await sha256FileStream(receivedReports[2].filePath)).toBe(expectedHashes.pdf);
    expect(await sha256FileStream(receivedReports[3].filePath)).toBe(expectedHashes.largePdf);

    // Verify files open & retain real format headers
    expect(fs.readFileSync(receivedReports[0].filePath, 'utf8')).toContain('Sun World Report');
    expect(fs.readFileSync(receivedReports[1].filePath).subarray(0, 4).toString('hex')).toBe('504b0304');
    expect(fs.readFileSync(receivedReports[2].filePath, 'utf8').startsWith('%PDF-1.4')).toBe(true);

    // 2 photos saved lossless with exact SHA-256 & metadata (NEVER auto-classified)
    expect(receivedPhotos.length).toBe(2);
    expect(await sha256FileStream(receivedPhotos[0].filePath)).toBe(expectedHashes.photo1);
    expect(await sha256FileStream(receivedPhotos[1].filePath)).toBe(expectedHashes.photo2);
    expect(receivedPhotos[0].metadata.capturedAt).toBe(1797220123456);
    expect(receivedPhotos[0].metadata.width).toBe(4032);
    expect(receivedPhotos[0].metadata.caption).toBe('Bu lông ray 1');

    // Sender originals NEVER deleted or altered
    expect(fs.existsSync(docPath)).toBe(true);
    expect(fs.existsSync(photo1Path)).toBe(true);
    expect(await sha256FileStream(photo1Path)).toBe(expectedHashes.photo1);

    await store.close();
  }, 30000);

  it('TEST WIN-2: Duplicate Filename Non-Overwrite Protection ("name (1).ext")', async () => {
    const srcDir = path.join(rootDir, 'dup-src');
    fs.mkdirSync(srcDir, { recursive: true });
    const fileA = path.join(srcDir, 'Report_SHE.xlsx');
    const fileB = path.join(srcDir, 'Report_SHE_v2.xlsx');
    fs.writeFileSync(fileA, buildFakeXlsxBuffer('Version-1'));
    fs.writeFileSync(fileB, buildFakeXlsxBuffer('Version-2'));
    const hashA = await sha256FileStream(fileA);
    const hashB = await sha256FileStream(fileB);

    const rxReportsDir = path.join(rootDir, 'dup-rx-reports');
    receiver = new LanShareEngine({
      deviceName: 'PC-Dup-RX',
      reportsVaultDir: rxReportsDir,
      photosVaultDir: path.join(rootDir, 'dup-rx-photos'),
      stagingDir: path.join(rootDir, 'dup-rx-stage'),
      discoveryPort: 48860,
      tcpPort: 0,
    });
    receiver.on('consent-request', (req) => receiver.respondToConsent(req.transferId, true));
    const rxInfo = await receiver.startReceiveMode();

    sender = new LanShareEngine({
      deviceName: 'PC-Dup-TX',
      reportsVaultDir: path.join(rootDir, 'dup-tx-reports'),
      photosVaultDir: path.join(rootDir, 'dup-tx-photos'),
      stagingDir: path.join(rootDir, 'dup-tx-stage'),
      discoveryPort: 48860,
      tcpPort: 0,
    });

    const r1 = await sender.sendItems({
      targetIp: '127.0.0.1',
      targetPort: rxInfo.tcpPort,
      items: [{ itemId: '1', category: 'report', filePath: fileA, fileName: 'Report_SHE.xlsx' }],
    });
    expect(r1.items[0].savedFileName).toBe('Report_SHE.xlsx');
    expect(r1.items[0].duplicateRenamed).toBe(false);

    // Second transfer with identical filename MUST NOT overwrite first file
    const r2 = await sender.sendItems({
      targetIp: '127.0.0.1',
      targetPort: rxInfo.tcpPort,
      items: [{ itemId: '2', category: 'report', filePath: fileB, fileName: 'Report_SHE.xlsx' }],
    });
    expect(r2.items[0].savedFileName).toBe('Report_SHE (1).xlsx');
    expect(r2.items[0].duplicateRenamed).toBe(true);

    expect(await sha256FileStream(path.join(rxReportsDir, 'Report_SHE.xlsx'))).toBe(hashA);
    expect(await sha256FileStream(path.join(rxReportsDir, 'Report_SHE (1).xlsx'))).toBe(hashB);
  });

  it('TEST WIN-3: Explicit Receiver Consent Rejection Aborts Transfer with Zero Files Saved', async () => {
    const srcFile = path.join(rootDir, 'secret.pdf');
    fs.writeFileSync(srcFile, buildFakePdfBuffer('Confidential'));
    const rxReportsDir = path.join(rootDir, 'rej-rx-reports');

    receiver = new LanShareEngine({
      deviceName: 'PC-Reject-RX',
      reportsVaultDir: rxReportsDir,
      photosVaultDir: path.join(rootDir, 'rej-rx-photos'),
      stagingDir: path.join(rootDir, 'rej-rx-stage'),
      discoveryPort: 48870,
      tcpPort: 0,
    });
    receiver.on('consent-request', (req) => receiver.respondToConsent(req.transferId, false));
    const rxInfo = await receiver.startReceiveMode();

    sender = new LanShareEngine({
      deviceName: 'PC-Reject-TX',
      reportsVaultDir: path.join(rootDir, 'rej-tx-reports'),
      photosVaultDir: path.join(rootDir, 'rej-tx-photos'),
      stagingDir: path.join(rootDir, 'rej-tx-stage'),
      discoveryPort: 48870,
      tcpPort: 0,
    });

    await expect(
      sender.sendItems({
        targetIp: '127.0.0.1',
        targetPort: rxInfo.tcpPort,
        items: [{ itemId: '1', category: 'report', filePath: srcFile, fileName: 'secret.pdf' }],
      })
    ).rejects.toThrow(/từ chối/i);

    expect(fs.readdirSync(rxReportsDir)).toEqual([]);
  });

  it('TEST WIN-4: Mid-Transfer Disconnect Cleans Up Partial Staging File & Tampered SHA-256 Rejected', async () => {
    const rxReportsDir = path.join(rootDir, 'disc-rx-reports');
    const rxStagingDir = path.join(rootDir, 'disc-rx-stage');
    receiver = new LanShareEngine({
      deviceName: 'PC-Disc-RX',
      reportsVaultDir: rxReportsDir,
      photosVaultDir: path.join(rootDir, 'disc-rx-photos'),
      stagingDir: rxStagingDir,
      discoveryPort: 48880,
      tcpPort: 0,
    });
    receiver.on('consent-request', (req) => receiver.respondToConsent(req.transferId, true));
    const rxInfo = await receiver.startReceiveMode();

    // 4a. Simulate raw sender sending WRONG SHA-256 for a file -> receiver MUST reject & delete staging temp
    const rxErrors = [];
    receiver.on('transfer-error', (e) => rxErrors.push(e));

    const writeLP = (sock, buf) => {
      const h = Buffer.allocUnsafe(4);
      h.writeUInt32BE(buf.length, 0);
      sock.write(Buffer.concat([h, buf]));
    };

    await new Promise((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: rxInfo.tcpPort }, () => {
        const ecdh = crypto.createECDH('prime256v1');
        ecdh.generateKeys();
        const myPub = ecdh.getPublicKey(null, 'uncompressed').toString('base64');
        writeLP(
          sock,
          Buffer.from(
            JSON.stringify({ proto: PROTO_VERSION, senderId: 'bad-1', senderName: 'TamperTest', senderPlatform: 'windows', pubKeyB64: myPub })
          )
        );
        let stage = 0;
        let aesKey;
        let acc = Buffer.alloc(0);
        sock.on('data', (chunk) => {
          acc = Buffer.concat([acc, chunk]);
          while (acc.length >= 4) {
            const len = acc.readUInt32BE(0);
            if (acc.length < 4 + len) break;
            const frame = acc.subarray(4, 4 + len);
            acc = acc.subarray(4 + len);
            if (stage === 0) {
              const ack = JSON.parse(frame.toString('utf8'));
              ({ aesKey } = deriveSessionSecrets(ecdh, myPub, ack.pubKeyB64));
              stage = 1;
              const offer = {
                type: 'OFFER',
                transferId: 'tr-tamper',
                items: [
                  {
                    itemId: 'bad1',
                    category: 'report',
                    fileName: 'tampered.pdf',
                    mimeType: 'application/pdf',
                    sizeBytes: 12,
                    sha256: '0'.repeat(64), // WRONG hash intentionally
                  },
                ],
              };
              writeLP(sock, encryptFrame(aesKey, 0x01, Buffer.from(JSON.stringify(offer))));
            } else if (stage === 1) {
              // Consent received -> send FILE_START + corrupted data + FILE_END
              stage = 2;
              writeLP(sock, encryptFrame(aesKey, 0x01, Buffer.from(JSON.stringify({ type: 'FILE_START', itemId: 'bad1' }))));
              writeLP(sock, encryptFrame(aesKey, 0x02, Buffer.from('%PDF-1.4-BAD')));
              writeLP(sock, encryptFrame(aesKey, 0x01, Buffer.from(JSON.stringify({ type: 'FILE_END', itemId: 'bad1' }))));
            } else {
              sock.end();
            }
          }
        });
        sock.on('close', resolve);
      });
    });

    await new Promise((r) => setTimeout(r, 150));
    expect(fs.readdirSync(rxReportsDir)).toEqual([]);
    expect(fs.readdirSync(rxStagingDir)).toEqual([]);
    expect(rxErrors.some((e) => /SHA-256/i.test(e.message))).toBe(true);

    // 4b. Simulate abrupt mid-transfer socket drop -> staging file cleaned up
    await new Promise((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: rxInfo.tcpPort }, () => {
        const ecdh = crypto.createECDH('prime256v1');
        ecdh.generateKeys();
        const myPub = ecdh.getPublicKey(null, 'uncompressed').toString('base64');
        writeLP(
          sock,
          Buffer.from(
            JSON.stringify({ proto: PROTO_VERSION, senderId: 'drop-1', senderName: 'DropTest', senderPlatform: 'windows', pubKeyB64: myPub })
          )
        );
        let stage = 0;
        let aesKey;
        let acc = Buffer.alloc(0);
        sock.on('data', (chunk) => {
          acc = Buffer.concat([acc, chunk]);
          while (acc.length >= 4) {
            const len = acc.readUInt32BE(0);
            if (acc.length < 4 + len) break;
            const frame = acc.subarray(4, 4 + len);
            acc = acc.subarray(4 + len);
            if (stage === 0) {
              const ack = JSON.parse(frame.toString('utf8'));
              ({ aesKey } = deriveSessionSecrets(ecdh, myPub, ack.pubKeyB64));
              stage = 1;
              const payload = Buffer.from('%PDF-1.4-PARTIAL-DATA');
              writeLP(
                sock,
                encryptFrame(
                  aesKey,
                  0x01,
                  Buffer.from(
                    JSON.stringify({
                      type: 'OFFER',
                      transferId: 'tr-drop',
                      items: [{ itemId: 'd1', category: 'report', fileName: 'dropped.pdf', sizeBytes: 10000, sha256: sha256Buf(payload) }],
                    })
                  )
                )
              );
            } else if (stage === 1) {
              stage = 2;
              writeLP(sock, encryptFrame(aesKey, 0x01, Buffer.from(JSON.stringify({ type: 'FILE_START', itemId: 'd1' }))));
              writeLP(sock, encryptFrame(aesKey, 0x02, Buffer.from('%PDF-1.4-PARTIAL')));
              // Abruptly destroy connection mid-stream!
              setTimeout(() => sock.destroy(), 30);
            }
          }
        });
        sock.on('close', resolve);
      });
    });

    await new Promise((r) => setTimeout(r, 150));
    expect(fs.readdirSync(rxReportsDir)).toEqual([]);
    expect(fs.readdirSync(rxStagingDir)).toEqual([]);
  });

  it('TEST WIN-5: Filename Sanitization, Extension Allowlist & Path Traversal Guard', () => {
    // Path traversal stripped to safe basename
    expect(sanitizeInboundFileName('../../Windows/System32/report.xlsx', 'report')).toBe('report.xlsx');
    expect(sanitizeInboundFileName('..\\..\\evil.pdf', 'report')).toBe('evil.pdf');

    // Disallowed executables/scripts rejected
    expect(() => sanitizeInboundFileName('malware.exe', 'report')).toThrow(/không được phép/i);
    expect(() => sanitizeInboundFileName('script.bat', 'report')).toThrow(/không được phép/i);
    expect(() => sanitizeInboundFileName('shell.ps1', 'unclassified_photo')).toThrow(/không được phép/i);
    expect(() => sanitizeInboundFileName('report.xlsx', 'unclassified_photo')).toThrow(/không được phép/i);

    // Root containment check
    const vaultDir = path.join(rootDir, 'vault-guard');
    fs.mkdirSync(vaultDir, { recursive: true });
    const resolved = resolveNonOverwritePath(vaultDir, 'valid.docx');
    expect(resolved.finalPath.startsWith(path.resolve(vaultDir) + path.sep)).toBe(true);
  });
});

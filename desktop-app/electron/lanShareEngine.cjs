/**
 * Ride Report Notes — Unified Direct LAN P2P Share Engine (Protocol: RRN-LAN-V1)
 *
 * Byte-for-byte wire compatible with Android Java `LanShareProtocol.java`!
 * Supports:
 *   - Windows <-> Windows
 *   - Windows <-> Android
 *   - Android <-> Android
 *
 * Security & Integrity Guarantees:
 *   - Zero Cloud / Zero Internet required (Local Wi-Fi & Phone Hotspot)
 *   - Ephemeral ECDH P-256 (prime256v1) + HKDF-SHA256 + AES-256-GCM authenticated encryption
 *   - 6-digit SAS verification code derived from shared secret + both public keys
 *   - Explicit Receiver Consent required (NEVER auto-accepts unknown devices)
 *   - Strict file name sanitization, extension allowlist & root-path containment
 *   - Non-overwrite collision handling ("name (1).ext")
 *   - Streaming 64 KB chunks + per-file SHA-256 verification (supports large reports)
 *   - Preserves original photo bytes (zero re-compression) & metadata; never deletes sender data
 */

const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const PROTO_VERSION = 'RRN-LAN-V1';
const DISCOVERY_PORT = 48731;
const MULTICAST_ADDR = '239.255.77.73';
const DEFAULT_TCP_PORT = 48732;
const CHUNK_SIZE = 64 * 1024;
const MAX_FRAME_BYTES = 1024 * 1024; // 1 MB max frame guard
const FRAME_KIND_JSON = 0x01;
const FRAME_KIND_CHUNK = 0x02;

const ALLOWED_REPORT_EXTS = new Set(['.doc', '.docx', '.xls', '.xlsx', '.pdf']);
const ALLOWED_PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic']);

function getLocalIPv4Addresses() {
  const ifaces = os.networkInterfaces();
  const out = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        out.push({ address: info.address, netmask: info.netmask, iface: name });
      }
    }
  }
  return out;
}

function computeBroadcastAddress(ip, mask) {
  const ipParts = ip.split('.').map(Number);
  const maskParts = mask.split('.').map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return '255.255.255.255';
  return ipParts.map((p, i) => (p | (~maskParts[i] & 255)) & 255).join('.');
}

function sanitizeInboundFileName(rawName, category) {
  const base = path.basename(String(rawName || '').replace(/\\/g, '/')).trim();
  const cleaned = base
    .replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 140);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Tên tệp không hợp lệ.');
  }
  const ext = path.extname(cleaned).toLowerCase();
  if (category === 'report') {
    if (!ALLOWED_REPORT_EXTS.has(ext)) {
      throw new Error(`Định dạng báo cáo không được phép: ${ext || '(không rõ)'}`);
    }
  } else if (category === 'unclassified_photo') {
    if (!ALLOWED_PHOTO_EXTS.has(ext)) {
      throw new Error(`Định dạng ảnh không được phép: ${ext || '(không rõ)'}`);
    }
  } else {
    throw new Error(`Loại dữ liệu không hợp lệ: ${category}`);
  }
  return cleaned;
}

function resolveNonOverwritePath(dir, safeFileName) {
  const resolvedDir = path.resolve(dir);
  const ext = path.extname(safeFileName);
  const stem = safeFileName.slice(0, safeFileName.length - ext.length);
  let candidate = safeFileName;
  let counter = 1;
  while (fs.existsSync(path.join(resolvedDir, candidate))) {
    candidate = `${stem} (${counter})${ext}`;
    counter++;
  }
  const finalPath = path.resolve(resolvedDir, candidate);
  if (!finalPath.startsWith(resolvedDir + path.sep)) {
    throw new Error('Vi phạm đường dẫn lưu trữ cho phép (Path Traversal).');
  }
  return { finalPath, savedFileName: candidate, duplicateRenamed: counter > 1 };
}

function sha256FileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest('hex')));
    rs.on('error', reject);
  });
}

function deriveSessionSecrets(ecdh, myPubB64, peerPubB64) {
  const peerPubBuf = Buffer.from(peerPubB64, 'base64');
  if (peerPubBuf.length !== 65 || peerPubBuf[0] !== 0x04) {
    throw new Error('Khóa công khai ECDH P-256 không hợp lệ.');
  }
  const sharedSecret = ecdh.computeSecret(peerPubBuf);
  const sorted = [myPubB64, peerPubB64].sort();
  const infoKey = Buffer.from(`RRN-LAN-V1-KEY:${sorted[0]}:${sorted[1]}`, 'utf8');
  const salt = Buffer.from('RRN-LAN-V1-SALT', 'utf8');
  const aesKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, infoKey, 32));

  const sasHash = crypto
    .createHash('sha256')
    .update('RRN-LAN-V1-SAS:')
    .update(sharedSecret)
    .update(':')
    .update(sorted[0])
    .update(':')
    .update(sorted[1])
    .digest();
  const sasNum = sasHash.readUInt32BE(0) % 1000000;
  const sasCode = String(sasNum).padStart(6, '0');
  return { aesKey, sasCode };
}

function encryptFrame(aesKey, frameKind, payloadBuf) {
  const iv = crypto.randomBytes(12);
  const plain = Buffer.concat([Buffer.from([frameKind]), payloadBuf]);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag(); // 16 bytes
  return Buffer.concat([iv, enc, tag]);
}

function decryptFrame(aesKey, frameBuf) {
  if (frameBuf.length < 12 + 16 + 1) {
    throw new Error('Gói mã hóa không hợp lệ (quá ngắn).');
  }
  const iv = frameBuf.subarray(0, 12);
  const tag = frameBuf.subarray(frameBuf.length - 16);
  const enc = frameBuf.subarray(12, frameBuf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(enc), decipher.final()]);
  return {
    frameKind: plain[0],
    body: plain.subarray(1),
  };
}

class FramedSocketReader {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.queue = [];
    this.waiters = [];
    this.closedErr = null;

    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on('error', (err) => this.fail(err));
    socket.on('close', () => this.fail(new Error('Kết nối đã bị ngắt giữa chừng.')));
  }

  drain() {
    while (this.buffer.length >= 4) {
      const len = this.buffer.readUInt32BE(0);
      if (len === 0 || len > MAX_FRAME_BYTES) {
        this.fail(new Error(`Kích thước khung dữ liệu không hợp lệ (${len}).`));
        this.socket.destroy();
        return;
      }
      if (this.buffer.length < 4 + len) return;
      const frame = this.buffer.subarray(4, 4 + len);
      this.buffer = this.buffer.subarray(4 + len);
      if (this.waiters.length > 0) {
        const w = this.waiters.shift();
        w.resolve(frame);
      } else {
        this.queue.push(frame);
      }
    }
  }

  fail(err) {
    if (this.closedErr) return;
    this.closedErr = err;
    while (this.waiters.length > 0) {
      this.waiters.shift().reject(err);
    }
  }

  nextFrame(timeoutMs = 60000) {
    if (this.queue.length > 0) return Promise.resolve(this.queue.shift());
    if (this.closedErr) return Promise.reject(this.closedErr);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('Quá thời gian chờ phản hồi từ thiết bị đối tác.'));
      }, timeoutMs);
      const waiter = {
        resolve: (frame) => {
          clearTimeout(timer);
          resolve(frame);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      this.waiters.push(waiter);
    });
  }
}

function writeLengthPrefixed(socket, payloadBuf) {
  return new Promise((resolve, reject) => {
    const header = Buffer.allocUnsafe(4);
    header.writeUInt32BE(payloadBuf.length, 0);
    const ok = socket.write(Buffer.concat([header, payloadBuf]), (err) => {
      if (err) reject(err);
      else resolve();
    });
    if (!ok) {
      socket.once('drain', () => {});
    }
  });
}

class LanShareEngine extends EventEmitter {
  constructor({
    deviceName,
    platform = 'windows',
    appVersion = '2.3.0',
    reportsVaultDir,
    photosVaultDir,
    stagingDir,
    discoveryPort = DISCOVERY_PORT,
    tcpPort = 0, // 0 = auto bind (uses DEFAULT_TCP_PORT when explicitly passed)
    onReportReceived,
    onPhotoReceived,
  }) {
    super();
    this.deviceId = `dev-${crypto.randomBytes(6).toString('hex')}`;
    this.deviceName = deviceName || os.hostname() || 'Windows Desktop';
    this.platform = platform;
    this.appVersion = appVersion;
    this.reportsVaultDir = path.resolve(reportsVaultDir);
    this.photosVaultDir = path.resolve(photosVaultDir);
    this.stagingDir = path.resolve(stagingDir);
    this.discoveryPort = discoveryPort;
    this.preferredTcpPort = tcpPort;
    this.onReportReceived = onReportReceived || (async () => {});
    this.onPhotoReceived = onPhotoReceived || (async () => {});

    fs.mkdirSync(this.reportsVaultDir, { recursive: true });
    fs.mkdirSync(this.photosVaultDir, { recursive: true });
    fs.mkdirSync(this.stagingDir, { recursive: true });

    this.tcpServer = null;
    this.boundTcpPort = 0;
    this.beaconSocket = null;
    this.beaconTimer = null;
    this.receiveActive = false;

    this.discoverSocket = null;
    this.discoverCleanupTimer = null;
    this.discoveredPeers = new Map();

    // Pending explicit user consent requests: transferId -> { resolve }
    this.pendingConsents = new Map();
    this.activeSockets = new Set();
  }

  getLocalInfo() {
    return {
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      platform: this.platform,
      receiveActive: this.receiveActive,
      tcpPort: this.boundTcpPort,
      addresses: getLocalIPv4Addresses().map((a) => a.address),
    };
  }

  /* ==================== RECEIVE MODE ==================== */

  async startReceiveMode() {
    if (this.receiveActive) return this.getLocalInfo();

    // 1. Start TCP listener
    await new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        this.handleIncomingConnection(socket).catch((err) => {
          this.emit('transfer-error', { direction: 'receive', message: err.message });
        });
      });
      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE' && this.preferredTcpPort !== 0) {
          server.listen(0, '0.0.0.0');
        } else {
          reject(err);
        }
      });
      server.listen(this.preferredTcpPort, '0.0.0.0', () => {
        this.tcpServer = server;
        this.boundTcpPort = server.address().port;
        resolve();
      });
    });

    this.receiveActive = true;

    // 2. Start UDP multicast + broadcast beacon so nearby Android & Windows devices discover us
    try {
      const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udp.on('error', () => {});
      await new Promise((resolve) => udp.bind(0, resolve));
      udp.setBroadcast(true);
      this.beaconSocket = udp;

      const sendBeacon = () => {
        if (!this.receiveActive || !this.beaconSocket) return;
        const payload = Buffer.from(
          JSON.stringify({
            proto: PROTO_VERSION,
            deviceId: this.deviceId,
            deviceName: this.deviceName,
            platform: this.platform,
            appVersion: this.appVersion,
            tcpPort: this.boundTcpPort,
            receiveMode: true,
          }),
          'utf8'
        );
        // Send to multicast group
        this.beaconSocket.send(payload, this.discoveryPort, MULTICAST_ADDR, () => {});
        // Send to global & subnet broadcasts (helps Android Hotspot / routers filtering multicast)
        this.beaconSocket.send(payload, this.discoveryPort, '255.255.255.255', () => {});
        for (const iface of getLocalIPv4Addresses()) {
          const bcast = computeBroadcastAddress(iface.address, iface.netmask);
          if (bcast !== '255.255.255.255') {
            this.beaconSocket.send(payload, this.discoveryPort, bcast, () => {});
          }
        }
      };

      sendBeacon();
      this.beaconTimer = setInterval(sendBeacon, 1500);
    } catch {
      // Even if UDP fails on restricted firewall, direct IP:Port receive still works
    }

    this.emit('receive-state', this.getLocalInfo());
    return this.getLocalInfo();
  }

  async stopReceiveMode() {
    this.receiveActive = false;
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    if (this.beaconSocket) {
      try {
        this.beaconSocket.close();
      } catch {}
      this.beaconSocket = null;
    }
    for (const [tid, pending] of this.pendingConsents.entries()) {
      pending.resolve(false);
      this.pendingConsents.delete(tid);
    }
    for (const s of this.activeSockets) {
      try {
        s.destroy();
      } catch {}
    }
    this.activeSockets.clear();
    if (this.tcpServer) {
      await new Promise((resolve) => this.tcpServer.close(resolve));
      this.tcpServer = null;
      this.boundTcpPort = 0;
    }
    this.emit('receive-state', this.getLocalInfo());
  }

  respondToConsent(transferId, accepted) {
    const pending = this.pendingConsents.get(transferId);
    if (!pending) return false;
    this.pendingConsents.delete(transferId);
    pending.resolve(Boolean(accepted));
    return true;
  }

  async handleIncomingConnection(socket) {
    socket.setNoDelay(true);
    this.activeSockets.add(socket);
    const reader = new FramedSocketReader(socket);
    let currentStagingFile = null;

    try {
      // 1. Plaintext HELLO <-> HELLO_ACK ephemeral ECDH P-256 key exchange
      const helloRaw = await reader.nextFrame(15000);
      const hello = JSON.parse(helloRaw.toString('utf8'));
      if (hello.proto !== PROTO_VERSION || !hello.pubKeyB64) {
        throw new Error('Giao thức kết nối không tương thích.');
      }

      const ecdh = crypto.createECDH('prime256v1');
      ecdh.generateKeys();
      const myPubB64 = ecdh.getPublicKey(null, 'uncompressed').toString('base64');

      await writeLengthPrefixed(
        socket,
        Buffer.from(
          JSON.stringify({
            proto: PROTO_VERSION,
            receiverId: this.deviceId,
            receiverName: this.deviceName,
            receiverPlatform: this.platform,
            pubKeyB64: myPubB64,
          }),
          'utf8'
        )
      );

      const { aesKey, sasCode } = deriveSessionSecrets(ecdh, myPubB64, hello.pubKeyB64);

      const readEncryptedJson = async (timeoutMs = 60000) => {
        const frame = await reader.nextFrame(timeoutMs);
        const dec = decryptFrame(aesKey, frame);
        if (dec.frameKind !== FRAME_KIND_JSON) {
          throw new Error('Nhận sai loại khung điều khiển.');
        }
        return JSON.parse(dec.body.toString('utf8'));
      };

      const sendEncryptedJson = async (obj) => {
        const enc = encryptFrame(aesKey, FRAME_KIND_JSON, Buffer.from(JSON.stringify(obj), 'utf8'));
        await writeLengthPrefixed(socket, enc);
      };

      // 2. Receive encrypted OFFER
      const offer = await readEncryptedJson(20000);
      if (offer.type !== 'OFFER' || !Array.isArray(offer.items) || offer.items.length === 0) {
        throw new Error('Đề nghị truyền dữ liệu không hợp lệ.');
      }

      // Validate every offered file name & category BEFORE asking user consent
      const sanitizedOfferItems = offer.items.map((item) => ({
        ...item,
        safeName: sanitizeInboundFileName(item.fileName, item.category),
      }));

      // 3. Explicit Receiver Consent — NEVER auto-accept!
      const transferId = offer.transferId || `tr-${Date.now()}`;
      const totalBytes = sanitizedOfferItems.reduce((s, i) => s + Number(i.sizeBytes || 0), 0);

      const consentPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.pendingConsents.delete(transferId);
          resolve(false);
        }, 60000);
        this.pendingConsents.set(transferId, {
          resolve: (accepted) => {
            clearTimeout(timer);
            resolve(accepted);
          },
        });
      });

      this.emit('consent-request', {
        transferId,
        sasCode,
        senderName: offer.senderName || hello.senderName || 'Thiết bị không rõ',
        senderPlatform: offer.senderPlatform || hello.senderPlatform || 'unknown',
        senderIp: socket.remoteAddress || '',
        totalBytes,
        items: sanitizedOfferItems.map((i) => ({
          itemId: i.itemId,
          category: i.category,
          fileName: i.safeName,
          sizeBytes: Number(i.sizeBytes || 0),
        })),
      });

      const accepted = await consentPromise;
      await sendEncryptedJson({
        type: 'CONSENT',
        transferId,
        accepted,
        reason: accepted ? 'OK' : 'Người nhận đã từ chối kết nối.',
      });

      if (!accepted) {
        socket.end();
        return;
      }

      // 4. Receive each file via encrypted 64KB chunk stream + verify SHA-256
      let transferredTotal = 0;
      const receivedSummary = [];

      for (let idx = 0; idx < sanitizedOfferItems.length; idx++) {
        const expected = sanitizedOfferItems[idx];
        const startMsg = await readEncryptedJson(30000);
        if (startMsg.type !== 'FILE_START' || startMsg.itemId !== expected.itemId) {
          throw new Error('Thứ tự tệp truyền không khớp.');
        }

        const stagePath = path.join(
          this.stagingDir,
          `stage-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.tmp`
        );
        currentStagingFile = stagePath;
        const ws = fs.createWriteStream(stagePath);
        const hash = crypto.createHash('sha256');
        let fileBytes = 0;

        try {
          while (true) {
            const rawFrame = await reader.nextFrame(45000);
            const dec = decryptFrame(aesKey, rawFrame);
            if (dec.frameKind === FRAME_KIND_CHUNK) {
              hash.update(dec.body);
              fileBytes += dec.body.length;
              transferredTotal += dec.body.length;
              if (!ws.write(dec.body)) {
                await new Promise((res) => ws.once('drain', res));
              }
              this.emit('transfer-progress', {
                direction: 'receive',
                transferId,
                currentFile: expected.safeName,
                fileIndex: idx + 1,
                totalFiles: sanitizedOfferItems.length,
                transferredBytes: transferredTotal,
                totalBytes,
                percent: totalBytes > 0 ? Math.min(100, Math.round((transferredTotal / totalBytes) * 100)) : 100,
              });
            } else if (dec.frameKind === FRAME_KIND_JSON) {
              const ctrl = JSON.parse(dec.body.toString('utf8'));
              if (ctrl.type === 'FILE_END' && ctrl.itemId === expected.itemId) {
                break;
              }
              throw new Error(`Tín hiệu kết thúc tệp không hợp lệ (${ctrl.type}).`);
            }
          }
          await new Promise((res, rej) => {
            ws.end((err) => (err ? rej(err) : res()));
          });
        } catch (streamErr) {
          ws.destroy();
          throw streamErr;
        }

        const actualSha256 = hash.digest('hex');
        if (actualSha256 !== String(expected.sha256 || '').toLowerCase() || fileBytes !== Number(expected.sizeBytes)) {
          fs.rmSync(stagePath, { force: true });
          currentStagingFile = null;
          await sendEncryptedJson({
            type: 'FILE_ACK',
            itemId: expected.itemId,
            ok: false,
            error: 'Mã kiểm tra toàn vẹn SHA-256 không khớp!',
          });
          throw new Error(`Lỗi toàn vẹn SHA-256 cho tệp ${expected.safeName}.`);
        }

        // Move atomically into strictly scoped target vault (NEVER overwrites existing files!)
        const targetDir =
          expected.category === 'report' ? this.reportsVaultDir : this.photosVaultDir;
        const { finalPath, savedFileName, duplicateRenamed } = resolveNonOverwritePath(
          targetDir,
          expected.safeName
        );
        fs.renameSync(stagePath, finalPath);
        currentStagingFile = null;

        const record = {
          itemId: expected.itemId,
          category: expected.category,
          fileName: savedFileName,
          originalName: expected.metadata?.originalName || expected.safeName,
          filePath: finalPath,
          mimeType: expected.mimeType || 'application/octet-stream',
          sizeBytes: fileBytes,
          sha256: actualSha256,
          duplicateRenamed,
          senderName: offer.senderName || hello.senderName || '',
          senderPlatform: offer.senderPlatform || hello.senderPlatform || '',
          metadata: expected.metadata || {},
          receivedAt: Date.now(),
        };

        if (expected.category === 'report') {
          await this.onReportReceived(record);
        } else {
          await this.onPhotoReceived(record);
        }

        receivedSummary.push(record);
        await sendEncryptedJson({
          type: 'FILE_ACK',
          itemId: expected.itemId,
          ok: true,
          verifiedSha256: actualSha256,
          savedFileName,
          duplicateRenamed,
        });
      }

      const completeMsg = await readEncryptedJson(15000);
      if (completeMsg.type === 'COMPLETE') {
        await sendEncryptedJson({ type: 'COMPLETE_ACK', ok: true });
      }

      this.emit('transfer-complete', {
        direction: 'receive',
        transferId,
        sasCode,
        senderName: offer.senderName || hello.senderName || '',
        items: receivedSummary,
        totalBytes: transferredTotal,
      });
      socket.end();
    } catch (err) {
      if (currentStagingFile && fs.existsSync(currentStagingFile)) {
        try {
          fs.rmSync(currentStagingFile, { force: true });
        } catch {}
      }
      this.emit('transfer-error', {
        direction: 'receive',
        message: err instanceof Error ? err.message : 'Lỗi khi nhận dữ liệu.',
      });
      socket.destroy();
    } finally {
      this.activeSockets.delete(socket);
    }
  }

  /* ==================== DISCOVERY (SENDER) ==================== */

  async startDiscovery() {
    if (this.discoverSocket) return this.getDiscoveredPeers();

    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('error', () => {});
    udp.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString('utf8'));
        if (data.proto !== PROTO_VERSION || !data.receiveMode || data.deviceId === this.deviceId) {
          return;
        }
        this.discoveredPeers.set(data.deviceId, {
          deviceId: data.deviceId,
          deviceName: String(data.deviceName || 'Unknown Device').slice(0, 80),
          platform: data.platform === 'android' ? 'android' : 'windows',
          appVersion: String(data.appVersion || ''),
          ip: rinfo.address,
          tcpPort: Number(data.tcpPort || DEFAULT_TCP_PORT),
          lastSeenAt: Date.now(),
        });
        this.emit('peers-updated', this.getDiscoveredPeers());
      } catch {
        // ignore malformed packets
      }
    });

    await new Promise((resolve, reject) => {
      udp.bind(this.discoveryPort, () => {
        try {
          udp.addMembership(MULTICAST_ADDR);
        } catch {
          // broadcast still works if multicast group cannot be joined
        }
        resolve();
      });
      udp.once('error', reject);
    });

    this.discoverSocket = udp;
    this.discoverCleanupTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.discoveredPeers.entries()) {
        if (now - peer.lastSeenAt > 6000) {
          this.discoveredPeers.delete(id);
          changed = true;
        }
      }
      if (changed) this.emit('peers-updated', this.getDiscoveredPeers());
    }, 2000);

    return this.getDiscoveredPeers();
  }

  stopDiscovery() {
    if (this.discoverCleanupTimer) {
      clearInterval(this.discoverCleanupTimer);
      this.discoverCleanupTimer = null;
    }
    if (this.discoverSocket) {
      try {
        this.discoverSocket.close();
      } catch {}
      this.discoverSocket = null;
    }
    this.discoveredPeers.clear();
  }

  getDiscoveredPeers() {
    return Array.from(this.discoveredPeers.values()).sort((a, b) =>
      a.deviceName.localeCompare(b.deviceName)
    );
  }

  /* ==================== SEND FILES ==================== */

  async sendItems({ targetIp, targetPort, items }) {
    if (!targetIp || !targetPort) {
      throw new Error('Thiếu địa chỉ IP hoặc cổng của thiết bị nhận.');
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('Vui lòng chọn ít nhất 1 tệp báo cáo hoặc ảnh để chia sẻ.');
    }

    // Pre-compute SHA-256 & sizes cleanly before connecting (read-only on sender files; NEVER deletes sender files!)
    const prepared = [];
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (!item.filePath || !fs.existsSync(item.filePath)) {
        throw new Error(`Không tìm thấy tệp cần gửi: ${item.fileName || item.filePath}`);
      }
      const stat = fs.statSync(item.filePath);
      const safeName = sanitizeInboundFileName(item.fileName || path.basename(item.filePath), item.category);
      const sha256 = item.sha256 || (await sha256FileStream(item.filePath));
      prepared.push({
        itemId: item.itemId || `item-${idx + 1}`,
        category: item.category,
        filePath: item.filePath,
        fileName: safeName,
        mimeType: item.mimeType || 'application/octet-stream',
        sizeBytes: stat.size,
        sha256,
        metadata: item.metadata || {},
      });
    }

    const totalBytes = prepared.reduce((s, i) => s + i.sizeBytes, 0);
    const transferId = `tr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    const socket = await new Promise((resolve, reject) => {
      const s = net.createConnection({ host: targetIp, port: Number(targetPort) });
      const timer = setTimeout(() => {
        s.destroy();
        reject(new Error('Không thể kết nối tới thiết bị nhận. Kiểm tra cả hai thiết bị đang cùng mạng Wi-Fi và đã bật Chế độ nhận.'));
      }, 15000);
      s.once('connect', () => {
        clearTimeout(timer);
        s.setNoDelay(true);
        resolve(s);
      });
      s.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Lỗi kết nối tới thiết bị nhận: ${err.message}`));
      });
    });

    this.activeSockets.add(socket);
    const reader = new FramedSocketReader(socket);

    try {
      // 1. ECDH P-256 Key Exchange
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.generateKeys();
      const myPubB64 = ecdh.getPublicKey(null, 'uncompressed').toString('base64');

      await writeLengthPrefixed(
        socket,
        Buffer.from(
          JSON.stringify({
            proto: PROTO_VERSION,
            senderId: this.deviceId,
            senderName: this.deviceName,
            senderPlatform: this.platform,
            pubKeyB64: myPubB64,
          }),
          'utf8'
        )
      );

      const ackRaw = await reader.nextFrame(15000);
      const ack = JSON.parse(ackRaw.toString('utf8'));
      if (ack.proto !== PROTO_VERSION || !ack.pubKeyB64) {
        throw new Error('Thiết bị nhận phản hồi không hợp lệ.');
      }

      const { aesKey, sasCode } = deriveSessionSecrets(ecdh, myPubB64, ack.pubKeyB64);

      const sendEncryptedJson = async (obj) => {
        const enc = encryptFrame(aesKey, FRAME_KIND_JSON, Buffer.from(JSON.stringify(obj), 'utf8'));
        await writeLengthPrefixed(socket, enc);
      };
      const readEncryptedJson = async (timeoutMs = 65000) => {
        const frame = await reader.nextFrame(timeoutMs);
        const dec = decryptFrame(aesKey, frame);
        if (dec.frameKind !== FRAME_KIND_JSON) throw new Error('Nhận sai loại khung phản hồi.');
        return JSON.parse(dec.body.toString('utf8'));
      };

      // 2. Send encrypted OFFER & wait for explicit Receiver Consent
      this.emit('send-awaiting-consent', {
        transferId,
        sasCode,
        receiverName: ack.receiverName || targetIp,
        receiverPlatform: ack.receiverPlatform || 'unknown',
        totalFiles: prepared.length,
        totalBytes,
      });

      await sendEncryptedJson({
        type: 'OFFER',
        transferId,
        sasCode,
        senderName: this.deviceName,
        senderPlatform: this.platform,
        items: prepared.map(({ filePath: _fp, ...meta }) => meta),
      });

      const consent = await readEncryptedJson(65000);
      if (consent.type !== 'CONSENT' || !consent.accepted) {
        throw new Error(consent.reason || 'Thiết bị nhận đã từ chối nhận dữ liệu.');
      }

      // 3. Stream each file in encrypted 64 KB chunks
      let transferredTotal = 0;
      const results = [];

      for (let idx = 0; idx < prepared.length; idx++) {
        const item = prepared[idx];
        await sendEncryptedJson({ type: 'FILE_START', itemId: item.itemId });

        const fd = fs.openSync(item.filePath, 'r');
        const buf = Buffer.allocUnsafe(CHUNK_SIZE);
        try {
          let bytesRead = 0;
          while ((bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, null)) > 0) {
            const slice = buf.subarray(0, bytesRead);
            const enc = encryptFrame(aesKey, FRAME_KIND_CHUNK, slice);
            await writeLengthPrefixed(socket, enc);
            transferredTotal += bytesRead;
            this.emit('transfer-progress', {
              direction: 'send',
              transferId,
              currentFile: item.fileName,
              fileIndex: idx + 1,
              totalFiles: prepared.length,
              transferredBytes: transferredTotal,
              totalBytes,
              percent: totalBytes > 0 ? Math.min(100, Math.round((transferredTotal / totalBytes) * 100)) : 100,
            });
          }
        } finally {
          fs.closeSync(fd);
        }

        await sendEncryptedJson({ type: 'FILE_END', itemId: item.itemId });
        const fileAck = await readEncryptedJson(30000);
        if (fileAck.type !== 'FILE_ACK' || !fileAck.ok || fileAck.verifiedSha256 !== item.sha256) {
          throw new Error(fileAck.error || `Xác minh SHA-256 thất bại cho tệp ${item.fileName}.`);
        }
        results.push({
          itemId: item.itemId,
          fileName: item.fileName,
          savedFileName: fileAck.savedFileName,
          sha256: fileAck.verifiedSha256,
          duplicateRenamed: Boolean(fileAck.duplicateRenamed),
          sizeBytes: item.sizeBytes,
        });
      }

      await sendEncryptedJson({ type: 'COMPLETE', transferId });
      await readEncryptedJson(15000).catch(() => {});
      socket.end();

      const summary = {
        ok: true,
        transferId,
        sasCode,
        receiverName: ack.receiverName || targetIp,
        totalBytes: transferredTotal,
        items: results,
      };
      this.emit('transfer-complete', { direction: 'send', ...summary });
      return summary;
    } catch (err) {
      socket.destroy();
      const message = err instanceof Error ? err.message : 'Truyền dữ liệu thất bại.';
      this.emit('transfer-error', { direction: 'send', transferId, message });
      throw new Error(message);
    } finally {
      this.activeSockets.delete(socket);
    }
  }

  async shutdown() {
    this.stopDiscovery();
    await this.stopReceiveMode();
  }
}

module.exports = {
  LanShareEngine,
  PROTO_VERSION,
  DISCOVERY_PORT,
  DEFAULT_TCP_PORT,
  MULTICAST_ADDR,
  sanitizeInboundFileName,
  resolveNonOverwritePath,
  sha256FileStream,
  deriveSessionSecrets,
  encryptFrame,
  decryptFrame,
};

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const initSqlJs = require('sql.js');

const CURRENT_SCHEMA_VERSION = 1;

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function writeFileAtomically(targetPath, dataBuffer) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeSync(fd, dataBuffer);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, targetPath);
}

function copyDirRecursive(srcDir, destDir, manifestFiles, baseRel = '') {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const relPath = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, manifestFiles, relPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      manifestFiles[relPath] = {
        sizeBytes: fs.statSync(destPath).size,
        sha256: sha256File(destPath),
      };
    }
  }
}

class DesktopSqliteStore {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.dataDir = path.join(userDataDir, 'data');
    this.photosDir = path.join(userDataDir, 'photos');
    this.backupsDir = path.join(userDataDir, 'backups');
    this.configPath = path.join(userDataDir, 'user-config.json');
    this.dbPath = path.join(this.dataDir, 'ride_report_notes.sqlite');
    this.SQL = null;
    this.db = null;
    this.writeChain = Promise.resolve();
    this.activeWrites = 0;
    this.closed = false;
  }

  async initialize() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.photosDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });

    this.SQL = await initSqlJs();
    if (fs.existsSync(this.dbPath)) {
      const existingBytes = fs.readFileSync(this.dbPath);
      this.db = new this.SQL.Database(existingBytes);
    } else {
      this.db = new this.SQL.Database();
    }

    this.db.run('PRAGMA foreign_keys = ON;');
    this.db.run(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS desktop_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS renderer_snapshots (
        id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        reports_count INTEGER NOT NULL DEFAULT 0,
        findings_count INTEGER NOT NULL DEFAULT 0,
        photos_count INTEGER NOT NULL DEFAULT 0,
        saved_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS update_audit_log (
        id TEXT PRIMARY KEY,
        from_version TEXT NOT NULL,
        to_version TEXT NOT NULL,
        status TEXT NOT NULL,
        backup_path TEXT,
        message TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS received_reports (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        original_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL,
        sender_name TEXT DEFAULT '',
        sender_platform TEXT DEFAULT '',
        received_at INTEGER NOT NULL
      );
    `);

    const stmt = this.db.prepare('SELECT MAX(version) AS v FROM schema_migrations');
    let curVersion = 0;
    if (stmt.step()) {
      const row = stmt.getAsObject();
      curVersion = Number(row.v || 0);
    }
    stmt.free();

    if (curVersion < CURRENT_SCHEMA_VERSION) {
      this.db.run(
        'INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        [CURRENT_SCHEMA_VERSION, Date.now()]
      );
    }

    await this.enqueueWrite(() => this.persistToDiskSync());
    return this.verifyIntegrity();
  }

  enqueueWrite(taskFn) {
    if (this.closed) {
      return Promise.reject(new Error('SQLite store is closed.'));
    }
    const run = this.writeChain.then(async () => {
      this.activeWrites++;
      try {
        return await taskFn();
      } finally {
        this.activeWrites--;
      }
    });
    this.writeChain = run.catch(() => {});
    return run;
  }

  async waitForWritesIdle(timeoutMs = 10000) {
    const start = Date.now();
    await this.writeChain;
    while (this.activeWrites > 0) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('Hết thời gian chờ các tác vụ ghi dữ liệu hoàn tất.');
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  persistToDiskSync() {
    if (!this.db) throw new Error('SQLite database chưa được khởi tạo.');
    const exported = Buffer.from(this.db.export());
    writeFileAtomically(this.dbPath, exported);
  }

  verifyIntegrity() {
    if (!this.db) {
      return {
        ok: false,
        message: 'Database chưa khởi tạo.',
        schemaVersion: 0,
        dbSizeBytes: 0,
      };
    }
    const res = this.db.exec('PRAGMA integrity_check;');
    const msg = res?.[0]?.values?.[0]?.[0] ? String(res[0].values[0][0]) : 'unknown';
    const ok = msg.toLowerCase() === 'ok';
    const dbSizeBytes = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;
    return {
      ok,
      message: msg,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      dbSizeBytes,
      dbPath: this.dbPath,
    };
  }

  async saveRendererSnapshot(snapshot) {
    return this.enqueueWrite(() => {
      const payload = JSON.stringify(snapshot || {});
      const reportsCount = Array.isArray(snapshot?.reports) ? snapshot.reports.length : 0;
      const findingsCount = Array.isArray(snapshot?.findings) ? snapshot.findings.length : 0;
      const photosCount = Array.isArray(snapshot?.photos) ? snapshot.photos.length : 0;
      this.db.run(
        `INSERT OR REPLACE INTO renderer_snapshots
         (id, payload_json, reports_count, findings_count, photos_count, saved_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ['latest', payload, reportsCount, findingsCount, photosCount, Date.now()]
      );
      this.persistToDiskSync();
      return { ok: true, reportsCount, findingsCount, photosCount };
    });
  }

  getLatestRendererSnapshot() {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      'SELECT payload_json, reports_count, findings_count, photos_count, saved_at FROM renderer_snapshots WHERE id = ?'
    );
    stmt.bind(['latest']);
    let out = null;
    if (stmt.step()) {
      const row = stmt.getAsObject();
      out = {
        payload: JSON.parse(String(row.payload_json || '{}')),
        reportsCount: Number(row.reports_count || 0),
        findingsCount: Number(row.findings_count || 0),
        photosCount: Number(row.photos_count || 0),
        savedAt: Number(row.saved_at || 0),
      };
    }
    stmt.free();
    return out;
  }

  async setSetting(key, value) {
    return this.enqueueWrite(() => {
      this.db.run(
        'INSERT OR REPLACE INTO desktop_settings (key, value, updated_at) VALUES (?, ?, ?)',
        [String(key), String(value), Date.now()]
      );
      this.persistToDiskSync();
    });
  }

  getSetting(key) {
    if (!this.db) return null;
    const stmt = this.db.prepare('SELECT value FROM desktop_settings WHERE key = ?');
    stmt.bind([String(key)]);
    let val = null;
    if (stmt.step()) {
      val = String(stmt.getAsObject().value);
    }
    stmt.free();
    return val;
  }

  async recordUpdateAudit({ fromVersion, toVersion, status, backupPath, message }) {
    return this.enqueueWrite(() => {
      this.db.run(
        `INSERT INTO update_audit_log
         (id, from_version, to_version, status, backup_path, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          `upd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fromVersion,
          toVersion,
          status,
          backupPath || null,
          message || null,
          Date.now(),
        ]
      );
      this.persistToDiskSync();
    });
  }

  getUpdateHistory(limit = 10) {
    if (!this.db) return [];
    const stmt = this.db.prepare(
      'SELECT id, from_version, to_version, status, backup_path, message, created_at FROM update_audit_log ORDER BY created_at DESC LIMIT ?'
    );
    stmt.bind([limit]);
    const list = [];
    while (stmt.step()) {
      const r = stmt.getAsObject();
      list.push({
        id: String(r.id),
        fromVersion: String(r.from_version),
        toVersion: String(r.to_version),
        status: String(r.status),
        backupPath: r.backup_path ? String(r.backup_path) : null,
        message: r.message ? String(r.message) : null,
        createdAt: Number(r.created_at),
      });
    }
    stmt.free();
    return list;
  }

  /**
   * Pre-update migration backup:
   * 1. Waits until ZERO active writes remain.
   * 2. Verifies SQLite PRAGMA integrity_check === 'ok'.
   * 3. Copies SQLite DB, photos/, and user-config.json to a brand-new timestamped folder.
   * 4. Writes SHA-256 manifest.json so every backed-up artifact is verifiable.
   */
  async createPreUpdateBackup(currentVersion, targetVersion) {
    await this.waitForWritesIdle();
    await this.enqueueWrite(() => this.persistToDiskSync());

    const integrity = this.verifyIntegrity();
    if (!integrity.ok) {
      throw new Error(`Kiểm tra toàn vẹn SQLite thất bại (${integrity.message}). Hủy cập nhật để bảo vệ dữ liệu.`);
    }

    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const folderName = `pre-update-v${currentVersion}-to-v${targetVersion}-${ts}`;
    const backupDir = path.join(this.backupsDir, folderName);
    fs.mkdirSync(backupDir, { recursive: true });

    const files = {};
    const dbDest = path.join(backupDir, 'ride_report_notes.sqlite');
    fs.copyFileSync(this.dbPath, dbDest);
    files['ride_report_notes.sqlite'] = {
      sizeBytes: fs.statSync(dbDest).size,
      sha256: sha256File(dbDest),
    };

    if (fs.existsSync(this.configPath)) {
      const cfgDest = path.join(backupDir, 'user-config.json');
      fs.copyFileSync(this.configPath, cfgDest);
      files['user-config.json'] = {
        sizeBytes: fs.statSync(cfgDest).size,
        sha256: sha256File(cfgDest),
      };
    }

    copyDirRecursive(this.photosDir, path.join(backupDir, 'photos'), files, 'photos');

    const manifest = {
      backupType: 'PRE_UPDATE_MIGRATION_BACKUP',
      fromVersion: currentVersion,
      toVersion: targetVersion,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      integrityOk: true,
      createdAt: new Date().toISOString(),
      files,
    };
    const manifestPath = path.join(backupDir, 'manifest.json');
    writeFileAtomically(manifestPath, Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

    await this.recordUpdateAudit({
      fromVersion: currentVersion,
      toVersion: targetVersion,
      status: 'PRE_UPDATE_BACKUP_OK',
      backupPath: backupDir,
      message: `Đã sao lưu SQLite & dữ liệu (${Object.keys(files).length} tệp, SHA-256 verified).`,
    });

    return {
      ok: true,
      backupDir,
      filesCount: Object.keys(files).length,
      integrity,
    };
  }

  async recordReceivedReport(record) {
    return this.enqueueWrite(() => {
      const id = record.id || `rcv-rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      this.db.run(
        `INSERT OR REPLACE INTO received_reports
         (id, file_name, original_name, file_path, mime_type, size_bytes, sha256, sender_name, sender_platform, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          record.fileName,
          record.originalName || record.fileName,
          record.filePath,
          record.mimeType || 'application/octet-stream',
          Number(record.sizeBytes || 0),
          record.sha256 || '',
          record.senderName || '',
          record.senderPlatform || '',
          Number(record.receivedAt || Date.now()),
        ]
      );
      this.persistToDiskSync();
      return { ...record, id };
    });
  }

  listReceivedReports() {
    if (!this.db) return [];
    const stmt = this.db.prepare(
      'SELECT id, file_name, original_name, file_path, mime_type, size_bytes, sha256, sender_name, sender_platform, received_at FROM received_reports ORDER BY received_at DESC'
    );
    const list = [];
    while (stmt.step()) {
      const r = stmt.getAsObject();
      if (fs.existsSync(String(r.file_path))) {
        list.push({
          id: String(r.id),
          fileName: String(r.file_name),
          originalName: String(r.original_name),
          filePath: String(r.file_path),
          mimeType: String(r.mime_type),
          sizeBytes: Number(r.size_bytes || 0),
          sha256: String(r.sha256 || ''),
          senderName: String(r.sender_name || ''),
          senderPlatform: String(r.sender_platform || ''),
          receivedAt: Number(r.received_at || 0),
        });
      }
    }
    stmt.free();
    return list;
  }

  async deleteReceivedReport(id) {
    return this.enqueueWrite(() => {
      const stmt = this.db.prepare('SELECT file_path FROM received_reports WHERE id = ?');
      stmt.bind([String(id)]);
      if (stmt.step()) {
        const fp = String(stmt.getAsObject().file_path || '');
        if (fp && fs.existsSync(fp)) {
          try {
            fs.rmSync(fp, { force: true });
          } catch {}
        }
      }
      stmt.free();
      this.db.run('DELETE FROM received_reports WHERE id = ?', [String(id)]);
      this.persistToDiskSync();
    });
  }

  listBackups() {
    if (!fs.existsSync(this.backupsDir)) return [];
    return fs
      .readdirSync(this.backupsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const dirPath = path.join(this.backupsDir, d.name);
        const manifestPath = path.join(dirPath, 'manifest.json');
        let manifest = null;
        if (fs.existsSync(manifestPath)) {
          try {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          } catch {
            manifest = null;
          }
        }
        return {
          name: d.name,
          path: dirPath,
          createdAt: manifest?.createdAt || fs.statSync(dirPath).mtime.toISOString(),
          fromVersion: manifest?.fromVersion || '',
          toVersion: manifest?.toVersion || '',
          filesCount: manifest?.files ? Object.keys(manifest.files).length : 0,
        };
      })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async close() {
    if (this.closed) return;
    await this.waitForWritesIdle();
    if (this.db) {
      this.persistToDiskSync();
      this.db.close();
      this.db = null;
    }
    this.closed = true;
  }
}

module.exports = { DesktopSqliteStore, sha256File, CURRENT_SCHEMA_VERSION };

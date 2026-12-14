"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { ensureSafeProfileDir } = require("./browser-runtime.cjs");

const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 250 * 1024 * 1024;
const DEFAULT_RETENTION_MS = 60 * 60 * 1000;
// Process-wide set of staging directories currently owned by live stager instances
// so an orphan disk sweep on one instance never deletes another live instance's files.
const LIVE_STAGED_DIRS = new Set();

function sanitizeStagedFilename(rawName) {
  const base = path
    .basename(String(rawName || "file"))
    // oxlint-disable-next-line no-control-regex -- strip ASCII control characters from staged filenames
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_")
    .trim();
  if (!base || base === "." || base === "..") {
    return `staged-${Date.now()}`;
  }
  return base.slice(0, 180);
}

function normalizeSha256(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return "";
  if (!/^[0-9a-f]{64}$/.test(cleaned)) {
    const err = new Error("expectedSha256 must be a 64-character lowercase hex SHA-256 digest.");
    err.code = "invalid_sha256";
    throw err;
  }
  return cleaned;
}

async function assertTargetNotSymlink(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    const stat = await fsp.lstat(resolved);
    if (stat.isSymbolicLink()) {
      const err = new Error(`Refusing symlink path in staging pipeline: ${resolved}`);
      err.code = "symlink_not_allowed";
      throw err;
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw err;
    }
  }
  return resolved;
}

/**
 * Isolated staging manager for cloud files (Ditto Library/artifacts) and
 * browser downloads.
 *
 * Guarantees:
 * - Isolated `0700` staging directory with symlink refusal.
 * - Strict per-file and aggregate byte caps.
 * - SHA-256 computation + optional digest verification on every staged file.
 * - Safe filename sanitization + containment check before exposing any path.
 * - Never grants upload approval: staged paths still require Mac-local user
 *   confirmation inside `LocalBrowserDriver.upload_files`.
 */
class BrowserDownloadStager {
  constructor({
    stagingRoot,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    retentionMs = DEFAULT_RETENTION_MS,
    now = () => Date.now(),
  } = {}) {
    if (typeof stagingRoot !== "string" || !stagingRoot.trim()) {
      throw new Error("BrowserDownloadStager requires a non-empty stagingRoot path.");
    }
    this.stagingRoot = path.resolve(stagingRoot.trim());
    this.maxFileBytes =
      Number.isInteger(maxFileBytes) && maxFileBytes > 0 ? maxFileBytes : DEFAULT_MAX_FILE_BYTES;
    this.maxTotalBytes =
      Number.isInteger(maxTotalBytes) && maxTotalBytes > 0 ? maxTotalBytes : DEFAULT_MAX_TOTAL_BYTES;
    this.retentionMs =
      Number.isInteger(retentionMs) && retentionMs > 0 ? retentionMs : DEFAULT_RETENTION_MS;
    this.now = typeof now === "function" ? now : () => Date.now();
    this.entries = new Map();
    this.pendingBytes = 0;
    this.pruneInFlight = null;
  }

  _totalStagedBytes() {
    let total = this.pendingBytes;
    for (const entry of this.entries.values()) {
      total += entry.sizeBytes;
    }
    return total;
  }

  async _ensureRoot() {
    await assertTargetNotSymlink(this.stagingRoot);
    await ensureSafeProfileDir(this.stagingRoot);
    return this.stagingRoot;
  }

  _assertWithinRoot(candidatePath) {
    const resolved = path.resolve(candidatePath);
    const rootWithSep = this.stagingRoot.endsWith(path.sep)
      ? this.stagingRoot
      : `${this.stagingRoot}${path.sep}`;
    if (resolved !== this.stagingRoot && !resolved.startsWith(rootWithSep)) {
      const err = new Error("Staged file path escaped staging root.");
      err.code = "staging_path_escape";
      throw err;
    }
    return resolved;
  }

  async stageBuffer({
    filename,
    data,
    expectedSha256 = "",
    sourceUrl = "",
    contentType = "",
  } = {}) {
    if (!Buffer.isBuffer(data) && !(data instanceof Uint8Array)) {
      const err = new Error("stageBuffer requires data to be a Buffer or Uint8Array.");
      err.code = "invalid_data";
      throw err;
    }
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (buf.byteLength > this.maxFileBytes) {
      const err = new Error(
        `File exceeds maximum staged file size (${buf.byteLength} > ${this.maxFileBytes} bytes).`,
      );
      err.code = "file_too_large";
      throw err;
    }
    await this.pruneExpired();
    if (this._totalStagedBytes() + buf.byteLength > this.maxTotalBytes) {
      const err = new Error(
        `Staging quota exceeded (${this._totalStagedBytes() + buf.byteLength} > ${this.maxTotalBytes} bytes).`,
      );
      err.code = "staging_quota_exceeded";
      throw err;
    }

    const expected = normalizeSha256(expectedSha256);
    const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
    if (expected && actualSha !== expected) {
      const err = new Error(`SHA-256 verification failed for staged file (expected ${expected}, got ${actualSha}).`);
      err.code = "sha256_mismatch";
      throw err;
    }

    // Reserve bytes synchronously before awaiting disk I/O so concurrent
    // staging calls cannot race past maxTotalBytes.
    this.pendingBytes += buf.byteLength;
    try {
      await this._ensureRoot();
      const id = `stg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const safeName = sanitizeStagedFilename(filename);
      const itemDir = this._assertWithinRoot(path.join(this.stagingRoot, id));
      await fsp.mkdir(itemDir, { mode: 0o700 });
      const filePath = this._assertWithinRoot(path.join(itemDir, safeName));
      const tmpPath = `${filePath}.tmp`;
      await fsp.writeFile(tmpPath, buf, { mode: 0o600 });
      await fsp.rename(tmpPath, filePath);
      if (process.platform !== "win32") {
        await fsp.chmod(filePath, 0o600).catch(() => {});
      }

      const createdAtMs = this.now();
      const entry = {
        id,
        filename: safeName,
        filePath,
        sizeBytes: buf.byteLength,
        sha256: actualSha,
        contentType: typeof contentType === "string" ? contentType.trim().slice(0, 128) : "",
        sourceUrl: typeof sourceUrl === "string" ? sourceUrl.trim().slice(0, 2048) : "",
        createdAt: new Date(createdAtMs).toISOString(),
        createdAtMs,
      };
      LIVE_STAGED_DIRS.add(itemDir);
      this.entries.set(id, entry);
      return this._publicRecord(entry);
    } finally {
      this.pendingBytes = Math.max(0, this.pendingBytes - buf.byteLength);
    }
  }

  async stageFromLocalFile({
    sourcePath,
    filename = "",
    expectedSha256 = "",
    contentType = "",
  } = {}) {
    if (typeof sourcePath !== "string" || !sourcePath.trim()) {
      const err = new Error("stageFromLocalFile requires a non-empty sourcePath.");
      err.code = "invalid_source_path";
      throw err;
    }
    const resolvedSource = await assertTargetNotSymlink(sourcePath.trim());
    const stat = await fsp.lstat(resolvedSource);
    if (!stat.isFile()) {
      const err = new Error("stageFromLocalFile requires a regular file.");
      err.code = "not_a_regular_file";
      throw err;
    }
    if (stat.size > this.maxFileBytes) {
      const err = new Error(
        `File exceeds maximum staged file size (${stat.size} > ${this.maxFileBytes} bytes).`,
      );
      err.code = "file_too_large";
      throw err;
    }
    const data = await fsp.readFile(resolvedSource);
    return this.stageBuffer({
      filename: filename || path.basename(resolvedSource),
      data,
      expectedSha256,
      contentType,
    });
  }

  _publicRecord(entry) {
    return {
      id: entry.id,
      filename: entry.filename,
      filePath: entry.filePath,
      sizeBytes: entry.sizeBytes,
      sha256: entry.sha256,
      contentType: entry.contentType,
      sourceUrl: entry.sourceUrl,
      createdAt: entry.createdAt,
    };
  }

  _isExpired(entry, nowMs = this.now()) {
    return nowMs - entry.createdAtMs >= this.retentionMs;
  }

  listStaged() {
    const nowMs = this.now();
    const active = [];
    let hasExpired = false;
    for (const entry of this.entries.values()) {
      if (this._isExpired(entry, nowMs)) {
        hasExpired = true;
        continue;
      }
      active.push(entry);
    }
    if (hasExpired && !this.pruneInFlight) {
      this.pruneInFlight = this.pruneExpired(nowMs)
        .catch(() => {})
        .finally(() => {
          this.pruneInFlight = null;
        });
    }
    return active
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((entry) => this._publicRecord(entry));
  }

  resolveStagedPath(stagedId) {
    const key = typeof stagedId === "string" ? stagedId.trim() : "";
    const entry = this.entries.get(key);
    if (!entry) return null;
    const nowMs = this.now();
    if (this._isExpired(entry, nowMs)) {
      void this.removeStaged(key).catch(() => {});
      return null;
    }
    if (!fs.existsSync(entry.filePath)) {
      this.entries.delete(key);
      LIVE_STAGED_DIRS.delete(path.dirname(entry.filePath));
      return null;
    }
    return entry.filePath;
  }

  async removeStaged(stagedId) {
    const key = typeof stagedId === "string" ? stagedId.trim() : "";
    const entry = this.entries.get(key);
    if (!entry) return false;
    const itemDir = path.dirname(entry.filePath);
    try {
      this._assertWithinRoot(itemDir);
      await fsp.rm(itemDir, { recursive: true, force: true });
    } catch {
      // Keep the entry so the caller can retry deletion and quota remains accurate.
      return false;
    }
    this.entries.delete(key);
    LIVE_STAGED_DIRS.delete(itemDir);
    return true;
  }

  async pruneExpired(nowMs = this.now()) {
    const cutoff = nowMs - this.retentionMs;
    let removed = 0;
    for (const [id, entry] of Array.from(this.entries.entries())) {
      if (entry.createdAtMs <= cutoff) {
        if (await this.removeStaged(id)) {
          removed += 1;
        }
      }
    }
    // Also sweep stale staging directories left on disk by prior runs,
    // skipping any directory still owned by a live stager in this process.
    try {
      const rootStat = await fsp.lstat(this.stagingRoot);
      if (rootStat.isDirectory() && !rootStat.isSymbolicLink()) {
        const children = await fsp.readdir(this.stagingRoot);
        for (const child of children) {
          if (this.entries.has(child) || !child.startsWith("stg_")) continue;
          const childPath = this._assertWithinRoot(path.join(this.stagingRoot, child));
          if (LIVE_STAGED_DIRS.has(childPath)) continue;
          const childStat = await fsp.lstat(childPath).catch(() => null);
          if (!childStat || childStat.isSymbolicLink()) continue;
          if (childStat.mtimeMs <= cutoff) {
            await fsp.rm(childPath, { recursive: true, force: true }).catch(() => {});
            removed += 1;
          }
        }
      }
    } catch {
      // Staging root may not exist yet.
    }
    return removed;
  }

  async clearAll() {
    const ids = Array.from(this.entries.keys());
    for (const id of ids) {
      await this.removeStaged(id);
    }
    try {
      const stat = await fsp.lstat(this.stagingRoot);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return;
      const children = await fsp.readdir(this.stagingRoot);
      for (const child of children) {
        const childPath = this._assertWithinRoot(path.join(this.stagingRoot, child));
        const childStat = await fsp.lstat(childPath).catch(() => null);
        if (!childStat || childStat.isSymbolicLink()) continue;
        await fsp.rm(childPath, { recursive: true, force: true }).catch(() => {});
      }
    } catch {
      // Staging root may not exist yet.
    }
  }
}

module.exports = {
  BrowserDownloadStager,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  DEFAULT_RETENTION_MS,
  sanitizeStagedFilename,
};

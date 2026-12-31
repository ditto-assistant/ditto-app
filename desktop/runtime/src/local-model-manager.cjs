"use strict"

const crypto = require("node:crypto")
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const path = require("node:path")
const { Readable } = require("node:stream")
const {
  DEFAULT_CATALOG_URL,
  buildDefaultCatalog,
  detectHardwareProfile,
  recommendModelsForHardware,
  validateLocalModelManifest,
  validateModelCatalog,
} = require("./local-model-manifest.cjs")

const STATE_FILE = "state.json"
const CATALOG_CACHE_FILE = "catalog-cache.json"
const DEFAULT_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours
const CATALOG_FETCH_TIMEOUT_MS = 15_000
const DOWNLOAD_PROGRESS_THROTTLE_MS = 150

function sanitizeModelDirKey(modelId) {
  const raw = String(modelId)
  if (/^[A-Za-z0-9._-]{1,180}$/.test(raw) && raw !== "." && raw !== "..") {
    return raw
  }
  return `~${crypto.createHash("sha256").update(raw).digest("hex")}`
}

function assertSafeCatalogUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("Catalog URL must be a non-empty string.")
  }
  const parsed = new URL(raw.trim())
  const isLoopback =
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "localhost" ||
    parsed.hostname === "::1"
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error("Catalog URL must use https:// (or loopback http:// for local tests).")
  }
  return parsed.toString()
}

function defaultDownloadUrlForManifest(manifest) {
  if (manifest.download_url) return manifest.download_url
  return `https://huggingface.co/${manifest.hf_repo}/resolve/${manifest.revision}/model.gguf`
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256")
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 })
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("error", reject)
    stream.on("end", () => resolve(hash.digest("hex")))
  })
}

async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await fsp.readFile(filePath, "utf8")
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

async function writeJsonAtomic(filePath, value) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tmp = `${filePath}.${crypto.randomUUID()}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  await fsp.rename(tmp, filePath)
}

/**
 * Over-the-Air Local Model Catalog & Update Manager.
 *
 * Manages:
 * - Versioned `ditto-local-model-catalog-v1` feeds with ETag / conditional GET
 * - Resumable streaming downloads with live progress events
 * - Streaming SHA-256 verification per file/artifact (fail-closed on mismatch)
 * - Atomic staging under `<modelsRoot>/<model_id>/<revision>/`
 * - Active pointer swap, rollback to prior verified revision, and delete/GC
 */
class LocalModelManager {
  constructor({
    modelsRoot,
    catalogUrl = DEFAULT_CATALOG_URL,
    fetchImpl = globalThis.fetch,
    emit = () => {},
    hardwareProfile = null,
    backgroundCheckIntervalMs = DEFAULT_UPDATE_INTERVAL_MS,
    now = () => Date.now(),
  }) {
    if (typeof modelsRoot !== "string" || !modelsRoot.trim()) {
      throw new Error("LocalModelManager requires modelsRoot.")
    }
    this.modelsRoot = path.resolve(modelsRoot)
    this.catalogUrl = assertSafeCatalogUrl(catalogUrl || DEFAULT_CATALOG_URL)
    this.fetchImpl = fetchImpl
    this.emit = typeof emit === "function" ? emit : () => {}
    this.hardwareProfile = hardwareProfile || detectHardwareProfile()
    this.backgroundCheckIntervalMs = backgroundCheckIntervalMs
    this.now = now

    this._state = null
    this._catalog = buildDefaultCatalog()
    this._downloads = new Map() // modelId -> { controller, modelId, revision, ... }
    this._timer = null
    this._closed = false
  }

  get statePath() {
    return path.join(this.modelsRoot, STATE_FILE)
  }

  get catalogCachePath() {
    return path.join(this.modelsRoot, CATALOG_CACHE_FILE)
  }

  async _ensureLoaded() {
    if (this._state) return this._state
    await fsp.mkdir(this.modelsRoot, { recursive: true, mode: 0o700 })
    const saved = await readJsonSafe(this.statePath, null)
    this._state = {
      catalogUrl: saved?.catalogUrl
        ? assertSafeCatalogUrl(saved.catalogUrl)
        : this.catalogUrl,
      etag: typeof saved?.etag === "string" ? saved.etag : null,
      lastCheckedAt:
        typeof saved?.lastCheckedAt === "number" ? saved.lastCheckedAt : null,
      // activeModelId is the active Sovereign executor model_id
      activeModelId:
        typeof saved?.activeModelId === "string" ? saved.activeModelId : null,
      // installed: { [model_id]: { activeRevision, history: [rev...], revisions: { [rev]: { manifest, dir, installedAt, bytes } } } }
      installed:
        saved?.installed && typeof saved.installed === "object"
          ? saved.installed
          : {},
    }
    const cachedCatalog = await readJsonSafe(this.catalogCachePath, null)
    if (cachedCatalog) {
      try {
        this._catalog = validateModelCatalog(cachedCatalog)
      } catch {
        this._catalog = buildDefaultCatalog()
      }
    }
    return this._state
  }

  async _saveState() {
    if (!this._state) return
    await writeJsonAtomic(this.statePath, this._state)
  }

  startBackgroundUpdateChecks() {
    if (this._timer || this._closed || !this.backgroundCheckIntervalMs) return
    this._timer = setInterval(() => {
      if (this._closed) return
      void this.checkForUpdates({ background: true }).catch(() => {})
    }, this.backgroundCheckIntervalMs)
    if (typeof this._timer.unref === "function") this._timer.unref()
  }

  stopBackgroundUpdateChecks() {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  }

  async setCatalogUrl(url) {
    const state = await this._ensureLoaded()
    const safeUrl = assertSafeCatalogUrl(url)
    if (state.catalogUrl !== safeUrl) {
      state.catalogUrl = safeUrl
      state.etag = null
      await this._saveState()
    }
    this.catalogUrl = safeUrl
    return { catalogUrl: safeUrl }
  }

  /**
   * Conditional GET against the remote versioned catalog feed using ETag.
   * Updates cached catalog cleanly without needing an Electron release.
   */
  async checkForUpdates({ background = false, force = false } = {}) {
    const state = await this._ensureLoaded()
    const url = state.catalogUrl || this.catalogUrl
    if (typeof this.fetchImpl !== "function") {
      throw new Error("Fetch implementation unavailable.")
    }
    const headers = { Accept: "application/json" }
    if (state.etag && !force) {
      headers["If-None-Match"] = state.etag
    }
    const response = await this.fetchImpl(url, {
      method: "GET",
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(CATALOG_FETCH_TIMEOUT_MS),
    })

    const checkedAt = this.now()
    if (response.status === 304) {
      state.lastCheckedAt = checkedAt
      await this._saveState()
      const updates = this._computeAvailableUpdates(state)
      return {
        checkedAt,
        notModified: true,
        catalogVersion: this._catalog.catalog_version,
        updates,
      }
    }
    if (!response.ok) {
      throw new Error(`Model catalog request failed with HTTP ${response.status}.`)
    }
    const raw = await response.json()
    const validated = validateModelCatalog(raw)
    this._catalog = validated
    await writeJsonAtomic(this.catalogCachePath, validated)

    const etag = response.headers?.get?.("etag") || null
    state.etag = etag
    state.lastCheckedAt = checkedAt
    await this._saveState()

    const updates = this._computeAvailableUpdates(state)
    this.emit({
      scope: "local-models",
      type: "catalog-updated",
      background,
      catalogVersion: validated.catalog_version,
      updates,
    })
    return {
      checkedAt,
      notModified: false,
      catalogVersion: validated.catalog_version,
      updates,
    }
  }

  _computeAvailableUpdates(state) {
    const updates = []
    for (const entry of this._catalog.models) {
      const record = state.installed[entry.model_id]
      if (record && record.activeRevision && record.activeRevision !== entry.revision) {
        updates.push({
          modelId: entry.model_id,
          currentRevision: record.activeRevision,
          latestRevision: entry.revision,
          version: entry.version || null,
        })
      }
      // Also detect same-family newer model versions (e.g. 9B v6.5 -> v7.0)
      if (!record && entry.family) {
        const installedSibling = Object.entries(state.installed).find(([, rec]) => {
          const active = rec?.revisions?.[rec.activeRevision]?.manifest
          return (
            active &&
            active.family === entry.family &&
            active.format === entry.format &&
            active.quantization === entry.quantization &&
            active.model_id !== entry.model_id
          )
        })
        if (installedSibling) {
          const [oldModelId, oldRec] = installedSibling
          updates.push({
            modelId: oldModelId,
            nextModelId: entry.model_id,
            currentRevision: oldRec.activeRevision,
            latestRevision: entry.revision,
            version: entry.version || null,
          })
        }
      }
    }
    return updates
  }

  async getStatus() {
    const state = await this._ensureLoaded()
    const recommendation = recommendModelsForHardware(
      this._catalog,
      this.hardwareProfile
    )
    const updates = this._computeAvailableUpdates(state)
    const updateByModel = new Map(updates.map((u) => [u.modelId, u]))

    const models = this._catalog.models.map((manifest) => {
      const installedRec = state.installed[manifest.model_id] || null
      const activeRevision = installedRec?.activeRevision || null
      const activeEntry = activeRevision
        ? installedRec.revisions?.[activeRevision] || null
        : null
      const priorRevisions = Array.isArray(installedRec?.history)
        ? installedRec.history.filter(
            (rev) => rev !== activeRevision && Boolean(installedRec.revisions?.[rev])
          )
        : []
      const dl = this._downloads.get(manifest.model_id) || null
      const update = updateByModel.get(manifest.model_id) || null

      return {
        manifest,
        recommended:
          recommendation.primaryExecutorId === manifest.model_id ||
          recommendation.companionModelIds.includes(manifest.model_id),
        recommendedPrimary: recommendation.primaryExecutorId === manifest.model_id,
        installed: Boolean(activeEntry),
        active: state.activeModelId === manifest.model_id && Boolean(activeEntry),
        activeRevision,
        installedDir: activeEntry?.dir || null,
        installedBytes: activeEntry?.bytes || 0,
        canRollback: priorRevisions.length > 0,
        priorRevisions,
        updateAvailable: Boolean(update),
        updateInfo: update,
        downloading: dl
          ? {
              revision: dl.revision,
              receivedBytes: dl.receivedBytes,
              totalBytes: dl.totalBytes,
              progress: dl.totalBytes > 0 ? dl.receivedBytes / dl.totalBytes : 0,
              phase: dl.phase,
            }
          : null,
      }
    })

    // Include any installed models no longer in the latest remote catalog so users can manage/delete them.
    for (const [modelId, rec] of Object.entries(state.installed)) {
      if (models.some((m) => m.manifest.model_id === modelId)) continue
      const activeEntry = rec.revisions?.[rec.activeRevision]
      if (!activeEntry?.manifest) continue
      const priorRevisions = Array.isArray(rec.history)
        ? rec.history.filter(
            (rev) => rev !== rec.activeRevision && Boolean(rec.revisions?.[rev])
          )
        : []
      models.push({
        manifest: activeEntry.manifest,
        recommended: false,
        recommendedPrimary: false,
        installed: true,
        active: state.activeModelId === modelId,
        activeRevision: rec.activeRevision,
        installedDir: activeEntry.dir,
        installedBytes: activeEntry.bytes || 0,
        canRollback: priorRevisions.length > 0,
        priorRevisions,
        updateAvailable: updateByModel.has(modelId),
        updateInfo: updateByModel.get(modelId) || null,
        downloading: null,
      })
    }

    return {
      catalogUrl: state.catalogUrl,
      catalogVersion: this._catalog.catalog_version,
      lastCheckedAt: state.lastCheckedAt,
      activeModelId: state.activeModelId,
      hardware: this.hardwareProfile,
      recommendation,
      updates,
      models,
    }
  }

  /**
   * Resolves a verified local model's active manifest and directory on disk.
   */
  async getActiveModel(role = "executor") {
    const state = await this._ensureLoaded()
    if (role === "executor" && state.activeModelId) {
      const rec = state.installed[state.activeModelId]
      const entry = rec?.revisions?.[rec.activeRevision]
      if (entry && fs.existsSync(entry.dir)) {
        return {
          modelId: state.activeModelId,
          revision: rec.activeRevision,
          dir: entry.dir,
          artifactPath: entry.artifactPath || entry.dir,
          manifest: entry.manifest,
        }
      }
    }
    for (const [modelId, rec] of Object.entries(state.installed)) {
      const entry = rec?.revisions?.[rec.activeRevision]
      if (
        entry?.manifest &&
        (entry.manifest.role === role ||
          (role === "executor" && entry.manifest.role === "chat")) &&
        fs.existsSync(entry.dir)
      ) {
        return {
          modelId,
          revision: rec.activeRevision,
          dir: entry.dir,
          artifactPath: entry.artifactPath || entry.dir,
          manifest: entry.manifest,
        }
      }
    }
    return null
  }

  /**
   * Resumable streaming download with per-file SHA-256 verification and atomic staging.
   * Accepts either a `modelId` from the catalog or an explicit `manifest` object.
   */
  async downloadModel(modelIdOrManifest, { activate = true } = {}) {
    const state = await this._ensureLoaded()
    const manifest =
      typeof modelIdOrManifest === "string"
        ? this._catalog.models.find((m) => m.model_id === modelIdOrManifest)
        : validateLocalModelManifest(modelIdOrManifest)
    if (!manifest) {
      throw new Error(`Model "${String(modelIdOrManifest)}" is not in the catalog.`)
    }
    const modelId = manifest.model_id
    if (this._downloads.has(modelId)) {
      throw new Error(`Download for "${modelId}" is already in progress.`)
    }

    const safeKey = sanitizeModelDirKey(modelId)
    const modelBaseDir = path.join(this.modelsRoot, safeKey)
    const finalDir = path.join(modelBaseDir, manifest.revision)
    const stagingDir = path.join(modelBaseDir, `.staging-${manifest.revision}`)
    await fsp.mkdir(stagingDir, { recursive: true, mode: 0o700 })

    const filesToFetch =
      Array.isArray(manifest.files) && manifest.files.length > 0
        ? manifest.files.map((f) => ({
            relPath: f.path,
            url:
              f.url ||
              `https://huggingface.co/${manifest.hf_repo}/resolve/${manifest.revision}/${f.path}`,
            sha256: f.sha256,
            sizeBytes: f.size_bytes,
          }))
        : [
            {
              relPath:
                manifest.format === "gguf"
                  ? "model.gguf"
                  : manifest.format === "mlx"
                    ? "model.tar.gz"
                    : "artifact.bin",
              url: defaultDownloadUrlForManifest(manifest),
              sha256: manifest.sha256,
              sizeBytes: manifest.size_bytes || 0,
            },
          ]

    const totalExpected = filesToFetch.reduce(
      (sum, f) => sum + (f.sizeBytes || 0),
      0
    )
    const controller = new AbortController()
    const tracker = {
      controller,
      modelId,
      revision: manifest.revision,
      receivedBytes: 0,
      totalBytes: totalExpected,
      phase: "downloading",
      lastEmitAt: 0,
    }
    this._downloads.set(modelId, tracker)

    const emitProgress = (force = false) => {
      const now = this.now()
      if (!force && now - tracker.lastEmitAt < DOWNLOAD_PROGRESS_THROTTLE_MS) {
        return
      }
      tracker.lastEmitAt = now
      this.emit({
        scope: "local-models",
        type: "download-progress",
        modelId,
        revision: manifest.revision,
        phase: tracker.phase,
        receivedBytes: tracker.receivedBytes,
        totalBytes: tracker.totalBytes,
        progress:
          tracker.totalBytes > 0
            ? Math.min(1, tracker.receivedBytes / tracker.totalBytes)
            : 0,
      })
    }

    emitProgress(true)

    try {
      let completedPriorFilesBytes = 0
      let primaryArtifactRelPath = filesToFetch[0].relPath

      for (const fileSpec of filesToFetch) {
        const destFile = path.join(stagingDir, fileSpec.relPath)
        const partFile = `${destFile}.part`
        await fsp.mkdir(path.dirname(destFile), { recursive: true, mode: 0o700 })

        // If already staged and verified from a previous interrupted multi-file run, skip re-downloading.
        if (fs.existsSync(destFile)) {
          const existingHash = await computeFileSha256(destFile)
          if (existingHash === fileSpec.sha256) {
            const st = await fsp.stat(destFile)
            completedPriorFilesBytes += st.size
            tracker.receivedBytes = completedPriorFilesBytes
            emitProgress(true)
            continue
          }
          await fsp.rm(destFile, { force: true })
        }

        let existingBytes = 0
        try {
          const st = await fsp.stat(partFile)
          existingBytes = st.size
        } catch {
          existingBytes = 0
        }

        const headers = {}
        if (existingBytes > 0) {
          headers.Range = `bytes=${existingBytes}-`
        }

        const res = await this.fetchImpl(fileSpec.url, {
          method: "GET",
          headers,
          redirect: "follow",
          signal: controller.signal,
        })

        let resumeOffset = 0
        if (res.status === 206 && existingBytes > 0) {
          resumeOffset = existingBytes
        } else if (res.status === 200) {
          resumeOffset = 0
        } else if (res.status === 416 && existingBytes > 0) {
          // Already fully downloaded on disk; verify hash below.
          resumeOffset = existingBytes
        } else {
          throw new Error(
            `Download failed for ${fileSpec.relPath} (HTTP ${res.status}).`
          )
        }

        const contentLength = Number(res.headers?.get?.("content-length") || 0)
        if (!totalExpected && contentLength > 0) {
          tracker.totalBytes =
            completedPriorFilesBytes + resumeOffset + contentLength
        }

        if (res.status !== 416) {
          if (!res.body) {
            throw new Error(`Empty response stream for ${fileSpec.relPath}.`)
          }
          const writeStream = fs.createWriteStream(partFile, {
            flags: resumeOffset > 0 ? "a" : "w",
            mode: 0o600,
          })
          let fileBytes = resumeOffset
          const nodeStream =
            typeof res.body.getReader === "function"
              ? Readable.fromWeb(res.body)
              : res.body

          await new Promise((resolve, reject) => {
            const onAbort = () => {
              nodeStream.destroy(new Error("Download cancelled"))
              writeStream.destroy()
              reject(new Error("Download cancelled"))
            }
            if (controller.signal.aborted) {
              onAbort()
              return
            }
            controller.signal.addEventListener("abort", onAbort, { once: true })

            nodeStream.on("data", (chunk) => {
              fileBytes += chunk.length
              tracker.receivedBytes = completedPriorFilesBytes + fileBytes
              emitProgress(false)
            })
            nodeStream.on("error", (err) => {
              controller.signal.removeEventListener("abort", onAbort)
              writeStream.destroy()
              reject(err)
            })
            writeStream.on("error", (err) => {
              controller.signal.removeEventListener("abort", onAbort)
              reject(err)
            })
            writeStream.on("finish", () => {
              controller.signal.removeEventListener("abort", onAbort)
              resolve()
            })
            nodeStream.pipe(writeStream)
          })
        }

        // Fail-closed streaming SHA-256 verification before promoting `.part`.
        tracker.phase = "verifying"
        emitProgress(true)
        const digest = await computeFileSha256(partFile)
        if (digest !== fileSpec.sha256) {
          await fsp.rm(partFile, { force: true })
          throw new Error(
            `SHA-256 verification failed for ${fileSpec.relPath}: expected ${fileSpec.sha256}, got ${digest}.`
          )
        }
        await fsp.rename(partFile, destFile)
        const finalStat = await fsp.stat(destFile)
        completedPriorFilesBytes += finalStat.size
        tracker.receivedBytes = completedPriorFilesBytes
        tracker.phase = "downloading"
        emitProgress(true)
      }

      // Write verified manifest metadata inside the staged directory.
      await writeJsonAtomic(path.join(stagingDir, "manifest.json"), manifest)

      // Atomic swap into `<modelsRoot>/<model_id>/<revision>/`.
      await fsp.rm(finalDir, { recursive: true, force: true })
      await fsp.rename(stagingDir, finalDir)

      const existingRec = state.installed[modelId] || {
        activeRevision: null,
        history: [],
        revisions: {},
      }
      const nextHistory = [
        manifest.revision,
        ...(Array.isArray(existingRec.history)
          ? existingRec.history.filter((r) => r !== manifest.revision)
          : []),
      ]
      existingRec.revisions[manifest.revision] = {
        manifest,
        dir: finalDir,
        artifactPath: path.join(finalDir, primaryArtifactRelPath),
        installedAt: this.now(),
        bytes: completedPriorFilesBytes,
      }
      existingRec.activeRevision = manifest.revision
      existingRec.history = nextHistory
      state.installed[modelId] = existingRec

      if (
        activate &&
        (manifest.role === "executor" || manifest.role === "chat")
      ) {
        state.activeModelId = modelId
      }
      await this._saveState()

      tracker.phase = "ready"
      emitProgress(true)
      this.emit({
        scope: "local-models",
        type: "installed",
        modelId,
        revision: manifest.revision,
        bytes: completedPriorFilesBytes,
      })

      return {
        modelId,
        revision: manifest.revision,
        dir: finalDir,
        artifactPath: path.join(finalDir, primaryArtifactRelPath),
        bytes: completedPriorFilesBytes,
        manifest,
      }
    } catch (error) {
      this.emit({
        scope: "local-models",
        type: "download-error",
        modelId,
        revision: manifest.revision,
        cancelled: controller.signal.aborted,
        message: String(error?.message || "Model download failed.").slice(0, 240),
      })
      throw error
    } finally {
      this._downloads.delete(modelId)
    }
  }

  cancelDownload(modelId) {
    const tracker = this._downloads.get(modelId)
    if (!tracker) return false
    tracker.controller.abort()
    return true
  }

  async activateModel(modelId, revision = null) {
    const state = await this._ensureLoaded()
    const rec = state.installed[modelId]
    if (!rec) {
      throw new Error(`Model "${modelId}" is not installed.`)
    }
    const targetRev = revision || rec.activeRevision
    const entry = rec.revisions?.[targetRev]
    if (!entry || !fs.existsSync(entry.dir)) {
      throw new Error(`Revision "${targetRev}" for "${modelId}" is missing on disk.`)
    }
    rec.activeRevision = targetRev
    rec.history = [
      targetRev,
      ...(Array.isArray(rec.history)
        ? rec.history.filter((r) => r !== targetRev)
        : []),
    ]
    if (entry.manifest.role === "executor" || entry.manifest.role === "chat") {
      state.activeModelId = modelId
    }
    await this._saveState()
    this.emit({
      scope: "local-models",
      type: "activated",
      modelId,
      revision: targetRev,
    })
    return { modelId, revision: targetRev, dir: entry.dir }
  }

  /**
   * Rolls back an installed model to its most recent prior verified revision.
   */
  async rollbackModel(modelId) {
    const state = await this._ensureLoaded()
    const rec = state.installed[modelId]
    if (!rec) {
      throw new Error(`Model "${modelId}" is not installed.`)
    }
    const prior = (rec.history || []).find(
      (rev) =>
        rev !== rec.activeRevision &&
        rec.revisions?.[rev] &&
        fs.existsSync(rec.revisions[rev].dir)
    )
    if (!prior) {
      throw new Error(`No prior verified revision available for "${modelId}".`)
    }
    rec.activeRevision = prior
    rec.history = [prior, ...rec.history.filter((r) => r !== prior)]
    await this._saveState()
    this.emit({
      scope: "local-models",
      type: "rolled-back",
      modelId,
      revision: prior,
    })
    return {
      modelId,
      revision: prior,
      dir: rec.revisions[prior].dir,
      manifest: rec.revisions[prior].manifest,
    }
  }

  /**
   * Deletes either a specific revision or the entire installed model and garbage-collects files.
   */
  async deleteModel(modelId, revision = null) {
    const state = await this._ensureLoaded()
    if (this._downloads.has(modelId)) {
      this.cancelDownload(modelId)
    }
    const rec = state.installed[modelId]
    if (!rec) return { deleted: false }

    if (revision) {
      const entry = rec.revisions?.[revision]
      if (entry?.dir) {
        await fsp.rm(entry.dir, { recursive: true, force: true })
      }
      delete rec.revisions[revision]
      rec.history = (rec.history || []).filter((r) => r !== revision)
      if (rec.activeRevision === revision) {
        rec.activeRevision = rec.history[0] || null
      }
      if (!rec.activeRevision) {
        delete state.installed[modelId]
        if (state.activeModelId === modelId) state.activeModelId = null
      }
    } else {
      const safeKey = sanitizeModelDirKey(modelId)
      await fsp.rm(path.join(this.modelsRoot, safeKey), {
        recursive: true,
        force: true,
      })
      delete state.installed[modelId]
      if (state.activeModelId === modelId) {
        // Pick another installed executor if available, else null.
        const fallback = Object.entries(state.installed).find(([, r]) => {
          const m = r.revisions?.[r.activeRevision]?.manifest
          return m && (m.role === "executor" || m.role === "chat")
        })
        state.activeModelId = fallback ? fallback[0] : null
      }
    }

    await this._saveState()
    this.emit({
      scope: "local-models",
      type: "deleted",
      modelId,
      revision: revision || null,
    })
    return { deleted: true, modelId, revision: revision || null }
  }

  async close() {
    this._closed = true
    this.stopBackgroundUpdateChecks()
    for (const tracker of this._downloads.values()) {
      tracker.controller.abort()
    }
    this._downloads.clear()
  }
}

module.exports = {
  LocalModelManager,
  computeFileSha256,
  sanitizeModelDirKey,
  assertSafeCatalogUrl,
}

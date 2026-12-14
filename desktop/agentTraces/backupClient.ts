/**
 * Chunked deduplicated ciphertext backup & restore orchestrator for Ditto
 * Desktop's local coding-agent traces (DITTO-3929).
 *
 * Security invariants:
 * - Plaintext trace files, paths, project names, and secrets NEVER leave the
 *   user's machine; only opaque `dcb1` ciphertext chunks and `dcb1` encrypted
 *   snapshot manifests cross `AgentTraceBackupTransport`.
 * - Content-defined chunking (FastCDC) + keyed HMAC chunk IDs deduplicate
 *   unchanged chunks across snapshots without cross-user confirmation leaks.
 * - Restore verifies AEAD authentication, keyed `chunkId`, and per-artifact
 *   SHA-256 checksums before writing, and refuses path traversal (`..`).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto"
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import {
  dirname,
  isAbsolute,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path"
import type { AgentTraceAdapterRegistry } from "./adapters"
import {
  computeChunkId,
  deriveBackupSubkeys,
  openChunkFrame,
  openManifestFrame,
  sealChunkFrame,
  sealManifestFrame,
} from "./dcb1"
import { chunkBuffer, type FastCDCOptions } from "./fastcdc"
import type {
  AgentTraceIndexUpsertSummary,
  AgentTraceLocalIndex,
} from "./localIndex"
import { scanAndRedactSecretsIncremental } from "./secretScanner"
import type {
  DiscoveredTraceArtifact,
  DiscoveryContext,
  EncryptedBackupManifestArtifactV1,
  EncryptedBackupManifestV1,
} from "./types"

const CHECK_BATCH_SIZE = 500

export interface CloudBackupSnapshotRecord {
  readonly snapshotId: string
  readonly deviceId: string
  readonly formatVersion: number
  /** Standard base64 of opaque dcb1 manifest frame. */
  readonly encryptedManifest: string
  readonly manifestBytes: number
  readonly chunkCount: number
  readonly totalChunkBytes: number
  readonly createdAt: string
}

export interface CloudBackupSummary {
  readonly snapshotCount: number
  readonly liveChunkCount: number
  readonly liveChunkBytes: number
  readonly stagedChunkBytes: number
}

export interface AgentTraceBackupTransport {
  checkChunks(chunkIds: readonly string[]): Promise<{
    readonly existing: readonly string[]
    readonly missing: readonly string[]
  }>
  putChunk(
    chunkId: string,
    frame: Uint8Array
  ): Promise<{
    readonly chunkId: string
    readonly sizeBytes: number
    readonly deduped: boolean
  }>
  getChunk(chunkId: string): Promise<Uint8Array>
  commitSnapshot(input: {
    readonly snapshotId: string
    readonly deviceId: string
    readonly encryptedManifest: string
    readonly chunkIds: readonly string[]
  }): Promise<CloudBackupSnapshotRecord>
  listSnapshots(options?: {
    readonly limit?: number
    readonly offset?: number
  }): Promise<readonly CloudBackupSnapshotRecord[]>
  deleteSnapshot(snapshotId: string): Promise<void>
  getSummary(): Promise<CloudBackupSummary>
  wipeAll(): Promise<{
    readonly deletedSnapshots: number
    readonly deletedChunks: number
  }>
}

export class HttpAgentTraceBackupTransport implements AgentTraceBackupTransport {
  private readonly baseUrl: string

  constructor(
    apiBase: string,
    private readonly getAuthToken: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.baseUrl = `${apiBase.replace(/\/+$/, "")}/api/v5/desktop/agent-trace-backups`
  }

  private async authHeaders(extra?: Record<string, string>): Promise<Headers> {
    const token = await this.getAuthToken()
    const headers = new Headers(extra)
    headers.set("Authorization", `Bearer ${token}`)
    return headers
  }

  async checkChunks(chunkIds: readonly string[]): Promise<{
    readonly existing: readonly string[]
    readonly missing: readonly string[]
  }> {
    const res = await this.fetchImpl(`${this.baseUrl}/chunks/check`, {
      method: "POST",
      headers: await this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ chunkIds }),
    })
    if (!res.ok) {
      throw new Error(`chunks/check failed with HTTP ${res.status}`)
    }
    return (await res.json()) as {
      existing: string[]
      missing: string[]
    }
  }

  async putChunk(
    chunkId: string,
    frame: Uint8Array
  ): Promise<{
    readonly chunkId: string
    readonly sizeBytes: number
    readonly deduped: boolean
  }> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/chunks/${encodeURIComponent(chunkId)}`,
      {
        method: "PUT",
        headers: await this.authHeaders({
          "Content-Type": "application/octet-stream",
        }),
        body: new Uint8Array(frame),
      }
    )
    if (!res.ok) {
      throw new Error(`put chunk ${chunkId} failed with HTTP ${res.status}`)
    }
    return (await res.json()) as {
      chunkId: string
      sizeBytes: number
      deduped: boolean
    }
  }

  async getChunk(chunkId: string): Promise<Uint8Array> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/chunks/${encodeURIComponent(chunkId)}`,
      {
        method: "GET",
        headers: await this.authHeaders(),
      }
    )
    if (!res.ok) {
      throw new Error(`get chunk ${chunkId} failed with HTTP ${res.status}`)
    }
    return new Uint8Array(await res.arrayBuffer())
  }

  async commitSnapshot(input: {
    readonly snapshotId: string
    readonly deviceId: string
    readonly encryptedManifest: string
    readonly chunkIds: readonly string[]
  }): Promise<CloudBackupSnapshotRecord> {
    const res = await this.fetchImpl(`${this.baseUrl}/snapshots`, {
      method: "POST",
      headers: await this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(input),
    })
    if (!res.ok) {
      throw new Error(`commit snapshot failed with HTTP ${res.status}`)
    }
    return (await res.json()) as CloudBackupSnapshotRecord
  }

  async listSnapshots(options?: {
    readonly limit?: number
    readonly offset?: number
  }): Promise<readonly CloudBackupSnapshotRecord[]> {
    const params = new URLSearchParams()
    if (options?.limit) params.set("limit", String(options.limit))
    if (options?.offset) params.set("offset", String(options.offset))
    const query = params.toString()
    const res = await this.fetchImpl(
      `${this.baseUrl}/snapshots${query ? `?${query}` : ""}`,
      {
        method: "GET",
        headers: await this.authHeaders(),
      }
    )
    if (!res.ok) {
      throw new Error(`list snapshots failed with HTTP ${res.status}`)
    }
    const body = (await res.json()) as {
      snapshots?: CloudBackupSnapshotRecord[]
    }
    return body.snapshots ?? []
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/snapshots/${encodeURIComponent(snapshotId)}`,
      {
        method: "DELETE",
        headers: await this.authHeaders(),
      }
    )
    if (!res.ok) {
      throw new Error(`delete snapshot failed with HTTP ${res.status}`)
    }
  }

  async getSummary(): Promise<CloudBackupSummary> {
    const res = await this.fetchImpl(`${this.baseUrl}/summary`, {
      method: "GET",
      headers: await this.authHeaders(),
    })
    if (!res.ok) {
      throw new Error(`summary failed with HTTP ${res.status}`)
    }
    return (await res.json()) as CloudBackupSummary
  }

  async wipeAll(): Promise<{
    readonly deletedSnapshots: number
    readonly deletedChunks: number
  }> {
    const res = await this.fetchImpl(this.baseUrl, {
      method: "DELETE",
      headers: await this.authHeaders(),
    })
    if (!res.ok) {
      throw new Error(`wipe failed with HTTP ${res.status}`)
    }
    return (await res.json()) as {
      deletedSnapshots: number
      deletedChunks: number
    }
  }
}

export interface LocalIndexArtifactError {
  readonly adapterId: string
  readonly relativeKey: string
  readonly message: string
}

export interface LocalIndexRunSummary extends AgentTraceIndexUpsertSummary {
  readonly discoveredArtifacts: number
  readonly errors: readonly LocalIndexArtifactError[]
}

export interface BackupRunSummary {
  readonly snapshotId: string
  readonly deviceId: string
  readonly artifactCount: number
  readonly totalChunks: number
  readonly uploadedChunks: number
  readonly dedupedChunks: number
  readonly uploadedCiphertextBytes: number
  readonly logicalBytes: number
  readonly scrubbedSecrets: boolean
  readonly secretFindingsCount: number
}

export interface RestoredArtifactInfo {
  readonly adapterId: string
  readonly relativeKey: string
  readonly outputPath: string
  readonly sizeBytes: number
  readonly sha256Hex: string
}

function isTextArtifact(artifact: DiscoveredTraceArtifact): boolean {
  return (
    artifact.kind === "transcript_jsonl" ||
    artifact.kind === "transcript_json" ||
    artifact.kind === "memory_markdown"
  )
}

function ensureSafeRestoreDestination(
  targetDir: string,
  adapterId: string,
  relativeKey: string
): string {
  const cleanRel = normalize(relativeKey).replace(/^(\.\.[/\\])+/, "")
  if (
    !cleanRel ||
    isAbsolute(cleanRel) ||
    cleanRel.startsWith("..") ||
    cleanRel.includes("/../") ||
    cleanRel.includes("\\..\\")
  ) {
    throw new Error(`Refusing unsafe restore path: ${relativeKey}`)
  }
  const base = resolve(targetDir)
  mkdirSync(base, { recursive: true, mode: 0o700 })
  const baseReal = realpathSync(base)

  const dest = resolve(base, adapterId, cleanRel)
  const relFromBase = relative(base, dest)
  if (!relFromBase || relFromBase.startsWith("..") || isAbsolute(relFromBase)) {
    throw new Error(`Restore path escapes target directory: ${relativeKey}`)
  }

  // Validate every directory hop inside targetDir, creating missing directories
  // and refusing symlinks so writes can never escape outside targetDir.
  const segments = relFromBase.split(sep).filter(Boolean)
  let current = baseReal
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i] ?? ""
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`Refusing unsafe path segment during restore: ${seg}`)
    }
    current = resolve(current, seg)
    try {
      const st = lstatSync(current)
      if (st.isSymbolicLink()) {
        throw new Error(
          `Refusing symlink directory in restore path: ${current}`
        )
      }
      if (!st.isDirectory()) {
        throw new Error(`Expected directory in restore path: ${current}`)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        mkdirSync(current, { mode: 0o700 })
      } else {
        throw error
      }
    }
  }

  const finalPath = resolve(current, segments[segments.length - 1] ?? "")
  try {
    const destStat = lstatSync(finalPath)
    if (destStat.isSymbolicLink()) {
      throw new Error(`Refusing symlink file in restore path: ${finalPath}`)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
      throw error
    }
  }

  const parentReal = realpathSync(dirname(finalPath))
  if (parentReal !== baseReal && !parentReal.startsWith(`${baseReal}${sep}`)) {
    throw new Error(`Restore parent escapes target directory: ${relativeKey}`)
  }
  return finalPath
}

export class AgentTraceBackupEngine {
  constructor(private readonly registry: AgentTraceAdapterRegistry) {}

  async indexLocal(options: {
    readonly discovery: DiscoveryContext
    readonly index: AgentTraceLocalIndex
    readonly enabledAdapters?: readonly string[]
  }): Promise<LocalIndexRunSummary> {
    const artifacts = await this.registry.discoverAll(
      options.discovery,
      options.enabledAdapters
    )
    let indexedCount = 0
    let quarantinedCount = 0
    let totalRedactedSecrets = 0
    const countsByCategory: Record<string, number> = {}
    const errors: LocalIndexArtifactError[] = []

    for (const artifact of artifacts) {
      const adapter = this.registry.get(artifact.adapterId)
      if (!adapter) continue
      let extracted
      try {
        extracted = await adapter.extractForIndex(artifact)
      } catch (error) {
        errors.push({
          adapterId: artifact.adapterId,
          relativeKey: artifact.relativeKey,
          message: error instanceof Error ? error.message : "Extraction failed",
        })
        continue
      }
      if (extracted.length === 0) continue
      const summary = options.index.upsertRecords(extracted)
      indexedCount += summary.indexedCount
      quarantinedCount += summary.quarantinedCount
      totalRedactedSecrets += summary.totalRedactedSecrets
      for (const [cat, count] of Object.entries(summary.countsByCategory)) {
        countsByCategory[cat] = (countsByCategory[cat] ?? 0) + (count ?? 0)
      }
    }

    return {
      discoveredArtifacts: artifacts.length,
      indexedCount,
      quarantinedCount,
      totalRedactedSecrets,
      countsByCategory,
      errors,
    }
  }

  async backupNow(options: {
    readonly userId: string
    readonly deviceId: string
    readonly backupRootKey: Uint8Array
    readonly discovery: DiscoveryContext
    readonly transport: AgentTraceBackupTransport
    readonly enabledAdapters?: readonly string[]
    readonly scrubSecretsBeforeBackup?: boolean
    readonly chunkOptions?: FastCDCOptions
    readonly snapshotId?: string
  }): Promise<BackupRunSummary> {
    const subkeys = deriveBackupSubkeys(options.backupRootKey, options.userId)
    const artifacts = await this.registry.discoverAll(
      options.discovery,
      options.enabledAdapters
    )
    const scrubSecrets = options.scrubSecretsBeforeBackup === true

    const knownUploadedOrExisting = new Set<string>()
    const allSnapshotChunkIds = new Set<string>()
    const manifestArtifacts: EncryptedBackupManifestArtifactV1[] = []
    let logicalBytes = 0
    let totalSecretFindings = 0
    let uploadedChunks = 0
    let dedupedChunks = 0
    let uploadedCiphertextBytes = 0

    // Process one artifact at a time so plaintext chunk buffers are encrypted,
    // uploaded, and released per artifact instead of retained for the entire run.
    for (const artifact of artifacts) {
      // Do not silently skip unreadable/disappeared artifacts: fail the run so
      // we never commit an incomplete snapshot claiming success.
      let bytes: Buffer = readFileSync(artifact.absolutePath)
      if (bytes.length === 0) continue

      let secretFindingsCount = 0
      if (isTextArtifact(artifact)) {
        const text = bytes.toString("utf8")
        const scan = scanAndRedactSecretsIncremental(text)
        secretFindingsCount = scan.findingCount
        totalSecretFindings += scan.findingCount
        if (scrubSecrets && scan.findingCount > 0) {
          bytes = Buffer.from(scan.redactedText, "utf8")
        }
      }

      const sha256Hex = createHash("sha256").update(bytes).digest("hex")
      const chunks = chunkBuffer(bytes, options.chunkOptions)
      const artifactChunkIds: string[] = []
      const pendingPlaintext = new Map<string, Uint8Array>()

      for (const chunk of chunks) {
        const chunkId = computeChunkId(subkeys.chunkIdKey, chunk)
        artifactChunkIds.push(chunkId)
        allSnapshotChunkIds.add(chunkId)
        if (
          !knownUploadedOrExisting.has(chunkId) &&
          !pendingPlaintext.has(chunkId)
        ) {
          pendingPlaintext.set(chunkId, chunk)
        }
      }

      const toCheck = [...pendingPlaintext.keys()]
      for (let i = 0; i < toCheck.length; i += CHECK_BATCH_SIZE) {
        const batch = toCheck.slice(i, i + CHECK_BATCH_SIZE)
        const check = await options.transport.checkChunks(batch)
        for (const id of check.existing) {
          knownUploadedOrExisting.add(id)
          pendingPlaintext.delete(id)
          dedupedChunks++
        }
      }

      for (const [chunkId, plaintext] of pendingPlaintext) {
        const { frame } = sealChunkFrame(
          subkeys,
          options.userId,
          plaintext,
          chunkId
        )
        const putRes = await options.transport.putChunk(chunkId, frame)
        knownUploadedOrExisting.add(chunkId)
        if (putRes.deduped) {
          dedupedChunks++
        } else {
          uploadedChunks++
          uploadedCiphertextBytes += frame.length
        }
      }
      pendingPlaintext.clear()

      logicalBytes += bytes.length
      manifestArtifacts.push({
        adapterId: artifact.adapterId,
        relativeKey: artifact.relativeKey,
        kind: artifact.kind,
        sizeBytes: bytes.length,
        mtimeMs: artifact.mtimeMs,
        sha256Hex,
        chunkIds: artifactChunkIds,
        secretFindingsCount,
      })
    }

    const allChunkIds = [...allSnapshotChunkIds]
    const snapshotId =
      options.snapshotId ??
      `snap_${Date.now()}_${randomBytes(4).toString("hex")}`
    const manifest: EncryptedBackupManifestV1 = {
      version: 1,
      snapshotId,
      deviceId: options.deviceId,
      createdAt: new Date().toISOString(),
      scrubbedSecrets: scrubSecrets,
      artifacts: manifestArtifacts,
    }
    const sealedManifest = sealManifestFrame(subkeys, options.userId, manifest)
    await options.transport.commitSnapshot({
      snapshotId,
      deviceId: options.deviceId,
      encryptedManifest: sealedManifest.toString("base64"),
      chunkIds: allChunkIds,
    })

    return {
      snapshotId,
      deviceId: options.deviceId,
      artifactCount: manifestArtifacts.length,
      totalChunks: allChunkIds.length,
      uploadedChunks,
      dedupedChunks,
      uploadedCiphertextBytes,
      logicalBytes,
      scrubbedSecrets: scrubSecrets,
      secretFindingsCount: totalSecretFindings,
    }
  }

  async restoreSnapshot(options: {
    readonly userId: string
    readonly backupRootKey: Uint8Array
    readonly snapshot: CloudBackupSnapshotRecord
    readonly transport: AgentTraceBackupTransport
    readonly targetDir: string
  }): Promise<readonly RestoredArtifactInfo[]> {
    const subkeys = deriveBackupSubkeys(options.backupRootKey, options.userId)
    const manifestFrame = Buffer.from(
      options.snapshot.encryptedManifest,
      "base64"
    )
    const manifest = openManifestFrame(
      subkeys,
      options.userId,
      options.snapshot.snapshotId,
      options.snapshot.deviceId,
      manifestFrame
    )

    const chunkCache = new Map<string, Buffer>()
    const restored: RestoredArtifactInfo[] = []

    for (const artifact of manifest.artifacts) {
      const parts: Buffer[] = []
      for (const chunkId of artifact.chunkIds) {
        let plain = chunkCache.get(chunkId)
        if (!plain) {
          const frame = await options.transport.getChunk(chunkId)
          plain = openChunkFrame(subkeys, options.userId, chunkId, frame)
          chunkCache.set(chunkId, plain)
        }
        parts.push(plain)
      }
      const reconstructed = Buffer.concat(parts)
      const actualSha = createHash("sha256").update(reconstructed).digest("hex")
      if (actualSha !== artifact.sha256Hex) {
        throw new Error(
          `Integrity check failed restoring ${artifact.relativeKey}: SHA-256 mismatch`
        )
      }
      const destPath = ensureSafeRestoreDestination(
        options.targetDir,
        artifact.adapterId,
        artifact.relativeKey
      )
      const tmpDest = `${destPath}.${randomUUID()}.tmp`
      try {
        writeFileSync(tmpDest, reconstructed, { mode: 0o600 })
        renameSync(tmpDest, destPath)
      } catch (error) {
        try {
          rmSync(tmpDest, { force: true })
        } catch {
          // Best-effort cleanup.
        }
        throw error
      }
      restored.push({
        adapterId: artifact.adapterId,
        relativeKey: artifact.relativeKey,
        outputPath: destPath,
        sizeBytes: reconstructed.length,
        sha256Hex: actualSha,
      })
    }

    return restored
  }
}

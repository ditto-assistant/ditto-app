/**
 * Durable device-local store for scheduled Instagram posts and staged media
 * (DITTO-3681).
 *
 * Hard security invariants:
 * - Zero Instagram credentials or cookies are ever stored here; rejects any
 *   record carrying forbidden secret keys.
 * - Uses `0o700` directory + `0o600` atomic temp-file write + rename and
 *   refuses symlinks.
 * - Stages immutable copies of approved local image files inside
 *   `<dir>/staged-media/<scheduleId>/` with SHA-256 digests so scheduled posts
 *   cannot be silently swapped on disk (TOCTOU protection) or broken if the
 *   user moves the original file before the scheduled time.
 */
import { createHash, randomUUID } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { basename, extname, isAbsolute, join, resolve, sep } from "node:path"
import { containsForbiddenInstagramSecretKey } from "./instagramLocalState"

export const INSTAGRAM_SCHEDULE_FILE = "scheduled-posts.json"
export const INSTAGRAM_STAGED_MEDIA_DIR = "staged-media"
export const INSTAGRAM_MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB
export const INSTAGRAM_MAX_CAROUSEL_ITEMS = 10
export const INSTAGRAM_MAX_SCHEDULED_ENTRIES = 200

export type InstagramScheduledPostStatus =
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  | "uncertain"
  | "cancelled"
  | "missed"
  /** Instagram holds the post (`instagram_native_schedule`); Ditto is done. */
  | "scheduled_on_instagram"

export interface InstagramStagedMediaItem {
  readonly path: string
  readonly fileName: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly sizeBytes: number
  readonly sha256: string
  readonly altText?: string
}

export interface InstagramScheduledPostRecord {
  readonly id: string
  readonly proposalId: string
  readonly status: InstagramScheduledPostStatus
  readonly scheduledFor: string
  readonly timezone?: string
  readonly caption: string
  readonly location?: string
  readonly accountUsername?: string
  readonly mediaFiles: readonly InstagramStagedMediaItem[]
  readonly isCarousel: boolean
  readonly createdAt: string
  readonly updatedAt: string
  readonly publishedAt?: string
  readonly postId?: string
  readonly postUrl?: string
  readonly errorMessage?: string
}

/**
 * Sanitized summary safe to expose over IPC to the renderer (never includes
 * host absolute paths or any credentials).
 */
export interface InstagramScheduledPostSummary {
  readonly id: string
  readonly proposalId: string
  readonly status: InstagramScheduledPostStatus
  readonly scheduledFor: string
  readonly timezone?: string
  readonly caption: string
  readonly location?: string
  readonly accountUsername?: string
  readonly mediaCount: number
  readonly mediaNames: readonly string[]
  readonly isCarousel: boolean
  readonly createdAt: string
  readonly updatedAt: string
  readonly publishedAt?: string
  readonly postId?: string
  readonly postUrl?: string
  readonly errorMessage?: string
}

const VALID_STATUSES = new Set<string>([
  "scheduled",
  "publishing",
  "published",
  "failed",
  "uncertain",
  "cancelled",
  "missed",
  "scheduled_on_instagram",
])

const EXT_TO_MIME: Record<string, "image/jpeg" | "image/png" | "image/webp"> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
}

export function toScheduledPostSummary(
  record: InstagramScheduledPostRecord
): InstagramScheduledPostSummary {
  return {
    id: record.id,
    proposalId: record.proposalId,
    status: record.status,
    scheduledFor: record.scheduledFor,
    ...(record.timezone ? { timezone: record.timezone } : {}),
    caption: record.caption,
    ...(record.location ? { location: record.location } : {}),
    ...(record.accountUsername
      ? { accountUsername: record.accountUsername }
      : {}),
    mediaCount: record.mediaFiles.length,
    mediaNames: record.mediaFiles.map((m) => m.fileName),
    isCarousel: record.isCarousel,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.publishedAt ? { publishedAt: record.publishedAt } : {}),
    ...(record.postId ? { postId: record.postId } : {}),
    ...(record.postUrl ? { postUrl: record.postUrl } : {}),
    ...(record.errorMessage ? { errorMessage: record.errorMessage } : {}),
  }
}

export function detectImageMimeFromMagic(
  buf: Buffer
): "image/jpeg" | "image/png" | "image/webp" | null {
  if (
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return "image/jpeg"
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png"
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp"
  }
  return null
}

export interface ValidatedLocalImage {
  readonly realPath: string
  readonly fileName: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly sizeBytes: number
  readonly sha256: string
}

/**
 * Validates a local image file on disk: absolute path, confined to
 * `allowedRoots`, non-symlink regular file, JPEG/PNG/WebP magic bytes, size
 * <= 8 MB, and computes SHA-256.
 */
export function validateConfinedLocalImage(
  filePath: string,
  allowedRoots: readonly string[],
  allowedExactPaths?: ReadonlySet<string>
): ValidatedLocalImage {
  if (
    typeof filePath !== "string" ||
    !filePath.trim() ||
    !isAbsolute(filePath)
  ) {
    throw new Error("Local image path must be an absolute path.")
  }
  const hasRoots = Array.isArray(allowedRoots) && allowedRoots.length > 0
  const hasExact = Boolean(allowedExactPaths && allowedExactPaths.size > 0)
  if (!hasRoots && !hasExact) {
    throw new Error("Allowed local media roots are required.")
  }
  let stat
  try {
    stat = lstatSync(filePath)
  } catch {
    throw new Error("Image file could not be found on disk.")
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Refused symlinked or non-regular image file.")
  }
  const realFile = realpathSync(filePath)
  let confined = false
  if (allowedExactPaths && allowedExactPaths.size > 0) {
    for (const allowedExact of allowedExactPaths) {
      if (!allowedExact || !isAbsolute(allowedExact)) continue
      try {
        const exactStat = lstatSync(allowedExact)
        if (exactStat.isSymbolicLink() || !exactStat.isFile()) continue
        if (realpathSync(allowedExact) === realFile) {
          confined = true
          break
        }
      } catch {
        continue
      }
    }
  }
  if (!confined && hasRoots) {
    for (const root of allowedRoots) {
      if (!root || !isAbsolute(root)) continue
      let realRoot: string
      try {
        realRoot = realpathSync(root)
      } catch {
        continue
      }
      if (realFile === realRoot || realFile.startsWith(realRoot + sep)) {
        confined = true
        break
      }
    }
  }
  if (!confined) {
    throw new Error(
      "Refused local image outside approved desktop media folders."
    )
  }
  if (stat.size <= 0) {
    throw new Error("Image file is empty.")
  }
  if (stat.size > INSTAGRAM_MAX_IMAGE_BYTES) {
    throw new Error("Image file exceeds Instagram's 8 MB per-image limit.")
  }
  const ext = extname(realFile).toLowerCase()
  const extMime = EXT_TO_MIME[ext]
  if (!extMime) {
    throw new Error(
      `Unsupported image extension "${ext || "(none)"}". Use JPG, PNG, or WebP.`
    )
  }
  const bytes = readFileSync(realFile)
  if (bytes.byteLength !== stat.size) {
    throw new Error("Image file changed size while reading.")
  }
  const detectedMime = detectImageMimeFromMagic(bytes)
  if (!detectedMime) {
    throw new Error("File contents are not a valid JPEG, PNG, or WebP image.")
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  return {
    realPath: realFile,
    fileName: basename(realFile),
    mimeType: detectedMime,
    sizeBytes: bytes.byteLength,
    sha256,
  }
}

export function verifyStagedImageIntegrity(
  item: InstagramStagedMediaItem
): void {
  let stat
  try {
    stat = lstatSync(item.path)
  } catch {
    throw new Error(`Staged image "${item.fileName}" is missing.`)
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Staged image "${item.fileName}" is not a regular file.`)
  }
  if (stat.size !== item.sizeBytes) {
    throw new Error(
      `Staged image "${item.fileName}" changed size after approval.`
    )
  }
  const bytes = readFileSync(item.path)
  const digest = createHash("sha256").update(bytes).digest("hex")
  if (digest !== item.sha256) {
    throw new Error(
      `Staged image "${item.fileName}" failed SHA-256 verification before publishing.`
    )
  }
}

export interface InstagramScheduleStore {
  list(): InstagramScheduledPostRecord[]
  get(id: string): InstagramScheduledPostRecord | null
  upsert(record: InstagramScheduledPostRecord): void
  stageMediaFiles(
    scheduleId: string,
    items: readonly {
      readonly validated: ValidatedLocalImage
      readonly altText?: string
    }[]
  ): InstagramStagedMediaItem[]
  cleanupStagedMedia(scheduleId: string): void
  clearAll(): void
}

const TERMINAL_SCHEDULE_STATUSES = new Set<InstagramScheduledPostStatus>([
  "published",
  "failed",
  "cancelled",
  "missed",
])

/**
 * A `scheduled_on_instagram` post is still held by Instagram until its time
 * passes. Ditto's record is the only local trace of it, so it is never
 * evicted while held. An unparseable time cannot be held and is history.
 */
function isHeldByInstagram(
  r: InstagramScheduledPostRecord,
  nowMs: number
): boolean {
  if (r.status !== "scheduled_on_instagram") return false
  const dueMs = Date.parse(r.scheduledFor)
  return Number.isFinite(dueMs) && dueMs > nowMs
}

/**
 * Evicts one record to stay under the cap. Returns false when every candidate
 * is a post Instagram still holds; the store then stays over the cap rather
 * than losing that record.
 */
function evictOneScheduleRecord(
  recordsMap: Map<string, InstagramScheduledPostRecord>,
  protectId?: string
): boolean {
  const all = Array.from(recordsMap.values())
  if (all.length === 0) return false
  const nowMs = Date.now()
  const candidates = (
    protectId && all.length > 1 ? all.filter((r) => r.id !== protectId) : all
  ).filter((r) => !isHeldByInstagram(r, nowMs))
  if (candidates.length === 0) return false
  const nonUncertain = candidates.filter((r) => r.status !== "uncertain")
  const terminal = nonUncertain.find(
    (r) =>
      TERMINAL_SCHEDULE_STATUSES.has(r.status) ||
      r.status === "scheduled_on_instagram"
  )
  const pool = nonUncertain.length > 0 ? nonUncertain : candidates
  const evict =
    terminal ??
    pool.reduce((latest, r) =>
      Date.parse(r.scheduledFor) > Date.parse(latest.scheduledFor) ? r : latest
    )
  recordsMap.delete(evict.id)
  return true
}

export class MemoryInstagramScheduleStore implements InstagramScheduleStore {
  private readonly items = new Map<string, InstagramScheduledPostRecord>()

  list(): InstagramScheduledPostRecord[] {
    return Array.from(this.items.values()).sort((a, b) =>
      a.scheduledFor.localeCompare(b.scheduledFor)
    )
  }

  get(id: string): InstagramScheduledPostRecord | null {
    return this.items.get(id) ?? null
  }

  upsert(record: InstagramScheduledPostRecord): void {
    if (containsForbiddenInstagramSecretKey(record)) {
      throw new Error("Refused to store forbidden credential keys in schedule.")
    }
    this.items.set(record.id, record)
    while (this.items.size > INSTAGRAM_MAX_SCHEDULED_ENTRIES) {
      if (!evictOneScheduleRecord(this.items, record.id)) break
    }
  }

  stageMediaFiles(
    _scheduleId: string,
    items: readonly {
      readonly validated: ValidatedLocalImage
      readonly altText?: string
    }[]
  ): InstagramStagedMediaItem[] {
    return items.map(({ validated, altText }) => ({
      path: validated.realPath,
      fileName: validated.fileName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      sha256: validated.sha256,
      ...(altText?.trim() ? { altText: altText.trim() } : {}),
    }))
  }

  cleanupStagedMedia(_scheduleId: string): void {
    // No-op for memory store.
  }

  clearAll(): void {
    this.items.clear()
  }
}

export class FileInstagramScheduleStore implements InstagramScheduleStore {
  readonly file: string
  readonly stagedMediaRoot: string
  private readonly cache = new Map<string, InstagramScheduledPostRecord>()
  private loaded = false

  constructor(
    readonly dir: string,
    private readonly logError: (
      message: string,
      error?: unknown
    ) => void = () => undefined
  ) {
    this.file = join(dir, INSTAGRAM_SCHEDULE_FILE)
    this.stagedMediaRoot = join(dir, INSTAGRAM_STAGED_MEDIA_DIR)
  }

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    try {
      const info = lstatSync(this.file)
      if (info.isSymbolicLink() || !info.isFile()) return
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as unknown
      if (!Array.isArray(parsed)) return
      for (const item of parsed) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue
        if (containsForbiddenInstagramSecretKey(item)) continue
        const r = item as Record<string, unknown>
        if (
          typeof r.id === "string" &&
          typeof r.proposalId === "string" &&
          typeof r.status === "string" &&
          VALID_STATUSES.has(r.status) &&
          typeof r.scheduledFor === "string" &&
          typeof r.caption === "string" &&
          Array.isArray(r.mediaFiles) &&
          r.mediaFiles.length > 0 &&
          r.mediaFiles.length <= 10
        ) {
          const isCleanedTerminal =
            r.status === "published" || r.status === "cancelled"
          const stagedRoot = existsSync(this.stagedMediaRoot)
            ? realpathSync(this.stagedMediaRoot)
            : resolve(this.stagedMediaRoot)
          const mediaFilesValid = r.mediaFiles.every((entry: unknown) => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
              return false
            }
            const media = entry as Record<string, unknown>
            if (
              typeof media.path !== "string" ||
              !isAbsolute(media.path) ||
              typeof media.fileName !== "string" ||
              !media.fileName.trim() ||
              (media.mimeType !== "image/jpeg" &&
                media.mimeType !== "image/png" &&
                media.mimeType !== "image/webp") ||
              typeof media.sizeBytes !== "number" ||
              !Number.isFinite(media.sizeBytes) ||
              media.sizeBytes <= 0 ||
              media.sizeBytes > INSTAGRAM_MAX_IMAGE_BYTES ||
              typeof media.sha256 !== "string" ||
              !/^[a-f0-9]{64}$/i.test(media.sha256) ||
              (media.altText !== undefined && typeof media.altText !== "string")
            ) {
              return false
            }
            if (isCleanedTerminal && !existsSync(media.path)) {
              return resolve(media.path).startsWith(stagedRoot + sep)
            }
            try {
              const mediaInfo = lstatSync(media.path)
              if (mediaInfo.isSymbolicLink() || !mediaInfo.isFile()) {
                return false
              }
              const realPath = realpathSync(media.path)
              return realPath.startsWith(stagedRoot + sep)
            } catch {
              return false
            }
          })
          if (mediaFilesValid) {
            this.cache.set(r.id, r as unknown as InstagramScheduledPostRecord)
          }
        }
      }
    } catch {
      // Missing or corrupted file starts clean.
    }
  }

  private flush(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      const err = new Error("Refusing symlink at Instagram schedule directory.")
      this.logError("Failed to persist Instagram scheduled posts", err)
      throw err
    }
    const tempFile = `${this.file}.${randomUUID()}.tmp`
    try {
      writeFileSync(
        tempFile,
        JSON.stringify(Array.from(this.cache.values()), null, 2),
        { encoding: "utf8", mode: 0o600, flag: "wx" }
      )
      renameSync(tempFile, this.file)
      try {
        chmodSync(this.file, 0o600)
      } catch {
        // POSIX permissions ignored on Windows.
      }
    } catch (error) {
      this.logError("Failed to persist Instagram scheduled posts", error)
      throw error
    } finally {
      try {
        rmSync(tempFile, { force: true })
      } catch {
        // Best-effort cleanup must not mask the persistence result.
      }
    }
  }

  list(): InstagramScheduledPostRecord[] {
    this.ensureLoaded()
    return Array.from(this.cache.values()).sort((a, b) =>
      a.scheduledFor.localeCompare(b.scheduledFor)
    )
  }

  get(id: string): InstagramScheduledPostRecord | null {
    this.ensureLoaded()
    return this.cache.get(id) ?? null
  }

  upsert(record: InstagramScheduledPostRecord): void {
    if (containsForbiddenInstagramSecretKey(record)) {
      throw new Error(
        "Refused to store Instagram credentials or cookies outside the local Chrome profile."
      )
    }
    this.ensureLoaded()
    const previousSnapshot = new Map(this.cache)
    this.cache.set(record.id, record)
    while (this.cache.size > INSTAGRAM_MAX_SCHEDULED_ENTRIES) {
      if (!evictOneScheduleRecord(this.cache, record.id)) break
    }
    try {
      this.flush()
    } catch (error) {
      this.cache.clear()
      for (const [k, v] of previousSnapshot) {
        this.cache.set(k, v)
      }
      throw error
    }
  }

  stageMediaFiles(
    scheduleId: string,
    items: readonly {
      readonly validated: ValidatedLocalImage
      readonly altText?: string
    }[]
  ): InstagramStagedMediaItem[] {
    const safeId = scheduleId.replace(/[^A-Za-z0-9_-]/g, "")
    if (!safeId) throw new Error("Invalid schedule ID for media staging.")
    const destDir = join(this.stagedMediaRoot, safeId)
    mkdirSync(destDir, { recursive: true, mode: 0o700 })
    const out: InstagramStagedMediaItem[] = []
    for (let i = 0; i < items.length; i += 1) {
      const { validated, altText } = items[i]
      const ext = extname(validated.fileName).toLowerCase() || ".jpg"
      const destPath = join(
        destDir,
        `slide-${String(i + 1).padStart(2, "0")}${ext}`
      )
      copyFileSync(validated.realPath, destPath)
      try {
        chmodSync(destPath, 0o600)
      } catch {
        // POSIX permissions ignored on Windows.
      }
      out.push({
        path: destPath,
        fileName: validated.fileName,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        sha256: validated.sha256,
        ...(altText?.trim() ? { altText: altText.trim() } : {}),
      })
    }
    return out
  }

  cleanupStagedMedia(scheduleId: string): void {
    const safeId = scheduleId.replace(/[^A-Za-z0-9_-]/g, "")
    if (!safeId) return
    rmSync(join(this.stagedMediaRoot, safeId), { recursive: true, force: true })
  }

  clearAll(): void {
    this.cache.clear()
    this.loaded = true
    rmSync(this.file, { force: true })
    rmSync(this.stagedMediaRoot, { recursive: true, force: true })
  }
}

import { appendFileSync, renameSync, statSync } from "node:fs"

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/g
const SECRET_ASSIGNMENT_PATTERN =
  /\b(access[_-]?token|api[_-]?key|auth(?:orization)?|code|id[_-]?token|password|refresh[_-]?token|secret|session(?:[_-]?id)?|state|token)=([^\s&]+)/gi
const SECRET_HEADER_PATTERN =
  /\b(authorization|cookie|set-cookie)\s*:\s*[^\r\n]+/gi

export const DEFAULT_DESKTOP_LOG_MAX_BYTES = 2 * 1024 * 1024
export const DEFAULT_DESKTOP_LOG_DEDUPE_WINDOW_MS = 60_000
const MAX_TRACKED_LOG_KEYS = 64

function redactURL(value: string): string {
  try {
    const url = new URL(value)
    url.username = ""
    url.password = ""
    if (url.search) url.search = "?[redacted]"
    if (url.hash) url.hash = "#[redacted]"
    return url.toString()
  } catch {
    return value
  }
}

export function sanitizeDesktopLogValue(value: string): string {
  return value
    .replace(URL_PATTERN, (match) => redactURL(match))
    .replace(SECRET_ASSIGNMENT_PATTERN, "$1=[redacted]")
    .replace(SECRET_HEADER_PATTERN, "$1: [redacted]")
}

export function formatDesktopLogDetail(error?: unknown): string {
  if (error == null) return ""

  if (error instanceof Error) {
    return sanitizeDesktopLogValue(
      `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
    )
  }

  return sanitizeDesktopLogValue(String(error))
}

interface TrackedLogEntry {
  windowStartMs: number
  suppressed: number
  headline: string
}

export interface DesktopFileLoggerOptions {
  getLogPath: () => string
  maxBytes?: number
  dedupeWindowMs?: number
  now?: () => number
}

/**
 * Bounded, burst-deduplicated file logger for `desktop.log`.
 * Rotates at `maxBytes` (keeping one `.1` backup) and collapses identical
 * error bursts within `dedupeWindowMs` so offline reconnect loops cannot
 * inflate `desktop.log` to tens of megabytes.
 */
export class DesktopFileLogger {
  private readonly getLogPath: () => string
  private readonly maxBytes: number
  private readonly dedupeWindowMs: number
  private readonly now: () => number
  private readonly tracked = new Map<string, TrackedLogEntry>()

  constructor(options: DesktopFileLoggerOptions) {
    this.getLogPath = options.getLogPath
    this.maxBytes =
      typeof options.maxBytes === "number" && options.maxBytes > 0
        ? options.maxBytes
        : DEFAULT_DESKTOP_LOG_MAX_BYTES
    this.dedupeWindowMs =
      typeof options.dedupeWindowMs === "number" && options.dedupeWindowMs >= 0
        ? options.dedupeWindowMs
        : DEFAULT_DESKTOP_LOG_DEDUPE_WINDOW_MS
    this.now = options.now ?? (() => Date.now())
  }

  private writeRaw(line: string): void {
    const logPath = this.getLogPath()
    try {
      const info = statSync(logPath)
      if (info.size >= this.maxBytes) {
        renameSync(logPath, `${logPath}.1`)
      }
    } catch {
      // File may not exist yet or stat/rename may fail transiently; still append.
    }
    appendFileSync(logPath, line)
  }

  private formatSuppressedLine(nowMs: number, entry: TrackedLogEntry): string {
    const secs = Math.max(1, Math.round((nowMs - entry.windowStartMs) / 1000))
    return `[${new Date(nowMs).toISOString()}] ${entry.headline} (suppressed ${entry.suppressed} identical repeats in last ${secs}s)\n`
  }

  private pruneTracked(nowMs: number): void {
    if (this.tracked.size < MAX_TRACKED_LOG_KEYS) return
    for (const [key, entry] of this.tracked) {
      if (nowMs - entry.windowStartMs >= this.dedupeWindowMs) {
        if (entry.suppressed > 0) {
          this.writeRaw(this.formatSuppressedLine(nowMs, entry))
        }
        this.tracked.delete(key)
      }
    }
    while (this.tracked.size >= MAX_TRACKED_LOG_KEYS) {
      const oldestKey = this.tracked.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.tracked.get(oldestKey)
      if (oldest && oldest.suppressed > 0) {
        this.writeRaw(this.formatSuppressedLine(nowMs, oldest))
      }
      this.tracked.delete(oldestKey)
    }
  }

  log(message: string, error?: unknown): void {
    try {
      const nowMs = this.now()
      const sanitizedMessage = sanitizeDesktopLogValue(message)
      const detail = formatDesktopLogDetail(error)
      const firstDetailLine = detail ? detail.split("\n", 1)[0] : ""
      const key = `${sanitizedMessage}\0${firstDetailLine}`
      const existing = this.tracked.get(key)

      if (
        existing &&
        this.dedupeWindowMs > 0 &&
        nowMs - existing.windowStartMs < this.dedupeWindowMs
      ) {
        existing.suppressed += 1
        // Refresh insertion order so active recurring keys are not evicted first.
        this.tracked.delete(key)
        this.tracked.set(key, existing)
        return
      }

      let suppressedSuffix = ""
      if (existing && existing.suppressed > 0) {
        const secs = Math.max(
          1,
          Math.round((nowMs - existing.windowStartMs) / 1000)
        )
        suppressedSuffix = ` (suppressed ${existing.suppressed} identical repeats in last ${secs}s)`
      }

      // Write before tracking so a failed append does not suppress retries.
      this.writeRaw(
        `[${new Date(nowMs).toISOString()}] ${sanitizedMessage}${suppressedSuffix}${detail ? `\n${detail}` : ""}\n`
      )

      // Remove any expired entry for this key before pruning so its summary is
      // never emitted a second time when the tracked map is at capacity.
      if (existing) {
        this.tracked.delete(key)
      }
      if (this.dedupeWindowMs > 0) {
        this.pruneTracked(nowMs)
        this.tracked.set(key, {
          windowStartMs: nowMs,
          suppressed: 0,
          headline: sanitizedMessage,
        })
      }
    } catch {
      // Logging must not throw back into app lifecycle or navigation handling.
    }
  }

  flush(): void {
    const nowMs = this.now()
    for (const [key, entry] of this.tracked) {
      if (entry.suppressed > 0) {
        try {
          this.writeRaw(this.formatSuppressedLine(nowMs, entry))
        } catch {
          // Best-effort flush on shutdown: continue attempting remaining entries.
        }
      }
      this.tracked.delete(key)
    }
  }
}

/**
 * One upload state machine per composer attachment (DITTO-835).
 *
 * Uploads start when a file is attached, not when the message is sent, and a
 * send reuses whatever already finished. Each attachment moves through
 *
 *   uploading → ready
 *             ↘ waiting-online / retrying → uploading …
 *             ↘ failed (kept, retryable by the user or by the next send)
 *
 * Idempotency is per attachment: an attachment has at most one in-flight
 * attempt, a READY result is never uploaded again, and an attempt that was
 * superseded (removed, retried, rescoped) can never write its result back.
 * The upload endpoints take no idempotency key, so a request whose response
 * was lost can still leave an unreferenced object in storage; the message
 * only ever carries the one result this queue adopted.
 *
 * Framework-agnostic on purpose: the composer bridges `onChange` into a
 * signal, and the tests drive it with fake timers and a fake online state.
 */

import type { User } from "firebase/auth"

export type AttachmentUploadKind = "image" | "document" | "audio"

export type AttachmentUploadStatus =
  | "uploading"
  | "retrying"
  | "waiting-online"
  | "ready"
  | "failed"

export type AttachmentUploadItem = string | File

export type AttachmentUploadSnapshot = {
  status: AttachmentUploadStatus
  /** 1-based number of the attempt in progress or last made. */
  attempt: number
  error?: unknown
}

/**
 * Who an upload belongs to. Only `uid` is identity: a file uploaded for one
 * account is never reused for another. `sessionId` only files an image under
 * that thread's artifacts (the backend's presign metadata), so a send into a
 * different or newly created thread reuses the upload rather than doubling it.
 */
export type AttachmentUploadScope = {
  uid: string
  sessionId: string
  /** Principal captured with the scope; never compared, only used to upload. */
  user?: User
}

export type AttachmentUploadFn<R> = (
  item: AttachmentUploadItem,
  kind: AttachmentUploadKind,
  scope: AttachmentUploadScope,
  signal: AbortSignal
) => Promise<R | Error>

export type AttachmentUploadQueueOptions<R> = {
  upload: AttachmentUploadFn<R>
  onChange?: () => void
  /** Attempts per round while online, including the first. */
  maxAttempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  isOnline?: () => boolean
  /** Resolves when the browser reports it is online again (or on abort). */
  waitForOnline?: (signal: AbortSignal) => Promise<void>
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  random?: () => number
  /**
   * A finished upload older than this is uploaded again at Send. Image
   * results are presigned access URLs (24h on the backend), so a draft left
   * open overnight must not send a link that is about to expire.
   */
  maxResultAgeMs?: number
  now?: () => number
}

export class AttachmentUploadAbortedError extends Error {
  constructor() {
    super("Upload cancelled")
    this.name = "AbortError"
  }
}

/**
 * A send stopped waiting because the browser went offline. The upload itself
 * keeps waiting for the network and finishes on reconnect; the next Send
 * reuses it. A send must not straddle an outage: everything the composer
 * scope depends on (agent, surface, account) refetches on reconnect.
 */
export class AttachmentUploadOfflineError extends Error {
  constructor() {
    super("You're offline")
    this.name = "AttachmentUploadOfflineError"
  }
}

type Entry<R> = {
  item: AttachmentUploadItem
  kind: AttachmentUploadKind
  scope: AttachmentUploadScope
  status: AttachmentUploadStatus
  attempt: number
  result?: R
  readyAt?: number
  error?: unknown
  controller: AbortController
  promise: Promise<R>
  /** Sends awaiting this entry; a pinned entry survives `retain`. */
  pins: number
  /** Called when the entry starts waiting for the network. */
  offlineListeners: Set<() => void>
  /** Removed while a send held it: dropped when the last pin is released. */
  discardWhenUnpinned: boolean
}

const HTTP_STATUS_IN_MESSAGE = /\bHTTP (\d{3})\b/

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined
  const status = (error as { status?: unknown }).status
  if (typeof status === "number") return status
  const message = (error as { message?: unknown }).message
  if (typeof message !== "string") return undefined
  const match = HTTP_STATUS_IN_MESSAGE.exec(message)
  return match ? Number(match[1]) : undefined
}

export function isAbortError(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    (error as { name?: unknown }).name === "AbortError"
  )
}

/**
 * Whether trying the same bytes again could succeed. Network failures,
 * timeouts, throttling and 5xx are transient; a 4xx (too large, unsupported
 * type, signed out) is not, and retrying it would only delay the error.
 */
export function isTransientUploadError(error: unknown): boolean {
  if (isAbortError(error)) return false
  const status = errorStatus(error)
  if (status !== undefined) {
    return status === 408 || status === 425 || status === 429 || status >= 500
  }
  if (error instanceof TypeError) return true
  const message =
    error && typeof error === "object"
      ? String((error as { message?: unknown }).message ?? "")
      : String(error ?? "")
  return /failed to fetch|networkerror|network error|load failed|network request failed|timed? ?out|connection/i.test(
    message
  )
}

export function backoffDelayMs(
  retryNumber: number,
  options: { baseDelayMs: number; maxDelayMs: number; random: () => number }
): number {
  const exponential = Math.min(
    options.maxDelayMs,
    options.baseDelayMs * 2 ** Math.max(0, retryNumber - 1)
  )
  // Full jitter on the upper half so simultaneous files do not retry in step.
  return Math.round(exponential / 2 + (options.random() * exponential) / 2)
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new AttachmentUploadAbortedError())
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new AttachmentUploadAbortedError())
    }
    signal.addEventListener("abort", onAbort, { once: true })
  })
}

function defaultIsOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false
}

function defaultWaitForOnline(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new AttachmentUploadAbortedError())
    if (typeof window === "undefined" || defaultIsOnline()) return resolve()
    const cleanup = () => {
      window.removeEventListener("online", onOnline)
      signal.removeEventListener("abort", onAbort)
    }
    const onOnline = () => {
      cleanup()
      resolve()
    }
    const onAbort = () => {
      cleanup()
      reject(new AttachmentUploadAbortedError())
    }
    window.addEventListener("online", onOnline)
    signal.addEventListener("abort", onAbort, { once: true })
  })
}

function sameScope(a: AttachmentUploadScope, b: AttachmentUploadScope) {
  return a.uid === b.uid
}

export class AttachmentUploadQueue<R> {
  private readonly entries = new Map<AttachmentUploadItem, Entry<R>>()
  private readonly upload: AttachmentUploadFn<R>
  private readonly onChange: () => void
  private readonly maxAttempts: number
  private readonly baseDelayMs: number
  private readonly maxDelayMs: number
  private readonly isOnline: () => boolean
  private readonly waitForOnline: (signal: AbortSignal) => Promise<void>
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
  private readonly random: () => number
  private readonly maxResultAgeMs: number
  private readonly now: () => number

  constructor(options: AttachmentUploadQueueOptions<R>) {
    this.upload = options.upload
    this.onChange = options.onChange ?? (() => {})
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 4)
    this.baseDelayMs = options.baseDelayMs ?? 1_000
    this.maxDelayMs = options.maxDelayMs ?? 8_000
    this.isOnline = options.isOnline ?? defaultIsOnline
    this.waitForOnline = options.waitForOnline ?? defaultWaitForOnline
    this.sleep = options.sleep ?? defaultSleep
    this.random = options.random ?? Math.random
    this.maxResultAgeMs = options.maxResultAgeMs ?? 6 * 60 * 60 * 1000
    this.now = options.now ?? Date.now
  }

  snapshot(item: AttachmentUploadItem): AttachmentUploadSnapshot | undefined {
    const entry = this.entries.get(item)
    if (!entry) return undefined
    return {
      status: entry.status,
      attempt: entry.attempt,
      ...(entry.error !== undefined ? { error: entry.error } : {}),
    }
  }

  /** True when `item` already has a fresh READY upload for `scope`. */
  isReady(item: AttachmentUploadItem, scope: AttachmentUploadScope): boolean {
    const entry = this.entries.get(item)
    return (
      !!entry &&
      entry.status === "ready" &&
      sameScope(entry.scope, scope) &&
      this.now() - (entry.readyAt ?? 0) <= this.maxResultAgeMs
    )
  }

  /** True while any listed attachment is not READY. */
  hasPending(items: Iterable<AttachmentUploadItem>): boolean {
    for (const item of items) {
      const status = this.entries.get(item)?.status
      if (status !== "ready") return true
    }
    return false
  }

  /**
   * Start uploading `item` if it has never been started. Running, finished
   * and failed entries are left alone: a failed one waits for `retry` (or a
   * send) so a permanently rejected file is not hammered by every reactive
   * pass, and a file attached under one account is never uploaded to another
   * just because the account switched — only an explicit send (`resultFor`)
   * moves an upload to a new scope.
   */
  start(
    item: AttachmentUploadItem,
    kind: AttachmentUploadKind,
    scope: AttachmentUploadScope
  ): void {
    if (this.entries.has(item)) return
    this.launch(item, kind, scope)
  }

  /** Re-run a FAILED attachment. Uploading or ready entries are left alone. */
  retry(item: AttachmentUploadItem): void {
    const entry = this.entries.get(item)
    if (!entry || entry.status !== "failed") return
    this.launch(item, entry.kind, entry.scope)
  }

  retryAllFailed(): void {
    for (const [item, entry] of [...this.entries]) {
      if (entry.status === "failed") this.retry(item)
    }
  }

  /**
   * Cancel and forget one attachment (the user removed it). An attempt a send
   * is already awaiting is left to finish and dropped once that send is done.
   */
  remove(item: AttachmentUploadItem): void {
    const entry = this.entries.get(item)
    if (!entry) return
    if (entry.pins > 0) {
      entry.discardWhenUnpinned = true
      return
    }
    entry.controller.abort()
    this.entries.delete(item)
    this.onChange()
  }

  /**
   * Keep only attachments still in the composer, plus any a send is awaiting.
   * Called whenever the composer's attachment lists change.
   */
  retain(live: Iterable<AttachmentUploadItem>): void {
    const keep = new Set(live)
    let changed = false
    for (const [item, entry] of [...this.entries]) {
      if (keep.has(item)) {
        // Back in the composer (e.g. a failed send restored the draft).
        entry.discardWhenUnpinned = false
        continue
      }
      if (entry.pins > 0) {
        entry.discardWhenUnpinned = true
        continue
      }
      entry.controller.abort()
      this.entries.delete(item)
      changed = true
    }
    if (changed) this.onChange()
  }

  clear(): void {
    for (const entry of this.entries.values()) entry.controller.abort()
    const had = this.entries.size > 0
    this.entries.clear()
    if (had) this.onChange()
  }

  /**
   * The upload result a send should carry. Reuses a READY result, joins an
   * in-flight attempt, and gives a FAILED attachment one more full round —
   * pressing Send is the user asking to try again. A scope change (other
   * account) uploads again under the new scope. With `failWhenOffline`, the
   * call rejects with AttachmentUploadOfflineError as soon as the attachment
   * is waiting for the network, while the upload carries on.
   */
  async resultFor(
    item: AttachmentUploadItem,
    kind: AttachmentUploadKind,
    scope: AttachmentUploadScope,
    options: { failWhenOffline?: boolean } = {}
  ): Promise<R> {
    let entry = this.entries.get(item)
    if (
      !entry ||
      !sameScope(entry.scope, scope) ||
      entry.status === "failed" ||
      (entry.status === "ready" && !this.isReady(item, scope))
    ) {
      entry = this.launch(item, kind, scope)
    }
    for (;;) {
      const awaited: Entry<R> = entry
      awaited.pins += 1
      let stopListening = () => {}
      try {
        if (!options.failWhenOffline) return await awaited.promise
        return await Promise.race([
          awaited.promise,
          new Promise<never>((_, reject) => {
            const onOffline = () => reject(new AttachmentUploadOfflineError())
            if (awaited.status === "waiting-online") return onOffline()
            awaited.offlineListeners.add(onOffline)
            stopListening = () => awaited.offlineListeners.delete(onOffline)
          }),
        ])
      } catch (error) {
        // Superseded by a newer attempt for the same file and scope (a manual
        // retry raced this send): follow it rather than failing the send.
        const current = this.entries.get(item)
        if (
          error instanceof AttachmentUploadAbortedError &&
          current &&
          current !== awaited &&
          current.status !== "failed" &&
          sameScope(current.scope, scope)
        ) {
          entry = current
          continue
        }
        throw error
      } finally {
        stopListening()
        awaited.pins -= 1
        if (
          awaited.pins === 0 &&
          awaited.discardWhenUnpinned &&
          this.entries.get(item) === awaited
        ) {
          awaited.controller.abort()
          this.entries.delete(item)
          this.onChange()
        }
      }
    }
  }

  private launch(
    item: AttachmentUploadItem,
    kind: AttachmentUploadKind,
    scope: AttachmentUploadScope
  ): Entry<R> {
    const previous = this.entries.get(item)
    previous?.controller.abort()
    const controller = new AbortController()
    const entry: Entry<R> = {
      item,
      kind,
      scope,
      status: "uploading",
      attempt: 0,
      controller,
      promise: Promise.resolve() as unknown as Promise<R>,
      pins: 0,
      offlineListeners: new Set(),
      discardWhenUnpinned: false,
    }
    this.entries.set(item, entry)
    entry.promise = this.run(entry)
    // A send attaches its own handler; nobody else needs the rejection.
    entry.promise.catch(() => {})
    this.onChange()
    return entry
  }

  /** Only the entry currently registered for its item may write state. */
  private isCurrent(entry: Entry<R>): boolean {
    return (
      this.entries.get(entry.item) === entry && !entry.controller.signal.aborted
    )
  }

  private update(entry: Entry<R>, patch: Partial<Entry<R>>): void {
    if (!this.isCurrent(entry)) return
    Object.assign(entry, patch)
    if (patch.status === "waiting-online") {
      for (const listener of [...entry.offlineListeners]) listener()
    }
    this.onChange()
  }

  private async run(entry: Entry<R>): Promise<R> {
    const signal = entry.controller.signal
    let failures = 0
    for (;;) {
      if (!this.isOnline()) {
        this.update(entry, { status: "waiting-online" })
        await this.waitForOnline(signal)
      }
      if (signal.aborted) throw new AttachmentUploadAbortedError()
      this.update(entry, {
        status: "uploading",
        attempt: entry.attempt + 1,
        error: undefined,
      })
      let error: unknown
      try {
        const result = await this.upload(
          entry.item,
          entry.kind,
          entry.scope,
          signal
        )
        if (!(result instanceof Error)) {
          if (!this.isCurrent(entry)) throw new AttachmentUploadAbortedError()
          this.update(entry, { status: "ready", result, readyAt: this.now() })
          return result
        }
        error = result
      } catch (thrown) {
        error = thrown
      }
      if (signal.aborted) throw new AttachmentUploadAbortedError()
      if (!isTransientUploadError(error)) {
        this.update(entry, { status: "failed", error })
        throw error
      }
      // A failure while the browser says it is offline is the outage, not the
      // file: wait for the network without spending an attempt.
      if (!this.isOnline()) continue
      failures += 1
      if (failures >= this.maxAttempts) {
        this.update(entry, { status: "failed", error })
        throw error
      }
      this.update(entry, { status: "retrying", error })
      await this.sleep(
        backoffDelayMs(failures, {
          baseDelayMs: this.baseDelayMs,
          maxDelayMs: this.maxDelayMs,
          random: this.random,
        }),
        signal
      )
    }
  }
}

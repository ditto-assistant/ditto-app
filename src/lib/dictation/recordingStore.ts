/**
 * Device-local copy of dictation audio, written while the person talks.
 *
 * Dictation used to hold its audio only in memory, so a reload, a crash, a
 * navigation or a failed transcription could take a long recording with it.
 * Every few seconds of 16 kHz PCM is now written to IndexedDB as it is
 * captured. The copy is deleted once its text reaches the composer (or the
 * person discards it), and kept when anything fails, so the composer can offer
 * it again on the next visit.
 *
 * Privacy: the audio never leaves this device through this module. Records are
 * scoped to the Firebase uid that made them, expire after MAX_AGE_MS, and are
 * removed by `deleteRecordingsForUser` on sign-out.
 *
 * Every function degrades to a no-op when IndexedDB is missing, blocked or
 * full (private windows, quota): recording itself must never fail because the
 * safety copy could not be written.
 */

const DATABASE = "ditto-dictation-recordings"
const VERSION = 1
const RECORDINGS = "recordings"
const CHUNKS = "chunks"
const BY_UID = "uid"

/** Local copies older than this are deleted rather than offered back. */
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface StoredRecording {
  id: string
  uid: string
  startedAt: number
  updatedAt: number
  sampleRate: number
  /** PCM samples written so far. */
  samples: number
  /** Chunks written so far; chunk seqs are 0..chunks-1. */
  chunks: number
  /** "recording" until stop() flushed the tail; a crash leaves it here. */
  state: "recording" | "stopped"
  /** The capture ran past the cap and the end of the recording was dropped. */
  truncated?: boolean
  /**
   * Set once the capturing tab actually holds this recording's Web Lock. Only
   * then does "no lock held" prove the tab is gone; before it (the request is
   * pending or was refused) the quiet-window test applies instead.
   */
  locked?: boolean
}

interface StoredChunk {
  id: string
  seq: number
  pcm: ArrayBuffer
}

/**
 * A "recording" whose last write landed this recently may still be live in
 * another tab (chunks land every 3 s). Older ones were left by a tab that
 * closed or crashed mid-recording.
 */
export const LIVE_WINDOW_MS = 10_000

// A tab that is capturing a recording holds a Web Lock named after it, so
// other tabs can tell a live recording (even one whose tab is throttled in the
// background) from one a closed or crashed tab left behind; the browser
// releases the lock when the tab goes away. Without Web Locks, quiet for
// LIVE_WINDOW_MS is the fallback test.
const LOCK_PREFIX = "ditto-dictation-recording:"
const liveLocks = new Map<string, { uid: string; release: () => void }>()

function lockManager(): LockManager | null {
  try {
    return typeof navigator !== "undefined" && navigator.locks
      ? navigator.locks
      : null
  } catch {
    return null
  }
}

function holdLiveLock(id: string, uid: string): void {
  const locks = lockManager()
  if (!locks || liveLocks.has(id)) return
  let releasedLock = false
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = () => {
      releasedLock = true
      resolve()
    }
  })
  liveLocks.set(id, { uid, release })
  void locks
    .request(LOCK_PREFIX + id, { mode: "exclusive" }, () => {
      // Do not mark locked if releaseLiveLock already ran before grant
      // (TLA+ counterexample: Init -> createR1Start -> createR1Commit -> markStoppedR1 -> grantR1Lock -> commitR1MarkLocked).
      if (releasedLock) return held
      void markLocked(id)
      return held
    })
    .catch(() => {})
}

async function markLocked(id: string): Promise<void> {
  try {
    await run<void>("readwrite", (recordings) => {
      const get = recordings.get(id)
      get.onsuccess = () => {
        const record = get.result as StoredRecording | undefined
        if (record && record.state === "recording") {
          recordings.put({ ...record, locked: true })
        }
      }
    })
  } catch {
    // Unmarked, the record falls back to the quiet-window test.
  }
}

function releaseLiveLock(id: string): void {
  liveLocks.get(id)?.release()
  liveLocks.delete(id)
}

/** Recordings some tab is still capturing; null without Web Locks. */
async function liveRecordingIds(): Promise<Set<string> | null> {
  const locks = lockManager()
  if (!locks) return null
  try {
    const snapshot = await locks.query()
    const ids = new Set<string>()
    for (const lock of snapshot.held ?? []) {
      if (lock.name?.startsWith(LOCK_PREFIX)) {
        ids.add(lock.name.slice(LOCK_PREFIX.length))
      }
    }
    return ids
  } catch {
    return null
  }
}

export interface RecordingList {
  recordings: StoredRecording[]
  /** When a recording hidden as live becomes offerable; null if none. */
  recheckAt: number | null
}

const CHANNEL = "ditto-dictation-recordings"
const listeners = new Set<() => void>()
let channel: BroadcastChannel | null = null

function notifyChanged(): void {
  for (const listener of listeners) listener()
  try {
    channel?.postMessage("changed")
  } catch {
    // Other tabs still converge on their next read.
  }
}

/**
 * Called when recordings are stopped, released or deleted, in this tab or
 * another one, so a notice offering one can refresh instead of going stale.
 */
export function onRecordingsChanged(listener: () => void): () => void {
  listeners.add(listener)
  if (!channel && typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL)
      channel.onmessage = () => {
        for (const l of listeners) l()
      }
    } catch {
      channel = null
    }
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && channel) {
      channel.close()
      channel = null
    }
  }
}

let dbPromise: Promise<IDBDatabase> | null = null
// Recordings released in this tab whose delete may not have committed yet;
// listRecordings never offers them back.
const released = new Set<string>()

// Accounts whose copies were just deleted on sign-out. A recorder that is
// still writing its tail must not recreate audio for them; the window only
// needs to outlast those last writes.
const REVOKE_WINDOW_MS = 60_000
const revokedUntil = new Map<string, number>()

function isRevoked(uid: string, now: number = Date.now()): boolean {
  const until = revokedUntil.get(uid)
  if (until === undefined) return false
  if (now < until) return true
  revokedUntil.delete(uid)
  return false
}

/** Hide a recording from listRecordings now, ahead of its async delete. */
export function markReleased(id: string): void {
  released.add(id)
  notifyChanged()
}

function hasIndexedDB(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null
  } catch {
    return false
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION)
    request.onerror = () => reject(request.error)
    request.onblocked = () =>
      reject(new Error("Dictation recording storage is blocked"))
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(RECORDINGS)) {
        const recordings = db.createObjectStore(RECORDINGS, { keyPath: "id" })
        recordings.createIndex(BY_UID, "uid", { unique: false })
      }
      if (!db.objectStoreNames.contains(CHUNKS)) {
        db.createObjectStore(CHUNKS, { keyPath: ["id", "seq"] })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      // Another tab upgrading the schema must not be blocked by this one.
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
  })
  dbPromise = opening
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null
  })
  return opening
}

function run<T>(
  mode: IDBTransactionMode,
  body: (
    recordings: IDBObjectStore,
    chunks: IDBObjectStore,
    done: (value: T) => void
  ) => void
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction([RECORDINGS, CHUNKS], mode)
        let result: T
        tx.oncomplete = () => resolve(result)
        tx.onabort = () =>
          reject(tx.error ?? new Error("Dictation storage transaction aborted"))
        tx.onerror = () =>
          reject(tx.error ?? new Error("Dictation storage transaction failed"))
        body(tx.objectStore(RECORDINGS), tx.objectStore(CHUNKS), (value) => {
          result = value
        })
      })
  )
}

function deleteChunks(chunks: IDBObjectStore, id: string): void {
  chunks.delete(
    IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER], false, false)
  )
}

function newRecordingId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Starts a local copy. Null when the device cannot store one. */
export async function createRecording(
  uid: string,
  sampleRate: number,
  now: number = Date.now()
): Promise<string | null> {
  if (!uid || !hasIndexedDB() || isRevoked(uid)) return null
  const record: StoredRecording = {
    id: newRecordingId(),
    uid,
    startedAt: now,
    updatedAt: now,
    sampleRate,
    samples: 0,
    chunks: 0,
    state: "recording",
  }
  try {
    const saved = await run<boolean>("readwrite", (recordings, _, done) => {
      // Re-check revocation inside the transaction so sign-out cannot be raced
      // by an in-flight createRecording
      // (TLA+ counterexample: Init -> createR1Start -> signOutDeleteU1 -> createR1Commit).
      if (isRevoked(uid)) {
        done(false)
        return
      }
      recordings.put(record)
      done(true)
    })
    if (!saved) return null
    if (isRevoked(uid)) {
      void deleteRecording(record.id)
      return null
    }
    holdLiveLock(record.id, uid)
    return record.id
  } catch (err) {
    console.warn("[dictation] local recording copy unavailable", err)
    return null
  }
}

/**
 * Appends one chunk. The chunk and the record's counters are written in one
 * transaction, so a crash never leaves a counter that names a missing chunk.
 */
export async function appendChunk(
  id: string,
  seq: number,
  pcm: Int16Array,
  now: number = Date.now()
): Promise<boolean> {
  if (!hasIndexedDB() || released.has(id)) return false
  try {
    // False when the record is gone (released or deleted elsewhere): the
    // chunk was not saved and the caller must not count on it.
    return await run<boolean>("readwrite", (recordings, chunks, done) => {
      done(false)
      const get = recordings.get(id)
      get.onsuccess = () => {
        const record = get.result as StoredRecording | undefined
        if (!record) return
        // Refuse writes to recordings marked released or revoked on sign-out
        // (TLA+ counterexample: Init -> createR1Start -> createR1Commit -> markReleasedR1 -> appendChunkR1).
        if (released.has(id) || isRevoked(record.uid)) {
          recordings.delete(id)
          deleteChunks(chunks, id)
          return
        }
        done(true)
        const copy = pcm.slice().buffer
        chunks.put({ id, seq, pcm: copy } satisfies StoredChunk)
        recordings.put({
          ...record,
          chunks: Math.max(record.chunks, seq + 1),
          samples: record.samples + pcm.length,
          updatedAt: now,
        } satisfies StoredRecording)
      }
    })
  } catch (err) {
    console.warn("[dictation] could not save audio chunk locally", err)
    return false
  }
}

export async function markStopped(
  id: string,
  options: { truncated?: boolean } = {}
): Promise<void> {
  releaseLiveLock(id)
  if (!hasIndexedDB()) return
  try {
    await run<void>("readwrite", (recordings) => {
      const get = recordings.get(id)
      get.onsuccess = () => {
        const record = get.result as StoredRecording | undefined
        if (record) {
          recordings.put({
            ...record,
            state: "stopped",
            truncated: options.truncated ?? record.truncated ?? false,
          })
        }
      }
    })
    notifyChanged()
  } catch {
    // The copy is still recoverable as "recording".
  }
}

export async function getRecording(
  id: string
): Promise<StoredRecording | null> {
  if (!hasIndexedDB()) return null
  try {
    return await run<StoredRecording | null>(
      "readonly",
      (recordings, _, done) => {
        const get = recordings.get(id)
        get.onsuccess = () =>
          done((get.result as StoredRecording | undefined) ?? null)
      }
    )
  } catch {
    return null
  }
}

/**
 * The recording's PCM in capture order. Null when it is gone or belongs to
 * another account; "unreadable" when storage failed and it may still exist.
 */
export async function loadRecordingPcm(
  id: string,
  uid: string
): Promise<{ chunks: Int16Array[]; truncated: boolean } | null | "unreadable"> {
  if (!hasIndexedDB()) return null
  try {
    return await run<{ chunks: Int16Array[]; truncated: boolean } | null>(
      "readonly",
      (recordings, chunks, done) => {
        const get = recordings.get(id)
        get.onsuccess = () => {
          const record = get.result as StoredRecording | undefined
          if (!record || record.uid !== uid) {
            done(null)
            return
          }
          const all = chunks.getAll(
            IDBKeyRange.bound(
              [id, 0],
              [id, Number.MAX_SAFE_INTEGER],
              false,
              false
            )
          )
          all.onsuccess = () => {
            const rows = (all.result as StoredChunk[])
              .slice()
              .sort((a, b) => a.seq - b.seq)
            done({
              chunks: rows.map((row) => new Int16Array(row.pcm)),
              truncated: record.truncated === true,
            })
          }
        }
      }
    )
  } catch {
    return "unreadable"
  }
}

export async function deleteRecording(id: string): Promise<void> {
  released.add(id)
  releaseLiveLock(id)
  if (!hasIndexedDB()) return
  try {
    await run<void>("readwrite", (recordings, chunks) => {
      recordings.delete(id)
      deleteChunks(chunks, id)
    })
    notifyChanged()
  } catch (err) {
    console.warn("[dictation] could not delete local recording copy", err)
  }
}

/**
 * Recordings this account left behind, newest first. Expired and empty ones
 * are deleted on the way. `exclude` skips a recording that is still live.
 */
export async function listRecordings(
  uid: string,
  options: { now?: number; exclude?: ReadonlySet<string> } = {}
): Promise<RecordingList> {
  const empty: RecordingList = { recordings: [], recheckAt: null }
  if (!uid || !hasIndexedDB()) return empty
  const now = options.now ?? Date.now()
  const live = await liveRecordingIds()
  try {
    return await run<RecordingList>("readwrite", (recordings, chunks, done) => {
      done(empty)
      const req = recordings.index(BY_UID).getAll(uid)
      req.onsuccess = () => {
        const kept: StoredRecording[] = []
        let recheckAt: number | null = null
        for (const record of req.result as StoredRecording[]) {
          if (options.exclude?.has(record.id)) continue
          if (released.has(record.id)) {
            // Its delete may have failed: finish it here rather than leave
            // a hidden copy behind until it expires.
            recordings.delete(record.id)
            deleteChunks(chunks, record.id)
            continue
          }
          const expired = now - record.updatedAt > MAX_AGE_MS
          if (expired || (record.samples === 0 && record.state === "stopped")) {
            // Expired, or a finished start that never captured audio.
            recordings.delete(record.id)
            deleteChunks(chunks, record.id)
            continue
          }
          // The lock answers only for a record whose tab marked it as held;
          // otherwise (lock pending, refused, or no Web Locks) a recording
          // counts as live until it has been quiet for LIVE_WINDOW_MS.
          // Only "recording" records can be live; a stale lock snapshot taken
          // just before markStopped must not hide an already stopped copy
          // (TLA+ counterexample: ... -> listU1TakeLockSnapshot -> markStoppedR1 -> listU1ReadIdb).
          const lockKnown = live !== null && record.locked === true
          const stillLive =
            record.state === "recording" &&
            (lockKnown
              ? live.has(record.id)
              : now - record.updatedAt < LIVE_WINDOW_MS)
          if (stillLive) {
            // Being captured in another tab: look again later.
            const at = lockKnown
              ? now + LIVE_WINDOW_MS
              : record.updatedAt + LIVE_WINDOW_MS
            recheckAt = recheckAt === null ? at : Math.min(recheckAt, at)
            continue
          }
          // An empty "recording" stays (hidden) until it expires: a tab
          // that has not produced its first chunk yet must keep its record.
          if (record.samples === 0) continue
          kept.push(record)
        }
        kept.sort((a, b) => b.startedAt - a.startedAt)
        done({ recordings: kept, recheckAt })
      }
    })
  } catch {
    return empty
  }
}

/** Removes every local copy for an account, e.g. on sign-out. */
export async function deleteRecordingsForUser(uid: string): Promise<void> {
  if (!uid) return
  revokedUntil.set(uid, Date.now() + REVOKE_WINDOW_MS)
  // Release in-tab Web Locks and suppress in-flight recordings for this
  // account immediately on sign-out
  // (TLA+ counterexample: Init -> createR1Start -> createR1Commit -> signOutDeleteU1).
  for (const [id, entry] of liveLocks) {
    if (entry.uid === uid) {
      released.add(id)
      entry.release()
      liveLocks.delete(id)
    }
  }
  if (!hasIndexedDB()) return
  try {
    await run<void>("readwrite", (recordings, chunks) => {
      const req = recordings.index(BY_UID).getAllKeys(uid)
      req.onsuccess = () => {
        for (const key of req.result) {
          const id = String(key)
          released.add(id)
          releaseLiveLock(id)
          recordings.delete(key)
          deleteChunks(chunks, id)
        }
      }
    })
    notifyChanged()
  } catch {
    // Nothing else to do; records still expire after MAX_AGE_MS.
  }
}

/** Test hook: forget the cached connection after fake-indexeddb is reset. */
export function resetRecordingStoreForTests(): void {
  dbPromise = null
  released.clear()
  for (const entry of liveLocks.values()) entry.release()
  liveLocks.clear()
  revokedUntil.clear()
}

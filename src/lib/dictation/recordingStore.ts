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
}

interface StoredChunk {
  id: string
  seq: number
  pcm: ArrayBuffer
}

/** A recording whose last write landed this recently may be live in another tab. */
const LIVE_WINDOW_MS = 15_000

let dbPromise: Promise<IDBDatabase> | null = null
// Recordings released in this tab whose delete may not have committed yet;
// listRecordings never offers them back.
const released = new Set<string>()

/** Hide a recording from listRecordings now, ahead of its async delete. */
export function markReleased(id: string): void {
  released.add(id)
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
  if (!uid || !hasIndexedDB()) return null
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
    await run<void>("readwrite", (recordings) => {
      recordings.put(record)
    })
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
  if (!hasIndexedDB()) return false
  try {
    await run<void>("readwrite", (recordings, chunks) => {
      const get = recordings.get(id)
      get.onsuccess = () => {
        const record = get.result as StoredRecording | undefined
        if (!record) return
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
    return true
  } catch (err) {
    console.warn("[dictation] could not save audio chunk locally", err)
    return false
  }
}

export async function markStopped(id: string): Promise<void> {
  if (!hasIndexedDB()) return
  try {
    await run<void>("readwrite", (recordings) => {
      const get = recordings.get(id)
      get.onsuccess = () => {
        const record = get.result as StoredRecording | undefined
        if (record) recordings.put({ ...record, state: "stopped" })
      }
    })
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

/** The recording's PCM in capture order, or null when it is gone. */
export async function loadRecordingPcm(
  id: string
): Promise<Int16Array[] | null> {
  if (!hasIndexedDB()) return null
  try {
    return await run<Int16Array[] | null>(
      "readonly",
      (recordings, chunks, done) => {
        const get = recordings.get(id)
        get.onsuccess = () => {
          if (!get.result) {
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
            done(rows.map((row) => new Int16Array(row.pcm)))
          }
        }
      }
    )
  } catch {
    return null
  }
}

export async function deleteRecording(id: string): Promise<void> {
  released.add(id)
  if (!hasIndexedDB()) return
  try {
    await run<void>("readwrite", (recordings, chunks) => {
      recordings.delete(id)
      deleteChunks(chunks, id)
    })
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
): Promise<StoredRecording[]> {
  if (!uid || !hasIndexedDB()) return []
  const now = options.now ?? Date.now()
  try {
    return await run<StoredRecording[]>(
      "readwrite",
      (recordings, chunks, done) => {
        const req = recordings.index(BY_UID).getAll(uid)
        req.onsuccess = () => {
          const kept: StoredRecording[] = []
          for (const record of req.result as StoredRecording[]) {
            if (options.exclude?.has(record.id) || released.has(record.id)) {
              continue
            }
            if (
              record.state === "recording" &&
              now - record.updatedAt < LIVE_WINDOW_MS
            ) {
              continue
            }
            const expired = now - record.updatedAt > MAX_AGE_MS
            if (expired || record.samples === 0) {
              // An empty record is a start that never captured audio; only
              // drop it once it is clearly not a live session in another tab.
              if (expired || now - record.updatedAt > 60_000) {
                recordings.delete(record.id)
                deleteChunks(chunks, record.id)
              }
              continue
            }
            kept.push(record)
          }
          kept.sort((a, b) => b.startedAt - a.startedAt)
          done(kept)
        }
      }
    )
  } catch {
    return []
  }
}

/** Removes every local copy for an account, e.g. on sign-out. */
export async function deleteRecordingsForUser(uid: string): Promise<void> {
  if (!uid || !hasIndexedDB()) return
  try {
    await run<void>("readwrite", (recordings, chunks) => {
      const req = recordings.index(BY_UID).getAllKeys(uid)
      req.onsuccess = () => {
        for (const key of req.result) {
          recordings.delete(key)
          deleteChunks(chunks, String(key))
        }
      }
    })
  } catch {
    // Nothing else to do; records still expire after MAX_AGE_MS.
  }
}

/** Test hook: forget the cached connection after fake-indexeddb is reset. */
export function resetRecordingStoreForTests(): void {
  dbPromise = null
  released.clear()
}

import type { Workbook } from "exceljs"
import { accountKeyPart } from "@/lib/accountStorage"
import type { LegacyWorkbookSnapshot } from "./legacyWorkbookSnapshot"

/** A spreadsheet as this browser keeps it, with the edits not yet saved. */
export interface StoredWorkbook {
  sourceIdentity?: string
  name: string
  model?: Workbook["model"]
  native?: LegacyWorkbookSnapshot
  baseRevision?: number
  dirty?: boolean
  isCopy?: boolean
  copyArtifactId?: string
}

const STORE = "workbooks"

// An open editor writes its edits once more as it closes, and one in another
// tab can stay open, so a write can come after its file was deleted. A marker
// next to the records, with no contents, tells such a write from one by an
// editor opened later, on a file restored from Trash.
//
// Which came first is counted, not timed: the clock can be changed while an
// editor is open. Every deletion takes the next number, and an editor remembers
// the last one from when it opened.
interface DeletedMarker {
  /** For clearing old markers away. */
  deletedAt: number
  /** Missing on a marker from an earlier version. */
  deletion?: number
}
const DELETIONS = "deletions"
const markerKey = (slot: string) => `deleted:${slot}`
const MARKER_LIFETIME = 30 * 24 * 60 * 60 * 1000

export interface WorkbookSession {
  openedAt: number
  /** The last deletion before it opened. */
  deletions: Promise<number>
}

/** Marks when an editor opened, for its later writes. */
export const openWorkbookSession = (): WorkbookSession => ({
  openedAt: Date.now(),
  deletions: run<number>("readonly", (store) => store.get(DELETIONS)).then(
    (count) => count ?? 0,
    // Unknown, so a deletion counts as later: never write back what went.
    () => -1
  ),
})

/** Takes the next number, in the transaction that deletes. */
function nextDeletion(
  store: IDBObjectStore,
  use: (marker: DeletedMarker) => void
): void {
  const request: IDBRequest<number | undefined> = store.get(DELETIONS)
  request.onsuccess = () => {
    const deletion = (request.result ?? 0) + 1
    store.put(deletion, DELETIONS)
    use({ deletedAt: Date.now(), deletion })
  }
}

/** The file was deleted while its editor was open, so nothing was written. */
export class WorkbookDeletedError extends Error {
  override name = "WorkbookDeletedError"
}

/** What an account's slots begin with, and no other account's do. */
const accountPrefix = (uid: string) => `${accountKeyPart(uid)}:`
const spacePrefix = (uid: string, kgID: string) =>
  `${accountPrefix(uid)}${kgID}:`

/** Set when an account is removed; covers every slot it had open. */
const accountMarkerKey = (slotOrPrefix: string) =>
  markerKey(slotOrPrefix.slice(0, slotOrPrefix.indexOf(":") + 1))

/** The slot of a Library spreadsheet, an uploaded .xlsx (its source) or neither. */
export function workbookSlot(slot: {
  uid: string | undefined
  kgID: string
  artifactId?: string
  sourceId?: string
}): string {
  const file =
    slot.artifactId || (slot.sourceId ? `source:${slot.sourceId}` : "new")
  return spacePrefix(slot.uid ?? "anonymous", slot.kgID) + file
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("ditto-local-workbooks", 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T> | undefined
): Promise<T | undefined> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      const request = work(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request?.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export const readStoredWorkbook = (
  slot: string
): Promise<StoredWorkbook | undefined> =>
  run<StoredWorkbook>("readonly", (store) => store.get(slot))

export async function writeStoredWorkbook(
  slot: string,
  record: StoredWorkbook,
  session: WorkbookSession
): Promise<void> {
  const before = await session.deletions
  const isLater = ({ deletion, deletedAt }: DeletedMarker) =>
    deletion === undefined ? deletedAt >= session.openedAt : deletion > before
  let deleted = false
  try {
    // One transaction, so that a delete in another tab can't come in between.
    await run("readwrite", (store) => {
      for (const key of [markerKey(slot), accountMarkerKey(slot)]) {
        const marker: IDBRequest<DeletedMarker | undefined> = store.get(key)
        marker.onsuccess = () => {
          if (deleted || !marker.result || !isLater(marker.result)) return
          deleted = true
          // Takes the write below back.
          store.transaction.abort()
        }
      }
      return store.put(record, slot)
    })
  } catch (cause) {
    if (deleted) throw new WorkbookDeletedError("This spreadsheet was deleted.")
    throw cause
  }
}

/** The file id in an uploaded .xlsx's slot, which ends in `source:[agent, id]`. */
function sourceArtifactId(file: string): string | undefined {
  if (!file.startsWith("source:")) return undefined
  try {
    const source: unknown = JSON.parse(file.slice("source:".length))
    return Array.isArray(source) ? String(source[1]) : undefined
  } catch {
    return undefined
  }
}

/**
 * Removes what this browser keeps of a deleted Library file. A slot of another
 * file can hold a copy that was saved as the deleted one: it goes too, unless
 * it has unsaved edits. Those stay, and save as a new file. A file that can
 * come back from Trash keeps its own unsaved edits too (`keepUnsaved`).
 */
export async function forgetStoredWorkbook(
  uid: string,
  kgID: string,
  artifactId: string,
  { keepUnsaved = false }: { keepUnsaved?: boolean } = {}
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const prefix = spacePrefix(uid, kgID)
  const now = Date.now()
  try {
    await run("readwrite", (store) => {
      nextDeletion(store, (marker) => {
        const mark = (slot: string) => store.put(marker, markerKey(slot))
        if (!keepUnsaved) mark(prefix + artifactId)
        const request = store.openCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          const slot = String(cursor.key)
          if (slot.startsWith(markerKey(""))) {
            const { deletedAt } = cursor.value as DeletedMarker
            if (now - deletedAt > MARKER_LIFETIME) cursor.delete()
          } else if (slot.startsWith(prefix)) {
            const file = slot.slice(prefix.length)
            const record = cursor.value as StoredWorkbook
            if (file === artifactId || sourceArtifactId(file) === artifactId) {
              if (!keepUnsaved) mark(slot)
              if (!keepUnsaved || record.dirty === false) cursor.delete()
            } else if (record.isCopy && record.copyArtifactId === artifactId) {
              if (record.dirty === false) cursor.delete()
              else
                cursor.update({
                  ...record,
                  copyArtifactId: undefined,
                  baseRevision: undefined,
                } satisfies StoredWorkbook)
            }
          }
          cursor.continue()
        }
      })
      return undefined
    })
  } catch (cause) {
    console.error(
      "Could not remove a deleted spreadsheet from this browser",
      cause instanceof Error ? cause.name : ""
    )
  }
}

/**
 * Removes every spreadsheet this browser keeps for an account that was removed
 * from it, unsaved edits included. An editor still open then can't write its
 * own back; one opened after the account is added again can.
 */
export async function forgetAccountWorkbooks(uid: string): Promise<void> {
  if (!uid || typeof indexedDB === "undefined") return
  try {
    await run("readwrite", (store) => {
      nextDeletion(store, (marker) => {
        const prefix = accountPrefix(uid)
        store.put(marker, accountMarkerKey(prefix))
        const request = store.openCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          const key = String(cursor.key)
          if (
            key.startsWith(prefix) ||
            (key.startsWith(markerKey(prefix)) &&
              key !== accountMarkerKey(prefix))
          )
            cursor.delete()
          cursor.continue()
        }
      })
      return undefined
    })
  } catch (cause) {
    console.error(
      "Could not remove an account's spreadsheets from this browser",
      cause instanceof Error ? cause.name : ""
    )
  }
}

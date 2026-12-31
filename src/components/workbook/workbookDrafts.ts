import type { Workbook } from "exceljs"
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

// An open editor writes its edits once more as it closes, which can come after
// its file was deleted. Counting opens and deletes tells that late write from
// one by an editor opened later, on a file restored from Trash.
let clock = 0
const deletedAt = new Map<string, number>()

/** Marks when an editor opened, for its later writes. */
export const openWorkbookSession = (): number => ++clock

const spacePrefix = (uid: string, kgID: string) => `${uid}:${kgID}:`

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
  session: number
): Promise<void> {
  await run("readwrite", (store) =>
    (deletedAt.get(slot) ?? 0) > session ? undefined : store.put(record, slot)
  )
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
 * it has unsaved edits. Those stay, and save as a new file.
 */
export async function forgetStoredWorkbook(
  uid: string,
  kgID: string,
  artifactId: string
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const prefix = spacePrefix(uid, kgID)
  deletedAt.set(prefix + artifactId, ++clock)
  try {
    await run("readwrite", (store) => {
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const slot = String(cursor.key)
        if (slot.startsWith(prefix)) {
          const file = slot.slice(prefix.length)
          const record = cursor.value as StoredWorkbook
          if (file === artifactId || sourceArtifactId(file) === artifactId) {
            deletedAt.set(slot, clock)
            cursor.delete()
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
      return undefined
    })
  } catch (cause) {
    console.error(
      "Could not remove a deleted spreadsheet from this browser",
      cause instanceof Error ? cause.name : ""
    )
  }
}

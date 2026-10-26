import type { DraftScope } from "./composerDrafts"

// Operation receipts outlive private form pruning. Only owner/resource IDs and
// an opaque payload digest are stored here, never titles, messages or file bytes.
const DATABASE = "ditto-groupme-tool-intents"
const STORE = "intents"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export interface GroupMeToolIntent {
  key: string
  actionId: string
}
type StoredIntent = { actionId: string; confirmed: boolean }
const parseIntent = (value: unknown): StoredIntent => {
  if (
    !value ||
    typeof value !== "object" ||
    !("actionId" in value) ||
    typeof value.actionId !== "string" ||
    !UUID.test(value.actionId) ||
    !("confirmed" in value) ||
    typeof value.confirmed !== "boolean"
  )
    throw new Error("GroupMe operation identity could not be read")
  return { actionId: value.actionId, confirmed: value.confirmed }
}
const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    let failed = false
    request.onerror = () => {
      failed = true
      reject(request.error)
    }
    request.onblocked = () => {
      failed = true
      reject(new Error("GroupMe operation storage is blocked"))
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => {
      if (failed) request.result.close()
      else resolve(request.result)
    }
  })
const transact = async <T>(
  key: string,
  change: (stored: unknown, store: IDBObjectStore) => T
): Promise<T> => {
  const db = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite")
      const store = transaction.objectStore(STORE)
      const request = store.get(key)
      let result: T
      let failure: unknown
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () =>
        reject(
          failure ??
            transaction.error ??
            new Error("GroupMe operation transaction aborted")
        )
      request.onsuccess = () => {
        try {
          result = change(request.result, store)
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}

/** Atomic admission across tabs, stable across sign-out/account-version changes. */
export const beginGroupMeToolIntent = async (
  scope: DraftScope,
  payload: string,
  previousActionId?: string
): Promise<GroupMeToolIntent> => {
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload))
    ),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("")
  const key = JSON.stringify([
    scope.uid,
    scope.agentID,
    scope.kgID ?? "",
    digest,
  ])
  return transact(key, (stored, store) => {
    const existing = stored === undefined ? null : parseIntent(stored)
    if (
      existing &&
      (!existing.confirmed || previousActionId === existing.actionId)
    )
      return { key, actionId: existing.actionId }
    const actionId =
      !existing && previousActionId ? previousActionId : crypto.randomUUID()
    if (!UUID.test(actionId))
      throw new Error("GroupMe operation identity is invalid")
    store.put({ actionId, confirmed: false } satisfies StoredIntent, key)
    return { key, actionId }
  })
}

/** A durable receipt supersedes stale draft IDs even when removeItem is refused. */
export const confirmGroupMeToolIntent = async (
  intent: GroupMeToolIntent
): Promise<boolean> => {
  try {
    return await transact(intent.key, (stored, store) => {
      if (stored === undefined) return false
      const current = parseIntent(stored)
      if (current.actionId !== intent.actionId) return false
      store.put({ ...current, confirmed: true }, intent.key)
      return true
    })
  } catch {
    return false
  }
}

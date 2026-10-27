/** Unresolved delete gestures contain IDs only and never expire or evict one another. */
const DATABASE = "ditto-connector-delete-intents"
const STORE = "intents"
const PREFIX = "ditto:connector-delete-intent:v1:"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface ConnectorDeleteScope {
  uid: string
  sessionID: string
  messageID: string
  forEveryone: boolean
}
export interface ConnectorDeleteIntent {
  key: string
  actionId: string
}
const intentKey = (scope: ConnectorDeleteScope) =>
  PREFIX +
  JSON.stringify([
    scope.uid,
    scope.sessionID,
    scope.messageID,
    scope.forEveryone,
  ])
const parseIntent = (value: unknown): { actionId: string } => {
  if (
    !value ||
    typeof value !== "object" ||
    !("actionId" in value) ||
    typeof value.actionId !== "string" ||
    !UUID.test(value.actionId)
  )
    throw new Error("Unresolved delete identity could not be read")
  return { actionId: value.actionId }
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
      reject(new Error("Delete identity storage is blocked"))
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

/** One readwrite transaction serializes admission and retirement across tabs. */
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
            new Error("Delete identity transaction aborted")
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

/** Resolve only after atomic, durable admission; request success alone is insufficient. */
export const beginConnectorDeleteIntent = (
  scope: ConnectorDeleteScope
): Promise<ConnectorDeleteIntent> => {
  const key = intentKey(scope)
  return transact(key, (stored, store) => {
    const value =
      stored === undefined
        ? { actionId: crypto.randomUUID() }
        : parseIntent(stored)
    if (stored === undefined) store.add(value, key)
    return { key, ...value }
  })
}

/** Only an authoritative outcome can retire this exact admitted gesture. */
export const retireConnectorDeleteIntent = async (
  intent: ConnectorDeleteIntent
): Promise<boolean> => {
  try {
    return await transact(intent.key, (stored, store) => {
      if (
        stored === undefined ||
        parseIntent(stored).actionId !== intent.actionId
      )
        return false
      store.delete(intent.key)
      return true
    })
  } catch {
    // A retained identity is safer than rotating it after a storage failure.
    return false
  }
}

/**
 * Unsaved edits that are too large for the URL, kept in IndexedDB until they
 * are saved or discarded — today, the endpoint's system prompt.
 *
 * Tab, section and view live in the URL, so a hard refresh reopens the same
 * place. A half-written prompt cannot ride in a query string, and losing it to
 * a reload, a closed tab or a trip to another section is the one loss on this
 * page someone notices instantly. Small fields are not stored: they cost a few
 * seconds to retype, and a stored copy of every field is a second source of
 * truth for each of them.
 *
 * Only the pending text is stored, keyed by viewer, endpoint and field, with
 * the saved value it was typed over — so a restored draft can say when the
 * saved value has changed underneath it since. Nothing here is ever sent to
 * the server on its own; the person still presses Save.
 *
 * Every call degrades gracefully: without IndexedDB (jsdom, storage blocked)
 * reads resolve to null and writes are no-ops, and the editor behaves as it
 * did before.
 */

export type PendingDraft = {
  /** `JSON.stringify([viewerId, endpointId, field])`. */
  key: string;
  value: string;
  /** The saved value when this draft was started. */
  base: string;
  updatedAt: string;
};

export type PendingDraftStore = {
  get: (key: string) => Promise<PendingDraft | null>;
  put: (draft: PendingDraft) => Promise<void>;
  delete: (key: string) => Promise<void>;
};

export const PENDING_DRAFTS_DB_NAME = "heyditto-console-drafts";
const DB_VERSION = 1;
const STORE = "drafts";
/** A prompt larger than this is not a draft anyone is typing; refuse to store it. */
const MAX_DRAFT_CHARS = 200_000;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase | null>((resolve) => {
    let factory: IDBFactory | undefined;
    try {
      factory = globalThis.indexedDB;
    } catch {
      factory = undefined;
    }
    if (!factory) return resolve(null);
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(PENDING_DRAFTS_DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    // A failed open is not cached: storage that comes back later in the
    // session (a blocked upgrade released) is tried again on the next call.
    request.onerror = () => {
      dbPromise = null;
      resolve(null);
    };
    request.onblocked = () => {
      dbPromise = null;
      resolve(null);
    };
  });
  dbPromise = opening;
  // Any open that came back empty — including a synchronous throw above,
  // which resolves before `dbPromise` is even assigned — is retried next time.
  void opening.then((db) => {
    if (!db && dbPromise === opening) dbPromise = null;
  });
  return opening;
}

function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  return openDatabase().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const tx = db.transaction(STORE, mode);
          const request = op(tx.objectStore(STORE));
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => resolve(null);
          tx.onabort = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

const indexedDBStore: PendingDraftStore = {
  get: async (key) => {
    const row = await run<PendingDraft | undefined>("readonly", (store) => store.get(key));
    if (!row || typeof row.value !== "string" || typeof row.base !== "string") return null;
    return row;
  },
  put: async (draft) => {
    await run("readwrite", (store) => store.put(draft));
  },
  delete: async (key) => {
    await run("readwrite", (store) => store.delete(key));
  },
};

let store: PendingDraftStore = indexedDBStore;

/** Tests swap in a memory store: jsdom has no IndexedDB. */
export function setPendingDraftStoreForTests(next: PendingDraftStore | null) {
  store = next ?? indexedDBStore;
  dbPromise = null;
}

export function memoryPendingDraftStore(): PendingDraftStore & { rows: Map<string, PendingDraft> } {
  const rows = new Map<string, PendingDraft>();
  return {
    rows,
    get: async (key) => rows.get(key) ?? null,
    put: async (draft) => void rows.set(draft.key, draft),
    delete: async (key) => void rows.delete(key),
  };
}

export const pendingDraftKey = (viewerId: string, endpointId: string, field: string) =>
  JSON.stringify([viewerId, endpointId, field]);

export function readPendingDraft(key: string) {
  return store.get(key).catch(() => null);
}

/**
 * Store `value` as the pending edit over `base`; a value equal to `base`
 * clears it. An oversized value leaves the last stored draft in place rather
 * than deleting it.
 */
export function writePendingDraft(key: string, value: string, base: string, now = new Date()) {
  if (value === base) return clearPendingDraft(key);
  if (value.length > MAX_DRAFT_CHARS) return Promise.resolve();
  return store.put({ key, value, base, updatedAt: now.toISOString() }).catch(() => undefined);
}

/** Every field's draft for one endpoint, for when the endpoint is deleted. */
export const PENDING_DRAFT_FIELDS = ["systemPrompt"] as const;

export function clearEndpointDrafts(viewerId: string, endpointId: string) {
  return Promise.all(
    PENDING_DRAFT_FIELDS.map((field) =>
      clearPendingDraft(pendingDraftKey(viewerId, endpointId, field)),
    ),
  ).then(() => undefined);
}

export function clearPendingDraft(key: string) {
  return store.delete(key).catch(() => undefined);
}

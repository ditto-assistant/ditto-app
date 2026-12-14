/**
 * A versioned IndexedDB cache of each organization's people directory, so the
 * Access and Move pickers can search by email and @handle instantly — before
 * the network answers and even offline — the way Google Workspace's contact
 * picker feels. One record per organization; the network refreshes it in the
 * background (stale-while-revalidate) and the record carries a schema version
 * so a future shape change simply discards old snapshots.
 *
 * Every call degrades gracefully: without IndexedDB (jsdom, private mode with
 * storage blocked, thumbnail capture) reads resolve to null and writes are
 * no-ops, so the UI just waits for the network like before.
 */

export const DIRECTORY_DB_NAME = "heyditto-console";
/** Bump when the object stores or the record shape change incompatibly. */
export const DIRECTORY_DB_VERSION = 1;
export const DIRECTORY_SCHEMA_VERSION = 1;
const STORE = "directory";

export type DirectoryPerson = {
  userUid: string;
  email: string;
  name: string;
  handle: string;
  role: string;
  status: string;
};

export type DirectorySnapshot = {
  companyId: string;
  schema: number;
  fetchedAt: string;
  people: DirectoryPerson[];
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let factory: IDBFactory | undefined;
    try {
      factory = globalThis.indexedDB;
    } catch {
      factory = undefined;
    }
    if (!factory) return resolve(null);
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DIRECTORY_DB_NAME, DIRECTORY_DB_VERSION);
    } catch {
      return resolve(null);
    }
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      // A version bump rebuilds the store: snapshots are a cache, never truth.
      if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
      db.createObjectStore(STORE, { keyPath: "companyId" });
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      // Another tab upgraded the schema: drop our handle so the next call reopens.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => {
      blocked = true;
      resolve(null);
    };
  });
  const attempt = dbPromise;
  void attempt.then((db) => {
    if (!db && dbPromise === attempt) dbPromise = null;
  });
  return attempt;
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

/** The cached directory for an organization, or null when absent or from an older schema. */
export async function readDirectory(companyId: string): Promise<DirectorySnapshot | null> {
  if (!companyId) return null;
  const snapshot = await run<DirectorySnapshot | undefined>("readonly", (store) =>
    store.get(companyId),
  );
  if (!snapshot || snapshot.schema !== DIRECTORY_SCHEMA_VERSION) return null;
  if (!Array.isArray(snapshot.people)) return null;
  return snapshot;
}

export async function writeDirectory(
  companyId: string,
  people: DirectoryPerson[],
  now: () => Date = () => new Date(),
): Promise<DirectorySnapshot> {
  const snapshot: DirectorySnapshot = {
    companyId,
    schema: DIRECTORY_SCHEMA_VERSION,
    fetchedAt: now().toISOString(),
    people,
  };
  if (companyId) await run("readwrite", (store) => store.put(snapshot));
  return snapshot;
}

export async function clearDirectory(companyId: string): Promise<void> {
  if (!companyId) return;
  await run("readwrite", (store) => store.delete(companyId));
}

/** Test hook: forget the open connection so the next call reopens (or re-detects absence). */
export function resetDirectoryCacheForTests() {
  dbPromise = null;
}

/**
 * Local search over a directory: prefix on @handle, email, and each word of the
 * name; a substring fallback for the email's local part so "riv" finds
 * sam.rivera@. Removed members never match. Ranked exact handle > handle prefix
 * > email prefix > name; stable by handle within a rank.
 */
export function searchDirectory(
  people: ReadonlyArray<DirectoryPerson>,
  rawQuery: string,
  limit = 8,
): DirectoryPerson[] {
  const query = rawQuery.trim().toLowerCase().replace(/^@/, "");
  if (!query) return [];
  const ranked: Array<{ rank: number; person: DirectoryPerson }> = [];
  for (const person of people) {
    if (person.status === "removed" || person.status === "declined") continue;
    const handle = person.handle.toLowerCase();
    const email = person.email.toLowerCase();
    const name = person.name.toLowerCase();
    let rank = Infinity;
    if (handle && handle === query) rank = 0;
    else if (handle && handle.startsWith(query)) rank = 1;
    else if (email && (email.startsWith(query) || email.split("@")[0]?.includes(query))) rank = 2;
    else if (name && (name.startsWith(query) || name.split(/\s+/).some((w) => w.startsWith(query))))
      rank = 3;
    if (rank !== Infinity) ranked.push({ rank, person });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.person.handle.localeCompare(b.person.handle));
  return ranked.slice(0, limit).map((r) => r.person);
}

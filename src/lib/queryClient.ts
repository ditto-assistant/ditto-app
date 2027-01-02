import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister"
import {
  defaultShouldDehydrateQuery,
  type Query,
  QueryClient,
} from "@tanstack/solid-query"
import { PersistQueryClientOptions } from "@tanstack/solid-query-persist-client"
import { getAPIBaseURL } from "@/firebaseConfig"
import { clearAllAgentsHomeSnapshots } from "@/lib/agentsHomeSnapshot"
import { afterNextPaint } from "@/lib/deferredOpen"
import { clearAllMainFeedSnapshots } from "@/lib/mainFeedSnapshot"
import { clearAllTermsConsentSnapshots } from "@/lib/tosConsentSnapshot"
import {
  deserializePersistedCache,
  serializeQuerySnapshot,
} from "@/lib/persistedCacheSerializer"
import { isTerminalPollError } from "@/types/errors"
import {
  bindSubjectUnlockQueryClient,
  clearSubjectUnlock,
  isSubjectPrivacyQuery,
  subjectUnlockSessionHeld,
} from "@/lib/subjectUnlock"

// Cache configuration
const FIVE_MINUTES_MS = 1000 * 60 * 5
const TWENTY_FOUR_HOURS_MS = 1000 * 60 * 60 * 24
// Increment to invalidate ALL persisted caches on deploy. MUST be bumped whenever
// a persisted query's key or data shape changes, or existing users rehydrate the
// old shape into new code and crash (e.g. #1920 multi-account added
// accountScopedStateVersion to query keys + reshaped useThreads/useConversationHistory
// without a bump → stuck skeleton screen surviving hard refresh). The self-healing
// boundary below is the backstop; this is the deterministic per-deploy fix.
// v6 discards legacy snapshots that could include plaintext mutation variables.
// v7 switches to the Date-preserving serializer (DITTO-3228); older snapshots
// restored Dates as strings and are dropped once.
// v8 scopes the agent-directory query with excludeConnectors=1 so synced
// messaging connector rows cannot crowd out Ditto agents; older cached
// directory pages carry unscoped cursors that the server rejects with 400.
const CACHE_BUSTER = "v8"

// IndexedDB configuration
const DB_NAME = "ditto-query-cache"
const STORE_NAME = "query-cache"
const DB_VERSION = 1
const QUERY_CACHE_KEY = `ditto-solid-query:${getAPIBaseURL().replace(/[^a-z0-9]+/gi, "-")}`

// Track IndexedDB availability and initialization state
let cacheGeneration = 0
let dbUnavailable = false
let dbChecked = false
let dbPromise: Promise<IDBDatabase> | null = null

/**
 * Check if IndexedDB is available and working.
 * Some browsers/extensions block IndexedDB entirely.
 */
function checkIndexedDBAvailable() {
  if (dbChecked) return !dbUnavailable
  dbChecked = true
  if (typeof indexedDB === "undefined") {
    dbUnavailable = true
    console.warn(
      "IndexedDB not available in this browser. Query cache persistence disabled."
    )
    return false
  }
  return true
}

/**
 * Opens (or creates) the IndexedDB database with proper error handling.
 * Caches the connection promise to avoid repeated opens.
 */
async function openDatabase(): Promise<IDBDatabase> {
  // Check availability first (only runs once)
  const available = checkIndexedDBAvailable()
  if (!available) {
    throw new Error("IndexedDB unavailable")
  }

  if (dbPromise) {
    return dbPromise
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onerror = () => {
      dbPromise = null
      dbUnavailable = true
      reject(request.error)
    }

    request.onsuccess = () => {
      const db = request.result
      db.onclose = () => {
        dbPromise = null
      }
      resolve(db)
    }

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
  })

  return dbPromise
}

/**
 * Native IndexedDB storage adapter for TanStack Query persister.
 * Implements AsyncStorage interface (getItem, setItem, removeItem).
 * Silently fails if IndexedDB is unavailable - app works without persistence.
 */
const indexedDBStorage = {
  getItem: async (key: string): Promise<string | null> => {
    if (dbUnavailable) {
      return null
    }
    try {
      const db = await openDatabase()

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.get(key)
        request.onsuccess = () => {
          const result = request.result ?? null
          resolve(result)
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch {
      return null
    }
  },

  setItem: async (
    key: string,
    value: string,
    generation = cacheGeneration
  ): Promise<void> => {
    if (dbUnavailable) {
      return
    }
    try {
      const db = await openDatabase()

      // A clear can race both serialization and opening IndexedDB. Once
      // started, readwrite transactions on this store execute in order.
      if (generation !== cacheGeneration) return
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.put(value, key)
        request.onsuccess = () => {
          resolve()
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch {
      // Silently fail
    }
  },

  removeItem: async (key: string): Promise<void> => {
    if (dbUnavailable) {
      return
    }
    try {
      const db = await openDatabase()

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.delete(key)
        request.onsuccess = () => {
          resolve()
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch {
      // Silently fail
    }
  },
}

/**
 * Configured QueryClient with moderate cache defaults for persistence.
 *
 * gcTime must be >= maxAge (persister) to avoid garbage collection
 * discarding the cache before it expires in IndexedDB.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: FIVE_MINUTES_MS,
      // Must stay >= persistOptions.maxAge (see queryClient.test.ts): an entry
      // that would be restored from disk must not be GC-able sooner in memory.
      gcTime: TWENTY_FOUR_HOURS_MS,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) =>
        !isTerminalPollError(error) && failureCount < 1,
      // TanStack's default index-based `replaceEqualDeep` aliases identical
      // empty arrays/objects (`[]`, `{}`) across different entities whenever an
      // array shifts (prepends, inserts, removals). `@tanstack/solid-query`
      // already reconciles query data inside a Solid 2 `createProjection`
      // (keyed by `id`), whose `fam.map` maps raw references 1-to-1 to store
      // targets — so cross-entity aliasing causes an update on one item to
      // leak into unrelated siblings. Per-query functions still override this.
      structuralSharing: false,
    },
  },
})
bindSubjectUnlockQueryClient(queryClient)

// TanStack throttles writes but runs the first serialize() synchronously
// inside the query notification. Both the Date-aware walk and IDB put can
// block a route change. Yield inside the throttle, once per actual write.
function createCacheWriter(generation: number) {
  return createAsyncStoragePersister({
    storage: {
      ...indexedDBStorage,
      setItem: (key, value) => indexedDBStorage.setItem(key, value, generation),
    },
    key: QUERY_CACHE_KEY,
    serialize: async (client) => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        typeof requestAnimationFrame === "function" &&
        generation === cacheGeneration
      ) {
        const queued = performance.now()
        await new Promise<void>((resolve) => afterNextPaint(resolve))
        // A lazy page can still be loading at the first frame. Give its
        // module one more frame to mount before a large synchronous encode.
        // Do not extend a stalled frame or delay a hidden tab's flush.
        if (
          client.clientState.queries.length &&
          generation === cacheGeneration &&
          document.visibilityState === "visible" &&
          performance.now() - queued < 80
        )
          await new Promise<void>((resolve) =>
            afterNextPaint(resolve, { lastResortMs: 80 })
          )
      }
      // A retired writer cannot store this result. Avoid walking its data.
      if (generation !== cacheGeneration) return ""
      const value = await serializeQuerySnapshot(
        client,
        () => generation === cacheGeneration
      )
      // IndexedDB can itself take tens of milliseconds to clone a large
      // string. Give pending input a turn between the final slice and put.
      if (
        value.length >= 256 * 1024 &&
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
      return value
    },
    deserialize: deserializePersistedCache,
  })
}

// Only the device store and verified relay responses should establish vault
// state. In particular, local device queries have an infinite stale time.
const sovereignRoots = new Set<unknown>([
  "sovereignStatus",
  "sovereignRoster",
  "sovereignLocalDevice",
  "sovereignSpaces",
  "sovereignSpace",
])

// An approval says "pending" until it is decided, so an old one would offer a
// call again that may have run. It is always read from the server.
const approvalRoots = [
  "tool-approval",
  "toolApprovals",
  "composio-action-proposal",
]
const neverRestored = new Set<unknown>([
  ...sovereignRoots,
  ...approvalRoots,
  "sharedAgentsWithMe",
  // Older clients stored these without the account whose prompts they are.
  "chatQueue",
])

/**
 * Entries older clients stored without the account they belong to. Their keys
 * now end with the uid, so nothing reads these; forgetting an account could not
 * find them either.
 */
const lacksAccount = ([root, ...rest]: readonly unknown[]) =>
  (root === "agent-projects" && rest.length === 2) ||
  (root === "memory-count" && rest.length === 1)

let writer = createCacheWriter(cacheGeneration)
export const persister: ReturnType<typeof createAsyncStoragePersister> = {
  persistClient: (client) => writer.persistClient(client),
  restoreClient: async () => {
    const snapshot = await writer.restoreClient()
    if (snapshot) {
      // Older clients included these in their startup snapshot.
      snapshot.clientState.queries = snapshot.clientState.queries.filter(
        ({ queryKey }) =>
          !neverRestored.has(queryKey[0]) && !lacksAccount(queryKey)
      )
    }
    return snapshot
  },
  removeClient: () => {
    // Retire queued and in-flight writes, including the throttle's trailing
    // call. New sessions must not wait behind an old session's timer.
    const previous = writer
    writer = createCacheWriter(++cacheGeneration)
    return previous.removeClient()
  },
}

/**
 * Query roots kept in memory but never written to IndexedDB. The persister
 * re-serializes the WHOLE cache (throttled to once a second) after every cache
 * event, and polling queries emit events every few seconds even when nothing
 * changed. On a real account (Pixel 8 Pro, 2026-11-11) the persisted cache was
 * 21 MB across 209 queries, and these three roots were 17.3 MB of it: one
 * recipe run alone was 10 MB. Each write was a ~300 ms main-thread task, so a
 * keyboard dismissal landing on one waited for it. None of them is needed to
 * paint the app on boot; they refetch when their screen opens.
 */
const NON_PERSISTED_QUERY_ROOTS: ReadonlySet<string> = new Set([
  // Keep owner-only account labels and grant handles out of IndexedDB.
  "oauth-consent-context",
  "oauthGrants",
  "recipe-run",
  // Names of hidden/locked subjects (Settings -> Security).
  "subject-privacy",
  "recipe-runs",
  "automation-tools",
  // Unsent, running and failed prompts. The socket and the chat's own request
  // fill this again on every start.
  "chatQueue",
  // Large settings/catalog/memories/files caches not needed for first-paint
  // main chat boot; keeping them out of IndexedDB makes startup cache restore
  // fast, avoids multi-megabyte JSON.parse pauses before queries start, and
  // prevents a scrolled multi-page Composio catalog from triggering a 30+ page
  // sequential refetch storm on reload (DITTO-3844).
  "composio-apps",
  "openRouterModels",
  "modelsV5",
  "agent-artifacts",
  // The approval preview contains the complete unpublished HTML source.
  "page-link-preview",
  ...approvalRoots,
  // Always recheck publication before showing an external Space.
  "public-space",
  "public-space-graph",
  "memory-search",
  "memory-graph",
  "memory-facts",
  // Composer drafts already have a synchronous localStorage mirror
  // (composerDrafts.ts); keeping them out of IndexedDB stops draft updates
  // from triggering full-cache re-serialization while typing.
  "agentDraft",
  // Shared boards and their discussion must not outlive Space access.
  "todos",
  // A saved "Last 30 days" page is from the day it was loaded: reopened days
  // later, it listed receipts from outside the range (DITTO-4252).
  "me-receipts",
  // Whether a chat needs a note before the first message is always asked anew.
  "sharedAgentsWithMe",
])

export function shouldPersistQuery(query: Query): boolean {
  // Never write subject answers to disk while locked subjects are open: the
  // persisted cache outlives the unlock session.
  if (subjectUnlockSessionHeld() && isSubjectPrivacyQuery(query)) return false
  const root = query.queryKey[0]
  if (sovereignRoots.has(root)) return false
  // Retain the last successful flag map after a failed background refresh.
  if (
    root === "features" &&
    query.state.status === "error" &&
    query.state.data !== undefined
  )
    return true
  if (typeof root === "string" && NON_PERSISTED_QUERY_ROOTS.has(root)) {
    if (root === "agentDraft") {
      try {
        if (typeof localStorage === "undefined") {
          return defaultShouldDehydrateQuery(query)
        }
        void localStorage
      } catch {
        return defaultShouldDehydrateQuery(query)
      }
    }
    return false
  }
  return defaultShouldDehydrateQuery(query)
}

export const persistOptions: Omit<PersistQueryClientOptions, "queryClient"> = {
  persister,
  // How old a persisted entry may be and still be RESTORED on boot. Restored
  // entries keep their dataUpdatedAt, so each query's own staleTime still decides
  // whether it refetches on mount — a 5-minute cap therefore never made anything
  // fresher, it only threw away the cache on every reopen more than a few minutes
  // after the last one and forced a cold first paint (skeleton, then network).
  // A day-long cap gives the Linear-style boot: paint the last known feed and
  // thread list instantly, revalidate in the background.
  maxAge: TWENTY_FOUR_HOURS_MS,
  buster: CACHE_BUSTER,
  // TanStack persists PAUSED (offline) mutations by default, variables and
  // all — which here means a vault passphrase, recovery code or secret value
  // written to IndexedDB in plaintext. No mutation defaults are registered, so
  // a restored mutation has no mutationFn and could never resume anyway.
  dehydrateOptions: {
    shouldDehydrateMutation: () => false,
    shouldDehydrateQuery: shouldPersistQuery,
  },
}

/**
 * Clear all query caches on logout to prevent stale data across sessions.
 *
 * Removes in-memory cache (queryClient.clear) and persisted IndexedDB
 * entries (persister.removeClient) so the next login fetches fresh data.
 */
export function clearQueryCaches() {
  clearSubjectUnlock()
  queryClient.clear()
  persister.removeClient()
  clearAllMainFeedSnapshots()
  clearAllAgentsHomeSnapshots()
  clearAllTermsConsentSnapshots()
}

function names(value: unknown, uid: string): boolean {
  if (value === uid) return true
  if (!value || typeof value !== "object") return false
  return Object.values(value).some((part) => names(part, uid))
}

/** Drop what one account loaded, while another stays signed in. */
export function forgetAccountQueries(uid: string): void {
  if (!uid) return
  queryClient.removeQueries({
    predicate: ({ queryKey }) => names(queryKey, uid),
  })
  // The next write is throttled, and the app may close before it. The cache is
  // saved again with the next change.
  void persister.removeClient()
}

// Session guard so a genuine (non-cache) crash can't reload-loop the app.
const CACHE_RECOVERY_FLAG = "ditto-cache-recovery-attempted"

/**
 * Self-heal a hard crash caused by rehydrating a stale/incompatible persisted
 * query cache — the failure mode where a query key/shape changed without a
 * CACHE_BUSTER bump, so existing users' persisted data crashes the new code on
 * startup and the app sticks in a skeleton state that survives hard refreshes
 * (the reload just rehydrates the same poison). Clears the persisted cache and
 * reloads ONCE per browser session; the guard prevents a reload loop if the
 * crash is not cache-related (then the error UI shows instead).
 *
 * Returns true if a recovery reload was scheduled.
 */
export function attemptPersistedCacheRecovery(): boolean {
  try {
    if (sessionStorage.getItem(CACHE_RECOVERY_FLAG)) return false
    sessionStorage.setItem(CACHE_RECOVERY_FLAG, "1")
  } catch {
    // No sessionStorage (privacy mode / blocked) — can't guard against a loop,
    // so don't auto-reload; fall back to the visible error UI.
    return false
  }
  // Drop the persisted client BEFORE reloading so the next boot starts clean.
  // Fire-and-forget with a reload in finally so removeClient completes first.
  void Promise.resolve()
    .then(() => queryClient.clear())
    .then(() => persister.removeClient())
    .catch(() => {})
    .finally(() => window.location.reload())
  return true
}

/**
 * Clear the recovery guard once the app has rendered successfully (call from a
 * success-path mount), so a future unrelated crash can also self-heal once.
 */
export function markAppRenderHealthy() {
  try {
    sessionStorage.removeItem(CACHE_RECOVERY_FLAG)
  } catch {
    // ignore
  }
}

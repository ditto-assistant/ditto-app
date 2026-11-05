import { createSignal, flush } from "solid-js"
import { registerSW } from "virtual:pwa-register"
import {
  flushRegisteredDrafts,
  hasUnflushedDrafts,
} from "@/lib/draftFlushRegistry"
import { APP_VERSION as appVersion } from "@/lib/appVersion"
import { activateWorker } from "@/lib/pwaActivation"

// Configure update check intervals and retry parameters
const CONFIG = {
  CHECK_INTERVAL_MS: 5 * 60 * 1000, // Check every 5 minutes (reduced from 15)
  VISIBILITY_CHECK_INTERVAL_MS: 30 * 1000, // Check every 30s when page becomes visible
  INITIAL_RETRY_DELAY_MS: 1000, // Start with 1 second
  MAX_RETRY_DELAY_MS: 60 * 1000, // Cap at 60 seconds
  RETRY_BACKOFF_MULTIPLIER: 2, // Double delay each retry
  MAX_RETRIES: 5,
  UPDATE_TIMEOUT_MS: 5000, // Max time for update check
  // How long the app gets to signal that it rendered before a waiting worker
  // is activated WITHOUT consent. This is the anti-deadlock escape hatch: if
  // the cached build never starts, there is no composer to protect and no
  // prompt anyone could have pressed.
  BOOT_WATCHDOG_MS: 15_000,
  // How long a draft flush may hold up an update the user asked for.
  DRAFT_FLUSH_TIMEOUT_MS: 1500,
  // A requested update must either navigate away or offer a recovery action.
  ACTIVATION_TIMEOUT_MS: 15_000,
}

/**
 * Tracks unconsented recovery activations so a genuinely broken deploy cannot
 * turn into a reload loop. Session-scoped: a fresh tab gets a fresh budget.
 */
const RECOVERY_GUARD_KEY = "ditto:swRecoveryActivations"
const MAX_RECOVERY_ACTIVATIONS = 2

const recoveryActivations = (): number => {
  try {
    const raw = Number(sessionStorage.getItem(RECOVERY_GUARD_KEY) || "0")
    return Number.isFinite(raw) ? raw : 0
  } catch {
    return 0
  }
}

const noteRecoveryActivation = () => {
  try {
    sessionStorage.setItem(
      RECOVERY_GUARD_KEY,
      String(recoveryActivations() + 1)
    )
  } catch {
    // Without sessionStorage the guard degrades to "allowed", which is the
    // same behaviour this code had before the guard existed.
  }
}

// Version validation - numbers only (X.Y.Z format)
const validateVersion = (version: unknown): version is string => {
  if (typeof version !== "string") return false
  // Strict semver: X.Y.Z with numbers only
  return /^\d+\.\d+\.\d+$/.test(version)
}

// Compare versions using semver logic with fallback
const compareVersions = (v1: string, v2: string): number => {
  // Validate both versions before comparing
  if (!validateVersion(v1) || !validateVersion(v2)) {
    logger.warn("Invalid version format:", { v1, v2 })
    return 0 // Treat as equal if validation fails
  }

  const parts1 = v1.split(".").map(Number)
  const parts2 = v2.split(".").map(Number)

  for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
    const num1 = parts1[i] || 0
    const num2 = parts2[i] || 0

    if (num1 > num2) return 1
    if (num1 < num2) return -1
  }

  return 0
}

// Import types from common.ts
import type { UpdateServiceState } from "@/types/common"

// Event names for CustomEvent dispatch
export const UPDATE_READY = "update-ready"
export const UPDATE_ERROR = "update-error"
export const UPDATE_COMPLETED = "update-completed"

// Logger utility with context
const logger = {
  info: (msg: string, data?: unknown) => {
    if (import.meta.env.DEV) {
      console.log(`[UpdateService] ${msg}`, data || "")
    }
  },
  warn: (msg: string, data?: unknown) => {
    if (import.meta.env.DEV) {
      console.warn(`[UpdateService] ${msg}`, data || "")
    }
  },
  error: (msg: string, data?: unknown) =>
    console.error(`[UpdateService] ${msg}`, data || ""),
}

// Create a custom event for updates
function createUpdateEvent<T>(type: string, detail: T): CustomEvent<T> {
  return new CustomEvent(type, { detail }) as CustomEvent<T>
}

// Initialize service state
const initialState: UpdateServiceState = {
  status: "idle",
  currentVersion: appVersion,
  needsRefresh: false,
  justUpdated: false,
}

let state = { ...initialState }

const [applying, setApplying] = createSignal(false)
const [applyError, setApplyError] = createSignal<string>()
export const updateApplying = applying
export const updateApplyError = applyError

const UPDATE_ACTIVATION_ERROR =
  "Ditto couldn’t restart. Try updating again. Drafts are kept."
let activationAttempt = 0
let activationTimeout: ReturnType<typeof setTimeout> | undefined
let reviewActivation: "ready" | "applying" | "error" | undefined

const clearActivationTimeout = (): void => {
  if (activationTimeout !== undefined) clearTimeout(activationTimeout)
  activationTimeout = undefined
}

const failActivation = (attempt: number, error?: unknown): void => {
  if (attempt !== activationAttempt || !applying()) return
  // A late rejection from this attempt must not reload after recovery appears.
  activationAttempt += 1
  clearActivationTimeout()
  if (error) logger.error("Update activation did not complete", error)
  setApplyError(UPDATE_ACTIVATION_ERROR)
  setApplying(false)
}

/** Only the simulator can substitute activation; no worker or reload is invoked. */
export const setUpdateActivationReviewState = (
  next: "ready" | "applying" | "error" | undefined
): void => {
  if (!import.meta.env.VITE_SIMULATOR) return
  activationAttempt += 1
  clearActivationTimeout()
  reviewActivation = next
  setApplyError(next === "error" ? UPDATE_ACTIVATION_ERROR : undefined)
  setApplying(next === "applying")
}

// Retry mechanism with exponential backoff
interface RetryConfig {
  retries: number
  lastRetryTime: number
  currentDelay: number
}

const retryState: RetryConfig = {
  retries: 0,
  lastRetryTime: 0,
  currentDelay: CONFIG.INITIAL_RETRY_DELAY_MS,
}

// Reset retry state
const resetRetryState = () => {
  retryState.retries = 0
  retryState.currentDelay = CONFIG.INITIAL_RETRY_DELAY_MS
  logger.info("Retry state reset")
}

// Calculate next retry delay with exponential backoff
const getNextRetryDelay = (): number => {
  const delay = Math.min(retryState.currentDelay, CONFIG.MAX_RETRY_DELAY_MS)
  retryState.currentDelay = Math.min(
    retryState.currentDelay * CONFIG.RETRY_BACKOFF_MULTIPLIER,
    CONFIG.MAX_RETRY_DELAY_MS
  )
  return delay
}

// Safe localStorage access with fallbacks
const safeLocalStorage = {
  getItem: (key: string, fallback?: string): string | undefined => {
    try {
      return localStorage.getItem(key) || fallback
    } catch (err) {
      logger.warn(`Failed to read localStorage.${key}`, err)
      return fallback
    }
  },
  setItem: (key: string, value: string) => {
    try {
      localStorage.setItem(key, value)
    } catch (err) {
      logger.warn(`Failed to write localStorage.${key}`, err)
    }
  },
}

// Attempt to check for updates with retry logic
const checkForUpdatesWithRetry = (
  registration: ServiceWorkerRegistration,
  onError?: (error: Error) => void
) => {
  const executeCheck = async () => {
    try {
      // Set a timeout for the update check
      const checkPromise = registration.update()
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("Update check timeout")),
          CONFIG.UPDATE_TIMEOUT_MS
        )
      )

      await Promise.race([checkPromise, timeoutPromise])
      resetRetryState()
      logger.info("Update check successful")
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))
      logger.error("Update check failed", err.message)

      if (retryState.retries < CONFIG.MAX_RETRIES) {
        retryState.retries++
        const delay = getNextRetryDelay()
        logger.info(
          `Retry attempt ${retryState.retries}/${CONFIG.MAX_RETRIES} in ${delay}ms`
        )

        setTimeout(() => {
          executeCheck()
        }, delay)
      } else {
        logger.error("Max retries exceeded for update check")
        onError?.(err)
      }
    }
  }

  executeCheck()
}

/**
 * The activation function, available once the service worker is registered.
 * Kept module-local as well as on `window` so the watchdog does not depend on
 * a global that a page script could clobber.
 */
let activateWaitingWorker: (() => void | Promise<void>) | null = null
let appBooted = false
let bootWatchdog: ReturnType<typeof setTimeout> | undefined

/**
 * Called by the app shell once it has actually rendered.
 *
 * This is what tells the boot watchdog that the cached build works. Until it
 * arrives, a waiting update is treated as a possible RESCUE rather than an
 * optional improvement.
 */
export const markAppBooted = () => {
  appBooted = true
  if (bootWatchdog !== undefined) {
    clearTimeout(bootWatchdog)
    bootWatchdog = undefined
  }
  // A build that renders is a build worth keeping; forget the recovery budget
  // so a later, unrelated broken deploy still gets its two attempts.
  try {
    sessionStorage.removeItem(RECOVERY_GUARD_KEY)
  } catch {
    // Nothing to clear.
  }
}

/**
 * Activates a waiting worker WITHOUT asking, because the app is demonstrably
 * broken. Returns whether it did.
 *
 * This is the escape hatch that made `autoUpdate` attractive in the first
 * place: a cached build broken enough never to render cannot show an Update
 * prompt, so nobody could ever press it. The difference is that it now
 * requires evidence of failure, and it is budgeted — a deploy that is broken
 * in the NEW build too must fall through to the error UI instead of reloading
 * forever.
 */
export const recoverFromBrokenBuild = (reason: string): boolean => {
  if (recoveryActivations() >= MAX_RECOVERY_ACTIVATIONS) {
    logger.error("Refusing another recovery activation; showing the error UI", {
      reason,
      attempts: recoveryActivations(),
    })
    return false
  }
  logger.warn("Activating a waiting update to recover a broken build", reason)
  noteRecoveryActivation()
  // No draft flush here on purpose: nothing rendered, so there is no composer
  // and no unsent text, and the local mirror is written on the keystroke
  // anyway. Speed matters more than a round trip when the app is unusable.
  void activateNow().catch((error) => {
    logger.error("Broken-build recovery failed", error)
  })
  return true
}

/**
 * Starts the boot watchdog.
 *
 * If the app has not reported that it rendered by the deadline, and an update
 * is waiting, take it. A page that never rendered has nothing to lose.
 */
const startBootWatchdog = () => {
  if (appBooted || bootWatchdog !== undefined) return
  bootWatchdog = setTimeout(() => {
    bootWatchdog = undefined
    if (appBooted) return
    if (!state.needsRefresh) {
      // Nothing waiting: the build is broken in a way an update cannot fix,
      // so leave it to the error boundaries rather than reloading blindly.
      logger.error("App did not boot and no update is waiting")
      return
    }
    recoverFromBrokenBuild("app did not render before the boot deadline")
  }, CONFIG.BOOT_WATCHDOG_MS)
}

// Register service worker and set up update handling
export const initUpdateService = () => {
  try {
    // Load last version from localStorage to detect updates
    const storedVersion = safeLocalStorage.getItem("app-version")

    if (
      storedVersion &&
      validateVersion(storedVersion) &&
      compareVersions(appVersion, storedVersion) > 0
    ) {
      // User just updated
      state.justUpdated = true
      state.lastCheckedVersion = storedVersion
      logger.info("Update detected", { from: storedVersion, to: appVersion })

      // Workbox owns precache revisions, including the newly installed shell.
      // Deleting its cache here destroys the build we just activated.
      // Set flag to force reload lazy components
      safeLocalStorage.setItem("force-reload-lazy", "true")
      logger.info("Lazy components will be refreshed on next access")
      // Consumers may already be mounted because registration is idle-deferred.
      // Publish the installed version, never the version running before reload.
      window.dispatchEvent(createUpdateEvent(UPDATE_COMPLETED, { ...state }))
    }

    // Save current version (only if valid)
    if (validateVersion(appVersion)) {
      safeLocalStorage.setItem("app-version", appVersion)
    } else {
      logger.error("Invalid app version", appVersion)
    }

    const runningWorker = navigator.serviceWorker?.controller
    let workerRegistration: ServiceWorkerRegistration | undefined
    // Register service worker with update detection
    const updateSW = registerSW({
      onNeedReload() {
        // The activation attempt below owns reloads. The plugin otherwise
        // reloads every client when another tab activates a worker, including
        // after a timed-out attempt has already offered Retry.
        if (!workerRegistration) window.location.reload()
      },
      onNeedRefresh() {
        state.status = "update-ready"
        state.needsRefresh = true
        logger.info("Update ready to install")
        window.dispatchEvent(createUpdateEvent(UPDATE_READY, state))
      },
      onOfflineReady() {
        logger.info("App ready to work offline")
      },
      onRegistered(registration: ServiceWorkerRegistration | undefined) {
        if (!registration) {
          logger.error("Service worker registration returned undefined")
          return
        }

        workerRegistration = registration
        currentRegistration = registration
        logger.info("Service worker registered successfully")

        // Setup offline/online detection and update checks
        setupOfflineOnlineHandler(registration)

        // Initial update check
        checkForUpdatesWithRetry(registration)

        // Periodic update checks (every 5 minutes)
        const periodicCheckInterval = setInterval(() => {
          checkForUpdatesWithRetry(registration)
        }, CONFIG.CHECK_INTERVAL_MS)

        // Check for updates when page becomes visible (faster detection)
        const handleVisibilityChange = () => {
          if (document.visibilityState === "visible") {
            logger.info("Page became visible, checking for updates")
            checkForUpdatesWithRetry(registration)
          }
        }

        document.addEventListener("visibilitychange", handleVisibilityChange)

        // Cleanup on unload
        window.addEventListener("beforeunload", () => {
          clearInterval(periodicCheckInterval)
          document.removeEventListener(
            "visibilitychange",
            handleVisibilityChange
          )
        })
      },
      onRegisterError(error: Error) {
        logger.error("Service worker registration error", error.message)
        state.status = "update-error"
        window.dispatchEvent(
          createUpdateEvent(UPDATE_ERROR, { error: error.message })
        )
      },
    })

    // Make the update function globally available. In "prompt" mode this is
    // the ONLY thing that activates a waiting worker, so every call site is a
    // deliberate decision: the user pressed Update, a chunk error proved the
    // running build is already broken, or the boot watchdog fired.
    activateWaitingWorker = async () => {
      logger.info("Applying update")
      safeLocalStorage.setItem("force-reload-lazy", "true")
      const attempt = activationAttempt
      if (workerRegistration) {
        const worker = workerRegistration.waiting
        if (!worker) {
          // Another client may already have activated the offered worker.
          if (
            workerRegistration.active &&
            workerRegistration.active !== runningWorker
          ) {
            await activateWorker(workerRegistration.active, async () => {})
            if (attempt === activationAttempt) window.location.reload()
          } else {
            state.status = "idle"
            state.needsRefresh = false
            clearActivationTimeout()
            setApplying(false)
            window.dispatchEvent(createUpdateEvent(UPDATE_READY, { ...state }))
          }
          return
        }
        // A successful postMessage is not a successful activation. Never
        // reload back into the old worker on a fixed two-second timer.
        await activateWorker(worker, () => updateSW(true))
        if (attempt === activationAttempt) window.location.reload()
        return
      }
      // Registration can still be starting on the broken-build recovery path.
      await updateSW(true)
    }
    window.__updateSW = activateWaitingWorker
    startBootWatchdog()

    return updateSW
  } catch (error) {
    logger.error("Failed to initialize update service", error)
    return null
  }
}

// Handle offline→online transitions with update checks
let isOnlineCheckInProgress = false

const setupOfflineOnlineHandler = (
  registration?: ServiceWorkerRegistration
) => {
  const handleOnline = () => {
    logger.info("Connection restored, checking for updates")

    // Prevent multiple simultaneous checks
    if (isOnlineCheckInProgress || !registration) {
      return
    }

    isOnlineCheckInProgress = true
    checkForUpdatesWithRetry(registration, () => {
      isOnlineCheckInProgress = false
    })

    // Reset flag after timeout
    setTimeout(() => {
      isOnlineCheckInProgress = false
    }, 30000)
  }

  const handleOffline = () => {
    logger.info("Connection lost, offline mode active")
  }

  window.addEventListener("online", handleOnline)
  window.addEventListener("offline", handleOffline)

  // Log initial state
  if (navigator.onLine) {
    logger.info("Initial state: online")
  } else {
    logger.info("Initial state: offline")
  }
}

// Error patterns emitted when a lazy chunk fails to load because a deploy
// rotated the content-hashed filenames out from under the running shell.
const CHUNK_ERROR_PATTERNS = [
  "Loading chunk",
  "Failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "Importing a module script failed",
  // Vite's preload helper, for a CSS dependency of a lazy chunk.
  "Unable to preload CSS",
  "ChunkLoadError",
  // Deliberately NOT bare "Failed to fetch", "Failed to import" or
  // "Unexpected token": an offline API call or bad JSON says the same thing,
  // and a match here hard-reloads the app (DITTO-2242). Keep in step with the
  // inline listener in index.html.
]

// Pure predicate: is this error a stale-chunk / outdated-version load failure?
// Side-effect free, so error boundaries can branch on it during render.
export const isOutdatedChunkError = (error: unknown): boolean => {
  const err = error as { message?: string; name?: string }
  return (
    (!!err?.message &&
      CHUNK_ERROR_PATTERNS.some((pattern) => err.message?.includes(pattern))) ||
    err?.name === "ChunkLoadError"
  )
}

// Handle lazy loading errors by checking if they are related to outdated app version
export const handleLazyLoadError = (error: Error | unknown): boolean => {
  // Cast error to a type with potential message property
  const err = error as { message?: string; name?: string; stack?: string }

  const isChunkError = isOutdatedChunkError(error)

  if (isChunkError) {
    state.status = "outdated"
    state.needsRefresh = true
    logger.error("Chunk loading error detected, app may be outdated", {
      message: err?.message,
      name: err?.name,
      stack: err?.stack?.split("\n")[0], // Log first line of stack
    })
    window.dispatchEvent(
      createUpdateEvent(UPDATE_ERROR, {
        error: err?.message || String(error),
        outdated: true,
        message: "App is outdated and needs to be updated",
      })
    )
    return true
  }

  return false
}

/**
 * Stale-chunk recovery (DITTO-2242).
 *
 * A tab still running the previous build asks for a content-hashed chunk the
 * deploy deleted. Nothing in the running page can fix that, and re-rendering
 * just re-throws the same rejected import, which is how the app went blank. The
 * fix is one hard reload into the new build.
 *
 * The guard key and the once-per-page flag are shared with the inline handler
 * in index.html, so a boundary and the global rejection listener reacting to
 * the same failed import reload once, and a fresh load that STILL fails inside
 * the window falls through to the error UI instead of looping.
 */
export const STALE_CHUNK_RELOAD_KEY = "ditto:chunkAutoReloadAt"
export const STALE_CHUNK_RELOAD_WINDOW_MS = 30_000
// If a waiting worker never activates, a page already known to be broken
// still reloads (through the cache cleanup).
const STALE_CHUNK_FALLBACK_RELOAD_MS = 12_000
const STALE_CHUNK_UPDATE_TIMEOUT_MS = 3_000
const STALE_CHUNK_CACHE_CLEANUP_TIMEOUT_MS = 10_000
// Same set the inline index.html recovery clears.
const BUILD_CACHE_PATTERN = /workbox|vite|js-assets|styles/i

let currentRegistration: ServiceWorkerRegistration | undefined

// Session-scoped, falling back to localStorage where sessionStorage is blocked
// or full. A guard that can be neither read nor written fails CLOSED: without
// it every fresh page would reload again, which is the loop it exists to stop.
const guardStores = (): Storage[] => {
  const stores: Storage[] = []
  for (const get of [() => sessionStorage, () => localStorage]) {
    try {
      const store = get()
      if (store) stores.push(store)
    } catch {
      // Access itself can throw (blocked storage).
    }
  }
  return stores
}

export const staleChunkReloadedRecently = (): boolean => {
  let readable = false
  for (const store of guardStores()) {
    try {
      const last = Number(store.getItem(STALE_CHUNK_RELOAD_KEY) || "0")
      readable = true
      if (
        Number.isFinite(last) &&
        last > 0 &&
        Date.now() - last < STALE_CHUNK_RELOAD_WINDOW_MS
      ) {
        return true
      }
    } catch {
      // Try the next store.
    }
  }
  return !readable
}

const writeStaleChunkGuard = (): boolean => {
  const now = String(Date.now())
  for (const store of guardStores()) {
    try {
      store.setItem(STALE_CHUNK_RELOAD_KEY, now)
      return true
    } catch {
      // Try the next store.
    }
  }
  return false
}

const clearBuildCaches = async (): Promise<void> => {
  // With the old worker's precache gone it falls through to the network, so
  // the reload gets the NEW index.html and the chunks it references.
  if (typeof caches === "undefined") return
  const names = await caches.keys()
  await Promise.all(
    names
      .filter((name) => BUILD_CACHE_PATTERN.test(name))
      .map((name) => caches.delete(name))
  )
}

const within = (work: Promise<unknown> | undefined, ms: number) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, ms))])

// Bounded: a hung cache or worker call must not strand a page already known
// to be broken. Cleanup gets the longer budget, because reloading while the
// old precache still exists can serve the stale build again.
const reloadFromNetwork = async (): Promise<void> => {
  try {
    await within(clearBuildCaches(), STALE_CHUNK_CACHE_CLEANUP_TIMEOUT_MS)
  } catch (error) {
    logger.error("Stale-chunk cache cleanup failed; reloading anyway", error)
  }
  try {
    await within(currentRegistration?.update(), STALE_CHUNK_UPDATE_TIMEOUT_MS)
  } catch (error) {
    logger.error("Service worker update check failed; reloading anyway", error)
  }
  window.location.reload()
}

/**
 * Reloads into the newest build after a stale-chunk failure. Returns whether a
 * reload is under way; false means the guard refused (a reload for the same
 * reason just happened) and the caller should show its error UI.
 */
export const recoverFromStaleChunk = (reason: string): boolean => {
  if (window.chunkLoadRecoveryStarted) return true
  if (staleChunkReloadedRecently()) {
    logger.error("Stale chunk persisted after a reload; showing the error UI", {
      reason,
    })
    return false
  }
  if (!writeStaleChunkGuard()) {
    logger.error("No storage for the stale-chunk reload guard; not reloading", {
      reason,
    })
    return false
  }
  window.chunkLoadRecoveryStarted = true
  logger.warn("Reloading into the latest build after a stale chunk", reason)
  // If worker activation or cache cleanup stalls, the page is still broken:
  // reload through the cache cleanup so the old precache cannot answer.
  setTimeout(() => void reloadFromNetwork(), STALE_CHUNK_FALLBACK_RELOAD_MS)
  // A waiting worker IS the new build: activating it reloads into it. Its
  // precache must survive, so never fall through to the cleanup here, even
  // when the activation budget refuses; the fallback above still reloads.
  if (currentRegistration?.waiting) {
    recoverFromBrokenBuild(reason)
    return true
  }
  void reloadFromNetwork()
  return true
}

// Get current state
export const getUpdateState = (): UpdateServiceState => {
  return { ...state }
}

const activateNow = async (attempt?: number): Promise<void> => {
  try {
    safeLocalStorage.setItem("force-reload-lazy", "true")
    if (activateWaitingWorker) {
      await activateWaitingWorker()
    } else if (typeof window.__updateSW === "function") {
      await window.__updateSW()
    } else {
      logger.warn("Update function not available, falling back to hard reload")
      window.location.reload()
    }
  } catch (error) {
    if (attempt !== undefined && attempt !== activationAttempt) return
    logger.error("Failed to apply update", error)
    if (attempt !== undefined) failActivation(attempt, error)
    else window.location.reload()
  }
}

/**
 * Applies a waiting update, on purpose.
 *
 * The reload is preceded by a draft flush. Every composer's text is already in
 * local storage by the time this runs — that is what makes it survivable at
 * all — but the SERVER copy may still be sitting behind a 300 ms debounce, and
 * a user who presses "Update Now" should not have to reopen this device to see
 * the draft on their phone. The flush is bounded: an update the user asked for
 * must not hang on a slow network, and the local copy is already safe.
 */
export const applyUpdate = (): void => {
  if (applying()) return
  const attempt = ++activationAttempt
  clearActivationTimeout()
  setApplyError(undefined)
  setApplying(true)
  // proceed() and a second click must observe this imperative activation.
  flush()
  // Catalog buttons exercise the real shared pending state, without touching
  // drafts, service workers, or navigation. Production never enters this path.
  if (import.meta.env.VITE_SIMULATOR && reviewActivation !== undefined) return

  activationTimeout = setTimeout(
    () => failActivation(attempt),
    CONFIG.ACTIVATION_TIMEOUT_MS
  )
  let activated = false
  let flushTimeout: ReturnType<typeof setTimeout> | undefined
  const proceed = (): void => {
    if (activated || attempt !== activationAttempt || !applying()) return
    activated = true
    if (flushTimeout !== undefined) clearTimeout(flushTimeout)
    void activateNow(attempt).catch((error) => failActivation(attempt, error))
  }
  if (!hasUnflushedDrafts()) {
    proceed()
    return
  }
  logger.info("Flushing composer drafts before activating the update")
  flushTimeout = setTimeout(proceed, CONFIG.DRAFT_FLUSH_TIMEOUT_MS)
  try {
    void flushRegisteredDrafts().then(proceed, proceed)
  } catch {
    // A failed server flush must not discard the already-saved local draft or
    // prevent the user-requested update; retain the existing bounded behavior.
    proceed()
  }
}

// Declare global interface
declare global {
  interface Window {
    __updateSW?: (reloadPage?: boolean) => void
  }
}

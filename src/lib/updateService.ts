import { registerSW } from "virtual:pwa-register"
import { version as appVersion } from "../../package.json"

// Configure update check intervals and retry parameters
const CONFIG = {
  CHECK_INTERVAL_MS: 5 * 60 * 1000, // Check every 5 minutes (reduced from 15)
  VISIBILITY_CHECK_INTERVAL_MS: 30 * 1000, // Check every 30s when page becomes visible
  INITIAL_RETRY_DELAY_MS: 1000, // Start with 1 second
  MAX_RETRY_DELAY_MS: 60 * 1000, // Cap at 60 seconds
  RETRY_BACKOFF_MULTIPLIER: 2, // Double delay each retry
  MAX_RETRIES: 5,
  UPDATE_TIMEOUT_MS: 5000, // Max time for update check
  RELOAD_DELAY_MS: 500, // Delay before reload to ensure SW activation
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

const clearBuildCaches = async () => {
  if (!("caches" in window)) return

  const staleCachePattern = /vite|workbox|js-assets|styles/i
  const cacheNames = await caches.keys()
  await Promise.all(
    cacheNames
      .filter((cacheName) => staleCachePattern.test(cacheName))
      .map((cacheName) => {
        logger.info(`Clearing cache: ${cacheName}`)
        return caches.delete(cacheName)
      })
  )
}

const clearBuildCachesWithLogging = () => {
  clearBuildCaches().catch((err) => {
    logger.error("Failed to clear build caches", err)
  })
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

      // Force clear webpack/vite chunk cache to reload all lazy components
      clearBuildCachesWithLogging()

      // Set flag to force reload lazy components
      safeLocalStorage.setItem("force-reload-lazy", "true")
      logger.info("Lazy components will be refreshed on next access")
    }

    // Save current version (only if valid)
    if (validateVersion(appVersion)) {
      safeLocalStorage.setItem("app-version", appVersion)
    } else {
      logger.error("Invalid app version in package.json", appVersion)
    }

    // Register service worker with update detection
    const updateSW = registerSW({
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

    // Make the update function globally available
    window.__updateSW = () => {
      try {
        logger.info("Applying update")
        // Set flag to force refreshing lazy components
        safeLocalStorage.setItem("force-reload-lazy", "true")
        clearBuildCachesWithLogging()
        // Activate the service worker
        updateSW(true)
        // Force a complete reload after a short delay
        setTimeout(() => {
          logger.info("Forcing complete page reload")
          window.location.reload()
        }, CONFIG.RELOAD_DELAY_MS)
      } catch (error) {
        logger.error("Failed to apply update", error)
        // Fallback to hard reload
        window.location.reload()
      }
    }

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
  "Unexpected token",
  "Failed to import",
  "Failed to fetch",
  "ChunkLoadError",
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

// Get current state
export const getUpdateState = (): UpdateServiceState => {
  return { ...state }
}

// Apply available update
export const applyUpdate = () => {
  try {
    // Always set the force reload flag before updating
    safeLocalStorage.setItem("force-reload-lazy", "true")

    if (typeof window.__updateSW === "function") {
      window.__updateSW()
    } else {
      logger.warn("Update function not available, falling back to hard reload")
      clearBuildCachesWithLogging()
      // Force a hard reload to clear browser cache
      window.location.reload()
    }
  } catch (error) {
    logger.error("Failed to apply update", error)
    // Fallback to hard reload
    window.location.reload()
  }
}

// Declare global interface
declare global {
  interface Window {
    __updateSW?: (reloadPage?: boolean) => void
  }
}

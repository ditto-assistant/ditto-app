import { createSignal, flush } from "solid-js"
import { registerSW } from "virtual:pwa-register"
import {
  flushRegisteredDrafts,
  hasUnflushedDrafts,
} from "@/lib/draftFlushRegistry"
import { hasAutoUpdateBlocker } from "@/lib/updateAutoApplyRegistry"
import { APP_VERSION as appVersion } from "@/lib/appVersion"
import { activateWorker } from "@/lib/pwaActivation"
import { isNativePlatform } from "@/lib/platform"
import { installImageRetry } from "@/lib/retryBrokenImages"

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
  // Long enough to wait for a new worker that is still downloading the build
  // (activateNewestWorker), which a fixed 15 s could not.
  ACTIVATION_TIMEOUT_MS: 30_000,
  // How long a replacement worker may take to finish installing (it downloads
  // the whole precache) before the attempt gives up and offers Retry.
  INSTALL_WAIT_MS: 20_000,
  // A replaced worker is followed to its replacement at most this many times.
  MAX_WORKER_HOPS: 3,
  // Recovery before registration finished: how long the plugin gets to hand
  // over to a waiting worker before the page reloads onto the network build.
  UNREGISTERED_RELOAD_MS: 5000,
  // How long a broken-build recovery waits for a worker to activate before it
  // reloads anyway. A requested update has no per-worker deadline: its
  // ACTIVATION_TIMEOUT_MS covers the whole attempt (see activateWorker).
  RECOVERY_ACTIVATION_MS: 10_000,
  // Minimum idle or hidden time before a safe page
  // may silently apply a waiting service worker. Keeps quick tab switches,
  // demos, and OAuth popups undisturbed.
  AUTO_APPLY_MIN_IDLE_MS: 2 * 60 * 1000,
  // Bounded wait for a silent resume activation; if the waiting worker does
  // not take over promptly, abort cleanly and stay on the current build.
  AUTO_APPLY_ACTIVATION_MS: 5_000,
  // Per-version cooldown in sessionStorage so a silent resume activation can
  // never turn into a reload loop if the same version comes back.
  AUTO_APPLY_COOLDOWN_MS: 10 * 60 * 1000,
}

/**
 * Tracks unconsented recovery activations so a genuinely broken deploy cannot
 * turn into a reload loop. Session-scoped: a fresh tab gets a fresh budget.
 */
const RECOVERY_GUARD_KEY = "ditto:swRecoveryActivations"
const MAX_RECOVERY_ACTIVATIONS = 2
const AUTO_APPLY_GUARD_KEY = "ditto:swAutoApplyLast"

const isAutoApplyCooledDown = (): boolean => {
  try {
    const raw = sessionStorage.getItem(AUTO_APPLY_GUARD_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as { version?: unknown; at?: unknown }
    return (
      parsed.version === appVersion &&
      typeof parsed.at === "number" &&
      Date.now() - parsed.at < CONFIG.AUTO_APPLY_COOLDOWN_MS
    )
  } catch {
    // Without reliable sessionStorage we cannot enforce the reload-loop guard.
    return true
  }
}

const noteAutoApplyAttempt = (): void => {
  try {
    sessionStorage.setItem(
      AUTO_APPLY_GUARD_KEY,
      JSON.stringify({ version: appVersion, at: Date.now() })
    )
  } catch {
    // Guard check above already refuses auto-apply when storage is unavailable.
  }
}

const hasOpenDialogInDOM = (): boolean => {
  if (typeof document === "undefined") return false
  return Boolean(
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]'
    )
  )
}

const hasFocusedEditableElement = (): boolean => {
  if (typeof document === "undefined") return false
  const active = document.activeElement
  if (!active || !(active instanceof HTMLElement)) return false
  if (active.tagName === "TEXTAREA" || active.tagName === "INPUT") return true
  if (active.isContentEditable) return true
  const contentEditable = active.getAttribute("contenteditable")
  if (contentEditable === "" || contentEditable === "true") return true
  return active.getAttribute("role") === "textbox"
}

const safeToRefresh = () =>
  !hasUnflushedDrafts() &&
  !hasAutoUpdateBlocker() &&
  !hasOpenDialogInDOM() &&
  !hasFocusedEditableElement() &&
  !hasPendingInput()

// Keep background activation out of sign-in callbacks, checkout, editors and
// forms with unsaved input, even when the last field has lost focus.
const idleSurface = () => {
  const url = new URL(window.location.href)
  if (!/^\/(?:chat|login|signup)?$/.test(url.pathname) || url.hash) return false
  if ([...url.searchParams.keys()].some((key) => key !== "redirect"))
    return false
  return true
}

// Setting .value for a preference or default does not fire input/change.
// Keep edits protected after blur without retaining removed form elements.
const editedControls = new WeakSet<EventTarget>()
const hasPendingInput = () => {
  return Array.from(
    document.querySelectorAll("input, textarea, select, [contenteditable]")
  ).some((el) => {
    if (!editedControls.has(el)) return false
    if (el instanceof HTMLInputElement)
      return (
        el.type !== "hidden" &&
        (el.value !== el.defaultValue || el.checked !== el.defaultChecked)
      )
    if (el instanceof HTMLTextAreaElement) return el.value !== el.defaultValue
    if (el instanceof HTMLSelectElement) {
      const options = Array.from(el.options)
      if (el.multiple)
        return options.some((item) => item.defaultSelected !== item.selected)
      const selected = options.filter((item) => item.defaultSelected).at(-1)
      const initial =
        selected ??
        (el.size <= 1
          ? options.find((item) => !item.matches(":disabled"))
          : undefined)
      return el.selectedIndex !== (initial?.index ?? -1)
    }
    return !!el.textContent
  })
}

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
/** The outgoing worker this page told to drop its fetches, if any. */
let abandonedWorker: ServiceWorker | undefined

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
  resumeAbandonedFetches()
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

/** Worker and controller state, logged with a failed check to diagnose it. */
const workerStateForLog = (registration: ServiceWorkerRegistration) => ({
  installing: registration.installing?.state ?? null,
  waiting: registration.waiting?.state ?? null,
  active: registration.active?.state ?? null,
  controlled: Boolean(navigator.serviceWorker?.controller),
})

const announceWaitingUpdate = () => {
  state.status = "update-ready"
  state.needsRefresh = true
  logger.info("Update ready to install")
  window.dispatchEvent(createUpdateEvent(UPDATE_READY, state))
}

// Attempt to check for updates with retry logic
const checkForUpdatesWithRetry = (
  registration: ServiceWorkerRegistration,
  onError?: (error: Error) => void
) => {
  const executeCheck = async () => {
    // A page opened while another tab's update was installing never hears
    // `updatefound` for it, so onNeedRefresh does not fire once it is waiting,
    // and update() finds nothing newer. Offer it from here instead.
    if (
      registration.waiting &&
      navigator.serviceWorker?.controller &&
      state.status === "idle" &&
      !state.needsRefresh
    ) {
      announceWaitingUpdate()
    }
    // A worker that is still installing is itself the newest build being
    // fetched, so a check now has nothing to find. It also cannot answer in
    // time: `update()` schedules a job on the registration's job queue, and
    // that queue is still running the job installing the worker until the
    // install event (the whole precache download) settles. On a cold first
    // load that routinely outlasts UPDATE_TIMEOUT_MS, so every first visit
    // logged "Update check timeout" against a healthy install (#2726). The
    // next periodic or visibility check covers anything deployed after it.
    if (registration.installing) {
      logger.info("Update check skipped while a worker is installing")
      return
    }
    const startedAt = Date.now()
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
      logger.error("Update check failed", {
        message: err.message,
        elapsedMs: Date.now() - startedAt,
        ...workerStateForLog(registration),
      })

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
let activateWaitingWorker:
  | ((reason?: "consent" | "recovery" | "auto") => void | Promise<void>)
  | null = null
let appBooted = false
let autoApplying = false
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
  // index.html's boot guard stands down once the app has rendered.
  window.__dittoBooted = true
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
  void activateNow(undefined, "recovery").catch((error) => {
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

type ActivationReason = "consent" | "recovery" | "auto"

/**
 * A worker's state changes underneath any await, so read it through a call:
 * TypeScript would otherwise keep a narrowing from before the await.
 */
const stateOf = (worker: ServiceWorker): ServiceWorkerState => worker.state

/**
 * Asks the outgoing worker to drop the fetches it still has open
 * (public/update-sw.js). Chromium activates the new worker only once the old
 * one has answered every request in every window, so one slow image used to
 * hold the update until it failed. What is dropped is asked for again: this
 * page reloads, and other windows retry their images on `controllerchange`.
 */
const abandonOutgoingFetches = (
  registration: ServiceWorkerRegistration,
  incoming: ServiceWorker
): void => {
  const outgoing = registration.active
  if (!outgoing || outgoing === incoming) return
  try {
    outgoing.postMessage({ type: "DITTO_ABANDON_FETCHES" })
    abandonedWorker = outgoing
  } catch (error) {
    // Best effort: without it the update waits for those fetches instead.
    logger.warn("Could not ask the outgoing worker to drop its fetches", error)
  }
}

/** A failed attempt leaves the old worker in charge; let it fetch again. */
const resumeAbandonedFetches = (): void => {
  const worker = abandonedWorker
  abandonedWorker = undefined
  try {
    worker?.postMessage({ type: "DITTO_RESUME_FETCHES" })
  } catch {
    // The worker is gone; its refusal window ends on its own anyway.
  }
}

/** Resolves once `worker` has finished installing (or was discarded). */
const waitUntilInstalled = (worker: ServiceWorker): Promise<void> =>
  new Promise((resolve) => {
    if (worker.state !== "installing") {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      worker.removeEventListener("statechange", check)
      resolve()
    }
    const check = () => {
      if (worker.state !== "installing") done()
    }
    const timer = setTimeout(done, CONFIG.INSTALL_WAIT_MS)
    worker.addEventListener("statechange", check)
  })

/**
 * Activates the newest worker this registration has: the waiting one, or the
 * one still installing (waited for), following it if a newer deploy replaces
 * it on the way.
 *
 * The old code only looked at `registration.waiting`. Pressed while the new
 * worker was still downloading the build — "Update required" after a stale
 * chunk arrives right after a deploy, before this browser has the new build —
 * it cleared the offer and did nothing, and the prompt came back moments
 * later (reproduced in Chromium and Edge, DITTO-2475). A worker made
 * redundant mid-activation failed the attempt with "Ditto couldn't restart";
 * its replacement is the update, so it is followed instead.
 *
 * Returns false when there is no newer worker at all.
 */
const activateNewestWorker = async (
  registration: ServiceWorkerRegistration,
  timeoutMs: number | undefined
): Promise<boolean> => {
  for (let hop = 0; hop < CONFIG.MAX_WORKER_HOPS; hop++) {
    const worker = registration.waiting ?? registration.installing
    if (!worker) return false
    await waitUntilInstalled(worker)
    if (stateOf(worker) === "redundant") continue
    try {
      // Message THIS worker. The plugin's updateSW(true) messages whatever is
      // `registration.waiting` at call time, which is how a stale reference
      // and a fresh worker got crossed.
      await activateWorker(
        worker,
        async () => {
          worker.postMessage({ type: "SKIP_WAITING" })
          abandonOutgoingFetches(registration, worker)
        },
        timeoutMs
      )
      return true
    } catch (error) {
      if (stateOf(worker) === "redundant") continue
      throw error
    }
  }
  throw new Error("Update worker kept being replaced")
}

/** One bounded update check; failures are not fatal to a recovery. */
const checkForUpdateOnce = async (
  registration: ServiceWorkerRegistration
): Promise<void> => {
  try {
    await Promise.race([
      registration.update(),
      new Promise((resolve) => setTimeout(resolve, CONFIG.UPDATE_TIMEOUT_MS)),
    ])
  } catch (error) {
    logger.warn("Update check during recovery failed", error)
  }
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

    // Capacitor loads the web bundle from the installed package. Keep version
    // tracking and What's New, but leave updates to the app store.
    if (isNativePlatform()) return

    const runningWorker = navigator.serviceWorker?.controller
    // Normally already installed by bootstrapUpdateService; idempotent.
    installImageRetry()
    let workerRegistration: ServiceWorkerRegistration | undefined
    // Register service worker with update detection
    let lastActivity = Date.now()
    let canFinishAutoUpdate = () => false
    const updateSW = registerSW({
      onNeedReload() {
        // The activation attempt below owns reloads. The plugin otherwise
        // reloads every client when another tab activates a worker, including
        // after a timed-out attempt has already offered Retry.
        if (!workerRegistration) {
          window.location.reload()
          return
        }
        // Another tab activated a newer build. This page keeps running the
        // code it booted with, but the worker now answering it no longer holds
        // that build's lazy chunks, so the next one this page imports will
        // fail. Offer the update now instead of waiting for that failure.
        if (state.status !== "outdated") state.status = "update-ready"
        state.needsRefresh = true
        window.dispatchEvent(createUpdateEvent(UPDATE_READY, { ...state }))
      },
      onNeedRefresh() {
        announceWaitingUpdate()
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
        logger.info("Service worker registered successfully")

        // Setup offline/online detection and update checks
        setupOfflineOnlineHandler(registration)

        // Initial update check
        checkForUpdatesWithRetry(registration)

        // Periodic update checks (every 5 minutes)
        const periodicCheckInterval = setInterval(() => {
          checkForUpdatesWithRetry(registration)
        }, CONFIG.CHECK_INTERVAL_MS)

        // Check for updates when page becomes visible (faster detection).
        // Throttled to VISIBILITY_CHECK_INTERVAL_MS, which was declared for
        // this and never applied: every tab switch (a screen-shared demo is
        // little else) re-fetched sw.js and, after a deploy, started another
        // install.
        //
        // When the page returns after being hidden for at least
        // AUTO_APPLY_MIN_IDLE_MS and a newer worker is already waiting,
        // silently activate it if no user work would be interrupted.
        let lastVisibilityCheck = Date.now()
        let hiddenAt: number | null =
          document.visibilityState === "hidden" ? Date.now() : null

        const tryAutoApply = (elapsed: number): boolean => {
          if (!appBooted) return false
          if (state.status !== "update-ready" || !state.needsRefresh)
            return false
          if (applying() || applyError() || autoApplying) return false
          if (elapsed < CONFIG.AUTO_APPLY_MIN_IDLE_MS) return false
          if (!safeToRefresh() || !idleSurface()) return false
          if (isAutoApplyCooledDown()) return false
          const hasReadyWorker =
            Boolean(registration.waiting) ||
            Boolean(
              registration.active && registration.active !== runningWorker
            )
          if (!hasReadyWorker) return false
          if (!activateWaitingWorker) return false

          const startedAt = lastActivity
          const startURL = window.location.href
          canFinishAutoUpdate = () =>
            lastActivity === startedAt &&
            document.visibilityState === "visible" &&
            window.location.href === startURL &&
            safeToRefresh() &&
            idleSurface()
          autoApplying = true
          const autoAttempt = ++activationAttempt
          logger.info("Silently applying update after inactivity")
          void Promise.resolve(activateWaitingWorker("auto"))
            .catch((error) => {
              logger.warn("Silent resume update did not complete", error)
              if (autoAttempt === activationAttempt) {
                noteAutoApplyAttempt()
                resumeAbandonedFetches()
              }
            })
            .finally(() => {
              autoApplying = false
            })
          return true
        }

        const handleVisibilityChange = () => {
          if (document.visibilityState === "hidden") {
            if (hiddenAt === null) hiddenAt = Date.now()
            return
          }
          if (document.visibilityState !== "visible") return
          const now = Date.now()
          const hiddenDuration = hiddenAt !== null ? now - hiddenAt : 0
          hiddenAt = null
          lastActivity = now
          if (tryAutoApply(hiddenDuration)) return
          if (now - lastVisibilityCheck < CONFIG.VISIBILITY_CHECK_INTERVAL_MS)
            return
          lastVisibilityCheck = now
          logger.info("Page became visible, checking for updates")
          checkForUpdatesWithRetry(registration)
        }

        const recordActivity = (event: Event) => {
          if (
            (event.type === "input" || event.type === "change") &&
            event.target
          )
            editedControls.add(event.target)
          lastActivity = Date.now()
        }
        const activityEvents = [
          "pointerdown",
          "keydown",
          "input",
          "change",
          "scroll",
          "focusin",
        ]
        for (const event of activityEvents)
          document.addEventListener(event, recordActivity, true)
        const idleCheck = setInterval(() => {
          if (document.visibilityState === "visible" && navigator.onLine)
            tryAutoApply(Date.now() - lastActivity)
        }, CONFIG.VISIBILITY_CHECK_INTERVAL_MS)

        document.addEventListener("visibilitychange", handleVisibilityChange)

        // Cleanup on unload
        window.addEventListener("beforeunload", () => {
          clearInterval(periodicCheckInterval)
          clearInterval(idleCheck)
          for (const event of activityEvents)
            document.removeEventListener(event, recordActivity, true)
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
    // running build is already broken, the boot watchdog fired, or the page
    // silently applied a waiting worker after safe inactivity or resume.
    activateWaitingWorker = async (reason: ActivationReason = "consent") => {
      logger.info("Applying update", reason)
      const attempt = activationAttempt
      const reloadIfCurrent = () => {
        if (attempt !== activationAttempt) return
        if (reason === "auto") {
          if (!canFinishAutoUpdate()) return
          noteAutoApplyAttempt()
        }
        window.location.reload()
      }
      const registration = workerRegistration
      if (reason === "auto") {
        if (!registration) return
        const waiting = registration.waiting
        if (waiting) {
          await activateWorker(
            waiting,
            async () => {
              waiting.postMessage({ type: "SKIP_WAITING" })
              abandonOutgoingFetches(registration, waiting)
            },
            CONFIG.AUTO_APPLY_ACTIVATION_MS
          )
          safeLocalStorage.setItem("force-reload-lazy", "true")
          reloadIfCurrent()
          return
        }
        const active = registration.active
        if (active && active !== runningWorker) {
          await activateWorker(
            active,
            async () => {},
            CONFIG.AUTO_APPLY_ACTIVATION_MS
          )
          safeLocalStorage.setItem("force-reload-lazy", "true")
          reloadIfCurrent()
        }
        return
      }
      safeLocalStorage.setItem("force-reload-lazy", "true")
      // The running build is known to be stale, so "nothing to activate" is
      // not an answer: the page must end up on the current deploy.
      const mustLeave = reason === "recovery" || state.status === "outdated"
      // A consented attempt is bounded by ACTIVATION_TIMEOUT_MS in
      // applyUpdate. Recovery has no such timer, so it bounds each wait here.
      const workerTimeout =
        reason === "recovery" ? CONFIG.RECOVERY_ACTIVATION_MS : undefined
      if (!registration) {
        // With no worker to take over (none waiting, or no service worker at
        // all), the network serves the current deploy, so a reload IS the
        // update. Never leave a stale build on "Updating…". Armed BEFORE the
        // plugin call, so a handover that never settles still reloads.
        if (mustLeave)
          setTimeout(reloadIfCurrent, CONFIG.UNREGISTERED_RELOAD_MS)
        // Registration can still be starting on the broken-build recovery
        // path; the plugin waits for it and activates a waiting worker, whose
        // takeover reloads the page (onNeedReload).
        await updateSW(true)
        return
      }
      if (await activateNewestWorker(registration, workerTimeout)) {
        reloadIfCurrent()
        return
      }
      // Another client may already have activated the offered worker.
      if (registration.active && registration.active !== runningWorker) {
        await activateWorker(registration.active, async () => {}, workerTimeout)
        reloadIfCurrent()
        return
      }
      if (mustLeave) {
        // A chunk of THIS build is missing, so a newer deploy exists that this
        // browser has not discovered yet. Ask for it once; reload either way,
        // because a page stuck on "Updating…" is the failure being fixed.
        await checkForUpdateOnce(registration)
        if (await activateNewestWorker(registration, workerTimeout)) {
          reloadIfCurrent()
          return
        }
        reloadIfCurrent()
        return
      }
      // Guard against stale timed-out consent attempts clearing a newer retry
      // (TLA+ counterexample: Init -> deployWaitingWorker -> userApplyUpdate ->
      // tickClock -> fireActivationTimeout -> userApplyUpdate -> staleConsentReturnsFalse)
      // and resume abandoned fetches when no worker activated (TLA+ counterexample:
      // Init -> deployWaitingWorker -> userApplyUpdate -> consentWorkerRedundantNoReplacement).
      if (attempt !== activationAttempt) return
      resumeAbandonedFetches()
      state.status = "idle"
      state.needsRefresh = false
      clearActivationTimeout()
      setApplying(false)
      window.dispatchEvent(createUpdateEvent(UPDATE_READY, { ...state }))
    }
    window.__updateSW = activateWaitingWorker
    // index.html hands chunk errors that no boundary caught (an import() in
    // an event handler, say) to this service once the app has booted, so they
    // become an "Update required" prompt instead of an unasked reload.
    window.__dittoStaleChunk = (error: unknown) => {
      handleLazyLoadError(error)
    }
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

// Messages browsers (and Vite) use when a lazy chunk cannot be loaded because a
// deploy rotated the content-hashed filenames out from under the running shell.
//
// Keep this list PRECISE. It used to include bare "Failed to fetch",
// "Unexpected token" and "Failed to import". "Failed to fetch" is Chromium's
// message for EVERY failed fetch() — a dropped connection, a backend restart,
// a blocked tracker in Edge — so ordinary network errors were classified as
// "this build is outdated": a full-screen "Refreshing Ditto" overlay, the
// worker's caches wiped, an unconsented reload, and a router screen stuck on
// "Updating Ditto…" (DITTO-2475). Safari ("Load failed") and Firefox
// ("NetworkError…") word network errors differently, which is why this showed
// up on Edge and Chrome. index.html carries the same list for errors that fire
// before the bundle runs; updateService.test.ts keeps the two in step.
export const CHUNK_ERROR_PATTERNS = [
  "Failed to fetch dynamically imported module", // Chromium, Edge
  "error loading dynamically imported module", // Firefox
  "Importing a module script failed", // Safari
  "Unable to preload CSS", // Vite's preload helper
  "Loading chunk", // webpack-style chunk errors
  "Loading CSS chunk",
]

// Pure predicate: is this error a stale-chunk / outdated-version load failure?
// Side-effect free, so error boundaries can branch on it during render.
//
// Never while offline: the service worker holds only the app shell ahead of
// time, so a feature opened for the first time without a connection fails with
// the same message. That says nothing about the build, and "updating" could
// not help.
export const isOutdatedChunkError = (error: unknown): boolean => {
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return false
  const err = error as { message?: string; name?: string }
  const message = typeof error === "string" ? error : err?.message
  return (
    (typeof message === "string" &&
      CHUNK_ERROR_PATTERNS.some((pattern) => message.includes(pattern))) ||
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

const activateNow = async (
  attempt?: number,
  reason: ActivationReason = "consent"
): Promise<void> => {
  try {
    safeLocalStorage.setItem("force-reload-lazy", "true")
    if (activateWaitingWorker) {
      await activateWaitingWorker(reason)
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
    else {
      // Recovery reloads onto whichever worker is still in charge; it must not
      // be one still refusing images for an abandoned attempt.
      resumeAbandonedFetches()
      window.location.reload()
    }
  }
}

/**
 * Applies a waiting update, on purpose.
 *
 * The reload is preceded by a draft flush. Every composer's text is already in
 * local storage by the time this runs — that is what makes it survivable at
 * all — but the SERVER copy may still be sitting behind a 300 ms debounce, and
 * a user who presses "Update now" should not have to reopen this device to see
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

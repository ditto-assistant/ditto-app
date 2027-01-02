import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Mock setup — must come before importing the module under test
// ============================================================================

// Mock the registerSW callback capture
let swCallbacks: {
  onNeedReload?: () => void
  onNeedRefresh?: () => void
  onOfflineReady?: () => void
  onRegistered?: (reg: ServiceWorkerRegistration | undefined) => void
  onRegisterError?: (error: Error) => void
} = {}

const mockUpdateSW = vi.fn()
const { isNativePlatform } = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
}))

vi.mock("@/lib/platform", () => ({ isNativePlatform }))

vi.mock("virtual:pwa-register", () => ({
  registerSW: vi.fn((callbacks) => {
    swCallbacks = callbacks
    return mockUpdateSW
  }),
}))

vi.mock("../../package.json", () => ({
  version: "1.2.3",
}))

// ============================================================================
// Helpers
// ============================================================================

/** Reset module state by clearing the module cache and re-importing */
async function freshImport() {
  vi.resetModules()
  // Re-apply mocks after module reset
  vi.doMock("virtual:pwa-register", () => ({
    registerSW: vi.fn((callbacks) => {
      swCallbacks = callbacks
      return mockUpdateSW
    }),
  }))
  vi.doMock("../../package.json", () => ({
    version: "1.2.3",
  }))

  return await import("./updateService")
}

function createMockLocalStorage() {
  const store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      for (const key in store) delete store[key]
    }),
    get length() {
      return Object.keys(store).length
    },
    key: vi.fn((i: number) => Object.keys(store)[i] ?? null),
    _store: store,
  }
}

// ============================================================================
// Tests
// ============================================================================

describe("updateService", () => {
  let mockLocalStorage: ReturnType<typeof createMockLocalStorage>

  beforeEach(() => {
    // Use fake timers to prevent scheduled setTimeout callbacks
    // (e.g. window.location.reload() in __updateSW) from leaking across tests
    vi.useFakeTimers()

    // Set up localStorage mock
    mockLocalStorage = createMockLocalStorage()
    Object.defineProperty(globalThis, "localStorage", {
      value: mockLocalStorage,
      writable: true,
      configurable: true,
    })

    // Reset callbacks
    swCallbacks = {}
    isNativePlatform.mockReturnValue(false)

    // Reset window.__updateSW
    delete window.__updateSW

    // Mock import.meta.env
    vi.stubEnv("DEV", false)

    // Mock window.dispatchEvent
    vi.spyOn(window, "dispatchEvent").mockImplementation(() => true)

    // Mock window.location.reload
    Object.defineProperty(window, "location", {
      value: { reload: vi.fn() },
      writable: true,
      configurable: true,
    })

    // Mock caches API
    Object.defineProperty(window, "caches", {
      value: {
        keys: vi.fn(() => Promise.resolve([])),
        delete: vi.fn(() => Promise.resolve(true)),
      },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  // ==========================================================================
  // getUpdateState
  // ==========================================================================

  describe("getUpdateState", () => {
    it("should return initial state on fresh import", async () => {
      const { getUpdateState } = await freshImport()
      const state = getUpdateState()

      expect(state.status).toBe("idle")
      expect(state.currentVersion).toBe("1.2.3")
      expect(state.needsRefresh).toBe(false)
      expect(state.justUpdated).toBe(false)
    })

    it("should return a copy of state (not a reference)", async () => {
      const { getUpdateState } = await freshImport()
      const state1 = getUpdateState()
      const state2 = getUpdateState()

      expect(state1).toEqual(state2)
      expect(state1).not.toBe(state2) // Different object references
    })
  })

  // ==========================================================================
  // handleLazyLoadError
  // ==========================================================================

  describe("handleLazyLoadError", () => {
    it("does not call the build outdated when the browser is offline", async () => {
      const { handleLazyLoadError, getUpdateState } = await freshImport()
      const chunkError = new Error(
        "Failed to fetch dynamically imported module: /assets/Settings-a.js"
      )
      const onLine = vi.spyOn(navigator, "onLine", "get")
      onLine.mockReturnValue(false)
      expect(handleLazyLoadError(chunkError)).toBe(false)
      expect(getUpdateState().needsRefresh).toBe(false)
      onLine.mockReturnValue(true)
      expect(handleLazyLoadError(chunkError)).toBe(true)
      onLine.mockRestore()
    })

    it("should detect 'Loading chunk' errors as chunk errors", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError(new Error("Loading chunk xyz failed"))

      expect(result).toBe(true)
      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "update-error",
        })
      )
    })

    it("should detect 'Failed to fetch dynamically imported module' errors", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError(
        new Error(
          "Failed to fetch dynamically imported module: /path/to/module.js"
        )
      )

      expect(result).toBe(true)
    })

    it("detects the Safari, Firefox and Vite chunk messages", async () => {
      const { handleLazyLoadError } = await freshImport()

      for (const message of [
        "Importing a module script failed.",
        "error loading dynamically imported module: https://x/assets/a.js",
        "Unable to preload CSS for /assets/a.css",
      ]) {
        expect(handleLazyLoadError(new TypeError(message))).toBe(true)
        expect(handleLazyLoadError(message)).toBe(true)
      }
    })

    // DITTO-2475. "Failed to fetch" is Chromium's message for EVERY failed
    // fetch(). Treating it as a stale chunk turned a dropped connection or a
    // backend restart into "Update required", a cache wipe and a reload — on
    // Edge and Chrome only, since Safari and Firefox word it differently.
    it("does not treat a Chromium network error as a stale chunk", async () => {
      const { handleLazyLoadError, getUpdateState } = await freshImport()

      expect(handleLazyLoadError(new TypeError("Failed to fetch"))).toBe(false)
      expect(getUpdateState().status).toBe("idle")
      expect(window.dispatchEvent).not.toHaveBeenCalled()
    })

    it("does not treat a JSON parse error as a stale chunk", async () => {
      const { handleLazyLoadError } = await freshImport()

      expect(
        handleLazyLoadError(
          new SyntaxError(
            "Unexpected token '<', \"<!doctype \"... is not valid JSON"
          )
        )
      ).toBe(false)
    })

    it("does not treat app errors that start 'Failed to' as stale chunks", async () => {
      const { handleLazyLoadError } = await freshImport()

      expect(
        handleLazyLoadError(new Error("Failed to fetch OpenRouter models page"))
      ).toBe(false)
      expect(handleLazyLoadError(new Error("Failed to import module"))).toBe(
        false
      )
    })

    it("keeps index.html's pre-boot pattern list in step", async () => {
      const { CHUNK_ERROR_PATTERNS } = await freshImport()
      const { readFileSync } = await import("node:fs")
      const { resolve } = await import("node:path")
      const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8")
      const block = html.match(/var CHUNK_ERROR_PATTERNS = \[([\s\S]*?)\]/)
      expect(block).toBeTruthy()
      const inline = [...block![1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
      expect(inline).toEqual(CHUNK_ERROR_PATTERNS)
      expect(inline).not.toContain("Failed to fetch")
    })

    it("should detect ChunkLoadError by name", async () => {
      const { handleLazyLoadError } = await freshImport()

      const error = new Error("some message")
      error.name = "ChunkLoadError"
      const result = handleLazyLoadError(error)

      expect(result).toBe(true)
    })

    it("should return false for non-chunk errors", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError(new Error("Something else went wrong"))

      expect(result).toBe(false)
    })

    it("should return false for TypeError", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError(
        new TypeError("Cannot read property 'x' of null")
      )

      expect(result).toBe(false)
    })

    it("should handle non-Error objects gracefully", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError("string error")

      expect(result).toBe(false)
    })

    it("should handle null/undefined gracefully", async () => {
      const { handleLazyLoadError } = await freshImport()

      expect(handleLazyLoadError(null)).toBe(false)
      expect(handleLazyLoadError(undefined)).toBe(false)
    })

    it("should handle objects with message property", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError({
        message: "Loading chunk abc failed",
      })

      expect(result).toBe(true)
    })

    it("should update state to outdated when chunk error detected", async () => {
      const { handleLazyLoadError, getUpdateState } = await freshImport()

      handleLazyLoadError(new Error("Loading chunk xyz failed"))

      const state = getUpdateState()
      expect(state.status).toBe("outdated")
      expect(state.needsRefresh).toBe(true)
    })

    it("should dispatch update-error event with outdated flag", async () => {
      const { handleLazyLoadError, UPDATE_ERROR } = await freshImport()

      handleLazyLoadError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://x/assets/a.js"
        )
      )

      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: UPDATE_ERROR,
          detail: expect.objectContaining({
            outdated: true,
            message: "App is outdated and needs to be updated",
          }),
        })
      )
    })
  })

  // ==========================================================================
  // applyUpdate
  // ==========================================================================

  describe("applyUpdate", () => {
    it("should call window.__updateSW when available", async () => {
      const { applyUpdate } = await freshImport()
      const mockSW = vi.fn()
      window.__updateSW = mockSW

      applyUpdate()

      expect(mockSW).toHaveBeenCalled()
    })

    it("should set force-reload-lazy in localStorage", async () => {
      const { applyUpdate } = await freshImport()
      window.__updateSW = vi.fn()

      applyUpdate()

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        "force-reload-lazy",
        "true"
      )
    })

    it("should fall back to window.location.reload when __updateSW is not available", async () => {
      const { applyUpdate } = await freshImport()
      delete window.__updateSW

      applyUpdate()

      expect(window.location.reload).toHaveBeenCalled()
    })

    it("should offer retry instead of reloading the same build on error", async () => {
      const { applyUpdate, updateApplying, updateApplyError } =
        await freshImport()
      window.__updateSW = vi.fn(() => {
        throw new Error("SW error")
      })

      applyUpdate()
      // Same Solid instance as the freshly imported module.
      ;(await import("solid-js")).flush()

      expect(window.location.reload).not.toHaveBeenCalled()
      expect(updateApplying()).toBe(false)
      expect(updateApplyError()).toBeTruthy()
    })
  })

  // ==========================================================================
  // Event constants
  // ==========================================================================

  describe("event constants", () => {
    it("should export UPDATE_READY constant", async () => {
      const { UPDATE_READY } = await freshImport()
      expect(UPDATE_READY).toBe("update-ready")
    })

    it("should export UPDATE_ERROR constant", async () => {
      const { UPDATE_ERROR } = await freshImport()
      expect(UPDATE_ERROR).toBe("update-error")
    })
  })

  // ==========================================================================
  // initUpdateService
  // ==========================================================================

  describe("initUpdateService", () => {
    it("records a native store upgrade without starting the PWA update service", async () => {
      isNativePlatform.mockReturnValue(true)
      mockLocalStorage.setItem("app-version", "1.2.2")
      const { initUpdateService, getUpdateState } = await freshImport()
      const { registerSW } = await import("virtual:pwa-register")

      initUpdateService()

      expect(mockLocalStorage.getItem("app-version")).toBe("1.2.3")
      expect(getUpdateState().justUpdated).toBe(true)
      expect(registerSW).not.toHaveBeenCalled()
      expect(swCallbacks).toEqual({})
    })

    it("should save the current version to localStorage", async () => {
      const { initUpdateService } = await freshImport()

      initUpdateService()

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        "app-version",
        "1.2.3"
      )
    })

    it("should detect a version upgrade from stored version", async () => {
      // Simulate stored version being older
      mockLocalStorage._store["app-version"] = "1.1.0"

      const { initUpdateService, getUpdateState, UPDATE_COMPLETED } =
        await freshImport()
      initUpdateService()

      const state = getUpdateState()
      expect(state.justUpdated).toBe(true)
      expect(state.lastCheckedVersion).toBe("1.1.0")
      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: UPDATE_COMPLETED,
          detail: expect.objectContaining({
            currentVersion: "1.2.3",
            justUpdated: true,
          }),
        })
      )
    })

    it("should not flag justUpdated when version is the same", async () => {
      mockLocalStorage._store["app-version"] = "1.2.3"

      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()

      const state = getUpdateState()
      expect(state.justUpdated).toBe(false)
    })

    it("should not flag justUpdated when stored version is newer (downgrade)", async () => {
      mockLocalStorage._store["app-version"] = "2.0.0"

      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()

      const state = getUpdateState()
      expect(state.justUpdated).toBe(false)
    })

    it("should not flag justUpdated when no stored version exists", async () => {
      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()

      const state = getUpdateState()
      expect(state.justUpdated).toBe(false)
    })

    it("should ignore invalid stored version formats", async () => {
      mockLocalStorage._store["app-version"] = "not-a-version"

      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()

      const state = getUpdateState()
      expect(state.justUpdated).toBe(false)
    })

    it("should return the updateSW function", async () => {
      const { initUpdateService } = await freshImport()

      const result = initUpdateService()

      expect(result).toBeDefined()
    })

    it("should set up __updateSW on window", async () => {
      const { initUpdateService } = await freshImport()

      initUpdateService()

      expect(typeof window.__updateSW).toBe("function")
    })

    it("preserves the newly installed precache on version upgrade", async () => {
      mockLocalStorage._store["app-version"] = "1.0.0"

      const cacheKeys = ["vite-cache-v1", "workbox-precache", "other-cache"]
      ;(window.caches.keys as ReturnType<typeof vi.fn>).mockResolvedValue(
        cacheKeys
      )

      const { initUpdateService } = await freshImport()

      initUpdateService()

      await vi.advanceTimersByTimeAsync(0)
      expect(window.caches.delete).not.toHaveBeenCalled()
    })

    it("should handle registerSW onNeedRefresh callback", async () => {
      const { initUpdateService, getUpdateState, UPDATE_READY } =
        await freshImport()

      initUpdateService()

      // Trigger the onNeedRefresh callback
      swCallbacks.onNeedRefresh?.()

      const state = getUpdateState()
      expect(state.status).toBe("update-ready")
      expect(state.needsRefresh).toBe(true)
      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({ type: UPDATE_READY })
      )
    })

    it("should handle registerSW onRegisterError callback", async () => {
      const { initUpdateService, getUpdateState, UPDATE_ERROR } =
        await freshImport()

      initUpdateService()

      // Trigger the onRegisterError callback
      swCallbacks.onRegisterError?.(new Error("Registration failed"))

      const state = getUpdateState()
      expect(state.status).toBe("update-error")
      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({ type: UPDATE_ERROR })
      )
    })

    it("should handle registerSW onRegistered with undefined registration", async () => {
      const { initUpdateService } = await freshImport()

      initUpdateService()

      // Should not throw when registration is undefined
      expect(() => swCallbacks.onRegistered?.(undefined)).not.toThrow()
    })

    it("should set up periodic update checks on successful registration", async () => {
      const mockRegistration = {
        update: vi.fn(() => Promise.resolve()),
        installing: null,
        waiting: null,
        active: null,
        scope: "",
        updateViaCache: "imports" as ServiceWorkerUpdateViaCache,
        onupdatefound: null,
        navigationPreload: {} as NavigationPreloadManager,
        pushManager: {} as PushManager,
        getNotifications: vi.fn(),
        showNotification: vi.fn(),
        unregister: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as unknown as ServiceWorkerRegistration

      const { initUpdateService } = await freshImport()

      initUpdateService()
      swCallbacks.onRegistered?.(mockRegistration)

      // Initial check should have been called
      expect(mockRegistration.update).toHaveBeenCalledTimes(1)
    })

    // #2726: on a cold first load `onRegistered` fires while the first worker
    // is still installing. `update()` queues behind that install, so the
    // initial check used to time out and log a failure on every first visit.
    it("skips the update check while a worker is still installing", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
      const registration = {
        installing: { state: "installing" } as unknown,
        waiting: null,
        active: null,
        // Never settles: the job queue is busy with the install.
        update: vi.fn(() => new Promise<void>(() => {})),
      }
      const { initUpdateService } = await freshImport()
      initUpdateService()
      swCallbacks.onRegistered?.(
        registration as unknown as ServiceWorkerRegistration
      )
      await vi.advanceTimersByTimeAsync(10_000)

      expect(registration.update).not.toHaveBeenCalled()
      expect(errorSpy).not.toHaveBeenCalledWith(
        "[UpdateService] Update check failed",
        expect.anything()
      )

      // Once the install has finished, the periodic check runs as before.
      registration.installing = null
      registration.update.mockImplementation(() => Promise.resolve())
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
      expect(registration.update).toHaveBeenCalledTimes(1)
    })

    // A page opened mid-install gets no `updatefound`, so the plugin never
    // calls onNeedRefresh for the worker that then waits.
    it("offers a waiting update the plugin never reported", async () => {
      Object.defineProperty(navigator, "serviceWorker", {
        value: { controller: {} },
        configurable: true,
      })
      try {
        const registration = {
          installing: { state: "installing" } as unknown,
          waiting: null as unknown,
          active: { state: "activated" },
          update: vi.fn(() => Promise.resolve()),
        }
        const { getUpdateState, initUpdateService, UPDATE_READY } =
          await freshImport()
        initUpdateService()
        swCallbacks.onRegistered?.(
          registration as unknown as ServiceWorkerRegistration
        )
        expect(getUpdateState().needsRefresh).toBe(false)

        registration.waiting = { state: "installed" }
        registration.installing = null
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

        expect(getUpdateState()).toMatchObject({
          status: "update-ready",
          needsRefresh: true,
        })
        const offers = vi
          .mocked(window.dispatchEvent)
          .mock.calls.filter(([event]) => event.type === UPDATE_READY)
        expect(offers).toHaveLength(1)
      } finally {
        Reflect.deleteProperty(navigator, "serviceWorker")
      }
    })

    it("logs the elapsed time and worker state with a timed-out check", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
      const registration = {
        installing: null,
        waiting: null,
        active: { state: "activated" },
        update: vi.fn(() => new Promise<void>(() => {})),
      }
      const { initUpdateService } = await freshImport()
      initUpdateService()
      swCallbacks.onRegistered?.(
        registration as unknown as ServiceWorkerRegistration
      )
      await vi.advanceTimersByTimeAsync(5000)

      expect(errorSpy).toHaveBeenCalledWith(
        "[UpdateService] Update check failed",
        {
          message: "Update check timeout",
          elapsedMs: 5000,
          installing: null,
          waiting: null,
          active: "activated",
          controlled: false,
        }
      )
    })

    it("should handle localStorage failures gracefully during init", async () => {
      // Make localStorage throw
      mockLocalStorage.getItem.mockImplementation(() => {
        throw new Error("localStorage disabled")
      })
      mockLocalStorage.setItem.mockImplementation(() => {
        throw new Error("localStorage disabled")
      })

      const { initUpdateService } = await freshImport()

      // Should not throw
      expect(() => initUpdateService()).not.toThrow()
    })

    it("should return null if initialization completely fails", async () => {
      // Force registerSW to throw inside initUpdateService
      vi.resetModules()
      vi.doMock("virtual:pwa-register", () => ({
        registerSW: vi.fn(() => {
          throw new Error("Fatal SW error")
        }),
      }))
      vi.doMock("../../package.json", () => ({ version: "1.2.3" }))

      const mod = await import("./updateService")
      const result = mod.initUpdateService()

      expect(result).toBeNull()
    })
  })

  // ==========================================================================
  // Version upgrade detection with various patterns
  // ==========================================================================

  describe("version upgrade detection", () => {
    it("should detect major version upgrade (1.x.x → 2.x.x)", async () => {
      mockLocalStorage._store["app-version"] = "1.0.0"

      vi.doMock("../../package.json", () => ({ version: "2.0.0" }))
      vi.doMock("virtual:pwa-register", () => ({
        registerSW: vi.fn((callbacks) => {
          swCallbacks = callbacks
          return mockUpdateSW
        }),
      }))

      vi.resetModules()
      const { initUpdateService, getUpdateState } =
        await import("./updateService")

      initUpdateService()

      expect(getUpdateState().justUpdated).toBe(true)
    })

    it("should detect minor version upgrade (1.1.x → 1.2.x)", async () => {
      mockLocalStorage._store["app-version"] = "1.1.0"

      vi.doMock("../../package.json", () => ({ version: "1.2.0" }))
      vi.doMock("virtual:pwa-register", () => ({
        registerSW: vi.fn((callbacks) => {
          swCallbacks = callbacks
          return mockUpdateSW
        }),
      }))

      vi.resetModules()
      const { initUpdateService, getUpdateState } =
        await import("./updateService")

      initUpdateService()

      expect(getUpdateState().justUpdated).toBe(true)
    })

    it("should detect patch version upgrade (1.2.2 → 1.2.3)", async () => {
      mockLocalStorage._store["app-version"] = "1.2.2"

      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()

      expect(getUpdateState().justUpdated).toBe(true)
      expect(getUpdateState().lastCheckedVersion).toBe("1.2.2")
    })
  })

  // ==========================================================================
  // window.__updateSW behavior
  // ==========================================================================

  describe("window.__updateSW", () => {
    it("should set force-reload-lazy flag when called", async () => {
      const { initUpdateService } = await freshImport()
      initUpdateService()

      window.__updateSW?.()

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        "force-reload-lazy",
        "true"
      )
    })

    it("should call the updateSW callback with true", async () => {
      const { initUpdateService } = await freshImport()
      initUpdateService()

      window.__updateSW?.()

      expect(mockUpdateSW).toHaveBeenCalledWith(true)
    })

    it("does not blindly reload before a worker activates", async () => {
      const { initUpdateService, markAppBooted } = await freshImport()
      mockUpdateSW.mockResolvedValue(undefined)
      initUpdateService()
      markAppBooted()
      await window.__updateSW?.()
      await vi.advanceTimersByTimeAsync(3000)
      expect(window.location.reload).not.toHaveBeenCalled()
      expect(window.caches.delete).not.toHaveBeenCalled()
    })

    it("propagates activation rejection to the caller", async () => {
      mockUpdateSW.mockRejectedValue(new Error("SW activation failed"))
      const { initUpdateService } = await freshImport()
      initUpdateService()
      await expect(window.__updateSW?.()).rejects.toThrow(
        "SW activation failed"
      )
      expect(window.location.reload).not.toHaveBeenCalled()
    })

    it("waits for real activation, keeps caches, and reloads once", async () => {
      const worker = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        waiting: worker,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      mockUpdateSW.mockResolvedValue(undefined)
      const { initUpdateService, markAppBooted, applyUpdate, updateApplying } =
        await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      applyUpdate()
      await vi.advanceTimersByTimeAsync(3000)
      expect(updateApplying()).toBe(true)
      expect(window.location.reload).not.toHaveBeenCalled()
      expect(window.caches.delete).not.toHaveBeenCalled()
      worker.state = "activated"
      worker.dispatchEvent(new Event("statechange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    it("ends a stuck worker attempt with retry and ignores late activation", async () => {
      const worker = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        waiting: worker,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      mockUpdateSW.mockResolvedValue(undefined)
      const {
        initUpdateService,
        markAppBooted,
        applyUpdate,
        updateApplying,
        updateApplyError,
      } = await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      applyUpdate()
      await vi.advanceTimersByTimeAsync(29_999)
      expect(updateApplying()).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(updateApplying()).toBe(false)
      expect(updateApplyError()).toBeTruthy()
      worker.state = "activated"
      worker.dispatchEvent(new Event("statechange"))
      swCallbacks.onNeedReload?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(window.location.reload).not.toHaveBeenCalled()
      expect(window.caches.delete).not.toHaveBeenCalled()
    })

    // Reproduced in Chromium (scripts/tests/simulator-pwa-update.ts): a worker
    // told to skip waiting stays `installed` until the outgoing worker has
    // answered every request in flight, such as a slow image in any window.
    // A fixed 10 s per-worker deadline reported that as "Update didn't finish"
    // and the update then completed on its own a few seconds later.
    it("keeps waiting while the outgoing worker finishes in-flight requests", async () => {
      const worker = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        waiting: worker,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      mockUpdateSW.mockResolvedValue(undefined)
      const {
        initUpdateService,
        markAppBooted,
        applyUpdate,
        updateApplying,
        updateApplyError,
      } = await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      applyUpdate()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })
      expect(updateApplying()).toBe(true)
      expect(updateApplyError()).toBeUndefined()
      expect(window.location.reload).not.toHaveBeenCalled()

      worker.state = "activated"
      worker.dispatchEvent(new Event("statechange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
      expect(updateApplyError()).toBeUndefined()
    })

    it("asks the outgoing worker to drop its open fetches", async () => {
      const outgoing = Object.assign(new EventTarget(), {
        state: "activated",
        postMessage: vi.fn(),
      })
      const incoming = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        active: outgoing,
        waiting: incoming,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const { initUpdateService, markAppBooted, applyUpdate } =
        await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      applyUpdate()
      await vi.advanceTimersByTimeAsync(0)
      expect(incoming.postMessage).toHaveBeenCalledWith({
        type: "SKIP_WAITING",
      })
      expect(outgoing.postMessage).toHaveBeenCalledWith({
        type: "DITTO_ABANDON_FETCHES",
      })
      expect(incoming.postMessage).not.toHaveBeenCalledWith({
        type: "DITTO_ABANDON_FETCHES",
      })
    })

    it("lets the outgoing worker fetch again when the attempt fails", async () => {
      const outgoing = Object.assign(new EventTarget(), {
        state: "activated",
        postMessage: vi.fn(),
      })
      const incoming = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        active: outgoing,
        waiting: incoming,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const {
        initUpdateService,
        markAppBooted,
        applyUpdate,
        updateApplyError,
      } = await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      applyUpdate()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(updateApplyError()).toBeTruthy()
      expect(outgoing.postMessage).toHaveBeenLastCalledWith({
        type: "DITTO_RESUME_FETCHES",
      })
    })

    it("a failed recovery lets the outgoing worker fetch again before reloading", async () => {
      // Recovery is budgeted per session; earlier tests in this file spend it.
      sessionStorage.clear()
      const outgoing = Object.assign(new EventTarget(), {
        state: "activated",
        postMessage: vi.fn(),
      })
      const incoming = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        active: outgoing,
        waiting: incoming,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const { initUpdateService, recoverFromBrokenBuild } = await freshImport()
      initUpdateService()
      swCallbacks.onRegistered?.(registration)
      expect(recoverFromBrokenBuild("stale chunk import failed")).toBe(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(outgoing.postMessage).toHaveBeenCalledWith({
        type: "DITTO_ABANDON_FETCHES",
      })
      await vi.advanceTimersByTimeAsync(10_000)
      expect(outgoing.postMessage).toHaveBeenLastCalledWith({
        type: "DITTO_RESUME_FETCHES",
      })
      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    it("adopts a worker activated by another client only after consent", async () => {
      const active = Object.assign(new EventTarget(), { state: "activating" })
      Object.defineProperty(navigator, "serviceWorker", {
        value: { controller: {} },
        configurable: true,
      })
      try {
        const registration = {
          active,
          update: vi.fn().mockResolvedValue(undefined),
        } as unknown as ServiceWorkerRegistration
        const { initUpdateService, markAppBooted, applyUpdate } =
          await freshImport()
        initUpdateService()
        markAppBooted()
        swCallbacks.onRegistered?.(registration)
        swCallbacks.onNeedRefresh?.()
        Object.defineProperty(navigator.serviceWorker, "controller", {
          value: active,
          configurable: true,
        })
        swCallbacks.onNeedReload?.()
        expect(window.location.reload).not.toHaveBeenCalled()
        applyUpdate()
        await vi.advanceTimersByTimeAsync(3000)
        expect(window.location.reload).not.toHaveBeenCalled()
        active.state = "activated"
        active.dispatchEvent(new Event("statechange"))
        await vi.advanceTimersByTimeAsync(0)
        expect(window.location.reload).toHaveBeenCalledTimes(1)
      } finally {
        Reflect.deleteProperty(navigator, "serviceWorker")
      }
    })

    // DITTO-2475: a worker made redundant by a newer deploy mid-activation
    // used to fail the attempt ("Ditto couldn't restart"). Production deployed
    // five times between 19:04 and 19:32 UTC on 2026-11-06.
    it("follows a waiting worker that a newer deploy replaced", async () => {
      const first = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const second = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      })
      const registration = {
        waiting: first as unknown,
        installing: null,
        update: vi.fn().mockResolvedValue(undefined),
      }
      const {
        initUpdateService,
        markAppBooted,
        applyUpdate,
        updateApplyError,
      } = await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(
        registration as unknown as ServiceWorkerRegistration
      )
      applyUpdate()
      await vi.advanceTimersByTimeAsync(0)
      expect(first.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })

      // The newer deploy's worker finishes installing first.
      registration.waiting = second
      first.state = "redundant"
      first.dispatchEvent(new Event("statechange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(second.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })
      expect(window.location.reload).not.toHaveBeenCalled()

      second.state = "activated"
      second.dispatchEvent(new Event("statechange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
      expect(updateApplyError()).toBeUndefined()
    })

    // DITTO-2475, reproduced in Chromium: Update pressed while the new worker
    // was still installing cleared the offer and stayed on the old build.
    it("waits for a newer worker that is still installing", async () => {
      const installing = Object.assign(new EventTarget(), {
        state: "installing",
        postMessage: vi.fn(),
      })
      const registration = {
        waiting: null as unknown,
        installing: installing as unknown,
        update: vi.fn().mockResolvedValue(undefined),
      }
      const { initUpdateService, markAppBooted, applyUpdate } =
        await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(
        registration as unknown as ServiceWorkerRegistration
      )
      swCallbacks.onNeedRefresh?.()
      applyUpdate()
      await vi.advanceTimersByTimeAsync(1000)
      expect(installing.postMessage).not.toHaveBeenCalled()

      installing.state = "installed"
      installing.dispatchEvent(new Event("statechange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(installing.postMessage).toHaveBeenCalledWith({
        type: "SKIP_WAITING",
      })
      installing.state = "activated"
      installing.dispatchEvent(new Event("statechange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    // The router's "Updating Ditto…" screen used to wait here forever: the
    // build was stale, but this browser had not yet found the new worker.
    it("recovery with nothing newer asks for the deploy and reloads", async () => {
      const registration = {
        waiting: null,
        installing: null,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const { initUpdateService, recoverFromBrokenBuild } = await freshImport()
      initUpdateService()
      swCallbacks.onRegistered?.(registration)
      ;(registration.update as ReturnType<typeof vi.fn>).mockClear()

      expect(recoverFromBrokenBuild("stale chunk import failed")).toBe(true)
      await vi.advanceTimersByTimeAsync(0)

      expect(registration.update).toHaveBeenCalledTimes(1)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    it("recovery before the worker registers reloads onto the current deploy", async () => {
      mockUpdateSW.mockResolvedValue(undefined)
      const { initUpdateService, recoverFromBrokenBuild } = await freshImport()
      initUpdateService()

      recoverFromBrokenBuild("stale chunk import failed")
      await vi.advanceTimersByTimeAsync(0)
      // The plugin gets its chance to hand over to a waiting worker first...
      expect(mockUpdateSW).toHaveBeenCalledWith(true)
      expect(window.location.reload).not.toHaveBeenCalled()

      // ...and when nothing takes over, the page still leaves the stale build.
      await vi.advanceTimersByTimeAsync(5000)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    // Review on #3928: the fallback used to be armed only after the plugin's
    // handover settled, so a handover that never settles left "Updating…" up.
    it("recovery before registration reloads even if the plugin never settles", async () => {
      // Recovery is budgeted per session; earlier tests in this file spend it.
      sessionStorage.clear()
      mockUpdateSW.mockReturnValue(new Promise(() => {}))
      const { initUpdateService, recoverFromBrokenBuild } = await freshImport()
      initUpdateService()

      expect(recoverFromBrokenBuild("stale chunk import failed")).toBe(true)
      await vi.advanceTimersByTimeAsync(4999)
      expect(window.location.reload).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    it("Update on an outdated build reloads even with no worker waiting", async () => {
      const registration = {
        waiting: null,
        installing: null,
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const {
        initUpdateService,
        markAppBooted,
        applyUpdate,
        handleLazyLoadError,
      } = await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      handleLazyLoadError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://x/assets/a.js"
        )
      )

      applyUpdate()
      await vi.advanceTimersByTimeAsync(0)

      expect(window.location.reload).toHaveBeenCalledTimes(1)
    })

    it("offers the update when another tab activated a newer worker", async () => {
      const registration = {
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const { initUpdateService, getUpdateState, UPDATE_READY } =
        await freshImport()
      initUpdateService()
      swCallbacks.onRegistered?.(registration)

      swCallbacks.onNeedReload?.()

      expect(window.location.reload).not.toHaveBeenCalled()
      expect(getUpdateState().needsRefresh).toBe(true)
      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({ type: UPDATE_READY })
      )
    })

    it("hands chunk errors index.html caught after boot to the prompt", async () => {
      const { initUpdateService, getUpdateState } = await freshImport()
      initUpdateService()

      window.__dittoStaleChunk?.(
        new TypeError(
          "Failed to fetch dynamically imported module: https://x/assets/a.js"
        )
      )

      expect(getUpdateState().status).toBe("outdated")
      expect(window.location.reload).not.toHaveBeenCalled()
    })

    it("tells index.html's boot guard once the app has rendered", async () => {
      const { markAppBooted } = await freshImport()
      delete window.__dittoBooted
      markAppBooted()
      expect(window.__dittoBooted).toBe(true)
    })

    it("clears a consumed offer when no waiting or newer active worker exists", async () => {
      const registration = {
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration
      const {
        initUpdateService,
        markAppBooted,
        applyUpdate,
        getUpdateState,
        updateApplying,
      } = await freshImport()
      initUpdateService()
      markAppBooted()
      swCallbacks.onRegistered?.(registration)
      swCallbacks.onNeedRefresh?.()
      expect(getUpdateState().needsRefresh).toBe(true)
      applyUpdate()
      // Same Solid instance as the freshly imported module.
      ;(await import("solid-js")).flush()
      expect(getUpdateState().needsRefresh).toBe(false)
      expect(updateApplying()).toBe(false)
      expect(window.location.reload).not.toHaveBeenCalled()
    })
  })

  // ==========================================================================
  // handleLazyLoadError edge cases
  // ==========================================================================

  describe("handleLazyLoadError edge cases", () => {
    it("should include error message in dispatched event detail", async () => {
      const { handleLazyLoadError } = await freshImport()

      handleLazyLoadError(new Error("Loading chunk 42 failed"))

      expect(window.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: expect.objectContaining({
            error: "Loading chunk 42 failed",
            outdated: true,
          }),
        })
      )
    })

    it("should handle error object with only name (ChunkLoadError)", async () => {
      const { handleLazyLoadError } = await freshImport()

      const error = { name: "ChunkLoadError" }
      const result = handleLazyLoadError(error)

      expect(result).toBe(true)
    })

    it("should not detect errors with partial matches in wrong position", async () => {
      const { handleLazyLoadError } = await freshImport()

      // "chunk" alone shouldn't match since patterns check specific phrases
      const result = handleLazyLoadError(new Error("Some chunk of data"))

      expect(result).toBe(false)
    })

    it("should handle empty error message", async () => {
      const { handleLazyLoadError } = await freshImport()

      const result = handleLazyLoadError(new Error(""))

      expect(result).toBe(false)
    })

    it("should handle error with all chunk patterns combined", async () => {
      // Verify initial freshImport works (used for baseline)
      const mod = await freshImport()
      expect(mod.handleLazyLoadError).toBeDefined()

      // Testing each pattern is individually detected
      const patterns = [
        "Loading chunk abc failed",
        "Failed to fetch dynamically imported module",
        "Importing a module script failed",
        "error loading dynamically imported module",
        "Unable to preload CSS for /assets/a.css",
      ]

      for (const pattern of patterns) {
        vi.resetModules()
        vi.doMock("virtual:pwa-register", () => ({
          registerSW: vi.fn((cb) => {
            swCallbacks = cb
            return mockUpdateSW
          }),
        }))
        vi.doMock("../../package.json", () => ({ version: "1.2.3" }))

        const mod = await import("./updateService")
        const result = mod.handleLazyLoadError(new Error(pattern))
        expect(result).toBe(true)
      }
    })
  })

  // ==========================================================================
  // State isolation between operations
  // ==========================================================================

  describe("state management", () => {
    it("should update state after handleLazyLoadError then reflect in getUpdateState", async () => {
      const { handleLazyLoadError, getUpdateState } = await freshImport()

      // Initially idle
      expect(getUpdateState().status).toBe("idle")

      // Trigger chunk error
      handleLazyLoadError(new Error("Loading chunk xyz failed"))

      // State should now be outdated
      const state = getUpdateState()
      expect(state.status).toBe("outdated")
      expect(state.needsRefresh).toBe(true)
    })

    it("should reflect onNeedRefresh in getUpdateState", async () => {
      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()

      expect(getUpdateState().status).toBe("idle")

      swCallbacks.onNeedRefresh?.()

      expect(getUpdateState().status).toBe("update-ready")
      expect(getUpdateState().needsRefresh).toBe(true)
    })

    it("should reflect onRegisterError in getUpdateState", async () => {
      const { initUpdateService, getUpdateState } = await freshImport()

      initUpdateService()
      swCallbacks.onRegisterError?.(new Error("SW failed"))

      expect(getUpdateState().status).toBe("update-error")
    })
  })
})

/**
 * Update CONSENT.
 *
 * The app shipped with `registerType: "autoUpdate"` and workbox
 * skipWaiting/clientsClaim, so vite-plugin-pwa's register client reloaded the
 * page itself the moment a new worker activated, and never called
 * `onNeedRefresh`. The consequence was twofold and both halves are covered
 * here: the app's own "A new version is available" prompt was unreachable in
 * production, and a deploy landing while someone was typing took their unsent
 * text with it.
 */
describe("updateService consent", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(globalThis, "localStorage", {
      value: createMockLocalStorage(),
      writable: true,
      configurable: true,
    })
    Object.defineProperty(globalThis, "sessionStorage", {
      value: createMockLocalStorage(),
      writable: true,
      configurable: true,
    })
    swCallbacks = {}
    delete window.__updateSW
    mockUpdateSW.mockReset()
    vi.stubEnv("DEV", false)
    vi.spyOn(window, "dispatchEvent").mockImplementation(() => true)
    Object.defineProperty(window, "location", {
      value: { reload: vi.fn(), href: "https://app.heyditto.ai/" },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("announces a waiting update instead of activating it", async () => {
    const { initUpdateService, getUpdateState, markAppBooted } =
      await freshImport()
    initUpdateService()
    // A healthy build that rendered: the boot watchdog is satisfied, so a
    // waiting update is an offer rather than a rescue.
    markAppBooted()

    swCallbacks.onNeedRefresh?.()

    // The prompt is reachable...
    expect(getUpdateState().needsRefresh).toBe(true)
    expect(getUpdateState().status).toBe("update-ready")
    // ...and NOTHING has been activated or reloaded. This is the whole fix:
    // an update becomes available, the user keeps typing.
    vi.advanceTimersByTime(60_000)
    expect(mockUpdateSW).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("keeps a deferred update waiting indefinitely", async () => {
    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onNeedRefresh?.()
    // "Later" is UI-only; the service must not reconsider on a timer, on a
    // visibility change, or on a later update check.
    document.dispatchEvent(new Event("visibilitychange"))
    window.dispatchEvent(new Event("online"))
    vi.advanceTimersByTime(30 * 60_000)
    expect(mockUpdateSW).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("activates only when the user asks", async () => {
    const { initUpdateService, applyUpdate } = await freshImport()
    initUpdateService()
    swCallbacks.onNeedRefresh?.()

    applyUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(mockUpdateSW).toHaveBeenCalledWith(true)
  })

  it("flushes composer drafts before activating an update the user approved", async () => {
    const { initUpdateService, applyUpdate, markAppBooted } =
      await freshImport()
    // Imported AFTER freshImport so this is the same module instance the
    // update service just loaded.
    const { registerDraftFlush } = await import("./draftFlushRegistry")
    const order: string[] = []
    registerDraftFlush(
      () => {
        order.push("flush")
        return Promise.resolve()
      },
      () => true
    )
    mockUpdateSW.mockImplementation(() => order.push("activate"))

    initUpdateService()
    markAppBooted()
    swCallbacks.onNeedRefresh?.()
    applyUpdate()
    await vi.advanceTimersByTimeAsync(0)

    // The local mirror already holds the text; this is what keeps the SERVER
    // copy current so the draft is on the user's other devices too.
    expect(order).toEqual(["flush", "activate"])
  })

  it("does not let a stuck draft flush block an update the user asked for", async () => {
    const { initUpdateService, applyUpdate, markAppBooted } =
      await freshImport()
    const { registerDraftFlush } = await import("./draftFlushRegistry")
    registerDraftFlush(
      () => new Promise<void>(() => {}),
      () => true
    )

    initUpdateService()
    markAppBooted()
    applyUpdate()
    await vi.advanceTimersByTimeAsync(2000)
    expect(mockUpdateSW).toHaveBeenCalledWith(true)
  })
})

/**
 * The anti-deadlock escape hatch that justified autoUpdate: a cached build
 * broken enough never to render cannot show a prompt, so nobody could press
 * it. It is preserved, but conditional on the app ACTUALLY failing to start.
 */
describe("updateService broken-build recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(globalThis, "localStorage", {
      value: createMockLocalStorage(),
      writable: true,
      configurable: true,
    })
    Object.defineProperty(globalThis, "sessionStorage", {
      value: createMockLocalStorage(),
      writable: true,
      configurable: true,
    })
    swCallbacks = {}
    delete window.__updateSW
    mockUpdateSW.mockReset()
    vi.stubEnv("DEV", false)
    vi.spyOn(window, "dispatchEvent").mockImplementation(() => true)
    Object.defineProperty(window, "location", {
      value: { reload: vi.fn(), href: "https://app.heyditto.ai/" },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("activates a waiting update when the app never renders", async () => {
    const { initUpdateService } = await freshImport()
    initUpdateService()
    swCallbacks.onNeedRefresh?.()

    // markAppBooted() is never called: the cached build did not start.
    await vi.advanceTimersByTimeAsync(16_000)
    expect(mockUpdateSW).toHaveBeenCalledWith(true)
  })

  it("leaves a healthy build alone once the app reports it rendered", async () => {
    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    swCallbacks.onNeedRefresh?.()
    markAppBooted()

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mockUpdateSW).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("does not reload when nothing is waiting to fix the failure", async () => {
    const { initUpdateService } = await freshImport()
    initUpdateService()
    // No onNeedRefresh: the build is broken in a way no update can repair, so
    // reloading would just loop on the same bundle.
    await vi.advanceTimersByTimeAsync(20_000)
    expect(mockUpdateSW).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("stops recovering after two attempts instead of looping forever", async () => {
    const { initUpdateService, recoverFromBrokenBuild } = await freshImport()
    initUpdateService()

    expect(recoverFromBrokenBuild("first")).toBe(true)
    expect(recoverFromBrokenBuild("second")).toBe(true)
    // The new build is broken too. Reloading again would be an infinite
    // stale-asset loop; the error UI is the correct destination.
    expect(recoverFromBrokenBuild("third")).toBe(false)
  })

  it("restores the recovery budget once a build renders", async () => {
    const { initUpdateService, recoverFromBrokenBuild, markAppBooted } =
      await freshImport()
    initUpdateService()

    expect(recoverFromBrokenBuild("first")).toBe(true)
    expect(recoverFromBrokenBuild("second")).toBe(true)
    markAppBooted()
    // A later, unrelated broken deploy gets its own two attempts.
    expect(recoverFromBrokenBuild("after a healthy boot")).toBe(true)
  })
})

describe("updateService silent auto-apply on safe resume", () => {
  const setVisibility = (value: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", {
      value,
      configurable: true,
    })
    document.dispatchEvent(new Event("visibilitychange"))
  }

  const makeWaitingRegistration = () => {
    const worker = Object.assign(new EventTarget(), {
      state: "installed" as ServiceWorkerState,
      postMessage: vi.fn(),
    })
    const registration = {
      waiting: worker,
      active: null,
      update: vi.fn().mockResolvedValue(undefined),
    } as unknown as ServiceWorkerRegistration
    return { worker, registration }
  }

  beforeEach(() => {
    // Detach any visibilitychange listeners left on document by earlier tests.
    window.dispatchEvent(new Event("beforeunload"))
    vi.useFakeTimers()
    Object.defineProperty(globalThis, "localStorage", {
      value: createMockLocalStorage(),
      writable: true,
      configurable: true,
    })
    Object.defineProperty(globalThis, "sessionStorage", {
      value: createMockLocalStorage(),
      writable: true,
      configurable: true,
    })
    swCallbacks = {}
    delete window.__updateSW
    mockUpdateSW.mockReset()
    vi.stubEnv("DEV", false)
    Object.defineProperty(window, "location", {
      value: { reload: vi.fn(), href: "https://app.heyditto.ai/" },
      writable: true,
      configurable: true,
    })
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    })
    document.body.innerHTML = ""
  })

  afterEach(() => {
    window.dispatchEvent(new Event("beforeunload"))
    document.body.innerHTML = ""
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    })
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("updates an idle visible page without asking the user to clear caches", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()
    vi.advanceTimersByTime(90_000)
    document.dispatchEvent(new Event("pointerdown"))
    vi.advanceTimersByTime(90_000)
    expect(worker.postMessage).not.toHaveBeenCalled()
    vi.advanceTimersByTime(30_000)
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })
    worker.state = "activated"
    worker.dispatchEvent(new Event("statechange"))
    await vi.advanceTimersByTimeAsync(0)
    expect(window.location.reload).toHaveBeenCalledTimes(1)
  })

  it("protects blurred input and activity that resumes during activation", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()
    const field = document.createElement("input")
    document.body.append(field)
    field.value = "unfinished"
    field.dispatchEvent(new Event("input", { bubbles: true }))
    vi.advanceTimersByTime(120_000)
    expect(worker.postMessage).not.toHaveBeenCalled()
    field.remove()
    const preset = document.createElement("input")
    preset.value = "preset by app"
    document.body.append(preset)
    const form = document.createElement("form")
    form.innerHTML =
      "<textarea>initial</textarea><select><option>A</option><option>B</option></select>"
    document.body.append(form)
    for (const el of form.querySelectorAll<
      HTMLTextAreaElement | HTMLSelectElement
    >("textarea,select")) {
      el.value = "B"
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.value = el instanceof HTMLTextAreaElement ? "initial" : "A"
      el.dispatchEvent(new Event("input", { bubbles: true }))
    }
    vi.advanceTimersByTime(120_000)
    expect(worker.postMessage).toHaveBeenCalledOnce()
    document.dispatchEvent(new Event("input"))
    worker.state = "activated"
    worker.dispatchEvent(new Event("statechange"))
    await vi.advanceTimersByTimeAsync(0)
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("never interrupts checkout after a long absence", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    window.location.href = "https://app.heyditto.ai/settings/usage?plan=pro"
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()
    setVisibility("hidden")
    vi.advanceTimersByTime(180_000)
    setVisibility("visible")
    expect(worker.postMessage).not.toHaveBeenCalled()
  })

  it("silently activates a waiting worker after being hidden >= 2 minutes", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const {
      initUpdateService,
      markAppBooted,
      updateApplying,
      updateApplyError,
    } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(2 * 60 * 1000)
    setVisibility("visible")

    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })
    // Silent resume never flashes the Updating Ditto or error toast.
    expect(updateApplying()).toBe(false)
    expect(updateApplyError()).toBeUndefined()
    expect(window.location.reload).not.toHaveBeenCalled()

    worker.state = "activated"
    worker.dispatchEvent(new Event("statechange"))
    await vi.advanceTimersByTimeAsync(0)
    expect(window.location.reload).toHaveBeenCalledTimes(1)
  })

  it("does not auto-apply after a short tab switch (< 2 minutes)", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(90 * 1000)
    setVisibility("visible")

    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("defers when composer drafts are still unflushed", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    const { registerDraftFlush } = await import("./draftFlushRegistry")
    registerDraftFlush(
      () => Promise.resolve(),
      () => true
    )

    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")

    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("defers when an auto-update blocker (stream, Live Mode, popover) is active", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    const { registerAutoUpdateBlocker } =
      await import("./updateAutoApplyRegistry")
    const unregister = registerAutoUpdateBlocker(() => true)

    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")
    expect(worker.postMessage).not.toHaveBeenCalled()

    // Once the blocker clears, the next safe resume applies it.
    unregister()
    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })
  })

  it("defers when an open dialog is mounted in the DOM", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    document.body.appendChild(dialog)

    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")

    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("defers when a composer textarea or input is focused", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const textarea = document.createElement("textarea")
    document.body.appendChild(textarea)
    textarea.focus()

    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")

    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it("enforces a per-version cooldown in sessionStorage to prevent reload loops", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const { initUpdateService, markAppBooted } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    // First safe resume activates and records the cooldown.
    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")
    expect(worker.postMessage).toHaveBeenCalledTimes(1)

    // Let activation time out silently; a second resume within 10 min is skipped.
    await vi.advanceTimersByTimeAsync(6_000)
    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
  })

  it("fails silently without reloading or surfacing an error toast when activation times out", async () => {
    const { worker, registration } = makeWaitingRegistration()
    const {
      initUpdateService,
      markAppBooted,
      updateApplying,
      updateApplyError,
      getUpdateState,
    } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    setVisibility("hidden")
    vi.advanceTimersByTime(3 * 60 * 1000)
    setVisibility("visible")
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" })

    await vi.advanceTimersByTimeAsync(6_000)
    expect(window.location.reload).not.toHaveBeenCalled()
    expect(updateApplying()).toBe(false)
    expect(updateApplyError()).toBeUndefined()
    expect(getUpdateState().status).toBe("update-ready")
  })

  it("resumes abandoned fetches when the waiting worker becomes redundant with no replacement", async () => {
    const outgoing = Object.assign(new EventTarget(), {
      state: "activated",
      postMessage: vi.fn(),
    })
    const incoming = Object.assign(new EventTarget(), {
      state: "installed",
      postMessage: vi.fn(),
    })
    Object.defineProperty(navigator, "serviceWorker", {
      value: { controller: outgoing },
      configurable: true,
    })
    const registration = {
      active: outgoing,
      waiting: incoming as unknown as ServiceWorker | null,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
    } as unknown as ServiceWorkerRegistration
    const {
      initUpdateService,
      markAppBooted,
      applyUpdate,
      updateApplying,
      getUpdateState,
    } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    applyUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(outgoing.postMessage).toHaveBeenCalledWith({
      type: "DITTO_ABANDON_FETCHES",
    })

    // Worker becomes redundant and no replacement worker exists.
    ;(registration as { waiting: ServiceWorker | null }).waiting = null
    incoming.state = "redundant"
    incoming.dispatchEvent(new Event("statechange"))
    await vi.advanceTimersByTimeAsync(0)

    expect(updateApplying()).toBe(false)
    expect(getUpdateState().status).toBe("idle")
    expect(outgoing.postMessage).toHaveBeenLastCalledWith({
      type: "DITTO_RESUME_FETCHES",
    })
  })

  it("prevents a timed-out consent attempt from clearing a newer retry attempt", async () => {
    const outgoing = Object.assign(new EventTarget(), {
      state: "activated",
      postMessage: vi.fn(),
    })
    const firstWorker = Object.assign(new EventTarget(), {
      state: "installed",
      postMessage: vi.fn(),
    })
    const retryWorker = Object.assign(new EventTarget(), {
      state: "installed",
      postMessage: vi.fn(),
    })
    Object.defineProperty(navigator, "serviceWorker", {
      value: { controller: outgoing },
      configurable: true,
    })
    const registration = {
      active: outgoing,
      waiting: firstWorker as unknown as ServiceWorker | null,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
    } as unknown as ServiceWorkerRegistration
    const {
      initUpdateService,
      markAppBooted,
      applyUpdate,
      updateApplying,
      updateApplyError,
      getUpdateState,
    } = await freshImport()
    initUpdateService()
    markAppBooted()
    swCallbacks.onRegistered?.(registration)
    swCallbacks.onNeedRefresh?.()

    // First attempt starts and times out after 30s while firstWorker is still pending.
    applyUpdate()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(updateApplying()).toBe(false)
    expect(updateApplyError()).toBeTruthy()

    // User clicks Retry against a fresh worker; firstWorker then goes redundant with no waiting worker.
    ;(registration as { waiting: ServiceWorker | null }).waiting =
      retryWorker as unknown as ServiceWorker
    applyUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(updateApplying()).toBe(true)

    ;(registration as { waiting: ServiceWorker | null }).waiting = null
    firstWorker.state = "redundant"
    firstWorker.dispatchEvent(new Event("statechange"))
    await vi.advanceTimersByTimeAsync(0)

    // The stale attempt must not clear the active retry's state or timeout.
    expect(updateApplying()).toBe(true)
    expect(getUpdateState().needsRefresh).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(updateApplying()).toBe(false)
    expect(updateApplyError()).toBeTruthy()
  })
})

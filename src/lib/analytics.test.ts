import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Tests for analytics.ts
//
// Since analytics.ts evaluates getAnalyticsDomain() and initPlausible() at
// module load time, we must use vi.resetModules() + dynamic import to test
// different environment modes.
// ============================================================================

/** Extract script elements with data-domain from appendChild spy calls */
function getInjectedScripts(
  spy: ReturnType<typeof vi.spyOn>
): HTMLScriptElement[] {
  const results: HTMLScriptElement[] = []
  for (const call of spy.mock.calls) {
    const el = call[0] as Node
    if (el instanceof HTMLScriptElement && el.dataset.domain) {
      results.push(el)
    }
  }
  return results
}

describe("analytics", () => {
  let appendChildSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.resetModules()
    // Clean up any plausible state from previous tests
    delete window.plausible
    // Remove any injected script tags from previous tests
    document.head
      .querySelectorAll("script[data-domain]")
      .forEach((el) => el.remove())
    // Spy on document.head.appendChild to track script injection
    appendChildSpy = vi.spyOn(document.head, "appendChild")
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    delete window.plausible
    document.head
      .querySelectorAll("script[data-domain]")
      .forEach((el) => el.remove())
  })

  // --------------------------------------------------------------------------
  // getAnalyticsDomain (tested via module behavior)
  // --------------------------------------------------------------------------

  describe("domain resolution via import.meta.env.MODE", () => {
    it("should inject script with production domain when MODE is production", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts).toHaveLength(1)
      expect(scripts[0]!.dataset.domain).toBe("assistant.heyditto.ai")
    })

    it("should inject script with staging domain when MODE is staging", async () => {
      vi.stubEnv("MODE", "staging")

      await import("./analytics")

      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts).toHaveLength(1)
      expect(scripts[0]!.dataset.domain).toBe("staging-assistant.heyditto.ai")
    })

    it("should NOT inject script when MODE is development", async () => {
      vi.stubEnv("MODE", "development")

      await import("./analytics")

      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts).toHaveLength(0)
    })

    it("should NOT inject script for unknown MODE values", async () => {
      vi.stubEnv("MODE", "test")

      await import("./analytics")

      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts).toHaveLength(0)
    })
  })

  // --------------------------------------------------------------------------
  // initPlausible - script injection
  // --------------------------------------------------------------------------

  describe("initPlausible script injection", () => {
    it("should inject a script element with defer attribute", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts[0]!.defer).toBe(true)
    })

    it("should set correct Plausible script src", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts[0]!.src).toBe(
        "https://plausible.io/js/script.pageview-props.js"
      )
    })

    it("should append script to document.head", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      expect(appendChildSpy).toHaveBeenCalled()
      const scripts = getInjectedScripts(appendChildSpy)
      expect(scripts.length).toBeGreaterThanOrEqual(1)
    })
  })

  // --------------------------------------------------------------------------
  // initPlausible - queue function setup
  // --------------------------------------------------------------------------

  describe("initPlausible queue setup", () => {
    it("should set window.plausible as a function in production", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      expect(typeof window.plausible).toBe("function")
    })

    it("should set window.plausible as a function in staging", async () => {
      vi.stubEnv("MODE", "staging")

      await import("./analytics")

      expect(typeof window.plausible).toBe("function")
    })

    it("should NOT set window.plausible in development", async () => {
      vi.stubEnv("MODE", "development")

      await import("./analytics")

      expect(window.plausible).toBeUndefined()
    })

    it("should preserve existing window.plausible if already defined", async () => {
      vi.stubEnv("MODE", "production")
      const existingFn = vi.fn() as any
      window.plausible = existingFn

      await import("./analytics")

      expect(window.plausible).toBe(existingFn)
    })

    it("should queue events via the fallback function", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      // Call the queue function directly
      window.plausible!("test-event", { props: { key: "value" } })

      expect(window.plausible!.q).toBeDefined()
      expect(window.plausible!.q).toHaveLength(1)
      expect(window.plausible!.q![0]).toEqual([
        "test-event",
        { props: { key: "value" } },
      ])
    })

    it("should accumulate multiple queued events", async () => {
      vi.stubEnv("MODE", "production")

      await import("./analytics")

      window.plausible!("event1")
      window.plausible!("event2", { props: { a: 1 } })
      window.plausible!("event3")

      expect(window.plausible!.q).toHaveLength(3)
    })
  })

  // --------------------------------------------------------------------------
  // track() function
  // --------------------------------------------------------------------------

  describe("track", () => {
    it("should call window.plausible with event name and props in production", async () => {
      vi.stubEnv("MODE", "production")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("button_click", { button: "submit" })

      expect(mockPlausible).toHaveBeenCalledWith("button_click", {
        props: { button: "submit" },
      })
    })

    it("should call window.plausible with event name only (no props)", async () => {
      vi.stubEnv("MODE", "production")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("page_view")

      expect(mockPlausible).toHaveBeenCalledWith("page_view", {
        props: undefined,
      })
    })

    it("should pass props with string values", async () => {
      vi.stubEnv("MODE", "production")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("signup", { method: "google", source: "header" })

      expect(mockPlausible).toHaveBeenCalledWith("signup", {
        props: { method: "google", source: "header" },
      })
    })

    it("should pass props with number values", async () => {
      vi.stubEnv("MODE", "production")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("purchase", { amount: 99, quantity: 3 })

      expect(mockPlausible).toHaveBeenCalledWith("purchase", {
        props: { amount: 99, quantity: 3 },
      })
    })

    it("should pass props with boolean values", async () => {
      vi.stubEnv("MODE", "production")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("feature_toggle", { enabled: true, premium: false })

      expect(mockPlausible).toHaveBeenCalledWith("feature_toggle", {
        props: { enabled: true, premium: false },
      })
    })

    it("should be a no-op when MODE is development", async () => {
      vi.stubEnv("MODE", "development")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("should_not_fire")

      expect(mockPlausible).not.toHaveBeenCalled()
    })

    it("should be a no-op when window.plausible is not defined", async () => {
      vi.stubEnv("MODE", "production")
      // Don't set window.plausible - but initPlausible will set it.
      // We need to delete it after import.
      const { track } = await import("./analytics")
      delete window.plausible

      // Should not throw
      expect(() => track("test_event")).not.toThrow()
    })

    it("should call window.plausible exactly once per track call", async () => {
      vi.stubEnv("MODE", "production")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("event1")
      track("event2")
      track("event3")

      expect(mockPlausible).toHaveBeenCalledTimes(3)
    })
  })

  // --------------------------------------------------------------------------
  // track() with staging mode
  // --------------------------------------------------------------------------

  describe("track in staging mode", () => {
    it("should call window.plausible in staging mode", async () => {
      vi.stubEnv("MODE", "staging")
      const mockPlausible = vi.fn() as any
      window.plausible = mockPlausible

      const { track } = await import("./analytics")

      track("staging_event", { env: "staging" })

      expect(mockPlausible).toHaveBeenCalledWith("staging_event", {
        props: { env: "staging" },
      })
    })
  })
})

describe("track resilience", () => {
  beforeEach(() => {
    vi.resetModules()
    delete window.plausible
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.plausible
  })

  /**
   * track() is called from inside error-boundary fallbacks, including the
   * app-root one. A throw from the third-party `window.plausible` there would
   * escape the outermost boundary — a white screen caused by the very
   * telemetry meant to make white screens visible. A dropped event is always
   * the better trade.
   */
  it("never throws when the analytics script does", async () => {
    vi.stubEnv("MODE", "production")
    const { track } = await import("./analytics")
    window.plausible = (() => {
      throw new Error("plausible blew up")
    }) as unknown as typeof window.plausible

    expect(() => track("error", { component: "AppRoot" })).not.toThrow()
  })
})

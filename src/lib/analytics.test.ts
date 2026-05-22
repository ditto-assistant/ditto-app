import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Tests for analytics.ts
//
// The module initializes the Datadog RUM SDK at import time based on
// import.meta.env.MODE and the VITE_DATADOG_* env vars, so each test resets
// modules and re-imports under stubbed env values.
// ============================================================================

const datadogRumMock = vi.hoisted(() => ({
  init: vi.fn(),
  addAction: vi.fn(),
}))

vi.mock("@datadog/browser-rum", () => ({
  datadogRum: datadogRumMock,
}))

describe("analytics", () => {
  beforeEach(() => {
    vi.resetModules()
    datadogRumMock.init.mockReset()
    datadogRumMock.addAction.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  // --------------------------------------------------------------------------
  // SDK initialization by mode
  // --------------------------------------------------------------------------

  describe("Datadog RUM initialization", () => {
    it("initializes with env=production when MODE is production", async () => {
      vi.stubEnv("MODE", "production")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      await import("./analytics")

      expect(datadogRumMock.init).toHaveBeenCalledTimes(1)
      const config = datadogRumMock.init.mock.calls[0]![0]
      expect(config).toMatchObject({
        applicationId: "app-123",
        clientToken: "tok-abc",
        site: "us5.datadoghq.com",
        service: "ditto-web",
        env: "production",
      })
    })

    it("initializes with env=staging when MODE is staging", async () => {
      vi.stubEnv("MODE", "staging")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-456")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-def")

      await import("./analytics")

      expect(datadogRumMock.init).toHaveBeenCalledTimes(1)
      expect(datadogRumMock.init.mock.calls[0]![0]).toMatchObject({
        applicationId: "app-456",
        clientToken: "tok-def",
        env: "staging",
      })
    })

    it("does NOT initialize when MODE is development", async () => {
      vi.stubEnv("MODE", "development")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      await import("./analytics")

      expect(datadogRumMock.init).not.toHaveBeenCalled()
    })

    it("does NOT initialize for unknown MODE values", async () => {
      vi.stubEnv("MODE", "test")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      await import("./analytics")

      expect(datadogRumMock.init).not.toHaveBeenCalled()
    })

    it("does NOT initialize when VITE_DATADOG_APPLICATION_ID is missing", async () => {
      vi.stubEnv("MODE", "production")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      await import("./analytics")

      expect(datadogRumMock.init).not.toHaveBeenCalled()
    })

    it("does NOT initialize when VITE_DATADOG_CLIENT_TOKEN is missing", async () => {
      vi.stubEnv("MODE", "staging")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "")

      await import("./analytics")

      expect(datadogRumMock.init).not.toHaveBeenCalled()
    })
  })

  // --------------------------------------------------------------------------
  // track()
  // --------------------------------------------------------------------------

  describe("track", () => {
    it("forwards event name and props to datadogRum.addAction", async () => {
      vi.stubEnv("MODE", "production")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      const { track } = await import("./analytics")

      track("button_click", { button: "submit" })

      expect(datadogRumMock.addAction).toHaveBeenCalledWith("button_click", {
        button: "submit",
      })
    })

    it("forwards event name only (no props)", async () => {
      vi.stubEnv("MODE", "production")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      const { track } = await import("./analytics")

      track("page_view")

      expect(datadogRumMock.addAction).toHaveBeenCalledWith(
        "page_view",
        undefined
      )
    })

    it("is a no-op when MODE is development", async () => {
      vi.stubEnv("MODE", "development")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      const { track } = await import("./analytics")

      track("should_not_fire")

      expect(datadogRumMock.addAction).not.toHaveBeenCalled()
    })

    it("is a no-op when credentials are missing", async () => {
      vi.stubEnv("MODE", "production")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "")

      const { track } = await import("./analytics")

      track("should_not_fire")

      expect(datadogRumMock.addAction).not.toHaveBeenCalled()
    })

    it("calls addAction exactly once per track call", async () => {
      vi.stubEnv("MODE", "staging")
      vi.stubEnv("VITE_DATADOG_APPLICATION_ID", "app-123")
      vi.stubEnv("VITE_DATADOG_CLIENT_TOKEN", "tok-abc")

      const { track } = await import("./analytics")

      track("event1")
      track("event2")
      track("event3")

      expect(datadogRumMock.addAction).toHaveBeenCalledTimes(3)
    })
  })
})

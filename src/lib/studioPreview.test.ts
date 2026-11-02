import { afterEach, describe, expect, it, vi } from "vitest"

describe("Studio internal preview gate", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it.each([
    ["", false],
    ["true", true],
  ])(
    "maps the app route and navigation with flag %j",
    async (flag, enabled) => {
      vi.stubEnv("VITE_STUDIO_INTERNAL_PREVIEW", flag)
      vi.resetModules()
      const { parsePathToView, buildViewPath } = await import("./viewRoutes")
      const { PRIMARY_DESTINATIONS } = await import("./shell")

      expect(parsePathToView("/studio").surface).toBe(
        enabled ? "studio" : "new-chat"
      )
      expect(
        buildViewPath({
          surface: "studio",
          threadId: null,
          settingsTab: "general",
          memoriesTab: "map",
        })
      ).toBe(enabled ? "/studio" : "/")
      expect(PRIMARY_DESTINATIONS.some((item) => item.id === "studio")).toBe(
        enabled
      )
    }
  )
})

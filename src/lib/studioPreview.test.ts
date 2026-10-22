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
      const { V2_PRIMARY_DESTINATIONS } = await import("./v2Shell")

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
      expect(V2_PRIMARY_DESTINATIONS.some((item) => item.id === "studio")).toBe(
        enabled
      )
    }
  )
})

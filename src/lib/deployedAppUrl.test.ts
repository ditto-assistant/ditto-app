import { afterEach, describe, expect, it, vi } from "vitest"

const openDeployedApp = vi.fn()
vi.mock("@/api/deployedApps", () => ({
  openDeployedApp: (service: string) => openDeployedApp(service),
}))

const {
  deployedAppServiceName,
  openDeployedAppInNewTab,
  resolveDeployedAppUrl,
} = await import("./deployedAppUrl")

const RUN_APP = "https://ditto-app-0123456789ab-uc.a.run.app"
const SESSION =
  "https://api.heyditto.ai/api/v2/apps/ditto-app-0123456789ab/~s." +
  "a".repeat(64) +
  "/"

afterEach(() => {
  openDeployedApp.mockReset()
  vi.restoreAllMocks()
})

describe("deployedAppServiceName", () => {
  it.each([
    [RUN_APP, "ditto-app-0123456789ab"],
    [
      "https://api.heyditto.ai/api/v2/apps/ditto-app-abcdefabcdef/",
      "ditto-app-abcdefabcdef",
    ],
    ["https://ditto-app-short.a.run.app", undefined],
    ["https://example.com", undefined],
    [undefined, undefined],
  ])("%s -> %s", (url, want) => {
    expect(deployedAppServiceName(url)).toBe(want)
  })
})

describe("resolveDeployedAppUrl", () => {
  it("opens a space app through its session", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
    expect(openDeployedApp).toHaveBeenCalledWith("ditto-app-0123456789ab")
  })

  it("keeps a public app's own URL", async () => {
    openDeployedApp.mockResolvedValue({
      url: "https://api.heyditto.ai/api/v2/apps/ditto-app-0123456789ab/",
      access: "public",
    })
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
  })

  it("falls back to the stored URL when no session can be opened", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    openDeployedApp.mockRejectedValue(new Error("403"))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
  })

  it("does not call the backend for a URL that is not a deployed app", async () => {
    await expect(resolveDeployedAppUrl("https://example.com/x")).resolves.toBe(
      "https://example.com/x"
    )
    expect(openDeployedApp).not.toHaveBeenCalled()
  })
})

describe("openDeployedAppInNewTab", () => {
  it("opens the tab inside the click, then points it at the session", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    const tab = { opener: {} as unknown, location: { href: "about:blank" } }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(tab as unknown as Window)
    const pending = openDeployedAppInNewTab(RUN_APP)
    // Synchronous: opened before the session request resolved.
    expect(open).toHaveBeenCalledWith("about:blank", "_blank")
    await pending
    expect(tab.location.href).toBe(SESSION)
    expect(tab.opener).toBeNull()
  })
})

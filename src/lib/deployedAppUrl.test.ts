import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const openDeployedApp = vi.fn()
vi.mock("@/api/deployedApps", () => ({
  openDeployedApp: (service: string) => openDeployedApp(service),
}))
const toastError = vi.fn()
vi.mock("sonner-solid", () => ({
  toast: { error: (m: string) => toastError(m) },
}))
const t = ((text: string) => text) as unknown as Parameters<
  typeof import("./deployedAppUrl").openDeployedAppInNewTab
>[1]

const {
  deployedAppServiceName,
  openDeployedAppInNewTab,
  resolveDeployedAppUrl,
  SESSION_REFRESH_LEAD_MS,
  watchDeployedAppUrl,
} = await import("./deployedAppUrl")

const RUN_APP = "https://ditto-app-0123456789ab-uc.a.run.app"
const SESSION =
  "https://api.heyditto.ai/api/v2/apps/ditto-app-0123456789ab/~s." +
  "a".repeat(64) +
  "/"

afterEach(() => {
  openDeployedApp.mockReset()
  toastError.mockReset()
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

  it("falls back to the stored URL when the session service fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    openDeployedApp.mockRejectedValue(new DittoHTTPError(500, "boom"))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
  })

  it("does not send a signed-out caller to a refusing URL", async () => {
    openDeployedApp.mockRejectedValue(new DittoHTTPError(401, "sign in"))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBeNull()
  })

  it("reports an app the caller may not open instead of its refusing URL", async () => {
    openDeployedApp.mockRejectedValue(new DittoHTTPError(404, "app not found"))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBeNull()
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
    const pending = openDeployedAppInNewTab(RUN_APP, t)
    // Synchronous: opened before the session request resolved.
    expect(open).toHaveBeenCalledWith("about:blank", "_blank")
    await pending
    expect(tab.location.href).toBe(SESSION)
    expect(tab.opener).toBeNull()
  })

  it("closes the tab and says why when the app is private to another space", async () => {
    openDeployedApp.mockRejectedValue(new DittoHTTPError(404, "app not found"))
    const tab = { close: vi.fn(), location: { href: "about:blank" } }
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window)
    await openDeployedAppInNewTab(RUN_APP, t)
    expect(tab.close).toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith("This app is private to its Space.")
  })

  it("asks for pop-ups instead of opening outside the click", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    await openDeployedAppInNewTab(RUN_APP, t)
    expect(open).toHaveBeenCalledTimes(1)
    expect(openDeployedApp).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith(
      "Allow pop-ups for Ditto to open the app in a new tab."
    )
  })
})

describe("watchDeployedAppUrl", () => {
  afterEach(() => vi.useRealTimers())

  it("renews a space session before it expires, and stops on request", async () => {
    vi.useFakeTimers()
    const hour = 3_600_000
    const second = SESSION.replace("a".repeat(64), "b".repeat(64))
    openDeployedApp
      .mockResolvedValueOnce({
        url: SESSION,
        access: "space",
        expiresAt: new Date(Date.now() + hour).toISOString(),
      })
      .mockResolvedValueOnce({
        url: second,
        access: "space",
        expiresAt: new Date(Date.now() + 2 * hour).toISOString(),
      })
    const urls: (string | null)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await vi.advanceTimersByTimeAsync(0)
    expect(urls).toEqual([SESSION])
    await vi.advanceTimersByTimeAsync(hour - SESSION_REFRESH_LEAD_MS - 1000)
    expect(urls).toEqual([SESSION])
    await vi.advanceTimersByTimeAsync(2000)
    expect(urls).toEqual([SESSION, second])
    stop()
    await vi.advanceTimersByTimeAsync(5 * hour)
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
  })

  it("does not poll for a public app", async () => {
    vi.useFakeTimers()
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    const urls: (string | null)[] = []
    watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await vi.advanceTimersByTimeAsync(24 * 3_600_000)
    expect(urls).toEqual([RUN_APP])
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
  })

  it("delivers nothing after it is stopped", async () => {
    let release: (v: unknown) => void = () => {}
    openDeployedApp.mockReturnValue(new Promise((r) => (release = r)))
    const onUrl = vi.fn()
    const stop = watchDeployedAppUrl(RUN_APP, onUrl)
    stop()
    release({ url: SESSION, access: "space" })
    await new Promise((r) => setTimeout(r, 0))
    expect(onUrl).not.toHaveBeenCalled()
  })
})

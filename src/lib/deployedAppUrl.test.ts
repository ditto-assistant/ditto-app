import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const openDeployedApp = vi.fn()
vi.mock("@/api/deployedApps", () => ({
  openDeployedApp: (service: string) => openDeployedApp(service),
}))
// A member of another space, as the backend words it.
const notMember = () =>
  new DittoHTTPError(404, "app not found", {
    payload: { code: "deployed_app_not_found" },
  })
const platform = vi.hoisted(() => ({ desktop: false, native: false }))
vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isDesktopApp: () => platform.desktop,
  isNativePlatform: () => platform.native,
}))
const openOnDesktop = vi.fn()
vi.mock("@/lib/desktop", () => ({
  openURLForCurrentPlatform: (url: string) => openOnDesktop(url),
}))
const openOnNative = vi.fn()
vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: (options: { url: string }) => openOnNative(options),
  },
}))
const notifyError = vi.fn()
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => notifyError(...args),
}))
const toastError = vi.fn()
const toastInfo = vi.fn()
const toastSuccess = vi.fn()
vi.mock("@/lib/toast", () => ({
  toast: {
    error: (m: string) => toastError(m),
    info: (m: string) => toastInfo(m),
    success: (m: string) => toastSuccess(m),
  },
}))
type TestUser = { uid: string } | null
// The Auth instance selected in Ditto (src/lib/firebase.ts). An in-app
// account switch replaces the instance; Firebase's default app is never read.
const auth = vi.hoisted(() => ({
  uid: "member-a" as string | null,
  listeners: new Set<(user: TestUser) => void>(),
  activeListeners: new Set<(next: unknown) => void>(),
}))
function activeAuth() {
  const listeners = auth.listeners
  return {
    currentUser: auth.uid ? { uid: auth.uid } : null,
    onAuthStateChanged: (cb: (user: TestUser) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
}
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => activeAuth(),
  onActiveAuthChanged: (cb: (next: unknown) => void) => {
    auth.activeListeners.add(cb)
    return () => auth.activeListeners.delete(cb)
  },
}))
/** Signs in as uid (null: signs out) within the active Auth instance. */
function switchAccount(uid: string | null) {
  auth.uid = uid
  for (const cb of [...auth.listeners]) cb(uid ? { uid } : null)
}
/**
 * Selects another account in Ditto: a new active Auth instance. Returns the
 * previous instance's listeners.
 */
function selectAccount(uid: string | null) {
  const previous = auth.listeners
  auth.uid = uid
  auth.listeners = new Set()
  for (const cb of [...auth.activeListeners]) cb(activeAuth())
  return previous
}
const copyText = vi.fn()
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: (...args: unknown[]) => copyText(...args),
}))
const t = ((text: string) => text) as unknown as Parameters<
  typeof import("./deployedAppUrl").openDeployedAppInNewTab
>[1]

const {
  deployedAppServiceName,
  copyDeployedAppLink,
  copyPublishedAppLink,
  forgetAllDeployedApps,
  forgetDeployedApp,
  openDeployedAppInNewTab,
  resolveDeployedAppUrl,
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
  toastInfo.mockReset()
  toastSuccess.mockReset()
  copyText.mockReset()
  openOnDesktop.mockReset()
  openOnNative.mockReset()
  notifyError.mockReset()
  platform.desktop = false
  platform.native = false
  forgetAllDeployedApps()
  auth.uid = "member-a"
  auth.listeners = new Set()
  auth.activeListeners.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("deployedAppServiceName", () => {
  it.each([
    [RUN_APP, "ditto-app-0123456789ab"],
    [
      "https://ditto-app-abcdefabcdef-1234.us-central1.run.app/deals?x=1",
      "ditto-app-abcdefabcdef",
    ],
    // File metadata is editable: naming an app in another site's address
    // must not pass for that app.
    ["https://example.com/ditto-app-0123456789ab", undefined],
    ["https://ditto-app-0123456789ab.example.com", undefined],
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

  it("opens the stored URL while signed out, without asking the backend", async () => {
    // A public app must open for a visitor; a space app's own URL refuses one.
    auth.uid = null
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    expect(openDeployedApp).not.toHaveBeenCalled()
  })

  it("treats an expired sign-in (401) as unknown, not as refused", async () => {
    openDeployedApp.mockRejectedValue(new DittoHTTPError(401, "sign in"))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    // Not cached: the next lookup asks again.
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
  })

  it("reports an app the caller may not open instead of its refusing URL", async () => {
    openDeployedApp.mockRejectedValue(notMember())
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBeNull()
  })

  it("keeps public apps opening on a backend without the open route", async () => {
    openDeployedApp.mockRejectedValue(
      new DittoHTTPError(404, "404 page not found")
    )
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    // Settled: a preview does not wait on the missing route at every mount.
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
  })

  it("keeps public apps opening while app access is switched off", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    openDeployedApp.mockRejectedValue(
      new DittoHTTPError(503, "off", {
        payload: { code: "deployed_apps_unavailable" },
      })
    )
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
  })

  it.each(["javascript:alert(1)", "data:text/html,x", "/relative", ""])(
    "never uses %s as a session address",
    async (url) => {
      vi.spyOn(console, "warn").mockImplementation(() => {})
      openDeployedApp.mockResolvedValue({ url, access: "space" })
      await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    }
  )

  it("does not call the backend for a URL that is not a deployed app", async () => {
    await expect(resolveDeployedAppUrl("https://example.com/x")).resolves.toBe(
      "https://example.com/x"
    )
    expect(openDeployedApp).not.toHaveBeenCalled()
  })
})

describe("openDeployedAppInNewTab", () => {
  const blankTab = () => ({
    opener: {} as unknown,
    closed: false,
    close: vi.fn(),
    location: { replace: vi.fn() },
  })

  it("opens the tab inside the click, then points it at the session", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    const tab = blankTab()
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(tab as unknown as Window)
    const pending = openDeployedAppInNewTab(RUN_APP, t)
    // Synchronous: opened before the session request resolved, and already
    // without a handle on Ditto while the lookup is in flight.
    expect(open).toHaveBeenCalledWith("about:blank", "_blank")
    expect(tab.opener).toBeNull()
    await pending
    // Replaced: the blank page is not left behind in the tab's history.
    expect(tab.location.replace).toHaveBeenCalledWith(SESSION)
    expect(tab.opener).toBeNull()
  })

  it("closes the tab and says why when the app is private to another space", async () => {
    openDeployedApp.mockRejectedValue(notMember())
    const tab = blankTab()
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window)
    await openDeployedAppInNewTab(RUN_APP, t)
    expect(tab.close).toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith("This app is private to its Space.")
  })

  it("still navigates the tab when a shared lookup rejects", async () => {
    const tab = blankTab()
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window)
    // The preview started the lookup; this click joins it.
    let fail: (e: unknown) => void = () => {}
    openDeployedApp.mockReturnValue(new Promise((_, reject) => (fail = reject)))
    const first = resolveDeployedAppUrl(RUN_APP)
    const pending = openDeployedAppInNewTab(RUN_APP, t)
    fail(new Error("network"))
    await first
    await pending
    expect(tab.location.replace).toHaveBeenCalledWith(RUN_APP)
  })

  it("leaves a tab the person closed during the lookup alone", async () => {
    let release: (v: unknown) => void = () => {}
    openDeployedApp.mockReturnValue(new Promise((r) => (release = r)))
    const tab = blankTab()
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window)
    const pending = openDeployedAppInNewTab(RUN_APP, t)
    tab.closed = true
    release({ url: SESSION, access: "space" })
    await expect(pending).resolves.toBeUndefined()
    expect(tab.location.replace).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  })

  it.each([
    ["desktop", openOnDesktop, SESSION],
    ["native", openOnNative, { url: SESSION }],
  ] as const)(
    "hands the address to the system browser in the %s app",
    async (kind, opener, want) => {
      platform[kind] = true
      openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
      const open = vi.spyOn(window, "open")
      await openDeployedAppInNewTab(RUN_APP, t)
      expect(opener).toHaveBeenCalledWith(want)
      expect(open).not.toHaveBeenCalled()
    }
  )

  it("reports a system browser that would not open", async () => {
    platform.desktop = true
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    openOnDesktop.mockRejectedValue(new Error("no browser"))
    await openDeployedAppInNewTab(RUN_APP, t)
    expect(notifyError).toHaveBeenCalledOnce()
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

describe("cached addresses", () => {
  const space = (hours: number) => ({
    url: SESSION,
    access: "space",
    expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
  })

  it("reuses a space session instead of minting one per mount", async () => {
    openDeployedApp.mockResolvedValue(space(12))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
  })

  it("shares one lookup between mounts in flight", async () => {
    openDeployedApp.mockResolvedValue(space(12))
    await Promise.all([
      resolveDeployedAppUrl(RUN_APP),
      resolveDeployedAppUrl(RUN_APP),
    ])
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
  })

  it("asks again once the session nears expiry, or when access changes", async () => {
    openDeployedApp.mockResolvedValue(space(0.25))
    await resolveDeployedAppUrl(RUN_APP)
    await resolveDeployedAppUrl(RUN_APP)
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
    openDeployedApp.mockResolvedValue(space(12))
    await resolveDeployedAppUrl(RUN_APP)
    forgetDeployedApp("ditto-app-0123456789ab")
    await resolveDeployedAppUrl(RUN_APP)
    expect(openDeployedApp).toHaveBeenCalledTimes(4)
  })

  it("never hands one account another account's session", async () => {
    openDeployedApp.mockResolvedValue(space(12))
    await resolveDeployedAppUrl(RUN_APP)
    // An in-app account switch: the next account must open its own.
    auth.uid = "member-b"
    openDeployedApp.mockRejectedValue(notMember())
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBeNull()
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
    // Switching back reuses the first account's own session.
    auth.uid = "member-a"
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
  })

  it("caches nothing while signed out", async () => {
    openDeployedApp.mockResolvedValue(space(12))
    await resolveDeployedAppUrl(RUN_APP)
    auth.uid = null
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    // Signed in again: the member's cached session, nothing from signed out.
    auth.uid = "member-a"
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
  })

  it("shares a lookup that takes longer than a minute", async () => {
    vi.useFakeTimers()
    let release: (value: unknown) => void = () => {}
    openDeployedApp.mockReturnValue(new Promise((r) => (release = r)))
    const first = resolveDeployedAppUrl(RUN_APP)
    vi.advanceTimersByTime(61_000)
    const second = resolveDeployedAppUrl(RUN_APP)
    release(space(12))
    await expect(first).resolves.toBe(SESSION)
    await expect(second).resolves.toBe(SESSION)
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
  })

  it("rechecks a public app after a minute", async () => {
    vi.useFakeTimers()
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    await resolveDeployedAppUrl(RUN_APP)
    await resolveDeployedAppUrl(RUN_APP)
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(61_000)
    await resolveDeployedAppUrl(RUN_APP)
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
  })

  it("does not cache a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    openDeployedApp.mockRejectedValueOnce(new DittoHTTPError(500, "boom"))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(RUN_APP)
    openDeployedApp.mockResolvedValue(space(12))
    await expect(resolveDeployedAppUrl(RUN_APP)).resolves.toBe(SESSION)
  })
})

describe("watchDeployedAppUrl", () => {
  it("delivers the address once and never reloads it", async () => {
    vi.useFakeTimers()
    openDeployedApp.mockResolvedValue({
      url: SESSION,
      access: "space",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    })
    const urls: (string | null | undefined)[] = []
    watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await vi.advanceTimersByTimeAsync(24 * 3_600_000)
    expect(urls).toEqual([SESSION])
  })

  it("resolves again when the app's access changes", async () => {
    openDeployedApp.mockResolvedValue({
      url: SESSION,
      access: "space",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    })
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await new Promise((r) => setTimeout(r, 0))
    // Made public: the session URL would hand the app its token.
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    forgetDeployedApp("ditto-app-0123456789ab")
    await new Promise((r) => setTimeout(r, 0))
    // Another app's change is not this preview's business.
    forgetDeployedApp("ditto-app-ffffffffffff")
    await new Promise((r) => setTimeout(r, 0))
    stop()
    forgetDeployedApp("ditto-app-0123456789ab")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION, RUN_APP])
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
  })

  it("clears a mounted session at once when the account changes", async () => {
    openDeployedApp.mockResolvedValue({
      url: SESSION,
      access: "space",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    })
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await new Promise((r) => setTimeout(r, 0))
    // Firebase reports the same account again (token refresh): nothing moves.
    switchAccount("member-a")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION])
    // Another account that is not a member: member-a's session goes first.
    openDeployedApp.mockRejectedValue(notMember())
    switchAccount("member-b")
    expect(urls).toEqual([SESSION, undefined])
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION, undefined, null])
    expect(openDeployedApp).toHaveBeenCalledTimes(2)
    stop()
    expect(auth.listeners.size).toBe(0)
  })

  it("clears a mounted session when another account is selected in Ditto", async () => {
    openDeployedApp.mockResolvedValue({
      url: SESSION,
      access: "space",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    })
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await new Promise((r) => setTimeout(r, 0))
    // member-b is not a member: member-a's session goes at once.
    openDeployedApp.mockRejectedValue(notMember())
    const previous = selectAccount("member-b")
    expect(urls).toEqual([SESSION, undefined])
    // Only the selected instance is watched from now on.
    expect(previous.size).toBe(0)
    // Its observer reports the user (Firebase calls it once the state is known).
    switchAccount("member-b")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION, undefined, null])
    // member-b signing out inside the selected instance is still seen.
    switchAccount(null)
    expect(urls).toEqual([SESSION, undefined, null, undefined])
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION, undefined, null, undefined, RUN_APP])
    stop()
    expect(auth.listeners.size).toBe(0)
    expect(auth.activeListeners.size).toBe(0)
  })

  it("waits for a selected account to restore before resolving", async () => {
    openDeployedApp.mockResolvedValue({
      url: SESSION,
      access: "space",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    })
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await new Promise((r) => setTimeout(r, 0))
    // member-b's persisted session is still being restored: no current user.
    selectAccount(null)
    await new Promise((r) => setTimeout(r, 0))
    // Cleared, but not resolved as though signed out (the refusing URL).
    expect(urls).toEqual([SESSION, undefined])
    expect(openDeployedApp).toHaveBeenCalledTimes(1)
    const sessionB = SESSION.replace("~s.a", "~s.b")
    openDeployedApp.mockResolvedValue({ url: sessionB, access: "space" })
    switchAccount("member-b")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION, undefined, sessionB])
    stop()
  })

  it("does not let an access change resolve while the account is restoring", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await new Promise((r) => setTimeout(r, 0))
    // After a switch to an account that is still restoring...
    selectAccount(null)
    forgetDeployedApp("ditto-app-0123456789ab")
    await new Promise((r) => setTimeout(r, 0))
    // ...the access change does not load the stored (refusing) URL.
    expect(urls).toEqual([SESSION, undefined])
    switchAccount("member-b")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION, undefined, SESSION])
    stop()

    // The same on first load, before Firebase restores the persisted user.
    urls.length = 0
    auth.uid = null
    const stop2 = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    forgetDeployedApp("ditto-app-0123456789ab")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([])
    stop2()
  })

  it("waits for the persisted user to restore on first load", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    // Firebase has not restored member-a yet: no current user.
    auth.uid = null
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    await new Promise((r) => setTimeout(r, 0))
    // Not resolved as though signed out (the space app's refusing URL).
    expect(urls).toEqual([])
    switchAccount("member-a")
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([SESSION])
    stop()
  })

  it("resolves a visitor who really is signed out", async () => {
    auth.uid = null
    const urls: (string | null | undefined)[] = []
    const stop = watchDeployedAppUrl(RUN_APP, (url) => urls.push(url))
    // Firebase reports the restored state: nobody.
    switchAccount(null)
    await new Promise((r) => setTimeout(r, 0))
    expect(urls).toEqual([RUN_APP])
    expect(openDeployedApp).not.toHaveBeenCalled()
    stop()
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

describe("copyDeployedAppLink", () => {
  it("copies a public app's link", async () => {
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    copyText.mockResolvedValue(true)
    await copyDeployedAppLink(RUN_APP, t)
    expect(copyText).toHaveBeenCalledWith(RUN_APP)
    expect(toastSuccess).toHaveBeenCalled()
  })

  it("says so when the clipboard refuses", async () => {
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    copyText.mockResolvedValue(false)
    await copyDeployedAppLink(RUN_APP, t)
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalled()
  })

  it("copies with a caveat when the access cannot be learned", async () => {
    // Signed out: a public app's link must stay copyable, but it may be a
    // space app whose own URL refuses visitors.
    auth.uid = null
    copyText.mockResolvedValue(true)
    await copyDeployedAppLink(RUN_APP, t)
    expect(copyText).toHaveBeenCalledWith(RUN_APP)
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(toastInfo).toHaveBeenCalledWith(
      expect.stringContaining("private to its Space")
    )
  })

  it("copies inside the click, before the access lookup answers", () => {
    // Safari refuses a clipboard write that follows a request.
    openDeployedApp.mockReturnValue(new Promise(() => {}))
    copyText.mockResolvedValue(true)
    void copyDeployedAppLink(RUN_APP, t)
    expect(copyText).toHaveBeenCalledWith(RUN_APP)
  })

  it("never copies a member's session, and says the link will not open", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    copyText.mockResolvedValue(true)
    await copyDeployedAppLink(RUN_APP, t)
    expect(copyText.mock.calls).toEqual([[RUN_APP]])
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(toastInfo).toHaveBeenCalledWith(
      expect.stringContaining("private to its Space")
    )
  })
})

describe("copyPublishedAppLink", () => {
  it("copies a public app's link without taking the focus", async () => {
    openDeployedApp.mockResolvedValue({ url: "x", access: "public" })
    copyText.mockResolvedValue(true)
    expect(await copyPublishedAppLink(RUN_APP)).toBe(true)
    expect(copyText).toHaveBeenCalledWith(RUN_APP, { unprompted: true })
  })

  it("leaves the clipboard alone for an app its link can't open", async () => {
    openDeployedApp.mockResolvedValue({ url: SESSION, access: "space" })
    expect(await copyPublishedAppLink(RUN_APP)).toBe(false)
    expect(copyText).not.toHaveBeenCalled()
  })
})

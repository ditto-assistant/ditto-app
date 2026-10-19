import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useConnectNativeApp } from "./useNativeApps"
const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  user: () => ({ uid: "owner" }),
  toast: vi.fn(),
}))
vi.mock("@/api/nativeApps", () => ({
  connectNativeApp: mocks.connect,
  listNativeApps: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.example.com",
}))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toast } }))
describe("native app OAuth boundary", () => {
  let client: QueryClient
  let popup: {
    location: { href: string }
    closed: boolean
    close: ReturnType<typeof vi.fn>
  }
  beforeEach(() => {
    client = new QueryClient()
    popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window)
    mocks.connect.mockReset()
    mocks.toast.mockReset()
    mocks.user = () => ({ uid: "owner" })
  })
  afterEach(() => {
    cleanup()
    client.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  const mount = () => {
    let hook!: ReturnType<typeof useConnectNativeApp>
    render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          hook = useConnectNativeApp()
          return null
        })()}
      </QueryClientProvider>
    ))
    return hook
  }
  it("accepts completion only from the expected popup, API origin and app", async () => {
    mocks.connect.mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize",
    })
    const invalidate = vi.spyOn(client, "invalidateQueries")
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    expect(popup.location.href).toBe("https://provider.example/authorize")
    expect(hook.busyApp()).toBe("teamsnap")
    const signal = (
      origin: string,
      source: Window | null,
      appId = "teamsnap"
    ) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin,
          source,
          data: { type: "ditto-connected-app-oauth", appId, success: true },
        })
      )
    signal("https://attacker.example", popup as unknown as Window)
    signal("https://api.example.com", window)
    signal("https://api.example.com", popup as unknown as Window, "other")
    expect(invalidate).not.toHaveBeenCalled()
    expect(hook.busyApp()).toBe("teamsnap")
    signal("https://api.example.com", popup as unknown as Window)
    expect(invalidate).toHaveBeenCalled()
    expect(hook.busyApp()).toBe("")
  })
  it("closes and ignores an in-flight connect after changing the signed-in user", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    mocks.user = user
    let resolve!: (value: { authorizationUrl: string }) => void
    mocks.connect.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const hook = mount()
    const pending = hook.connect("teamsnap", "teamsnap-native")
    setUser({ uid: "other" })
    await waitFor(() => expect(popup.close).toHaveBeenCalled())
    resolve({ authorizationUrl: "https://provider.example/authorize" })
    await pending
    expect(popup.location.href).toBe("")
    expect(hook.busyApp()).toBe("")
  })
  it("opens the browser synchronously and reports blocked popups without starting OAuth", async () => {
    vi.mocked(window.open).mockReturnValue(null)
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalled()
    expect(hook.busyApp()).toBe("")
  })
  it("uses independent popup windows across mounted connection actions", async () => {
    const other = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.mocked(window.open)
      .mockReturnValueOnce(popup as unknown as Window)
      .mockReturnValueOnce(other as unknown as Window)
    mocks.connect.mockImplementation(async (app: string) => ({
      authorizationUrl: `https://provider.example/${app}`,
    }))
    const first = mount(),
      second = mount()
    await first.connect("first", "native-first")
    await second.connect("second", "native-second")
    expect(window.open).toHaveBeenNthCalledWith(
      1,
      "",
      "_blank",
      "popup,width=560,height=760"
    )
    expect(window.open).toHaveBeenNthCalledWith(
      2,
      "",
      "_blank",
      "popup,width=560,height=760"
    )
    expect(popup.location.href).toBe("https://provider.example/first")
    expect(other.location.href).toBe("https://provider.example/second")
  })
  it("does not poll caches or replace an open login after timeout and cancels stale settle timers", async () => {
    vi.useFakeTimers()
    mocks.connect.mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize",
    })
    const invalidate = vi.spyOn(client, "invalidateQueries"),
      hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    await vi.advanceTimersByTimeAsync(5000)
    expect(invalidate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(115000)
    expect(hook.busyApp()).toBe("")
    expect(invalidate).toHaveBeenCalledTimes(4)
    await hook.connect("other", "other-native")
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith(
      "Finish or close the open connection window first."
    )
    popup.closed = true
    const retry = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.mocked(window.open).mockReturnValue(retry as unknown as Window)
    await hook.connect("teamsnap", "teamsnap-native")
    expect(mocks.connect).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2500)
    expect(invalidate).toHaveBeenCalledTimes(4)
    const signal = () =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://api.example.com",
          source: retry as unknown as Window,
          data: {
            type: "ditto-connected-app-oauth",
            appId: "teamsnap",
            success: true,
          },
        })
      )
    signal()
    expect(invalidate).toHaveBeenCalledTimes(8)
    await vi.advanceTimersByTimeAsync(2000)
    signal()
    expect(invalidate).toHaveBeenCalledTimes(12)
    await vi.advanceTimersByTimeAsync(500)
    expect(invalidate).toHaveBeenCalledTimes(12)
    await vi.advanceTimersByTimeAsync(2000)
    expect(invalidate).toHaveBeenCalledTimes(16)
  })
})

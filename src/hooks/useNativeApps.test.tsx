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
})

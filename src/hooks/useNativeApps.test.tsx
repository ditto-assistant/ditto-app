import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  completeNativeAppCallback,
  NATIVE_APP_CALLBACK_CHANNEL,
  useConnectNativeApp,
} from "./useNativeApps"
import { AuthRequiredError, DittoHTTPError } from "@/types/errors"
const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  status: vi.fn(),
  list: vi.fn(),
  user: () => ({ uid: "owner" }),
  toast: vi.fn(),
  notify: vi.fn(),
  freshTemplates: vi.fn(),
}))
vi.mock("@/api/nativeApps", () => ({
  connectNativeApp: mocks.connect,
  getNativeAppConnectAttempt: mocks.status,
  listNativeApps: mocks.list,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.example.com",
}))
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => true,
}))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toast } }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notify }))
vi.mock("@/api/workflowTemplates", () => ({
  fetchFreshWorkflowTemplates: mocks.freshTemplates,
  WORKFLOW_TEMPLATES_QUERY_KEY: "workflow-templates",
}))

describe("native app OAuth completion", () => {
  let client: QueryClient
  let popup: {
    location: { href: string }
    closed: boolean
    close: ReturnType<typeof vi.fn>
    focus: ReturnType<typeof vi.fn>
  }
  beforeEach(() => {
    client = new QueryClient()
    popup = {
      location: { href: "" },
      closed: false,
      close: vi.fn(),
      focus: vi.fn(),
    }
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window)
    mocks.connect.mockReset().mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize",
      attemptId: "attempt-a",
    })
    mocks.status.mockReset().mockResolvedValue({ status: "pending" })
    mocks.list.mockReset()
    mocks.toast.mockReset()
    mocks.notify.mockReset()
    mocks.freshTemplates.mockReset().mockResolvedValue({ templates: [] })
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
    const view = render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          hook = useConnectNativeApp()
          return null
        })()}
      </QueryClientProvider>
    ))
    return { ...hook, dispose: view.unmount }
  }
  const signal = (
    origin = "https://api.example.com",
    source: Window | null = popup as unknown as Window,
    appId = "teamsnap"
  ) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        source,
        data: { type: "ditto-connected-app-oauth", appId, success: true },
      })
    )

  const flushCatalogRefresh = async () => {
    // The canonical cache bypass completes before tool/template invalidations.
    await Promise.resolve()
    await Promise.resolve()
  }

  it("resumes only the exact paused account and access intent without another grant", async () => {
    vi.useFakeTimers()
    const hook = mount()
    const intent = { connectionId: "account-a", access: "read_write" as const }
    await hook.connect("teamsnap", "teamsnap-native", intent)
    flush()
    expect(mocks.connect.mock.calls[0][2]).toMatchObject(intent)
    intent.connectionId = "mutated-caller-value"
    await vi.advanceTimersByTimeAsync(120000)
    const original = {
      connectionId: "account-a",
      access: "read_write" as const,
    }
    flush()
    expect(hook.isChecking("teamsnap", "teamsnap-native", original)).toBe(true)
    flush()
    expect(
      hook.isChecking("teamsnap", "teamsnap-native", {
        connectionId: "account-b",
        access: "read_write",
      })
    ).toBe(false)
    flush()
    expect(
      hook.isChecking("teamsnap", "teamsnap-native", {
        connectionId: "account-a",
        access: "read",
      })
    ).toBe(false)
    await hook.connect("teamsnap", "teamsnap-native", original)
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    flush()
    expect(hook.isConnecting("teamsnap", "teamsnap-native", original)).toBe(
      true
    )
  })

  it("does not resume account A when another account explicitly starts an editing grant", async () => {
    vi.useFakeTimers()
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native", {
      connectionId: "account-a",
      access: "read_write",
    })
    await vi.advanceTimersByTimeAsync(120000)
    const before = mocks.status.mock.calls.length
    await hook.connect("teamsnap", "teamsnap-native", {
      connectionId: "account-b",
      access: "read_write",
    })
    flush()
    expect(mocks.status).toHaveBeenCalledTimes(before)
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    flush()
    expect(hook.busyApp()).toBe("")
    popup.closed = true
    mocks.connect.mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize",
      attemptId: "attempt-b",
    })
    await hook.connect("teamsnap", "teamsnap-native", {
      connectionId: "account-b",
      access: "read_write",
    })
    flush()
    expect(mocks.connect.mock.calls[1][2]).toMatchObject({
      connectionId: "account-b",
      access: "read_write",
    })
    flush()
    expect(mocks.status.mock.calls.at(-1)?.[2]).toBe("attempt-b")
  })

  it("rejects a connected receipt for another target account without claiming an upgrade", async () => {
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "other-account",
    })
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native", {
      connectionId: "account-a",
      access: "read_write",
    })
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(mocks.toast).toHaveBeenCalledWith(
      "Authorization did not match this account. Try again."
    )
    flush()
    expect(
      hook.isChecking("teamsnap", "teamsnap-native", {
        connectionId: "account-a",
        access: "read_write",
      })
    ).toBe(false)
  })

  it("finishes without an opener message while the provider window remains open, only after its authenticated receipt", async () => {
    vi.useFakeTimers()
    const invalidate = vi.spyOn(client, "invalidateQueries"),
      hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
    flush()
    expect(popup.location.href).toBe("https://provider.example/authorize")
    flush()
    expect(mocks.status).toHaveBeenCalledWith(
      "teamsnap",
      "teamsnap-native",
      "attempt-a",
      expect.objectContaining({
        user: expect.objectContaining({ uid: "owner" }),
        signal: expect.any(AbortSignal),
      })
    )
    await vi.advanceTimersByTimeAsync(5000)
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    flush()
    expect(popup.close).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "new-account",
    })
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(popup.closed).toBe(false) // Window never notified or closed itself.
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(10000)
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
  })

  it("bypasses the template server cache once only after this attempt is confirmed", async () => {
    vi.useFakeTimers()
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    await vi.advanceTimersByTimeAsync(5000)
    flush()
    expect(mocks.freshTemplates).not.toHaveBeenCalled()
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(mocks.freshTemplates).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.freshTemplates).toHaveBeenCalledWith("owner")
    flush()
    expect(
      invalidate.mock.calls.map(([value]) => value?.queryKey)
    ).toContainEqual(["workflow-templates"])
    await vi.advanceTimersByTimeAsync(10000)
    flush()
    expect(mocks.freshTemplates).toHaveBeenCalledTimes(1)
  })

  it("finishes after server confirmation even if an embedded browser refuses window.close", async () => {
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    popup.close.mockImplementation(() => {
      throw new Error("Window control unavailable")
    })
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(hook.busyApp()).toBe("")
    await flushCatalogRefresh()
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
    flush()
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it("does not mistake a preexisting account for success and can confirm a reconnect to that same account", async () => {
    vi.useFakeTimers()
    mocks.list.mockResolvedValue({
      apps: [
        {
          id: "teamsnap",
          connections: [{ id: "existing", status: "connected" }],
        },
      ],
    })
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    await vi.advanceTimersByTimeAsync(5000)
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
    flush()
    expect(popup.close).not.toHaveBeenCalled()
    flush()
    expect(mocks.list).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "existing",
    })
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
  })

  it("rejects forged messages and uses an authentic message only to wake a receipt check", async () => {
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    mocks.status.mockClear()
    signal("https://attacker.example")
    signal("https://api.example.com", window)
    signal("https://api.example.com", popup as unknown as Window, "other")
    flush()
    expect(mocks.status).not.toHaveBeenCalled()
    signal()
    await waitFor(() => expect(mocks.status).toHaveBeenCalledTimes(1))
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
    flush()
    expect(popup.close).not.toHaveBeenCalled()
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    signal()
    await waitFor(() => expect(hook.busyApp()).toBe(""))
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
  })

  it("keeps checking after popup closure so a callback commit race can finish", async () => {
    vi.useFakeTimers()
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    popup.closed = true
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(hook.busyApp()).toBe("")
  })

  it("times out without closing an active login and resumes the same receipt through Check connection", async () => {
    vi.useFakeTimers()
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    await vi.advanceTimersByTimeAsync(120000)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(hook.checkApp()).toBe("teamsnap")
    flush()
    expect(popup.close).not.toHaveBeenCalled()
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    const count = mocks.status.mock.calls.length
    await vi.advanceTimersByTimeAsync(10000)
    flush()
    expect(mocks.status).toHaveBeenCalledTimes(count)
    await hook.connect("other", "other-native")
    flush()
    expect(mocks.toast).toHaveBeenLastCalledWith(
      "Finish or close the open connection window first."
    )
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    flush()
    expect(window.open).toHaveBeenCalledTimes(1)
    flush()
    expect(popup.focus).toHaveBeenCalled()
    flush()
    expect(hook.checkApp()).toBe("")
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
  })

  it("offers accurate Check connection recovery after the provider window closed before timeout", async () => {
    vi.useFakeTimers()
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    popup.closed = true
    await vi.advanceTimersByTimeAsync(120000)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(hook.checkApp()).toBe("teamsnap")
    flush()
    expect(mocks.toast).toHaveBeenCalledWith(
      "The connection window is closed. Choose Check connection to see whether authorization finished."
    )
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    flush()
    expect(hook.checkApp()).toBe("")
  })

  it("retains a validated generic callback after the receipt-less wait timed out", async () => {
    vi.useFakeTimers()
    mocks.connect.mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize",
    })
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("legacy", "native-legacy")
    await vi.advanceTimersByTimeAsync(120000)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
    signal("https://attacker.example", popup as unknown as Window, "legacy")
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
    signal("https://api.example.com", popup as unknown as Window, "legacy")
    await flushCatalogRefresh()
    flush()
    expect(invalidate).toHaveBeenCalledTimes(8)
    flush()
    expect(mocks.status).not.toHaveBeenCalled()
  })

  it("ignores and aborts a receipt returning after the user changes", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    mocks.user = user
    let resolve!: (value: unknown) => void
    mocks.status.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    const options = mocks.status.mock.calls[0][3]
    flush()
    expect(options.user.uid).toBe("owner")
    setUser({ uid: "other" })
    await waitFor(() => expect(options.signal.aborted).toBe(true))
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
    resolve({ status: "connected", connectionId: "owners-account" })
    await Promise.resolve()
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(hook.checkApp()).toBe("")
  })

  it("aborts and ignores a receipt after component disposal", async () => {
    let resolve!: (value: unknown) => void
    mocks.status.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    const options = mocks.status.mock.calls[0][3]
    hook.dispose()
    flush()
    expect(options.signal.aborted).toBe(true)
    resolve({ status: "connected", connectionId: "account" })
    await Promise.resolve()
    flush()
    expect(invalidate).not.toHaveBeenCalled()
  })

  it("does not let a timed-out in-flight result complete a resumed attempt", async () => {
    vi.useFakeTimers()
    let resolve!: (value: unknown) => void
    mocks.status.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      })
    )
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    await vi.advanceTimersByTimeAsync(120000)
    await hook.connect("teamsnap", "teamsnap-native")
    resolve({ status: "connected", connectionId: "stale" })
    await Promise.resolve()
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "fresh",
    })
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(hook.busyApp()).toBe("")
  })

  it.each(["failed", "expired"])(
    "clears pending on a server %s receipt without claiming success or closing an active window",
    async (status) => {
      mocks.status.mockResolvedValue({ status })
      const hook = mount(),
        invalidate = vi.spyOn(client, "invalidateQueries")
      await hook.connect("teamsnap", "teamsnap-native")
      flush()
      expect(hook.busyApp()).toBe("")
      flush()
      expect(hook.checkApp()).toBe("")
      flush()
      expect(popup.close).not.toHaveBeenCalled()
      flush()
      expect(invalidate).not.toHaveBeenCalled()
      flush()
      expect(mocks.toast).toHaveBeenCalled()
    }
  )

  it.each([
    new AuthRequiredError(),
    new DittoHTTPError(401, "private diagnostics", { referenceId: "auth-ref" }),
  ])(
    "pauses auth failures with the canonical sign-in action and keeps only the owned attempt",
    async (error) => {
      vi.useFakeTimers()
      mocks.status.mockRejectedValueOnce(error)
      const hook = mount(),
        invalidate = vi.spyOn(client, "invalidateQueries")
      await hook.connect("teamsnap", "teamsnap-native")
      flush()
      expect(hook.busyApp()).toBe("")
      flush()
      expect(hook.checkApp()).toBe("teamsnap")
      flush()
      expect(mocks.notify).toHaveBeenCalledWith(error, expect.any(Function), {
        operation: "Could not check the connection",
        where: "Apps › authorization",
      })
      flush()
      expect(mocks.toast).not.toHaveBeenCalled()
      flush()
      expect(popup.close).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(120000)
      flush()
      expect(mocks.status).toHaveBeenCalledTimes(1)
      flush()
      expect(invalidate).not.toHaveBeenCalled()
      mocks.status.mockResolvedValue({
        status: "connected",
        connectionId: "account",
      })
      await hook.connect("teamsnap", "teamsnap-native")
      flush()
      expect(mocks.connect).toHaveBeenCalledTimes(1)
      flush()
      expect(hook.checkApp()).toBe("")
    }
  )

  it("expires a missing receipt and allows a fresh explicit Connect without polling it forever", async () => {
    vi.useFakeTimers()
    mocks.status.mockRejectedValueOnce(
      new DittoHTTPError(404, "private receipt lookup details")
    )
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(hook.checkApp()).toBe("")
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.toast).toHaveBeenCalledWith(
      "This connection check expired. Review your connected accounts or connect again."
    )
    await flushCatalogRefresh()
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(120000)
    flush()
    expect(mocks.status).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    mocks.connect.mockResolvedValue({
      authorizationUrl: "https://provider.example/fresh",
      attemptId: "fresh-attempt",
    })
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(2)
    flush()
    expect(mocks.status).toHaveBeenLastCalledWith(
      "teamsnap",
      "teamsnap-native",
      "fresh-attempt",
      expect.any(Object)
    )
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
  })

  it("uses the fresh same-owner Firebase session when resuming after sign-in", async () => {
    const [user, setUser] = createSignal({ uid: "owner", session: "old" })
    mocks.user = user
    mocks.status.mockRejectedValueOnce(new AuthRequiredError())
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(hook.checkApp()).toBe("teamsnap")
    const freshUser = { uid: "owner", session: "fresh" }
    setUser(freshUser)
    flush()
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(mocks.status.mock.lastCall![3].user).toBe(freshUser)
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
  })

  it("ignores a late auth failure after switching owners", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    mocks.user = user
    let reject!: (error: unknown) => void
    mocks.status.mockReturnValue(
      new Promise((_resolve, fail) => {
        reject = fail
      })
    )
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    setUser({ uid: "other" })
    await waitFor(() => expect(hook.busyApp()).toBe(""))
    reject(new AuthRequiredError())
    await Promise.resolve()
    flush()
    expect(mocks.notify).not.toHaveBeenCalled()
    flush()
    expect(hook.checkApp()).toBe("")
  })

  it("retries transport failures without creating a second OAuth grant", async () => {
    vi.useFakeTimers()
    mocks.status.mockRejectedValueOnce(new Error("raw provider secret"))
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(mocks.toast).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({
      status: "connected",
      connectionId: "account",
    })
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(mocks.connect).toHaveBeenCalledTimes(1)
  })

  it("closes and ignores an in-flight connect after changing the signed-in user", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    mocks.user = user
    let resolve!: (value: unknown) => void
    mocks.connect.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const hook = mount(),
      pending = hook.connect("teamsnap", "teamsnap-native")
    const options = mocks.connect.mock.calls[0][2]
    setUser({ uid: "other" })
    await waitFor(() => expect(options.signal.aborted).toBe(true))
    resolve({
      authorizationUrl: "https://provider.example/authorize",
      attemptId: "old",
    })
    await pending
    flush()
    expect(popup.location.href).toBe("")
    flush()
    expect(mocks.status).not.toHaveBeenCalled()
  })

  it("keeps simultaneous mounted app attempts isolated by their own popup and receipt", async () => {
    vi.useFakeTimers()
    const other = {
      location: { href: "" },
      closed: false,
      close: vi.fn(),
      focus: vi.fn(),
    }
    vi.mocked(window.open)
      .mockReturnValueOnce(popup as unknown as Window)
      .mockReturnValueOnce(other as unknown as Window)
    mocks.connect
      .mockResolvedValueOnce({
        authorizationUrl: "https://provider.example/a",
        attemptId: "attempt-a",
      })
      .mockResolvedValueOnce({
        authorizationUrl: "https://provider.example/b",
        attemptId: "attempt-b",
      })
    let firstConnected = false
    mocks.status.mockImplementation(async (_app, _provider, id) =>
      firstConnected && id === "attempt-a"
        ? { status: "connected", connectionId: "account-a" }
        : { status: "pending" }
    )
    const first = mount(),
      second = mount()
    await first.connect("teamsnap", "teamsnap-native")
    await second.connect("teamsnap", "teamsnap-native")
    flush()
    expect(window.open).toHaveBeenNthCalledWith(
      1,
      "about:blank",
      "_blank",
      "popup,width=560,height=760"
    )
    flush()
    expect(window.open).toHaveBeenNthCalledWith(
      2,
      "about:blank",
      "_blank",
      "popup,width=560,height=760"
    )
    // The provider's sign-in page cannot redirect Ditto (DITTO-3203).
    expect((popup as { opener?: unknown }).opener).toBeNull()
    expect((other as { opener?: unknown }).opener).toBeNull()
    firstConnected = true
    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(first.busyApp()).toBe("")
    flush()
    expect(second.busyApp()).toBe("teamsnap")
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
    flush()
    expect(other.close).not.toHaveBeenCalled()
  })

  it("bounds a hung initial Connect request and ignores its late response", async () => {
    vi.useFakeTimers()
    let resolve!: (value: unknown) => void
    mocks.connect.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    const pending = hook.connect("teamsnap", "teamsnap-native")
    const options = mocks.connect.mock.calls[0][2]
    flush()
    expect(hook.busyApp()).toBe("teamsnap")
    await vi.advanceTimersByTimeAsync(30_000)
    flush()
    expect(options.signal.aborted).toBe(true)
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(popup.close).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.toast).toHaveBeenCalledWith(
      "Could not start the connection. Try again."
    )
    resolve({
      authorizationUrl: "https://provider.example/late",
      attemptId: "late",
    })
    await pending
    flush()
    expect(popup.location.href).toBe("")
    flush()
    expect(mocks.status).not.toHaveBeenCalled()
    flush()
    expect(invalidate).not.toHaveBeenCalled()
  })

  it("opens synchronously and reports blocked popups without starting OAuth", async () => {
    vi.mocked(window.open).mockReturnValue(null)
    const hook = mount()
    await hook.connect("teamsnap", "teamsnap-native")
    flush()
    expect(mocks.connect).not.toHaveBeenCalled()
    flush()
    expect(mocks.toast).toHaveBeenCalled()
    flush()
    expect(hook.busyApp()).toBe("")
  })

  // The connect response binds the attempt to this app's cookies, and the
  // provider callback refuses any other browser. Every flag is on in this file,
  // so this also holds with desktop_system_browser_oauth enabled.
  it("signs in inside the desktop app, never in the system browser", async () => {
    const openExternal = vi.fn(async () => ({ ok: true }))
    const original = Object.getOwnPropertyDescriptor(window, "dittoDesktop")
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })
    try {
      const hook = mount()
      await hook.connect("teamsnap", "teamsnap-native")
      flush()
      expect(openExternal).not.toHaveBeenCalled()
      expect(window.open).toHaveBeenCalledTimes(1)
      expect(popup.location.href).toBe("https://provider.example/authorize")
      expect(hook.busyApp()).toBe("teamsnap")
    } finally {
      if (original) Object.defineProperty(window, "dittoDesktop", original)
      else Reflect.deleteProperty(window, "dittoDesktop")
    }
  })

  it("keeps compatibility with validated callback refresh for generic connectors without receipts", async () => {
    mocks.connect.mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize",
    })
    const hook = mount(),
      invalidate = vi.spyOn(client, "invalidateQueries")
    await hook.connect("legacy", "native-legacy")
    signal("https://attacker.example", popup as unknown as Window, "legacy")
    flush()
    expect(invalidate).not.toHaveBeenCalled()
    signal("https://api.example.com", popup as unknown as Window, "legacy")
    flush()
    expect(hook.busyApp()).toBe("")
    flush()
    expect(mocks.status).not.toHaveBeenCalled()
    await flushCatalogRefresh()
    flush()
    expect(invalidate).toHaveBeenCalledTimes(4)
  })

  describe("without an opener (DITTO-3203)", () => {
    // Synchronous same-origin stand-in, so delivery is deterministic.
    class FakeChannel {
      static open = new Set<FakeChannel>()
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor(readonly name: string) {
        FakeChannel.open.add(this)
      }
      postMessage(data: unknown) {
        for (const other of FakeChannel.open)
          if (other !== this && other.name === this.name)
            other.onmessage?.({ data } as MessageEvent)
      }
      close() {
        FakeChannel.open.delete(this)
      }
    }
    beforeEach(() => vi.stubGlobal("BroadcastChannel", FakeChannel))
    afterEach(() => {
      FakeChannel.open.clear()
      vi.unstubAllGlobals()
    })
    const announce = (appId: string, type = "ditto-connected-app-oauth") => {
      const channel = new FakeChannel(NATIVE_APP_CALLBACK_CHANNEL)
      channel.postMessage({ type, appId })
      channel.close()
    }

    it("wakes a receipt-less refresh from the callback window that cannot close", async () => {
      mocks.connect.mockResolvedValue({
        authorizationUrl: "https://provider.example/authorize",
      })
      const hook = mount(),
        invalidate = vi.spyOn(client, "invalidateQueries")
      await hook.connect("legacy", "native-legacy")
      flush()
      expect(hook.busyApp()).toBe("legacy")
      announce("other-app")
      announce("legacy", "something-else")
      flush()
      expect(invalidate).not.toHaveBeenCalled()
      expect(hook.busyApp()).toBe("legacy")
      // The popup stays open: only the channel can wake this attempt.
      expect(popup.closed).toBe(false)
      announce("legacy")
      flush()
      expect(hook.busyApp()).toBe("")
      expect(mocks.status).not.toHaveBeenCalled()
      await flushCatalogRefresh()
      flush()
      expect(invalidate).toHaveBeenCalled()
    })

    it("wakes only a receipt check, never a completion, when the attempt has a receipt", async () => {
      mocks.connect.mockResolvedValue({
        authorizationUrl: "https://provider.example/authorize",
        attemptId: "attempt-1",
      })
      mocks.status.mockResolvedValue({ status: "pending" })
      const hook = mount()
      await hook.connect("teamsnap", "teamsnap-native")
      flush()
      const checks = mocks.status.mock.calls.length
      announce("teamsnap")
      flush()
      expect(mocks.status.mock.calls.length).toBe(checks + 1)
      expect(hook.busyApp()).toBe("teamsnap")
    })

    it("announces the finished callback on the same-origin channel", () => {
      const heard: unknown[] = []
      const listener = new FakeChannel(NATIVE_APP_CALLBACK_CHANNEL)
      listener.onmessage = (event) => heard.push(event.data)
      const close = vi.spyOn(window, "close").mockImplementation(() => {})
      window.history.replaceState(
        null,
        "",
        "/settings/apps?native_connection=complete&native_app=legacy"
      )
      completeNativeAppCallback()
      expect(heard).toEqual([
        { type: "ditto-connected-app-oauth", appId: "legacy" },
      ])
      expect(window.location.search).toBe("")
      expect(close).toHaveBeenCalled()
      window.history.replaceState(null, "", "/")
    })
  })
})

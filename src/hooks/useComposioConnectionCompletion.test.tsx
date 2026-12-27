import { scanOffers } from "@/lib/connectorScan"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import { DittoHTTPError } from "@/types/errors"
import {
  abandonedComposioReconnectSlugs,
  assertNoPendingComposioConnection,
  COMPOSIO_AUTHORIZATION_HOLD_MS,
  COMPOSIO_CLOSED_CHECK_LIMIT_MS,
  isComposioAppAbandoned,
  isComposioAppConnectionPending,
  isComposioConnectionPending,
  markComposioAuthorizationReturned,
  pendingComposioAppConnect,
  pendingComposioAppReconnect,
  releaseComposioAppAuthorizations,
  releaseComposioAuthorization,
  useComposioConnectionCompletion,
  withComposioConnectionRequest,
} from "./useComposioConnectionCompletion"

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  check: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}))
vi.mock("@/api/composio", () => ({
  completeComposioConnection: mocks.complete,
  checkComposioConnection: mocks.check,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "completion-user" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { info: mocks.info, error: mocks.error, success: mocks.success },
}))
const key = "apps:pending-composio:completion-user"
let client: QueryClient
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([null, {}, { threadId: "romanee" }, { threadId: "", kgID: "" }])(
  "rejects a corrupt persisted destination without redirecting to Main: %j",
  async (replyTarget) => {
    localStorage.setItem(
      key,
      JSON.stringify([
        { slug: "notion", id: "ca-corrupt", started: Date.now(), replyTarget },
      ])
    )
    mount()
    window.dispatchEvent(new Event("focus"))
    await Promise.resolve()
    expect(mocks.complete).not.toHaveBeenCalled()
  }
)

it("reserves requests across isolated tab modules until pending state is written", async () => {
  const held = new Set<string>()
  vi.stubGlobal("navigator", {
    locks: {
      request: async (
        name: string,
        _options: unknown,
        callback: (lock: object | null) => Promise<unknown>
      ) => {
        if (held.has(name)) return callback(null)
        held.add(name)
        try {
          return await callback({ name })
        } finally {
          held.delete(name)
        }
      },
    },
  })
  vi.resetModules()
  const otherTab = await import("./useComposioConnectionCompletion")
  let finish!: () => void
  const firstRequest = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const secondRequest = vi.fn(async () => "second")
  const first = withComposioConnectionRequest(
    "completion-user",
    "outlook",
    async () => {
      await firstRequest()
      localStorage.setItem(
        key,
        JSON.stringify([
          {
            slug: "outlook",
            id: "ca-cross-tab",
            started: Date.now(),
            authorizing: true,
          },
        ])
      )
    }
  )
  await expect(
    otherTab.withComposioConnectionRequest(
      "completion-user",
      "outlook",
      secondRequest
    )
  ).rejects.toThrow("Finish the current account connection")
  expect(firstRequest).toHaveBeenCalledTimes(1)
  expect(secondRequest).not.toHaveBeenCalled()
  finish()
  await first
  expect(held.size).toBe(0)
  await expect(
    otherTab.withComposioConnectionRequest(
      "completion-user",
      "outlook",
      secondRequest
    )
  ).rejects.toThrow("Finish the current account connection")
  otherTab.releaseComposioAuthorization("completion-user", "ca-cross-tab")
  await expect(
    otherTab.withComposioConnectionRequest(
      "completion-user",
      "outlook",
      secondRequest
    )
  ).resolves.toBe("second")
  const failed = vi.fn(async () => {
    throw new Error("request failed")
  })
  await expect(
    withComposioConnectionRequest("completion-user", "gmail", failed)
  ).rejects.toThrow("request failed")
  await expect(
    otherTab.withComposioConnectionRequest(
      "completion-user",
      "gmail",
      secondRequest
    )
  ).resolves.toBe("second")
  expect(held.size).toBe(0)
})
function mount() {
  let track!: ReturnType<typeof useComposioConnectionCompletion>
  const Harness = () => {
    track = useComposioConnectionCompletion()
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  return track
}
it("retains the originating chat through callback remount and retries", async () => {
  mocks.complete.mockResolvedValue({
    ok: { status: "pending", connectedAccountId: "ca-origin", reused: false },
  })
  const track = mount()
  const target = { threadId: "romanee-thread", kgID: "app_team_owner" }
  track("googledocs", "ca-origin", "Google Docs", false, target)
  target.threadId = "different-chat"
  await waitFor(() =>
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "googledocs",
      "ca-origin",
      { threadId: "romanee-thread", kgID: "app_team_owner" }
    )
  )
  cleanup()
  mocks.complete.mockClear()
  mount()
  window.dispatchEvent(new Event("focus"))
  await waitFor(() =>
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "googledocs",
      "ca-origin",
      { threadId: "romanee-thread", kgID: "app_team_owner" }
    )
  )
})
it("does not poll for untouched chat cards, then verifies once enabled", async () => {
  localStorage.setItem(
    key,
    JSON.stringify([{ slug: "outlook", id: "ca-pending", started: Date.now() }])
  )
  mocks.complete.mockResolvedValue({
    ok: { status: "pending", connectedAccountId: "ca-pending", reused: false },
  })
  const [enabled, setEnabled] = createSignal(false)
  const Harness = () => {
    useComposioConnectionCompletion(enabled)
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  window.dispatchEvent(new Event("focus"))
  await Promise.resolve()
  expect(mocks.complete).not.toHaveBeenCalled()
  setEnabled(true)
  await waitFor(() =>
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "outlook",
      "ca-pending"
    )
  )
})
it("reuses the existing account after completion and refreshes both surfaces", async () => {
  mocks.complete.mockResolvedValueOnce({
    ok: { status: "pending", connectedAccountId: "ca-new", reused: false },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const track = mount()
  track("googledocs", "ca-new")
  await waitFor(() =>
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "googledocs",
      "ca-new"
    )
  )
  expect(JSON.parse(localStorage.getItem(key)!)[0].id).toBe("ca-new")
  mocks.complete.mockResolvedValue({
    ok: { status: "active", connectedAccountId: "ca-existing", reused: true },
  })
  window.dispatchEvent(new Event("focus"))
  await waitFor(() =>
    expect(mocks.info).toHaveBeenCalledWith(
      "This account is already connected. Use the existing account."
    )
  )
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["composio-apps"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["onboarding-journey"] })
})
it("resumes verification after remount and keeps errors retryable", async () => {
  localStorage.setItem(
    key,
    JSON.stringify([{ slug: "googledocs", id: "ca-new", started: Date.now() }])
  )
  mocks.complete.mockResolvedValueOnce({ err: new Error("temporary") })
  mount()
  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
  expect(JSON.parse(localStorage.getItem(key)!)).toHaveLength(1)
  mocks.complete.mockResolvedValue({
    ok: { status: "active", connectedAccountId: "ca-new", reused: false },
  })
  window.dispatchEvent(new Event("focus"))
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
  )
  expect(mocks.info).not.toHaveBeenCalled()
})
it("never completes another Ditto user's pending connection", async () => {
  localStorage.setItem(
    "apps:pending-composio:another-user",
    JSON.stringify([
      { slug: "googledocs", id: "ca-foreign", started: Date.now() },
    ])
  )
  mount()
  await Promise.resolve()
  expect(mocks.complete).not.toHaveBeenCalled()
})

it("prevents overlapping authorization and hides pending IDs from selection", () => {
  localStorage.setItem(
    key,
    JSON.stringify([{ slug: "googledocs", id: "ca-new", started: Date.now() }])
  )
  expect(isComposioConnectionPending("completion-user", "ca-new")).toBe(true)
  expect(isComposioConnectionPending("completion-user", "ca-existing")).toBe(
    false
  )
  expect(() =>
    assertNoPendingComposioConnection("completion-user", "googledocs")
  ).toThrow("Finish the current account connection")
  expect(() =>
    assertNoPendingComposioConnection("completion-user", "notion")
  ).not.toThrow()
})

it("allows retry after popup closure without dropping verification", () => {
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        slug: "googledocs",
        id: "ca-new",
        started: Date.now(),
        authorizing: true,
      },
    ])
  )
  releaseComposioAuthorization("completion-user", "ca-new")
  expect(() =>
    assertNoPendingComposioConnection("completion-user", "googledocs")
  ).not.toThrow()
  expect(isComposioConnectionPending("completion-user", "ca-new")).toBe(true)
})

// backend#4606: a Google Docs consent screen nobody finished kept refusing
// every retry ("Finish the current account connection") for the whole
// 15-minute verification lifetime, because nothing reports that its window
// was abandoned.
it("stops an abandoned authorization from blocking a retry, but keeps verifying it", () => {
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        slug: "googledocs",
        id: "ca-abandoned",
        started: Date.now() - COMPOSIO_AUTHORIZATION_HOLD_MS - 1_000,
        authorizing: true,
      },
      {
        slug: "googlesheets",
        id: "ca-live",
        started: Date.now(),
        authorizing: true,
      },
    ])
  )
  expect(() =>
    assertNoPendingComposioConnection("completion-user", "googledocs")
  ).not.toThrow()
  expect(isComposioConnectionPending("completion-user", "ca-abandoned")).toBe(
    true
  )
  // A consent screen that is still fresh keeps its overlap guard.
  expect(() =>
    assertNoPendingComposioConnection("completion-user", "googlesheets")
  ).toThrow("Finish the current account connection")
})

it("releases only the authorizations a stopped bundle run started", () => {
  const run = Date.now() - 60_000
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        slug: "googledocs",
        id: "ca-docs",
        started: Date.now(),
        authorizing: true,
        bundleRun: run,
      },
      {
        slug: "googlesheets",
        id: "ca-sheets",
        started: Date.now(),
        authorizing: true,
        bundleRun: run,
      },
      // Another surface's attempt at the same app keeps its own guard.
      {
        slug: "googledrive",
        id: "ca-drive-elsewhere",
        started: Date.now(),
        authorizing: true,
      },
    ])
  )
  releaseComposioAppAuthorizations("completion-user", run)
  for (const slug of ["googledocs", "googlesheets"])
    expect(() =>
      assertNoPendingComposioConnection("completion-user", slug)
    ).not.toThrow()
  expect(() =>
    assertNoPendingComposioConnection("completion-user", "googledrive")
  ).toThrow("Finish the current account connection")
  expect(isComposioConnectionPending("completion-user", "ca-docs")).toBe(true)
})

it("tags an attempt with the bundle run that minted it", async () => {
  mocks.complete.mockResolvedValue({
    ok: { status: "pending", connectedAccountId: "ca-run", reused: false },
  })
  const track = mount()
  track("googledocs", "ca-run", undefined, false, undefined, 1234)
  expect(JSON.parse(localStorage.getItem(key)!)[0]).toMatchObject({
    id: "ca-run",
    bundleRun: 1234,
    authorizing: true,
  })
  releaseComposioAppAuthorizations("completion-user", 1234)
  expect(JSON.parse(localStorage.getItem(key)!)[0].authorizing).toBe(false)
})

it("says when a new connection ended without connecting, instead of dropping it silently", async () => {
  mocks.complete.mockResolvedValue({
    ok: { status: "finished", connectedAccountId: "ca-expired", reused: false },
  })
  const track = mount()
  track("googledocs", "ca-expired", "Google Docs")
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
  )
  expect(mocks.error).toHaveBeenCalledWith(
    "Google Docs didn't connect because the sign-in wasn't finished. Connect it again to retry.",
    { id: "composio-unfinished:completion-user:ca-expired" }
  )
  expect(mocks.success).not.toHaveBeenCalled()
})

it("observes cross-tab pending queues while idle without polling or duplicate listeners", async () => {
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const interval = vi.spyOn(window, "setInterval")
  const added = vi.spyOn(window, "addEventListener")
  const removed = vi.spyOn(window, "removeEventListener")
  mocks.complete.mockResolvedValue({
    ok: { status: "active", connectedAccountId: "ca-external", reused: false },
  })
  const Harness = () => {
    useComposioConnectionCompletion(() =>
      isComposioAppConnectionPending("completion-user", "airtable")
    )
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Harness />
      <Harness />
    </QueryClientProvider>
  ))
  expect(interval).not.toHaveBeenCalled()
  expect(added.mock.calls.filter(([name]) => name === "storage")).toHaveLength(
    1
  )
  window.dispatchEvent(
    new StorageEvent("storage", { key: "apps:pending-composio:another-user" })
  )
  await Promise.resolve()
  expect(invalidate).not.toHaveBeenCalled()
  expect(mocks.complete).not.toHaveBeenCalled()
  // An external completion can clear the queue: refresh status, not OAuth.
  window.dispatchEvent(new StorageEvent("storage", { key }))
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["composio-apps", "completion-user"],
  })
  expect(interval).not.toHaveBeenCalled()
  localStorage.setItem(
    key,
    JSON.stringify([
      { slug: "airtable", id: "ca-external", started: Date.now() },
    ])
  )
  window.dispatchEvent(new StorageEvent("storage", { key }))
  await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
  expect(mocks.complete).toHaveBeenCalledTimes(1)
  expect(mocks.complete).toHaveBeenCalledWith(
    "completion-user",
    "airtable",
    "ca-external"
  )
  expect(
    invalidate.mock.calls.filter(([options]) => options?.queryKey?.length === 2)
  ).toHaveLength(2)
  view.unmount()
  expect(
    removed.mock.calls.filter(([name]) => name === "storage")
  ).toHaveLength(1)
  const count = invalidate.mock.calls.length
  window.dispatchEvent(new StorageEvent("storage", { key }))
  expect(invalidate).toHaveBeenCalledTimes(count)
  interval.mockRestore()
  added.mockRestore()
  removed.mockRestore()
  invalidate.mockRestore()
})

it.each(["outlook", "confluence"])(
  "requires an exact current callback and provider confirmation for %s reconnect",
  async (slug) => {
    const started = Date.now()
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug,
          id: "ca-reconnect",
          started,
          reconnect: true,
          ...(slug === "confluence"
            ? { replyTarget: { threadId: "originating-chat", kgID: "" } }
            : {}),
        },
      ])
    )
    mocks.complete.mockResolvedValue({
      ok: {
        status: "active",
        reused: false,
        connectedAccountId: "ca-reconnect",
      },
    })
    mocks.check.mockResolvedValue({ ok: { status: "valid" } })
    mount()
    for (const callback of [
      { connectionId: "ca-wrong", completedAt: started + 1 },
      { connectionId: "ca-reconnect", completedAt: started - 1 },
    ]) {
      const newValue = JSON.stringify(callback)
      localStorage.setItem("apps:composio-connection-complete", newValue)
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "apps:composio-connection-complete",
          newValue,
        })
      )
      window.dispatchEvent(new Event("focus"))
      await Promise.resolve()
      await Promise.resolve()
    }
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(mocks.check).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
    const newValue = JSON.stringify({
      connectionId: "ca-reconnect",
      completedAt: Date.now(),
    })
    localStorage.setItem("apps:composio-connection-complete", newValue)
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
        newValue,
      })
    )
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(
      slug === "confluence" ? mocks.check : mocks.complete
    ).toHaveBeenCalledWith("completion-user", slug, "ca-reconnect")
    expect(
      slug === "confluence" ? mocks.complete : mocks.check
    ).not.toHaveBeenCalled()
  }
)

it("verifies an exact reconnect over BroadcastChannel when storage throws", async () => {
  const channels: {
    onmessage?: (event: { data: unknown }) => void
    close: () => void
  }[] = []
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      onmessage?: (event: { data: unknown }) => void
      close = vi.fn()
      constructor() {
        channels.push(this)
      }
    }
  )
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  mocks.complete.mockResolvedValue({
    ok: { status: "active", reused: false, connectedAccountId: "ca-broadcast" },
  })
  const track = mount()
  track("outlook", "ca-broadcast", "Outlook", true)
  expect(mocks.complete).not.toHaveBeenCalled()
  channels[0].onmessage?.({
    data: { connectionId: "different", completedAt: Date.now() },
  })
  expect(mocks.complete).not.toHaveBeenCalled()
  channels[0].onmessage?.({
    data: { connectionId: "ca-broadcast", completedAt: Date.now() },
  })
  await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
  expect(mocks.complete).toHaveBeenCalledWith(
    "completion-user",
    "outlook",
    "ca-broadcast"
  )
})
it("reports a failed Confluence reconnect without leaving a silent retry loop", async () => {
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        slug: "confluence",
        id: "ca-invalid",
        started: Date.now(),
        reconnect: true,
        returned: true,
      },
    ])
  )
  mocks.check.mockResolvedValue({ ok: { status: "reconnect_required" } })
  mount()
  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
  expect(mocks.success).not.toHaveBeenCalled()
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
})
it("warns once per verification attempt when the same reconnect ID is reused", async () => {
  mocks.complete.mockResolvedValue({ err: new Error("temporary") })
  const started = Date.now() - 100
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        slug: "outlook",
        id: "ca-retry",
        started,
        reconnect: true,
        returned: true,
      },
    ])
  )
  mount()
  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
  window.dispatchEvent(new Event("focus"))
  await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(2))
  expect(mocks.error).toHaveBeenCalledTimes(1)
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        slug: "outlook",
        id: "ca-retry",
        started: Date.now(),
        reconnect: true,
        returned: true,
      },
    ])
  )
  window.dispatchEvent(new Event("focus"))
  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2))
})

it("prefers the newest live reconnect when another account's closed attempt remains", () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_900_000_000_000)
  const track = mount()
  track("outlook", "ca-old", "Outlook", true)
  releaseComposioAuthorization("completion-user", "ca-old")
  now.mockReturnValue(1_900_000_000_100)
  track("outlook", "ca-new", "Outlook", true)
  expect(pendingComposioAppReconnect("completion-user", "outlook")).toEqual({
    id: "ca-new",
    verifying: true,
  })
  releaseComposioAuthorization("completion-user", "ca-new")
  expect(pendingComposioAppReconnect("completion-user", "outlook")).toEqual({
    id: "ca-new",
    verifying: false,
  })
  expect(mocks.complete).not.toHaveBeenCalled()
})

it("drops a dead pending attempt on 404 instead of polling for 15 minutes", async () => {
  vi.useFakeTimers()
  try {
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "googledocs",
          id: "ca-gone",
          name: "Google Docs",
          started: Date.now(),
        },
      ])
    )
    mocks.complete.mockResolvedValue({
      err: new DittoHTTPError(404, "HTTP 404: connection attempt not found"),
    })
    mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
    expect(mocks.error).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.complete).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it("backs off on 401 without deleting the attempt, re-arms after 30s, and wakes on focus", async () => {
  vi.useFakeTimers()
  try {
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "googledocs",
          id: "ca-auth",
          name: "Google Docs",
          started: Date.now(),
        },
      ])
    )
    mocks.complete
      .mockResolvedValueOnce({
        err: new DittoHTTPError(401, "HTTP 401: Unauthorized"),
      })
      .mockResolvedValueOnce({
        err: new DittoHTTPError(401, "HTTP 401: Unauthorized"),
      })
    mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem(key)!)).toHaveLength(1)

    // Backed off during the 30s window — even if a queue revision fires.
    window.dispatchEvent(new StorageEvent("storage", { key }))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.complete).toHaveBeenCalledTimes(1)

    // Automatically re-arms after 30s even without a focus event.
    await vi.advanceTimersByTimeAsync(18_000)
    expect(mocks.complete).toHaveBeenCalledTimes(2)

    // Still wakes immediately on focus while backed off.
    mocks.complete.mockResolvedValueOnce({
      ok: { status: "active", connectedAccountId: "ca-auth", reused: false },
    })
    window.dispatchEvent(new Event("focus"))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledTimes(3)
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

it("skips hidden-tab ticks and tears down the interval after attempts expire", async () => {
  vi.useFakeTimers()
  const clearSpy = vi.spyOn(window, "clearInterval")
  try {
    localStorage.setItem(
      key,
      JSON.stringify([
        { slug: "googledocs", id: "ca-expire", started: Date.now() },
      ])
    )
    mocks.complete.mockResolvedValue({
      ok: { status: "pending", connectedAccountId: "ca-expire", reused: false },
    })
    mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledTimes(1)

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    })
    // Neither interval ticks nor a queue revision while hidden may poll.
    window.dispatchEvent(new StorageEvent("storage", { key }))
    await vi.advanceTimersByTimeAsync(12_000)
    expect(mocks.complete).toHaveBeenCalledTimes(1)

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    // Advance past the 15-minute verification lifetime so read(uid) becomes empty.
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    expect(clearSpy).toHaveBeenCalled()
    expect(isComposioConnectionPending("completion-user", "ca-expire")).toBe(
      false
    )
  } finally {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    vi.useRealTimers()
  }
})

it("stops POST /complete polling immediately on popup abandonment and across page reloads (DITTO-3705)", async () => {
  vi.useFakeTimers()
  const clearSpy = vi.spyOn(window, "clearInterval")
  try {
    mocks.complete.mockResolvedValue({
      ok: {
        status: "pending",
        connectedAccountId: "ca-abandoned",
        reused: false,
      },
    })
    const track = mount()
    track("googlecalendar", "ca-abandoned", "Google Calendar")
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledTimes(1)

    // Closing the popup asks how the sign-in ended (DITTO-4127), then the 3s
    // loop stops for good once a later check still says "pending".
    mocks.complete.mockClear()
    releaseComposioAuthorization("completion-user", "ca-abandoned")
    await vi.advanceTimersByTimeAsync(3_500)
    expect(mocks.complete).toHaveBeenCalledTimes(2)
    expect(clearSpy).toHaveBeenCalled()
    expect(isComposioAppAbandoned("completion-user", "googlecalendar")).toBe(
      true
    )

    mocks.complete.mockClear()
    await vi.advanceTimersByTimeAsync(30_000)
    window.dispatchEvent(new Event("focus"))
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.complete).not.toHaveBeenCalled()

    // Full page reload (unmount + fresh mount) must NOT resume /complete polling.
    cleanup()
    const reloadedTrack = mount()
    await vi.advanceTimersByTimeAsync(30_000)
    window.dispatchEvent(new Event("focus"))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.complete).not.toHaveBeenCalled()

    // Polling an unrelated active attempt must skip the abandoned attempt.
    reloadedTrack("notion", "ca-active", "Notion")
    await vi.advanceTimersByTimeAsync(3_500)
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "notion",
      "ca-active"
    )
    expect(mocks.complete).not.toHaveBeenCalledWith(
      "completion-user",
      "googlecalendar",
      "ca-abandoned"
    )

    // Explicitly resuming/re-connecting Google Calendar resumes polling for the new attempt.
    mocks.complete.mockClear()
    reloadedTrack("googlecalendar", "ca-resumed", "Google Calendar")
    await vi.advanceTimersByTimeAsync(0)
    expect(isComposioAppAbandoned("completion-user", "googlecalendar")).toBe(
      false
    )
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "googlecalendar",
      "ca-resumed"
    )
  } finally {
    vi.useRealTimers()
  }
})

it("confirms a sign-in that finished as its window closed, without calling it unfinished (DITTO-4127)", async () => {
  vi.useFakeTimers()
  try {
    const answer = (status: string) => ({
      ok: { status, connectedAccountId: "ca-roam", reused: false },
    })
    mocks.complete.mockResolvedValue(answer("pending"))
    const catalogKey = ["composio-apps", "completion-user", "roam"]
    client.setQueryData(catalogKey, {
      pages: [
        {
          apps: [
            {
              slug: "roam",
              name: "Roam",
              connections: [{ id: "ca-roam", status: "INITIATED", alias: "" }],
              connectionStatus: "connecting",
            },
          ],
        },
      ],
      pageParams: [""],
    })
    const track = mount()
    track("roam", "ca-roam")
    await vi.advanceTimersByTimeAsync(1_000)

    releaseComposioAuthorization("completion-user", "ca-roam")
    // The provider has not published the new account yet.
    await vi.advanceTimersByTimeAsync(500)
    expect(pendingComposioAppConnect("completion-user", "roam")).toMatchObject({
      authorizing: false,
      checking: true,
      notFinished: false,
    })
    expect(isComposioAppAbandoned("completion-user", "roam")).toBe(false)

    mocks.complete.mockResolvedValue(answer("active"))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(mocks.success).toHaveBeenCalledWith(
      "Roam connected.",
      expect.anything()
    )
    expect(pendingComposioAppConnect("completion-user", "roam")).toBeUndefined()
    // Shown at once, before any refetch.
    expect(client.getQueryData(catalogKey)).toMatchObject({
      pages: [
        {
          apps: [
            {
              connections: [{ id: "ca-roam", status: "ACTIVE" }],
              connectionStatus: "connected",
            },
          ],
        },
      ],
    })
  } finally {
    vi.useRealTimers()
  }
})

it("stops waiting on a closed window when no check can answer", async () => {
  vi.useFakeTimers()
  try {
    mocks.complete.mockReturnValue(new Promise(() => {}))
    const track = mount()
    track("roam", "ca-roam", "Roam")
    releaseComposioAuthorization("completion-user", "ca-roam")
    await vi.advanceTimersByTimeAsync(COMPOSIO_CLOSED_CHECK_LIMIT_MS - 1_000)
    expect(
      pendingComposioAppConnect("completion-user", "roam")?.notFinished
    ).toBe(false)
    await vi.advanceTimersByTimeAsync(1_100)
    expect(
      pendingComposioAppConnect("completion-user", "roam")?.notFinished
    ).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it("verifies a COOP-severed initial connect once on hosted callback without re-arming polling for abandoned attempts", async () => {
  vi.useFakeTimers()
  try {
    const started = Date.now()
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "hubspot",
          id: "ca-hubspot-abandoned",
          name: "HubSpot",
          started,
          authorizing: false,
        },
        {
          slug: "googlecalendar",
          id: "ca-gcal-coop",
          name: "Google Calendar",
          started,
          authorizing: false,
        },
      ])
    )
    mocks.complete.mockImplementation(
      async (_uid: string, _slug: string, id: string) =>
        id === "ca-gcal-coop"
          ? {
              ok: {
                status: "active",
                connectedAccountId: id,
                reused: false,
              },
            }
          : {
              ok: {
                status: "pending",
                connectedAccountId: id,
                reused: false,
              },
            }
    )
    mount()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(mocks.complete).not.toHaveBeenCalled()

    // A hosted callback returns without connectionId (initial connect).
    const payload = JSON.stringify({ completedAt: Date.now(), nonce: "cb-1" })
    localStorage.setItem("apps:composio-connection-complete", payload)
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
        newValue: payload,
      })
    )
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.success).toHaveBeenCalledWith(
      "Google Calendar connected.",
      expect.anything()
    )
    // HubSpot stayed pending and must NOT resume 3s polling afterward.
    mocks.complete.mockClear()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(
      JSON.parse(localStorage.getItem(key)!).map(
        (row: { id: string }) => row.id
      )
    ).toEqual(["ca-hubspot-abandoned"])
  } finally {
    vi.useRealTimers()
  }
})

it("tracks abandoned reconnect slugs and clears them when callback returns or reconnect restarts", async () => {
  const track = mount()
  track("gmail", "ca-gmail-exp", "Gmail", true)
  expect(abandonedComposioReconnectSlugs("completion-user")).toEqual([])

  releaseComposioAuthorization("completion-user", "ca-gmail-exp")
  expect(abandonedComposioReconnectSlugs("completion-user")).toEqual(["gmail"])
  expect(isComposioAppAbandoned("completion-user", "gmail")).toBe(true)

  markComposioAuthorizationReturned("completion-user", "ca-gmail-exp")
  expect(abandonedComposioReconnectSlugs("completion-user")).toEqual([])
  expect(isComposioAppAbandoned("completion-user", "gmail")).toBe(false)
})

it("keeps verifying an unreleased attempt past the 3-minute hold until released or expired", async () => {
  vi.useFakeTimers()
  try {
    const started = Date.now() - COMPOSIO_AUTHORIZATION_HOLD_MS - 1_000
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "googledocs",
          id: "ca-open-connect",
          name: "Google Docs",
          started,
          authorizing: true,
        },
        {
          slug: "gmail",
          id: "ca-open-reconnect",
          name: "Gmail",
          started,
          reconnect: true,
          authorizing: true,
        },
      ])
    )
    mocks.complete.mockResolvedValue({
      ok: {
        status: "pending",
        connectedAccountId: "ca-open-connect",
        reused: false,
      },
    })

    // Overlap guard lapsed after 3m, but verification stays active until released.
    expect(() =>
      assertNoPendingComposioConnection("completion-user", "googledocs")
    ).not.toThrow()
    expect(isComposioAppAbandoned("completion-user", "googledocs")).toBe(false)
    expect(pendingComposioAppReconnect("completion-user", "gmail")).toEqual({
      id: "ca-open-reconnect",
      verifying: true,
    })
    expect(abandonedComposioReconnectSlugs("completion-user")).toEqual([])
    expect(isComposioAppAbandoned("completion-user", "gmail")).toBe(false)

    mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3_100)
    expect(mocks.complete).toHaveBeenCalledTimes(2)

    // Explicitly releasing marks the reconnect abandoned at once, and the
    // connect too once its closing check still says "pending".
    releaseComposioAuthorization("completion-user", "ca-open-connect")
    releaseComposioAuthorization("completion-user", "ca-open-reconnect")
    expect(isComposioAppAbandoned("completion-user", "googledocs")).toBe(false)
    await vi.advanceTimersByTimeAsync(3_100)
    expect(isComposioAppAbandoned("completion-user", "googledocs")).toBe(true)
    expect(pendingComposioAppReconnect("completion-user", "gmail")).toEqual({
      id: "ca-open-reconnect",
      verifying: false,
    })
    expect(abandonedComposioReconnectSlugs("completion-user")).toEqual([
      "gmail",
    ])

    mocks.complete.mockClear()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(mocks.complete).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it("replays a stored untargeted initial-connect callback once on remount without re-arming polling", async () => {
  vi.useFakeTimers()
  try {
    const started = Date.now() - 5_000
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "hubspot",
          id: "ca-hubspot-abandoned",
          name: "HubSpot",
          started,
          authorizing: false,
        },
        {
          slug: "googlecalendar",
          id: "ca-gcal-unmounted-cb",
          name: "Google Calendar",
          started,
          authorizing: false,
        },
      ])
    )
    // Callback was written while no hook instance was mounted.
    localStorage.setItem(
      "apps:composio-connection-complete",
      JSON.stringify({ completedAt: Date.now(), nonce: "offline-cb" })
    )
    mocks.complete.mockImplementation(
      async (_uid: string, _slug: string, id: string) =>
        id === "ca-gcal-unmounted-cb"
          ? {
              ok: {
                status: "active",
                connectedAccountId: id,
                reused: false,
              },
            }
          : {
              ok: {
                status: "pending",
                connectedAccountId: id,
                reused: false,
              },
            }
    )

    mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "googlecalendar",
      "ca-gcal-unmounted-cb"
    )
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "hubspot",
      "ca-hubspot-abandoned"
    )
    expect(mocks.success).toHaveBeenCalledWith(
      "Google Calendar connected.",
      expect.anything()
    )

    // No further polling on interval ticks or another remount for the same callback.
    mocks.complete.mockClear()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.complete).not.toHaveBeenCalled()

    cleanup()
    mount()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.complete).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it("applies the 3-minute bound to legacy rows missing authorizing while explicit authorizing: true rows keep verifying", async () => {
  vi.useFakeTimers()
  try {
    const staleStarted = Date.now() - COMPOSIO_AUTHORIZATION_HOLD_MS - 1_000
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "hubspot",
          id: "ca-legacy-missing-flag",
          name: "HubSpot",
          started: staleStarted,
        },
        {
          slug: "notion",
          id: "ca-explicit-active",
          name: "Notion",
          started: staleStarted,
          authorizing: true,
        },
      ])
    )
    mocks.complete.mockResolvedValue({
      ok: {
        status: "pending",
        connectedAccountId: "ca-explicit-active",
        reused: false,
      },
    })

    expect(isComposioAppAbandoned("completion-user", "hubspot")).toBe(true)
    expect(isComposioAppAbandoned("completion-user", "notion")).toBe(false)

    mount()
    await vi.advanceTimersByTimeAsync(3_500)
    expect(mocks.complete).toHaveBeenCalledWith(
      "completion-user",
      "notion",
      "ca-explicit-active"
    )
    expect(mocks.complete).not.toHaveBeenCalledWith(
      "completion-user",
      "hubspot",
      "ca-legacy-missing-flag"
    )
  } finally {
    vi.useRealTimers()
  }
})

it("transitions a mounted consumer's legacy reconnect row from verifying to abandoned when the 3-minute hold expires", async () => {
  vi.useFakeTimers()
  try {
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          slug: "gmail",
          id: "ca-legacy-reconnect",
          name: "Gmail",
          started: Date.now(),
          reconnect: true,
        },
      ])
    )
    const view = render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          useComposioConnectionCompletion()
          return (
            <span data-testid="reconnect-state">
              {pendingComposioAppReconnect("completion-user", "gmail")
                ?.verifying
                ? "verifying"
                : "abandoned"}
              :{abandonedComposioReconnectSlugs("completion-user").join(",")}
            </span>
          )
        })()}
      </QueryClientProvider>
    ))

    expect(view.getByTestId("reconnect-state").textContent).toBe("verifying:")
    expect(mocks.complete).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(COMPOSIO_AUTHORIZATION_HOLD_MS + 10)
    expect(view.getByTestId("reconnect-state").textContent).toBe(
      "abandoned:gmail"
    )
    expect(mocks.complete).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it.each(["yes", "skip"] as const)(
  "keeps Gmail %s tied to its account through remount",
  async (gmailScan) => {
    mocks.complete.mockResolvedValue({
      ok: { status: "pending", connectedAccountId: "ca-choice", reused: false },
    })
    const track = mount()
    const target = { threadId: "main", kgID: "", gmailScan }
    track("gmail", "ca-choice", "Gmail", false, target)
    await waitFor(() =>
      expect(mocks.complete).toHaveBeenCalledWith(
        "completion-user",
        "gmail",
        "ca-choice",
        target
      )
    )
    cleanup()
    mocks.complete.mockClear()
    mount()
    window.dispatchEvent(new Event("focus"))
    await waitFor(() =>
      expect(mocks.complete).toHaveBeenCalledWith(
        "completion-user",
        "gmail",
        "ca-choice",
        target
      )
    )
  }
)

it.each(["gmail", "googlecalendar"])(
  "offers an inline scan only after %s is active",
  async (slug) => {
    const target = { threadId: "main", kgID: "" }
    mocks.complete
      .mockResolvedValueOnce({
        ok: { status: "pending", connectedAccountId: "ca-new", reused: false },
      })
      .mockResolvedValue({
        ok: { status: "active", connectedAccountId: "ca-new", reused: false },
      })
    const track = mount()
    track(slug, "ca-new", slug, false, target)
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1))
    expect(scanOffers("completion-user")).toEqual([])
    window.dispatchEvent(new Event("focus"))
    await waitFor(() =>
      expect(scanOffers("completion-user")).toMatchObject([
        { slug, id: "ca-new", ...target },
      ])
    )
    expect(mocks.success).not.toHaveBeenCalled()
  }
)

import { afterEach, describe, expect, it, vi } from "vitest"
import { hasErrorStatus } from "@/types/errors"

// Firebase's default app still holds account A after an in-app switch to B
// (src/lib/firebase.ts replaces the active Auth instance instead).
const accounts = vi.hoisted(() => ({
  defaultUser: { uid: "member-a" },
  activeUser: { uid: "member-b" } as { uid: string } | null,
}))
vi.mock("firebase/auth", () => ({
  getAuth: () => ({ currentUser: accounts.defaultUser }),
}))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: accounts.activeUser }),
}))
vi.mock("@/lib/apiBase", () => ({ getAPIBaseURL: () => "https://api.test" }))
const fetchAs = vi.fn()
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeadersForUser: (
    user: { uid: string },
    url: string,
    init?: RequestInit
  ) => fetchAs(user, url, init),
}))

const { OPEN_DEPLOYED_APP_TIMEOUT_MS, openDeployedApp, setDeployedAppAccess } =
  await import("./deployedApps")

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  fetchAs.mockReset()
  accounts.activeUser = { uid: "member-b" }
})

describe("deployed apps API", () => {
  it("acts as the account selected in Ditto, not Firebase's default", async () => {
    fetchAs.mockResolvedValue(
      new Response(JSON.stringify({ url: "https://x/", access: "public" }))
    )
    await openDeployedApp("ditto-app-0123456789ab")
    fetchAs.mockResolvedValue(
      new Response(
        JSON.stringify({
          serviceName: "ditto-app-0123456789ab",
          kgId: "kg",
          projectDir: "crm",
          access: "public",
        })
      )
    )
    await setDeployedAppAccess("ditto-app-0123456789ab", "public")
    expect(fetchAs.mock.calls.map(([user]) => user.uid)).toEqual([
      "member-b",
      "member-b",
    ])
  })

  it.each([
    ["", false],
    [" where AbortSignal.timeout is missing", true],
  ])("gives up on an open request that never answers%s", async (_, old) => {
    if (old)
      vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
        throw new TypeError("AbortSignal.timeout is not a function")
      })
    vi.useFakeTimers()
    // A request that only ends when its signal aborts it.
    fetchAs.mockImplementation(
      (_user: unknown, _url: string, init?: RequestInit) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason)
          )
        )
    )
    const opened = openDeployedApp("ditto-app-0123456789ab").then(
      () => "answered",
      () => "gave up"
    )
    await vi.advanceTimersByTimeAsync(OPEN_DEPLOYED_APP_TIMEOUT_MS + 1)
    await expect(opened).resolves.toBe("gave up")
    // Given up by the deadline, not by failing before the request was sent.
    expect(fetchAs).toHaveBeenCalledOnce()
    const [, , init] = fetchAs.mock.calls[0] as [unknown, string, RequestInit]
    expect(init.signal?.aborted).toBe(true)
  })

  it("reports a signed-out selected account as a 401", async () => {
    // The default app being signed in must not stand in for it.
    accounts.activeUser = null
    const error = await openDeployedApp("ditto-app-0123456789ab").catch(
      (e: unknown) => e
    )
    expect(hasErrorStatus(error, 401)).toBe(true)
    expect(fetchAs).not.toHaveBeenCalled()
  })
})

import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import OnboardingGate from "@/components/onboarding/OnboardingGate"
import { useTOSCheck } from "./useTOSCheck"
import { useTermsOfService } from "./useTermsOfService"

const mocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  fetch: vi.fn(),
  navigate: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetch,
  fetchDittoAPI: vi.fn(),
}))
vi.mock("@/hooks/useFriends", () => ({
  friendRequestsQueryKey: ["friend-requests"],
}))

// The gate also reads conversational_onboarding; this suite counts only the terms and
// status fetches, so flags come from the test double (all off).
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ pathname: "/", search: "" }),
  useNavigate: () => mocks.navigate,
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  useOnboardingProfile: () => ({
    profile: () => ({}),
    settled: () => true,
    unavailable: () => false,
  }),
}))
vi.mock("@/lib/onboardingLocalState", () => ({
  effectiveOnboardingProfile: () => ({ finished: true }),
}))

const terms = {
  id: 1,
  content: "Terms",
  version: "2.0",
  published_at: "2026-09-25",
}
const accepted = { has_accepted: true, tos_version: "2.0" }
const termsKey = ["termsOfService", undefined]
const statusKey = (uid = "user-1") => ["tosStatus", uid]
let client: QueryClient
let replies: Map<string, (body: unknown) => void>

beforeEach(() => {
  mocks.user = () => ({ uid: "user-1" })
  mocks.fetch.mockReset()
  mocks.navigate.mockReset()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(termsKey, terms)
  client.setQueryData(statusKey(), accepted)
  replies = new Map()
  mocks.fetch.mockImplementation(
    (url: string) => new Promise((resolve) => replies.set(url, resolve))
  )
})
afterEach(() => {
  cleanup()
  client.clear()
})

function renderShell(version?: string) {
  const fallback = vi.fn(() => <span>Loading shell</span>)
  const Shell = () => {
    // Match the always-mounted HomeScreen consent gate, whose getter traverses
    // both query resources before deciding whether another prompt may open.
    const check = useTOSCheck()
    const service = useTermsOfService(version)
    return (
      <div>
        <OnboardingGate />
        <span data-testid="prompt">{String(check.showTOS())}</span>
        <span data-testid="accepted">{String(check.hasAccepted)}</span>
        <span data-testid="status-known">
          {String(service.status !== null)}
        </span>
        <span data-testid="error">{service.error}</span>
        <span data-testid="pending">{String(service.statusLoading)}</span>
        <span data-testid="status">
          {String(service.status?.has_accepted ?? false)}
        </span>
        <textarea aria-label="Composer" />
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={fallback()}>
        <Shell />
      </Loading>
    </QueryClientProvider>
  ))
  return { ...view, fallback }
}

describe("terms startup query stability", () => {
  it.each(["terms", "status"])(
    "keeps the focused shell when cached %s refreshes",
    async (source) => {
      const view = renderShell()
      await waitFor(() => expect(replies.size).toBe(2))
      const textarea = view.getByRole("textbox")
      flush()
      expect(view.getByTestId("accepted").textContent).toBe("true")
      textarea.focus()
      view.fallback.mockClear()

      const path =
        source === "terms"
          ? "/api/v2/terms-of-service"
          : "/api/v2/users/user-1/tos-status"
      replies.get(path)!(
        source === "terms"
          ? { ...terms, content: "Updated terms text" }
          : { ...accepted, accepted_at: "2026-09-25" }
      )

      await waitFor(() =>
        expect(
          client.getQueryState(source === "terms" ? termsKey : statusKey())
            ?.fetchStatus
        ).toBe("idle")
      )
      flush()
      expect(view.fallback).not.toHaveBeenCalled()
      flush()
      expect(view.getByRole("textbox")).toBe(textarea)
      flush()
      expect(document.activeElement).toBe(textarea)
      flush()
      expect(view.getByTestId("accepted").textContent).toBe("true")
    }
  )

  it("does not prompt from a persisted rejection before the server confirms it", async () => {
    client.setQueryData(statusKey(), { has_accepted: false }, { updatedAt: 1 })
    const view = renderShell()
    await waitFor(() => expect(replies.size).toBe(2))
    expect(view.getByTestId("prompt").textContent).toBe("false")
    expect(mocks.navigate).not.toHaveBeenCalled()

    replies.get("/api/v2/users/user-1/tos-status")!(accepted)
    replies.get("/api/v2/terms-of-service")!(terms)
    await waitFor(() =>
      expect(view.getByTestId("accepted").textContent).toBe("true")
    )
    expect(view.getByTestId("prompt").textContent).toBe("false")
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("prompts when fresh terms and status confirm acceptance is missing", async () => {
    client.setQueryData(statusKey(), { has_accepted: false }, { updatedAt: 1 })
    const view = renderShell()
    await waitFor(() => expect(replies.size).toBe(2))
    replies.get("/api/v2/users/user-1/tos-status")!({ has_accepted: false })
    replies.get("/api/v2/terms-of-service")!(terms)
    await waitFor(() =>
      expect(view.getByTestId("prompt").textContent).toBe("true")
    )
  })

  it.each(["terms", "status"])(
    "settles a failed %s lookup without prompting from cached rejection",
    async (source) => {
      client.setQueryData(statusKey(), { has_accepted: false })
      const view = renderShell()
      await waitFor(() => expect(replies.size).toBe(2))
      // Settle the real query observer in its terminal error state without
      // waiting through TanStack's retry backoff.
      const key = source === "terms" ? termsKey : statusKey()
      client
        .getQueryCache()
        .find({ queryKey: key })!
        .setState({
          status: "error",
          error: new Error("offline"),
          fetchStatus: "idle",
        })
      await waitFor(() =>
        expect(view.getByTestId("error").textContent).toBe("offline")
      )
      expect(view.getByTestId("pending").textContent).toBe("false")
      expect(view.getByTestId("prompt").textContent).toBe("false")
      expect(mocks.navigate).not.toHaveBeenCalled()
    }
  )

  it("settles unaccepted status with cached immutable versioned terms", async () => {
    client.setQueryData(["termsOfService", "2.0"], terms)
    client.setQueryData(statusKey(), { has_accepted: false })
    const view = renderShell("2.0")
    await waitFor(() => expect(replies.size).toBe(2))
    expect(replies.has("/api/v2/terms-of-service/2.0")).toBe(false)
    replies.get("/api/v2/users/user-1/tos-status")!({ has_accepted: false })
    await waitFor(() =>
      expect(view.getByTestId("status-known").textContent).toBe("true")
    )
    expect(view.getByTestId("pending").textContent).toBe("false")
  })

  it("does not re-enter initial loading while confirmed-unaccepted status refreshes", async () => {
    client.setQueryData(statusKey(), { has_accepted: false })
    const view = renderShell()
    await waitFor(() => expect(replies.size).toBe(2))
    replies.get("/api/v2/users/user-1/tos-status")!({ has_accepted: false })
    replies.get("/api/v2/terms-of-service")!(terms)
    await waitFor(() =>
      expect(view.getByTestId("pending").textContent).toBe("false")
    )
    await waitFor(() =>
      expect(view.getByTestId("status-known").textContent).toBe("true")
    )
    void client.refetchQueries({ queryKey: statusKey() })
    await waitFor(() =>
      expect(client.getQueryState(statusKey())?.fetchStatus).toBe("fetching")
    )
    await waitFor(() =>
      expect(view.getByTestId("status-known").textContent).toBe("false")
    )
    expect(view.getByTestId("pending").textContent).toBe("false")
  })

  it("adopts an authoritative unaccepted status", async () => {
    const view = renderShell()
    await waitFor(() => expect(replies.size).toBe(2))
    replies.get("/api/v2/users/user-1/tos-status")!({ has_accepted: false })
    await waitFor(() =>
      expect(view.getByTestId("accepted").textContent).toBe("false")
    )
    flush()
    expect(view.getByTestId("status").textContent).toBe("false")
  })

  it("requires acceptance again when the current terms version changes", async () => {
    const view = renderShell()
    await waitFor(() => expect(replies.size).toBe(2))
    flush()
    expect(view.getByTestId("accepted").textContent).toBe("true")

    replies.get("/api/v2/terms-of-service")!({ ...terms, version: "3.0" })

    await waitFor(() =>
      expect(view.getByTestId("accepted").textContent).toBe("false")
    )
    replies.get("/api/v2/users/user-1/tos-status")!(accepted)
    await waitFor(() =>
      expect(view.getByTestId("prompt").textContent).toBe("true")
    )
    // The old acceptance still exists, but no longer covers current terms.
    flush()
    await waitFor(() =>
      expect(view.getByTestId("status").textContent).toBe("true")
    )
  })

  it("does not expose the previous account's acceptance while the new status is pending", async () => {
    const [user, setUser] = createSignal({ uid: "user-1" })
    mocks.user = user
    const view = renderShell()
    await waitFor(() =>
      expect(view.getByTestId("accepted").textContent).toBe("true")
    )
    setUser({ uid: "user-2" })
    flush()
    await waitFor(() =>
      expect(view.getByTestId("pending").textContent).toBe("true")
    )
    flush()
    expect(view.getByTestId("accepted").textContent).toBe("false")
    flush()
    expect(view.getByTestId("status").textContent).toBe("false")
  })
})

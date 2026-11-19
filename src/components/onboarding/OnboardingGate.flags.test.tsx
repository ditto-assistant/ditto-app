/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FEATURES_RETRY_DELAYS_MS } from "@/hooks/useFeatures"
import OnboardingGate from "./OnboardingGate"

/**
 * DITTO-3012: a fresh account on production met the legacy welcome modal
 * instead of Ditto's chat setup. Its first flags request failed in the
 * browser; `useFeatures` cached the fallback's empty map as a success; the
 * gate read conversational onboarding as off and opened `WelcomeGateModal`,
 * whose accept records setup as complete, so the account never got chat
 * setup. These tests run the real flags query (only the network is mocked)
 * under the gate.
 */

type Flags = { features: Record<string, boolean> }

const { fetchAPI, welcomeRendered, navigate } = vi.hoisted(() => ({
  fetchAPI: vi.fn(),
  welcomeRendered: vi.fn(),
  navigate: vi.fn(),
}))
// Set before each mount; one account per test (a fresh uid per test keeps
// the onboarding module state of one test out of the next). A signal, so a
// test can switch accounts in-app under the mounted gate.
const [uid, setUid] = createSignal("gate-fresh-1")
const useAccount = (next: string) => {
  setUid(next)
  flush()
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: uid(), providerData: [] }),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetchAPI }))
vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ pathname: "/", search: "" }),
  useNavigate: () => navigate,
}))
// A fresh, verified account: it has never accepted any Terms version...
vi.mock("@/hooks/useTermsOfService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useTermsOfService")>()),
  useTermsOfService: () => ({
    status: { has_accepted: false, ever_accepted: false },
    tos: { id: 2, version: "2.0", content: "", published_at: "" },
  }),
}))
// ...and no setup record.
vi.mock("@/hooks/useOnboardingProfile", async () => {
  const { EMPTY_ONBOARDING_PROFILE } = await import("@/api/onboardingProfile")
  return {
    useOnboardingProfile: () => ({
      profile: () => EMPTY_ONBOARDING_PROFILE,
      settled: () => true,
      unavailable: () => false,
    }),
  }
})
vi.mock("./WelcomeModal", () => ({
  WelcomeGateModal: (props: { needsTerms: boolean }) => {
    welcomeRendered()
    return (
      <div
        data-testid="welcome-modal"
        data-needs-terms={String(props.needsTerms)}
      />
    )
  },
}))
vi.mock("./ConversationalOnboardingController", () => ({
  default: (props: { mode: string }) => (
    <div data-testid="conversational-setup" data-mode={props.mode} />
  ),
}))

/**
 * Route the gate's requests: the flags as given (per signed-in account), and
 * no conversations.
 */
const serve = (flags: (account?: string) => Promise<Flags>) => {
  const flagCalls = { count: 0 }
  fetchAPI.mockImplementation(
    async (
      url: string,
      _schema: unknown,
      options?: { user?: { uid?: string } }
    ) => {
      if (url === "/api/v5/features") {
        flagCalls.count += 1
        return flags(options?.user?.uid)
      }
      if (url.endsWith("/conversation-count")) return { count: 0 }
      throw new Error(`unexpected request ${url}`)
    }
  )
  return flagCalls
}

const mountGate = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <OnboardingGate />
    </QueryClientProvider>
  ))
  return client
}

afterEach(() => {
  cleanup()
  fetchAPI.mockReset()
  welcomeRendered.mockReset()
  navigate.mockReset()
  globalThis.localStorage?.clear()
  flush()
})

describe("OnboardingGate when the flags request fails first", () => {
  it("waits for a real answer and opens chat setup, never the legacy welcome", async () => {
    useAccount("gate-fresh-1")
    let failures = 1
    const flagCalls = serve(async () => {
      if (failures-- > 0) throw new Error("Failed to fetch")
      return {
        features: { conversational_onboarding: true, chat_onboarding: true },
      }
    })
    mountGate()

    // The first re-read runs a second after the failure.
    const setup = await screen.findByTestId(
      "conversational-setup",
      {},
      { timeout: 3_000 }
    )
    expect(setup.getAttribute("data-mode")).toBe("onboarding")
    // The failed request was re-read rather than taken as "every flag off".
    expect(flagCalls.count).toBe(2)
    expect(screen.queryByTestId("welcome-modal")).toBeNull()
    expect(welcomeRendered).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it("still asks for the Terms when every re-read of the flags fails", async () => {
    // A fresh account must never be left with no consent step: once the
    // bounded re-reads are spent, the gate goes ahead on what it has, and
    // the welcome carries the Terms. Before that it only waits.
    useAccount("gate-fresh-3")
    vi.useFakeTimers()
    try {
      const flagCalls = serve(async () => {
        throw new Error("Failed to fetch")
      })
      mountGate()
      const settle = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms)
        flush()
        await vi.advanceTimersByTimeAsync(0)
        flush()
      }

      await settle(0)
      const retries = FEATURES_RETRY_DELAYS_MS.length
      // Up to the last re-read, nothing is decided.
      for (const delay of FEATURES_RETRY_DELAYS_MS.slice(0, -1))
        await settle(delay)
      expect(screen.queryByTestId("welcome-modal")).toBeNull()
      expect(screen.queryByTestId("conversational-setup")).toBeNull()

      await settle(FEATURES_RETRY_DELAYS_MS[retries - 1])
      await settle(0)
      const welcome = screen.getByTestId("welcome-modal")
      expect(welcome.getAttribute("data-needs-terms")).toBe("true")
      expect(flagCalls.count).toBe(retries + 1)
      expect(navigate).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("replaces that welcome with chat setup when a later fetch answers", async () => {
    // The welcome the gate fell back to must not stay up beside chat setup
    // once the flags do answer: consent would be asked for twice.
    useAccount("gate-fresh-4")
    vi.useFakeTimers()
    try {
      let online = false
      serve(async () => {
        if (!online) throw new Error("Failed to fetch")
        return {
          features: { conversational_onboarding: true, chat_onboarding: true },
        }
      })
      const client = mountGate()
      const settle = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms)
        flush()
        await vi.advanceTimersByTimeAsync(0)
        flush()
      }
      await settle(0)
      for (const delay of FEATURES_RETRY_DELAYS_MS) await settle(delay)
      await settle(0)
      expect(screen.getByTestId("welcome-modal")).toBeTruthy()

      online = true
      await client.refetchQueries({
        queryKey: ["features", uid()],
        exact: true,
      })
      await settle(0)
      await settle(0)
      expect(
        screen.getByTestId("conversational-setup").getAttribute("data-mode")
      ).toBe("onboarding")
      expect(screen.queryByTestId("welcome-modal")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("a real answer with conversational onboarding off still opens the welcome", async () => {
    // The kill switch: a real map that turns the flag off keeps the legacy
    // first run.
    useAccount("gate-fresh-2")
    const flagCalls = serve(async () => ({
      features: { conversational_onboarding: false, chat_onboarding: true },
    }))
    mountGate()

    const welcome = await screen.findByTestId(
      "welcome-modal",
      {},
      { timeout: 3_000 }
    )
    // The welcome carries the Terms this account still owes.
    expect(welcome.getAttribute("data-needs-terms")).toBe("true")
    expect(screen.queryByTestId("conversational-setup")).toBeNull()
    expect(flagCalls.count).toBe(1)
    await waitFor(() => expect(navigate).not.toHaveBeenCalled())
  })

  it("keeps each account's welcome to that account across an in-app switch", async () => {
    // Account A is given the welcome (its real flags turn chat setup off);
    // B is met in chat setup. A's welcome, and its consent, must not sit
    // over B's setup, and it comes back, still unanswered, with A.
    const a = "gate-switch-a"
    const b = "gate-switch-b"
    useAccount(a)
    serve(async (account) => ({
      features: {
        conversational_onboarding: account !== a,
        chat_onboarding: true,
      },
    }))
    mountGate()
    await screen.findByTestId("welcome-modal", {}, { timeout: 3_000 })

    useAccount(b)
    await screen.findByTestId("conversational-setup", {}, { timeout: 3_000 })
    expect(screen.queryByTestId("welcome-modal")).toBeNull()

    useAccount(a)
    await screen.findByTestId("welcome-modal", {}, { timeout: 3_000 })
    expect(screen.queryByTestId("conversational-setup")).toBeNull()
  })
})

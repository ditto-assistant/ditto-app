import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AutoTopUp } from "@/api/autoTopUp"
import { peekCardAskHandoff } from "@/lib/billingHandoff"
import type { Memory } from "@/types/memory"
import { setTestFlags } from "@/test/featureFlags"
import { setConversationalOnboarding } from "./conversationalOnboardingState"
import OnboardingBillingAsk from "./OnboardingBillingAsk"
import OnboardingBillingCard from "./OnboardingBillingCard"

const api = vi.hoisted(() => ({
  getAutoTopUp: vi.fn(),
  setupAutoTopUp: vi.fn(),
  updateAutoTopUp: vi.fn(),
  getResourceSubscription: vi.fn(),
  patch: vi.fn(),
  notifyError: vi.fn(),
  native: false,
  threadId: null as string | null,
}))
vi.mock("@/api/autoTopUp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/autoTopUp")>()),
  getAutoTopUp: api.getAutoTopUp,
  setupAutoTopUp: api.setupAutoTopUp,
  updateAutoTopUp: api.updateAutoTopUp,
}))
vi.mock("@/api/resourceSubscriptions", () => ({
  getResourceSubscription: api.getResourceSubscription,
}))
vi.mock("@/lib/errors", () => ({ notifyError: api.notifyError }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => api.native }))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => api.threadId,
    sessions: () => [],
    sidebarAgents: () => [],
  }),
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({ isActive: () => false }),
}))
const account = { planTier: 0, subscriptionStatus: "free", balance: 0 }
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isSuccess: true, isRefetchError: false, data: account }),
}))

const chat = vi.hoisted(() => ({
  messages: (): unknown[] => [],
  streaming: (): unknown => null,
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    messages: () => chat.messages(),
    streamingAssistant: () => chat.streaming(),
    hasActivePendingMessage: () => false,
  }),
}))
const record = vi.hoisted(() => ({
  steps: {} as Record<string, string>,
  completedAt: "" as string | null,
  fetched: true,
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  useOnboardingProfile: () => ({
    query: {
      get isFetchedAfterMount() {
        return record.fetched
      },
    },
    unavailable: () => false,
    profile: () => ({
      exists: true,
      steps: record.steps,
      completedAt: record.completedAt,
      dismissedAt: null,
    }),
  }),
  usePatchOnboardingProfile: () => ({ mutate: api.patch }),
}))

const off: AutoTopUp = {
  enabled: false,
  amountCents: 2500,
  thresholdCents: 500,
  monthlyBudgetCents: 0,
  monthlySpentCents: 0,
  monthlyReservedCents: 0,
  pending: false,
  status: "disabled",
  paymentMethodReady: false,
  minimumAmountCents: 500,
  processingFeeCents: 103,
  processingFeeAccepted: false,
}
const answer: Memory = {
  id: "m1",
  timestamp: new Date(),
  input: [{ type: "text", content: "Hi" }],
  output: [{ type: "text", content: "Here is a plan." }],
}

let client: QueryClient
const mount = (ui = () => <OnboardingBillingCard uid="u1" />) =>
  render(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))
const card = () => screen.queryByTestId("onboarding-billing-card")
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  account.balance = 980_000_000
  account.planTier = 0
  api.native = false
  api.threadId = null
  api.getAutoTopUp.mockResolvedValue(off)
  api.getResourceSubscription.mockResolvedValue({ planKey: "free" })
  api.patch.mockResolvedValue({})
  record.steps = { "chat-consent": "completed" }
  record.completedAt = new Date().toISOString()
  record.fetched = true
  chat.messages = () => [answer]
  chat.streaming = () => null
  setTestFlags({ onboarding_card_top_up: true })
  vi.stubEnv("VITE_SIMULATOR", "")
})
afterEach(() => {
  setConversationalOnboarding(null, { teardown: true })
  vi.unstubAllEnvs()
})

describe("OnboardingBillingCard (DITTO-2144)", () => {
  it("waits for Ditto's reply to finish, then asks and stays", async () => {
    const [streaming, setStreaming] = createSignal<unknown>({ id: "s" })
    chat.streaming = streaming
    mount()
    await settle()
    expect(card()).toBeNull()
    expect(api.getAutoTopUp).not.toHaveBeenCalled()

    setStreaming(null)
    flush()
    await waitFor(() => expect(card()).not.toBeNull())
    expect(card()).toHaveTextContent("Saving a card never enables charges")

    // The next turn does not take it away.
    setStreaming({ id: "s2" })
    flush()
    expect(card()).not.toBeNull()
  })

  it("stays out of the way while a setup step is open", async () => {
    setConversationalOnboarding({ uid: "u1", stage: "chat" })
    mount()
    await settle()
    expect(card()).toBeNull()
    setConversationalOnboarding(null)
    flush()
    await waitFor(() => expect(card()).not.toBeNull())
  })

  it("never acts on a cached setup record", async () => {
    record.fetched = false
    mount()
    await settle()
    expect(card()).toBeNull()
  })

  it.each([
    ["a card is saved already", () => ({ ...off, paymentMethodReady: true })],
    [
      "auto top-up is on",
      () => ({
        ...off,
        enabled: true,
        status: "ready",
        paymentMethodReady: true,
      }),
    ],
    ["purchases are paused", () => ({ ...off, status: "unavailable" })],
  ])("does not ask when %s", async (_name, config) => {
    api.getAutoTopUp.mockResolvedValue(config())
    mount()
    await waitFor(() => expect(api.getAutoTopUp).toHaveBeenCalled())
    await settle()
    expect(card()).toBeNull()
  })

  it("does not ask an account that pays, or one it cannot read", async () => {
    api.getResourceSubscription.mockResolvedValue({ planKey: "plus" })
    const first = mount()
    await settle()
    expect(card()).toBeNull()
    first.unmount()

    client.clear()
    api.getResourceSubscription.mockRejectedValue(new Error("down"))
    mount()
    await settle()
    expect(card()).toBeNull()
  })

  it("ends for good on Not now, even when saving the answer fails", async () => {
    api.patch.mockRejectedValue(new Error("offline"))
    mount()
    await waitFor(() => expect(card()).not.toBeNull())
    fireEvent.click(screen.getByTestId("onboarding-billing-skip"))
    await waitFor(() => expect(card()).toBeNull())
    expect(api.patch).toHaveBeenCalledWith({ steps: { billing: "skipped" } })
    await waitFor(() => expect(api.notifyError).toHaveBeenCalled())
    expect(card()).toBeNull()
    expect(api.setupAutoTopUp).not.toHaveBeenCalled()
    expect(api.updateAutoTopUp).not.toHaveBeenCalled()
  })

  it("saves a card without enabling anything and comes back to Main", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    try {
      api.setupAutoTopUp.mockResolvedValue({ url: "https://stripe.test/s" })
      mount()
      await waitFor(() => expect(card()).not.toBeNull())
      fireEvent.click(screen.getByTestId("onboarding-billing-primary"))
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith("https://stripe.test/s")
      )
    } finally {
      vi.unstubAllGlobals()
    }
    expect(api.setupAutoTopUp).toHaveBeenCalledWith(undefined, "/chat")
    expect(api.updateAutoTopUp).not.toHaveBeenCalled()
    expect(api.patch).not.toHaveBeenCalled()
    expect(peekCardAskHandoff("u1")).toBe(true)
  })

  it("offers auto top-up instead of a second card setup once a late save lands", async () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() })
    try {
      api.setupAutoTopUp.mockResolvedValue({ url: "https://stripe.test/s" })
      mount()
      await waitFor(() => expect(card()).not.toBeNull())
      const primary = () => screen.getByTestId("onboarding-billing-primary")
      fireEvent.click(primary())
      await waitFor(() => expect(api.setupAutoTopUp).toHaveBeenCalledOnce())
      await waitFor(() => expect(primary()).toBeEnabled())

      api.getAutoTopUp.mockResolvedValue({ ...off, paymentMethodReady: true })
      fireEvent.click(primary())
      await waitFor(() => expect(card()).toHaveAttribute("data-stage", "auto"))
    } finally {
      vi.unstubAllGlobals()
    }
    expect(api.setupAutoTopUp).toHaveBeenCalledOnce()
    expect(api.updateAutoTopUp).not.toHaveBeenCalled()
  })

  describe("back from Stripe", () => {
    beforeEach(() => {
      sessionStorage.setItem("ditto.cardAskHandoff:u1", String(Date.now()))
    })

    it("does not ask for the card again while Stripe reports it", async () => {
      mount()
      await waitFor(() => expect(api.getAutoTopUp).toHaveBeenCalled())
      await settle()
      expect(card()).toBeNull()
    })

    it("shows the amounts, the immediate charge and the authorization before consent", async () => {
      api.getAutoTopUp.mockResolvedValue({ ...off, paymentMethodReady: true })
      api.updateAutoTopUp.mockResolvedValue({
        ...off,
        enabled: true,
        status: "ready",
        paymentMethodReady: true,
      })
      mount()
      await waitFor(() => expect(card()).toHaveAttribute("data-stage", "auto"))
      expect(card()).toHaveTextContent(
        "When your balance is below $5, Ditto adds $5 of credits so your work keeps going. Each time, your card is charged $5.98 plus any tax, which includes a $0.98 processing fee."
      )
      expect(
        screen.getByTestId("onboarding-billing-charge-now")
      ).toHaveTextContent(
        /Your balance is \$0\.98, so the first \$5\.98 charge, plus any tax, happens as soon as you turn this on/
      )
      expect(
        screen.getByTestId("onboarding-billing-authorization")
      ).toHaveTextContent(
        /you authorize Ditto to charge your saved card automatically, including while you're away, up to \$20 each calendar month, fees and tax included/
      )
      expect(api.updateAutoTopUp).not.toHaveBeenCalled()

      fireEvent.click(screen.getByTestId("onboarding-billing-primary"))
      await waitFor(() =>
        expect(api.patch).toHaveBeenCalledWith({
          steps: { billing: "completed" },
        })
      )
      expect(api.updateAutoTopUp).toHaveBeenCalledWith({
        enabled: true,
        amountCents: 500,
        thresholdCents: 500,
        monthlyBudgetCents: 2000,
        acceptProcessingFee: true,
      })
      expect(card()).toBeNull()
      expect(peekCardAskHandoff("u1")).toBe(false)
    })

    it("says nothing about an immediate charge above the threshold", async () => {
      account.balance = 6_000_000_000
      api.getAutoTopUp.mockResolvedValue({ ...off, paymentMethodReady: true })
      mount()
      await waitFor(() => expect(card()).toHaveAttribute("data-stage", "auto"))
      expect(screen.queryByTestId("onboarding-billing-charge-now")).toBeNull()
    })

    it("keeps the card saved and enables nothing on Not now", async () => {
      api.getAutoTopUp.mockResolvedValue({ ...off, paymentMethodReady: true })
      mount()
      await waitFor(() => expect(card()).toHaveAttribute("data-stage", "auto"))
      fireEvent.click(screen.getByTestId("onboarding-billing-skip"))
      await waitFor(() => expect(card()).toBeNull())
      expect(api.updateAutoTopUp).not.toHaveBeenCalled()
      expect(api.patch).toHaveBeenCalledWith({ steps: { billing: "skipped" } })
    })
  })
})

describe("OnboardingBillingAsk", () => {
  it("mounts the card in the person's own Main", async () => {
    mount(() => <OnboardingBillingAsk personal />)
    await waitFor(() => expect(card()).not.toBeNull())
  })

  it.each([
    ["the flag is off", () => setTestFlags({}), true],
    ["this is a native build", () => void (api.native = true), true],
    ["another chat is open", () => void (api.threadId = "t-2"), true],
    ["a shared Space is open", () => undefined, false],
  ])("does nothing when %s", async (_name, arrange, personal) => {
    arrange()
    flush()
    mount(() => <OnboardingBillingAsk personal={personal} />)
    await settle()
    expect(card()).toBeNull()
    expect(api.getAutoTopUp).not.toHaveBeenCalled()
  })
})

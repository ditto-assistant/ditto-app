import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import PartnerStorefront from "./PartnerStorefront"
const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  start: vi.fn(),
  signedIn: false,
}))
vi.mock("@solidjs/router", () => ({
  useParams: () => ({ id: "pilot" }),
  useNavigate: () => mocks.navigate,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.signedIn ? { uid: "buyer" } : null),
    isLoading: () => false,
  }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))
vi.mock("@/api/partnerStorefront", () => ({
  getStorePage: async () => ({
    monthlyCents: 9700,
    flexAvailable: true,
    flexCents: 500,
    showcase: {
      headline: "Run your practice",
      builtByName: "Studio",
      summary: "Client intake",
      highlights: [],
    },
    spaces: [{ agents: 2, workflows: 1, schedules: 0, docs: 3 }],
  }),
  installedGraphs: async () => ({
    knowledgeGraphs: [
      {
        companySlug: "practice",
        mode: "company",
        canRead: true,
        isCompanyMain: false,
        name: "Intake",
        alias: "practice/intake",
      },
      {
        companySlug: "other",
        mode: "company",
        canRead: true,
        isCompanyMain: false,
        name: "Other",
        alias: "other/docs",
      },
      {
        companySlug: "practice",
        mode: "company",
        canRead: false,
        isCompanyMain: false,
        name: "Hidden",
        alias: "practice/hidden",
      },
    ],
  }),
  startSetup: mocks.start,
}))
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PartnerStorefront />
    </QueryClientProvider>
  ))
  return client
}
beforeEach(() => {
  mocks.signedIn = false
  mocks.start.mockReset()
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  history.replaceState(null, "", "/")
})
it("preserves the storefront through signup without provisioning", async () => {
  mount()
  fireEvent.click(await screen.findByText("Sign in or create account"))
  expect(
    screen.getByText("Space 1 · 2 agents · 3 documents · 1 workflow")
  ).toBeTruthy()
  expect(mocks.navigate).toHaveBeenCalledWith(
    "/login?redirect=%2Fbuild%2Fpilot"
  )
  expect(mocks.start).not.toHaveBeenCalled()
})
it("resumes only the signed-in buyer's checkout", async () => {
  mocks.signedIn = true
  sessionStorage.setItem("storefront:pilot:buyer", "Practice")
  mocks.start.mockResolvedValue({ slug: "practice" })
  const client = mount()
  // Setup must remain usable even if a graph refresh never settles.
  const refresh = vi
    .spyOn(client, "invalidateQueries")
    .mockImplementationOnce(() => new Promise<void>(() => {}))
  await waitFor(() =>
    expect(mocks.start).toHaveBeenCalledWith("pilot", "Practice", true, "buyer")
  )
  expect(await screen.findByText("Your organization is ready")).toBeTruthy()
  expect(refresh).toHaveBeenCalledWith({
    queryKey: ["accessibleKnowledgeGraphs"],
    refetchType: "all",
  })
  refresh.mockRestore()
  fireEvent.click(await screen.findByText("Open Intake"))
  expect(mocks.navigate).toHaveBeenCalledWith("/?graph=practice%2Fintake")
  expect(screen.queryByText("Open Other")).toBeNull()
  expect(screen.queryByText("Open Hidden")).toBeNull()
  expect(sessionStorage.getItem("storefront:pilot:buyer")).toBeNull()
  await client.invalidateQueries({ queryKey: ["partner-storefront", "pilot"] })
  expect(screen.getByText("Your organization is ready")).toBeTruthy()
  expect(mocks.start).toHaveBeenCalledTimes(1)
})
it("does not provision a canceled checkout", async () => {
  mocks.signedIn = true
  history.replaceState(null, "", "/build/pilot?canceled=true")
  sessionStorage.setItem("storefront:pilot:buyer", "Practice")
  mount()
  expect(await screen.findByText(/Checkout canceled/)).toBeTruthy()
  expect(mocks.start).not.toHaveBeenCalled()
})
it("does not resume another account's saved purchase", async () => {
  mocks.signedIn = true
  sessionStorage.setItem("storefront:pilot:other", "Practice")
  mount()
  expect(await screen.findByText("Start setup")).toBeTruthy()
  expect(mocks.start).not.toHaveBeenCalled()
})

it("renders ordered branded sections, connector disclosure and an expandable FAQ", async () => {
  const { StorePitch } = await import("./StorePitch")
  render(() => (
    <StorePitch
      spaces={[{ agents: 1, docs: 0, workflows: 0, schedules: 0 }]}
      showcase={{
        headline: "Your team",
        summary: "Get ready",
        builtByName: "Acme",
        theme: "clay",
        ctaLabel: "Get started",
        subtitle: "Studio",
        highlights: [],
        showOrgStats: false,
        demos: [
          {
            title: "Prepare",
            prompt: "What is next?",
            response: "Set the agenda.",
            agent: "Coordinator",
          },
          {
            title: "Follow up",
            prompt: "Can you summarize?",
            response: "Your next step is to book a room.",
            agent: "Coordinator",
          },
        ],
        testimonials: [
          {
            quote: "A sample quote for the preview.",
            attribution: "Fictional user",
          },
        ],
        sections: [
          {
            kind: "connectors",
            title: "Your stack",
            items: [
              { title: "Slack", description: "Discuss progress" },
              { title: "Gmail", description: "Prepare replies" },
              { title: "Google Calendar", description: "Schedule meetings" },
            ],
          },
          {
            kind: "agents",
            title: "Your agents",
            items: [
              {
                title: "Coordinator",
                description: "Prepare agendas",
                avatar: { variant: 0, color: "sky", shape: "ears" },
              },
            ],
          },
          {
            kind: "faq",
            title: "Answers",
            items: [
              { title: "Can I edit it?", description: "Yes, after setup." },
            ],
          },
        ],
      }}
    />
  ))
  expect(
    screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
  ).toEqual(["See it in action", "Your stack", "Your agents", "Answers"])
  expect(
    document.querySelectorAll('[data-kind="connectors"] article img').length
  ).toBe(2)
  expect(
    document.querySelector(
      '[data-kind="agents"] [data-pixel-color="sky"][data-pixel-shape="ears"]'
    )
  ).toBeTruthy()
  expect(screen.getByText("Fictional user")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Follow up" }))
  expect(
    await screen.findByText("Your next step is to book a room.")
  ).toBeTruthy()

  expect(screen.getByText(/Connect your own accounts/)).toBeTruthy()
  expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy()
  const question = screen.getByText("Can I edit it?")
  fireEvent.click(question)
  await waitFor(() => expect(question.closest("details")?.open).toBe(true))
})
it("keeps personal setup separate and requires an explicit refill choice", async () => {
  mocks.signedIn = true
  mocks.start
    .mockResolvedValueOnce({
      quote: {
        quoteId: "q",
        grossCents: 500,
        feeReserveCents: 0,
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        minimumAutoTopupBudgetCents: 3250,
      },
    })
    .mockResolvedValueOnce({ slug: "personal" })
  mount()
  fireEvent.click(await screen.findByText("Personal · Flex"))
  fireEvent.click(await screen.findByText("Start personal setup"))
  const refill = (await screen.findByRole("checkbox")) as HTMLInputElement
  expect(refill.checked).toBe(false)
  expect(mocks.start).toHaveBeenCalledWith("pilot", "", false, "buyer", {
    personal: true,
  })
  fireEvent.click(refill)
  const input = await screen.findByLabelText("Monthly refill limit (USD)")
  fireEvent.input(input, { target: { value: "3" } })
  await waitFor(() =>
    expect(
      (
        screen
          .getByText("Continue to Stripe")
          .closest("button") as HTMLButtonElement
      ).disabled
    ).toBe(true)
  )
  fireEvent.input(input, { target: { value: "40" } })
  await waitFor(() =>
    expect(
      (
        screen
          .getByText("Continue to Stripe")
          .closest("button") as HTMLButtonElement
      ).disabled
    ).toBe(false)
  )
  fireEvent.click(screen.getByText("Continue to Stripe"))
  expect(await screen.findByText("Your personal copy is ready")).toBeTruthy()
  expect(mocks.start).toHaveBeenLastCalledWith("pilot", "", false, "buyer", {
    personal: true,
    quoteId: "q",
    autoTopup: {
      consent: true,
      amountCents: 2500,
      thresholdCents: 200,
      monthlyBudgetCents: 4000,
    },
  })
})
it("authorizes $5 refills at the exact charge when the quote offers them", async () => {
  mocks.signedIn = true
  mocks.start
    .mockResolvedValueOnce({
      quote: {
        quoteId: "q",
        grossCents: 500,
        feeReserveCents: 0,
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        minimumAutoTopupBudgetCents: 3250,
        minimumAutoTopupAmountCents: 500,
        autoTopupProcessingFeeCents: 98,
        minimumAutoTopupBudgetWithFeeCents: 778,
      },
    })
    .mockResolvedValueOnce({ slug: "personal" })
  mount()
  fireEvent.click(await screen.findByText("Personal · Flex"))
  fireEvent.click(await screen.findByText("Start personal setup"))
  fireEvent.click(
    await screen.findByRole("checkbox", {
      name: /automatically charge \$5\.98 \(\$5 of credits plus a \$0\.98 processing fee\) plus applicable tax when my balance falls below \$2/,
    })
  )
  const input = await screen.findByLabelText("Monthly refill limit (USD)")
  expect(screen.getByText(/Enter \$\s*7\.78 to \$10,000/)).toBeTruthy()
  fireEvent.input(input, { target: { value: "20" } })
  await waitFor(() => expect(input).toHaveValue("20"))
  fireEvent.click(screen.getByText("Continue to Stripe"))
  expect(await screen.findByText("Your personal copy is ready")).toBeTruthy()
  expect(mocks.start).toHaveBeenLastCalledWith("pilot", "", false, "buyer", {
    personal: true,
    quoteId: "q",
    autoTopup: {
      consent: true,
      amountCents: 500,
      thresholdCents: 200,
      monthlyBudgetCents: 2000,
      acceptProcessingFee: true,
    },
  })
})
it("resumes a personal deposit without creating an organization", async () => {
  mocks.signedIn = true
  sessionStorage.setItem("storefront:pilot:buyer:personal", "pending")
  mocks.start.mockResolvedValueOnce({ slug: "personal" })
  mount()
  expect(await screen.findByText("Your personal copy is ready")).toBeTruthy()
  expect(mocks.start).toHaveBeenCalledWith("pilot", "", true, "buyer", {
    personal: true,
  })
})

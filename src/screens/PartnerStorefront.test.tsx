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
    showcase: {
      headline: "Run your practice",
      builtByName: "Studio",
      summary: "Client intake",
      highlights: [],
    },
    spaces: [{ agents: 2, workflows: 1, schedules: 0, docs: 3 }],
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
  await waitFor(() =>
    expect(mocks.start).toHaveBeenCalledWith("pilot", "Practice", true, "buyer")
  )
  expect(await screen.findByText("Your organization is ready")).toBeTruthy()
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

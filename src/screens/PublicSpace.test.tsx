import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PublicSpace from "./PublicSpace"

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  fetch: vi.fn(),
  subscribe: vi.fn(),
  signedIn: false,
}))
vi.mock("@solidjs/router", () => ({ useNavigate: () => mocks.navigate }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.signedIn ? { uid: "visitor" } : null),
    isLoading: () => false,
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
vi.mock("@/hooks/useKnowledgeGraphs", () => ({
  useSubscribeKnowledgeGraph: () => ({
    mutate: mocks.subscribe,
    isPending: false,
    isSuccess: false,
  }),
}))

function visit() {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <PublicSpace handle="@heydittoai/novelty-search" />
    </QueryClientProvider>
  ))
}
describe("public Space", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.signedIn = false
    mocks.fetch.mockResolvedValue({
      title: "Novelty Search",
      description: "Weekly notes",
    })
    mocks.subscribe.mockResolvedValue({})
  })
  afterEach(cleanup)
  it("previews before login and keeps the selected Space", async () => {
    visit()
    await screen.findByText("Weekly notes")
    fireEvent.click(screen.getByText("Sign in to subscribe"))
    expect(mocks.navigate).toHaveBeenCalledWith(
      "/login?redirect=%2F%3Fsubscribe%3D%40heydittoai%2Fnovelty-search"
    )
    expect(mocks.subscribe).not.toHaveBeenCalled()
  })
  it("requires a click before subscribing to the exact child", async () => {
    mocks.signedIn = true
    visit()
    const button = await screen.findByText("Subscribe")
    expect(mocks.subscribe).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(mocks.subscribe).toHaveBeenCalledWith("heydittoai/novelty-search")
  })
  it("offers no subscription when the Space is unavailable", async () => {
    mocks.fetch.mockRejectedValue(new Error("not found"))
    visit()
    await screen.findByText("This Space is unavailable")
    expect(screen.queryByText("Sign in to subscribe")).toBeNull()
  })
})

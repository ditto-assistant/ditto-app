import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PublicSpace from "./PublicSpace"

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  fetch: vi.fn(),
  subscribe: vi.fn(),
  signedIn: false,
  graph: vi.fn(),
  list: [] as { alias: string; kgID: string; canRead: boolean }[],
  refresh: vi.fn(),
  search: "",
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ search: mocks.search }),
}))
vi.mock("@/components/space-graph/SpaceGraph", () => ({
  default: (props: { data: unknown }) => (
    <output>{JSON.stringify(props.data)}</output>
  ),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isSuccess: true,
    data: { knowledgeGraphs: mocks.list },
    refetch: mocks.refresh,
  }),
}))
vi.mock("@/lib/apiBase", () => ({
  getShareBaseURL: () => "https://share.heyditto.ai",
}))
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
    mocks.search = ""
    mocks.list = []
    mocks.refresh.mockResolvedValue({
      data: {
        knowledgeGraphs: [
          { alias: "@owner/novelty-search", kgID: "child", canRead: true },
        ],
      },
    })
    vi.stubGlobal("fetch", mocks.graph)
    mocks.graph.mockResolvedValue(Response.json({ nodes: [], edges: [] }))
    mocks.fetch.mockResolvedValue({
      title: "Novelty Search",
      description: "Weekly notes",
    })
    mocks.subscribe.mockResolvedValue({ kgId: "child" })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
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
    mocks.search = "?utm_source=x&graph=other"
    visit()
    const button = await screen.findByText("Subscribe")
    expect(mocks.subscribe).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(mocks.subscribe).toHaveBeenCalledWith("heydittoai/novelty-search")
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/?graph=%40owner%2Fnovelty-search&utm_source=x"
      )
    )
  })
  it.each(["@heydittoai/novelty-search", "heydittoai/novelty-search"])(
    "opens readable %s without subscribing again",
    async (alias) => {
      mocks.signedIn = true
      mocks.list = [{ alias, kgID: "child", canRead: true }]
      visit()
      fireEvent.click(await screen.findByText("Open Space"))
      expect(mocks.subscribe).not.toHaveBeenCalled()
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/?graph=" + encodeURIComponent(alias)
      )
    }
  )
  it("keeps the CTA usable on a failed anonymous graph request", async () => {
    mocks.graph.mockResolvedValueOnce(new Response(null, { status: 403 }))
    visit()
    fireEvent.click(await screen.findByText("Retry preview"))
    await screen.findByText("No published notes yet.")
    expect(mocks.graph.mock.calls[0][0].href).toBe(
      "https://share.heyditto.ai/api/public/graph?handle=heydittoai%2Fnovelty-search"
    )
    expect(mocks.graph.mock.calls[0][1]).toMatchObject({
      credentials: "omit",
      cache: "no-store",
    })
    expect(screen.getByText("Sign in to subscribe")).toBeTruthy()
  })
  it("passes only published endpoints to the renderer", async () => {
    mocks.graph.mockResolvedValueOnce(
      Response.json({
        nodes: [
          { id: "a", title: "Novelty" },
          { id: "b", title: "Evolution" },
        ],
        edges: [
          { src: "a", dst: "b" },
          { src: "a", dst: "hidden" },
        ],
      })
    )
    visit()
    const result = await screen.findByText(/Evolution/)
    expect(result.textContent).toContain('"dst":"b"')
    expect(result.textContent).not.toContain("hidden")
  })
  it("retries opening without repeating a successful subscription", async () => {
    mocks.signedIn = true
    mocks.refresh.mockResolvedValueOnce({ isError: true })
    visit()
    fireEvent.click(await screen.findByText("Subscribe"))
    await screen.findByRole("alert")
    fireEvent.click(screen.getByText("Open Space"))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1))
    expect(mocks.subscribe).toHaveBeenCalledTimes(1)
  })
  it("offers no subscription when the Space is unavailable", async () => {
    mocks.fetch.mockRejectedValue(new Error("not found"))
    visit()
    await screen.findByText("This Space is unavailable")
    expect(screen.queryByText("Sign in to subscribe")).toBeNull()
  })
})

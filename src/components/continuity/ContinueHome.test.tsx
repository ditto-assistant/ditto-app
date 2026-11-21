import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AgentJobSchema } from "@/api/agentJobs"
import { RecentArtifactSchema } from "@/api/agentArtifacts"
import { ContinueHomeContent } from "./ContinueHome"
const mocks = vi.hoisted(() => ({
  openThread: vi.fn(),
  openNewChat: vi.fn(),
  openMainAgent: vi.fn(),
  openMemories: vi.fn(),
  openAgentTasks: vi.fn(),
  openFiles: vi.fn(),
  viewArtifact: vi.fn(),
  requestSubjectView: vi.fn(),
  requestAgentTask: vi.fn(),
  refresh: vi.fn(async () => {}),
  chatEnabled: false,
  graph: { label: "Personal Space", kgID: "", ready: true },
  monthCardThrows: false,
  name: "Sam",
  empty: false,
  error: false,
  links: [] as unknown[],
  manyThreads: 0,
}))
vi.mock("@/lib/homeChatPreview", () => ({
  get homeChatPreviewEnabled() {
    return mocks.chatEnabled
  },
}))
vi.mock("./HomeChatWorkspace", () => ({
  HomeChatWorkspace: (props: {
    onFocusChange: (focused: boolean) => void
    onFilter: (ids: string[] | null) => void
    onHidden: (sections: string[]) => void
    sources: { id: string; kind: string; title: string }[]
  }) => (
    <div>
      <span data-testid="source-ids">
        {props.sources.map((source) => source.id).join(",")}
      </span>
      <button onClick={() => props.onFocusChange(true)}>Focus question</button>
      <button onClick={() => props.onFilter(["conversation:thread-a"])}>
        Filter conversations
      </button>
      <button onClick={() => props.onFilter(["link:l2"])}>
        Filter one link
      </button>
      <button onClick={() => props.onHidden(["link"])}>Hide links</button>
      <button
        onClick={() => {
          props.onFilter(null)
          props.onFocusChange(false)
        }}
      >
        Return Home
      </button>
    </div>
  ),
}))
vi.mock("@/components/home/MonthCard", () => ({
  default: () => {
    if (mocks.monthCardThrows) throw new Error("card failed")
    return <section data-testid="home-month">This month</section>
  },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u" }) }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => mocks,
}))
vi.mock("@/hooks/useArtifactViewer", () => ({ useArtifactViewer: () => mocks }))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSubjectView: (...args: unknown[]) => mocks.requestSubjectView(...args),
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: (...args: unknown[]) => mocks.requestAgentTask(...args),
}))
// The links module has its own test (HomeLinks.test.tsx); here it is empty.
vi.mock("@/hooks/useHomeLinks", () => ({
  useHomeLinks: () => ({
    query: {
      get data() {
        return { recent: mocks.links, missed: [], sealed: false }
      },
      isSuccess: true,
      isRefetchError: false,
    },
    opened: vi.fn(),
    dismiss: vi.fn(),
  }),
}))
vi.mock("@/hooks/useContinueHome", () => ({
  useContinueHome: () => ({
    graph: () => mocks.graph,
    name: () => mocks.name,
    threads: () =>
      mocks.empty
        ? []
        : mocks.manyThreads
          ? Array.from({ length: mocks.manyThreads }, (_, i) => ({
              id: `thread-${i}`,
              title: `Thread ${i}`,
              updatedAt: "2026-11-04",
            }))
          : [
              {
                id: "thread-a",
                title: "Plan a garden",
                updatedAt: "2026-11-04",
              },
            ],
    worlds: () =>
      mocks.empty
        ? []
        : [
            {
              id: "world-a",
              subjectText: "The garden",
              description: "Seasonal planting and notes",
              pairCount: 3,
            },
          ],
    images: () =>
      mocks.empty
        ? []
        : [
            RecentArtifactSchema.parse({
              id: "photo-a",
              agentId: "main",
              path: "garden.png",
              title: "Garden sketch",
              previewURL: "https://storage.example/garden.png",
            }),
          ],
    documents: () => [],
    jobs: () =>
      mocks.empty
        ? []
        : ["completed", "awaiting_approval"].map((status) =>
            AgentJobSchema.parse({
              id: status,
              userId: "u",
              kgId: "",
              workspaceId: "w",
              status,
              prompt:
                status === "completed" ? "Planting calendar" : "Order seeds",
              output:
                status === "completed" ? "Created a planting calendar." : null,
              model: "model",
              billingMode: "credits",
              timeoutSeconds: 600,
              tools: [],
              modelCalls: 0,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              estimatedCostMillicents: 0,
              runtimeSeconds: 0,
              createdAt: "2026-11-04",
              updatedAt: "2026-11-04",
            })
          ),
    threadsPending: () => false,
    worldsPending: () => false,
    imagesPending: () => false,
    documentsPending: () => false,
    jobsPending: () => false,
    errors: () => (mocks.error ? ["photos"] : []),
    refresh: mocks.refresh,
  }),
}))
afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.name = "Sam"
  mocks.empty = false
  mocks.chatEnabled = false
  mocks.error = false
  mocks.monthCardThrows = false
  mocks.graph = { label: "Personal Space", kgID: "", ready: true }
})
describe("month card on Home", () => {
  it("shows in personal Main and hides while a Home question filters sources", async () => {
    mocks.chatEnabled = true
    render(() => <ContinueHomeContent />)
    expect(await screen.findByTestId("home-month")).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Filter conversations" })
    )
    expect(screen.queryByTestId("home-month")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Return Home" }))
    expect(await screen.findByTestId("home-month")).toBeInTheDocument()
  })

  it("is not shown in a shared space or before the graph resolves", async () => {
    mocks.graph = { label: "Team", kgID: "app_team_owner", ready: true }
    const { unmount } = render(() => <ContinueHomeContent />)
    await screen.findByText("Welcome, Sam.")
    expect(screen.queryByTestId("home-month")).toBeNull()
    unmount()
    mocks.graph = { label: "Personal Space", kgID: "", ready: false }
    render(() => <ContinueHomeContent />)
    await screen.findByText("Welcome, Sam.")
    expect(screen.queryByTestId("home-month")).toBeNull()
  })

  it("keeps Home when the card fails", async () => {
    mocks.monthCardThrows = true
    const cardFailed = Promise.withResolvers<void>()
    vi.spyOn(console, "warn").mockImplementation((message) => {
      if (message === "[home] month card unavailable") cardFailed.resolve()
    })
    render(() => <ContinueHomeContent />)
    expect(await screen.findByText("Welcome, Sam.")).toBeInTheDocument()
    await cardFailed.promise
    expect(screen.queryByTestId("home-month")).toBeNull()
    expect(
      screen.getByRole("region", { name: "Pick up where you left off" })
    ).toBeInTheDocument()
  })
})
describe("personal home", () => {
  it("keeps the dashboard mounted while focusing results, reveals matching filters, and restores Home", async () => {
    mocks.chatEnabled = true
    render(() => <ContinueHomeContent />)
    const heading = screen.getByText("Welcome, Sam.")
    const dashboard = screen.getByRole("region", {
      name: "Pick up where you left off",
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Focus question" })
    )
    expect(heading).not.toBeVisible()
    expect(dashboard).toBeInTheDocument()
    expect(dashboard).not.toBeVisible()
    await fireEvent.click(
      screen.getByRole("button", { name: "Filter conversations" })
    )
    expect(dashboard).toBeVisible()
    await fireEvent.click(screen.getByRole("button", { name: "Return Home" }))
    expect(heading).toBeVisible()
    expect(
      screen.getByRole("region", { name: "Pick up where you left off" })
    ).toBe(dashboard)
  })

  it("lays Home out as a thread while the chat is docked", async () => {
    mocks.chatEnabled = true
    render(() => <ContinueHomeContent />)
    const home = screen.getByRole("region", { name: "Your home" })
    expect(home).toHaveAttribute("data-home-view", "dashboard")
    await fireEvent.click(
      screen.getByRole("button", { name: "Focus question" })
    )
    expect(home).toHaveAttribute("data-home-view", "thread")
    expect(home.className).toContain("min-h-full")
    await fireEvent.click(screen.getByRole("button", { name: "Return Home" }))
    expect(home).toHaveAttribute("data-home-view", "dashboard")
  })

  it("keeps a full chat one quiet click away when Home has its own composer", async () => {
    mocks.chatEnabled = true
    render(() => <ContinueHomeContent />)
    expect(
      screen.queryByRole("button", { name: "Chat with Ditto" })
    ).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open a full chat" })
    )
    // Main's own conversation, with its history: never an empty new chat.
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  it("steps the links module aside while an answer filters Home", async () => {
    mocks.chatEnabled = true
    mocks.links = [
      {
        id: "l1",
        url: "https://github.com/ditto-assistant/backend/pull/1",
        provider: "github",
        kind: "pull_request",
        ref: "ditto-assistant/backend #1",
        firstSeenAt: "2026-11-01T00:00:00Z",
        lastSeenAt: "2026-11-02T00:00:00Z",
        mentionCount: 1,
        source: "slack",
        fromSelf: false,
        unread: false,
        previewPending: false,
      },
    ]
    try {
      render(() => <ContinueHomeContent />)
      expect(screen.getByRole("heading", { name: "Links" })).toBeVisible()
      await fireEvent.click(
        screen.getByRole("button", { name: "Focus question" })
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Filter conversations" })
      )
      expect(screen.queryByRole("heading", { name: "Links" })).toBeNull()
      await fireEvent.click(screen.getByRole("button", { name: "Return Home" }))
      expect(screen.getByRole("heading", { name: "Links" })).toBeVisible()
    } finally {
      mocks.links = []
    }
  })

  const twoLinks = () =>
    ["l1", "l2"].map((id) => ({
      id,
      url: `https://github.com/ditto-assistant/backend/pull/${id === "l1" ? 1 : 2}`,
      provider: "github",
      kind: "pull_request",
      ref: `ditto-assistant/backend #${id === "l1" ? 1 : 2}`,
      firstSeenAt: "2026-11-01T00:00:00Z",
      lastSeenAt: "2026-11-02T00:00:00Z",
      mentionCount: 1,
      source: "slack",
      fromSelf: false,
      unread: false,
      previewPending: false,
    }))

  it("offers links as citable sources and filters the section to the cited link", async () => {
    mocks.chatEnabled = true
    mocks.links = twoLinks()
    try {
      render(() => <ContinueHomeContent />)
      expect(screen.getByTestId("source-ids").textContent).toContain("link:l1")
      expect(screen.getByTestId("source-ids").textContent).toContain("link:l2")
      await fireEvent.click(
        screen.getByRole("button", { name: "Focus question" })
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Filter one link" })
      )
      expect(screen.getByRole("heading", { name: "Links" })).toBeVisible()
      expect(
        screen.getByRole("link", { name: /backend #2/ })
      ).toBeInTheDocument()
      expect(screen.queryByRole("link", { name: /backend #1/ })).toBeNull()
    } finally {
      mocks.links = []
    }
  })

  it("hides the Links section when the layout hides it", async () => {
    mocks.chatEnabled = true
    mocks.links = twoLinks()
    try {
      render(() => <ContinueHomeContent />)
      expect(screen.getByRole("heading", { name: "Links" })).toBeVisible()
      await fireEvent.click(screen.getByRole("button", { name: "Hide links" }))
      expect(screen.queryByRole("heading", { name: "Links" })).toBeNull()
    } finally {
      mocks.links = []
    }
  })

  it("never hands Home a snapshot over the source limit", () => {
    mocks.chatEnabled = true
    mocks.manyThreads = 90
    mocks.links = twoLinks()
    try {
      render(() => <ContinueHomeContent />)
      const ids = screen.getByTestId("source-ids").textContent!.split(",")
      expect(ids).toHaveLength(80)
      // The base filled the budget, so no link was offered for citation.
      expect(ids.some((id) => id.startsWith("link:"))).toBe(false)
    } finally {
      mocks.manyThreads = 0
      mocks.links = []
    }
  })

  it("opens source chats, memory themes and images without sending or approving", async () => {
    render(() => <ContinueHomeContent />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue conversation" })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("thread-a")
    await fireEvent.click(
      screen.getByRole("button", { name: /Memory theme The garden/i })
    )
    expect(mocks.requestSubjectView).toHaveBeenCalledWith(
      expect.objectContaining({ id: "world-a" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Garden sketch" })
    )
    expect(mocks.viewArtifact).toHaveBeenCalledWith("photo-a", "main")
  })
  it("opens Main's chat without replacing the resume action", async () => {
    render(() => <ContinueHomeContent />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Chat with Ditto" })
    )
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(
      screen.getByRole("button", { name: "Continue conversation" })
    ).toBeInTheDocument()
  })
  it("separates a pending approval from a recorded completion", async () => {
    render(() => <ContinueHomeContent />)
    expect(screen.getByText("Order seeds")).toBeInTheDocument()
    expect(screen.queryByText("Planting calendar")).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Finished" }))
    expect(
      await screen.findByText("Created a planting calendar.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Order seeds")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: /Planting calendar/ })
    )
    expect(mocks.requestAgentTask).toHaveBeenCalledWith({
      jobId: "completed",
      userId: "u",
      kgID: "",
    })
  })
  it("welcomes a brand-new account without claiming a previous visit", () => {
    mocks.empty = true
    mocks.name = ""
    render(() => <ContinueHomeContent />)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Welcome$/
    )
    expect(screen.queryByText(/Welcome back/)).not.toBeInTheDocument()
  })

  it("welcomes a named new account", () => {
    mocks.empty = true
    render(() => <ContinueHomeContent />)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Welcome, Sam."
    )
  })

  it("has honest empty states without invented personal content", () => {
    mocks.empty = true
    render(() => <ContinueHomeContent />)
    expect(screen.getByText("Room for your next idea.")).toBeInTheDocument()
    expect(
      screen.getByText("Your next finish will land here")
    ).toBeInTheDocument()
    expect(screen.queryByText("The garden")).not.toBeInTheDocument()
  })
  it("does not describe a failed source as an empty library", () => {
    mocks.empty = true
    mocks.error = true
    render(() => <ContinueHomeContent />)
    expect(screen.getByText("Photos couldn’t load")).toBeInTheDocument()
    expect(screen.queryByText("More than words")).not.toBeInTheDocument()
  })

  it("retains content with a retryable source error", async () => {
    mocks.error = true
    render(() => <ContinueHomeContent />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Some of your home couldn’t refresh."
    )
    expect(screen.getByText("Plan a garden")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
  })
})

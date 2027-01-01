import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useLocation } from "@solidjs/router"
import type { Memory } from "@/types/memory"
import { TestRouter } from "@/test/renderWithRouter"
import ConversationContext, {
  ConversationMemories,
} from "./ConversationContext"

const mocks = vi.hoisted(() => ({
  messages: [] as Memory[],
  loading: false,
  error: false,
  more: false,
  moreFiles: (): boolean => false,
  moreMessages: (): boolean => false,
  openMemory: vi.fn(),
  openFile: vi.fn(),
  loadMore: vi.fn(),
  refetch: vi.fn(),
  stored: [] as unknown[],
  storedError: false,
  nextError: false,
  fetchingFiles: (): boolean => false,
  storedRefetch: vi.fn(),
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    messages: () => mocks.messages,
    isLoading: () => mocks.loading,
    isError: () => mocks.error,
    hasNextPage: () => mocks.more || mocks.moreMessages(),
    hasUnrevealedPages: () => false,
    isFetchingNextPage: () => false,
    fetchNextPage: mocks.loadMore,
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.openFile }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: () => ({
    isPending: false,
    isSuccess: !mocks.storedError,
    isError: mocks.storedError,
    isFetchNextPageError: mocks.nextError,
    get isFetching() {
      return mocks.fetchingFiles()
    },
    get hasNextPage() {
      return mocks.moreFiles()
    },
    isFetchingNextPage: false,
    fetchNextPage: mocks.loadMore,
    refetch: mocks.storedRefetch,
    data: { pages: [{ items: mocks.stored }] },
  }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: mocks.openMemory }),
}))
const message = (extra: Partial<Memory>): Memory => ({
  id: "turn-1",
  timestamp: new Date(0),
  ...extra,
})

describe("compact conversation details", () => {
  beforeEach(() => {
    mocks.messages = []
    mocks.loading = false
    mocks.error = false
    mocks.more = false
    mocks.moreFiles = mocks.moreMessages = () => false
    mocks.stored = []
    mocks.storedError = false
    mocks.nextError = false
    mocks.fetchingFiles = () => false
    vi.clearAllMocks()
  })
  it("uses one empty state instead of empty sections and a repeated memory selector", () => {
    render(() => <ConversationContext threadId="main" view="files" />)
    expect(
      screen.getByText("Files sent in this chat will appear here.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("heading")).toBeNull()
    expect(screen.queryByText("Active memory")).toBeNull()
  })
  it("keeps memories collapsed with readable source metadata and opens the original memory without inventing an excerpt", async () => {
    mocks.messages = [
      message({
        seedMemories: [
          {
            pairID: "source-record",
            preview:
              '[slack conversation="#branding" · 2026-09-18 00:05; conversation title is context, never an author]',
          },
        ],
      }),
    ]
    const context = render(() => (
      <ConversationContext threadId="main" view="files" />
    ))
    expect(context.container.querySelector(".context-recall")).toBeNull()
    const memories = render(() => <ConversationMemories />)
    const disclosure = memories.container.querySelector("details")!
    const summary = disclosure.querySelector("summary")!
    expect(disclosure).toHaveClass("contact-resource-disclosure")
    expect(disclosure).not.toHaveAttribute("open")
    expect(summary).toHaveTextContent("Memories used 1")
    expect(screen.getByText("#branding")).not.toBeVisible()
    expect(screen.queryByText(/never an author/)).toBeNull()
    expect(screen.queryByRole("heading", { name: /Files/ })).toBeNull()

    await fireEvent.click(summary)
    expect(disclosure).toHaveAttribute("open")
    expect(screen.getByText("Slack · 2026-09-18")).toBeVisible()
    const memory = screen.getByRole("button", { name: /#branding/ })
    expect(memory).toBeVisible()
    await fireEvent.click(memory)
    expect(mocks.openMemory).toHaveBeenCalledWith("source-record")
    expect(document.querySelector(".context-recall__excerpt")).toBeNull()
  })
  it("keeps the visible Open memory label when a recalled memory has provenance/temporal metadata but no preview, title, or source", async () => {
    mocks.messages = [
      message({
        seedMemories: [
          {
            pairID: "meta-only",
            matchKind: "date_backlink",
            linkedDate: "2026-03-14",
            temporalState: "superseded",
          },
        ],
      }),
    ]
    const memories = render(() => <ConversationMemories />)
    const summary = memories.container.querySelector("summary")!
    await fireEvent.click(summary)
    expect(screen.getByText("Open memory")).toBeVisible()
    expect(screen.getByText("Date link · Updated later")).toBeVisible()
  })
  it("shows explicit addressed correction links in the recalled memories drawer", async () => {
    mocks.messages = [
      message({
        seedMemories: [
          {
            pairID: "corr-2",
            preview: "Correction on Maya Lin: based in Austin",
            temporalState: "current",
            correctsMemoryID: "orig-2",
          },
          {
            pairID: "orig-2",
            preview: "Maya Lin is based in Denver",
            temporalState: "superseded",
            correctedByMemoryID: "corr-2",
          },
        ],
      }),
    ]
    const memories = render(() => <ConversationMemories />)
    const summary = memories.container.querySelector("summary")!
    await fireEvent.click(summary)
    expect(screen.getByText("Corrects earlier note")).toBeVisible()
    expect(screen.getByText("Corrected by later note")).toBeVisible()
  })
  it("shows Timeline anchor and disambiguated person hints in the recalled memories drawer", async () => {
    mocks.messages = [
      message({
        seedMemories: [
          {
            pairID: "anchor-drawer-1",
            preview: "Trip to Denver with Alex",
            matchKind: "temporal_anchor",
            bridgeTerm: "moved to Austin",
            disambiguated_names: [
              { mention: "Alex", resolved_full_name: "Alex Chen" },
            ],
          },
        ],
      }),
    ]
    const memories = render(() => <ConversationMemories />)
    const summary = memories.container.querySelector("summary")!
    await fireEvent.click(summary)
    expect(screen.getByText("Timeline anchor · Alex → Alex Chen")).toBeVisible()
  })
  it("groups actual files and links and preserves their destinations", async () => {
    mocks.messages = [
      message({
        input: [
          {
            type: "text",
            content:
              "[Plan](ditto://artifact/agent-1/doc-1) [Reference](https://example.com/ref)",
          },
        ],
      }),
    ]
    const [view, setView] = createSignal<"files" | "links">("files")
    render(() => <ConversationContext threadId="main" view={view()} />)
    await fireEvent.click(screen.getByRole("button", { name: /Plan/ }))
    expect(mocks.openFile).toHaveBeenCalledWith("doc-1", "agent-1")
    expect(screen.queryByRole("link")).toBeNull()
    setView("links")
    flush()
    expect(screen.queryByRole("button", { name: /Plan/ })).toBeNull()
    expect(screen.getByRole("link", { name: /Reference/ })).toHaveAttribute(
      "href",
      "https://example.com/ref"
    )
  })
  it("starts the row of groups over when the tab changes", async () => {
    mocks.messages = [
      message({
        input: [
          {
            type: "text",
            content:
              "https://a.com https://b.com [P](ditto://artifact/a/1) [Q](ditto://artifact/a/2)",
          },
          {
            type: "text/csv",
            content: "https://cdn.example/n.csv",
            artifactId: "n",
            originalFilename: "n.csv",
          },
        ],
      }),
    ]
    const [view, setView] = createSignal<"files" | "links">("files")
    const { container } = render(() => (
      <ConversationContext threadId="main" view={view()} />
    ))
    const row = () => container.querySelector(".library-groups")!
    row().scrollLeft = 80
    await fireEvent.click(
      screen.getByRole("button", { name: "Spreadsheets 1" })
    )
    expect(row().scrollLeft).toBe(80)
    setView("links")
    flush()
    expect(screen.getByRole("button", { name: "Recent" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(row().scrollLeft).toBe(0)
  })
  it("lists stored files once beside the ones the messages mention", async () => {
    mocks.messages = [
      message({
        input: [
          { type: "text", content: "[Plan](ditto://artifact/agent-1/doc-1)" },
        ],
      }),
    ]
    mocks.stored = [
      {
        id: "doc-1",
        title: "Plan",
        path: "plan.md",
        contentType: "text/markdown",
        fileType: "md",
      },
      {
        id: "doc-2",
        title: "Budget",
        path: "budget.csv",
        contentType: "text/csv",
        fileType: "csv",
      },
    ]
    render(() => <ConversationContext threadId="thread-1" view="files" />)
    expect(screen.getAllByRole("button", { name: /^Plan/ })).toHaveLength(1)
    await fireEvent.click(screen.getByRole("button", { name: /^Budget/ }))
    expect(mocks.openFile).toHaveBeenCalledWith("doc-2", "thread-1")
    await fireEvent.click(
      screen.getByRole("button", { name: "Spreadsheets 1" })
    )
    expect(screen.queryByRole("button", { name: /^Plan/ })).toBeNull()
  })
  it("leaves this chat's pictures to Media and shows another chat's as images", () => {
    mocks.messages = [
      message({
        input: [
          {
            type: "image",
            content: "https://cdn.example/1",
            artifactId: "img-1",
            alt: "QA Test on Green",
          },
          {
            type: "text/markdown",
            content: "https://cdn.example/2",
            artifactId: "doc-1",
            originalFilename: "notes.txt",
          },
        ],
        output: [
          {
            type: "tool_result_image",
            content: "https://cdn.example/3",
            toolCallResponse: {
              id: "call-1",
              output: JSON.stringify({
                title: "Poster",
                artifactId: "img-2",
                agentId: "agent-2",
              }),
            },
          },
        ],
      }),
    ]
    render(() => <ConversationContext threadId="thread-1" view="files" />)
    expect(screen.queryByText("QA Test on Green")).toBeNull()
    expect(screen.getByRole("button", { name: /^notes.txt/ })).toBeVisible()
    expect(screen.getByRole("button", { name: /^Poster/ })).toBeVisible()
    expect(screen.getByRole("button", { name: "Images 1" })).toBeVisible()
  })
  it("keeps earlier files and retries only the failed next page", async () => {
    mocks.stored = [
      {
        id: "doc-1",
        title: "Plan",
        path: "plan.md",
        contentType: "text/markdown",
        fileType: "md",
      },
    ]
    mocks.storedError = mocks.nextError = true
    mocks.moreFiles = () => true
    const [busy, setBusy] = createSignal(false)
    mocks.fetchingFiles = busy
    render(() => <ConversationContext threadId="main" view="files" />)
    expect(screen.getByRole("button", { name: /^Plan/ })).toBeInTheDocument()
    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Load more files" })).toBeNull()
    const retry = screen.getByRole("button", { name: "Try again" })
    retry.focus()
    let release!: () => void
    mocks.loadMore.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve
      })
    )
    await fireEvent.click(retry)
    flush()
    expect(retry).toHaveAttribute("aria-busy", "true")
    release()
    expect(mocks.loadMore).toHaveBeenCalledOnce()
    expect(mocks.storedRefetch).not.toHaveBeenCalled()
    setBusy(true)
    flush()
    expect(retry).toHaveFocus()
    expect(retry).toHaveAttribute("aria-busy", "true")
    expect(retry).toHaveAttribute("aria-disabled", "true")
    await fireEvent.click(retry)
    expect(mocks.loadMore).toHaveBeenCalledOnce()
  })
  it("offers a retry when the stored files fail to load", async () => {
    mocks.storedError = true
    render(() => <ConversationContext threadId="main" view="files" />)
    expect(screen.queryByText(/will appear here/)).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.storedRefetch).toHaveBeenCalledOnce()
  })
  it("groups aliases by service without matching lookalike hosts and bounds long lists", async () => {
    mocks.messages = [
      message({
        input: [
          {
            type: "text",
            content: [
              "app.t3.codes",
              "t3.chat",
              "x.com",
              "mobile.twitter.com",
              "t.co",
              "notx.com",
              "x.com.example.org",
            ]
              .map((host) => "https://" + host + "/post")
              .join(" "),
          },
        ],
      }),
    ]
    render(() => <ConversationContext threadId="main" view="links" />)
    expect(screen.getAllByRole("link")).toHaveLength(4)
    await fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(screen.getAllByRole("link")).toHaveLength(7)
    await fireEvent.click(screen.getByRole("button", { name: "X 3" }))
    expect(screen.getAllByRole("link")).toHaveLength(3)
    await fireEvent.click(screen.getByRole("button", { name: "T3 2" }))
    expect(screen.getAllByRole("link")).toHaveLength(2)
    await fireEvent.click(screen.getByRole("button", { name: "Recent" }))
    expect(screen.getAllByRole("link")).toHaveLength(4)
  })
  it.each([
    ["Include older messages", "keyboard"],
    ["Load more files", "keyboard"],
    ["Include older messages", "pointer"],
    ["Load more files", "moved"],
  ])("handles final %s focus for %s", async (name, scenario) => {
    const [more, setMore] = createSignal(true)
    if (name === "Load more files") mocks.moreFiles = more
    else mocks.moreMessages = more
    const request = Promise.withResolvers<void>()
    mocks.loadMore.mockReturnValueOnce(request.promise)
    render(() => (
      <div class="chat-search-media">
        <div class="chat-search-media__tabs">
          <button aria-pressed="true">Files</button>
          <button>Links</button>
        </div>
        <ConversationContext threadId="main" view="files" />
      </div>
    ))
    const button = screen.getByRole("button", { name })
    button.focus()
    fireEvent.click(button, { detail: scenario === "pointer" ? 1 : 0 })
    expect(mocks.loadMore).toHaveBeenCalledOnce()
    const other = screen.getByRole("button", { name: "Links" })
    if (scenario === "moved") other.focus()
    setMore(false)
    flush()
    expect(button.isConnected).toBe(false)
    request.resolve()
    await request.promise
    await new Promise(requestAnimationFrame)
    if (scenario === "keyboard")
      expect(screen.getByRole("button", { name: "Files" })).toHaveFocus()
    else if (scenario === "moved") expect(other).toHaveFocus()
    else expect(document.body).toHaveFocus()
  })
  it("shows an actionable retry instead of claiming a failed load is empty", async () => {
    mocks.error = true
    render(() => <ConversationContext threadId="main" view="files" />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Chat details could not load."
    )
    expect(screen.queryByText(/will appear here/)).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })
})

// @vitest-environment-options {"url":"https://assistant.heyditto.ai/"}
describe("shared Ditto links from Chat details", () => {
  it.each([
    { desktop: true, host: "app.heyditto.ai", follow: true },
    { desktop: true, host: "assistant.heyditto.ai", follow: true },
    { desktop: true, host: "staging-app.heyditto.ai", follow: false },
    { desktop: true, host: "app.heyditto.ai", metaKey: true, follow: false },
    { desktop: false, host: "app.heyditto.ai", follow: false },
  ])(
    "routes a shared file from the links list (%j)",
    async ({ desktop, host, follow, metaKey }) => {
      const destination = "/files/docs?artifact=doc-1&owner=agent-1#notes"
      const url = `https://${host}${destination}`
      mocks.messages = [
        message({
          output: [{ type: "text", content: `[Shared report](${url})` }],
        }),
      ]
      vi.stubGlobal(
        "dittoDesktop",
        desktop ? { platform: "electron" } : undefined
      )
      try {
        const Harness = () => {
          const location = useLocation()
          return (
            <>
              <ConversationContext threadId="main" view="links" />
              <output aria-label="Current path">
                {location.pathname + location.search + location.hash}
              </output>
            </>
          )
        }
        render(() => (
          <TestRouter url="/" routes={[{ path: "*", component: Harness }]} />
        ))
        const link = screen.getByRole("link", { name: /Shared report/ })
        expect(link).toHaveAttribute("href", url)
        expect(link).toHaveAttribute("target", "_blank")
        expect(
          fireEvent.click(screen.getByText("Shared report"), { metaKey })
        ).toBe(!follow)
        const path = await screen.findByText(follow ? destination : "/")
        expect(path).toHaveAccessibleName("Current path")
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )
})

import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import V2ConversationContext, {
  V2ConversationMemories,
} from "./V2ConversationContext"

const mocks = vi.hoisted(() => ({
  messages: [] as Memory[],
  loading: false,
  error: false,
  more: false,
  openMemory: vi.fn(),
  openFile: vi.fn(),
  loadMore: vi.fn(),
  refetch: vi.fn(),
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    messages: () => mocks.messages,
    isLoading: () => mocks.loading,
    isError: () => mocks.error,
    hasNextPage: () => mocks.more,
    hasUnrevealedPages: () => false,
    isFetchingNextPage: () => false,
    fetchNextPage: mocks.loadMore,
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.openFile }),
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
    vi.clearAllMocks()
  })
  it("uses one empty state instead of empty sections and a repeated memory selector", () => {
    render(() => <V2ConversationContext />)
    expect(
      screen.getByText("No files, links, or memories used in this chat yet.")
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
    const context = render(() => <V2ConversationContext />)
    expect(context.container.querySelector(".v2-context-recall")).toBeNull()
    const memories = render(() => <V2ConversationMemories />)
    const disclosure = memories.container.querySelector("details")!
    const summary = disclosure.querySelector("summary")!
    expect(disclosure).toHaveClass("v2-contact-resource-disclosure")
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
    expect(document.querySelector(".v2-context-recall__excerpt")).toBeNull()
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
    render(() => <V2ConversationContext />)
    expect(
      screen.getByRole("heading", { name: "Files & links 2" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: /Plan/ }))
    expect(mocks.openFile).toHaveBeenCalledWith("doc-1", "agent-1")
    expect(screen.getByRole("link", { name: /Reference/ })).toHaveAttribute(
      "href",
      "https://example.com/ref"
    )
  })
  it("shows an actionable retry instead of claiming a failed load is empty", async () => {
    mocks.error = true
    render(() => <V2ConversationContext />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Chat details could not load."
    )
    expect(screen.queryByText(/No files, links/)).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })
})

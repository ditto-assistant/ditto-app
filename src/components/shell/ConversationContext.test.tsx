import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import ConversationContext, {
  ConversationMemories,
} from "./ConversationContext"

const mocks = vi.hoisted(() => ({
  messages: [] as Memory[],
  loading: false,
  error: false,
  more: false,
  openMemory: vi.fn(),
  openFile: vi.fn(),
  loadMore: vi.fn(),
  refetch: vi.fn(),
  copy: vi.fn(),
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
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copy,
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
    render(() => <ConversationContext />)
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
    const context = render(() => <ConversationContext />)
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
    render(() => <ConversationContext />)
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
  it.each([true, false])(
    "uses the desktop handoff for source links (desktop=%s)",
    (desktop) => {
      const url = "https://example.com/source?ref=chat#details"
      const openExternal = vi.fn().mockResolvedValue({ ok: true })
      vi.stubGlobal(
        "dittoDesktop",
        desktop ? { platform: "electron", openExternal } : undefined
      )
      mocks.messages = [
        message({ output: [{ type: "text", content: `[Source](${url})` }] }),
      ]
      try {
        render(() => <ConversationContext />)
        const link = screen.getByRole("link", { name: /Source/ })
        expect(link).toHaveAttribute("target", "_blank")
        expect(link).toHaveAttribute("rel", "noopener noreferrer")
        expect(
          fireEvent.click(screen.getByText("Source"), { metaKey: true })
        ).toBe(!desktop)
        if (desktop) expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
        else expect(openExternal).not.toHaveBeenCalled()
        openExternal.mockClear()
        expect(
          fireEvent(
            screen.getByText("Source"),
            new MouseEvent("auxclick", {
              button: 1,
              bubbles: true,
              cancelable: true,
            })
          )
        ).toBe(!desktop)
        if (desktop) expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
        else expect(openExternal).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )
  it("offers to copy a blocked source without closing chat details", async () => {
    const url = "https://example.com/source?ref=chat#details"
    const openExternal = vi.fn().mockResolvedValue({ ok: false })
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    mocks.copy.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    mocks.messages = [
      message({ output: [{ type: "text", content: `[Source](${url})` }] }),
    ]
    try {
      render(() => <ConversationContext />)
      fireEvent.click(screen.getByRole("link", { name: /Source/ }))
      const copy = await screen.findByRole("button", { name: "Copy link" })
      expect(screen.getByText("Couldn't open this link.")).toBeVisible()
      fireEvent.click(copy)
      await waitFor(() =>
        expect(screen.getByText("Failed to copy to clipboard")).toBeVisible()
      )
      fireEvent.click(copy)
      await waitFor(() => expect(screen.getByText("Link copied")).toBeVisible())
      expect(mocks.copy.mock.calls).toEqual([[url], [url]])
      expect(screen.getByRole("link", { name: /Source/ })).toBeVisible()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("shows an actionable retry instead of claiming a failed load is empty", async () => {
    mocks.error = true
    render(() => <ConversationContext />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Chat details could not load."
    )
    expect(screen.queryByText(/No files, links/)).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })
})

import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { AppTranslationProvider } from "@/i18n"
import { useMessageContextMenu } from "./useMessageContextMenu"

const toggleBookmark = vi.fn()
const play = vi.fn()
const pause = vi.fn()

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => true,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/contexts/BookmarkContext", () => ({
  useBookmarkContext: () => ({
    isBookmarked: () => false,
    toggleBookmark,
  }),
}))

vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: () => true,
    currentPairId: () => null,
    currentTarget: () => null,
    isPlaying: () => false,
    play,
    pause,
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe("useMessageContextMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.getSelection()?.removeAllRanges()
  })

  afterEach(() => {
    window.getSelection()?.removeAllRanges()
    cleanup()
  })

  it("opens message context menu on right-click and invokes Copy, Bookmark, and Delete", () => {
    const onCopy = vi.fn(async () => true)
    const onDelete = vi.fn()

    function Harness() {
      const { openMessageContextMenu } = useMessageContextMenu()
      return (
        <div
          data-testid="msg-bubble"
          onContextMenu={(event) =>
            openMessageContextMenu(event, {
              pairID: "pair-1",
              isUser: false,
              canCopy: true,
              canDelete: true,
              onCopy,
              onDelete,
            })
          }
        >
          Hello world <a href="https://example.com">link</a>
        </div>
      )
    }

    render(() => (
      <AppTranslationProvider>
        <ContextMenuProvider>
          <Harness />
        </ContextMenuProvider>
      </AppTranslationProvider>
    ))
    flush()

    const bubble = screen.getByTestId("msg-bubble")
    fireEvent.contextMenu(bubble, { clientX: 200, clientY: 200 })
    flush()

    fireEvent.click(screen.getByRole("menuitem", { name: "Copy message" }))
    flush()
    expect(onCopy).toHaveBeenCalledTimes(1)

    fireEvent.contextMenu(bubble, { clientX: 200, clientY: 200 })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Bookmark" }))
    flush()
    expect(toggleBookmark).toHaveBeenCalledWith("pair-1")

    fireEvent.contextMenu(bubble, { clientX: 200, clientY: 200 })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
    flush()
    expect(onDelete).toHaveBeenCalledTimes(1)

    // Right-clicking a link inside the bubble preserves native browser link menu.
    const link = screen.getByRole("link", { name: "link" })
    const linkEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    link.dispatchEvent(linkEvent)
    flush()
    expect(linkEvent.defaultPrevented).toBe(false)
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })

  it("shows a single Reply entry for a replyable assistant message", () => {
    const onReply = vi.fn()

    function Harness() {
      const { openMessageContextMenu } = useMessageContextMenu()
      return (
        <div
          data-testid="msg-bubble"
          onContextMenu={(event) =>
            openMessageContextMenu(event, {
              pairID: "pair-1",
              isUser: false,
              canCopy: true,
              canReply: true,
              canDelete: true,
              onCopy: vi.fn(async () => true),
              onReply,
              onDelete: vi.fn(),
            })
          }
        >
          Assistant answer
        </div>
      )
    }

    render(() => (
      <AppTranslationProvider>
        <ContextMenuProvider>
          <Harness />
        </ContextMenuProvider>
      </AppTranslationProvider>
    ))
    flush()

    fireEvent.contextMenu(screen.getByTestId("msg-bubble"), {
      clientX: 200,
      clientY: 200,
    })
    flush()

    const items = screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.trim() ?? "")
    const replyItems = items.filter((label) => /reply/i.test(label))
    expect(replyItems).toEqual(["Reply"])

    fireEvent.click(screen.getByRole("menuitem", { name: "Reply" }))
    flush()
    expect(onReply).toHaveBeenCalledTimes(1)
  })
})

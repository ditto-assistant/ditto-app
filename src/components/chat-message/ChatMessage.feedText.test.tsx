import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/types/memory"
import type { FeedSummary } from "@/api/conversationFeed"
import type { JSX } from "@solidjs/web"

// DITTO-2802: a feed message whose text arrived cut reads its whole text only
// when someone acts on it, never on render.

const mocks = vi.hoisted(() => ({
  fetchFullPartText: vi.fn(),
  focusMainInput: vi.fn(),
  beginMessageEdit: vi.fn(),
  toastError: vi.fn(),
  // The open edit. ChatMessage reads it when a read resolves, not reactively.
  editing: null as { pairID: string } | null,
}))

vi.mock("@/api/conversationFeed", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchFullPartText: mocks.fetchFullPartText,
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    editingMessage: () => mocks.editing,
    beginMessageEdit: (pairID: string, text: string) => {
      mocks.beginMessageEdit(pairID, text)
      if (!mocks.editing) mocks.editing = { pairID }
    },
    focusMainInput: mocks.focusMainInput,
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError, success: vi.fn(), info: vi.fn() },
}))

vi.mock("@/hooks/useFontSize", () => ({
  useFontSize: () => ({ fontSize: () => "medium" }),
}))
vi.mock("@/hooks/useMemoryDeletion", () => ({
  createMemoryDeletion: () => ({ confirmMemoryDeletion: vi.fn() }),
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
  triggerGestureHaptic: vi.fn(),
}))
vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}))
vi.mock("./MessagePartsRenderer", () => ({
  isGenUIPart: () => false,
  // The row hands its header and actions footer to the parts renderer.
  default: (props: { header?: JSX.Element; footer?: JSX.Element }) => (
    <div data-testid="message-parts">
      {props.header}
      {props.footer}
    </div>
  ),
}))
vi.mock("./MessageActions", () => ({
  default: (props: {
    canEdit?: boolean
    onEdit?: () => void
    onMenuOpen?: () => void
    saveResponseSource?: string
    forwardSource?: string
  }) => (
    <div
      data-testid="message-actions"
      data-save={props.saveResponseSource ?? ""}
      data-forward={props.forwardSource ?? ""}
    >
      <button data-testid="open-menu" onClick={() => props.onMenuOpen?.()}>
        More
      </button>
      {props.canEdit && (
        <button data-testid="edit-button" onClick={() => props.onEdit?.()}>
          Edit
        </button>
      )}
    </div>
  ),
}))

import ChatMessage from "./ChatMessage"

const feed: FeedSummary = {
  graph: "",
  session: "thread-1",
  revision: "1",
  inputStats: { total: 0, hidden: 0 },
  outputStats: { total: 1, hidden: 0 },
}
const prefix = "# Plan\n" + "a".repeat(100)
const whole = prefix + "b".repeat(100)
const cut = (): ContentV2[] => [
  {
    type: "text",
    content: prefix,
    index: 0,
    truncated: { field: "content", shownBytes: 107, totalBytes: 207 },
  } as ContentV2,
]

beforeEach(() => {
  mocks.editing = null
  mocks.fetchFullPartText.mockReset()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("a cut feed message", () => {
  it("reads its whole text when its actions menu opens, then offers it", async () => {
    mocks.fetchFullPartText.mockResolvedValue(whole)
    render(() => (
      <ChatMessage
        content={prefix}
        outputParts={cut()}
        feed={feed}
        timestamp={new Date("2026-11-14T12:00:00Z")}
        isUser={false}
        canForwardToAgent
        menuProps={{ id: "pair-1" }}
      />
    ))
    const actions = await screen.findByTestId("message-actions")
    // Nothing read on render, and no action offered on a prefix.
    expect(mocks.fetchFullPartText).not.toHaveBeenCalled()
    expect(actions.dataset.forward).toBe("")
    fireEvent.click(screen.getByTestId("open-menu"))
    await vi.waitFor(() => expect(actions.dataset.forward).toBe(whole))
    expect(actions.dataset.save).toBe(whole)
    // A second open reuses the read.
    fireEvent.click(screen.getByTestId("open-menu"))
    expect(mocks.fetchFullPartText).toHaveBeenCalledTimes(1)
  })

  it("says so when the whole text cannot be read, and reads again on the next open", async () => {
    mocks.fetchFullPartText
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(whole)
    render(() => (
      <ChatMessage
        content={prefix}
        outputParts={cut()}
        feed={feed}
        timestamp={new Date("2026-11-14T12:00:00Z")}
        isUser={false}
        canForwardToAgent
        menuProps={{ id: "pair-1" }}
      />
    ))
    const actions = await screen.findByTestId("message-actions")
    fireEvent.click(screen.getByTestId("open-menu"))
    await vi.waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Couldn't load the whole message."
      )
    )
    expect(actions.dataset.forward).toBe("")
    fireEvent.click(screen.getByTestId("open-menu"))
    await vi.waitFor(() => expect(actions.dataset.forward).toBe(whole))
    expect(mocks.fetchFullPartText).toHaveBeenCalledTimes(2)
  })

  it("a late edit read takes no focus once another edit has begun", async () => {
    let resolve!: (text: string) => void
    mocks.fetchFullPartText.mockReturnValue(
      new Promise<string>((r) => {
        resolve = r
      })
    )
    render(() => (
      <ChatMessage
        content={prefix}
        inputParts={cut()}
        feed={feed}
        timestamp={new Date("2026-11-14T12:00:00Z")}
        isUser
        isLatestMessagePair
        menuProps={{ id: "pair-1" }}
      />
    ))
    fireEvent.click(screen.getByTestId("edit-button"))
    // Another edit starts while the whole text is still loading.
    mocks.editing = { pairID: "pair-other" }
    resolve(whole)
    await new Promise((r) => setTimeout(r, 10))
    expect(mocks.beginMessageEdit).not.toHaveBeenCalled()
    expect(mocks.focusMainInput).not.toHaveBeenCalled()
  })

  it("an edit read that resolves first begins the edit and takes focus", async () => {
    mocks.fetchFullPartText.mockResolvedValue(whole)
    render(() => (
      <ChatMessage
        content={prefix}
        inputParts={cut()}
        feed={feed}
        timestamp={new Date("2026-11-14T12:00:00Z")}
        isUser
        isLatestMessagePair
        menuProps={{ id: "pair-1" }}
      />
    ))
    fireEvent.click(screen.getByTestId("edit-button"))
    await vi.waitFor(() =>
      expect(mocks.beginMessageEdit).toHaveBeenCalledWith("pair-1", whole)
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
  })
})

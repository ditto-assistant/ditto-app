/**
 * MessageActions Component Tests
 *
 * Focused on the conditional Edit action: it must only render for user
 * messages when the caller marks the pair editable (canEdit) and the active
 * knowledge graph is writable, and clicking it must trigger haptic feedback,
 * analytics tracking, and the caller's onEdit callback.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import MessageActions, { renderedMarkdownToPlainText } from "./MessageActions"

const {
  copyTextToClipboardMock,
  triggerHapticMock,
  trackMock,
  isWritableMock,
} = vi.hoisted(() => ({
  copyTextToClipboardMock: vi.fn(async () => true),
  triggerHapticMock: vi.fn(),
  trackMock: vi.fn(),
  isWritableMock: vi.fn(() => true),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: copyTextToClipboardMock,
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: triggerHapticMock,
}))

vi.mock("@/lib/analytics", () => ({
  track: trackMock,
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  findKnowledgeGraphByAlias: () => undefined,
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isLoading: false,
    isPending: false,
  }),
  useResolvedAccessibleKnowledgeGraphAlias: () => ({
    data: undefined,
    isSuccess: false,
  }),
  useSelectedKgWritable: () => isWritableMock,
}))

vi.mock("@/hooks/usePairFeedback", () => ({
  usePairFeedback: () => ({
    feedbackType: () => null,
    isSubmitting: () => false,
    submitFeedback: vi.fn(),
    addComment: vi.fn(),
    submitFlag: vi.fn(async () => true),
    removeFeedback: vi.fn(),
    toggleFeedback: vi.fn(),
  }),
}))

vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: () => false,
    isLoading: () => false,
    isPlaying: () => false,
    currentPairId: () => null,
    currentTarget: () => null,
    play: vi.fn(),
    pause: vi.fn(),
  }),
}))

vi.mock("@/contexts/BookmarkContext", () => ({
  useBookmarkContext: () => ({
    isBookmarked: () => false,
    toggleBookmark: vi.fn(),
  }),
}))

vi.mock("./FeedbackCommentModalHost", () => ({
  openFeedbackCommentDialog: vi.fn(),
}))

vi.mock("./FeedbackFlagDialog", () => ({
  default: () => null,
}))

const baseProps = {
  isUser: true,
  pairID: "pair-1",
  hideActions: {},
  onCopy: vi.fn(async () => true),
  onDelete: vi.fn(),
}

describe("MessageActions - Edit button", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    isWritableMock.mockReturnValue(true)
  })

  it("does not render Edit when canEdit is false", () => {
    render(() => (
      <MessageActions {...baseProps} canEdit={false} onEdit={vi.fn()} />
    ))
    expect(
      screen.queryByRole("button", { name: "Edit message" })
    ).not.toBeInTheDocument()
  })

  it("does not render Edit on assistant messages even when canEdit is true", () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        canEdit={true}
        onEdit={vi.fn()}
      />
    ))
    expect(
      screen.queryByRole("button", { name: "Edit message" })
    ).not.toBeInTheDocument()
  })

  it("does not render Edit on a read-only knowledge graph", () => {
    isWritableMock.mockReturnValue(false)
    render(() => (
      <MessageActions {...baseProps} canEdit={true} onEdit={vi.fn()} />
    ))
    expect(
      screen.queryByRole("button", { name: "Edit message" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "More actions" }))
    expect(screen.queryByText("Delete")).not.toBeInTheDocument()
  })

  it("does not render Edit for a peer-authored pair", () => {
    render(() => (
      <MessageActions
        {...baseProps}
        canEdit={false}
        canDelete={false}
        onEdit={vi.fn()}
      />
    ))
    expect(
      screen.queryByRole("button", { name: "Edit message" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "More actions" }))
    expect(screen.queryByText("Delete")).not.toBeInTheDocument()
  })

  it("keeps the legacy author fallback editable", () => {
    render(() => (
      <MessageActions {...baseProps} canEdit={true} onEdit={vi.fn()} />
    ))
    expect(
      screen.getByRole("button", { name: "Edit message" })
    ).toBeInTheDocument()
  })

  it("renders Edit for the latest user pair on a writable graph", () => {
    render(() => (
      <MessageActions {...baseProps} canEdit={true} onEdit={vi.fn()} />
    ))
    const editButton = screen.getByRole("button", { name: "Edit message" })
    expect(editButton).toBeInTheDocument()
    expect(editButton).toHaveClass("h-11", "w-11")
    expect(editButton).not.toHaveClass("sm:h-8", "sm:w-8")
  })

  it("disables Edit while the message is optimistic", () => {
    render(() => (
      <MessageActions
        {...baseProps}
        canEdit={true}
        onEdit={vi.fn()}
        isOptimistic={true}
      />
    ))
    expect(screen.getByRole("button", { name: "Edit message" })).toBeDisabled()
  })

  it("triggers haptic feedback, tracks analytics, and calls onEdit on click", () => {
    const onEdit = vi.fn()
    render(() => (
      <MessageActions {...baseProps} canEdit={true} onEdit={onEdit} />
    ))

    screen.getByRole("button", { name: "Edit message" }).click()

    expect(triggerHapticMock).toHaveBeenCalledWith("light")
    expect(trackMock).toHaveBeenCalledWith("conversation", { action: "edit" })
    expect(onEdit).toHaveBeenCalledTimes(1)
  })
})

describe("MessageActions - Copy confirmation", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("animates the copied confirmation after a successful copy", async () => {
    render(() => <MessageActions {...baseProps} />)

    const copyButton = screen.getByRole("button", { name: "Copy message" })
    fireEvent.click(copyButton)

    expect(await screen.findByRole("button", { name: "Copied!" })).toHaveClass(
      "motion-safe:active:scale-95"
    )
    expect(copyButton.querySelector("svg")).toHaveClass(
      "motion-safe:animate-in",
      "motion-safe:fade-in",
      "motion-safe:zoom-in-75",
      "motion-safe:duration-200"
    )
  })
})

describe("MessageActions - plain-text copy", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("copies rendered assistant Markdown as readable unformatted text", async () => {
    render(() => (
      <div class="chat-message-row">
        <div class="chat-message-bubble">
          <div class="markdown-content">
            <h2>
              Launch <em>plan</em>
            </h2>
            <p>
              Review the <a href="https://example.com/brief">brief</a> today.
            </p>
            <ul>
              <li>Confirm scope</li>
              <li>
                Send <strong>email</strong>
              </li>
            </ul>
          </div>
        </div>
        <div class="chat-message-meta">
          <MessageActions {...baseProps} isUser={false} canCopyUnformatted />
        </div>
      </div>
    ))

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    fireEvent.click(copyPlainItem)

    await waitFor(() => {
      expect(copyTextToClipboardMock).toHaveBeenCalledWith(
        [
          "Launch plan",
          "",
          "Review the brief (https://example.com/brief) today.",
          "",
          "Confirm scope",
          "Send email",
        ].join("\n")
      )
    })
    expect(trackMock).toHaveBeenCalledWith("conversation", {
      action: "copy_unformatted",
    })
  })

  it("copies canonical Markdown when the rendered summary is collapsed", async () => {
    render(() => (
      <div class="chat-message-row">
        <div class="chat-message-bubble" />
        <MessageActions
          {...baseProps}
          isUser={false}
          canCopyUnformatted
          copyUnformattedSource={"## Final answer\n\nReady to ship."}
        />
      </div>
    ))

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    fireEvent.click(copyPlainItem)

    await waitFor(() => {
      expect(copyTextToClipboardMock).toHaveBeenCalledWith(
        "Final answer\n\nReady to ship."
      )
    })
  })

  it("keeps Ditto link labels and table cell boundaries", () => {
    const rendered = document.createElement("div")
    rendered.innerHTML = `
      <p>Open <button data-ditto-kind="artifact"><svg aria-hidden="true"></svg>Shared roadmap</button></p>
      <table><tr><th>Name</th><th>Age</th></tr><tr><td>Ada</td><td>37</td></tr></table>
    `

    expect(renderedMarkdownToPlainText(rendered)).toBe(
      "Open Shared roadmap\n\nName\tAge\nAda\t37"
    )
  })

  it("excludes hidden activity Markdown from the DOM fallback", async () => {
    render(() => (
      <div class="chat-message-row">
        <div class="chat-message-bubble">
          <div class="chat-activity-group">
            <div class="markdown-content">Private reasoning</div>
          </div>
          <div class="markdown-content">Final answer</div>
        </div>
        <MessageActions {...baseProps} isUser={false} canCopyUnformatted />
      </div>
    ))

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    fireEvent.click(copyPlainItem)

    await waitFor(() => {
      expect(copyTextToClipboardMock).toHaveBeenCalledWith("Final answer")
    })
  })

  it("does not offer plain-text copy for user-authored messages", () => {
    render(() => <MessageActions {...baseProps} />)

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )

    expect(screen.queryByText("Copy unformatted")).not.toBeInTheDocument()
  })

  it("does not offer plain-text copy for assistant rows without rendered Markdown", () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        canCopyUnformatted={false}
      />
    ))

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )

    expect(screen.queryByText("Copy unformatted")).not.toBeInTheDocument()
    expect(copyTextToClipboardMock).not.toHaveBeenCalled()
  })
})

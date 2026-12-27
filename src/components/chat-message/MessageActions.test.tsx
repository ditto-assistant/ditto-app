import { flush } from "solid-js"
/**
 * MessageActions Component Tests
 *
 * Covers edit permissions, copy behavior, and the More overflow menu.
 * Keep the real menu mounted to exercise keyboard focus.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import MessageActions, {
  markdownSourceToPlainText,
  renderedMarkdownToPlainText,
} from "./MessageActions"
import { liveDocumentHandlerParses } from "@/lib/liveDocumentParsing.testing"

const {
  copyTextToClipboardMock,
  triggerHapticMock,
  trackMock,
  isWritableMock,
  isReadAloudSupportedMock,
  isReadAloudPlayingMock,
  readAloudPairIdMock,
  readAloudTargetMock,
  saveResponseMock,
  openResponseDocumentMock,
  submitFlagMock,
} = vi.hoisted(() => ({
  copyTextToClipboardMock: vi.fn(async () => true),
  triggerHapticMock: vi.fn(),
  trackMock: vi.fn(),
  isWritableMock: vi.fn(() => true),
  isReadAloudSupportedMock: vi.fn(() => false),
  isReadAloudPlayingMock: vi.fn(() => false),
  readAloudPairIdMock: vi.fn<() => string | null>(() => null),
  readAloudTargetMock: vi.fn<() => "prompt" | "response" | null>(() => null),
  saveResponseMock: vi.fn(),
  openResponseDocumentMock: vi.fn(),
  submitFlagMock: vi.fn(async () => true),
}))

vi.mock("./useResponseDocument", () => ({
  useResponseDocument: (
    source: () => { markdown?: string; isOptimistic?: boolean }
  ) => ({
    canSave: () => !!source().markdown && !source().isOptimistic,
    pending: () => false,
    saved: () => null,
    error: () => false,
    save: saveResponseMock,
    open: openResponseDocumentMock,
  }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: copyTextToClipboardMock,
}))

const memoryLinkMocks = vi.hoisted(() => ({
  ensure: vi.fn(async (_pairID: string) => ({
    shareId: "Ab3xYz9K2m",
    publicUrl: "https://share.heyditto.ai/s/Ab3xYz9K2m",
    visibility: "shared",
  })),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "viewer-1" }) }),
}))

vi.mock("@/api/memoryShares", () => ({
  ensureConversationMemoryShare: memoryLinkMocks.ensure,
}))

// The dialog's access controls need the app's query providers; its own
// behaviour is covered separately. Here only its open state matters.
vi.mock("./MemoryShareDialog", () => ({
  default: (props: { open: boolean; pairID: string }) => (
    <>
      {props.open ? (
        <div data-testid="memory-share-dialog">{props.pairID}</div>
      ) : null}
    </>
  ),
}))

// The submenu needs the chat shell (threads, surfaces); its own behaviour is
// covered in ForwardToAgentMenu.test. Here only where it appears matters.
vi.mock("./ForwardToAgentMenu", () => ({
  default: (props: { text: () => string; disabled?: boolean }) => (
    <div
      role="menuitem"
      aria-disabled={props.disabled ? "true" : undefined}
      data-forward-text={props.text()}
    >
      Send to another agent
    </div>
  ),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: triggerHapticMock,
}))

vi.mock("@/lib/analytics", () => ({
  track: trackMock,
}))

const { recordCopyMock } = vi.hoisted(() => ({ recordCopyMock: vi.fn() }))
vi.mock("@/lib/engagement", () => ({
  engagement: { recordCopy: recordCopyMock },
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
    submitFlag: submitFlagMock,
    removeFeedback: vi.fn(),
    toggleFeedback: vi.fn(),
  }),
}))

vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: isReadAloudSupportedMock,
    isLoading: () => false,
    isPlaying: isReadAloudPlayingMock,
    currentPairId: readAloudPairIdMock,
    currentTarget: readAloudTargetMock,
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

const baseProps = {
  isUser: true,
  pairID: "pair-1",
  hideActions: {},
  onCopy: vi.fn(async () => true),
  onDelete: vi.fn(),
}

describe("MessageActions - More menu", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    isWritableMock.mockReturnValue(true)
    isReadAloudSupportedMock.mockReturnValue(false)
    isReadAloudPlayingMock.mockReturnValue(false)
    readAloudPairIdMock.mockReturnValue(null)
    readAloudTargetMock.mockReturnValue(null)
  })

  const openMoreMenu = async () => {
    const trigger = screen.getByRole("button", { name: "More actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    return await screen.findByRole("menu")
  }

  it("keeps the message date available in More without replacing any action", async () => {
    render(() => (
      <MessageActions {...baseProps} timestampLabel="Sep 20 10:30 AM" />
    ))
    expect(
      screen.getByRole("button", { name: "Copy message" })
    ).toBeInTheDocument()
    const menu = await openMoreMenu()
    expect(within(menu).getByText("Sep 20 10:30 AM")).toBeInTheDocument()
    await fireEvent.keyDown(menu, { key: "Escape" })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus()
    )
  })

  it("heads More with the reply's model and cost, which opens its usage details", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        timestampLabel="Sep 20 10:30 AM"
        modelLabel="openai/gpt-6-luna"
        usage={{
          model: "openai/gpt-6-luna",
          agentTurns: 1,
          inputTokens: 1_000,
          outputTokens: 200,
          costCredits: 300_000,
          billed: true,
          costAvailable: true,
        }}
      />
    ))
    // Nothing about cost is drawn on the reply itself.
    expect(screen.queryByText(/\$0\.0/)).toBeNull()

    const menu = await openMoreMenu()
    const receipt = within(menu).getByTestId("message-usage-menu-item")
    expect(receipt).toHaveTextContent("Sep 20 10:30 AM")
    expect(receipt).toHaveTextContent(/GPT-6 Luna · \$0\.0/)
    // The usage header replaces the plain "Model:" line, not adds to it.
    expect(within(menu).queryByText(/^Model:/)).toBeNull()

    receipt.focus()
    fireEvent.keyDown(receipt, { key: "Enter" })
    const dialog = await screen.findByTestId("usage-details-dialog")
    expect(within(dialog).getByText("Usage details")).toBeInTheDocument()
    expect(within(dialog).getByText("Total tokens")).toBeInTheDocument()
  })

  it("explains high token use from an info button, not in the feed", async () => {
    render(() => (
      <MessageActions {...baseProps} isUser={false} highInputTokens={84_000} />
    ))
    expect(screen.queryByText(/Long chats can cost more/)).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: "Understand long-chat costs" })
    )
    const note = await screen.findByRole("dialog")
    expect(note).toHaveTextContent(
      `This reply used ${(84_000).toLocaleString()} input tokens. Long chats can cost more`
    )
  })

  it("has no info button when token use is ordinary", () => {
    render(() => <MessageActions {...baseProps} isUser={false} />)
    expect(screen.queryByTestId("message-usage-hint")).toBeNull()
  })

  it("says in More how Ditto tuned an Auto reply", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        usage={{
          model: "openai/gpt-6-luna",
          agentTurns: 1,
          inputTokens: 1_000,
          outputTokens: 200,
          costCredits: 300_000,
          billed: true,
          costAvailable: true,
          execution: {
            routing: {
              mode: "auto",
              model: "openai/gpt-6-luna",
              effort: "low",
              level: "quick",
              tier: "fast",
              reason: "simple",
              decisionMs: 120,
            },
            requestedModel: "ditto/auto",
            finalModel: "openai/gpt-6-luna",
            totalAttempts: 1,
            attempts: [],
          },
        }}
      />
    ))
    const menu = await openMoreMenu()
    expect(within(menu).getByTestId("message-usage-tuned")).toHaveTextContent(
      "Tuned by Auto · Fast · Low reasoning"
    )
  })

  const autoUsage = (finalModel: string, mode = "auto") => ({
    model: "anthropic/claude-haiku-5.5",
    agentTurns: 1,
    inputTokens: 1_000,
    outputTokens: 200,
    costCredits: 300_000,
    billed: true,
    costAvailable: true,
    execution: {
      routing: {
        mode,
        model: "anthropic/claude-haiku-5.5",
        effort: "low",
        level: "balanced",
        tier: "fast",
        reason: "simple",
        decisionMs: 120,
      },
      requestedModel: "ditto/auto-balanced",
      finalModel,
      totalAttempts: 1,
      attempts: [],
    },
  })

  it("names the model that answered an Auto reply, without a cost, and opens its usage", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        showAutoModel
        // A fallback answered: the reply names it, not the model Auto chose.
        usage={autoUsage("z-ai/glm-5.3-flash")}
      />
    ))
    const model = screen.getByTestId("message-auto-model")
    expect(model).toHaveAccessibleName(/^GLM[- ]5\.3[- ]Flash Usage details$/i)
    expect(screen.queryByText(/\$0\.0/)).toBeNull()

    model.focus()
    fireEvent.click(model)
    const dialog = await screen.findByTestId("usage-details-dialog")
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(model).toHaveFocus())
  })

  it("names no model on a reply whose model the user picked, or where the row does not ask", () => {
    render(() => (
      <>
        <MessageActions
          {...baseProps}
          isUser={false}
          showAutoModel
          usage={autoUsage("anthropic/claude-haiku-5.5", "manual")}
        />
        <MessageActions
          {...baseProps}
          isUser={false}
          usage={autoUsage("anthropic/claude-haiku-5.5")}
        />
      </>
    ))
    expect(screen.queryByTestId("message-auto-model")).toBeNull()
  })

  it("keeps primary actions inline on non-compact rows and offers Report response in More", async () => {
    render(() => <MessageActions {...baseProps} isUser={false} />)
    for (const name of ["Copy message", "Like response", "Dislike response"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument()
    }
    expect(
      screen.queryByRole("button", { name: "Report response" })
    ).not.toBeInTheDocument()

    const menu = await openMoreMenu()
    expect(
      within(menu).getByRole("menuitem", { name: "Report response" })
    ).toBeInTheDocument()
    for (const removed of ["Helpful response", "Unhelpful response"]) {
      expect(
        within(menu).queryByRole("menuitem", { name: removed })
      ).not.toBeInTheDocument()
    }
  })

  it("offers Send to another agent in More when the feed passes the message text", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        forwardSource="Handoff note for Research"
      />
    ))
    const menu = await openMoreMenu()
    const forward = within(menu).getByRole("menuitem", {
      name: "Send to another agent",
    })
    expect(forward).toHaveAttribute(
      "data-forward-text",
      "Handoff note for Research"
    )
  })

  it("leaves Send to another agent out without forwardable text", async () => {
    render(() => (
      <MessageActions {...baseProps} isUser={false} forwardSource="   " />
    ))
    const menu = await openMoreMenu()
    expect(
      within(menu).queryByRole("menuitem", { name: "Send to another agent" })
    ).not.toBeInTheDocument()
  })

  it("keeps Report response in More and omits Helpful and Unhelpful", async () => {
    isReadAloudSupportedMock.mockReturnValue(true)
    isReadAloudPlayingMock.mockReturnValue(true)
    readAloudPairIdMock.mockReturnValue(baseProps.pairID)
    readAloudTargetMock.mockReturnValue("response")
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        kgID=""
        canReply
        onReply={vi.fn()}
        canCopyUnformatted
        copyUnformattedSource="**Answer**"
        saveResponseSource="# Answer\n\nBody"
        forwardSource="Answer"
      />
    ))
    const menu = await openMoreMenu()
    for (const removed of ["Helpful response", "Unhelpful response"]) {
      expect(
        within(menu).queryByRole("menuitem", { name: removed })
      ).not.toBeInTheDocument()
    }
    for (const kept of [
      "Reply",
      "Copy unformatted",
      "Save as document",
      "Pause read aloud",
      "Bookmark",
      "Copy link",
      "Share",
      "Send to another agent",
      "Report response",
      "Delete",
    ]) {
      expect(
        within(menu).getByRole("menuitem", { name: kept })
      ).toBeInTheDocument()
    }
  })

  it("returns focus to More actions after closing Usage details and after dismissing the menu", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        usage={{
          model: "openai/gpt-6-luna",
          agentTurns: 1,
          inputTokens: 1_000,
          outputTokens: 200,
          costCredits: 300_000,
          billed: true,
          costAvailable: true,
        }}
      />
    ))
    const menu = await openMoreMenu()
    const receipt = within(menu).getByTestId("message-usage-menu-item")
    receipt.focus()
    fireEvent.keyDown(receipt, { key: "Enter" })
    flush()
    const dialog = await screen.findByTestId("usage-details-dialog")
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true)
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(dialog, { key: "Escape" })
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus()
    )

    const reopenedMenu = await openMoreMenu()
    fireEvent.keyDown(reopenedMenu, { key: "Escape" })
    flush()
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus()
    })
  })

  it("disables menu actions if a visible row becomes optimistic", async () => {
    const [optimistic, setOptimistic] = createSignal(false)
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        isOptimistic={optimistic()}
      />
    ))
    const menu = await openMoreMenu()
    setOptimistic(true)
    flush()
    const more = screen.getByRole("button", { name: "More actions" })
    // Opening the menu focuses this Button; a focused Button stays natively
    // enabled and uses aria-disabled so keyboard focus is not dropped.
    expect(more).toHaveAttribute("aria-disabled", "true")
    expect(more).toHaveFocus()
    expect(
      within(menu).getByRole("menuitem", { name: "Bookmark" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      within(menu).getByRole("menuitem", { name: "Delete" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      within(menu).getByRole("menuitem", { name: "Report response" })
    ).toHaveAttribute("aria-disabled", "true")
  })

  it("renders Report response on AI messages, including one with nothing to rate", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        canEvaluate={false}
        kgID=""
      />
    ))
    const menu = await openMoreMenu()
    expect(
      within(menu).getByTestId("message-report-menu-item")
    ).toBeInTheDocument()
    expect(
      within(menu).getByRole("menuitem", { name: "Report response" })
    ).toBeInTheDocument()
  })

  it("offers Report response on an unsaved reply that brings its own report handler", async () => {
    const submit = vi.fn().mockResolvedValue(true)
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        hideActions={{ delete: true, feedback: true }}
        reportHandler={{ note: "Shared with the team.", submit }}
      />
    ))
    const menu = await openMoreMenu()
    const report = within(menu).getByRole("menuitem", {
      name: "Report response",
    })
    report.focus()
    fireEvent.keyDown(report, { key: "Enter" })
    flush()
    expect(await screen.findByText(/Shared with the team/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Submit report" }))
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith("inappropriate", "")
    )
  })

  it("does not offer Report response on the user's own message", async () => {
    render(() => <MessageActions {...baseProps} isUser />)
    const menu = await openMoreMenu()
    expect(
      within(menu).queryByRole("menuitem", { name: "Report response" })
    ).not.toBeInTheDocument()
  })

  it("hides Report response when feedback is hidden or the graph is read-only", async () => {
    const { unmount } = render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        hideActions={{ feedback: true }}
      />
    ))
    const hidden = await openMoreMenu()
    expect(
      within(hidden).queryByRole("menuitem", { name: "Report response" })
    ).not.toBeInTheDocument()
    unmount()

    isWritableMock.mockReturnValue(false)
    render(() => <MessageActions {...baseProps} isUser={false} compact />)
    const readOnly = await openMoreMenu()
    expect(
      within(readOnly).queryByRole("menuitem", { name: "Report response" })
    ).not.toBeInTheDocument()
  })

  it("keeps report details for retry but clears them on Cancel", async () => {
    render(() => (
      <MessageActions {...baseProps} isUser={false} compact kgID="app_1_user" />
    ))
    const openReport = async () => {
      const menu = await openMoreMenu()
      const report = within(menu).getByRole("menuitem", {
        name: "Report response",
      })
      report.focus()
      fireEvent.keyDown(report, { key: "Enter" })
      flush()
      return within(await screen.findByRole("dialog"))
    }
    const dialog = await openReport()
    const harmful = dialog.getByRole("button", { name: "Harmful" })
    const details = dialog.getByRole("textbox")
    fireEvent.click(harmful)
    fireEvent.input(details, { target: { value: "Synthetic draft" } })
    flush()
    submitFlagMock.mockResolvedValueOnce(false)
    fireEvent.click(dialog.getByRole("button", { name: "Submit report" }))
    await dialog.findByRole("alert")
    expect(details).toHaveValue("Synthetic draft")
    expect(harmful).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }))
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const reopened = await openReport()
    expect(reopened.queryByRole("alert")).toBeNull()
    expect.soft(reopened.getByRole("textbox")).toHaveValue("")
    expect(
      reopened.getByRole("button", { name: "Inappropriate" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(submitFlagMock).toHaveBeenCalledTimes(1)
  })

  it("submits the chosen reason through the existing flag path", async () => {
    render(() => (
      <MessageActions {...baseProps} isUser={false} compact kgID="app_1_user" />
    ))
    const menu = await openMoreMenu()
    const report = within(menu).getByRole("menuitem", {
      name: "Report response",
    })
    report.focus()
    fireEvent.keyDown(report, { key: "Enter" })
    flush()
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("Report response")).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: "Offensive" }))
    flush()
    const details = within(dialog).getByPlaceholderText("Optional details")
    fireEvent.input(details, { target: { value: "  personal attack  " } })
    flush()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Submit report" })
    )
    await waitFor(() =>
      expect(submitFlagMock).toHaveBeenCalledWith(
        "offensive",
        "  personal attack  "
      )
    )
  })
})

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
    flush()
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
    flush()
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
    flush()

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
    flush()
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, {
      button: 0,
      pointerType: "mouse",
    })
    flush()
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(copyPlainItem)
    flush()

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
    // Not marked as a model reply (a transcript row): no engagement event.
    expect(recordCopyMock).not.toHaveBeenCalled()
  })

  it("records a plain-text copy of a model reply as engagement", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        canCopyUnformatted
        copyUnformattedSource="**Done.**"
        tracksEngagement
      />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    flush()
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(copyPlainItem)
    flush()
    await waitFor(() => {
      expect(recordCopyMock).toHaveBeenCalledWith(baseProps.pairID)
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
    flush()
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, {
      button: 0,
      pointerType: "mouse",
    })
    flush()
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(copyPlainItem)
    flush()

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
    flush()
    const copyPlainItem = await screen.findByRole("menuitem", {
      name: "Copy unformatted",
    })
    fireEvent.pointerDown(copyPlainItem, {
      button: 0,
      pointerType: "mouse",
    })
    flush()
    fireEvent.pointerUp(copyPlainItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(copyPlainItem)
    flush()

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
    flush()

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
    flush()

    expect(screen.queryByText("Copy unformatted")).not.toBeInTheDocument()
    expect(copyTextToClipboardMock).not.toHaveBeenCalled()
  })
})

describe("compact assistant actions", () => {
  afterEach(cleanup)

  it("keeps Copy and More visible and offers Report response in More", async () => {
    render(() => <MessageActions {...baseProps} isUser={false} compact />)
    expect(
      screen.getByRole("button", { name: "Copy message" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Like response" })
    ).not.toBeInTheDocument()
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    flush()
    await screen.findByRole("menu")
    expect(
      screen.queryByRole("menuitem", { name: "Helpful response" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Unhelpful response" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Report response" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Bookmark" })
    ).toBeInTheDocument()
  })

  it("omits copy and ratings for an unknown response and still offers Report response", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        canCopy={false}
        canEvaluate={false}
      />
    ))
    expect(
      screen.queryByRole("button", { name: "Copy message" })
    ).not.toBeInTheDocument()
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    flush()
    await screen.findByRole("menu")
    expect(
      screen.queryByRole("menuitem", { name: "Helpful response" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Unhelpful response" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Report response" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Bookmark" })
    ).toBeInTheDocument()
  })

  it("omits both inline Reply and overflow Reply when canReply is false", async () => {
    const onReply = vi.fn()
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        canCopy={false}
        canReply={false}
        onReply={onReply}
      />
    ))
    expect(
      screen.queryByRole("button", { name: "Reply to message" })
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId("message-reply-action")).not.toBeInTheDocument()

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More actions" }),
      { button: 0, pointerType: "mouse" }
    )
    flush()
    const menu = await screen.findByRole("menu")
    expect(within(menu).queryByTestId("message-reply-menu-item")).toBeNull()
    expect(within(menu).queryByRole("menuitem", { name: "Reply" })).toBeNull()
  })

  it("keeps composer focus after clicking inline Reply or overflow menu Reply on desktop", async () => {
    const composer = document.createElement("textarea")
    document.body.appendChild(composer)
    const onReply = vi.fn(() => {
      composer.focus({ preventScroll: true })
    })

    try {
      render(() => (
        <MessageActions
          {...baseProps}
          isUser={false}
          compact
          canReply
          onReply={onReply}
        />
      ))

      const inlineReply = screen.getByTestId("message-reply-action")
      inlineReply.focus()
      fireEvent.click(inlineReply)
      expect(onReply).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(composer)

      composer.blur()
      fireEvent.pointerDown(
        screen.getByRole("button", { name: "More actions" }),
        { button: 0, pointerType: "mouse" }
      )
      flush()
      const menu = await screen.findByRole("menu")
      const replyMenuItem = within(menu).getByTestId("message-reply-menu-item")
      replyMenuItem.focus()
      fireEvent.keyDown(replyMenuItem, { key: "Enter" })
      flush()

      await waitFor(() => {
        expect(onReply).toHaveBeenCalledTimes(2)
        expect(document.activeElement).toBe(composer)
      })
    } finally {
      composer.remove()
    }
  })
})

describe("response document menu", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })
  it("keeps ordinary long replies to Copy and More while Save remains keyboard reachable", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        menuOnlyDocumentAction
        saveResponseSource={
          "# Detailed response\n\n" + "Useful prose. ".repeat(60)
        }
        kgID=""
      />
    ))
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Copy message", "More actions"])
    const trigger = screen.getByRole("button", { name: "More actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const save = await screen.findByRole("menuitem", {
      name: "Save as document",
    })
    save.focus()
    fireEvent.keyDown(save, { key: "Enter" })
    flush()
    expect(saveResponseMock).toHaveBeenCalledOnce()
  })

  it("offers an explicit Save as document action for an answer", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        saveResponseSource="# Actual answer\n\nUseful prose."
        kgID=""
      />
    ))
    const trigger = screen.getByRole("button", { name: "More actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const save = await screen.findByRole("menuitem", {
      name: "Save as document",
    })
    save.focus()
    fireEvent.keyDown(save, { key: "Enter" })
    flush()
    expect(saveResponseMock).toHaveBeenCalledOnce()
  })
})

describe("compact prompt actions", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    isWritableMock.mockReturnValue(true)
  })

  const openMenu = async () => {
    const trigger = screen.getByRole("button", { name: "More actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    return screen.findByRole("menu")
  }

  it("uses one inline More target and keeps keyboard Copy and Edit in its menu", async () => {
    const onCopy = vi.fn(async () => true)
    render(() => (
      <MessageActions {...baseProps} compactUser canEdit onCopy={onCopy} />
    ))
    expect(screen.getAllByRole("button")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "More actions" })).toHaveClass(
      "h-11",
      "w-11"
    )
    const menu = await openMenu()
    expect(
      within(menu).getByRole("menuitem", { name: "Edit message" })
    ).toBeInTheDocument()
    const copy = within(menu).getByRole("menuitem", { name: "Copy message" })
    copy.focus()
    fireEvent.keyDown(copy, { key: "Enter" })
    flush()
    await waitFor(() => expect(onCopy).toHaveBeenCalledOnce())
    expect(await screen.findByRole("status")).toHaveTextContent("Copied!")
  })

  it("preserves focus handed to the composer by Edit", async () => {
    render(() => (
      <>
        <textarea aria-label="Composer" />
        <MessageActions
          {...baseProps}
          compactUser
          canEdit
          onEdit={() =>
            screen.getByRole("textbox", { name: "Composer" }).focus()
          }
        />
      </>
    ))
    const menu = await openMenu()
    const edit = within(menu).getByRole("menuitem", { name: "Edit message" })
    edit.focus()
    fireEvent.keyDown(edit, { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Composer" })).toHaveFocus()
    )
  })

  it("preserves copy access but not edit while a prompt is pending", async () => {
    render(() => (
      <MessageActions {...baseProps} compactUser canEdit isOptimistic />
    ))
    expect(
      screen.getByRole("button", { name: "More actions" })
    ).not.toBeDisabled()
    const menu = await openMenu()
    expect(
      within(menu).getByRole("menuitem", { name: "Copy message" })
    ).not.toHaveAttribute("aria-disabled", "true")
    expect(
      within(menu).getByRole("menuitem", { name: "Edit message" })
    ).toHaveAttribute("aria-disabled", "true")
  })

  it("does not expose unavailable Copy or read-only Edit in the menu", async () => {
    isWritableMock.mockReturnValue(false)
    render(() => (
      <MessageActions {...baseProps} compactUser canEdit canCopy={false} />
    ))
    const menu = await openMenu()
    expect(
      within(menu).queryByRole("menuitem", { name: "Copy message" })
    ).not.toBeInTheDocument()
    expect(
      within(menu).queryByRole("menuitem", { name: "Edit message" })
    ).not.toBeInTheDocument()
    expect(
      within(menu).queryByRole("menuitem", { name: "Delete" })
    ).not.toBeInTheDocument()
  })

  it("keeps exact model and time in assistant More, with Copy still inline", async () => {
    render(() => (
      <MessageActions
        {...baseProps}
        isUser={false}
        compact
        modelLabel="moonshotai/kimi-k2.6"
        timestampLabel="Sep 21 7:00 AM"
      />
    ))
    expect(
      screen.getByRole("button", { name: "Copy message" })
    ).toBeInTheDocument()
    expect(screen.queryByText(/moonshotai/)).not.toBeInTheDocument()
    const menu = await openMenu()
    expect(within(menu).getByText("Sep 21 7:00 AM")).toBeInTheDocument()
    expect(
      within(menu).getByText(/Model: moonshotai\/kimi-k2\.6/)
    ).toBeInTheDocument()
  })
})

it("extracts copy text without parsing handlers into the live document", () => {
  let text = ""
  const parses = liveDocumentHandlerParses(() => {
    text = markdownSourceToPlainText(
      `Hi <img src=x alt="there" onerror="window.__xss=1">`
    )
  })

  expect(parses).toEqual([])
  expect(text).toBe("Hi there")
})

describe("memory link actions", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    copyTextToClipboardMock.mockResolvedValue(true)
  })

  const openMenu = async () => {
    const trigger = screen.getByRole("button", { name: "More actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    return screen.findByRole("menu")
  }

  const choose = async (name: string) => {
    const item = await screen.findByRole("menuitem", { name })
    item.focus()
    fireEvent.keyDown(item, { key: "Enter" })
    flush()
  }

  it("Copy link copies the turn's share.heyditto.ai link", async () => {
    render(() => <MessageActions {...baseProps} compactUser kgID="" />)
    await openMenu()
    await choose("Copy link")

    await waitFor(() =>
      expect(copyTextToClipboardMock).toHaveBeenCalledWith(
        "https://share.heyditto.ai/s/Ab3xYz9K2m"
      )
    )
    expect(memoryLinkMocks.ensure).toHaveBeenCalledWith("pair-1")
    expect(screen.queryByTestId("memory-share-dialog")).not.toBeInTheDocument()
  })

  it("falls back to the share dialog when the clipboard refuses the write", async () => {
    copyTextToClipboardMock.mockResolvedValue(false)
    render(() => <MessageActions {...baseProps} compactUser kgID="" />)
    await openMenu()
    await choose("Copy link")

    expect(await screen.findByTestId("memory-share-dialog")).toHaveTextContent(
      "pair-1"
    )
  })

  it("opens the dialog rather than claim a copy when the link has no URL", async () => {
    memoryLinkMocks.ensure.mockResolvedValueOnce({
      shareId: "Ab3xYz9K2m",
      publicUrl: "",
      visibility: "shared",
    })
    render(() => <MessageActions {...baseProps} compactUser kgID="" />)
    await openMenu()
    await choose("Copy link")

    expect(await screen.findByTestId("memory-share-dialog")).toBeInTheDocument()
    expect(copyTextToClipboardMock).not.toHaveBeenCalled()
  })

  it("Share opens the share dialog for this turn", async () => {
    render(() => (
      <MessageActions {...baseProps} isUser={false} compact kgID="" />
    ))
    await openMenu()
    await choose("Share")

    expect(await screen.findByTestId("memory-share-dialog")).toHaveTextContent(
      "pair-1"
    )
  })

  it("offers no link for a shared graph or a turn that is still streaming", async () => {
    const { unmount } = render(() => (
      <MessageActions {...baseProps} compactUser kgID="app_team_owner" />
    ))
    const menu = await openMenu()
    expect(
      within(menu).queryByRole("menuitem", { name: "Copy link" })
    ).toBeNull()
    expect(within(menu).queryByRole("menuitem", { name: "Share" })).toBeNull()
    unmount()

    render(() => (
      <MessageActions {...baseProps} compactUser isOptimistic kgID="" />
    ))
    const pendingMenu = await openMenu()
    expect(
      within(pendingMenu).queryByRole("menuitem", { name: "Copy link" })
    ).toBeNull()
  })

  it.each(["pending-1790827774422", "remote-turn-1"])(
    "says a finished row with placeholder id %s is still saving instead of linking it",
    async (pairID) => {
      render(() => (
        <MessageActions {...baseProps} compactUser pairID={pairID} kgID="" />
      ))
      const menu = await openMenu()
      expect(
        within(menu).queryByRole("menuitem", { name: "Copy link" })
      ).toBeNull()
      expect(within(menu).queryByRole("menuitem", { name: "Share" })).toBeNull()
      const saving = within(menu).getByRole("menuitem", {
        name: "Still saving…",
      })
      expect(saving).toHaveAttribute("aria-disabled", "true")
      expect(memoryLinkMocks.ensure).not.toHaveBeenCalled()
    }
  )
})

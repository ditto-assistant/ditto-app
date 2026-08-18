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
import MessageActions from "./MessageActions"

const { triggerHapticMock, trackMock, isWritableMock, toastSuccessMock } =
  vi.hoisted(() => ({
    triggerHapticMock: vi.fn(),
    trackMock: vi.fn(),
    isWritableMock: vi.fn(() => true),
    toastSuccessMock: vi.fn(),
  }))

vi.mock("sonner-solid", () => ({
  toast: {
    dismiss: vi.fn(),
    success: toastSuccessMock,
  },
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

    const railTrigger = screen.getByRole("button", {
      name: "Show message actions",
    })
    fireEvent.click(railTrigger)
    screen.getByRole("button", { name: "Edit message" }).click()

    expect(triggerHapticMock).toHaveBeenCalledWith("light")
    expect(trackMock).toHaveBeenCalledWith("conversation", { action: "edit" })
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(railTrigger).toHaveAttribute("aria-expanded", "false")
  })
})

describe("MessageActions - Copy feedback", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    isWritableMock.mockReturnValue(true)
  })

  it("confirms a successful copy with visible feedback", async () => {
    const onCopy = vi.fn(async () => true)
    render(() => <MessageActions {...baseProps} onCopy={onCopy} />)

    const railTrigger = screen.getByRole("button", {
      name: "Show message actions",
    })
    fireEvent.click(railTrigger)
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }))

    expect(railTrigger).toHaveAttribute("aria-expanded", "false")
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(1))
    expect(toastSuccessMock).toHaveBeenCalledWith("Copied!")
  })

  it("keeps the rail open for its nested More trigger", () => {
    render(() => <MessageActions {...baseProps} />)

    const railTrigger = screen.getByRole("button", {
      name: "Show message actions",
    })
    fireEvent.click(railTrigger)
    const moreTrigger = screen.getByRole("button", { name: "More actions" })

    expect(moreTrigger).toHaveAttribute(
      "data-v2-response-actions-overflow-trigger"
    )
    fireEvent.click(moreTrigger)
    expect(railTrigger).toHaveAttribute("aria-expanded", "true")
  })
})

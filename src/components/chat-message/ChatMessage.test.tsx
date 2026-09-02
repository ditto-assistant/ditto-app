import { cleanup, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import ChatMessage from "./ChatMessage"

interface AvatarMockProps {
  children?: JSX.Element
  class?: string
  src?: string
  alt?: string
}

interface MessageActionsMockProps {
  canEdit?: boolean
  canDelete?: boolean
  canCopyUnformatted?: boolean
  onEdit?: () => void
  onDelete?: () => void
}

vi.mock("@/components/ui/avatar", () => ({
  Avatar: (props: AvatarMockProps) => (
    <span data-testid="avatar" class={props.class}>
      {props.children}
    </span>
  ),
  AvatarFallback: (props: AvatarMockProps) => <span>{props.children}</span>,
  AvatarImage: (props: AvatarMockProps) => (
    <img src={props.src} alt={props.alt} class={props.class} />
  ),
}))

vi.mock("@/hooks/useFontSize", () => ({
  useFontSize: () => ({ fontSize: () => "medium" }),
}))

const confirmMemoryDeletionMock = vi.fn()

vi.mock("@/hooks/useMemoryDeletion", () => ({
  createMemoryDeletion: () => ({
    confirmMemoryDeletion: confirmMemoryDeletionMock,
  }),
}))

const beginMessageEditMock = vi.fn()
const focusMainInputMock = vi.fn()

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    beginMessageEdit: beginMessageEditMock,
    focusMainInput: focusMainInputMock,
  }),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))

vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children?: JSX.Element }) => (
    <div class="markdown-content">{props.children}</div>
  ),
}))

vi.mock("./MessageActions", () => ({
  default: (props: MessageActionsMockProps) => (
    <div
      data-testid="message-actions"
      data-can-copy-unformatted={String(props.canCopyUnformatted === true)}
    >
      {props.canEdit && (
        <button data-testid="edit-button" onClick={() => props.onEdit?.()}>
          Edit
        </button>
      )}
      {props.canDelete !== false && (
        <button data-testid="delete-button" onClick={() => props.onDelete?.()}>
          Delete
        </button>
      )}
    </div>
  ),
}))

vi.mock("./MessagePartsRenderer", () => ({
  default: () => <div data-testid="message-parts" />,
}))

describe("ChatMessage", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  // Regression: the transcript renderer was originally placed in the
  // "no v2 parts" markdown fallback, but connector memories always arrive WITH
  // outputParts — so the feature was dead on every real payload while the
  // component's own unit tests passed. Assert through ChatMessage with parts.
  it("renders a connector transcript as individual bubbles when output arrives as v2 parts", () => {
    const { container } = render(() => (
      <ChatMessage
        outputParts={[
          {
            type: "text",
            content: "Marcus: hello there\nJordan: hi\nJordan: how are you?",
          },
        ]}
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        source="chat:slack:channel"
        sourceContext="#frontend"
        menuProps={{ id: "connector-1" }}
      />
    ))

    const transcript = container.querySelector(".connector-transcript")
    expect(transcript).not.toBeNull()
    expect(transcript?.getAttribute("data-platform")).toBe("slack")
    expect(container.querySelectorAll(".connector-bubble")).toHaveLength(3)
    // Jordan speaks twice in a row: named once, second bubble is a continuation.
    expect(container.querySelectorAll(".is-continuation")).toHaveLength(1)
  })

  it("renders the connector provenance header as a chip, not bracket text", () => {
    const { container } = render(() => (
      <ChatMessage
        inputParts={[
          {
            type: "text",
            content: "[slack \u00b7 #frontend \u00b7 2026-08-06 21:44]",
          },
        ]}
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        source="chat:slack:channel"
        menuProps={{ id: "connector-2" }}
      />
    ))

    const chip = container.querySelector(".connector-header-chip")
    expect(chip).not.toBeNull()
    expect(chip?.textContent).toContain("#frontend")
    expect(chip?.textContent).not.toContain("[")
  })

  it("leaves a non-connector source on the normal markdown path", () => {
    const { container } = render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Marcus: hello there" }]}
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        source="claude-code"
        menuProps={{ id: "plain-1" }}
      />
    ))
    expect(container.querySelector(".connector-transcript")).toBeNull()
  })

  it("reports copyable rendered Markdown to the message actions", async () => {
    render(() => (
      <ChatMessage
        content="# Launch plan"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "markdown-copy-1" }}
      />
    ))

    await vi.waitFor(() => {
      expect(screen.getByTestId("message-actions")).toHaveAttribute(
        "data-can-copy-unformatted",
        "true"
      )
    })
  })

  it("does not report non-Markdown assistant content as copyable Markdown", () => {
    render(() => (
      <ChatMessage
        outputParts={[
          {
            type: "image",
            content: "https://example.com/generated-image.png",
          },
        ]}
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "image-only-1" }}
      />
    ))

    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-can-copy-unformatted",
      "false"
    )
  })

  it("uses the provided profile avatar for user messages", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        userAvatarSrc="https://example.com/profile.png"
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.getByAltText("User Avatar")).toHaveAttribute(
      "src",
      "https://example.com/profile.png"
    )
  })

  it("decorates an agent-saved memory with a provenance banner naming the source", () => {
    render(() => (
      <ChatMessage
        content="Completed hourly GitHub triage."
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isAgentSaved
        source="claude-code"
        menuProps={{ id: "message-1" }}
      />
    ))

    const banner = screen.getByTestId("agent-memory-banner")
    expect(banner).toHaveTextContent("Saved to memory by claude-code")
    expect(banner.closest(".chat-message-row")).toHaveClass("is-agent-memory")
  })

  it("labels a default 'mcp' source generically in the provenance banner", () => {
    render(() => (
      <ChatMessage
        content="Research summary."
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isAgentSaved
        source="mcp"
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.getByTestId("agent-memory-banner")).toHaveTextContent(
      "Saved to memory by an agent"
    )
  })

  it("does not show the provenance banner on a typed user message", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.queryByTestId("agent-memory-banner")).not.toBeInTheDocument()
  })

  it("does not offer Edit on an agent-saved memory, even when latest", () => {
    render(() => (
      <ChatMessage
        content="Saved context."
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isAgentSaved
        source="cursor"
        isLatestMessagePair
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
  })

  it("does not offer Edit when the pair is not the latest message", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isLatestMessagePair={false}
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
  })

  it("does not offer Edit on assistant messages, even if latest", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        isLatestMessagePair={true}
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
  })

  it("does not offer Edit on an optimistic (in-flight) latest message", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isOptimistic
        isLatestMessagePair={true}
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
  })

  it("offers Edit on the latest user message pair", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isLatestMessagePair={true}
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.getByTestId("edit-button")).toBeInTheDocument()
  })

  it("offers Edit and Delete to the message author", () => {
    render(() => (
      <ChatMessage
        content="My shared message"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        authorUID="member-a"
        actorUID="member-a"
        isLatestMessagePair
        menuProps={{ id: "message-own" }}
      />
    ))

    expect(screen.getByTestId("edit-button")).toBeInTheDocument()
    expect(screen.getByTestId("delete-button")).toBeInTheDocument()
  })

  it("offers Delete but not Edit to an explicit company owner/admin", () => {
    render(() => (
      <ChatMessage
        content="A member's shared message"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        authorUID="member-a"
        actorUID="company-admin"
        canModerate
        isLatestMessagePair
        menuProps={{ id: "message-moderated" }}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
    expect(screen.getByTestId("delete-button")).toBeInTheDocument()
  })

  it("hides Edit and Delete on a peer-authored message", () => {
    render(() => (
      <ChatMessage
        content="A teammate's shared message"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        authorUID="member-a"
        actorUID="member-b"
        isLatestMessagePair
        menuProps={{ id: "message-peer" }}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
    expect(screen.queryByTestId("delete-button")).not.toBeInTheDocument()
  })

  it("keeps legacy rows without author identity mutable", () => {
    render(() => (
      <ChatMessage
        content="Legacy message"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        actorUID="member-b"
        isLatestMessagePair
        menuProps={{ id: "message-legacy" }}
      />
    ))

    expect(screen.getByTestId("edit-button")).toBeInTheDocument()
    expect(screen.getByTestId("delete-button")).toBeInTheDocument()
  })

  it("forwards the concrete graph through Delete and Edit", () => {
    render(() => (
      <ChatMessage
        content="Shared message"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        actorUID="member-a"
        authorUID="member-a"
        kgID="app_company_owner"
        isLatestMessagePair
        menuProps={{ id: "message-shared" }}
      />
    ))

    screen.getByTestId("delete-button").click()
    expect(confirmMemoryDeletionMock).toHaveBeenCalledWith("message-shared", {
      kgID: "app_company_owner",
    })

    screen.getByTestId("edit-button").click()
    expect(beginMessageEditMock).toHaveBeenCalledWith(
      "message-shared",
      "Shared message",
      "app_company_owner"
    )
  })

  it("starts a transactional edit and refocuses the input", () => {
    render(() => (
      <ChatMessage
        content="Hello there"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isLatestMessagePair={true}
        menuProps={{ id: "message-1" }}
      />
    ))

    screen.getByTestId("edit-button").click()

    expect(beginMessageEditMock).toHaveBeenCalledWith(
      "message-1",
      "Hello there"
    )
    expect(focusMainInputMock).toHaveBeenCalled()
  })

  it("extracts text from inputParts for Edit when v2 parts are used", () => {
    render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isLatestMessagePair={true}
        menuProps={{ id: "message-2" }}
        inputParts={[
          { type: "text", content: "Hello " },
          { type: "text", content: "world" },
        ]}
      />
    ))

    screen.getByTestId("edit-button").click()

    expect(beginMessageEditMock).toHaveBeenCalledWith(
      "message-2",
      "Hello world"
    )
  })

  it("does not offer Edit for an empty user message", () => {
    render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isLatestMessagePair={true}
        menuProps={{ id: "message-empty" }}
        inputParts={[{ type: "text", content: "   " }]}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
  })

  it("does not offer Edit when resending would drop an attachment", () => {
    render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isLatestMessagePair={true}
        menuProps={{ id: "message-with-image" }}
        inputParts={[
          { type: "text", content: "Describe this" },
          { type: "image", content: "https://example.com/image.png" },
        ]}
      />
    ))

    expect(screen.queryByTestId("edit-button")).not.toBeInTheDocument()
  })
})

describe("gen UI provenance chip", () => {
  // The durable path: the backend stamps a2ui on the pair's first text part
  // (backend#2224) and the bubble reads it — no in-memory record needed, so
  // the chip survives a reload.
  it("renders the chip from the pair's a2ui echo", () => {
    const { container } = render(() => (
      <ChatMessage
        inputParts={[
          {
            type: "text",
            content: "Hold the launch.",
            a2ui: {
              uiId: "call_777",
              actionId: "hold",
              cardTitle: "Review the launch checklist",
              actionLabel: "Hold",
            },
          },
        ]}
        timestamp={new Date("2026-08-28T12:00:00Z")}
        isUser={true}
        menuProps={{ id: "pair-echo-1" }}
      />
    ))
    const chip = container.querySelector(".v2-gen-ui-provenance")
    expect(chip).not.toBeNull()
    expect(chip?.textContent).toContain("Review the launch checklist")
    expect(chip?.textContent).toContain("Hold")
  })

  it("labels an echo without display copy from history, else generically", () => {
    const { container } = render(() => (
      <ChatMessage
        inputParts={[
          {
            type: "text",
            content: "Hold the launch.",
            a2ui: { uiId: "call_unknown" },
          },
        ]}
        timestamp={new Date("2026-08-28T12:00:00Z")}
        isUser={true}
        menuProps={{ id: "pair-echo-2" }}
      />
    ))
    expect(
      container.querySelector(".v2-gen-ui-provenance")?.textContent
    ).toContain("Answered a card")
  })

  it("shows no chip on assistant messages or unmarked user turns", () => {
    const { container } = render(() => (
      <ChatMessage
        inputParts={[{ type: "text", content: "plain message" }]}
        timestamp={new Date("2026-08-28T12:00:00Z")}
        isUser={true}
        menuProps={{ id: "pair-plain" }}
      />
    ))
    expect(container.querySelector(".v2-gen-ui-provenance")).toBeNull()
  })
})

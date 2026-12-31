import { peerMessageFixture } from "@/simulator/peerMessageFixture"
import {
  applyChatProgressEvent,
  beginChatProgressTurn,
  pauseChatProgressForContent,
  resetChatProgress,
} from "@/lib/chatProgress"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"

import { afterEach, describe, expect, it, vi } from "vitest"
import ChatMessage, { AssistantFrameContext } from "./ChatMessage"
import type { JSX } from "@solidjs/web"

interface AvatarMockProps {
  children?: JSX.Element
  class?: string
  src?: string
  alt?: string
}

interface MessageActionsMockProps {
  canEdit?: boolean
  canReply?: boolean
  canDelete?: boolean
  canCopyUnformatted?: boolean
  canCopy?: boolean
  canEvaluate?: boolean
  compact?: boolean
  compactUser?: boolean
  menuOnlyDocumentAction?: boolean
  modelLabel?: string
  timestampLabel?: string
  onEdit?: () => void
  onReply?: () => void
  onDelete?: () => void
  copyUnformattedSource?: string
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

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn(), isLoading: () => false }),
}))

vi.mock("@/hooks/useMemoryDeletion", () => ({
  createMemoryDeletion: () => ({
    confirmMemoryDeletion: confirmMemoryDeletionMock,
  }),
}))

const beginMessageEditMock = vi.fn()
const beginMessageReplyMock = vi.fn()
const focusMainInputMock = vi.fn()

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    beginMessageEdit: beginMessageEditMock,
    beginMessageReply: beginMessageReplyMock,
    focusMainInput: focusMainInputMock,
  }),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
  triggerGestureHaptic: vi.fn(),
}))

vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children?: JSX.Element; class?: string }) => (
    <div
      class={
        props.class ? `markdown-content ${props.class}` : "markdown-content"
      }
    >
      {props.children}
    </div>
  ),
}))

vi.mock("./MessageActions", () => ({
  default: (props: MessageActionsMockProps) => (
    <div
      data-testid="message-actions"
      data-can-copy={String(props.canCopy !== false)}
      data-can-evaluate={String(props.canEvaluate !== false)}
      data-compact={String(props.compact === true)}
      data-compact-user={String(props.compactUser === true)}
      data-menu-only-document={String(props.menuOnlyDocumentAction === true)}
      data-model-label={props.modelLabel}
      data-timestamp-label={props.timestampLabel}
      data-can-copy-unformatted={String(props.canCopyUnformatted === true)}
      data-copy-source={props.copyUnformattedSource}
    >
      {props.canReply && (
        <button data-testid="reply-button" onClick={() => props.onReply?.()}>
          Reply
        </button>
      )}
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
  isGenUIPart: () => false,
  default: (props: {
    parts?: Array<{ type: string; content: string }>
    header?: JSX.Element
    footer?: JSX.Element
    isMessageStreaming?: boolean
    hideToolDetails?: boolean
    answerBubble?: boolean
    agentId?: string
    liveProgress?: { summary: string; step?: number; total?: number }
    keepsLiteralTags?: boolean
    typed?: boolean
  }) => (
    <div
      data-testid="message-parts"
      data-keeps-literal-tags={String(!!props.keepsLiteralTags)}
      data-typed={String(!!props.typed)}
      data-agent-id={props.agentId ?? ""}
      data-streaming={String(!!props.isMessageStreaming)}
      data-hide-tool-details={String(!!props.hideToolDetails)}
      data-answer-bubble={String(!!props.answerBubble)}
      data-live-progress={props.liveProgress?.summary ?? ""}
      data-live-progress-step={
        props.liveProgress?.step !== undefined
          ? String(props.liveProgress.step)
          : ""
      }
    >
      {props.header}
      <span data-testid="message-parts-text">
        {props.parts
          ?.filter((part) => part.type === "text")
          .map((part) => part.content)
          .join("\n")}
      </span>
      {props.footer}
    </div>
  ),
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
    // Its messages are the bubbles; the row is not wrapped in another one.
    expect(container.querySelector(".chat-message-row")).not.toHaveClass(
      "is-assistant-bubble"
    )
    // Jordan speaks twice in a row: named once, second bubble is a continuation.
    expect(container.querySelectorAll(".is-continuation")).toHaveLength(1)
    expect(
      screen.queryByRole("img", { name: "Ditto assistant message" })
    ).not.toBeInTheDocument()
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

  it("preserves decoded sender boundaries, attachment rendering and message actions", () => {
    const raw =
      'author="Maya" | provider_user_id="1" | direction=peer | message="Status: ready"'
    const { container } = render(() => (
      <ChatMessage
        outputParts={[
          { type: "text", content: raw },
          { type: "image", content: "/image.png" },
        ]}
        connectorMessages={[
          { speaker: "Maya", text: "Status: ready", continuation: false },
        ]}
        connectorAttachments={[{ type: "image", content: "/image.png" }]}
        source="chat:telegram:group"
        sourceContext="Launch crew"
        timestamp={new Date("2026-09-19T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "decoded-memory" }}
      />
    ))
    expect(container.querySelectorAll(".connector-bubble")).toHaveLength(1)
    expect(container.querySelector(".connector-speaker")).toHaveTextContent(
      "Maya"
    )
    expect(
      container.querySelector(".connector-bubble .sr-only")
    ).toHaveTextContent("Maya:")
    expect(screen.getByText("Status: ready")).toBeInTheDocument()
    expect(screen.getByTestId("message-parts")).toBeInTheDocument()
    expect(screen.getByTestId("message-actions")).toBeInTheDocument()
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-copy-source",
      raw
    )
    expect(
      screen.queryByRole("img", { name: "Ditto assistant message" })
    ).not.toBeInTheDocument()
    expect(container.textContent).not.toContain("provider_user_id")
  })

  it("renders attachment-only imports without revealing the transport header", () => {
    const { container } = render(() => (
      <ChatMessage
        outputParts={[
          { type: "text", content: "[slack · #pricing · 2026-09-19 12:00]" },
          { type: "image", content: "/image.png" },
        ]}
        connectorMessages={[]}
        connectorAttachments={[{ type: "image", content: "/image.png" }]}
        source="chat:slack:channel"
        timestamp={new Date()}
        isUser={false}
        menuProps={{ id: "attachment-memory" }}
      />
    ))
    expect(screen.getByTestId("message-parts")).toBeInTheDocument()
    expect(container.textContent).not.toContain("[slack")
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

  it("frames an assistant reply as a bubble unless the surface asks for flat (DITTO-2635)", () => {
    const { container } = render(() => (
      <>
        <ChatMessage
          inputParts={[{ type: "text", content: "hello" }]}
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser
          menuProps={{ id: "bubble-user" }}
        />
        <ChatMessage
          outputParts={[{ type: "text", content: "Hi there!" }]}
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser={false}
          menuProps={{ id: "bubble-chat" }}
        />
        <ChatMessage
          outputParts={[{ type: "text", content: "Ran the tests." }]}
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser={false}
          assistantFrame="flat"
          menuProps={{ id: "bubble-code" }}
        />
      </>
    ))
    const rows = container.querySelectorAll(".chat-message-row")
    expect(rows).toHaveLength(3)
    expect(rows[0]).not.toHaveClass("is-assistant-bubble")
    expect(rows[1]).toHaveClass("is-assistant", "is-assistant-bubble")
    expect(
      rows[1].querySelector('[data-testid="message-parts"]')
    ).toHaveAttribute("data-answer-bubble", "true")
    expect(rows[2]).toHaveClass("is-assistant")
    expect(rows[2]).not.toHaveClass("is-assistant-bubble")
    expect(
      rows[2].querySelector('[data-testid="message-parts"]')
    ).toHaveAttribute("data-answer-bubble", "false")
  })

  it("applies .chat-answer-bubble to plain fallback assistant replies only on bubble frames", () => {
    const { container } = render(() => (
      <>
        <ChatMessage
          content="Legacy plain reply."
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser={false}
          menuProps={{ id: "fallback-bubble" }}
        />
        <ChatMessage
          content="Flat code reply."
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser={false}
          assistantFrame="flat"
          menuProps={{ id: "fallback-flat" }}
        />
        <ChatMessage
          content="User prompt."
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser
          menuProps={{ id: "fallback-user" }}
        />
      </>
    ))
    const rows = container.querySelectorAll(".chat-message-row")
    expect(rows[0].querySelector(".chat-answer-bubble")).toHaveTextContent(
      "Legacy plain reply."
    )
    expect(rows[1].querySelector(".chat-answer-bubble")).toBeNull()
    expect(rows[2].querySelector(".chat-answer-bubble")).toBeNull()
  })

  it("takes the frame from the surface, so a Ditto Code thread stays flat", () => {
    const { container } = render(() => (
      <AssistantFrameContext value={() => "flat"}>
        <ChatMessage
          outputParts={[{ type: "text", content: "Ran the tests." }]}
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser={false}
          menuProps={{ id: "frame-from-context" }}
        />
        <ChatMessage
          outputParts={[{ type: "text", content: "Explicit wins." }]}
          timestamp={new Date("2026-11-09T12:00:00Z")}
          isUser={false}
          assistantFrame="bubble"
          menuProps={{ id: "frame-explicit" }}
        />
      </AssistantFrameContext>
    ))
    const rows = container.querySelectorAll(".chat-message-row.is-assistant")
    expect(rows).toHaveLength(2)
    expect(rows[0]).not.toHaveClass("is-assistant-bubble")
    expect(rows[1]).toHaveClass("is-assistant-bubble")
  })

  it("renders the workflow suggestion under the reply, inside the reply's row", () => {
    const { container } = render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Done." }]}
        timestamp={new Date("2026-09-30T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "pair-1" }}
        afterReply={<div data-testid="after-reply" />}
      />
    ))
    const row = container.querySelector(".chat-message-row.is-assistant")!
    const after = screen.getByTestId("after-reply")
    expect(row).toContainElement(after)
    // Last in the row: below the bubble and its utility rail.
    expect(row.lastElementChild).toBe(after)
    expect(
      row
        .querySelector(".chat-message-bubble")!
        .compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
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

    expect(screen.getByAltText("User avatar")).toHaveAttribute(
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

  it("never shows an agent-saved memory as the viewer's own message (DITTO-4349)", () => {
    render(() => (
      <ChatMessage
        content="A file was shared with you."
        timestamp={new Date("2026-12-14T12:00:00Z")}
        isUser
        isAgentSaved
        source="notification"
        userAvatarSrc="https://example.com/profile.png"
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.queryByAltText("User avatar")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("img", { name: "User message" })
    ).not.toBeInTheDocument()
    const mark = screen.getByRole("img", {
      name: "Notification from Ditto",
    })
    const row = mark.closest(".chat-message-row")
    expect(row).toHaveClass("items-start")
    expect(row).not.toHaveClass("items-end")
  })

  it("keeps text in angle brackets in a workflow's report (DITTO-5067)", () => {
    const text = "**Digest — Completed**\n\nTitle: R&D <plan>"
    const draw = (source?: string) =>
      render(() => (
        <ChatMessage
          inputParts={[{ type: "text", content: text }]}
          timestamp={new Date("2026-12-31T12:00:00Z")}
          isUser
          isAgentSaved={source === "notification"}
          source={source}
          menuProps={{ id: "message-1" }}
        />
      ))
        .container.querySelector("[data-testid='message-parts']")
        ?.getAttribute("data-keeps-literal-tags")
    expect(draw("notification")).toBe("true")
    // Only Ditto's own notices: other messages are drawn as before.
    expect(draw()).toBe("false")
  })

  it("uses recorded MCP branding without a rollout flag", () => {
    render(() => (
      <ChatMessage
        content="Saved task decision."
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isAgentSaved
        source="cursor"
        memoryMetadata={{
          _dittoMCPSession: true,
          _dittoMCPHarness: { id: "codex", evidence: "initialize" },
        }}
        menuProps={{ id: "mcp-recorded" }}
      />
    ))
    expect(screen.getByTestId("agent-memory-banner")).toHaveTextContent(
      "Saved to memory by Codex"
    )
  })

  it("names the connection a save came through over the client it reported (DITTO-2489)", () => {
    render(() => (
      <ChatMessage
        content="Reviewer roundtrip."
        timestamp={new Date("2026-11-07T12:00:00Z")}
        isUser
        isAgentSaved
        source="grok-reviewer-qa"
        memoryMetadata={{
          _dittoMCPSession: true,
          _dittoMCPHarness: { id: "cursor", evidence: "initialize" },
          _dittoMCPConnection: { name: "Grok Bot" },
        }}
        menuProps={{ id: "mcp-connection" }}
      />
    ))
    expect(screen.getByTestId("agent-memory-banner")).toHaveTextContent(
      "Saved to memory by Grok Bot"
    )
  })

  it("preserves the reported source on legacy MCP records without client metadata", () => {
    render(() => (
      <ChatMessage
        content="Unidentified client decision."
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        isAgentSaved
        source="codex"
        memoryMetadata={{ _dittoMCPSession: true }}
        menuProps={{ id: "mcp-unidentified" }}
      />
    ))
    expect(screen.getByTestId("agent-memory-banner")).toHaveTextContent(
      "Saved to memory by codex"
    )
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

  it("omits developer Auto model-routing chrome on main-chat assistant replies", () => {
    const decision = {
      model: "openai/gpt-6-luna",
      effort: "low",
      candidates: ["openai/gpt-6-luna"],
      level: "quick",
      tier: "fast",
      reason: "simple",
    }
    const { unmount } = render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        isOptimistic
        outputParts={[{ type: "text", content: "Hel" }]}
        autoDecision={decision}
        menuProps={{ id: "message-1" }}
      />
    ))
    expect(screen.queryByTestId("reply-start-line")).toBeNull()
    expect(screen.getByTestId("chat-assistant-who")).toBeInTheDocument()
    expect(screen.getByTestId("message-parts-text")).toHaveTextContent("Hel")
    unmount()

    render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        outputParts={[{ type: "text", content: "Hello" }]}
        autoDecision={decision}
        menuProps={{ id: "message-1" }}
      />
    ))
    expect(screen.queryByTestId("reply-start-line")).toBeNull()
  })

  // DITTO-1938: a pending row whose turn the server already completed (the
  // slot bridging to its durable row) renders as finished. It stays optimistic:
  // its id is not a durable pair, so it still offers no actions.
  it("renders a completed pending reply as finished but keeps it optimistic", () => {
    render(() => (
      <ChatMessage
        timestamp={new Date("2026-10-31T14:14:00Z")}
        isUser={false}
        isOptimistic
        isStreaming={false}
        outputParts={[{ type: "text", content: "Ditto QA seed page" }]}
        menuProps={{ id: "remote-turn-1" }}
      />
    ))
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-streaming",
      "false"
    )
    expect(screen.queryByTestId("message-actions")).toBeNull()
  })

  it("treats an optimistic reply as streaming unless told otherwise", () => {
    render(() => (
      <ChatMessage
        timestamp={new Date("2026-10-31T14:14:00Z")}
        isUser={false}
        isOptimistic
        outputParts={[{ type: "text", content: "Ditto QA" }]}
        menuProps={{ id: "remote-turn-1" }}
      />
    ))
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-streaming",
      "true"
    )
  })

  it("hides developer Auto routing and tool details on main chat, while keeping them on flat code frames", () => {
    const decision = {
      model: "openai/gpt-6-luna",
      effort: "low",
      candidates: ["openai/gpt-6-luna"],
      level: "quick",
      tier: "fast",
      reason: "simple",
    }
    const { unmount } = render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        isOptimistic
        outputParts={[]}
        autoDecision={decision}
        menuProps={{ id: "message-1" }}
      />
    ))
    expect(screen.queryByTestId("reply-start-line")).toBeNull()
    expect(screen.getByTestId("chat-assistant-who")).toBeInTheDocument()
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-hide-tool-details",
      "true"
    )
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-streaming",
      "true"
    )
    unmount()

    render(() => (
      <AssistantFrameContext value={() => "flat"}>
        <ChatMessage
          timestamp={new Date("2026-05-31T12:00:00Z")}
          isUser={false}
          isOptimistic
          outputParts={[]}
          autoDecision={decision}
          menuProps={{ id: "message-2" }}
        />
      </AssistantFrameContext>
    ))
    expect(screen.getByTestId("reply-start-line")).toHaveTextContent(
      "GPT-6 Luna"
    )
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-hide-tool-details",
      "false"
    )
  })

  it("starts a flat frame reply with reply-start-dots before anything else arrives", () => {
    render(() => (
      <AssistantFrameContext value={() => "flat"}>
        <ChatMessage
          timestamp={new Date("2026-05-31T12:00:00Z")}
          isUser={false}
          isOptimistic
          outputParts={[]}
          menuProps={{ id: "message-1" }}
        />
      </AssistantFrameContext>
    ))
    expect(screen.getByTestId("reply-start-dots")).toBeInTheDocument()
    expect(screen.queryByTestId("auto-decision-tier")).toBeNull()
  })

  it("draws no start line on a finished reply", () => {
    render(() => (
      <ChatMessage
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        outputParts={[{ type: "text", content: "Hello" }]}
        menuProps={{ id: "message-1" }}
      />
    ))
    expect(screen.queryByTestId("reply-start-line")).toBeNull()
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
      kind: "message",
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

  it("starts a reply to a Ditto message and focuses the composer input", () => {
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Here is your answer" }]}
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser={false}
        canReplyToMessage
        menuProps={{ id: "pair-reply-1" }}
      />
    ))

    screen.getByTestId("reply-button").click()

    expect(beginMessageReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pairID: "pair-reply-1",
        role: "assistant",
        preview: "Here is your answer",
      })
    )
    expect(focusMainInputMock).toHaveBeenCalledTimes(1)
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
    const chip = container.querySelector("[data-gen-ui-provenance]")
    expect(chip).not.toBeNull()
    expect(chip?.textContent).toContain("Review the launch checklist")
    expect(chip?.textContent).toContain("Hold")
    expect(chip).toHaveAttribute("title", "Open Review the launch checklist")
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
      container.querySelector("[data-gen-ui-provenance]")?.textContent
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
    expect(container.querySelector("[data-gen-ui-provenance]")).toBeNull()
  })
})

describe("assistant outcome and action presentation", () => {
  afterEach(cleanup)

  it("labels metadata-only saved history as unknown and removes empty copy/ratings", () => {
    render(() => (
      <ChatMessage
        outputParts={[{ type: "seed_memories", content: '{"memories":[]}' }]}
        timestamp={new Date("2026-09-19T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "metadata-only" }}
      />
    ))
    expect(screen.getByTestId("response-outcome-unknown")).toHaveTextContent(
      "No reply was saved."
    )
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-can-copy",
      "false"
    )
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-can-evaluate",
      "false"
    )
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-compact",
      "true"
    )
  })

  it("does not announce an unavailable historical answer during streaming", () => {
    render(() => (
      <ChatMessage
        outputParts={[
          { type: "reasoning", content: "Considering", isStreaming: true },
        ]}
        timestamp={new Date()}
        isUser={false}
        isOptimistic
        menuProps={{ id: "pending" }}
      />
    ))
    expect(
      screen.queryByTestId("response-outcome-unknown")
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId("message-actions")).not.toBeInTheDocument()
  })

  it("keeps textless artifacts evaluable without offering empty text copy", () => {
    render(() => (
      <ChatMessage
        outputParts={[
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "file-result",
              output: '{"artifact_id":"file-1"}',
            },
          },
        ]}
        timestamp={new Date()}
        isUser={false}
        menuProps={{ id: "artifact-only" }}
      />
    ))
    expect(
      screen.queryByTestId("response-outcome-unknown")
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-can-copy",
      "false"
    )
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-can-evaluate",
      "true"
    )
  })

  // A steered turn (backend agent_steer.go) ends after its tool round with
  // no prose. The bounded feed sends none of those tool parts, only the
  // activity summary, and the row adds its seed memories and usage. That
  // turn did save its work: it must not read as "No reply was saved."
  const steeredFeed = (activity?: { toolResultCount: number }) => ({
    revision: "1",
    graph: "",
    session: "main",
    inputStats: { total: 1, hidden: 0 },
    outputStats: { total: 10, hidden: 10 },
    activity: activity && {
      revision: "1",
      total: 10,
      toolCallCount: 5,
      answerStart: 10,
      toolResultCount: activity.toolResultCount,
      reasoningCount: 0,
      failedToolCount: 0,
      pendingToolCallCount: 0,
      toolNames: ["run_code"],
    },
  })
  const steeredParts = [
    { type: "seed_memories" as const, content: '{"memories":[]}' },
    { type: "token_usage" as const, content: '{"inputTokens":100}' },
  ]

  it("does not say no reply was saved for a feed turn that only ran tools", () => {
    render(() => (
      <ChatMessage
        outputParts={steeredParts}
        feed={steeredFeed({ toolResultCount: 5 })}
        timestamp={new Date("2026-12-04T15:10:53Z")}
        isUser={false}
        menuProps={{ id: "steered-feed-turn" }}
      />
    ))
    expect(
      screen.queryByTestId("response-outcome-unknown")
    ).not.toBeInTheDocument()
  })

  it("still says no reply was saved when the feed held back no tool results", () => {
    render(() => (
      <ChatMessage
        outputParts={steeredParts}
        feed={{
          ...steeredFeed({ toolResultCount: 0 }),
          outputStats: { total: 1, hidden: 1 },
        }}
        timestamp={new Date("2026-12-04T15:10:53Z")}
        isUser={false}
        menuProps={{ id: "reasoning-only-feed-turn" }}
      />
    ))
    expect(screen.getByTestId("response-outcome-unknown")).toHaveTextContent(
      "No reply was saved."
    )
  })
})

describe("compact conversation metadata", () => {
  afterEach(cleanup)

  it("keeps ordinary prompt metadata in More without a separate timestamp", () => {
    const { container } = render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-09-21T12:00:00Z")}
        isUser
        isLatestMessagePair
        menuProps={{ id: "compact-prompt" }}
      />
    ))
    expect(container.querySelector(".chat-message-row")).toHaveClass(
      "has-compact-message-meta"
    )
    expect(container.querySelector(".chat-message-timestamp")).toBeNull()
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-compact-user",
      "true"
    )
    expect(
      screen.getByTestId("message-actions").getAttribute("data-timestamp-label")
    ).toBeTruthy()
  })

  it("places one compact action footer after a legacy answer with empty output parts", () => {
    render(() => (
      <ChatMessage
        content="legacy answer"
        outputParts={[]}
        timestamp={new Date("2026-09-21T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "legacy-empty-parts" }}
      />
    ))

    const answer = screen.getByText("legacy answer")
    const actions = screen.getAllByTestId("message-actions")
    expect(actions).toHaveLength(1)
    expect(actions[0]).toHaveAttribute("data-can-copy", "true")
    expect(actions[0]).toHaveAttribute("data-compact", "true")
    expect(actions[0]).toHaveAttribute("data-compact-user", "false")
    expect(
      answer.compareDocumentPosition(actions[0]!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
  })

  it("shows remembered sources without an inline verification pill", () => {
    render(() => (
      <ChatMessage
        outputParts={[
          {
            type: "seed_memories",
            content: JSON.stringify({
              memories: [{ pairID: "memory-1", preview: "Saved note" }],
            }),
          },
          { type: "text", content: "Hello back." },
          {
            type: "token_usage",
            content: JSON.stringify({
              inputTokens: 10,
              outputTokens: 5,
              model: "test",
              agentTurns: 1,
              costCredits: 0,
              billed: false,
              costAvailable: true,
              memoryComputation: {
                verified: true,
                memoriesAnalyzed: 1,
                summary: "Analyzed 1 memory",
                durationMs: 1,
              },
            }),
          },
        ]}
        timestamp={new Date("2026-09-21T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "remembered-answer" }}
      />
    ))
    expect(screen.getByTestId("recalled-memory-pill")).toHaveTextContent(
      "Saved note"
    )
    expect(screen.queryByTestId("memory-computation-pill")).toBeNull()
  })

  it("keeps the answer without a Ditto byline and puts the exact model in menu metadata", () => {
    const model = "moonshotai/kimi-k2.6"
    const { container } = render(() => (
      <ChatMessage
        outputParts={[
          { type: "text", content: "Hello back." },
          { type: "token_usage", content: JSON.stringify({ model }) },
        ]}
        timestamp={new Date("2026-09-21T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "compact-answer" }}
      />
    ))
    expect(container.querySelector(".v2-response-byline")).toBeNull()
    expect(screen.getByText("Hello back.")).toBeVisible()
    expect(container.querySelector(".chat-message-timestamp")).toBeNull()
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-model-label",
      model
    )
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-menu-only-document",
      "true"
    )
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-compact",
      "true"
    )
  })

  it("preserves shared sender attribution and timestamp", () => {
    const { container } = render(() => (
      <ChatMessage
        content="Shared update"
        timestamp={new Date("2026-09-21T12:00:00Z")}
        isUser
        senderTag={{ uid: "peer", label: "@maya", resolved: true }}
        menuProps={{ id: "shared-update" }}
      />
    ))
    expect(screen.getByTestId("sender-tag")).toHaveTextContent("@maya")
    expect(container.querySelector(".chat-message-timestamp")).not.toBeNull()
    expect(screen.getByTestId("message-actions")).toHaveAttribute(
      "data-compact-user",
      "false"
    )
    expect(container.querySelector(".chat-message-row")).not.toHaveClass(
      "has-compact-message-meta"
    )
  })

  it.each(["chat:slack:channel", "realtime", "artifact_edit", "onboarding"])(
    "preserves the existing metadata mode for %s",
    (source) => {
      const { container } = render(() => (
        <ChatMessage
          content="Special message"
          timestamp={new Date("2026-09-21T12:00:00Z")}
          isUser
          source={source}
          menuProps={{ id: `special-${source}` }}
        />
      ))
      expect(container.querySelector(".chat-message-timestamp")).not.toBeNull()
      expect(screen.getByTestId("message-actions")).toHaveAttribute(
        "data-compact-user",
        "false"
      )
    }
  )
})

describe("text from the message box", () => {
  it.each([
    ["a person's message", {}, "true"],
    ["an agent's message", { messageOrigin: "mcp" }, "false"],
    ["a saved memory", { isAgentSaved: true }, "false"],
    ["Ditto's notice", { source: "notification" }, "false"],
  ])("%s", (_, extra, typed) => {
    render(() => (
      <ChatMessage
        isUser
        inputParts={[{ type: "text", content: "2*3*4" }]}
        timestamp={new Date()}
        menuProps={{ id: "typed-message" }}
        {...extra}
      />
    ))
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-typed",
      typed
    )
  })
})

describe("MCP message delivery provenance", () => {
  it("uses peer identity and subject instead of the generic MCP wrapper", () => {
    render(() => (
      <ChatMessage
        isUser
        messageOrigin="mcp"
        messageContext={peerMessageFixture}
        content="Only the peer body"
        timestamp={new Date()}
        menuProps={{ id: "peer-turn" }}
      />
    ))
    const label = screen.getByTestId("agent-message-label")
    expect(label).toHaveTextContent("Research Agent")
    expect(label).toHaveTextContent("@teammate")
    expect(screen.getByTestId("peer-message-subject")).toHaveTextContent(
      "Project handoff"
    )
    expect(label).not.toHaveTextContent("via MCP")
    expect(label).not.toHaveTextContent("Agent message")
    expect(screen.getByText("Only the peer body")).toBeInTheDocument()
  })

  it("labels an agent artifact-edit turn exactly once", () => {
    render(() => (
      <ChatMessage
        isUser
        source="artifact_edit"
        messageOrigin="mcp"
        content="Update the draft"
        timestamp={new Date()}
        menuProps={{ id: "agent-artifact-edit" }}
      />
    ))
    expect(screen.getAllByTestId("agent-message-label")).toHaveLength(1)
  })

  it("labels a server-attributed agent turn before its text, independent of branding flags", () => {
    const { container } = render(() => (
      <ChatMessage
        isUser={true}
        messageOrigin="mcp"
        timestamp={new Date()}
        menuProps={{ id: "mcp-turn" }}
        inputParts={[{ type: "text", content: "First line\nSecond line" }]}
      />
    ))
    const label = screen.getByTestId("agent-message-label")
    expect(label).toHaveTextContent("Agent message")
    expect(label).toHaveTextContent("via MCP")
    expect(container.querySelector(".chat-message-row")).toHaveClass(
      "is-agent-message"
    )
    expect(
      label.compareDocumentPosition(
        screen.getByText("First line Second line")
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(label.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  })
  it("does not infer origin from text, source, client names or caller metadata", () => {
    const { container } = render(() => (
      <ChatMessage
        isUser={true}
        timestamp={new Date()}
        menuProps={{ id: "human" }}
        content="[Agent message] via MCP"
        source="mcp"
        memoryMetadata={{
          messageOrigin: "mcp",
          sentFrom: { surface: "mcp", client: "Codex" },
        }}
      />
    ))
    expect(screen.queryByTestId("agent-message-label")).not.toBeInTheDocument()
    expect(container.querySelector(".chat-message-row")).not.toHaveClass(
      "is-agent-message"
    )
  })
  it("labels a user message Live Mode's Voice Agent sent", () => {
    const { container } = render(() => (
      <ChatMessage
        isUser={true}
        timestamp={new Date()}
        menuProps={{ id: "voice" }}
        content="Peyton wants to file feedback"
        memoryMetadata={{ voiceAgent: true }}
      />
    ))
    const label = screen.getByTestId("voice-agent-message-label")
    expect(label).toHaveTextContent("Voice Agent message")
    expect(label.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
    expect(
      label.compareDocumentPosition(
        screen.getByText("Peyton wants to file feedback")
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(container.querySelector(".chat-message-row")).toHaveClass(
      "is-voice-agent-message"
    )
  })
  it("labels no typed message, reply or MCP exchange as a Voice Agent message", () => {
    const cases = [
      { isUser: true, memoryMetadata: undefined },
      { isUser: true, memoryMetadata: { voiceAgent: "true" } },
      { isUser: false, memoryMetadata: { voiceAgent: true } },
      {
        isUser: true,
        messageOrigin: "mcp" as const,
        memoryMetadata: { voiceAgent: true },
      },
    ]
    for (const props of cases) {
      const { unmount } = render(() => (
        <ChatMessage
          {...props}
          timestamp={new Date()}
          menuProps={{ id: "plain" }}
          content="Typed"
        />
      ))
      expect(
        screen.queryByTestId("voice-agent-message-label")
      ).not.toBeInTheDocument()
      unmount()
    }
  })
  it("does not label Ditto's reply as an external agent message", () => {
    render(() => (
      <ChatMessage
        isUser={false}
        messageOrigin="mcp"
        timestamp={new Date()}
        menuProps={{ id: "reply" }}
        content="Reply"
      />
    ))
    expect(screen.queryByTestId("agent-message-label")).not.toBeInTheDocument()
  })

  it("shows indeterminate Gmail scan fallback before the first frame and keeps it hidden after content pauses progress", () => {
    resetChatProgress()
    beginChatProgressTurn("main", "", ["s1", "t1"])
    render(() => (
      <ChatMessage
        isUser={false}
        isOptimistic
        isStreaming
        sessionId="main"
        kgID=""
        appConnectedLabel="Connected Gmail · alice@example.com"
        outputParts={[]}
        timestamp={new Date()}
        menuProps={{ id: "gmail-scan" }}
      />
    ))

    const parts = screen.getByTestId("message-parts")
    expect(parts).toHaveAttribute(
      "data-live-progress",
      "Connecting to your Gmail inbox"
    )
    expect(parts).toHaveAttribute("data-live-progress-step", "")

    applyChatProgressEvent(
      "main",
      "",
      {
        summary: "Scanning your last 60 days of mail",
        icons: ["gmail"],
        phase: "tools",
        step: 2,
        total: 4,
        seq: 1,
      },
      ["s1", "t1"]
    )
    flush()
    expect(parts).toHaveAttribute(
      "data-live-progress",
      "Scanning your last 60 days of mail"
    )
    expect(parts).toHaveAttribute("data-live-progress-step", "2")

    // Content pauses live progress while streaming remains active: the static
    // Gmail fallback must stay hidden instead of reappearing.
    pauseChatProgressForContent("main", "", ["s1", "t1"])
    flush()
    expect(parts).toHaveAttribute("data-live-progress", "")
    resetChatProgress()
  })

  it("forwards sessionId as artifact owner agentId on normal turns and falls back to respondingAgent", () => {
    render(() => (
      <ChatMessage
        isUser={false}
        sessionId="agent-research"
        kgID="kg-1"
        outputParts={[{ type: "text", content: "Done" }]}
        timestamp={new Date()}
        menuProps={{ id: "normal-turn" }}
      />
    ))
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-agent-id",
      "agent-research"
    )
    cleanup()

    render(() => (
      <ChatMessage
        isUser={false}
        respondingAgent={{ id: "agent-mention", name: "Mention" }}
        kgID="kg-1"
        outputParts={[{ type: "text", content: "Mention reply" }]}
        timestamp={new Date()}
        menuProps={{ id: "mention-turn" }}
      />
    ))
    expect(screen.getByTestId("message-parts")).toHaveAttribute(
      "data-agent-id",
      "agent-mention"
    )
  })
})

import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, describe, expect, it, vi } from "vitest"
import type { MemoryChat } from "@/hooks/useMemoryChat"
import type { Memory } from "@/types/memory"
import type { TranscriptMessage } from "@/lib/connectorTranscript"
import ConnectorTranscript from "../chat-message/ConnectorTranscript"

const state = vi.hoisted(() => ({
  nodeData: null as Memory | null,
}))
const close = vi.hoisted(() => vi.fn())
const chat = vi.hoisted(() => ({
  from: undefined as MemoryChat | undefined,
  open: vi.fn(() => true),
}))
vi.mock("@/hooks/useMemoryChat", () => ({
  useMemoryChat: () => () => chat.from,
}))
vi.mock("../workflows/workflowQuestionNavigation", () => ({
  requestChatMessage: chat.open,
}))
vi.mock("@/hooks/useMemoryNodeViewer", () => ({
  createMemoryNodeViewer: () => ({
    nodeData: () => null,
    onDelete: () => undefined,
    hideMemoryNode: vi.fn(),
  }),
  getMemoryLinkStore: () => state,
  setNodeData: vi.fn(),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { memoryNodeViewer: "memory" },
  useModal: () => ({ createCloseHandler: () => close }),
}))
vi.mock("./Modal", () => ({
  default: (props: { children: JSX.Element; title: string }) => (
    <div>
      <h1>{props.title}</h1>
      {props.children}
    </div>
  ),
}))
vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children: JSX.Element }) => <div>{props.children}</div>,
}))
vi.mock("../chat-message/ChatMessage", () => ({
  default: (props: {
    content: string
    source?: string
    sourceContext?: string
    isUser: boolean
    connectorMessages?: readonly TranscriptMessage[]
    connectorAttachments?: Memory["input"]
    kgID?: string
  }) => {
    const agent = useThinkingAgentName()
    const look = useContext(TypingPixelLookContext)
    return props.connectorMessages ? (
      <>
        <div data-testid="imported" data-graph={props.kgID} />
        <ConnectorTranscript
          messages={props.connectorMessages}
          platform="telegram"
          channel={props.sourceContext}
        />
        <div data-testid="attachments">
          {props.connectorAttachments
            ?.map((part) => part.originalFilename)
            .join(",")}
        </div>
      </>
    ) : (
      <div
        data-testid={props.isUser ? "prompt" : "response"}
        data-source={props.source}
        data-graph={props.kgID}
        data-context={props.sourceContext}
        data-agent={agent()}
        data-color={look().color}
      >
        {props.content}
      </div>
    )
  },
}))
vi.mock("../chat-message/MessagePartsRenderer", () => ({
  default: (props: { parts: Memory["input"] }) => (
    <div data-testid="attachments">
      {props.parts?.map((part) => part.originalFilename).join(",")}
    </div>
  ),
}))
import { useContext } from "solid-js"
import { resolvePixelLookForThread } from "../live/livePixelLook"
import { TypingPixelLookContext } from "../pixel3d/PixelTyping"
import { useThinkingAgentName } from "../chat-message/thinkingAgentContext"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import MemoryNodeModal from "./MemoryNodeModal"
import type { JSX } from "@solidjs/web"

const tripChat: MemoryChat = {
  name: "Trip Planner",
  look: { ...resolvePixelLookForThread(null, [], [], ""), color: "coral" },
  graphId: "",
  sessionId: "trip",
}

afterEach(() => {
  cleanup()
  chat.from = undefined
  vi.clearAllMocks()
})

describe("memory detail presentation", () => {
  it("renders imported peers with actual authorship, not a Ditto response or serialized fields", () => {
    state.nodeData = {
      id: "import",
      depth: 0,
      timestamp: new Date(),
      source: "chat:telegram:group",
      sourceContext: "Launch crew",
      input: [
        {
          type: "text",
          content:
            '[telegram conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]',
        },
      ],
      output: [
        {
          type: "text",
          content:
            'author="Maya Chen" | provider_user_id="12345" | direction=peer | message="Status: ready\\nPricing is final"',
        },
      ],
    }
    const { container } = render(() => <MemoryNodeModal />)
    expect(
      screen.getByRole("log", { name: "Telegram conversation in Launch crew" })
    ).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Memory" })).toBeInTheDocument()
    expect(container.querySelector(".connector-speaker")).toHaveTextContent(
      "Maya Chen"
    )
    expect(
      container.querySelector(".connector-bubble .sr-only")
    ).toHaveTextContent("Maya Chen:")
    expect(screen.getByText(/Status: ready/)).toHaveTextContent(
      "Pricing is final"
    )
    expect(container.querySelectorAll(".connector-bubble")).toHaveLength(1)
    expect(screen.queryByTestId("response")).not.toBeInTheDocument()
    expect(container.textContent).not.toContain("provider_user_id")
    expect(container.textContent).not.toContain("never an author")
  })

  it("names the chat a message is from and opens it at that message", () => {
    state.nodeData = {
      id: "pair",
      depth: 0,
      timestamp: new Date(),
      input: [{ type: "text", content: "Hi" }],
      output: [{ type: "text", content: "Hello" }],
    }
    chat.from = tripChat
    render(() => <MemoryNodeModal />)
    expect(screen.getByRole("heading", { name: "Memory" })).toBeInTheDocument()
    expect(screen.getByText("From Trip Planner")).toBeInTheDocument()
    expect(screen.getByTestId("response")).toHaveAttribute(
      "data-agent",
      "Trip Planner"
    )
    expect(screen.getByTestId("response")).toHaveAttribute(
      "data-color",
      "coral"
    )
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    expect(close).toHaveBeenCalledOnce()
    expect(chat.open).toHaveBeenCalledWith(chat.from, "pair")
  })

  it("stays open when the chat can't be opened", () => {
    state.nodeData = { id: "pair", timestamp: new Date(), output: [] }
    chat.from = tripChat
    chat.open.mockReturnValueOnce(false)
    render(() => <MemoryNodeModal />)
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    expect(chat.open).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
  })

  it("offers no chat for a memory that wasn't said in one", () => {
    state.nodeData = { id: "pair", timestamp: new Date(), output: [] }
    render(() => <MemoryNodeModal />)
    expect(screen.queryByRole("button", { name: "Open chat" })).toBeNull()
  })

  it("retains attachment-only imported memories", () => {
    state.nodeData = {
      id: "image",
      timestamp: new Date(),
      source: "chat:slack:channel",
      input: [
        { type: "text", content: "[slack · #pricing · 2026-09-19 12:00]" },
      ],
      output: [
        {
          type: "image",
          content: "/image.png",
          originalFilename: "pricing-chart.png",
        },
      ],
    }
    render(() => <MemoryNodeModal />)
    expect(screen.getByTestId("attachments")).toHaveTextContent(
      "pricing-chart.png"
    )
  })

  it("preserves normal Ditto content and forwards provenance to the fallback renderer", () => {
    state.nodeData = {
      id: "plain",
      timestamp: new Date(),
      source: "mcp",
      sourceContext: "Research",
      input: [{ type: "text", content: "My question" }],
      output: [{ type: "text", content: "My answer" }],
    }
    render(() => <MemoryNodeModal />)
    expect(screen.getByTestId("prompt")).toHaveTextContent("My question")
    expect(screen.getByTestId("response")).toHaveTextContent("My answer")
    expect(screen.getByTestId("response")).toHaveAttribute("data-source", "mcp")
    expect(screen.getByTestId("response")).toHaveAttribute(
      "data-context",
      "Research"
    )
  })

  it("names where a memory came from without codes or records", () => {
    const sourceContext = '{"v":1,"kind":"chat","requestedModel":"ditto-auto"}'
    state.nodeData = {
      id: "router",
      timestamp: new Date(),
      source: "inference:ditto-code",
      sourceContext,
      input: [{ type: "text", content: "My question" }],
      output: [{ type: "text", content: "My answer" }],
    }
    const { container } = render(() => <MemoryNodeModal />)
    expect(screen.getByText("Ditto Code")).toBeInTheDocument()
    expect(container).not.toHaveTextContent("inference:")
    expect(container).not.toHaveTextContent("requestedModel")
    // The message itself still reads the record.
    expect(screen.getByTestId("response")).toHaveAttribute(
      "data-context",
      sourceContext
    )
  })

  it("does not discard a malformed imported envelope", () => {
    state.nodeData = {
      id: "bad",
      timestamp: new Date(),
      source: "chat:telegram:group",
      input: [{ type: "text", content: '[telegram conversation="Unclosed' }],
      output: [{ type: "text", content: "Useful original text" }],
    }
    render(() => <MemoryNodeModal />)
    expect(screen.getByTestId("prompt")).toHaveTextContent(
      'conversation="Unclosed'
    )
    expect(screen.getByTestId("response")).toHaveTextContent(
      "Useful original text"
    )
    expect(screen.getByTestId("response")).toHaveAttribute(
      "data-source",
      "chat:telegram:group"
    )
  })

  it("acts on the memory in the Space it is in", () => {
    const memory = {
      id: "team",
      kgID: "app_team_owner",
      timestamp: new Date(),
      input: [{ type: "text" as const, content: "My question" }],
      output: [{ type: "text" as const, content: "My answer" }],
    }
    state.nodeData = memory
    const { unmount } = render(() => <MemoryNodeModal />)
    for (const part of ["prompt", "response"])
      expect(screen.getByTestId(part)).toHaveAttribute(
        "data-graph",
        "app_team_owner"
      )
    unmount()
    state.nodeData = {
      ...memory,
      source: "chat:telegram:group",
      input: [
        {
          type: "text",
          content:
            '[telegram conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]',
        },
      ],
      output: [
        {
          type: "text",
          content:
            'author="Maya Chen" | provider_user_id="12345" | direction=peer | message="Ready"',
        },
      ],
    }
    render(() => <MemoryNodeModal />)
    expect(screen.getByTestId("imported")).toHaveAttribute(
      "data-graph",
      "app_team_owner"
    )
  })

  it("closes once the memory it shows is deleted, and only then", () => {
    state.nodeData = {
      id: "shown",
      timestamp: new Date(),
      input: [{ type: "text", content: "My question" }],
      output: [{ type: "text", content: "My answer" }],
    }
    const { unmount } = render(() => <MemoryNodeModal />)
    dispatchMemoryUpdated({ memoryId: "other", action: "deleted" })
    dispatchMemoryUpdated({ memoryId: "shown", action: "updated" })
    expect(close).not.toHaveBeenCalled()
    dispatchMemoryUpdated({ memoryId: "shown", action: "deleted" })
    expect(close).toHaveBeenCalledOnce()
    unmount()
    dispatchMemoryUpdated({ memoryId: "shown", action: "deleted" })
    expect(close).toHaveBeenCalledOnce()
  })
})

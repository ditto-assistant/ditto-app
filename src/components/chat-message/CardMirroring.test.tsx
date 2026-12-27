import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  applyChatCardRealtimeEvent,
  CHAT_CARD_UPDATED_EVENT,
  clearHydratedChatCardStates,
  genUICardKey,
  hydrateChatCardStates,
  toolApprovalCardKey,
} from "@/lib/chatCardState"
import { clearGenUIAnswers } from "@/lib/genUIAnswers"
import { clearGenUIDraft } from "@/lib/genUIDrafts"
import { GenUICard, type GenUICardValue } from "./GenUICard"
import { ToolApprovalCard } from "./ToolApprovalCard"
import { type ToolApprovalProposal } from "./toolApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => api.get(...args),
}))

vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: (...args: unknown[]) => api.approve(...args),
    rejectToolApproval: (...args: unknown[]) => api.reject(...args),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))

vi.mock("@/api/approvalContacts", () => ({
  searchApprovalContacts: vi.fn(async () => ({ ok: { contacts: [] } })),
}))

vi.mock("@/hooks/useLiveMode", () => ({
  useLiveModeOptional: () => undefined,
}))

vi.mock("@/lib/a2ui/actions", () => ({
  useActionHost: () => ({}),
  runAction: vi.fn(async () => ({ status: "ran" })),
  findAction: () => undefined,
}))

const APPROVAL_ID = "88888888-8888-4888-8888-888888888888"
const UI_ID = "ui_question_card_1"

function makeToolApprovalEnvelope(): ToolApprovalProposal {
  return {
    kind: "tool_approval_proposal",
    status: "awaiting_confirmation",
    message: "",
    spec: {
      approvalId: APPROVAL_ID,
      toolName: "gmail_send",
      toolTitle: "Send Email",
      arguments: { to: "alice@example.com", subject: "Hello" },
    },
  }
}

function makeQuestionCard(): GenUICardValue {
  return {
    kind: "gen_ui",
    version: "1",
    uiId: UI_ID,
    placement: "inline",
    presentation: "choice",
    state: "attention",
    eyebrow: "QUESTION",
    title: "Choose deployment window",
    summary: "When should we deploy?",
    sections: [],
    inputs: [],
    actions: [
      {
        id: "now",
        label: "Deploy now",
        kind: "respond",
        response: "Deploy immediately.",
        style: "primary",
      },
      {
        id: "later",
        label: "Wait until tomorrow",
        kind: "respond",
        response: "Deploy tomorrow morning.",
        style: "secondary",
      },
    ],
  }
}

function wsCardEvent(data: Record<string, unknown>): ChatSocketEvent {
  return {
    type: CHAT_CARD_UPDATED_EVENT,
    topic: "thread:u1\x00main",
    eventID: "42",
    id: String(data.cardKey ?? ""),
    clientMessageID: "",
    messageID: "",
    streamID: "",
    graphID: "",
    threadID: "main",
    status: String(data.status ?? ""),
    seq: 0,
    sequence: 0,
    agentID: "main",
    authorUID: "u1",
    agentTitle: "",
    role: "",
    content: "",
    error: "",
    code: "",
    retryable: false,
    createdAt: "",
    updatedAt: "",
    failedAt: "",
    data,
  }
}

describe("Chat card history hydration and realtime websocket mirroring", () => {
  beforeEach(() => {
    api.get.mockReset()
    api.approve.mockReset()
    api.reject.mockReset()
    clearHydratedChatCardStates()
    clearGenUIAnswers()
    clearGenUIDraft(UI_ID)
  })

  afterEach(() => {
    cleanup()
    clearHydratedChatCardStates()
    clearGenUIAnswers()
    clearGenUIDraft(UI_ID)
  })

  it("renders a decided approval card from history cardStates with zero per-card GET requests", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    hydrateChatCardStates(qc, "u1", {
      [toolApprovalCardKey(APPROVAL_ID)]: {
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "applied",
        decidedByUid: "u1",
        toolApproval: {
          id: APPROVAL_ID,
          status: "applied",
          toolName: "gmail_send",
          toolTitle: "Send Email",
          arguments: { to: "alice@example.com", subject: "Hello" },
          result: { sent: true },
        },
      },
    })

    render(() => (
      <QueryClientProvider client={qc}>
        <ToolApprovalCard proposal={makeToolApprovalEnvelope()} />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )
    expect(api.get).not.toHaveBeenCalled()
  })

  it("mirrors approve and reject decisions over websocket to a sibling client without refresh or GETs", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    // Initial history hydrated the card as pending — zero per-card GETs.
    hydrateChatCardStates(qc, "u1", {
      [toolApprovalCardKey(APPROVAL_ID)]: {
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "pending",
        toolApproval: {
          id: APPROVAL_ID,
          status: "pending",
          toolName: "gmail_send",
          toolTitle: "Send Email",
          arguments: { to: "alice@example.com", subject: "Hello" },
        },
      },
    })

    render(() => (
      <QueryClientProvider client={qc}>
        <ToolApprovalCard proposal={makeToolApprovalEnvelope()} />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled()
    )
    expect(api.get).not.toHaveBeenCalled()

    // Another client approves -> websocket broadcasts chat.card.updated (rejected or applied).
    applyChatCardRealtimeEvent(
      wsCardEvent({
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "rejected",
        decidedByUid: "u1",
        toolApproval: {
          id: APPROVAL_ID,
          status: "rejected",
          toolName: "gmail_send",
          toolTitle: "Send Email",
          arguments: { to: "alice@example.com", subject: "Hello" },
        },
      }),
      "u1",
      qc
    )
    flush()

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    )
    expect(api.get).not.toHaveBeenCalled()
  })

  it("mirrors a question card answer over websocket and locks the card on sibling clients", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={qc}>
        <GenUICard value={makeQuestionCard()} />
      </QueryClientProvider>
    ))

    expect(
      screen.getByRole("button", { name: "Deploy now" })
    ).toBeInTheDocument()

    // Sibling client answers the question card -> websocket broadcasts chat.card.updated.
    applyChatCardRealtimeEvent(
      wsCardEvent({
        cardKey: genUICardKey(UI_ID),
        kind: "gen_ui",
        cardId: UI_ID,
        status: "answered",
        decidedByUid: "u1",
        answer: {
          uiId: UI_ID,
          actionId: "now",
          actionLabel: "Deploy now",
          cardTitle: "Choose deployment window",
          response: "Deploy immediately.",
        },
      }),
      "u1",
      qc
    )
    flush()

    await waitFor(() =>
      expect(screen.getByText("Deploy immediately.")).toBeInTheDocument()
    )
    expect(screen.getByText(/You answered · Deploy now/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Deploy now" })).toBeNull()
    const cardGetCalls = api.get.mock.calls.filter(([url]) => {
      const target = typeof url === "function" ? String(url("u1")) : String(url)
      return (
        target.includes("/tool-approvals") ||
        target.includes("/chat-cards") ||
        target.includes("/composio/actions")
      )
    })
    expect(cardGetCalls).toHaveLength(0)
  })

  it("renders status-only mirrored tool approval frames for non-decider thread viewers without controls or loading stall", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    // Non-decider viewer initially gets unavailable from history, then receives
    // a status-only applied frame on the shared thread topic (no toolApproval payload).
    hydrateChatCardStates(qc, "u1", {
      [toolApprovalCardKey(APPROVAL_ID)]: {
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "unavailable",
      },
    })

    render(() => (
      <QueryClientProvider client={qc}>
        <ToolApprovalCard proposal={makeToolApprovalEnvelope()} />
      </QueryClientProvider>
    ))

    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(api.get).not.toHaveBeenCalled()

    applyChatCardRealtimeEvent(
      wsCardEvent({
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "applied",
        updatedAt: "2026-12-02T20:10:00Z",
      }),
      "u1",
      qc
    )
    flush()

    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(api.get).not.toHaveBeenCalled()
  })
})

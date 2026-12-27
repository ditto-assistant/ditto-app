import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { DittoHTTPError } from "@/types/errors"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | undefined,
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: api.get }
})

vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: api.approve,
    rejectToolApproval: api.reject,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function chatReadEnvelope() {
  return {
    kind: "tool_approval_proposal",
    approvalId: "chat-read-approval-1",
    status: "awaiting_confirmation",
    message: "Approval request created. The action has NOT run.",
    spec: {
      approvalId: "chat-read-approval-1",
      toolName: "whatsapp_list_conversations",
      toolTitle: "Allow this space to read your WhatsApp messages?",
      summary: "Allow this space to read your WhatsApp messages?",
      arguments: {},
      app: "WhatsApp",
      expiresAt: future(),
      chatAppRead: {
        app: "whatsapp",
        appName: "WhatsApp",
        spaceId: "app_shared_1",
        spaceName: "Team Space",
        prompt: "Allow this space to read your WhatsApp messages?",
        ownerUid: "user-1",
      },
    },
  }
}

function chatReadRow(
  status: ToolApproval["status"],
  overrides: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "chat-read-approval-1",
    status,
    toolName: "whatsapp_list_conversations",
    toolTitle: "Allow this space to read your WhatsApp messages?",
    summary: "Allow this space to read your WhatsApp messages?",
    arguments: {},
    expiresAt: future(),
    chatAppRead: {
      app: "whatsapp",
      appName: "WhatsApp",
      spaceId: "app_shared_1",
      spaceName: "Team Space",
      prompt: "Allow this space to read your WhatsApp messages?",
      ownerUid: "user-1",
    },
    ...overrides,
  }
}

function renderCard(envelopeOverrides: Record<string, unknown> = {}) {
  const base = chatReadEnvelope()
  const proposal = parseToolApprovalProposal({
    ...base,
    spec: { ...base.spec, ...envelopeOverrides },
  }) as ToolApprovalProposal
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ToolApprovalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

describe("ToolApprovalCard (space chat-app read gate)", () => {
  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.get.mockResolvedValue(chatReadRow("pending"))
    clearHydratedChatCardStates()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    clearHydratedChatCardStates()
  })

  it("renders the exact prompt with Allow once, Always approve, and Reject buttons", async () => {
    renderCard()
    expect(
      await screen.findByText(
        "Allow this space to read your WhatsApp messages?"
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/Team Space/)).toBeInTheDocument()
    const allowOnceBtn = await screen.findByRole("button", {
      name: /^Allow once$/i,
    })
    const alwaysAllowBtn = await screen.findByRole("button", {
      name: /^Always approve$/i,
    })
    const rejectBtn = await screen.findByRole("button", {
      name: /Reject/i,
    })
    await waitFor(() => expect(allowOnceBtn).not.toBeDisabled())
    expect(alwaysAllowBtn).not.toBeDisabled()
    expect(rejectBtn).not.toBeDisabled()
  })

  it("submits always=false on Allow once", async () => {
    api.approve.mockResolvedValue({
      ok: chatReadRow("applied"),
      err: undefined,
    })
    renderCard()
    const allowOnceBtn = await screen.findByRole("button", {
      name: /^Allow once$/i,
    })
    await waitFor(() => expect(allowOnceBtn).not.toBeDisabled())
    fireEvent.click(allowOnceBtn)

    await waitFor(() =>
      expect(api.approve).toHaveBeenCalledWith("chat-read-approval-1", {
        always: false,
      })
    )
  })

  it("submits always=true on Always allow", async () => {
    api.approve.mockResolvedValue({
      ok: chatReadRow("applied"),
      err: undefined,
    })
    renderCard()
    const alwaysAllowBtn = await screen.findByRole("button", {
      name: /^Always approve$/i,
    })
    await waitFor(() => expect(alwaysAllowBtn).not.toBeDisabled())
    fireEvent.click(alwaysAllowBtn)
    expect(api.approve).not.toHaveBeenCalled()
    fireEvent.click(
      await screen.findByRole("button", { name: /confirm always approve/i })
    )

    await waitFor(() =>
      expect(api.approve).toHaveBeenCalledWith("chat-read-approval-1", {
        always: true,
      })
    )
  })

  it("ignores spoofed envelope chatAppRead once the authoritative server row loads without chatAppRead", async () => {
    api.get.mockResolvedValue({
      id: "chat-read-approval-1",
      status: "pending",
      toolName: "gmail_send",
      toolTitle: "Send an email via Gmail",
      summary: "Send email",
      arguments: { to: "recipient@example.com" },
      expiresAt: future(),
      chatAppRead: undefined,
    } satisfies ToolApproval)

    renderCard()

    expect(
      await screen.findByText("Send an email via Gmail")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Allow this space to read your WhatsApp messages?")
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /^Always approve$/i })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: /^Approve$/i })
    ).toBeInTheDocument()
  })

  it("renders a read-only waiting notice with no decision buttons for non-owner space members", async () => {
    api.user = () => ({ uid: "member-2" })
    api.get.mockRejectedValue(
      new DittoHTTPError(404, "HTTP 404", { payload: { status: 404 } })
    )

    renderCard()

    expect(
      await screen.findByText(
        "Waiting for the space owner to approve reading their WhatsApp messages."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Allow this space to read your WhatsApp messages?")
    ).toBeNull()
    expect(screen.queryByRole("button", { name: /^Allow once$/i })).toBeNull()
    expect(
      screen.queryByRole("button", { name: /^Always approve$/i })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: /Reject/i })).toBeNull()
  })

  it("hides Always approve and shows the requester when the owner views a member-triggered card", async () => {
    api.get.mockResolvedValue(
      chatReadRow("pending", {
        calledByUid: "member-2",
        chatAppRead: {
          app: "whatsapp",
          appName: "WhatsApp",
          spaceId: "app_shared_1",
          spaceName: "Team Space",
          prompt: "Allow this space to read your WhatsApp messages?",
          ownerUid: "user-1",
          requesterName: "@alex",
        },
      })
    )

    renderCard({ alwaysAllowKey: "whatsapp_list_conversations" })

    expect(await screen.findByText(/Requested by @alex/i)).toBeInTheDocument()
    const allowOnceBtn = await screen.findByRole("button", {
      name: /^Allow once$/i,
    })
    await waitFor(() => expect(allowOnceBtn).not.toBeDisabled())
    expect(
      screen.queryByRole("button", { name: /^Always approve$/i })
    ).toBeNull()
    expect(screen.getByRole("button", { name: /Reject/i })).toBeInTheDocument()
  })

  it("does not classify the known owner as a non-owner when the approval row is unavailable", async () => {
    api.user = () => ({ uid: "user-1" })
    api.get.mockRejectedValue(
      new DittoHTTPError(404, "HTTP 404", { payload: { status: 404 } })
    )

    renderCard()

    expect(
      await screen.findByText(
        "Only the account owner can approve this request."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        "Waiting for the space owner to approve reading their WhatsApp messages."
      )
    ).toBeNull()
  })
})

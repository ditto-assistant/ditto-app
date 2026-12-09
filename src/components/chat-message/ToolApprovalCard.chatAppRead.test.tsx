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
import {
  parseToolApprovalProposal,
  ToolApprovalCard,
  type ToolApprovalProposal,
} from "./ToolApprovalCard"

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
      },
    },
  }
}

function chatReadRow(status: ToolApproval["status"]): ToolApproval {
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
    },
  }
}

function renderCard() {
  const proposal = parseToolApprovalProposal(
    chatReadEnvelope()
  ) as ToolApprovalProposal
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

  it("renders the exact prompt with Allow once, Always allow, and Reject buttons", async () => {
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
      name: /^Always allow$/i,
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
      name: /^Always allow$/i,
    })
    await waitFor(() => expect(alwaysAllowBtn).not.toBeDisabled())
    fireEvent.click(alwaysAllowBtn)

    await waitFor(() =>
      expect(api.approve).toHaveBeenCalledWith("chat-read-approval-1", {
        always: true,
      })
    )
  })
})

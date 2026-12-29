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
import type { StandingApprovalGrant } from "@/api/standingApprovals"
import { ToolApprovalCard } from "./ToolApprovalCard"
import { type ToolApprovalProposal } from "./toolApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  grantStanding: vi.fn(),
  revokeStanding: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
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

vi.mock("@/api/standingApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/standingApprovals")>()
  return {
    ...actual,
    grantToolStandingApproval: (...args: unknown[]) =>
      api.grantStanding(...args),
    revokeStandingApproval: (...args: unknown[]) => api.revokeStanding(...args),
  }
})

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => api.get(...args),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))

function renderCard(proposal: ToolApprovalProposal) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <ToolApprovalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

describe("ToolApprovalCard post-approval Always approve", () => {
  const proposal: ToolApprovalProposal = {
    kind: "tool_approval_proposal",
    status: "awaiting_confirmation",
    approvalId: "approval-email-1",
    message: "",
    spec: {
      approvalId: "approval-email-1",
      toolName: "gmail_send",
      toolTitle: "Send an email via Gmail",
      arguments: { to: "alice@example.com", subject: "Update", body: "Hi" },
      continue: true,
    },
  }

  const pendingRow: ToolApproval = {
    id: "approval-email-1",
    status: "pending",
    toolName: "gmail_send",
    toolTitle: "Send an email via Gmail",
    arguments: { to: "alice@example.com", subject: "Update", body: "Hi" },
  }

  const appliedRow: ToolApproval = {
    ...pendingRow,
    status: "applied",
    result: { id: "msg-1" },
    standingApproval: {
      eligible: true,
      active: false,
      actionLabel: "Send an email via Gmail",
      appName: "Gmail",
      targetKind: "recipient",
      targetLabel: "alice@example.com",
      outbound: true,
    },
  }

  const granted: StandingApprovalGrant = {
    id: "grant-email-1",
    kgId: "user_memories_user-1",
    source: "chat_tool",
    toolKey: "gmail_send@recipient:to=alice@example.com",
    actionKey: "gmail_send",
    actionLabel: "Send an email via Gmail",
    appName: "Gmail",
    targetKind: "recipient",
    targetValue: "to=alice@example.com",
    targetLabel: "alice@example.com",
    useCount: 0,
    outbound: true,
    createdAt: "2026-12-01T12:00:00Z",
  }

  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("does not offer Always allow while pending for outbound send, then offers Always approve and Revoke after approving once", async () => {
    api.get.mockResolvedValueOnce(pendingRow).mockResolvedValue(appliedRow)
    api.approve.mockResolvedValue({ ok: appliedRow, err: undefined })
    api.grantStanding.mockResolvedValue({ ok: granted, err: undefined })
    api.revokeStanding.mockResolvedValue({
      ok: { revoked: true, id: granted.id },
      err: undefined,
    })

    renderCard(proposal)

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
    )
    const sendBtn = screen.getByRole("button", { name: /^send$/i })
    // Pending outbound card must not weaken approval with a standing button before approving once.
    expect(screen.queryByRole("button", { name: /always/i })).toBeNull()

    // Approve once first.
    fireEvent.click(sendBtn)
    // The collapsed card still offers Always approve; an outbound action opens
    // the card with the full warning first.
    fireEvent.click(
      await screen.findByRole("button", { name: /always approve/i })
    )
    expect(api.grantStanding).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.getByText(
          "Always approve Send an email via Gmail for alice@example.com?"
        )
      ).toBeInTheDocument()
    )

    // Choose Always approve after approving once.
    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))
    await waitFor(() =>
      expect(
        screen.getByText("Always approved · alice@example.com")
      ).toBeInTheDocument()
    )
    expect(api.grantStanding).toHaveBeenCalledWith("approval-email-1")

    // Revoke inline.
    fireEvent.click(screen.getByRole("button", { name: /revoke/i }))
    await waitFor(() =>
      expect(screen.getByText(/Standing approval revoked/i)).toBeInTheDocument()
    )
    expect(api.revokeStanding).toHaveBeenCalledWith("grant-email-1")
  })

  it("grays out expired unanswered approval cards and prevents execution on tap", async () => {
    const expiredProposal: ToolApprovalProposal = {
      ...proposal,
      approvalId: "approval-expired-1",
      spec: {
        ...proposal.spec,
        approvalId: "approval-expired-1",
      },
    }
    const expiredRow: ToolApproval = {
      ...pendingRow,
      id: "approval-expired-1",
      status: "expired",
    }
    api.get.mockResolvedValue(expiredRow)

    const { container } = renderCard(expiredProposal)

    await waitFor(() =>
      expect(container.querySelector("[data-approval-expired]")).not.toBeNull()
    )
    expect(
      container.querySelector("[data-approval-expired]")?.className
    ).toContain("opacity-60")
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
    expect(api.approve).not.toHaveBeenCalled()
  })
})

describe("ToolApprovalCard for a call that lets other people in", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it.each([
    [
      "share_mcp_server_with_space",
      "Members of that Space can use this connection through your account, even if they have no access to it themselves. To undo it, choose Revoke next to it in Spaces & sharing.",
    ],
    [
      "set_space_sharing",
      "If this is your personal Space, it includes chat history saved from apps you've connected.",
    ],
    [
      "share_mcp_server_with_teammate",
      "This teammate can use the connection through your account once they accept, even if they have no access to it themselves. You can stop sharing it at any time.",
    ],
    ["set_space_sharing", null, { publicSubscriptionsEnabled: false }],
    ["gmail_send", null],
  ])(
    "says who gets access while %s waits",
    async (toolName, note, args?: Record<string, unknown>) => {
      const row: ToolApproval = {
        id: `approval-${toolName}`,
        status: "pending",
        toolName,
        toolTitle: "Waiting call",
        arguments: { space: "acme", ...args },
      }
      api.get.mockResolvedValue(row)
      renderCard({
        kind: "tool_approval_proposal",
        status: "awaiting_confirmation",
        approvalId: row.id,
        message: "",
        spec: {
          approvalId: row.id,
          toolName,
          toolTitle: "Waiting call",
          arguments: { space: "acme", ...args },
          continue: true,
        },
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      if (note) {
        expect(
          await screen.findByTestId("approval-sharing-note")
        ).toHaveTextContent(note)
      } else {
        // The buttons can be used once the call is loaded, as the note shows.
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: /reject|don't send/i })
          ).toBeEnabled()
        )
        expect(screen.queryByTestId("approval-sharing-note")).toBeNull()
      }
    }
  )
})

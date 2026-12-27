import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioActionProposalResponse } from "@/api/composio"
import type { StandingApprovalGrant } from "@/api/standingApprovals"
import { ComposioActionApprovalCard } from "./ComposioActionApprovalCard"
import { type ComposioActionProposal } from "./composioActionApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
  grantStanding: vi.fn(),
  revokeStanding: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
}))

vi.mock("@/api/composio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/composio")>()
  return {
    ...actual,
    getComposioActionProposal: (...args: unknown[]) => api.get(...args),
    approveComposioActionProposal: (...args: unknown[]) => api.approve(...args),
    denyComposioActionProposal: (...args: unknown[]) => api.deny(...args),
  }
})

vi.mock("@/api/standingApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/standingApprovals")>()
  return {
    ...actual,
    grantComposioStandingApproval: (...args: unknown[]) =>
      api.grantStanding(...args),
    revokeStandingApproval: (...args: unknown[]) => api.revokeStanding(...args),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
}))

vi.mock("./cardOutcome", () => ({
  useCardOutcome: () => vi.fn(),
}))

function renderCard(proposal: ComposioActionProposal) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <ComposioActionApprovalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

describe("ComposioActionApprovalCard post-approval Always approve", () => {
  const proposal: ComposioActionProposal = {
    kind: "composio_action_proposal",
    proposalId: "prop-1",
    status: "awaiting_confirmation",
    message: "",
    spec: {
      proposalId: "prop-1",
      appName: "Slack",
      toolkitSlug: "slack",
      actionName: "Send Message",
      toolSlug: "SLACK_SEND_MESSAGE",
      account: "Work Slack",
      arguments: { channel: "C12345", text: "Deploy done" },
      expiresAt: "2026-12-01T13:00:00Z",
    },
  }

  const pendingResp: ComposioActionProposalResponse = {
    proposalId: "prop-1",
    status: "pending",
    toolkitSlug: "slack",
    appName: "Slack",
    toolSlug: "SLACK_SEND_MESSAGE",
    actionName: "Send Message",
    account: "conn-work",
    arguments: { channel: "C12345", text: "Deploy done" },
    expiresAt: "2026-12-01T13:00:00Z",
    createdAt: "2026-12-01T12:00:00Z",
  }

  const approvedResp: ComposioActionProposalResponse = {
    ...pendingResp,
    status: "approved",
    result: { ok: true, ts: "123.456" },
    standingApproval: {
      eligible: true,
      active: false,
      actionLabel: "Send Message",
      appName: "Slack",
      targetKind: "channel",
      targetLabel: "#ops",
      outbound: true,
    },
  }

  const grant: StandingApprovalGrant = {
    id: "grant-slack-1",
    kgId: "user_memories_user-1",
    source: "composio",
    toolKey: "composio:slack:SLACK_SEND_MESSAGE@channel:acct=conn-work|C12345",
    actionKey: "composio:slack:SLACK_SEND_MESSAGE",
    actionLabel: "Send Message",
    appName: "Slack",
    targetKind: "channel",
    targetValue: "acct=conn-work|C12345",
    targetLabel: "#ops",
    useCount: 0,
    outbound: true,
    createdAt: "2026-12-01T12:01:00Z",
  }

  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("offers Always approve after approving once and allows immediate inline revocation", async () => {
    api.get
      .mockResolvedValueOnce({ ok: pendingResp, err: undefined })
      .mockResolvedValue({ ok: approvedResp, err: undefined })
    api.approve.mockResolvedValue({ ok: approvedResp, err: undefined })
    api.grantStanding.mockResolvedValue({ ok: grant, err: undefined })
    api.revokeStanding.mockResolvedValue({
      ok: { revoked: true, id: grant.id },
      err: undefined,
    })

    renderCard(proposal)

    const approveBtn = await screen.findByRole("button", { name: /^approve$/i })
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()

    fireEvent.click(approveBtn)

    // The collapsed card still offers Always approve; an outbound action opens
    // the card with the full warning first.
    fireEvent.click(
      await screen.findByRole("button", { name: /always approve/i })
    )
    expect(api.grantStanding).not.toHaveBeenCalled()

    await waitFor(() =>
      expect(
        screen.getByText("Always approve Send Message for #ops?")
      ).toBeInTheDocument()
    )

    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))
    await waitFor(() =>
      expect(screen.getByText("Always approved · #ops")).toBeInTheDocument()
    )
    expect(api.grantStanding).toHaveBeenCalledWith("user-1", "prop-1")

    fireEvent.click(screen.getByRole("button", { name: /revoke/i }))
    await waitFor(() =>
      expect(screen.getByText(/Standing approval revoked/i)).toBeInTheDocument()
    )
    expect(api.revokeStanding).toHaveBeenCalledWith("grant-slack-1")
  })
})

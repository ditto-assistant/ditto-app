import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/toolApprovals"
import {
  parseToolApprovalProposal,
  ToolApprovalCard,
  type ToolApprovalProposal,
} from "./ToolApprovalCard"

const api = vi.hoisted(() => ({
  getToolApproval: vi.fn(),
  approveToolApproval: vi.fn(),
  rejectToolApproval: vi.fn(),
}))

vi.mock("@/api/toolApprovals", () => api)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function envelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    kind: "tool_approval_proposal",
    approvalId: "approval-1",
    status: "awaiting_confirmation",
    message: "Approval request created. The action has NOT run.",
    spec: {
      approvalId: "approval-1",
      toolName: "gmail_send",
      toolTitle: "Send an email via Gmail",
      summary: "gmail_send(body: hi, subject: Hello, to: sam@example.com)",
      arguments: {
        to: "sam@example.com",
        subject: "Hello",
        body: "hi",
      },
      expiresAt: future(),
      ...overrides,
    },
  }
}

function row(
  status: ToolApproval["status"],
  extra: Partial<ToolApproval> = {}
) {
  return {
    ok: {
      id: "approval-1",
      status,
      toolName: "gmail_send",
      toolTitle: "Send an email via Gmail",
      summary: "",
      expiresAt: future(),
      ...extra,
    } satisfies ToolApproval,
    err: undefined,
  }
}

function renderCard(value: unknown = envelope()) {
  const proposal = parseToolApprovalProposal(value) as ToolApprovalProposal
  return render(() => <ToolApprovalCard proposal={proposal} />)
}

describe("parseToolApprovalProposal", () => {
  it("accepts the backend's held-call envelope", () => {
    expect(parseToolApprovalProposal(envelope())).not.toBeNull()
  })

  it("rejects a result that carries no approval id", () => {
    expect(parseToolApprovalProposal(envelope({ approvalId: "" }))).toBeNull()
  })
})

describe("ToolApprovalCard", () => {
  beforeEach(() => {
    api.getToolApproval.mockResolvedValue(row("pending"))
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("shows who the email goes to before anything is sent", async () => {
    renderCard()
    expect(screen.getByText("Send an email via Gmail")).toBeInTheDocument()
    expect(screen.getByText("sam@example.com")).toBeInTheDocument()
    expect(screen.getByText("Hello")).toBeInTheDocument()
    expect(
      screen.getByText("Nothing happens unless you tap Approve.")
    ).toBeInTheDocument()
    await waitFor(() => expect(api.getToolApproval).toHaveBeenCalled())
    expect(api.approveToolApproval).not.toHaveBeenCalled()
  })

  it("runs the call only when Approve is tapped", async () => {
    api.approveToolApproval.mockResolvedValue(row("applied"))
    renderCard()
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }))
    await waitFor(() =>
      expect(screen.getByText("Approved and done")).toBeInTheDocument()
    )
    expect(api.approveToolApproval).toHaveBeenCalledWith("approval-1")
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
  })

  it("rejects without running anything", async () => {
    api.rejectToolApproval.mockResolvedValue(row("rejected"))
    renderCard()
    fireEvent.click(screen.getByRole("button", { name: /^reject$/i }))
    await waitFor(() =>
      expect(
        screen.getByText("Rejected — nothing was sent or changed")
      ).toBeInTheDocument()
    )
    expect(api.approveToolApproval).not.toHaveBeenCalled()
  })

  it("shows the recorded failure when the approved call fails", async () => {
    api.approveToolApproval.mockResolvedValue({
      ok: undefined,
      err: new Error("HTTP 502"),
    })
    api.getToolApproval
      .mockResolvedValueOnce(row("pending"))
      .mockResolvedValueOnce(row("failed", { error: "Gmail rejected it" }))
    renderCard()
    await waitFor(() => expect(api.getToolApproval).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }))
    await waitFor(() =>
      expect(screen.getByText("Gmail rejected it")).toBeInTheDocument()
    )
    expect(
      screen.getByText("The action failed and was not retried")
    ).toBeInTheDocument()
  })

  it("restores a decision made before a reload", async () => {
    api.getToolApproval.mockResolvedValue(row("applied"))
    renderCard()
    await waitFor(() =>
      expect(screen.getByText("Approved and done")).toBeInTheDocument()
    )
  })

  it("does not offer Approve once the request has lapsed", () => {
    api.getToolApproval.mockReturnValue(new Promise(() => {}))
    renderCard(envelope({ expiresAt: "2020-01-01T00:00:00Z" }))
    expect(
      screen.getByText("Expired — nothing was sent or changed")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
  })
})

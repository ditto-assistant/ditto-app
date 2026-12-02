import { createSignal } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  StandingApprovalGrant,
  StandingApprovalStatus,
} from "@/api/standingApprovals"

const api = vi.hoisted(() => ({
  list: vi.fn(),
  grantProposal: vi.fn(),
  revoke: vi.fn(),
  requestSettings: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
}))

vi.mock("@/api/standingApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/standingApprovals")>()
  return {
    ...actual,
    listStandingApprovals: (...args: unknown[]) => api.list(...args),
    grantProposalStandingApproval: (...args: unknown[]) =>
      api.grantProposal(...args),
    revokeStandingApproval: (...args: unknown[]) => api.revoke(...args),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: (...args: unknown[]) => api.requestSettings(...args),
}))

import {
  ProposalStandingApprovalBar,
  StandingApprovalBar,
} from "./StandingApprovalBar"

function renderBar(
  standing: StandingApprovalStatus | undefined,
  onGrant: () => Promise<
    | { ok: StandingApprovalGrant; err: undefined }
    | { ok: undefined; err: Error }
  >
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <StandingApprovalBar standing={() => standing} onGrant={onGrant} />
    </QueryClientProvider>
  ))
}

describe("StandingApprovalBar", () => {
  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("shows explicit narrow scope, grants on click, and immediately revokes", async () => {
    const onGrant = vi.fn().mockResolvedValue({
      ok: {
        id: "grant-1",
        kgId: "user_memories_user-1",
        source: "chat_tool",
        toolKey: "gmail_send@recipient:to=alice@example.com",
        actionKey: "gmail_send",
        actionLabel: "Send email",
        appName: "Gmail",
        targetKind: "recipient",
        targetValue: "to=alice@example.com",
        targetLabel: "alice@example.com",
        useCount: 0,
        outbound: true,
        createdAt: "2026-12-01T12:00:00Z",
      } satisfies StandingApprovalGrant,
      err: undefined,
    })
    api.revoke.mockResolvedValue({
      ok: { revoked: true, id: "grant-1" },
      err: undefined,
    })

    renderBar(
      {
        eligible: true,
        active: false,
        actionLabel: "Send email",
        appName: "Gmail",
        targetKind: "recipient",
        targetLabel: "alice@example.com",
        outbound: true,
      },
      onGrant
    )

    expect(
      screen.getByText("Always approve Send email for alice@example.com?")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Other targets will still ask/i)
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))

    await waitFor(() =>
      expect(
        screen.getByText("Always approved · alice@example.com")
      ).toBeInTheDocument()
    )
    expect(onGrant).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: /manage/i }))
    expect(api.requestSettings).toHaveBeenCalledWith("approvals")

    fireEvent.click(screen.getByRole("button", { name: /revoke/i }))
    await waitFor(() =>
      expect(screen.getByText(/Standing approval revoked/i)).toBeInTheDocument()
    )
    expect(api.revoke).toHaveBeenCalledWith("grant-1")
  })

  it("does not render when standing approval is neither eligible nor active", () => {
    renderBar(undefined, vi.fn())
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /revoke/i })).toBeNull()
  })

  it("clears the optimistic grant override when refreshed status reports revocation", async () => {
    const onGrant = vi.fn().mockResolvedValue({
      ok: {
        id: "grant-remote-1",
        kgId: "user_memories_user-1",
        source: "chat_tool",
        toolKey: "gmail_send@recipient:to=alice@example.com",
        actionKey: "gmail_send",
        actionLabel: "Send email",
        appName: "Gmail",
        targetKind: "recipient",
        targetValue: "to=alice@example.com",
        targetLabel: "alice@example.com",
        useCount: 0,
        outbound: true,
        createdAt: "2026-12-01T12:00:00Z",
      } satisfies StandingApprovalGrant,
      err: undefined,
    })

    const initialStatus: StandingApprovalStatus = {
      eligible: true,
      active: false,
      actionLabel: "Send email",
      appName: "Gmail",
      targetKind: "recipient",
      targetLabel: "alice@example.com",
      outbound: true,
    }
    const [standing, setStanding] = createSignal<
      StandingApprovalStatus | undefined
    >(initialStatus)
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <StandingApprovalBar standing={standing} onGrant={onGrant} />
      </QueryClientProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))
    await waitFor(() =>
      expect(
        screen.getByText("Always approved · alice@example.com")
      ).toBeInTheDocument()
    )

    // Simulate a refresh after revocation in Settings or on another device.
    setStanding({
      ...initialStatus,
      active: false,
      grantId: undefined,
    })

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /always approve/i })
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole("button", { name: /revoke/i })).toBeNull()
  })

  it("resets busy state and displays an error when onGrant rejects", async () => {
    const onGrant = vi
      .fn()
      .mockRejectedValue(new Error("Unexpected empty body"))

    renderBar(
      {
        eligible: true,
        active: false,
        actionLabel: "Send email",
        appName: "Gmail",
        targetKind: "recipient",
        targetLabel: "alice@example.com",
        outbound: true,
      },
      onGrant
    )

    const button = screen.getByRole("button", { name: /always approve/i })
    fireEvent.click(button)

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Unexpected empty body"
      )
    )
    expect(
      screen.getByRole("button", { name: /always approve/i })
    ).toBeEnabled()
  })

  it("supports uniform two-click Always approve and revoke on proposal cards like feedback", async () => {
    const feedbackGrant: StandingApprovalGrant = {
      id: "grant-fb-bug",
      kgId: "",
      source: "proposal",
      toolKey: "proposal:feedback_submit@category:bug",
      actionKey: "proposal:feedback_submit",
      actionLabel: "Submit feedback",
      appName: "Ditto Feedback",
      targetKind: "category",
      targetValue: "bug",
      targetLabel: "Bug report",
      useCount: 0,
      outbound: true,
      createdAt: "2026-12-02T12:00:00Z",
    }
    api.list
      .mockResolvedValueOnce({ ok: [], err: undefined })
      .mockResolvedValueOnce({ ok: [feedbackGrant], err: undefined })
      .mockResolvedValue({ ok: [], err: undefined })
    api.grantProposal.mockResolvedValue({ ok: feedbackGrant, err: undefined })
    api.revoke.mockResolvedValue({
      ok: { revoked: true, id: "grant-fb-bug" },
      err: undefined,
    })

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ProposalStandingApprovalBar
          eligible={() => true}
          kind="feedback_proposal"
          targetKind="category"
          targetValue={() => "bug"}
          targetLabel={() => "Bug report"}
          actionLabel={() => "Submit feedback"}
          appName="Ditto Feedback"
          proofId={() => "report-123"}
          outbound
        />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(
        screen.getByText("Always approve Submit feedback for Bug report?")
      ).toBeInTheDocument()
    )

    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))
    await waitFor(() =>
      expect(
        screen.getByText("Always approved · Bug report")
      ).toBeInTheDocument()
    )
    expect(api.grantProposal).toHaveBeenCalledWith({
      kind: "feedback_proposal",
      kgId: "",
      action: undefined,
      targetValue: "bug",
      targetLabel: "Bug report",
      proofId: "report-123",
    })

    fireEvent.click(screen.getByRole("button", { name: /revoke/i }))
    await waitFor(() =>
      expect(screen.getByText(/Standing approval revoked/i)).toBeInTheDocument()
    )
    expect(api.revoke).toHaveBeenCalledWith("grant-fb-bug")
  })

  it("renders active state without a duplicate grant prompt when active is true without grantId", () => {
    const onGrant = vi.fn()
    renderBar(
      {
        eligible: true,
        active: true,
        actionLabel: "Send email",
        appName: "Gmail",
        targetKind: "recipient",
        targetLabel: "alice@example.com",
        outbound: true,
      },
      onGrant
    )

    expect(
      screen.getByText("Always approved · alice@example.com")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /revoke/i })).toBeNull()
    expect(screen.getByRole("button", { name: /manage/i })).toBeInTheDocument()
  })

  it("hides the proposal standing bar until the grants query resolves so an existing grant is never shown as inactive", async () => {
    let resolveList!: (value: {
      ok: StandingApprovalGrant[]
      err: undefined
    }) => void
    api.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveList = resolve
        })
    )

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ProposalStandingApprovalBar
          eligible={() => true}
          kind="feedback_proposal"
          targetKind="category"
          targetValue={() => "bug"}
          targetLabel={() => "Bug report"}
          actionLabel={() => "Submit feedback"}
          appName="Ditto Feedback"
          proofId={() => "report-123"}
          outbound
        />
      </QueryClientProvider>
    ))

    // While pending, do not flash the "Always approve" prompt.
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()

    resolveList({
      ok: [
        {
          id: "grant-existing",
          kgId: "",
          source: "proposal",
          toolKey: "proposal:feedback_submit@category:bug",
          actionKey: "proposal:feedback_submit",
          actionLabel: "Submit feedback",
          appName: "Ditto Feedback",
          targetKind: "category",
          targetValue: "bug",
          targetLabel: "Bug report",
          useCount: 1,
          outbound: true,
          createdAt: "2026-12-02T12:00:00Z",
        },
      ],
      err: undefined,
    })

    await waitFor(() =>
      expect(
        screen.getByText("Always approved · Bug report")
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })
})

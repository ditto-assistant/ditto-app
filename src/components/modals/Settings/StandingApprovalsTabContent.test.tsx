import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type StandingApprovalGrant,
  standingApprovalsQueryKey,
} from "@/api/standingApprovals"

const api = vi.hoisted(() => ({
  list: vi.fn(),
  revoke: vi.fn(),
  toastSuccess: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
}))

vi.mock("@/api/standingApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/standingApprovals")>()
  return {
    ...actual,
    listStandingApprovals: (...args: unknown[]) => api.list(...args),
    revokeStandingApproval: (...args: unknown[]) => api.revoke(...args),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => api.toastSuccess(...args),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

import StandingApprovalsTabContent from "./StandingApprovalsTabContent"

function renderTab(queryClient?: QueryClient) {
  const client =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <StandingApprovalsTabContent />
    </QueryClientProvider>
  ))
  return { ...view, queryClient: client }
}

describe("StandingApprovalsTabContent", () => {
  const grants: StandingApprovalGrant[] = [
    {
      id: "grant-gmail",
      kgId: "user_memories_user-1",
      source: "chat_tool",
      toolKey: "gmail_send@recipient:to=alice@example.com",
      actionKey: "gmail_send",
      actionLabel: "Send an email via Gmail",
      appName: "Gmail",
      targetKind: "recipient",
      targetValue: "to=alice@example.com",
      targetLabel: "alice@example.com",
      useCount: 3,
      outbound: true,
      createdAt: "2026-12-01T12:00:00Z",
    },
    {
      id: "grant-slack",
      kgId: "user_memories_user-1",
      source: "composio",
      toolKey: "composio:slack:SLACK_SEND_MESSAGE@channel:C123",
      actionKey: "composio:slack:SLACK_SEND_MESSAGE",
      actionLabel: "Send Message",
      appName: "Slack",
      targetKind: "channel",
      targetValue: "C123",
      targetLabel: "#ops",
      useCount: 1,
      outbound: true,
      createdAt: "2026-12-01T11:00:00Z",
    },
  ]

  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("lists narrow standing approvals and revokes immediately on click", async () => {
    api.list
      .mockResolvedValueOnce({ ok: grants, err: undefined })
      .mockResolvedValue({ ok: [grants[1]], err: undefined })
    api.revoke.mockResolvedValue({
      ok: { revoked: true, id: "grant-gmail" },
      err: undefined,
    })

    renderTab()

    expect(
      await screen.findByText("Send an email via Gmail")
    ).toBeInTheDocument()
    expect(screen.getByText("Recipient: alice@example.com")).toBeInTheDocument()
    expect(screen.getByText("Channel: #ops")).toBeInTheDocument()
    expect(screen.getByText(/Used 3 times/)).toBeInTheDocument()

    const revokeButtons = screen.getAllByRole("button", { name: /revoke/i })
    fireEvent.click(revokeButtons[0])

    await waitFor(() =>
      expect(screen.queryByText("Send an email via Gmail")).toBeNull()
    )
    expect(api.revoke).toHaveBeenCalledWith("grant-gmail")
    expect(api.toastSuccess).toHaveBeenCalled()
    expect(screen.getByText("Send Message")).toBeInTheDocument()
  })

  it("renders helpful empty state when no standing approvals exist", async () => {
    api.list.mockResolvedValue({ ok: [], err: undefined })
    renderTab()
    expect(
      await screen.findByText("No standing approvals yet")
    ).toBeInTheDocument()
  })

  it("reconciles the initiating user's cache even if the user signs out while revoke is in flight", async () => {
    api.list.mockResolvedValue({ ok: grants, err: undefined })
    let resolveRevoke!: (value: {
      ok: { revoked: boolean; id: string }
      err: undefined
    }) => void
    api.revoke.mockReturnValue(
      new Promise((resolve) => {
        resolveRevoke = resolve
      })
    )

    const { queryClient } = renderTab()
    expect(
      await screen.findByText("Send an email via Gmail")
    ).toBeInTheDocument()

    const revokeButtons = screen.getAllByRole("button", { name: /revoke/i })
    fireEvent.click(revokeButtons[0])

    // User signs out before the revoke HTTP response arrives.
    api.user = () => null
    resolveRevoke({ ok: { revoked: true, id: "grant-gmail" }, err: undefined })

    await waitFor(() => {
      const cached = queryClient.getQueryData<StandingApprovalGrant[]>(
        standingApprovalsQueryKey("user-1")
      )
      expect(cached?.map((g) => g.id)).toEqual(["grant-slack"])
    })
  })

  it("invalidates and refetches when revoke returns an error so server-revoked grants do not linger", async () => {
    api.list
      .mockResolvedValueOnce({ ok: grants, err: undefined })
      .mockResolvedValueOnce({ ok: [grants[1]], err: undefined })
    api.revoke.mockResolvedValue({
      ok: undefined,
      err: new Error("Network response lost"),
    })

    renderTab()
    expect(
      await screen.findByText("Send an email via Gmail")
    ).toBeInTheDocument()

    const revokeButtons = screen.getAllByRole("button", { name: /revoke/i })
    fireEvent.click(revokeButtons[0])

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Network response lost"
    )
    await waitFor(() =>
      expect(screen.queryByText("Send an email via Gmail")).toBeNull()
    )
    expect(screen.getByText("Send Message")).toBeInTheDocument()
  })
})

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  FLAG_APPROVALS_PAGE_REDESIGN,
  FLAG_CHANNEL_PRIVILEGE_LEVELS,
  FLAG_MULTI_LEVEL_ALWAYS_APPROVE,
  FLAG_SPACE_CHAT_APP_READ_GATE,
} from "@/api/features"
import {
  formatStandingTargetLabel,
  groupStandingApprovalsByTool,
  standingApprovalAuditQueryKey,
  standingApprovalsQueryKey,
  type StandingApprovalGrant,
} from "@/api/standingApprovals"

const api = vi.hoisted(() => ({
  list: vi.fn(),
  listAudit: vi.fn(),
  revoke: vi.fn(),
  consolidate: vi.fn(),
  listChatReadPerms: vi.fn(),
  listChatReadAudit: vi.fn(),
  revokeChatReadPerm: vi.fn(),
  toastSuccess: vi.fn(),
  flags: {} as Record<string, boolean>,
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
}))

vi.mock("@/api/standingApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/standingApprovals")>()
  return {
    ...actual,
    listStandingApprovals: (...args: unknown[]) => api.list(...args),
    listStandingApprovalAudit: (...args: unknown[]) => api.listAudit(...args),
    revokeStandingApproval: (...args: unknown[]) => api.revoke(...args),
    consolidateStandingApprovals: (...args: unknown[]) =>
      api.consolidate(...args),
  }
})

vi.mock("@/api/spaceChatAppPermissions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/spaceChatAppPermissions")>()
  return {
    ...actual,
    listSpaceChatAppPermissions: (...args: unknown[]) =>
      api.listChatReadPerms(...args),
    listSpaceChatAppReadAudit: (...args: unknown[]) =>
      api.listChatReadAudit(...args),
    revokeSpaceChatAppPermission: (...args: unknown[]) =>
      api.revokeChatReadPerm(...args),
  }
})

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: (key: string) => () => Boolean(api.flags[key]),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

// The section has its own tests (ChannelPrivilegesSection.test.tsx); here only
// whether the tab mounts it matters.
vi.mock("./ChannelPrivilegesSection", () => ({
  default: () => <div data-testid="channel-privileges-section" />,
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
    api.flags[FLAG_MULTI_LEVEL_ALWAYS_APPROVE] = false
    api.flags[FLAG_APPROVALS_PAGE_REDESIGN] = false
    api.flags[FLAG_SPACE_CHAT_APP_READ_GATE] = false
    api.flags[FLAG_CHANNEL_PRIVILEGE_LEVELS] = false
    api.listAudit.mockResolvedValue({ ok: [], err: undefined })
    api.listChatReadPerms.mockResolvedValue({ ok: [], err: undefined })
    api.listChatReadAudit.mockResolvedValue({ ok: [], err: undefined })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("lists narrow standing approvals and revokes immediately on click when redesign flag is OFF", async () => {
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
    expect(screen.queryByTestId("standing-approvals-grouped")).toBeNull()

    const revokeButtons = screen.getAllByRole("button", { name: /revoke/i })
    fireEvent.click(revokeButtons[0])

    await waitFor(() =>
      expect(screen.queryByText("Send an email via Gmail")).toBeNull()
    )
    expect(api.revoke).toHaveBeenCalledWith("grant-gmail")
    expect(api.toastSuccess).toHaveBeenCalled()
    expect(screen.getByText("Send Message")).toBeInTheDocument()
  })

  // DITTO-3839: a grant whose chat app has a sending permission is kept but not
  // used; the tab says so on the grant, in both layouts.
  for (const redesign of [false, true]) {
    it(`marks a grant paused by a chat app sending permission (redesign ${redesign ? "on" : "off"})`, async () => {
      api.flags[FLAG_APPROVALS_PAGE_REDESIGN] = redesign
      const paused: StandingApprovalGrant = {
        ...grants[0],
        id: "grant-telegram",
        toolKey: "telegram_send_message@conversation:sess-mom",
        actionKey: "telegram_send_message",
        actionLabel: "Send Telegram message",
        appName: "Telegram",
        pausedReason:
          "Telegram's sending permission is Ask every time, and it decides these sends, so Always allow isn't offered.",
      }
      api.list.mockResolvedValue({ ok: [paused, grants[1]], err: undefined })
      renderTab()
      // A single-grant group in the redesigned page starts expanded.
      await waitFor(() =>
        expect(
          document.querySelector('[data-grant-paused="grant-telegram"]')
        ).not.toBeNull()
      )
      expect(
        document.querySelector('[data-grant-paused="grant-telegram"]')
          ?.textContent
      ).toMatch(/sending permission is Ask every time/)
      expect(
        document.querySelector('[data-grant-paused="grant-slack"]')
      ).toBeNull()
    })
  }

  it("shows chat sending permissions only behind channel_privilege_levels", async () => {
    api.list.mockResolvedValue({ ok: [], err: undefined })
    renderTab()
    await screen.findByText("No standing approvals yet")
    expect(screen.queryByTestId("channel-privileges-section")).toBeNull()
    cleanup()

    api.flags[FLAG_CHANNEL_PRIVILEGE_LEVELS] = true
    renderTab()
    expect(
      await screen.findByTestId("channel-privileges-section")
    ).toBeInTheDocument()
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

  it("relabels raw IDs, displays created/expiry metadata, and renders the sanitized audit log when multi_level_always_approve is enabled", async () => {
    api.flags[FLAG_MULTI_LEVEL_ALWAYS_APPROVE] = true
    api.list.mockResolvedValue({
      ok: [
        {
          id: "grant-t3",
          kgId: "",
          source: "chat_tool",
          toolKey: "t3_code__t3_thread_send@conversation:mcp:launch:f81e12b6",
          actionKey: "t3_code__t3_thread_send",
          actionLabel: "T3 Thread Send",
          appName: "T3 Code",
          targetKind: "conversation",
          targetValue: "mcp:launch:f81e12b6000011112222333344445555",
          targetLabel: "mcp:launch:f81e12b6000011112222333344445555",
          scopeLevel: "target",
          scopeSummary: "T3 Thread Send for this T3 thread, until revoked",
          useCount: 2,
          createdAt: "2026-12-05T15:00:00Z",
        },
        {
          id: "grant-t3-window",
          kgId: "",
          source: "chat_tool",
          toolKey: "t3_code__t3_thread_launch@tool:*",
          actionKey: "t3_code__t3_thread_launch",
          actionLabel: "T3 Thread Launch",
          appName: "T3 Code",
          targetKind: "tool",
          targetValue: "*",
          targetLabel: "all targets",
          scopeLevel: "tool",
          scopeSummary: "T3 Thread Launch for all targets (expires in 7 days)",
          expiresAt: "2026-12-13T15:00:00Z",
          useCount: 1,
          createdAt: "2026-12-06T15:00:00Z",
        },
      ],
      err: undefined,
    })
    api.listAudit.mockResolvedValue({
      ok: [
        {
          id: "audit-1",
          ruleId: "grant-t3",
          tool: "t3_code__t3_thread_send",
          actionLabel: "T3 Thread Send",
          target: "this T3 thread",
          scopeLevel: "target",
          time: "2026-12-06T01:00:00Z",
        },
      ],
      err: undefined,
    })

    renderTab()

    expect(
      await screen.findByText("Conversation: this T3 thread")
    ).toBeInTheDocument()
    expect(
      screen.getByText("T3 Thread Launch for all targets (expires in 7 days)")
    ).toBeInTheDocument()
    expect(screen.getByText(/Until revoked/i)).toBeInTheDocument()
    expect(screen.getAllByText(/Created/i).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText(/Expires/i).length).toBeGreaterThanOrEqual(2)
    expect(
      await screen.findByText("Recent auto-approved actions")
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("f81e12b6")
  })

  it("shows an error state with retry when the audit log query fails instead of claiming no actions were auto-approved", async () => {
    api.flags[FLAG_MULTI_LEVEL_ALWAYS_APPROVE] = true
    api.list.mockResolvedValue({ ok: [], err: undefined })
    api.listAudit
      .mockResolvedValueOnce({
        ok: undefined,
        err: new Error("Audit backend unavailable"),
      })
      .mockResolvedValueOnce({
        ok: [
          {
            id: "audit-retry-1",
            ruleId: "grant-t3",
            tool: "t3_code__t3_thread_send",
            actionLabel: "T3 Thread Send",
            target: "this T3 thread",
            scopeLevel: "target",
            time: "2026-12-06T01:00:00Z",
          },
        ],
        err: undefined,
      })

    renderTab()

    expect(
      await screen.findByText("Couldn't load recent auto-approved actions.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("standing-audit-empty")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /try again/i }))
    expect(await screen.findByText("T3 Thread Send")).toBeInTheDocument()
  })

  describe("when approvals_page_redesign flag is ON", () => {
    const mixedToolGrants: StandingApprovalGrant[] = [
      {
        id: "t3-1",
        kgId: "",
        source: "chat_tool",
        toolKey: "t3_code__t3_thread_send@conversation:mcp:launch:1111aaaa",
        actionKey: "t3_code__t3_thread_send",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "conversation",
        targetValue: "mcp:launch:1111aaaa",
        targetLabel: "this T3 thread",
        scopeLevel: "target",
        outbound: true,
        useCount: 4,
        createdAt: "2026-12-05T15:00:00Z",
      },
      {
        id: "t3-2",
        kgId: "",
        source: "chat_tool",
        toolKey: "t3_code__t3_thread_send@conversation:mcp:launch:2222bbbb",
        actionKey: "t3_code__t3_thread_send",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "conversation",
        targetValue: "mcp:launch:2222bbbb",
        targetLabel: "this T3 thread",
        scopeLevel: "target",
        outbound: true,
        useCount: 1,
        createdAt: "2026-12-09T10:00:00Z",
      },
      {
        id: "wf-1",
        kgId: "",
        source: "proposal",
        toolKey: "proposal:recipe_run@workflow:wf-daily",
        actionKey: "proposal:recipe_run",
        actionLabel: "Run workflow",
        appName: "Workflows",
        targetKind: "workflow",
        targetValue: "wf-daily",
        targetLabel: "Daily triage",
        scopeLevel: "target",
        useCount: 2,
        createdAt: "2026-12-07T10:00:00Z",
      },
      {
        id: "tg-1",
        kgId: "",
        source: "chat_tool",
        toolKey: "telegram_send_message@conversation:chat-99",
        actionKey: "telegram_send_message",
        actionLabel: "Telegram Send",
        appName: "Telegram",
        targetKind: "conversation",
        targetValue: "chat-99",
        targetLabel: "Team chat",
        scopeLevel: "target",
        outbound: true,
        useCount: 1,
        createdAt: "2026-12-08T10:00:00Z",
      },
    ]

    beforeEach(() => {
      api.flags[FLAG_APPROVALS_PAGE_REDESIGN] = true
    })

    it("groups standing approvals by tool with counts, collapsible lists, and scope labels", async () => {
      api.list.mockResolvedValue({ ok: mixedToolGrants, err: undefined })
      renderTab()

      const grouped = await screen.findByTestId("standing-approvals-grouped")
      const t3Section = grouped.querySelector(
        '[data-approval-tool-group="t3_code__t3_thread_send"]'
      ) as HTMLElement
      const wfSection = grouped.querySelector(
        '[data-approval-tool-group="proposal:recipe_run"]'
      ) as HTMLElement
      const tgSection = grouped.querySelector(
        '[data-approval-tool-group="telegram_send_message"]'
      ) as HTMLElement

      expect(t3Section).toBeTruthy()
      expect(wfSection).toBeTruthy()
      expect(tgSection).toBeTruthy()

      expect(within(t3Section).getByText("2 grants")).toBeInTheDocument()
      expect(within(wfSection).getByText("1 grant")).toBeInTheDocument()
      expect(within(tgSection).getByText("1 grant")).toBeInTheDocument()

      // Multi-entry group starts collapsed; expanding reveals per-conversation entries.
      expect(
        t3Section.querySelector('[data-group-list="t3_code__t3_thread_send"]')
      ).toBeNull()
      fireEvent.click(
        t3Section.querySelector(
          '[data-toggle-tool-group="t3_code__t3_thread_send"]'
        ) as HTMLElement
      )
      await waitFor(() => {
        const t3List = t3Section.querySelector(
          '[data-group-list="t3_code__t3_thread_send"]'
        ) as HTMLElement | null
        expect(t3List).toBeTruthy()
        expect(within(t3List!).getAllByText("Per conversation")).toHaveLength(2)
      })

      // Workflow group displays Per workflow scope badge.
      expect(
        within(wfSection).getAllByText("Per workflow").length
      ).toBeGreaterThanOrEqual(1)

      // Telegram Send is outbound messaging and does not offer account-wide Consolidate.
      expect(
        tgSection.querySelector(
          '[data-consolidate-tool="telegram_send_message"]'
        )
      ).toBeNull()
      expect(
        t3Section.querySelector(
          '[data-consolidate-tool="t3_code__t3_thread_send"]'
        )
      ).toBeTruthy()
    })

    it("never widens a grant without confirmation, consolidates only the same tool, and revokes the consolidated grant immediately", async () => {
      const consolidatedGrant: StandingApprovalGrant = {
        id: "t3-consolidated",
        kgId: "",
        source: "chat_tool",
        toolKey: "t3_code__t3_thread_send@tool:*",
        actionKey: "t3_code__t3_thread_send",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "tool",
        targetValue: "*",
        targetLabel: "all threads in this environment",
        scopeLevel: "tool",
        scopeSummary: "Any use of T3 Thread Send is always allowed.",
        consolidated: true,
        useCount: 0,
        createdAt: "2026-12-09T12:00:00Z",
      }

      api.list
        .mockResolvedValueOnce({ ok: mixedToolGrants, err: undefined })
        .mockResolvedValueOnce({
          ok: [consolidatedGrant, mixedToolGrants[2], mixedToolGrants[3]],
          err: undefined,
        })
        .mockResolvedValue({
          ok: [mixedToolGrants[2], mixedToolGrants[3]],
          err: undefined,
        })
      api.consolidate.mockResolvedValue({
        ok: {
          grant: consolidatedGrant,
          replacedGrantIds: ["t3-1", "t3-2"],
          auditId: "audit-consol-1",
        },
        err: undefined,
      })
      api.revoke.mockResolvedValue({
        ok: { revoked: true, id: "t3-consolidated" },
        err: undefined,
      })

      renderTab()
      const grouped = await screen.findByTestId("standing-approvals-grouped")

      // Click Consolidate on T3 Thread Send: dialog opens, API NOT called yet.
      const consolidateBtn = grouped.querySelector(
        '[data-consolidate-tool="t3_code__t3_thread_send"]'
      ) as HTMLElement
      fireEvent.click(consolidateBtn)

      const dialog = await screen.findByTestId("consolidate-approvals-dialog")
      expect(api.consolidate).not.toHaveBeenCalled()
      expect(
        within(dialog).getByText("Any use of T3 Thread Send is always allowed.")
      ).toBeInTheDocument()
      expect(
        within(dialog).getByText("All threads in this environment")
      ).toBeInTheDocument()
      expect(within(dialog).getByText("2 existing grants")).toBeInTheDocument()
      expect(within(dialog).getByText("Created")).toBeInTheDocument()

      // Cancelling makes zero API calls and keeps all grants intact.
      fireEvent.click(within(dialog).getByRole("button", { name: /^cancel$/i }))
      expect(api.consolidate).not.toHaveBeenCalled()

      // Reopen and explicitly confirm consolidation.
      fireEvent.click(consolidateBtn)
      const confirmBtn = await screen.findByTestId(
        "confirm-consolidation-button"
      )
      fireEvent.click(confirmBtn)

      await waitFor(() => {
        expect(api.consolidate).toHaveBeenCalledWith({
          actionKey: "t3_code__t3_thread_send",
          grantIds: ["t3-1", "t3-2"],
          confirmed: true,
        })
      })

      // Only T3 Thread Send was replaced; Run workflow and Telegram Send remain untouched.
      expect(
        await within(grouped).findByText(
          "Any use of T3 Thread Send is always allowed."
        )
      ).toBeInTheDocument()
      expect(within(grouped).getByText("Account-wide")).toBeInTheDocument()
      expect(within(grouped).getByText("Run workflow")).toBeInTheDocument()
      expect(within(grouped).getByText("Telegram Send")).toBeInTheDocument()

      // Immediate revoke on the consolidated grant removes T3 Thread Send.
      const revokeConsolidated = grouped.querySelector(
        '[data-revoke-grant="t3-consolidated"]'
      ) as HTMLElement
      expect(revokeConsolidated).toBeTruthy()
      fireEvent.click(revokeConsolidated)

      await waitFor(() => {
        expect(api.revoke).toHaveBeenCalledWith("t3-consolidated")
        expect(
          within(grouped).queryByText(
            "Any use of T3 Thread Send is always allowed."
          )
        ).toBeNull()
      })
      expect(within(grouped).getByText("Run workflow")).toBeInTheDocument()
      expect(within(grouped).getByText("Telegram Send")).toBeInTheDocument()
    })

    it("keeps all per-thread grants intact if consolidation fails", async () => {
      api.list.mockResolvedValue({ ok: mixedToolGrants, err: undefined })
      api.consolidate.mockResolvedValue({
        ok: undefined,
        err: new Error("Consolidation write failed"),
      })

      const { queryClient } = renderTab()
      const grouped = await screen.findByTestId("standing-approvals-grouped")

      fireEvent.click(
        grouped.querySelector(
          '[data-consolidate-tool="t3_code__t3_thread_send"]'
        ) as HTMLElement
      )
      fireEvent.click(await screen.findByTestId("confirm-consolidation-button"))

      expect(
        await screen.findByTestId("consolidation-error")
      ).toHaveTextContent("Consolidation write failed")

      // Close dialog and verify both original per-thread grants are still intact.
      fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }))
      const cached = queryClient.getQueryData<StandingApprovalGrant[]>(
        standingApprovalsQueryKey("user-1")
      )
      expect(cached?.map((g) => g.id)).toEqual(["t3-1", "t3-2", "wf-1", "tg-1"])

      fireEvent.click(
        grouped.querySelector(
          '[data-toggle-tool-group="t3_code__t3_thread_send"]'
        ) as HTMLElement
      )
      await waitFor(() => {
        expect(
          grouped.querySelector('[data-standing-grant-id="t3-1"]')
        ).toBeTruthy()
        expect(
          grouped.querySelector('[data-standing-grant-id="t3-2"]')
        ).toBeTruthy()
      })
    })

    it("handles an empty consolidation success body by closing the dialog, showing an error, and refreshing", async () => {
      api.list.mockResolvedValue({ ok: mixedToolGrants, err: undefined })
      api.consolidate.mockResolvedValue({
        ok: undefined as never,
        err: undefined,
      })

      const { queryClient } = renderTab()
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
      const grouped = await screen.findByTestId("standing-approvals-grouped")

      fireEvent.click(
        grouped.querySelector(
          '[data-consolidate-tool="t3_code__t3_thread_send"]'
        ) as HTMLElement
      )
      fireEvent.click(await screen.findByTestId("confirm-consolidation-button"))

      await waitFor(() => {
        expect(
          screen.getByText(
            /couldn't confirm whether these standing approvals were consolidated/i
          )
        ).toBeInTheDocument()
      })
      expect(
        screen.queryByTestId("confirm-consolidation-button")
      ).not.toBeInTheDocument()
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: standingApprovalsQueryKey("user-1"),
      })
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: standingApprovalAuditQueryKey("user-1"),
      })
    })

    it("invalidates both standing approvals and audit queries on successful consolidation", async () => {
      const consolidatedGrant: StandingApprovalGrant = {
        id: "t3-consolidated-audit",
        kgId: "",
        source: "chat_tool",
        toolKey: "t3_code__t3_thread_send@tool:*",
        actionKey: "t3_code__t3_thread_send",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "tool",
        targetValue: "*",
        targetLabel: "all threads in this environment",
        scopeLevel: "tool",
        scopeSummary: "Any use of T3 Thread Send is always allowed.",
        consolidated: true,
        consolidatable: true,
        useCount: 0,
        createdAt: "2026-12-09T12:00:00Z",
      }
      api.list.mockResolvedValue({ ok: mixedToolGrants, err: undefined })
      api.consolidate.mockResolvedValue({
        ok: {
          grant: consolidatedGrant,
          replacedGrantIds: ["t3-1", "t3-2"],
          auditId: "audit-consol-2",
        },
        err: undefined,
      })

      const { queryClient } = renderTab()
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
      const grouped = await screen.findByTestId("standing-approvals-grouped")

      fireEvent.click(
        grouped.querySelector(
          '[data-consolidate-tool="t3_code__t3_thread_send"]'
        ) as HTMLElement
      )
      fireEvent.click(await screen.findByTestId("confirm-consolidation-button"))

      await waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith({
          queryKey: standingApprovalsQueryKey("user-1"),
        })
        expect(invalidateSpy).toHaveBeenCalledWith({
          queryKey: standingApprovalAuditQueryKey("user-1"),
        })
      })
    })

    it("excludes non-T3 user MCP, category, blank-identity, and server-disallowed groups from consolidation and keeps tool target labels account-wide", () => {
      expect(
        formatStandingTargetLabel({
          targetKind: "tool",
          targetLabel: "alice@example.com",
        })
      ).toBe("all targets")

      const groups = groupStandingApprovalsByTool([
        {
          id: "mcp-1",
          kgId: "",
          source: "chat_tool",
          toolKey: "custom_mcp__list_items@target:alpha",
          actionKey: "custom_mcp__list_items",
          actionLabel: "List Items",
          appName: "Custom MCP",
          targetKind: "target",
          targetValue: "alpha",
          targetLabel: "Alpha",
          scopeLevel: "target",
          useCount: 1,
          createdAt: "2026-12-09T10:00:00Z",
        },
        {
          id: "cat-1",
          kgId: "",
          source: "chat_tool",
          toolKey: "category:docs@agent:main",
          actionKey: "category:docs",
          actionLabel: "Docs edits",
          appName: "Google Docs",
          targetKind: "category",
          targetValue: "main",
          targetLabel: "Main Ditto",
          scopeLevel: "category",
          agentId: "main",
          category: "docs",
          useCount: 1,
          createdAt: "2026-12-09T10:00:00Z",
        },
        {
          id: "00000000-0000-4000-8000-000000000099",
          kgId: "",
          source: "chat_tool",
          toolKey: "@target:orphan",
          actionKey: "",
          actionLabel: "Unknown tool",
          targetKind: "target",
          targetValue: "orphan",
          targetLabel: "Orphan",
          scopeLevel: "target",
          useCount: 1,
          createdAt: "2026-12-09T10:00:00Z",
        },
        {
          id: "server-denied-1",
          kgId: "",
          source: "chat_tool",
          toolKey: "t3_code__t3_thread_send@conversation:thr-1",
          actionKey: "t3_code__t3_thread_send",
          actionLabel: "T3 Thread Send",
          appName: "T3 Code",
          targetKind: "conversation",
          targetValue: "thr-1",
          targetLabel: "this T3 thread",
          scopeLevel: "target",
          consolidatable: false,
          useCount: 1,
          createdAt: "2026-12-09T10:00:00Z",
        },
      ])

      for (const group of groups) {
        expect(group.canConsolidate).toBe(false)
      }
    })
  })

  it("hides space chat-app read permissions when space_chat_app_read_gate is off", async () => {
    api.flags[FLAG_SPACE_CHAT_APP_READ_GATE] = false
    api.list.mockResolvedValue({ ok: [], err: undefined })
    renderTab()
    expect(
      await screen.findByText("No standing approvals yet")
    ).toBeInTheDocument()
    expect(screen.queryByText("Space chat-app read permissions")).toBeNull()
    expect(api.listChatReadPerms).not.toHaveBeenCalled()
  })

  it("lists and immediately revokes per-space chat-app read permissions when space_chat_app_read_gate is on", async () => {
    api.flags[FLAG_SPACE_CHAT_APP_READ_GATE] = true
    api.list.mockResolvedValue({ ok: [], err: undefined })
    const perm = {
      id: "perm-wa-1",
      spaceId: "app_team_1",
      spaceName: "Engineering Space",
      app: "whatsapp",
      appName: "WhatsApp",
      grantMode: "always" as const,
      useCount: 4,
      createdAt: "2026-12-08T10:00:00Z",
    }
    api.listChatReadPerms
      .mockResolvedValueOnce({ ok: [perm], err: undefined })
      .mockResolvedValue({ ok: [], err: undefined })
    api.listChatReadAudit.mockResolvedValue({
      ok: [
        {
          id: "chat-audit-1",
          spaceId: "app_team_1",
          spaceName: "Engineering Space",
          app: "whatsapp",
          appName: "WhatsApp",
          actorUid: "user-2",
          actorName: "@alex",
          grantMode: "always",
          readKind: "tool",
          toolName: "whatsapp_list_conversations",
          createdAt: "2026-12-08T10:05:00Z",
        },
      ],
      err: undefined,
    })
    api.revokeChatReadPerm.mockResolvedValue({
      ok: { revoked: true, id: "perm-wa-1" },
      err: undefined,
    })

    renderTab()

    expect(
      await screen.findByText("Space chat-app read permissions")
    ).toBeInTheDocument()
    expect(
      (await screen.findAllByText("Engineering Space")).length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText("WhatsApp").length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText("Always allow")).toBeInTheDocument()
    expect(
      screen.getByText("Recent chat-app reads in shared spaces")
    ).toBeInTheDocument()
    expect(await screen.findByText(/@alex/)).toBeInTheDocument()

    const revokeBtn = document.querySelector(
      '[data-revoke-chat-read-perm="perm-wa-1"]'
    ) as HTMLButtonElement
    expect(revokeBtn).not.toBeNull()
    fireEvent.click(revokeBtn)

    await waitFor(() =>
      expect(
        document.querySelector('[data-revoke-chat-read-perm="perm-wa-1"]')
      ).toBeNull()
    )
    expect(api.revokeChatReadPerm).toHaveBeenCalledWith("perm-wa-1")
    expect(api.toastSuccess).toHaveBeenCalled()
  })

  it("does not remove the permission or show success toast when revoke returns revoked=false", async () => {
    api.flags[FLAG_SPACE_CHAT_APP_READ_GATE] = true
    api.list.mockResolvedValue({ ok: [], err: undefined })
    const perm = {
      id: "perm-wa-2",
      spaceId: "app_team_1",
      spaceName: "Engineering Space",
      app: "whatsapp",
      appName: "WhatsApp",
      grantMode: "always" as const,
      useCount: 1,
      createdAt: "2026-12-08T10:00:00Z",
    }
    api.listChatReadPerms.mockResolvedValue({ ok: [perm], err: undefined })
    api.revokeChatReadPerm.mockResolvedValue({
      ok: { revoked: false, id: "perm-wa-2" },
      err: undefined,
    })

    const { queryClient } = renderTab()
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")

    expect(await screen.findByText("Engineering Space")).toBeInTheDocument()
    const revokeBtn = document.querySelector(
      '[data-revoke-chat-read-perm="perm-wa-2"]'
    ) as HTMLButtonElement
    expect(revokeBtn).not.toBeNull()
    fireEvent.click(revokeBtn)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't revoke this chat-app read permission/i
    )
    expect(api.toastSuccess).not.toHaveBeenCalled()
    expect(screen.getByText("Engineering Space")).toBeInTheDocument()
    expect(
      document.querySelector('[data-revoke-chat-read-perm="perm-wa-2"]')
    ).not.toBeNull()
    expect(invalidateSpy).toHaveBeenCalled()
  })
})

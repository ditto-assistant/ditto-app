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
  multiLevelFlag: false,
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => api.multiLevelFlag,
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
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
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
    api.multiLevelFlag = false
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

  it("relabels opaque raw machine IDs like mcp:launch:f81e12b6... into human copy", () => {
    renderBar(
      {
        eligible: true,
        active: true,
        grantId: "grant-t3-1",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "conversation",
        targetLabel: "mcp:launch:f81e12b6000011112222333344445555",
      },
      vi.fn()
    )

    expect(
      screen.getByText("Always approved · this T3 thread")
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("f81e12b6")
    expect(document.body.textContent).not.toContain("mcp:launch:")
  })

  it("renders multi-level scope options and time window picker when multi_level_always_approve is enabled", async () => {
    api.multiLevelFlag = true
    const onGrant = vi.fn().mockResolvedValue({
      ok: {
        id: "grant-l3",
        kgId: "",
        source: "chat_tool",
        toolKey: "t3_code__t3_thread_send@tool:*",
        actionKey: "t3_code__t3_thread_send",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "tool",
        targetValue: "*",
        targetLabel: "all targets",
        scopeLevel: "tool",
        scopeSummary: "T3 Thread Send for all targets (expires in 7 days)",
        expiresAt: "2026-12-13T12:00:00Z",
        useCount: 0,
        createdAt: "2026-12-06T12:00:00Z",
      } satisfies StandingApprovalGrant,
      err: undefined,
    })

    renderBar(
      {
        eligible: true,
        active: false,
        multiLevelEnabled: true,
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "conversation",
        targetLabel: "this T3 thread",
        allowedTtls: ["24h", "7d"],
        options: [
          {
            level: "target",
            key: "t3_code__t3_thread_send@conversation:mcp:launch:f81e12b6",
            label: "T3 Thread Send for this T3 thread",
            description:
              "Only T3 Thread Send for this T3 thread, until revoked.",
            targetKind: "conversation",
            targetLabel: "this T3 thread",
            defaultTtl: "always",
            recommended: true,
          },
          {
            level: "tool",
            key: "t3_code__t3_thread_send@tool:*",
            label: "T3 Thread Send for all targets (time-limited)",
            description:
              "All T3 Thread Send calls for a chosen time window, then expires automatically.",
            targetKind: "tool",
            targetLabel: "all targets",
            defaultTtl: "24h",
            requiresTtl: true,
          },
          {
            level: "category",
            key: "category:coding_workspace@agent:main",
            label: "All Coding workspace actions for Main Ditto",
            description:
              "Every safe Coding workspace action for Main Ditto, until revoked.",
            targetKind: "category",
            targetLabel: "Coding workspace (Main Ditto)",
            defaultTtl: "always",
          },
        ],
      },
      onGrant
    )

    // Pick Level 3 (tool-wide time window) and choose 7 days.
    fireEvent.click(screen.getByRole("radio", { name: /all targets/i }))
    const sevenDaysBtn = await screen.findByRole("button", { name: /7 days/i })
    fireEvent.click(sevenDaysBtn)
    await waitFor(() =>
      expect(sevenDaysBtn).toHaveAttribute("aria-pressed", "true")
    )
    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))

    await waitFor(() =>
      expect(onGrant).toHaveBeenCalledWith({
        scopeKey: "t3_code__t3_thread_send@tool:*",
        ttl: "7d",
      })
    )
  })

  it("shows a plain exclusion notice and no Always approve button for hard-excluded actions", () => {
    api.multiLevelFlag = true
    renderBar(
      {
        eligible: false,
        active: false,
        multiLevelEnabled: true,
        excluded: true,
        excludedReason:
          "Outbound messages and posts to people or public channels always require your confirmation.",
        actionLabel: "Send Telegram message",
        appName: "Telegram",
      },
      vi.fn()
    )

    expect(
      screen.getByText(/always require your confirmation/i)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })

  // DITTO-3839: a chat app's sending permission decides its sends, so the
  // server excludes Always allow with a reason even without multi-level.
  it("explains a sending-permission exclusion outside multi-level and offers no Always approve", () => {
    api.multiLevelFlag = false
    renderBar(
      {
        eligible: false,
        active: false,
        excluded: true,
        excludedReason:
          "Telegram's sending permission is Ask every time, and it decides these sends, so Always allow isn't offered.",
        outbound: true,
        appName: "Telegram",
      },
      vi.fn()
    )

    expect(
      screen.getByText(/sending permission is Ask every time/i)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })

  it("keeps an active grant's revoke control when a sending permission excludes Always allow", () => {
    api.multiLevelFlag = false
    renderBar(
      {
        eligible: false,
        active: true,
        grantId: "grant-telegram",
        excluded: true,
        excludedReason:
          "Telegram's sending permission is Ask every time, and it decides these sends, so Always allow isn't offered.",
        actionLabel: "Send Telegram message",
        appName: "Telegram",
        targetKind: "conversation",
        targetLabel: "Mom",
        outbound: true,
      },
      vi.fn()
    )
    expect(screen.getByRole("button", { name: /revoke/i })).toBeInTheDocument()
    expect(document.querySelector("[data-standing-excluded-notice]")).toBeNull()
  })

  it("stays hidden outside multi-level for an exclusion with no reason", () => {
    api.multiLevelFlag = false
    renderBar({ eligible: false, active: false, excluded: true }, vi.fn())
    expect(document.querySelector("[data-standing-approval-bar]")).toBeNull()
  })

  it("preserves hyphenated human target labels like 2024-Q4-reports-archive while hiding dashed base64url file IDs", () => {
    renderBar(
      {
        eligible: true,
        active: true,
        grantId: "grant-folder-1",
        actionLabel: "Create file",
        appName: "Drive",
        targetKind: "folder",
        targetLabel: "2024-Q4-reports-archive",
      },
      vi.fn()
    )

    expect(
      screen.getByText("Always approved · 2024-Q4-reports-archive")
    ).toBeInTheDocument()

    cleanup()
    const dashedDriveId = "1Bxi-Vs0XRA5nFMdKvBdBZjgmUUq-tlb"
    renderBar(
      {
        eligible: true,
        active: true,
        grantId: "grant-file-1",
        actionLabel: "Update file",
        appName: "Drive",
        targetKind: "document",
        targetLabel: dashedDriveId,
      },
      vi.fn()
    )

    expect(
      screen.getByText("Always approved · this document")
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(dashedDriveId)
  })

  it("sends selected finite TTL for tool-level options even when requiresTtl is omitted, supports custom TTL labels, and supports radio-group keyboard navigation", async () => {
    api.multiLevelFlag = true
    const onGrant = vi.fn().mockResolvedValue({
      ok: {
        id: "grant-custom-ttl",
        kgId: "",
        source: "chat_tool",
        toolKey: "t3_code__t3_thread_send@tool:*",
        actionKey: "t3_code__t3_thread_send",
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "tool",
        targetValue: "*",
        targetLabel: "all targets",
        scopeLevel: "tool",
        scopeSummary: "T3 Thread Send for all targets (for 48 hours)",
        expiresAt: "2026-12-08T12:00:00Z",
        useCount: 0,
        createdAt: "2026-12-06T12:00:00Z",
      } satisfies StandingApprovalGrant,
      err: undefined,
    })

    renderBar(
      {
        eligible: true,
        active: false,
        multiLevelEnabled: true,
        actionLabel: "T3 Thread Send",
        appName: "T3 Code",
        targetKind: "conversation",
        targetLabel: "this T3 thread",
        allowedTtls: ["always", "24h", "48h"],
        options: [
          {
            level: "target",
            key: "t3_code__t3_thread_send@conversation:mcp:launch:f81e12b6",
            label: "T3 Thread Send for this T3 thread",
            targetKind: "conversation",
            targetLabel: "this T3 thread",
            recommended: true,
          },
          {
            level: "tool",
            key: "t3_code__t3_thread_send@tool:*",
            label: "T3 Thread Send for all targets (timed)",
            targetKind: "tool",
            targetLabel: "all targets",
            // Intentionally omit requiresTtl to verify tool-level options still send finite TTL.
          },
        ],
      },
      onGrant
    )

    const radios = screen.getAllByRole("radio")
    expect(radios[0]).toHaveAttribute("tabindex", "0")
    expect(radios[1]).toHaveAttribute("tabindex", "-1")

    // ArrowDown moves selection & roving tabIndex to the tool-level option.
    fireEvent.keyDown(radios[0], { key: "ArrowDown" })
    await waitFor(() => {
      expect(radios[1]).toHaveAttribute("aria-checked", "true")
      expect(radios[1]).toHaveAttribute("tabindex", "0")
      expect(radios[0]).toHaveAttribute("tabindex", "-1")
    })

    const customTtlBtn = await screen.findByRole("button", {
      name: /48 hours/i,
    })
    // "always" must never appear as a duration option for timed tool-wide rules.
    expect(screen.queryByRole("button", { name: /until revoked/i })).toBeNull()
    fireEvent.click(customTtlBtn)
    await waitFor(() =>
      expect(customTtlBtn).toHaveAttribute("aria-pressed", "true")
    )
    expect(screen.getByText(/for 48 hours/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /always approve/i }))
    await waitFor(() =>
      expect(onGrant).toHaveBeenCalledWith({
        scopeKey: "t3_code__t3_thread_send@tool:*",
        ttl: "48h",
      })
    )
  })
})

describe("StandingApprovalBar on a collapsed card", () => {
  const status: StandingApprovalStatus = {
    eligible: true,
    active: false,
    actionLabel: "Create Issue",
    appName: "Jira",
    targetKind: "project",
    targetLabel: "DITTO",
  }
  const grant: StandingApprovalGrant = {
    id: "grant-jira",
    kgId: "user_memories_user-1",
    source: "composio",
    toolKey: "composio:jira:JIRA_CREATE_ISSUE@project:DITTO",
    actionKey: "JIRA_CREATE_ISSUE",
    actionLabel: "Create Issue",
    appName: "Jira",
    targetKind: "project",
    targetValue: "DITTO",
    targetLabel: "DITTO",
    useCount: 0,
    createdAt: "2026-12-27T12:00:00Z",
  }

  function renderCard(standing: StandingApprovalStatus) {
    const onGrant = vi.fn().mockResolvedValue({ ok: grant, err: undefined })
    const queryClient = new QueryClient()
    const Card = () => {
      const collapse = createApprovalCollapse(() => true)
      return (
        <DecidedApprovalShell
          expanded={collapse.expanded}
          onToggle={collapse.toggle}
          icon={<span />}
          title="Create Issue"
          outcome="Approved and completed"
          footer={
            <StandingApprovalBar standing={() => standing} onGrant={onGrant} />
          }
        >
          <p>Card details</p>
        </DecidedApprovalShell>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Card />
      </QueryClientProvider>
    ))
    return { ...view, onGrant }
  }

  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.multiLevelFlag = false
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("grants and revokes from one line without opening the card", async () => {
    api.revoke.mockResolvedValue({
      ok: { revoked: true, id: grant.id },
      err: undefined,
    })
    const { onGrant } = renderCard(status)

    expect(
      screen.getByText("Always approve Create Issue for DITTO?")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Always approve" }))

    expect(
      await screen.findByText("Always approved · DITTO")
    ).toBeInTheDocument()
    expect(onGrant).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Card details")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }))
    expect(
      await screen.findByRole("button", { name: "Always approve" })
    ).toBeInTheDocument()
    expect(api.revoke).toHaveBeenCalledWith("grant-jira")
    expect(screen.queryByText("Card details")).toBeNull()
  })

  it.each([{ outbound: true }, { destructive: true }])(
    "opens the card with the full warning before granting (%o)",
    async (impact) => {
      const { onGrant } = renderCard({ ...status, ...impact })

      fireEvent.click(screen.getByRole("button", { name: "Always approve" }))

      expect(await screen.findByText("Card details")).toBeInTheDocument()
      expect(
        screen.getByText(/Other targets will still ask/i)
      ).toBeInTheDocument()
      expect(onGrant).not.toHaveBeenCalled()
      const approve = screen.getByRole("button", { name: "Always approve" })
      expect(approve).toHaveFocus()

      fireEvent.click(approve)
      await waitFor(() => expect(onGrant).toHaveBeenCalledTimes(1))
    }
  )

  it("opens the card to choose a scope when there are several", async () => {
    api.multiLevelFlag = true
    const { onGrant } = renderCard({
      ...status,
      multiLevelEnabled: true,
      options: [
        { level: "target", key: "k-target", label: "Only DITTO" },
        { level: "tool", key: "k-tool", label: "Any project" },
      ] as StandingApprovalStatus["options"],
    })

    expect(screen.queryByRole("radio")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Always approve" }))

    expect(await screen.findAllByRole("radio")).toHaveLength(2)
    expect(onGrant).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "keeps Revoke on a paused active grant, collapsed and open (multi-level %s)",
    async (multiLevel) => {
      api.multiLevelFlag = multiLevel
      renderCard({
        ...status,
        eligible: false,
        active: true,
        grantId: "grant-jira",
        excluded: true,
        excludedReason: "This action always requires a tap.",
        multiLevelEnabled: multiLevel,
      })

      expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: /show details/i }))
      expect(await screen.findByText("Card details")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument()
    }
  )

  it("draws no strip when the action can't be always approved", () => {
    const { container } = renderCard({
      ...status,
      eligible: false,
      excluded: true,
      excludedReason: "This action always requires a tap.",
    })
    expect(container.querySelector("[data-approval-footer]")).toBeNull()
  })
})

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
import { DittoHTTPError } from "@/types/errors"
import type {
  ChannelPrivilege,
  ChannelPrivilegeAuditEntry,
} from "@/api/channelPrivileges"

const api = vi.hoisted(() => ({
  list: vi.fn(),
  listAudit: vi.fn(),
  propose: vi.fn(),
  sessions: [] as { id: string; title: string }[],
  approvalStatus: (() => "pending") as () => string,
  user: () => ({ uid: "user-1" }) as { uid: string } | null,
}))

vi.mock("@/api/channelPrivileges", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/channelPrivileges")>()
  return {
    ...actual,
    listChannelPrivileges: (...args: unknown[]) => api.list(...args),
    listChannelPrivilegeAudit: (...args: unknown[]) => api.listAudit(...args),
    proposeChannelPrivilegeChange: (...args: unknown[]) => api.propose(...args),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

// The card has its own tests; here only which approval it is given matters.
vi.mock("@/components/chat-message/ToolApprovalCard", () => ({
  ToolApprovalCard: (props: {
    proposal: { approvalId?: string; spec: { toolName: string } }
  }) => (
    <div
      data-testid="approval-card"
      data-approval-id={props.proposal.approvalId}
      data-tool-name={props.proposal.spec.toolName}
    />
  ),
}))

vi.mock("@/hooks/useToolApproval", () => ({
  useToolApproval: () => ({
    get data() {
      return { status: api.approvalStatus() }
    },
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: () => ({
    sessions: () => api.sessions,
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: async () => undefined,
    isSearchPending: () => false,
    refetch: async () => undefined,
  }),
}))

import ChannelPrivilegesSection from "./ChannelPrivilegesSection"

function channel(overrides: Partial<ChannelPrivilege>): ChannelPrivilege {
  return {
    app: "telegram",
    appName: "Telegram",
    level: "default",
    levelLabel: "Default",
    levelDescription: "No level set.",
    recipients: [],
    recipientDetails: [],
    connectedAccounts: [],
    unrestrictedAvailable: true,
    ...overrides,
  }
}

const channels: ChannelPrivilege[] = [
  channel({
    app: "telegram",
    appName: "Telegram",
    level: "allowlisted_recipients",
    recipients: ["sess-mom", "sess-gone"],
    recipientDetails: [
      { id: "sess-mom", name: "Mom", found: true },
      { id: "sess-gone", name: null, found: false },
    ],
    updatedAt: "2026-12-10T12:00:00Z",
  }),
  channel({
    app: "slack",
    appName: "Slack",
    level: "unrestricted",
    automationAccount: {
      connectionId: "conn-bot",
      label: "Ops Bot",
      status: "changed",
    },
    connectedAccounts: [{ connection_id: "conn-bot", label: "Ops Bot" }],
  }),
  channel({ app: "discord", appName: "Discord", unrestrictedAvailable: false }),
]

const audit: ChannelPrivilegeAuditEntry[] = [
  {
    id: "audit-1",
    app: "telegram",
    appName: "Telegram",
    action: "applied",
    previousLevel: "default",
    newLevel: "allowlisted_recipients",
    previousRecipientCount: 0,
    newRecipientCount: 2,
    approvalId: "appr-old",
    createdAt: "2026-12-10T12:00:00Z",
  },
]

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ChannelPrivilegesSection />
    </QueryClientProvider>
  ))
}

function rowFor(app: string): HTMLElement {
  return document.querySelector(
    `[data-channel-privilege-app="${app}"]`
  ) as HTMLElement
}

/** Opens an app's editor and waits for Solid to render it. */
async function openEditor(app: string): Promise<HTMLElement> {
  const edit = await waitFor(() => {
    const el = document.querySelector(`[data-channel-privilege-edit="${app}"]`)
    expect(el).not.toBeNull()
    return el as HTMLElement
  })
  fireEvent.click(edit)
  return waitFor(() => {
    const el = document.querySelector(
      `[data-channel-privilege-editor="${app}"]`
    )
    expect(el).not.toBeNull()
    return el as HTMLElement
  })
}

describe("ChannelPrivilegesSection", () => {
  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.sessions = [
      { id: "sess-mom", title: "Mom" },
      { id: "sess-sam", title: "Sam" },
    ]
    api.approvalStatus = () => "pending"
    api.list.mockResolvedValue({ ok: channels, err: undefined })
    api.listAudit.mockResolvedValue({ ok: audit, err: undefined })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("shows each app's permission, its recipients by name, the automation account and the trail", async () => {
    renderSection()
    await screen.findByText("Mom")
    const telegram = rowFor("telegram")
    expect(telegram.textContent).toContain(
      "Always send to allowlisted recipients"
    )
    // A recipient no longer synced still counts; it is said, not hidden.
    expect(
      telegram.querySelector('[data-recipient-missing="sess-gone"]')
    ).not.toBeNull()
    const slack = rowFor("slack")
    expect(slack.textContent).toContain("Ops Bot")
    expect(
      slack.querySelector("[data-automation-account-changed]")
    ).not.toBeNull()
    expect(rowFor("discord").textContent).toContain("Default")
    expect(
      document.querySelector('[data-channel-privilege-audit="audit-1"]')
        ?.textContent
    ).toContain("Telegram: Default → Always send to allowlisted recipients")
  })

  it("asks for approval with a card and changes nothing itself", async () => {
    api.propose.mockResolvedValue({
      ok: {
        status: "pending",
        approval: {
          id: "appr-1",
          toolName: "propose_channel_privilege_change",
          toolTitle: "Change Discord sending permission",
        },
      },
      err: undefined,
    })
    renderSection()
    await screen.findByText("Mom")
    const editor = await openEditor("discord")
    // Discord cannot be unrestricted; the choice says why.
    expect(
      (
        editor.querySelector(
          '[data-channel-level-option="unrestricted"]'
        ) as HTMLInputElement
      ).disabled
    ).toBe(true)
    fireEvent.click(
      editor.querySelector("[data-channel-privilege-submit]") as HTMLElement
    )
    await waitFor(() =>
      expect(api.propose).toHaveBeenCalledWith({
        app: "discord",
        level: "ask_every_time",
        recipients: [],
        connectionId: undefined,
        reason: "",
      })
    )
    const card = await screen.findByTestId("approval-card")
    expect(card.getAttribute("data-approval-id")).toBe("appr-1")
    expect(card.getAttribute("data-tool-name")).toBe(
      "propose_channel_privilege_change"
    )
    expect(
      document.querySelector('[data-channel-privilege-editor="discord"]')
    ).toBeNull()
  })

  it("builds an allowlist from synced chats, keeping the ones already listed", async () => {
    api.propose.mockResolvedValue({
      ok: {
        status: "pending",
        approval: {
          id: "appr-2",
          toolName: "propose_channel_privilege_change",
        },
      },
      err: undefined,
    })
    renderSection()
    await screen.findByText("Mom")
    const editor = await openEditor("telegram")
    expect(
      (
        editor.querySelector(
          '[data-channel-level-option="allowlisted_recipients"]'
        ) as HTMLInputElement
      ).checked
    ).toBe(true)
    const sam = editor.querySelector(
      '[data-channel-recipient-option="sess-sam"]'
    ) as HTMLInputElement
    fireEvent.click(sam)
    await waitFor(() => expect(sam.checked).toBe(true))
    fireEvent.click(
      editor.querySelector("[data-channel-privilege-submit]") as HTMLElement
    )
    await waitFor(() => expect(api.propose).toHaveBeenCalledTimes(1))
    const sent = api.propose.mock.calls[0][0] as {
      level: string
      recipients: string[]
    }
    expect(sent.level).toBe("allowlisted_recipients")
    expect([...sent.recipients].sort()).toEqual([
      "sess-gone",
      "sess-mom",
      "sess-sam",
    ])
  })

  it("says so when nothing would change, and raises no card", async () => {
    api.propose.mockResolvedValue({
      ok: { status: "unchanged", app: "discord", level: "ask_every_time" },
      err: undefined,
    })
    renderSection()
    await screen.findByText("Mom")
    const editor = await openEditor("discord")
    fireEvent.click(
      editor.querySelector("[data-channel-privilege-submit]") as HTMLElement
    )
    expect(
      await screen.findByText(/already has this permission/)
    ).toBeInTheDocument()
    expect(screen.queryByTestId("approval-card")).toBeNull()
  })

  it("words a refusal from its code, never the server's text", async () => {
    api.propose.mockResolvedValue({
      ok: undefined,
      err: Object.assign(new Error("raw server text that must not show"), {
        code: "channel_privilege_human_only",
        status: 403,
      }),
    })
    renderSection()
    await screen.findByText("Mom")
    const editor = await openEditor("discord")
    fireEvent.click(
      editor.querySelector("[data-channel-privilege-submit]") as HTMLElement
    )
    const error = await waitFor(() => {
      const el = document.querySelector("[data-channel-privilege-error]")
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    expect(error.textContent).toMatch(/in the Ditto app/)
    expect(error.textContent).not.toContain("raw server text")
  })

  it("refreshes the permissions and the trail once the card is decided", async () => {
    const [status, setStatus] = createSignal("pending")
    api.approvalStatus = status
    api.propose.mockResolvedValue({
      ok: {
        status: "pending",
        approval: {
          id: "appr-3",
          toolName: "propose_channel_privilege_change",
        },
      },
      err: undefined,
    })
    renderSection()
    await screen.findByText("Mom")
    const editor = await openEditor("discord")
    fireEvent.click(
      editor.querySelector("[data-channel-privilege-submit]") as HTMLElement
    )
    await screen.findByTestId("approval-card")
    const listCalls = api.list.mock.calls.length
    const auditCalls = api.listAudit.mock.calls.length
    setStatus("applied")
    await waitFor(() => {
      expect(api.list.mock.calls.length).toBeGreaterThan(listCalls)
      expect(api.listAudit.mock.calls.length).toBeGreaterThan(auditCalls)
    })
    // The decided card leaves the row and Change is offered again.
    await waitFor(() => {
      expect(screen.queryByTestId("approval-card")).toBeNull()
      expect(
        document.querySelector('[data-channel-privilege-edit="discord"]')
      ).not.toBeNull()
    })
  })

  it("never preselects an automation account that is no longer connected", async () => {
    api.list.mockResolvedValue({
      ok: [
        channel({
          app: "slack",
          appName: "Slack",
          level: "unrestricted",
          automationAccount: {
            connectionId: "conn-old",
            label: "Old bot",
            status: "changed",
          },
          connectedAccounts: [
            { connection_id: "conn-other", label: "Personal" },
            { connection_id: "conn-new", label: "New bot", is_default: true },
          ],
        }),
      ],
      err: undefined,
    })
    renderSection()
    const editor = await openEditor("slack")
    const picked = () =>
      [
        ...editor.querySelectorAll<HTMLInputElement>(
          "[data-channel-account-option]"
        ),
      ]
        .filter((el) => el.checked)
        .map((el) => el.getAttribute("data-channel-account-option"))
    await waitFor(() => expect(picked()).toEqual(["conn-new"]))
  })

  it("words an unrecognised refusal as a refusal, not a connection failure", async () => {
    api.propose.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(409, "raw", {
        payload: { code: "something_new", message: "raw" },
      }),
    })
    renderSection()
    await screen.findByText("Mom")
    const editor = await openEditor("discord")
    fireEvent.click(
      editor.querySelector("[data-channel-privilege-submit]") as HTMLElement
    )
    const error = await waitFor(() => {
      const el = document.querySelector("[data-channel-privilege-error]")
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    expect(error.textContent).toMatch(/couldn't request that change/i)
    expect(error.textContent).not.toMatch(/reach Ditto/)
  })
})

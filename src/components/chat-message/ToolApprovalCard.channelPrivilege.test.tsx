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
import { ToolApprovalCard } from "./ToolApprovalCard"
import { type ToolApprovalProposal } from "./toolApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  multiLevel: false,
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

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => api.get(...args),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => api.multiLevel,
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

// What GET /api/v5/tool-approvals/{id} returns for a privilege change: the
// change in words (channelprivileges.CardFields), never the account binding
// or the state fingerprint.
const privilegeRow: ToolApproval = {
  id: "appr-priv-1",
  status: "pending",
  toolName: "propose_channel_privilege_change",
  toolTitle: "Change Telegram sending permission",
  arguments: {
    channel: "Telegram",
    current_permission: "Default",
    new_permission: "Always send to allowlisted recipients",
    what_it_means:
      "Sends from the main agent in your own chat to a listed recipient go without a card; every other send asks.",
    recipients: 'Mom (sess-mom); Family (group-42) [Ditto\'s label: "Fam"]',
    reason_given_by_ditto: "So I can text Mom when you're driving",
  },
}

const privilegeProposal: ToolApprovalProposal = {
  kind: "tool_approval_proposal",
  approvalId: "appr-priv-1",
  spec: {
    approvalId: "appr-priv-1",
    toolName: "propose_channel_privilege_change",
    toolTitle: "Change Telegram sending permission",
  },
}

describe("ToolApprovalCard for a chat app sending permission change", () => {
  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.multiLevel = false
    api.get.mockResolvedValue(privilegeRow)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("shows the change in words, with Approve and Reject but no Always allow and nothing to edit", async () => {
    renderCard(privilegeProposal)
    // Readable rows with the card's own labels, not only the raw arguments:
    // this card has no envelope labels in Settings or on the Approvals page.
    const rowValue = async (label: string) => {
      const term = await screen.findByText(label, { selector: "dt" })
      return term.nextElementSibling?.textContent ?? ""
    }
    expect(await rowValue("Chat app")).toContain("Telegram")
    expect(await rowValue("Now")).toContain("Default")
    expect(await rowValue("Change to")).toContain(
      "Always send to allowlisted recipients"
    )
    expect(await rowValue("Allowlisted chats")).toContain("Mom (sess-mom)")
    // The agent's wording is shown as the agent's, not as a fact.
    expect(await rowValue("Allowlisted chats")).toContain(
      'Ditto\'s label: "Fam"'
    )
    expect(await rowValue("Ditto's reason")).toContain(
      "So I can text Mom when you're driving"
    )
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button")
          .some((b) => /approve/i.test(b.textContent ?? ""))
      ).toBe(true)
    )
    expect(screen.queryByRole("button", { name: /always/i })).toBeNull()
    expect(document.querySelector("textarea")).toBeNull()
    const body = document.body.textContent ?? ""
    expect(body).not.toContain("account_binding")
    expect(body).not.toContain("expected_state")
  })

  it("approves as shown, once, and words a refusal from its code", async () => {
    api.approve.mockResolvedValue({
      ok: undefined,
      err: Object.assign(new Error("raw server text"), {
        code: "channel_privilege_human_only",
        status: 403,
      }),
    })
    renderCard(privilegeProposal)
    await screen.findByText("Change to", { selector: "dt" })
    const approve = await waitFor(() => {
      const button = screen
        .getAllByRole("button")
        .find((b) => /^\s*approve\s*$/i.test(b.textContent ?? ""))
      expect(button).toBeDefined()
      return button as HTMLElement
    })
    fireEvent.click(approve)
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    const [id, options] = api.approve.mock.calls[0] as [
      string,
      { always?: boolean; edits?: unknown } | undefined,
    ]
    expect(id).toBe("appr-priv-1")
    expect(options?.always).toBeFalsy()
    expect(options?.edits).toBeUndefined()
    expect(
      await screen.findByText(
        /Approve sending permission changes in the Ditto app/
      )
    ).toBeInTheDocument()
    expect(document.body.textContent ?? "").not.toContain("raw server text")
  })
})

describe("ToolApprovalCard before the privilege change row loads", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  // The envelope's arguments are unverified: shown under the permission
  // labels they would read as the account's real settings.
  const envelopeWithArgs: ToolApprovalProposal = {
    ...privilegeProposal,
    spec: {
      ...privilegeProposal.spec,
      arguments: {
        channel: "Telegram",
        current_permission: "Ask every time",
        new_permission: "Unrestricted",
        recipients: "Envelope-only recipient",
      },
    },
  }

  it("shows none of the envelope's values while the row is loading", async () => {
    api.multiLevel = false
    api.get.mockReturnValue(new Promise(() => {}))
    renderCard(envelopeWithArgs)
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(screen.queryByText("Change to", { selector: "dt" })).toBeNull()
    const body = document.body.textContent ?? ""
    expect(body).not.toContain("Unrestricted")
    expect(body).not.toContain("Envelope-only recipient")
  })

  it("shows none of the envelope's values when the row cannot be read", async () => {
    api.multiLevel = false
    api.get.mockRejectedValue(new Error("network down"))
    renderCard(envelopeWithArgs)
    // The card has settled on the failed read.
    expect(
      await screen.findByText("Couldn't load this request.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Change to", { selector: "dt" })).toBeNull()
    const body = document.body.textContent ?? ""
    expect(body).not.toContain("Unrestricted")
    expect(body).not.toContain("Envelope-only recipient")
  })
})

describe("ToolApprovalCard with a lookalike privilege envelope", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  // The row is authoritative: an envelope that claims a privilege change for
  // a different tool's row does not hide that tool's arguments.
  it("shows the row's own tool generically", async () => {
    api.multiLevel = false
    api.get.mockResolvedValue({
      id: "appr-lookalike",
      status: "pending",
      toolName: "gmail_send",
      toolTitle: "Send an email via Gmail",
      arguments: { to: "alice@example.com", subject: "Hi", body: "Hello" },
    } satisfies ToolApproval)
    renderCard({
      kind: "tool_approval_proposal",
      approvalId: "appr-lookalike",
      spec: {
        approvalId: "appr-lookalike",
        toolName: "propose_channel_privilege_change",
      },
    })
    const [term] = await screen.findAllByText("To", { selector: "dt" })
    expect(term.nextElementSibling?.textContent).toContain("alice@example.com")
    expect(screen.queryByText("Change to", { selector: "dt" })).toBeNull()
  })
})

describe("ToolApprovalCard for a send on an app with a sending permission", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("explains why Always allow is not offered once the send ran", async () => {
    api.multiLevel = false
    api.get.mockResolvedValue({
      id: "appr-send-1",
      status: "applied",
      toolName: "telegram_send_message",
      toolTitle: "Send Telegram message",
      arguments: { session_id: "sess-mom", text: "On my way" },
      result: { ok: true },
      standingApproval: {
        eligible: false,
        active: false,
        excluded: true,
        excludedReason:
          "Telegram's sending permission is Ask every time, and it decides these sends, so Always allow isn't offered. Change the permission in Settings or ask Ditto.",
        appName: "Telegram",
        outbound: true,
      },
    } satisfies ToolApproval)
    renderCard({
      kind: "tool_approval_proposal",
      approvalId: "appr-send-1",
      spec: { approvalId: "appr-send-1", toolName: "telegram_send_message" },
    })
    // The sent card starts collapsed; its details carry the reason.
    fireEvent.click(
      await screen.findByRole("button", { name: /show details/i })
    )
    expect(
      await screen.findByText(/sending permission is Ask every time/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })
})

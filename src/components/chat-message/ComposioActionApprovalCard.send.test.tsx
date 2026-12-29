import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioActionProposalResponse } from "@/api/composio"
import {
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import { clearAllGenUIDrafts } from "@/lib/genUIDrafts"
import { toast } from "@/lib/toast"
import { DittoHTTPError } from "@/types/errors"
import { resetGmailSentReceiptsForTest } from "./gmailSentReceipt"

// A connected Gmail, Outlook or Slack send the server describes is drawn as
// the email or message it is, edited in place, and approved with only the
// changed fields (DITTO-2469). Anything it does not describe stays generic.

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
  contacts: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/api/composio", () => ({
  getComposioActionProposal: mocks.get,
  approveComposioActionProposal: mocks.approve,
  editComposioActionDraft: vi.fn(),
  denyComposioActionProposal: mocks.deny,
}))
vi.mock("@/api/approvalContacts", () => ({
  searchApprovalContacts: mocks.contacts,
}))

import { ComposioActionApprovalCard } from "./ComposioActionApprovalCard"
import { type ComposioActionProposal } from "./composioActionApprovalCardProtocol"

const ID = "4fe876a5-485a-4fa8-b771-b9c1570f2832"
const later = () => new Date(Date.now() + 10 * 60_000).toISOString()

const envelope = (toolkit: string, tool: string): ComposioActionProposal => ({
  kind: "composio_action_proposal",
  proposalId: ID,
  status: "awaiting_confirmation",
  message: "",
  spec: {
    proposalId: ID,
    appName: toolkit,
    toolkitSlug: toolkit,
    actionName: "Send",
    toolSlug: tool,
    account: "ca_pinned_123",
    arguments: { to: "sam@example.com" },
    expiresAt: later(),
  },
})

const outlook = (
  status: ComposioActionProposalResponse["status"] = "pending",
  presentation: Partial<
    NonNullable<ComposioActionProposalResponse["presentation"]>
  > = {}
): ComposioActionProposalResponse => ({
  proposalId: ID,
  status,
  toolkitSlug: "outlook",
  appName: "Outlook",
  toolSlug: "OUTLOOK_SEND_EMAIL",
  actionName: "Send email",
  account: "ca_pinned_123",
  arguments: { to: "sam@example.com", subject: "Plans", body: "Hi" },
  expiresAt: later(),
  createdAt: new Date().toISOString(),
  presentation: {
    kind: "email_send",
    provider: "outlook",
    sender: "me@contoso.com",
    to: ["sam@example.com"],
    subject: "Plans",
    body: "Hi",
    bodyFormat: "text",
    hasSubject: true,
    editable: status === "pending",
    editableFields:
      status === "pending" ? ["to", "cc", "bcc", "subject", "body"] : [],
    ...presentation,
  },
})

const slack = (
  status: ComposioActionProposalResponse["status"] = "pending",
  presentation: Partial<
    NonNullable<ComposioActionProposalResponse["presentation"]>
  > = {}
): ComposioActionProposalResponse => ({
  ...outlook(status),
  toolkitSlug: "slack",
  appName: "Slack",
  toolSlug: "SLACK_SEND_MESSAGE",
  arguments: { channel: "C0123ABCDEF", markdown_text: "Ship it" },
  presentation: {
    kind: "connected_send",
    provider: "slack",
    recipient: "#launch",
    text: "Ship it",
    editable: status === "pending",
    editableFields: status === "pending" ? ["text"] : [],
    maxLength: 12000,
    ...presentation,
  },
})

const mount = (proposal: ComposioActionProposal) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ComposioActionApprovalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

const sendButton = () => screen.getByRole("button", { name: /^send$/i })

beforeEach(() => {
  resetNotificationsForTest()
  setNotificationScope("u1")
  resetGmailSentReceiptsForTest()
  clearAllGenUIDrafts()
  sessionStorage.clear()
  mocks.contacts.mockResolvedValue({
    ok: { status: "ok", contacts: [] },
    err: undefined,
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  resetGmailSentReceiptsForTest()
  resetNotificationsForTest()
  clearAllGenUIDrafts()
})

describe("a connected Outlook email", () => {
  it("is calm and editable, and approves with only what changed", async () => {
    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: { ...outlook("approved"), result: { status_code: 202 } },
      err: undefined,
    })
    const view = mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByRole("heading", { name: "Plans" })
    for (const alarm of [
      "Confirmation required",
      "Review exact arguments",
      "ca_pinned_123",
    ])
      expect(view.container.textContent).not.toContain(alarm)
    expect(screen.getByText("me@contoso.com")).toBeInTheDocument()
    fireEvent.input(screen.getByLabelText("Email message"), {
      target: { value: "Hi Sam, see you at 6." },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    // Outlook's 202 is an acceptance, not a delivery receipt.
    await screen.findByText(
      "Outlook accepted this email. Check Sent Items to confirm it went out."
    )
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    expect(mocks.approve).toHaveBeenCalledWith("u1", ID, {
      shownMark: undefined,
      edits: { body: "Hi Sam, see you at 6." },
      draftVersion: undefined,
    })
  })

  it("keeps the edit and says why when the server refuses it", async () => {
    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(400, "bad", {
        payload: { status: 400, code: "approval_edit_invalid_recipient" },
      }),
    })
    mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Mine" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(
      "One of the addresses isn't valid. Check the recipients and try again."
    )
    expect(screen.getByLabelText("Subject")).toHaveValue("Mine")
    expect(sendButton()).toBeEnabled()
  })

  it("asks the proposal's own account for contacts", async () => {
    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByRole("combobox", { name: /add to cc/i }), {
      target: { value: "ana" },
    })
    flush()
    await waitFor(() =>
      expect(mocks.contacts).toHaveBeenCalledWith(
        { source: "composio", id: ID },
        "ana",
        expect.anything()
      )
    )
  })

  it("shows who a reply goes to, read from the original message", async () => {
    mocks.get.mockResolvedValue({
      ok: outlook("pending", {
        toFixed: true,
        isReply: true,
        reply: "message",
        hasSubject: false,
        subject: "Thursday plan",
        to: ["sam@example.com"],
        attachments: 2,
        editableFields: ["cc", "bcc", "body"],
      }),
      err: undefined,
    })
    mount(envelope("outlook", "OUTLOOK_REPLY_EMAIL"))
    await screen.findByText("Replies go to the original message's sender.")
    expect(screen.getByText("sam@example.com")).toBeVisible()
    expect(screen.getByRole("heading", { name: "Thursday plan" })).toBeVisible()
    expect(screen.getByText("Reply in the same conversation")).toBeVisible()
    expect(screen.getByText("2 files attached")).toBeVisible()
    expect(screen.queryByLabelText("Subject")).toBeNull()
    expect(sendButton()).toBeEnabled()
  })

  it("won't send a reply whose recipient it couldn't read", async () => {
    mocks.get.mockResolvedValue({
      ok: outlook("pending", {
        toFixed: true,
        isReply: true,
        hasSubject: false,
        to: [],
        recipientUnknown: true,
        editable: false,
        editableFields: [],
      }),
      err: undefined,
    })
    mount(envelope("outlook", "OUTLOOK_REPLY_EMAIL"))
    await screen.findByText(
      "Ditto couldn't confirm who this reply goes to, so it can't be sent yet."
    )
    expect(sendButton()).toBeDisabled()
    expect(screen.getByRole("button", { name: "Check again" })).toBeVisible()
  })

  it("sends a saved draft as it is", async () => {
    mocks.get.mockResolvedValue({
      ok: outlook("pending", {
        readOnly: "draft",
        editable: false,
        editableFields: [],
      }),
      err: undefined,
    })
    mount(envelope("outlook", "OUTLOOK_SEND_DRAFT"))
    await screen.findByText(
      "This sends a saved Outlook draft exactly as it is."
    )
    expect(screen.queryByRole("combobox")).toBeNull()
  })
})

describe("a connected Slack message", () => {
  it("names the channel, says Send, and sends the edited text", async () => {
    mocks.get.mockResolvedValue({ ok: slack(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: { ...slack("approved"), result: { data: { ok: true, ts: "1.2" } } },
      err: undefined,
    })
    const view = mount(envelope("slack", "SLACK_SEND_MESSAGE"))
    await screen.findByRole("heading", { name: "#launch" })
    expect(view.container.textContent).not.toContain("C0123ABCDEF")
    expect(screen.queryByRole("button", { name: /approve/i })).toBeNull()
    fireEvent.input(screen.getByRole("textbox", { name: /message to send/i }), {
      target: { value: "Ship it today" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent to #launch")
    expect(mocks.approve).toHaveBeenCalledWith("u1", ID, {
      shownMark: undefined,
      edits: { text: "Ship it today" },
      draftVersion: undefined,
    })
  })

  it("shows a block-formatted message read-only", async () => {
    mocks.get.mockResolvedValue({
      ok: slack("pending", {
        readOnly: "blocks",
        editable: false,
        editableFields: [],
      }),
      err: undefined,
    })
    mount(envelope("slack", "SLACK_SEND_MESSAGE"))
    await screen.findByText(
      "This message has formatting that can't be edited here. It's sent exactly as drafted."
    )
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(sendButton()).toBeEnabled()
  })

  it("falls back to the generic card when the server can't describe it", async () => {
    mocks.get.mockResolvedValue({
      ok: { ...slack(), presentation: undefined },
      err: undefined,
    })
    mount(envelope("slack", "SLACK_SEND_MESSAGE"))
    await screen.findByRole("button", { name: /approve/i })
  })
})

// Code review R1 (app): F0 editability, F2 terminal refusal, F4 focus, F5
// unknown providers.
describe("connected sends after code review", () => {
  it("sends the edit when editableFields is omitted (F0)", async () => {
    mocks.get.mockResolvedValue({
      ok: slack("pending", { editableFields: undefined }),
      err: undefined,
    })
    mocks.approve.mockResolvedValue({
      ok: { ...slack("approved"), result: { data: { ok: true, ts: "1.2" } } },
      err: undefined,
    })
    mount(envelope("slack", "SLACK_SEND_MESSAGE"))
    await screen.findByRole("heading", { name: "#launch" })
    fireEvent.input(screen.getByRole("textbox", { name: /message to send/i }), {
      target: { value: "Edited, not dropped" },
    })
    flush()
    fireEvent.click(sendButton())
    await screen.findByText("Sent to #launch")
    expect(mocks.approve).toHaveBeenCalledWith("u1", ID, {
      shownMark: undefined,
      edits: { text: "Edited, not dropped" },
      draftVersion: undefined,
    })
  })

  it("turns Send off after a refusal that needs a new draft, not after a network failure (F2)", async () => {
    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mocks.approve.mockResolvedValueOnce({
      ok: undefined,
      err: new DittoHTTPError(0, "offline", { payload: { status: 0 } }),
    })
    mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(sendButton()).toBeEnabled())
    mocks.approve.mockResolvedValueOnce({
      ok: undefined,
      err: new DittoHTTPError(409, "sender", {
        payload: { status: 409, code: "approval_edit_sender_changed" },
      }),
    })
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/account this email sends from changed/)
    expect(sendButton()).toBeDisabled()
    expect(screen.getByRole("button", { name: /don't send/i })).toBeEnabled()
  })

  it("doesn't steal focus for a proposal already decided, but takes it for its own decision (F4)", async () => {
    mocks.get.mockResolvedValue({
      ok: { ...outlook("approved"), result: { status_code: 202 } },
      err: undefined,
    })
    const before = document.createElement("button")
    document.body.append(before)
    before.focus()
    mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByText(/Outlook accepted this email/)
    await Promise.resolve()
    await Promise.resolve()
    flush()
    expect(document.activeElement).toBe(before)
    before.remove()
    cleanup()

    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: { ...outlook("approved"), result: { status_code: 202 } },
      err: undefined,
    })
    mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    const outcome = await screen.findByText(/Outlook accepted this email/)
    await waitFor(() =>
      expect(outcome.closest("[data-email-outcome]")).toBe(
        document.activeElement
      )
    )
  })

  it.each([
    [
      "an unknown chat app",
      {
        kind: "connected_send",
        provider: "irc",
        text: "hi",
        editable: true,
        editableFields: ["text"],
      },
    ],
    [
      "an unknown mail provider",
      {
        kind: "email_send",
        provider: "yahoo",
        to: ["a@example.com"],
        subject: "s",
        body: "b",
        editable: true,
        editableFields: ["body"],
      },
    ],
  ])(
    "falls back to the generic card for %s (F5)",
    async (_label, presentation) => {
      mocks.get.mockResolvedValue({
        ok: { ...slack(), presentation },
        err: undefined,
      })
      mount(envelope("slack", "SLACK_SEND_MESSAGE"))
      await screen.findByRole("button", { name: /approve/i })
      expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
    }
  )
})

// App local review R2: F1 identity reset, F4 email preload.
describe("connected sends after review R2", () => {
  it("doesn't carry a refusal or error into the next proposal (F1)", async () => {
    const [proposal, setProposal] = createSignal(
      envelope("outlook", "OUTLOOK_SEND_EMAIL")
    )
    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(409, "sender", {
        payload: { status: 409, code: "approval_edit_sender_changed" },
      }),
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <ComposioActionApprovalCard proposal={proposal()} />
      </QueryClientProvider>
    ))
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/account this email sends from changed/)
    expect(sendButton()).toBeDisabled()
    const next = "9b2c1d3e-485a-4fa8-b771-b9c1570f2832"
    mocks.get.mockResolvedValue({
      ok: { ...outlook(), proposalId: next },
      err: undefined,
    })
    const base = envelope("outlook", "OUTLOOK_SEND_EMAIL")
    setProposal({
      ...base,
      proposalId: next,
      spec: { ...base.spec, proposalId: next },
    })
    flush()
    // Settled on the new proposal: Send is back, and the old refusal and
    // its error are gone, not merely hidden while it loaded.
    await waitFor(() => expect(mocks.get.mock.calls.length).toBeGreaterThan(1))
    await waitFor(() => expect(sendButton()).toBeEnabled())
    await Promise.resolve()
    await Promise.resolve()
    flush()
    expect(
      screen.queryByText(/account this email sends from changed/)
    ).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each([
    ["while it loads", () => new Promise(() => {}), /Loading the draft/],
    [
      "when it fails to load",
      () =>
        Promise.resolve({ ok: undefined, err: new DittoHTTPError(500, "x") }),
      /Couldn't load this draft/,
    ],
  ])(
    "renders an Outlook email card %s with Outlook branding, never generic or Gmail (F4)",
    async (_label, answer, expectedBody) => {
      mocks.get.mockImplementation(answer)
      const view = mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
      const card = view.container.querySelector(
        '[data-tool-approval-kind="email"]'
      )
      expect(card).not.toBeNull()
      expect(card).toHaveAttribute("data-email-provider", "outlook")
      expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
      expect(screen.queryByText(/Confirmation required/)).toBeNull()
      expect(view.container.textContent).toMatch(/Draft · Outlook email/)
      expect(view.container.textContent).not.toMatch(/Gmail/)
      await screen.findByText(expectedBody)
      expect(view.container.textContent).not.toMatch(/Gmail/)
      expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
    }
  )

  it.each([
    ["gmail", "GMAIL_REPLY_TO_THREAD", "gmail", "Draft · Gmail reply"],
    ["gmail", "GMAIL_SEND_EMAIL", "gmail", "Draft · Gmail email"],
    ["outlook", "OUTLOOK_REPLY_EMAIL", "outlook", "Draft · Outlook reply"],
    ["outlook", "OUTLOOK_SEND_DRAFT", "outlook", "Draft · Outlook email"],
  ] as const)(
    "renders %s (%s) as an email card from the first frame with no generic fallback flash",
    async (toolkit, toolSlug, provider, expectedStatus) => {
      let resolveRow!: (value: {
        ok: ComposioActionProposalResponse
        err: undefined
      }) => void
      mocks.get.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRow = resolve
          })
      )
      const view = mount(envelope(toolkit, toolSlug))
      // First frame while the server row is still in flight: email card is
      // already rendered, Send is disabled, and the generic fallback never flashes.
      const firstFrameCard = view.container.querySelector(
        '[data-tool-approval-kind="email"]'
      )
      expect(firstFrameCard).not.toBeNull()
      expect(firstFrameCard).toHaveAttribute("data-email-provider", provider)
      expect(view.container.textContent).toContain(expectedStatus)
      expect(screen.getByText(/Loading the draft/)).toBeInTheDocument()
      expect(sendButton()).toBeDisabled()
      expect(screen.queryByText(/Confirmation required/)).toBeNull()
      expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()

      resolveRow({
        ok: outlook("pending", {
          provider,
          isReply: toolSlug.includes("REPLY"),
        }),
        err: undefined,
      })
      await screen.findByRole("heading", { name: "Plans" })
      expect(
        view.container.querySelector('[data-tool-approval-kind="email"]')
      ).toHaveAttribute("data-email-provider", provider)
      expect(sendButton()).toBeEnabled()
      expect(screen.queryByText(/Confirmation required/)).toBeNull()
    }
  )

  it("falls back to the generic card once the server resolves without a supported email presentation", async () => {
    mocks.get.mockResolvedValue({
      ok: { ...outlook("pending"), presentation: undefined },
      err: undefined,
    })
    const view = mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    // Starts on the typed email card while loading, then settles to generic
    // only after the server confirms no presentation is available.
    expect(
      view.container.querySelector('[data-tool-approval-kind="email"]')
    ).not.toBeNull()
    await screen.findByRole("button", { name: /^approve$/i })
    expect(
      view.container.querySelector('[data-tool-approval-kind="email"]')
    ).toBeNull()
  })

  it("still preloads a Slack send as a message", async () => {
    mocks.get.mockImplementation(() => new Promise(() => {}))
    const view = mount(envelope("slack", "SLACK_SEND_MESSAGE"))
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-tool-approval-kind="slack"]')
      ).not.toBeNull()
    )
  })
})

// Final review L1: a decision whose response was lost still focuses its
// own outcome once the refetch shows how it ended.
describe("focus after a lost decision response", () => {
  it.each([
    ["already settled", ["approved"]],
    ["still running, then settled", ["executing", "approved"]],
  ])(
    "focuses the outcome when the refetch finds it %s",
    async (_label, statuses) => {
      mocks.get.mockResolvedValueOnce({ ok: outlook(), err: undefined })
      for (const status of statuses)
        mocks.get.mockResolvedValueOnce({
          ok: {
            ...outlook(status as "approved"),
            result: { status_code: 202 },
          },
          err: undefined,
        })
      mocks.get.mockResolvedValue({
        ok: { ...outlook("approved"), result: { status_code: 202 } },
        err: undefined,
      })
      mocks.approve.mockResolvedValue({
        ok: undefined,
        err: new DittoHTTPError(0, "lost", { payload: { status: 0 } }),
      })
      mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
      await screen.findByRole("heading", { name: "Plans" })
      fireEvent.click(sendButton())
      flush()
      const outcome = await screen.findByText(
        /Outlook accepted this email/,
        undefined,
        {
          timeout: 4000,
        }
      )
      await waitFor(() =>
        expect(outcome.closest("[data-email-outcome]")).toBe(
          document.activeElement
        )
      )
    }
  )
})

describe("Gmail sent receipt (Composio)", () => {
  const gmailReply = (
    status: ComposioActionProposalResponse["status"] = "pending",
    presentation: Partial<
      NonNullable<ComposioActionProposalResponse["presentation"]>
    > = {},
    result?: unknown
  ): ComposioActionProposalResponse => ({
    ...outlook(status),
    toolkitSlug: "gmail",
    appName: "Gmail",
    toolSlug: "GMAIL_REPLY_TO_THREAD",
    actionName: "Reply to thread",
    result,
    presentation: {
      kind: "email_send",
      provider: "gmail",
      sender: "founder@gmail.com",
      to: ["sam@example.com"],
      subject: "",
      hasSubject: false,
      isReply: true,
      reply: "thread",
      body: "Thanks, sounds good.",
      bodyFormat: "text",
      editable: status === "pending",
      editableFields: status === "pending" ? ["to", "cc", "bcc", "body"] : [],
      ...presentation,
    },
  })

  it("fires a system notification and renders chat status on confirmed Gmail reply send", async () => {
    mocks.get.mockResolvedValue({ ok: gmailReply(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: gmailReply("approved", {}, { data: { id: "gmail-reply-1" } }),
      err: undefined,
    })

    const view = mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    await screen.findByText("Reply in the same conversation")
    fireEvent.click(sendButton())
    flush()

    await screen.findByText("Sent from founder@gmail.com")
    // A sent card starts collapsed; its receipt is one tap away.
    fireEvent.click(
      await screen.findByRole("button", { name: /show details/i })
    )
    flush()
    expect(screen.getByText("Gmail reply")).toBeInTheDocument()
    expect(screen.getByText("To sam@example.com")).toBeInTheDocument()
    expect(
      view.container.querySelector('[data-email-sent-receipt="true"]')
    ).not.toBeNull()
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith("Gmail reply sent", {
      id: `gmail-sent:u1:composio:${ID}`,
      kind: "system",
      description: "To sam@example.com · from founder@gmail.com",
      retention: "history",
    })
  })

  it("fires once when an executing Gmail reply later settles as confirmed", async () => {
    mocks.get
      .mockResolvedValueOnce({ ok: gmailReply(), err: undefined })
      .mockResolvedValue({
        ok: gmailReply("approved", {}, { id: "gmail-reply-polled" }),
        err: undefined,
      })
    mocks.approve.mockResolvedValue({
      ok: gmailReply("executing"),
      err: undefined,
    })

    mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    await screen.findByText("Reply in the same conversation")
    fireEvent.click(sendButton())
    flush()
    expect(toast.success).not.toHaveBeenCalled()

    await screen.findByText("Sent from founder@gmail.com", undefined, {
      timeout: 4000,
    })
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith("Gmail reply sent", {
      id: `gmail-sent:u1:composio:${ID}`,
      kind: "system",
      description: "To sam@example.com · from founder@gmail.com",
      retention: "history",
    })
  })

  it("does not fire on Don't send", async () => {
    mocks.get.mockResolvedValue({ ok: gmailReply(), err: undefined })
    mocks.deny.mockResolvedValue({
      ok: gmailReply("denied"),
      err: undefined,
    })

    const view = mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    await screen.findByText("Reply in the same conversation")
    fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
    flush()

    await screen.findByText("Not sent. Nothing went to Gmail.")
    expect(
      view.container.querySelector('[data-email-sent-receipt="true"]')
    ).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not fire on failure or unconfirmed Gmail send", async () => {
    mocks.get.mockResolvedValue({ ok: gmailReply(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: gmailReply("failed"),
      err: undefined,
    })

    const first = mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    await screen.findByText("Reply in the same conversation")
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/Ditto couldn't confirm this email was sent/)
    expect(
      first.container.querySelector('[data-email-sent-receipt="true"]')
    ).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
    first.unmount()

    mocks.get.mockResolvedValue({ ok: gmailReply(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: gmailReply("approved", {}, {}),
      err: undefined,
    })
    const second = mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    await screen.findByText("Reply in the same conversation")
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/Gmail didn't confirm this email was sent/)
    expect(
      second.container.querySelector('[data-email-sent-receipt="true"]')
    ).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not fire on Outlook acceptance or historical already-approved Gmail reply", async () => {
    mocks.get.mockResolvedValue({ ok: outlook(), err: undefined })
    mocks.approve.mockResolvedValue({
      ok: { ...outlook("approved"), result: { status_code: 202 } },
      err: undefined,
    })
    const first = mount(envelope("outlook", "OUTLOOK_SEND_EMAIL"))
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/Outlook accepted this email/)
    expect(toast.success).not.toHaveBeenCalled()
    first.unmount()

    mocks.get.mockResolvedValue({
      ok: gmailReply("approved", {}, { id: "historical-1" }),
      err: undefined,
    })
    const second = mount(envelope("gmail", "GMAIL_REPLY_TO_THREAD"))
    await screen.findByText("Sent from founder@gmail.com")
    expect(
      second.container.querySelector('[data-email-sent-receipt="true"]')
    ).not.toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each([
    ["outlook", "OUTLOOK_SEND_EMAIL", outlook],
    ["slack", "SLACK_SEND_MESSAGE", slack],
  ] as const)(
    "says only what is true when %s was closed without sending",
    async (toolkit, tool, answer) => {
      mocks.get.mockResolvedValue({
        ok: { ...answer("failed"), noteCode: "tool_approval_action_gone" },
        err: undefined,
      })
      const view = mount(envelope(toolkit, tool))
      await screen.findByText(/no longer available/)
      expect(screen.getByText("Closed")).toBeInTheDocument()
      expect(screen.getByText("Closed. Nothing was run.")).toBeInTheDocument()
      expect(view.container.textContent).not.toMatch(
        /confirm|Check (your|Slack)/
      )
    }
  )

  it.each([
    ["outlook", "OUTLOOK_SEND_EMAIL", outlook],
    ["slack", "SLACK_SEND_MESSAGE", slack],
  ] as const)(
    "sends nothing from %s while the current message is not on the screen",
    async (toolkit, tool, answer) => {
      const changed = {
        ...answer(),
        noteCode: "tool_approval_tool_changed",
        note: "server",
      }
      mocks.get.mockResolvedValueOnce({ ok: changed, err: undefined })
      mocks.get.mockResolvedValue({
        ok: { ...changed, shownMark: "mark-2" },
        err: undefined,
      })
      mount(envelope(toolkit, tool))
      await screen.findByText(/This tool has changed/)
      expect(sendButton()).toBeDisabled()
      const field = screen.getAllByRole("textbox").at(-1)!
      fireEvent.keyDown(field, { key: "Enter", metaKey: true })
      fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
      expect(mocks.approve).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: "Reload" }))
      await waitFor(() => expect(sendButton()).toBeEnabled())
    }
  )
})

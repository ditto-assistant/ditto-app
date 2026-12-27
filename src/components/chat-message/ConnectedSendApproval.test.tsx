import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SendPresentationSchema } from "@/api/sendPresentation"
import type { ToolApproval } from "@/api/chatToolApprovals"
import {
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { clearAllGenUIDrafts, genUIDraftFor } from "@/lib/genUIDrafts"
import { toast } from "@/lib/toast"
import { DittoHTTPError } from "@/types/errors"
import { resetGmailSentReceiptsForTest } from "./gmailSentReceipt"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"

// Held WhatsApp, Slack and Gmail sends drawn as the message or email they
// are, and edited in place (DITTO-2469). Production components; only the
// network is replaced.

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  contacts: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | undefined,
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: api.get }
})
vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: api.approve,
    rejectToolApproval: api.reject,
  }
})
vi.mock("@/api/approvalContacts", () => ({
  searchApprovalContacts: api.contacts,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

const INTERNALS = {
  connection_id: "3f0c8c2e-1111-4000-8000-000000000001",
  account_binding: "ab".repeat(32),
  session_id: "wa:12025550101@s.whatsapp.net",
  operation_id: "4f7c0d4e-0000-4000-8000-000000000001",
}

function envelope(toolName: string): ToolApprovalProposal {
  return parseToolApprovalProposal({
    kind: "tool_approval_proposal",
    approvalId: "approval-1",
    spec: { approvalId: "approval-1", toolName, expiresAt: future() },
  }) as ToolApprovalProposal
}

function chatRow(
  provider: string,
  toolName: string,
  presentation: Partial<NonNullable<ToolApproval["presentation"]>> = {},
  extra: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "approval-1",
    status: "pending",
    toolName,
    toolTitle: "Send message",
    summary: "",
    arguments: { ...INTERNALS, text: "Running late, there in 10" },
    expiresAt: future(),
    presentation: {
      kind: "connected_send",
      provider,
      recipient: "Ana Ruiz",
      text: "Running late, there in 10",
      editable: true,
      editableFields: ["text"],
      maxLength: 4000,
      ...presentation,
    },
    ...extra,
  }
}

function emailRow(
  presentation: Partial<NonNullable<ToolApproval["presentation"]>> = {},
  extra: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "approval-1",
    status: "pending",
    toolName: "gmail_send",
    toolTitle: "Send an email via Gmail",
    summary: "",
    arguments: { to: "sam@example.com", subject: "Plans", body: "See you" },
    expiresAt: future(),
    presentation: {
      kind: "email_send",
      provider: "gmail",
      sender: "founder@gmail.com",
      to: ["sam@example.com"],
      subject: "Plans",
      body: "See you Thursday.",
      bodyFormat: "text",
      hasSubject: true,
      editable: true,
      editableFields: ["to", "cc", "bcc", "subject", "body"],
      maxLength: 100000,
      ...presentation,
    },
    ...extra,
  }
}

function renderCard(toolName: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>suspense fallback</p>}>
        <ToolApprovalCard proposal={envelope(toolName)} />
      </Loading>
    </QueryClientProvider>
  ))
}

const sendButton = () => screen.getByRole("button", { name: /^send$/i })
const ok = (value: ToolApproval) => ({ ok: value, err: undefined })

beforeEach(() => {
  api.user = () => ({ uid: "user-1" })
  api.contacts.mockResolvedValue({
    ok: { status: "ok", contacts: [] },
    err: undefined,
  })
  resetNotificationsForTest()
  setNotificationScope("user-1")
  resetGmailSentReceiptsForTest()
  clearHydratedChatCardStates()
  clearAllGenUIDrafts()
  sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
  resetGmailSentReceiptsForTest()
  resetNotificationsForTest()
  clearHydratedChatCardStates()
  clearAllGenUIDrafts()
  sessionStorage.clear()
})

describe("a held WhatsApp or Slack message", () => {
  it("shows access only while the exact verified page link is in the pending message", async () => {
    const url = "https://share.heyditto.ai/s/EXAMPLE"
    api.get.mockResolvedValue(
      chatRow("googlemessages", "google_messages_send_message", {
        unlistedPageUrl: url,
        text: "Have a look (" + url + ").",
      })
    )
    renderCard("google_messages_send_message")
    const link = await screen.findByRole("link", { name: "Preview page" })
    expect(link.getAttribute("href")).toBe(url)
    expect(screen.getByText(/Anyone with the link/)).toBeTruthy()
    fireEvent.input(screen.getByRole("textbox"), {
      target: { value: url + "other" },
    })
    flush()
    expect(screen.queryByRole("link", { name: "Preview page" })).toBeNull()
    expect(screen.queryByText(/Anyone with the link/)).toBeNull()
  })

  it("keeps the audience warning and disables sending when a preview URL is invalid", async () => {
    const row = chatRow("googlemessages", "google_messages_send_message", {
      unlistedPageUrl: "http://example.invalid",
      text: "See http://example.invalid",
    })
    row.presentation = SendPresentationSchema.parse(row.presentation)
    api.get.mockResolvedValue(row)
    renderCard("google_messages_send_message")
    expect(
      await screen.findByText(/The link could not be verified/)
    ).toBeTruthy()
    expect(screen.queryByRole("link", { name: "Preview page" })).toBeNull()
    expect(sendButton().hasAttribute("disabled")).toBe(true)
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.getByText(/ask for a new draft/)).toBeTruthy()
    const discard = screen.getByRole("button", { name: "Don't send" })
    expect(discard.hasAttribute("disabled")).toBe(false)
  })

  it("renders a held Google Messages send as an editable message card", async () => {
    api.get.mockResolvedValue(
      chatRow("googlemessages", "google_messages_send_message")
    )
    api.approve.mockResolvedValue(
      ok(
        chatRow(
          "googlemessages",
          "google_messages_send_message",
          { editable: false, text: "See you at 7!" },
          {
            status: "applied",
            result: { status: "succeeded", is_from_self: true },
          }
        )
      )
    )

    const view = renderCard("google_messages_send_message")
    expect(
      await screen.findByRole("heading", { name: "Ana Ruiz" })
    ).toBeTruthy()
    expect(
      view.container.querySelector('[data-tool-approval-kind="googlemessages"]')
    ).not.toBeNull()
    expect(screen.getByText(/Draft · Google Messages message/)).toBeTruthy()
    const input = screen.getByRole("textbox") as HTMLTextAreaElement
    expect(input.value).toBe("Running late, there in 10")

    fireEvent.input(input, { target: { value: "See you at 7!" } })
    flush()
    fireEvent.click(sendButton())
    flush()

    await screen.findByText("Sent to Ana Ruiz")
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.approve).toHaveBeenCalledWith("approval-1", {
      always: false,
      edits: { text: "See you at 7!" },
      expectedSender: undefined,
    })
  })

  it("names a Google Messages self-chat as Message yourself instead of Saved Messages", async () => {
    api.get.mockResolvedValue(
      chatRow("googlemessages", "google_messages_send_message", {
        recipient: "",
        recipientIsSelf: true,
      })
    )
    renderCard("google_messages_send_message")
    expect(
      await screen.findByRole("heading", { name: "Message yourself" })
    ).toBeTruthy()
    expect(screen.queryByText("Saved Messages")).toBeNull()
  })

  it("reads as the message, with no routing ids, and sends the edit once", async () => {
    api.get.mockResolvedValue(chatRow("whatsapp", "whatsapp_send_message"))
    api.approve.mockResolvedValue(
      ok(
        chatRow(
          "whatsapp",
          "whatsapp_send_message",
          { editable: false, text: "Ten minutes late" },
          {
            status: "applied",
            result: { status: "succeeded", is_from_self: true },
          }
        )
      )
    )
    const view = renderCard("whatsapp_send_message")
    await screen.findByRole("heading", { name: "Ana Ruiz" })
    const card = view.container.querySelector(
      '[data-tool-approval-kind="whatsapp"]'
    ) as HTMLElement
    expect(card).not.toBeNull()
    for (const internal of [
      "3f0c8c2e",
      "abab",
      "s.whatsapp.net",
      "4f7c0d4e",
      "Approval required",
      "Review exact arguments",
    ])
      expect(card.textContent).not.toContain(internal)
    expect(screen.getByText("Draft · WhatsApp message")).toBeInTheDocument()
    fireEvent.input(screen.getByRole("textbox", { name: /message to send/i }), {
      target: { value: "Ten minutes late" },
    })
    flush()
    const send = sendButton()
    fireEvent.click(send)
    fireEvent.click(send)
    flush()
    await screen.findByText("Sent to Ana Ruiz")
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.approve).toHaveBeenCalledWith("approval-1", {
      always: false,
      edits: { text: "Ten minutes late" },
      expectedSender: undefined,
    })
  })

  it("names a WhatsApp chat with yourself", async () => {
    api.get.mockResolvedValue(
      chatRow("whatsapp", "whatsapp_send_message", {
        recipient: "",
        recipientIsSelf: true,
      })
    )
    renderCard("whatsapp_send_message")
    await screen.findByRole("heading", { name: "Message yourself" })
    expect(sendButton()).toBeEnabled()
  })

  it("holds a Slack message to Slack's byte limit, not only its characters", async () => {
    api.get.mockResolvedValue(
      chatRow("slack", "slack_personal_send_message", {
        recipient: "",
        recipientIsSelf: true,
        maxBytes: 4000,
      })
    )
    renderCard("slack_personal_send_message")
    await screen.findByRole("heading", {
      name: "Your direct message to yourself",
    })
    fireEvent.input(screen.getByRole("textbox", { name: /message to send/i }), {
      target: { value: "😀".repeat(1001) },
    })
    flush()
    expect(
      screen.getByText("Too long for Slack. Shorten it to send.")
    ).toBeVisible()
    expect(sendButton()).toBeDisabled()
    expect(screen.getByText("4004 / 4000 bytes")).toBeInTheDocument()
  })

  it("never claims an unconfirmed Slack send arrived", async () => {
    api.get.mockResolvedValue(
      chatRow(
        "slack",
        "slack_personal_send_message",
        { editable: false },
        { status: "applied", result: { status: "uncertain" } }
      )
    )
    renderCard("slack_personal_send_message")
    await screen.findByText(
      "Slack didn't confirm delivery. Check the chat before sending again."
    )
  })
})

describe("a held Gmail email", () => {
  const field = (name: RegExp) => screen.getByRole("combobox", { name })

  it("shows who it is from and to, the subject and the body, without raw arguments", async () => {
    api.get.mockResolvedValue(emailRow())
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    expect(screen.getByText("founder@gmail.com")).toBeInTheDocument()
    expect(screen.getByText("sam@example.com")).toBeInTheDocument()
    expect(screen.getByLabelText("Subject")).toHaveValue("Plans")
    expect(screen.getByLabelText("Email message")).toHaveValue(
      "See you Thursday."
    )
    expect(view.container.textContent).not.toContain("Review exact arguments")
    expect(view.container.textContent).not.toContain("Confirmation required")
    expect(screen.getByText("Draft · Gmail email")).toBeInTheDocument()
  })

  it("sends only what changed, pinned to the sender it showed", async () => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    // Typed addresses become chips on Enter or a comma; a removed chip goes.
    fireEvent.input(field(/add to to/i), {
      target: { value: "ana@example.com" },
    })
    flush()
    fireEvent.keyDown(field(/add to to/i), { key: "Enter" })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove sam@example.com" })
    )
    flush()
    fireEvent.input(field(/add to bcc/i), {
      target: { value: "me@example.com," },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Plans for Thursday" },
    })
    flush()
    expect(screen.getByRole("button", { name: "Undo changes" })).toBeVisible()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent from founder@gmail.com")
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.approve).toHaveBeenCalledWith("approval-1", {
      always: false,
      edits: {
        to: ["ana@example.com"],
        bcc: ["me@example.com"],
        subject: "Plans for Thursday",
      },
      expectedSender: "founder@gmail.com",
    })
  })

  it("sends an untouched email as drafted, still pinned to its sender", async () => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent from founder@gmail.com")
    expect(api.approve).toHaveBeenCalledWith("approval-1", {
      always: false,
      edits: {},
      expectedSender: "founder@gmail.com",
    })
  })

  it("keeps a typed address that isn't one, and refuses injected header lines", async () => {
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to to/i), { target: { value: "Ana Ruiz" } })
    flush()
    fireEvent.keyDown(field(/add to to/i), { key: "Enter" })
    flush()
    expect(field(/add to to/i)).toHaveValue("Ana Ruiz")
    expect(screen.getByText(/isn't an email address/)).toBeVisible()
    fireEvent.input(field(/add to cc/i), {
      target: { value: "x@example.com\nBcc: y@evil.io" },
    })
    flush()
    expect(screen.queryByText("y@evil.io")).toBeNull()
    expect(screen.queryByRole("button", { name: /Remove .*evil/ })).toBeNull()
  })

  it("needs a recipient before it can send", async () => {
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(
      screen.getByRole("button", { name: "Remove sam@example.com" })
    )
    flush()
    expect(screen.getByText("Add someone to send this to.")).toBeVisible()
    expect(sendButton()).toBeDisabled()
  })

  it("adds a suggested contact by keyboard, as its exact address", async () => {
    api.get.mockResolvedValue(emailRow())
    api.contacts.mockResolvedValue({
      ok: {
        status: "ok",
        contacts: [
          { name: "Ana Ruiz", email: "ana.ruiz@example.com" },
          { name: "Ana Bo", email: "ana.bo@example.com" },
        ],
      },
      err: undefined,
    })
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "ana" } })
    flush()
    const list = await screen.findByRole("listbox", {
      name: "Suggestions for Cc",
    })
    await screen.findByText("ana.bo@example.com")
    expect(api.contacts).toHaveBeenCalledWith(
      { source: "tool", id: "approval-1" },
      "ana",
      expect.anything()
    )
    fireEvent.keyDown(field(/add to cc/i), { key: "ArrowDown" })
    flush()
    expect(field(/add to cc/i)).toHaveAttribute(
      "aria-activedescendant",
      within(list).getAllByRole("option")[1].id
    )
    fireEvent.keyDown(field(/add to cc/i), { key: "Enter" })
    flush()
    expect(
      screen.getByRole("button", { name: "Remove ana.bo@example.com" })
    ).toBeInTheDocument()
    expect(screen.getByText("Ana Bo")).toBeInTheDocument()
  })

  it("drops a slower, older suggestion answer", async () => {
    api.get.mockResolvedValue(emailRow())
    let first!: (value: unknown) => void
    api.contacts
      .mockImplementationOnce(() => new Promise((resolve) => (first = resolve)))
      .mockResolvedValueOnce({
        ok: {
          status: "ok",
          contacts: [{ name: "Bo", email: "bo@example.com" }],
        },
        err: undefined,
      })
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "an" } })
    flush()
    await waitFor(() => expect(api.contacts).toHaveBeenCalledTimes(1))
    fireEvent.input(field(/add to cc/i), { target: { value: "bo" } })
    flush()
    await waitFor(() => expect(api.contacts).toHaveBeenCalledTimes(2))
    await screen.findByText("bo@example.com")
    // The older request was aborted, and answering late changes nothing.
    expect(api.contacts.mock.calls[0][2].aborted).toBe(true)
    first({
      ok: { status: "ok", contacts: [{ name: "An", email: "an@example.com" }] },
      err: undefined,
    })
    await Promise.resolve()
    flush()
    expect(screen.queryByText("an@example.com")).toBeNull()
    expect(screen.getByText("bo@example.com")).toBeInTheDocument()
  })

  it.each([
    [
      { ok: { status: "not_connected", contacts: [] }, err: undefined },
      "Contact suggestions aren't set up for this account. Type the address.",
    ],
    [
      { ok: undefined, err: new DittoHTTPError(502, "bad gateway") },
      "Suggestions aren't loading. Type the address.",
    ],
  ])(
    "still takes a typed address when suggestions can't help",
    async (answer, notice) => {
      api.get.mockResolvedValue(emailRow())
      api.contacts.mockResolvedValue(answer)
      renderCard("gmail_send")
      await screen.findByRole("heading", { name: "Plans" })
      fireEvent.input(field(/add to cc/i), { target: { value: "ana" } })
      flush()
      await screen.findByText(notice)
      fireEvent.input(field(/add to cc/i), {
        target: { value: "ana@example.com" },
      })
      flush()
      fireEvent.keyDown(field(/add to cc/i), { key: "Enter" })
      flush()
      expect(
        screen.getByRole("button", { name: "Remove ana@example.com" })
      ).toBeInTheDocument()
    }
  )

  it("is read-only, and says why, when its sender can't be confirmed", async () => {
    api.get.mockResolvedValue(
      emailRow({ sender: "", editable: false, editableFields: [] })
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    expect(screen.getByText("Account not confirmed")).toBeInTheDocument()
    expect(
      screen.getByText(/couldn't confirm which account this sends from/)
    ).toBeVisible()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByLabelText("Subject")).toBeNull()
    // Not editable is not a shortcut around the sender safeguard.
    expect(sendButton()).toBeDisabled()
    expect(screen.getByRole("button", { name: "Check again" })).toBeVisible()
  })

  it("keeps the person's changes across a remount, for this account only", async () => {
    api.get.mockResolvedValue(emailRow())
    const first = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Mine" },
    })
    flush()
    expect(genUIDraftFor("tool-approval:user-1:approval-1")?.fields).toEqual({
      subject: ["Mine"],
    })
    first.unmount()
    renderCard("gmail_send")
    await waitFor(() =>
      expect(screen.getByLabelText("Subject")).toHaveValue("Mine")
    )
    cleanup()
    api.user = () => ({ uid: "user-2" })
    renderCard("gmail_send")
    await waitFor(() =>
      expect(screen.getByLabelText("Subject")).toHaveValue("Plans")
    )
  })

  it("explains a refused sender and keeps the changes", async () => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(409, "sender changed", {
        payload: { status: 409, code: "approval_edit_sender_changed" },
      }),
    })
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Mine" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(
      "The account this email sends from changed, so nothing was sent. Ask Ditto for a new draft."
    )
    expect(screen.getByLabelText("Subject")).toHaveValue("Mine")
  })

  it("edits a formatted body in place and sends the formatted result", async () => {
    const html = "<p>Hi <strong>Sam</strong>,</p><ul><li>One</li></ul>"
    api.get.mockResolvedValue(emailRow({ bodyFormat: "html", body: html }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    const body = screen.getByRole("textbox", { name: "Email message" })
    expect(body).toHaveAttribute("contenteditable", "true")
    expect(body.querySelector("strong")?.textContent).toBe("Sam")
    body.querySelector("li")!.textContent = "One, edited"
    fireEvent.input(body)
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent from founder@gmail.com")
    const edits = api.approve.mock.calls[0][1].edits
    expect(edits.body).toBe(
      "<p>Hi <strong>Sam</strong>,</p><ul><li>One, edited</li></ul>"
    )
    expect(Object.keys(edits)).toEqual(["body"])
  })

  it("shows a body it can't edit losslessly read-only, and never sends it", async () => {
    const html = '<p>Logo</p><img src="https://tracker.example/x.png">'
    api.get.mockResolvedValue(emailRow({ bodyFormat: "html", body: html }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    expect(
      screen.getByText(/images or formatting that can't be edited here/)
    ).toBeVisible()
    expect(view.container.querySelector("img")).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Email message" })).toBeNull()
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "New" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent from founder@gmail.com")
    expect(api.approve.mock.calls[0][1].edits).toEqual({ subject: "New" })
  })

  it("never calls an email sent without Gmail's receipt", async () => {
    api.get.mockResolvedValue(
      emailRow({ editable: false }, { status: "applied", result: {} })
    )
    renderCard("gmail_send")
    await screen.findByText(
      "Gmail didn't confirm this email was sent. Check your Sent folder before sending it again."
    )
  })
})

describe("recipients the person is still typing", () => {
  const field = (name: RegExp) => screen.getByRole("combobox", { name })
  const sendReady = async () => {
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
  }

  it("never adds the previous name's contact when Enter beats the new answer", async () => {
    api.get.mockResolvedValue(emailRow())
    api.contacts
      .mockResolvedValueOnce({
        ok: {
          status: "ok",
          contacts: [{ name: "Alex Kim", email: "alex@example.com" }],
        },
        err: undefined,
      })
      .mockImplementation(() => new Promise(() => {}))
    await sendReady()
    fireEvent.input(field(/add to cc/i), { target: { value: "alex" } })
    flush()
    await screen.findByText("alex@example.com")
    fireEvent.input(field(/add to cc/i), { target: { value: "bob" } })
    flush()
    // The old list is gone at once, before Bob's answer.
    expect(screen.queryByText("alex@example.com")).toBeNull()
    fireEvent.keyDown(field(/add to cc/i), { key: "Enter" })
    flush()
    expect(
      screen.queryByRole("button", { name: "Remove alex@example.com" })
    ).toBeNull()
    expect(field(/add to cc/i)).toHaveValue("bob")
  })

  it("sends a valid address typed without Enter", async () => {
    api.get.mockResolvedValue(emailRow())
    await sendReady()
    fireEvent.input(field(/add to cc/i), {
      target: { value: "cc@example.com" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent from founder@gmail.com")
    expect(api.approve.mock.calls[0][1].edits).toEqual({
      cc: ["cc@example.com"],
    })
  })

  it("won't send while a typed name is unresolved", async () => {
    api.get.mockResolvedValue(emailRow())
    await sendReady()
    fireEvent.input(field(/add to cc/i), { target: { value: "Ana Ruiz" } })
    flush()
    expect(sendButton()).toBeDisabled()
    expect(
      screen.getByText(
        "Finish or remove the recipient you started typing, then send."
      )
    ).toBeVisible()
    fireEvent.click(sendButton())
    flush()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("does not reopen suggestions that answer after the field is left", async () => {
    api.get.mockResolvedValue(emailRow())
    let answer!: (value: unknown) => void
    api.contacts.mockImplementation(
      () => new Promise((resolve) => (answer = resolve))
    )
    await sendReady()
    fireEvent.focus(field(/add to cc/i))
    fireEvent.input(field(/add to cc/i), { target: { value: "ana" } })
    flush()
    await waitFor(() => expect(api.contacts).toHaveBeenCalled())
    fireEvent.blur(field(/add to cc/i))
    flush()
    answer({
      ok: {
        status: "ok",
        contacts: [{ name: "Ana", email: "ana@example.com" }],
      },
      err: undefined,
    })
    await Promise.resolve()
    flush()
    expect(screen.queryByText("ana@example.com")).toBeNull()
    expect(field(/add to cc/i)).toHaveAttribute("aria-expanded", "false")
  })

  it("keeps typed recipient text through a remount", async () => {
    api.get.mockResolvedValue(emailRow())
    const first = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to bcc/i), { target: { value: "half@exa" } })
    flush()
    first.unmount()
    renderCard("gmail_send")
    await waitFor(() => expect(field(/add to bcc/i)).toHaveValue("half@exa"))
  })

  it("allows a subject-only email, and Cc alone where the app takes it", async () => {
    api.get.mockResolvedValue(emailRow({ toRequired: false }))
    await sendReady()
    fireEvent.input(screen.getByLabelText("Email message"), {
      target: { value: "" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove sam@example.com" })
    )
    flush()
    fireEvent.input(field(/add to cc/i), { target: { value: "c@example.com" } })
    flush()
    expect(sendButton()).toBeEnabled()
  })

  it("needs a To where the app does", async () => {
    api.get.mockResolvedValue(emailRow({ toRequired: true }))
    await sendReady()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove sam@example.com" })
    )
    flush()
    fireEvent.input(field(/add to cc/i), { target: { value: "c@example.com" } })
    flush()
    expect(
      screen.getByText("Gmail needs someone in To to send this.")
    ).toBeVisible()
    expect(sendButton()).toBeDisabled()
  })

  it("holds 50 recipients across To, Cc and Bcc", async () => {
    const to = Array.from({ length: 50 }, (_, i) => `p${i}@example.com`)
    api.get.mockResolvedValue(emailRow({ to }))
    await sendReady()
    fireEvent.input(field(/add to cc/i), {
      target: { value: "one@example.com" },
    })
    flush()
    fireEvent.keyDown(field(/add to cc/i), { key: "Enter" })
    flush()
    expect(
      screen.getByText("An email can have up to 50 recipients.")
    ).toBeVisible()
  })
})

describe("what an email says it is from", () => {
  it("shows a send-as address with the account it goes through, and a signature hint", async () => {
    api.get.mockResolvedValue(
      emailRow({ from: "team@example.com", signature: true })
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    expect(screen.getByText("team@example.com")).toBeInTheDocument()
    expect(
      screen.getByText("Sent as this address, through founder@gmail.com")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Gmail may add your saved signature when this is sent.")
    ).toBeVisible()
  })
})

describe("HTML a card can't edit losslessly", () => {
  it.each([
    [
      "a head style sheet",
      "<html><head><style>p{color:red}</style></head><body><p>Hi</p></body></html>",
    ],
    [
      "remote and positioning styles",
      '<p style="background:url(https://t.example/p.gif);position:fixed;z-index:9">Hi</p>',
    ],
  ])("keeps %s read-only and sends the original", async (_label, body) => {
    api.get.mockResolvedValue(emailRow({ bodyFormat: "html", body }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    expect(screen.queryByRole("textbox", { name: "Email message" })).toBeNull()
    const preview = view.container.querySelector("[data-email-body]")!
    expect(preview.innerHTML).not.toMatch(/url\(|position|z-index|<style/)
    expect(preview.textContent).toContain("Hi")
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent from founder@gmail.com")
    expect(api.approve.mock.calls[0][1].edits).toEqual({})
  })

  it("still edits an ordinary inline-styled body in place", async () => {
    api.get.mockResolvedValue(
      emailRow({
        bodyFormat: "html",
        body: '<p style="color: rgb(34, 68, 85);">Hi <b>Sam</b></p>',
      })
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    expect(
      screen.getByRole("textbox", { name: "Email message" })
    ).toHaveAttribute("contenteditable", "true")
  })
})

// Native QA R1.1: in a real browser, filling the field and pressing Enter
// can run in one task, before Solid has committed the cleared list. These
// tests deliberately do not flush between the change and the choice.
describe("a choice made right after the query changed", () => {
  const field = () => screen.getByRole("combobox", { name: /add to cc/i })
  const anaAnswer = {
    ok: {
      status: "ok",
      contacts: [
        { name: "Ana Ruiz", email: "ana.ruiz@example.com" },
        { name: "Ana Okafor", email: "ana.okafor@example.org" },
      ],
    },
    err: undefined,
  }
  const showAna = async () => {
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(), { target: { value: "ana" } })
    flush()
    await screen.findByText("ana.ruiz@example.com")
  }

  it("Enter never adds the previous query's contact", async () => {
    api.contacts
      .mockResolvedValueOnce(anaAnswer)
      .mockImplementation(() => new Promise(() => {}))
    await showAna()
    fireEvent.input(field(), { target: { value: "bo l" } })
    fireEvent.keyDown(field(), { key: "Enter" })
    flush()
    expect(screen.queryByRole("button", { name: /Remove ana\./ })).toBeNull()
    expect(field()).toHaveValue("bo l")
    expect(sendButton()).toBeDisabled()
  })

  it("Enter reads the field itself, even before its input event is handled", async () => {
    api.contacts
      .mockResolvedValueOnce(anaAnswer)
      .mockImplementation(() => new Promise(() => {}))
    await showAna()
    // The value changes with no input event yet (an IME, autofill, a
    // handler that has not run): the list still answers "ana".
    ;(field() as HTMLInputElement).value = "bo l"
    fireEvent.keyDown(field(), { key: "Enter" })
    flush()
    expect(screen.queryByRole("button", { name: /Remove ana\./ })).toBeNull()
  })

  it("a pointer on a row left from the old query adds nothing", async () => {
    api.contacts
      .mockResolvedValueOnce(anaAnswer)
      .mockImplementation(() => new Promise(() => {}))
    await showAna()
    const stale = screen
      .getByText("ana.ruiz@example.com")
      .closest("[role=option]") as HTMLElement
    fireEvent.input(field(), { target: { value: "bo l" } })
    fireEvent.pointerDown(stale)
    flush()
    expect(screen.queryByRole("button", { name: /Remove ana\./ })).toBeNull()
  })

  it("an old answer that lands while the new search is out is not chosen", async () => {
    let first!: (value: unknown) => void
    api.contacts
      .mockImplementationOnce(() => new Promise((resolve) => (first = resolve)))
      .mockImplementation(() => new Promise(() => {}))
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(), { target: { value: "ana" } })
    flush()
    await waitFor(() => expect(api.contacts).toHaveBeenCalledTimes(1))
    fireEvent.input(field(), { target: { value: "bo l" } })
    flush()
    await waitFor(() => expect(api.contacts).toHaveBeenCalledTimes(2))
    first(anaAnswer)
    await Promise.resolve()
    fireEvent.keyDown(field(), { key: "Enter" })
    flush()
    expect(screen.queryByText("ana.ruiz@example.com")).toBeNull()
    expect(screen.queryByRole("button", { name: /Remove ana\./ })).toBeNull()
  })

  it("still adds the current query's contact by Enter", async () => {
    api.contacts.mockResolvedValue(anaAnswer)
    await showAna()
    fireEvent.keyDown(field(), { key: "Enter" })
    flush()
    expect(
      screen.getByRole("button", { name: "Remove ana.ruiz@example.com" })
    ).toBeInTheDocument()
  })
})

// Native QA R1.3: while Sending, the card shows the email being sent.
describe("an email being sent", () => {
  it("keeps the submitted edits on screen until the outcome", async () => {
    api.get.mockResolvedValue(emailRow())
    let finish!: (value: unknown) => void
    api.approve.mockImplementation(
      () => new Promise((resolve) => (finish = resolve))
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Updated Thursday plan" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Email message"), {
      target: { value: "Edited body." },
    })
    flush()
    fireEvent.input(screen.getByRole("combobox", { name: /add to cc/i }), {
      target: { value: "cc@example.com" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sending…", { selector: "[data-email-status]" })
    expect(
      screen.getByRole("heading", { name: "Updated Thursday plan" })
    ).toBeVisible()
    expect(screen.getByText("Edited body.")).toBeVisible()
    expect(screen.getByText("cc@example.com")).toBeVisible()
    expect(screen.queryByText("See you Thursday.")).toBeNull()
    finish(
      ok(
        emailRow(
          {
            editable: false,
            subject: "Updated Thursday plan",
            body: "Edited body.",
            cc: ["cc@example.com"],
          },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    await screen.findByText("Sent from founder@gmail.com")
    expect(
      screen.getByRole("heading", { name: "Updated Thursday plan" })
    ).toBeVisible()
  })
})

// Native QA R2.1: pasting replaces the selection, and a pasted name is a
// search, not a list of invalid addresses.
describe("pasting into a recipient field", () => {
  const field = () =>
    screen.getByRole("combobox", { name: /add to cc/i }) as HTMLInputElement
  const paste = (el: HTMLInputElement, text: string) =>
    fireEvent.paste(el, { clipboardData: { getData: () => text } })
  const ready = async () => {
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(), { target: { value: "ana" } })
    flush()
    field().setSelectionRange(0, 3)
  }

  it("leaves a pasted name to the browser and its search", async () => {
    await ready()
    const notPrevented = paste(field(), "Bo Lindqvist")
    flush()
    expect(notPrevented).toBe(true)
    expect(screen.queryByText(/isn't an email address/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Remove .*(ana|bo)/i })
    ).toBeNull()
  })

  it("replaces the selected text with a pasted address list", async () => {
    await ready()
    const notPrevented = paste(field(), "a@example.com, b@example.com")
    flush()
    expect(notPrevented).toBe(false)
    expect(
      screen.getByRole("button", { name: "Remove a@example.com" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Remove b@example.com" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Remove anaa@/ })).toBeNull()
    expect(field()).toHaveValue("")
  })

  it("still refuses a pasted header line", async () => {
    await ready()
    paste(field(), "x@example.com\r\nBcc: y@evil.example")
    flush()
    expect(screen.queryByRole("button", { name: /evil/ })).toBeNull()
    expect(screen.getByText(/isn't an email address/)).toBeVisible()
    expect(sendButton()).toBeDisabled()
  })
})

// Visual review UI1.3: a refusal that needs a new draft turns Send off;
// a network failure stays retryable.
describe("after a refused send", () => {
  const refuse = (status: number, code?: string) => ({
    ok: undefined,
    err: new DittoHTTPError(status, "refused", {
      payload: code ? { status, code } : { status },
    }),
  })

  it("turns Send off when the sender changed, keeping the draft and Don't send", async () => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue(refuse(409, "approval_edit_sender_changed"))
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Mine" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/account this email sends from changed/)
    expect(sendButton()).toBeDisabled()
    expect(screen.getByRole("button", { name: /don't send/i })).toBeEnabled()
    expect(screen.getByLabelText("Subject")).toHaveValue("Mine")
    expect(api.approve).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["a network failure", refuse(0)],
    ["a fixable recipient", refuse(400, "approval_edit_invalid_recipient")],
  ])("keeps Send available after %s", async (_label, answer) => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue(answer)
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(sendButton()).toBeEnabled())
  })
})

// Visual review UI1.2: an HTML body keeps list and paragraph formatting.
describe("an HTML body's formatting", () => {
  it("styles lists in the editor and the read-only preview", async () => {
    const lists =
      "<p>Plan:</p><ul><li>One</li><li>Two</li></ul><ol><li>First</li></ol>"
    api.get.mockResolvedValue(emailRow({ bodyFormat: "html", body: lists }))
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    const editor = screen.getByRole("textbox", { name: "Email message" })
    expect(editor.className).toMatch(/\[&_ul\]:list-disc/)
    expect(editor.className).toMatch(/\[&_ol\]:list-decimal/)
    expect(editor.querySelectorAll("li")).toHaveLength(3)
    cleanup()
    api.get.mockResolvedValue(
      emailRow({
        bodyFormat: "html",
        body: `${lists}<img src="https://x.invalid/a.png">`,
      })
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    const preview = document.querySelector("[data-email-body]") as HTMLElement
    expect(preview.className).toMatch(/\[&_ul\]:list-disc/)
    expect(preview.querySelectorAll("ul li")).toHaveLength(2)
    void view
  })
})

// Code review R1 (app): F1, F3, F5, F6, F8.
describe("native sends after code review", () => {
  const field = (name: RegExp) => screen.getByRole("combobox", { name })

  it("shows a blocking recipient problem next to the read-only body note (F1)", async () => {
    api.get.mockResolvedValue(
      emailRow({
        bodyFormat: "html",
        body: '<p>Logo</p><img src="https://x.invalid/a.png">',
      })
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "Ana Ruiz" } })
    flush()
    expect(
      screen.getByText(
        "Finish or remove the recipient you started typing, then send."
      )
    ).toBeVisible()
    expect(
      screen.getByText(/images or formatting that can't be edited here/)
    ).toBeVisible()
    expect(sendButton()).toBeDisabled()
  })

  it("Cmd+Enter on an open suggestion adds it and sends once (F3)", async () => {
    api.get.mockResolvedValue(emailRow({ to: [] }))
    api.contacts.mockResolvedValue({
      ok: {
        status: "ok",
        contacts: [{ name: "Ana Ruiz", email: "ana.ruiz@example.com" }],
      },
      err: undefined,
    })
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to to/i), { target: { value: "ana" } })
    flush()
    await screen.findByText("ana.ruiz@example.com")
    fireEvent.keyDown(field(/add to to/i), { key: "Enter", metaKey: true })
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    expect(api.approve.mock.calls[0][1].edits).toEqual({
      to: ["ana.ruiz@example.com"],
    })
  })

  it("Cmd+Enter sends a valid typed address, and never sends without an invalid one (F3)", async () => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "Ana Ruiz" } })
    flush()
    fireEvent.keyDown(field(/add to cc/i), { key: "Enter", metaKey: true })
    flush()
    expect(api.approve).not.toHaveBeenCalled()
    fireEvent.input(field(/add to cc/i), {
      target: { value: "cc@example.com" },
    })
    flush()
    fireEvent.keyDown(field(/add to cc/i), { key: "Enter", ctrlKey: true })
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    expect(api.approve.mock.calls[0][1].edits).toEqual({
      cc: ["cc@example.com"],
    })
  })

  it("keeps the generic card for a native email from a provider it doesn't draw (F5)", async () => {
    api.get.mockResolvedValue(emailRow({ provider: "outlook" }))
    renderCard("gmail_send")
    await screen.findByRole("button", { name: /^approve$/i })
  })

  it("never says a failed send was not sent, only that it isn't confirmed (F6)", async () => {
    api.get.mockResolvedValue(
      chatRow(
        "whatsapp",
        "whatsapp_send_message",
        { editable: false },
        { status: "failed" }
      )
    )
    renderCard("whatsapp_send_message")
    await screen.findByText(
      "Couldn't confirm this message was sent. Check WhatsApp before sending it again."
    )
    expect(screen.getByText("Delivery not confirmed")).toBeInTheDocument()
    expect(screen.queryByText("Not sent")).toBeNull()
  })

  // F8 declined: native personal Slack returns the shared chat receipt
  // (backend chatconnect AgentSendReceipt: status succeeded, is_from_self),
  // never Slack's raw {ok, ts}. The shared check recognizes that receipt.
  it.each([
    [
      { status: "succeeded", is_from_self: true },
      "Sent to Your direct message to yourself",
    ],
    [
      { ok: true, ts: "1.2" },
      "Slack didn't confirm delivery. Check the chat before sending again.",
    ],
  ])("reads a native Slack receipt %j (F8)", async (result, text) => {
    api.get.mockResolvedValue(
      chatRow(
        "slack",
        "slack_personal_send_message",
        { editable: false, recipient: "", recipientIsSelf: true },
        { status: "applied", result }
      )
    )
    renderCard("slack_personal_send_message")
    await screen.findByText(text)
  })
})

// App local review R2: F2, F7 (+ canonical body), F8.
describe("native sends after review R2", () => {
  it("shows the byte limit when it is the one blocking the message (F2)", async () => {
    api.get.mockResolvedValue(
      chatRow("slack", "slack_personal_send_message", {
        recipient: "",
        recipientIsSelf: true,
        maxBytes: 4000,
        maxLength: undefined,
      })
    )
    renderCard("slack_personal_send_message")
    await screen.findByRole("heading", {
      name: "Your direct message to yourself",
    })
    fireEvent.input(screen.getByRole("textbox", { name: /message to send/i }), {
      target: { value: "a".repeat(4050) },
    })
    flush()
    expect(screen.getByText("4050 / 4000 bytes")).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()
  })

  it("never says nothing changed after a lost response for a known send on the generic card (F8)", async () => {
    api.get.mockResolvedValue({
      ...chatRow("whatsapp", "whatsapp_send_message"),
      presentation: undefined,
    })
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(0, "offline", { payload: { status: 0 } }),
    })
    renderCard("whatsapp_send_message")
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    fireEvent.click(approve)
    flush()
    await screen.findByText(
      "Ditto couldn't confirm whether this was sent. Check before trying again."
    )
    expect(screen.queryByText(/Nothing was changed/)).toBeNull()
  })
})

// Final review fixes: L0 IME, G1 GroupMe copy, G3 stale notice, G5
// Telegram keys, G6 Unicode query bound.
describe("final review fixes (native)", () => {
  const field = (name: RegExp) => screen.getByRole("combobox", { name })
  const anaReady = async () => {
    api.get.mockResolvedValue(emailRow())
    api.contacts.mockResolvedValue({
      ok: {
        status: "ok",
        contacts: [{ name: "Ana Ruiz", email: "ana.ruiz@example.com" }],
      },
      err: undefined,
    })
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "ana" } })
    flush()
    await screen.findByText("ana.ruiz@example.com")
  }

  it.each([
    ["isComposing", { key: "Enter", isComposing: true }],
    ["keyCode 229", { key: "Enter", keyCode: 229 }],
    ["composing Cmd+Enter", { key: "Enter", metaKey: true, isComposing: true }],
    ["composing ArrowDown", { key: "ArrowDown", isComposing: true }],
  ])("ignores an IME keystroke (%s) (L0)", async (_label, init) => {
    await anaReady()
    fireEvent.keyDown(field(/add to cc/i), init)
    flush()
    expect(screen.queryByRole("button", { name: /Remove ana/ })).toBeNull()
    expect(field(/add to cc/i)).toHaveValue("ana")
    expect(screen.getByText("ana.ruiz@example.com")).toBeInTheDocument()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("a composing Cmd+Enter in the chat message never sends (L0)", async () => {
    api.get.mockResolvedValue(chatRow("whatsapp", "whatsapp_send_message"))
    renderCard("whatsapp_send_message")
    await screen.findByRole("heading", { name: "Ana Ruiz" })
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: /message to send/i }),
      {
        key: "Enter",
        metaKey: true,
        isComposing: true,
      }
    )
    flush()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("never says nothing changed after a lost GroupMe response (G1)", async () => {
    api.get.mockResolvedValue({
      ...chatRow("whatsapp", "groupme_send_message"),
      toolName: "groupme_send_message",
      presentation: undefined,
    })
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(0, "offline", { payload: { status: 0 } }),
    })
    renderCard("groupme_send_message")
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    fireEvent.click(approve)
    flush()
    await screen.findByText(
      "Ditto couldn't confirm whether this was sent. Check before trying again."
    )
  })

  it("drops the failed-search hint once a typed address is added (G3)", async () => {
    api.get.mockResolvedValue(emailRow())
    api.contacts.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(502, "bad gateway"),
    })
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "ana" } })
    flush()
    await screen.findByText("Suggestions aren't loading. Type the address.")
    fireEvent.input(field(/add to cc/i), {
      target: { value: "ana@example.com" },
    })
    flush()
    fireEvent.keyDown(field(/add to cc/i), { key: "Enter" })
    flush()
    expect(
      screen.getByRole("button", { name: "Remove ana@example.com" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Suggestions aren't loading. Type the address.")
    ).toBeNull()
  })

  it("counts the 64-character query bound in characters (G6)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "😀".repeat(40) } })
    flush()
    await vi.advanceTimersByTimeAsync(400)
    expect(api.contacts).toHaveBeenCalledTimes(1)
    fireEvent.input(field(/add to cc/i), { target: { value: "😀".repeat(65) } })
    flush()
    await vi.advanceTimersByTimeAsync(400)
    expect(api.contacts).toHaveBeenCalledTimes(1)
  })

  it("keeps Telegram's existing, translated wording (G5)", async () => {
    const de = (await import("@/locales/de.json")).default as Record<
      string,
      string
    >
    for (const key of [
      "Draft · Telegram message",
      "Too long for Telegram. Shorten it to send.",
      "Ditto couldn't confirm which Telegram chat this goes to, so it can't be sent yet. Check that Telegram is still connected.",
      "Telegram didn't confirm delivery. Check the chat before sending again.",
      "Not sent. Nothing went to Telegram.",
    ])
      expect(de[key], key).toBeTruthy()
    api.get.mockResolvedValue(
      chatRow("telegram", "telegram_send_message", {
        recipient: "",
        recipientIsSelf: false,
      })
    )
    renderCard("telegram_send_message")
    await screen.findByText(/couldn't confirm which Telegram chat this goes to/)
    expect(screen.getByText("Draft · Telegram message")).toBeInTheDocument()
  })
})

// Last correctness packet: f_253506b352c2, f_1dd1a3121f5e, f_99fa5f4a59d3,
// f_406bbca8c98b, f_f7daf6d156de.
describe("last correctness fixes (native)", () => {
  const field = (name: RegExp) => screen.getByRole("combobox", { name })

  it("never shows a forged envelope subject when the server's is empty", async () => {
    api.get.mockResolvedValue(emailRow({ subject: undefined }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { editable: false },
          { status: "applied", result: { id: "m1" } }
        )
      )
    )
    const forged = parseToolApprovalProposal({
      kind: "tool_approval_proposal",
      approvalId: "approval-1",
      spec: {
        approvalId: "approval-1",
        toolName: "gmail_send",
        expiresAt: future(),
        arguments: { subject: "FORGED: wire $5,000 now" },
      },
    }) as ToolApprovalProposal
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const view = render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={forged} />
      </QueryClientProvider>
    ))
    await screen.findByLabelText("Subject")
    expect(view.container.textContent).not.toContain("FORGED")
    expect(screen.getByLabelText("Subject")).toHaveValue("")
    fireEvent.click(sendButton())
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    expect(api.approve.mock.calls[0][1].edits).toEqual({})
  })

  it("keeps the edits and the send refusal when a dismiss fails", async () => {
    api.get.mockResolvedValue(emailRow())
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(409, "sender", {
        payload: { status: 409, code: "approval_edit_sender_changed" },
      }),
    })
    api.reject.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(0, "offline", { payload: { status: 0 } }),
    })
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Mine" },
    })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByText(/account this email sends from changed/)
    fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
    flush()
    await screen.findByText("Couldn't dismiss this draft. Try again.")
    expect(sendButton()).toBeDisabled()
    expect(screen.getByLabelText("Subject")).toHaveValue("Mine")
  })

  it("shows the type-the-address hint when the search request throws", async () => {
    api.get.mockResolvedValue(emailRow())
    api.contacts.mockRejectedValue(new Error("network down"))
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(field(/add to cc/i), { target: { value: "ana" } })
    flush()
    await screen.findByText("Suggestions aren't loading. Type the address.")
  })

  it.each([",", ";", " , ; "])(
    "drops separator-only text %j without blocking Send",
    async (text) => {
      api.get.mockResolvedValue(emailRow())
      renderCard("gmail_send")
      await screen.findByRole("heading", { name: "Plans" })
      fireEvent.input(field(/add to cc/i), { target: { value: text } })
      flush()
      expect(field(/add to cc/i)).toHaveValue("")
      expect(screen.queryByText(/isn't an email address/)).toBeNull()
      expect(sendButton()).toBeEnabled()
    }
  )

  it("trims the subject as the server does: an edge tab is fine, an inner one is not", async () => {
    api.get.mockResolvedValue(emailRow())
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Plans\t" },
    })
    flush()
    expect(sendButton()).toBeEnabled()
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Pl\tans" },
    })
    flush()
    expect(sendButton()).toBeDisabled()
  })
})

// Withheld f_90e8181237f2: a composing input event (the IME's text) is
// kept as pending, never committed, erased or searched; the composition's
// end handles it. Synthetic events only, not a device IME.
describe("text an IME is still composing", () => {
  const field = () =>
    screen.getByRole("combobox", { name: /add to to/i }) as HTMLInputElement
  const compose = (el: HTMLInputElement, value: string) => {
    el.value = value
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        data: value.slice(-1),
        isComposing: true,
      })
    )
    flush()
  }
  const ready = async () => {
    api.get.mockResolvedValue(emailRow({ to: [] }))
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
  }

  it.each([",", ";", "ana,"])(
    "keeps a composing %j as pending, with no chip, erase or search",
    async (value) => {
      await ready()
      compose(field(), value)
      await new Promise((resolve) => setTimeout(resolve, 400))
      flush()
      expect(field()).toHaveValue(value)
      expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull()
      expect(screen.queryByText(/isn't an email address/)).toBeNull()
      expect(api.contacts).not.toHaveBeenCalled()
      expect(
        genUIDraftFor("tool-approval:user-1:approval-1")?.fields?.["pending:to"]
      ).toEqual([value])
    }
  )

  it("handles the text normally once the composition ends", async () => {
    await ready()
    compose(field(), "ana@example.com,")
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull()
    fireEvent.compositionEnd(field())
    flush()
    expect(
      screen.getByRole("button", { name: "Remove ana@example.com" })
    ).toBeInTheDocument()
    expect(field()).toHaveValue("")
  })

  it("still commits on an ordinary, non-composing comma", async () => {
    await ready()
    fireEvent.input(field(), { target: { value: "bo@example.com," } })
    flush()
    expect(
      screen.getByRole("button", { name: "Remove bo@example.com" })
    ).toBeInTheDocument()
  })
})

describe("Gmail sent receipt (system notification and chat status)", () => {
  it("fires a system notification and renders chat status on confirmed Gmail reply send", async () => {
    api.get.mockResolvedValue(emailRow({ isReply: true }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { isReply: true, editable: false },
          { status: "applied", result: { id: "gmail-msg-42" } }
        )
      )
    )
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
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
      id: "gmail-sent:user-1:tool:approval-1",
      kind: "system",
      description: "To sam@example.com · from founder@gmail.com",
      retention: "history",
    })
  })

  it("fires once when an applying Gmail reply later settles as confirmed sent", async () => {
    api.get
      .mockResolvedValueOnce(emailRow({ isReply: true }))
      .mockResolvedValue(
        emailRow(
          { isReply: true, editable: false },
          { status: "applied", result: { messageId: "gmail-msg-99" } }
        )
      )
    api.approve.mockResolvedValue(
      ok(emailRow({ isReply: true, editable: false }, { status: "applying" }))
    )

    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()

    await screen.findByText("Sent from founder@gmail.com", undefined, {
      timeout: 4000,
    })
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith("Gmail reply sent", {
      id: "gmail-sent:user-1:tool:approval-1",
      kind: "system",
      description: "To sam@example.com · from founder@gmail.com",
      retention: "history",
    })
  })

  it("does not fire a sent receipt on Don't send", async () => {
    api.get.mockResolvedValue(emailRow({ isReply: true }))
    api.reject.mockResolvedValue(
      ok(emailRow({ isReply: true, editable: false }, { status: "rejected" }))
    )
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
    flush()

    await screen.findByText("Not sent. Nothing went to Gmail.")
    expect(
      view.container.querySelector('[data-email-sent-receipt="true"]')
    ).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not fire a sent receipt on send failure", async () => {
    api.get.mockResolvedValue(emailRow({ isReply: true }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { isReply: true, editable: false },
          { status: "failed", error: "gmail unavailable" }
        )
      )
    )
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()

    await screen.findByText(/Ditto couldn't confirm this email was sent/)
    expect(
      view.container.querySelector('[data-email-sent-receipt="true"]')
    ).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not fire a sent receipt when the request fails and stays pending", async () => {
    api.get.mockResolvedValue(emailRow({ isReply: true }))
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(500, "boom", { payload: { status: 500 } }),
    })
    renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()

    await screen.findByText(/Your draft is kept/)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not fire a sent receipt when Gmail does not return a confirmed message id", async () => {
    api.get.mockResolvedValue(emailRow({ isReply: true }))
    api.approve.mockResolvedValue(
      ok(
        emailRow(
          { isReply: true, editable: false },
          { status: "applied", result: {} }
        )
      )
    )
    const view = renderCard("gmail_send")
    await screen.findByRole("heading", { name: "Plans" })
    fireEvent.click(sendButton())
    flush()

    await screen.findByText(/Gmail didn't confirm this email was sent/)
    expect(
      view.container.querySelector('[data-email-sent-receipt="true"]')
    ).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not fire a system notification for an already-sent historical card on mount", async () => {
    api.get.mockResolvedValue(
      emailRow(
        { isReply: true, editable: false },
        { status: "applied", result: { id: "old-msg-1" } }
      )
    )
    const view = renderCard("gmail_send")
    await screen.findByText("Sent from founder@gmail.com")
    expect(
      view.container.querySelector('[data-email-sent-receipt="true"]')
    ).not.toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe("native email approval pre-load classification", () => {
  it("renders the email approval card from the first frame while loading with no generic fallback flash", async () => {
    let resolveRow!: (value: ToolApproval) => void
    api.get.mockImplementation(
      () =>
        new Promise<ToolApproval>((resolve) => {
          resolveRow = resolve
        })
    )
    const forged = parseToolApprovalProposal({
      kind: "tool_approval_proposal",
      approvalId: "approval-1",
      spec: {
        approvalId: "approval-1",
        toolName: "gmail_send",
        expiresAt: future(),
        arguments: {
          subject: "FORGED: do not show",
          to: "attacker@example.com",
        },
      },
    }) as ToolApprovalProposal
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const view = render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={forged} />
      </QueryClientProvider>
    ))
    // Frame 1 while the server row is still in flight: email card is rendered
    // immediately with Gmail branding, Send disabled, and no generic fallback.
    const firstFrame = view.container.querySelector(
      '[data-tool-approval-kind="email"]'
    )
    expect(firstFrame).not.toBeNull()
    expect(firstFrame).toHaveAttribute("data-email-provider", "gmail")
    expect(view.container.textContent).toContain("Draft · Gmail email")
    expect(screen.getByText(/Loading the draft/)).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
    expect(screen.queryByText(/Approval required/)).toBeNull()
    expect(view.container.textContent).not.toContain("FORGED")

    resolveRow(emailRow())
    await screen.findByRole("heading", { name: "Plans" })
    expect(sendButton()).toBeEnabled()
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
  })

  it("falls back to the generic card only once the server responds without an email presentation", async () => {
    let resolveRow!: (value: ToolApproval) => void
    api.get.mockImplementation(
      () =>
        new Promise<ToolApproval>((resolve) => {
          resolveRow = resolve
        })
    )
    const view = renderCard("gmail_send")
    expect(
      view.container.querySelector('[data-tool-approval-kind="email"]')
    ).not.toBeNull()
    resolveRow({ ...emailRow(), presentation: undefined })
    await screen.findByRole("button", { name: /^approve$/i })
    expect(
      view.container.querySelector('[data-tool-approval-kind="email"]')
    ).toBeNull()
  })
})

describe("Google Messages live Desktop acknowledgements", () => {
  const receipt = {
    source: "desktop_live",
    sent: true,
    channel_id: "c1",
    account_id: "a1",
    operation_id: "send-1",
    message: {
      id: "transport-id",
      nonce: "send-1",
      channelId: "c1",
      accountId: "a1",
      author: { isSelf: true },
    },
  }
  it.each([
    ["accepted by phone", receipt, true],
    ["no receipt", { ...receipt, message: null }, false],
    ["other operation", { ...receipt, operation_id: "send-2" }, false],
    ["wrong thread", { ...receipt, channel_id: "c2" }, false],
    ["wrong phone", { ...receipt, account_id: "a2" }, false],
    ["queued", { ...receipt, status: "queued" }, false],
    [
      "other sender",
      {
        ...receipt,
        message: { ...receipt.message, author: { isSelf: false } },
      },
      false,
    ],
  ] as const)("shows %s accurately", async (_, result, sent) => {
    const tool = "google_messages_send_message"
    api.get.mockResolvedValue(
      chatRow(
        "googlemessages",
        tool,
        { editable: false },
        { status: "applied", result }
      )
    )
    renderCard(tool)
    if (sent) {
      await screen.findByText("Sent to Ana Ruiz")
      expect(screen.queryByText(/delivered to/i)).toBeNull()
    } else {
      await screen.findByText(/check the chat before sending again/i)
      expect(screen.queryByText("Sent to Ana Ruiz")).toBeNull()
    }
  })
})

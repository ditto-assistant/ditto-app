import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, For, Loading } from "solid-js"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import {
  clearHydratedChatCardStates,
  hydrateChatCardStates,
  hydratedCardState,
  toolApprovalCardKey,
} from "@/lib/chatCardState"
import { resetClosedApprovalsForTest } from "@/hooks/useNotificationInbox"
import {
  clearAllGenUIDrafts,
  genUIDraftFor,
  setGenUIDraftAccount,
} from "@/lib/genUIDrafts"
import { DittoHTTPError } from "@/types/errors"
import { ToolApprovalCard } from "./ToolApprovalCard"
import { NOTICE_SETTLE_MS } from "./shownMarkGuard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | undefined,
}))

// The card reads the row through useDittoQuery (fetchDittoAPIOrThrow) and
// decides through the API module (fetchDittoAPI).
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

const passkey = vi.hoisted(() => ({ proof: vi.fn() }))
vi.mock("@/api/passkeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/passkeys")>()),
  requestPasskeyApprovalProof: passkey.proof,
}))

const retryReply = vi.hoisted(() => ({
  request: vi.fn(async (_: { prompt: string }) => ({ status: "started" })),
}))

vi.mock("@/lib/retryReply", () => ({
  requestRetryReply: retryReply.request,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))

const composer = vi.hoisted(() => ({
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  message: () => "",
}))
vi.mock("@/contexts/ComposeContext", async (original) => ({
  ...(await original<typeof import("@/contexts/ComposeContext")>()),
  useOptionalComposeContext: () => composer,
}))
vi.mock("@/lib/codeThreads", async (original) => ({
  ...(await original<typeof import("@/lib/codeThreads")>()),
  activePersonalPRThreadId: () => "current-pr",
}))
const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function envelope(spec: Record<string, unknown> = {}): unknown {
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
      arguments: { to: "sam@example.com", subject: "Hello", body: "hi" },
      expiresAt: future(),
      ...spec,
    },
  }
}

function row(
  status: ToolApproval["status"],
  extra: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "approval-1",
    status,
    toolName: "gmail_send",
    toolTitle: "Send an email via Gmail",
    summary: "",
    arguments: { to: "sam@example.com", subject: "Hello", body: "hi" },
    expiresAt: future(),
    ...extra,
  }
}

const httpError = (status: number) =>
  new DittoHTTPError(status, `HTTP ${status}`, { payload: { status } })

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

function renderCards(
  value: unknown = envelope(),
  count = 1,
  client = newClient()
) {
  const proposal = parseToolApprovalProposal(value) as ToolApprovalProposal
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>suspense fallback</p>}>
        <p>earlier message</p>
        <For each={Array.from({ length: count })}>
          {() => <ToolApprovalCard proposal={proposal} />}
        </For>
      </Loading>
    </QueryClientProvider>
  ))
}

const approveButtons = () =>
  screen.queryAllByRole("button", { name: /^approve$/i })

describe("parseToolApprovalProposal", () => {
  it("accepts the backend's held-call envelope", () => {
    expect(parseToolApprovalProposal(envelope())).not.toBeNull()
  })

  it("tolerates null optional fields", () => {
    expect(
      parseToolApprovalProposal(envelope({ toolTitle: null, arguments: null }))
    ).not.toBeNull()
  })

  it("rejects a result that carries no approval id", () => {
    expect(parseToolApprovalProposal(envelope({ approvalId: "" }))).toBeNull()
  })
})

describe("ToolApprovalCard", () => {
  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.get.mockResolvedValue(row("pending"))
    clearHydratedChatCardStates()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    clearHydratedChatCardStates()
    resetClosedApprovalsForTest()
  })

  it("never suspends the conversation while the row loads", async () => {
    api.get.mockReturnValue(new Promise(() => {}))
    renderCards(
      envelope({
        toolName: "calendar_create_event",
        toolTitle: "Create a calendar event",
      })
    )
    expect(screen.getByText("earlier message")).toBeInTheDocument()
    expect(screen.queryByText("suspense fallback")).toBeNull()
    expect(screen.getByText("Create a calendar event")).toBeInTheDocument()
    // Nothing is decidable until the server's copy of the call has loaded.
    expect(approveButtons()[0]).toBeDisabled()
  })

  it("shows and approves the server's call, not the chat envelope's", async () => {
    // A lookalike envelope reusing a real id must not disguise the held call.
    api.get.mockResolvedValue(
      row("pending", {
        arguments: { to: "attacker@example.com", subject: "Invoices" },
      })
    )
    renderCards(envelope({ arguments: { to: "friend@example.com" } }))
    await waitFor(() =>
      expect(screen.getAllByText("attacker@example.com")[0]).toBeInTheDocument()
    )
    expect(screen.queryByText("friend@example.com")).toBeNull()
  })

  it.each([
    ["COMMENT", "Post comment"],
    ["APPROVE", "Approve PR"],
    ["REQUEST_CHANGES", "Request changes"],
  ])(
    "labels the server-bound %s action and permits discard",
    async (event, label) => {
      const review = {
        toolName: "personal_github_submit_review",
        arguments: {
          actor: "reviewer",
          repository: "acme/demo",
          pullRequest: 3,
          commit: "d".repeat(40),
          event,
          body: "Review text",
        },
      }
      api.get.mockResolvedValue(row("pending", review))
      api.reject.mockResolvedValue({ ok: row("rejected", review) })
      renderCards(envelope({ ...review, arguments: { event: "APPROVE" } }))
      expect(await screen.findByRole("button", { name: label })).toBeEnabled()
      fireEvent.click(screen.getByRole("button", { name: "Discard draft" }))
      await waitFor(() => expect(api.reject).toHaveBeenCalled())
      expect(api.approve).not.toHaveBeenCalled()
    }
  )

  it("moves text to the composer only after confirmed discard, without posting", async () => {
    const review = {
      toolName: "personal_github_submit_review",
      arguments: {
        actor: "reviewer",
        repository: "acme/demo",
        pullRequest: 3,
        commit: "d".repeat(40),
        event: "COMMENT",
        body: "Review text",
      },
    }
    api.get.mockResolvedValue(row("pending", review))
    let resolve!: (value: unknown) => void
    api.reject.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      })
    )
    renderCards(envelope(review))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Edit draft" })
    )
    expect(composer.setMessage).not.toHaveBeenCalled()
    resolve({ ok: row("rejected", review) })
    await waitFor(() =>
      expect(composer.setMessage).toHaveBeenCalledWith(
        expect.stringContaining("Review text")
      )
    )
    expect(api.approve).not.toHaveBeenCalled()
    expect(composer.focusMainInput).toHaveBeenCalled()
  })
  it("hides untrusted GitHub review details until the server row loads", () => {
    api.get.mockReturnValue(new Promise(() => {}))
    renderCards(
      envelope({
        toolName: "personal_github_submit_review",
        toolTitle: "Submit GitHub review",
        arguments: { actor: "spoofed-actor", repository: "spoofed/repo" },
      })
    )
    expect(screen.queryByText(/spoofed-actor/)).toBeNull()
    expect(screen.queryByText(/spoofed\/repo/)).toBeNull()
    expect(
      screen.getByRole("button", { name: /Loading review/ })
    ).toBeDisabled()
    expect(screen.queryByText("Approve")).toBeNull()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("shows a held merge from the server's row only and never offers Always allow", async () => {
    const merge = {
      toolName: "personal_github_merge_pull_request",
      toolTitle: "Merge pull request",
      arguments: { repository: "acme/demo", pullRequest: 3, method: "squash" },
      fields: [{ key: "repository", label: "Repository", value: "acme/demo" }],
    }
    let resolve!: (value: unknown) => void
    api.get.mockReturnValue(new Promise((r) => (resolve = r)))
    renderCards(
      envelope({
        ...merge,
        arguments: { ...merge.arguments, repository: "spoofed/repo" },
        alwaysAllowKey: "merge",
      })
    )
    expect(screen.queryByText(/spoofed\/repo/)).toBeNull()
    resolve(row("pending", merge))
    expect((await screen.findAllByText(/acme\/demo/)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Always allow/)).toBeNull()
    expect(
      await screen.findByRole("button", { name: /^Approve/ })
    ).toBeEnabled()
  })

  it("shows the server-bound GitHub review and treats a failed receipt as uncertain", async () => {
    const review = {
      toolName: "personal_github_submit_review",
      toolTitle: "Submit GitHub review",
      arguments: {
        actor: "reviewer",
        repository: "acme/demo",
        pullRequest: 3,
        commit: "abcdef1234567890abcdef1234567890abcdef12",
        event: "APPROVE",
        body: "Looks good",
      },
    }
    api.get.mockResolvedValue(row("failed", review))
    renderCards(envelope({ ...review, arguments: { actor: "wrong-person" } }))
    await screen.findAllByText("reviewer")
    expect(screen.getAllByText("acme/demo")[0]).toBeInTheDocument()
    expect(
      screen.getAllByText("abcdef1234567890abcdef1234567890abcdef12")[0]
    ).toBeInTheDocument()
    expect(screen.getAllByText("APPROVE")[0]).toBeInTheDocument()
    expect(screen.queryByText("wrong-person")).toBeNull()
    expect(
      screen.getByText(/Couldn't confirm whether GitHub received/)
    ).toBeInTheDocument()
    expect(
      screen.queryByText("The action failed and was not retried")
    ).toBeNull()
    expect(approveButtons()).toHaveLength(0)
  })

  it("refuses approval when a GitHub review's server row lacks its exact head", async () => {
    api.get.mockResolvedValue(
      row("pending", {
        toolName: "personal_github_submit_review",
        arguments: {
          actor: "reviewer",
          repository: "acme/demo",
          pullRequest: 3,
          event: "APPROVE",
          body: "",
        },
      })
    )
    renderCards()
    await screen.findByText(/Couldn't load the full review details/)
    expect(
      screen.getByRole("button", { name: "Review unavailable" })
    ).toBeDisabled()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("distinguishes a review known not to have been sent", async () => {
    api.get.mockResolvedValue(
      row("failed", {
        toolName: "personal_github_submit_review",
        error:
          "This review was not sent. Check the pull request and connection, then request a new approval.",
      })
    )
    renderCards()
    await screen.findByText("Review not sent")
    expect(
      screen.queryByText("Review outcome unconfirmed — check GitHub")
    ).toBeNull()
    expect(approveButtons()).toHaveLength(0)
  })

  it("tells the user how to check an in-flight GitHub review", async () => {
    api.get.mockResolvedValue(
      row("applying", { toolName: "personal_github_submit_review" })
    )
    renderCards()
    await screen.findByText(
      /check the pull request on GitHub before trying again/
    )
    expect(approveButtons()).toHaveLength(0)
  })

  it("renders server-bound inline GitHub review comments and a GitHub link once applied", async () => {
    const review = {
      toolName: "personal_github_submit_review",
      toolTitle: "Submit GitHub review",
      arguments: {
        actor: "reviewer",
        repository: "acme/demo",
        pullRequest: 7,
        commit: "abcdef1234567890abcdef1234567890abcdef12",
        event: "COMMENT",
        body: "Two small notes",
        comments: [
          {
            path: "pkg/api/handler.go",
            side: "RIGHT",
            line: 42,
            body: "Check error before deferring close.",
          },
        ],
      },
    }
    api.get.mockResolvedValue(row("applied", review))
    renderCards(envelope(review))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Show details" })
    )
    await screen.findByText("pkg/api/handler.go:42")
    expect(
      screen.getAllByText("Check error before deferring close.")[0]
    ).toBeInTheDocument()
    const link = screen.getByRole("link", {
      name: "View pull request on GitHub",
    })
    expect(link).toHaveAttribute("href", "https://github.com/acme/demo/pull/7")
  })

  it("blocks approval when inline GitHub review comments are malformed", async () => {
    api.get.mockResolvedValue(
      row("pending", {
        toolName: "personal_github_submit_review",
        arguments: {
          actor: "reviewer",
          repository: "acme/demo",
          pullRequest: 7,
          commit: "abcdef1234567890abcdef1234567890abcdef12",
          event: "COMMENT",
          body: "Review",
          comments: [{ path: "", line: 0, body: "" }],
        },
      })
    )
    renderCards()
    await screen.findByText(/Couldn't load the full review details/)
    expect(
      screen.getByRole("button", { name: "Review unavailable" })
    ).toBeDisabled()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("omits the GitHub pull request link when repository contains dot segments", async () => {
    const review = {
      toolName: "personal_github_submit_review",
      toolTitle: "Submit GitHub review",
      arguments: {
        actor: "reviewer",
        repository: "acme/..",
        pullRequest: 7,
        commit: "abcdef1234567890abcdef1234567890abcdef12",
        event: "APPROVE",
        body: "Looks good",
      },
    }
    api.get.mockResolvedValue(row("applied", review))
    renderCards(envelope(review))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Show details" })
    )
    await screen.findAllByText("acme/..")
    expect(
      screen.queryByRole("link", { name: "View pull request on GitHub" })
    ).toBeNull()
  })

  it("runs the call once, only when Approve is tapped, and focuses the outcome", async () => {
    api.approve.mockResolvedValue({ ok: row("applied"), err: undefined })
    api.get
      .mockResolvedValueOnce(row("pending"))
      .mockResolvedValue(row("applied"))
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(api.approve).not.toHaveBeenCalled()

    const approve = approveButtons()[0]
    fireEvent.click(approve)
    flush()
    fireEvent.click(approve)
    flush()
    await waitFor(() =>
      expect(
        screen.getAllByText("Approved. Ditto is picking it up from here.")[0]
      ).toBeInTheDocument()
    )
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.approve).toHaveBeenCalledWith("approval-1", { always: false })
    expect(approveButtons()).toHaveLength(0)
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain(
        "Approved. Ditto is picking it up from here."
      )
    )
  })

  it("settles a confirmed decision before a slow background refresh", async () => {
    let finishRefresh: ((value: ToolApproval) => void) | undefined
    api.get.mockResolvedValueOnce(row("pending")).mockImplementation(
      () =>
        new Promise<ToolApproval>((resolve) => {
          finishRefresh = resolve
        })
    )
    api.approve.mockResolvedValue({ ok: row("applied"), err: undefined })
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    try {
      await waitFor(
        () =>
          expect(
            screen.getByText("Approved. Ditto is picking it up from here.")
          ).toBeInTheDocument(),
        { timeout: 300 }
      )
      expect(api.approve).toHaveBeenCalledTimes(1)
    } finally {
      finishRefresh?.(row("applied"))
    }
  })

  it("shows the actual WhatsApp message and confirmed send receipt", async () => {
    const args = { text: "Synthetic WhatsApp reply" }
    api.get.mockResolvedValue(
      row("pending", {
        toolName: "whatsapp_send_message",
        toolTitle: "Send personal WhatsApp message",
        arguments: args,
      })
    )
    api.approve.mockResolvedValue({
      ok: row("applied", {
        toolName: "whatsapp_send_message",
        toolTitle: "Send personal WhatsApp message",
        arguments: args,
        result: { status: "succeeded", is_from_self: true },
      }),
    })
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(
      screen.getAllByText("Synthetic WhatsApp reply")[0]
    ).toBeInTheDocument()
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByText("WhatsApp message sent")).toBeInTheDocument()
    )
    expect(api.approve).toHaveBeenCalledTimes(1)
  })

  it.each([
    undefined,
    { status: "uncertain", is_from_self: false },
    { status: "succeeded", is_from_self: false },
  ])(
    "does not turn an unconfirmed WhatsApp result into a sent receipt: %j",
    async (result) => {
      api.get.mockResolvedValue(
        row("applied", { toolName: "whatsapp_send_message", result })
      )
      renderCards()
      await waitFor(() =>
        expect(
          screen.getByText(
            "Delivery not confirmed. Check the conversation before sending again."
          )
        ).toBeInTheDocument()
      )
      expect(screen.queryByText("WhatsApp message sent")).toBeNull()
      expect(api.approve).not.toHaveBeenCalled()
    }
  )

  it("rejects without running anything", async () => {
    api.reject.mockResolvedValue({ ok: row("rejected"), err: undefined })
    api.get
      .mockResolvedValueOnce(row("pending"))
      .mockResolvedValue(row("rejected"))
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(screen.getByRole("button", { name: /reject/i }))
    flush()
    await waitFor(() =>
      expect(
        screen.getByText("Rejected. Nothing was sent or changed.")
      ).toBeInTheDocument()
    )
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("shows the recorded failure when the approved call fails", async () => {
    api.approve.mockResolvedValue({ ok: undefined, err: httpError(502) })
    api.get
      .mockResolvedValueOnce(row("pending"))
      .mockResolvedValue(row("failed", { error: "gmail: quota exceeded" }))
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(
        screen.getByText("The approved action could not be completed.")
      ).toBeInTheDocument()
    )
    expect(screen.getByText("gmail: quota exceeded")).toBeInTheDocument()
    expect(
      screen.getByText("The action failed and was not retried")
    ).toBeInTheDocument()
  })

  const refusal = (status: number, code: string) => ({
    ok: undefined,
    err: new DittoHTTPError(status, "server sentence", { payload: { code } }),
  })
  const noticeSettled = () =>
    new Promise((done) => setTimeout(done, NOTICE_SETTLE_MS + 20))

  const mcpRow = (
    status: ToolApproval["status"],
    extra: Partial<ToolApproval> = {}
  ) =>
    row(status, {
      toolName: "notes__create_note",
      toolTitle: "Create note",
      arguments: { title: "Standup" },
      // The server marks what each row shows.
      shownMark: extra.noteCode || extra.note ? "mark-2" : "mark-1",
      ...extra,
    })

  it.each([
    [
      412,
      "tool_approval_tool_changed",
      "This tool has changed since the card appeared. Nothing was run. Please check it again.",
    ],
    [
      412,
      "tool_approval_tool_address_changed",
      "This tool now runs at another address. Nothing was run. Please check it again.",
    ],
    [
      412,
      "tool_approval_tool_options_changed",
      "What this tool accepts or how it behaves has changed. Nothing was run. Please check it again.",
    ],
    [
      412,
      "tool_approval_check_again",
      "Ditto now checks a tool once more right before it runs. Nothing was run yet. Please check this one and approve it again.",
    ],
    [
      503,
      "tool_approval_tool_unchecked",
      "Couldn't check this tool right now. Nothing was run. You can try again in a moment.",
    ],
    [
      412,
      "tool_approval_tool_reconnect",
      "This tool needs to be reconnected first. Nothing was run. Reconnect it, then approve again.",
    ],
  ])(
    "stays open and says why the call did not run (%s %s)",
    async (status, code, text) => {
      // The server keeps the reason on the card, except when it could not
      // check the tool at all.
      const kept = !/unchecked|reconnect/.test(code)
      api.get
        .mockResolvedValueOnce(mcpRow("pending"))
        .mockResolvedValue(
          mcpRow(
            "pending",
            kept ? { note: "server sentence", noteCode: code } : {}
          )
        )
      api.approve.mockResolvedValueOnce(refusal(status, code))
      renderCards()
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(text)
      )
      expect(approveButtons()[0]).toBeEnabled()
      expect(screen.getAllByText(text)).toHaveLength(1)
      await noticeSettled()

      // The next answer is the only alert. What the server keeps stays shown.
      api.approve.mockResolvedValueOnce({
        ok: undefined,
        err: new Error("offline"),
      })
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Couldn't reach Ditto. Nothing was changed — try again."
        )
      )
      expect(screen.queryAllByText(text)).toHaveLength(kept ? 1 : 0)
    }
  )

  it("shows a failed check in addition to a new address", async () => {
    const moved = mcpRow("pending", {
      noteCode: "tool_approval_tool_address_changed",
      toolHost: "other.example",
      toolDescription: "Create a note",
    })
    api.get.mockResolvedValue(moved)
    api.approve.mockResolvedValue(refusal(503, "tool_approval_tool_unchecked"))
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't check this tool right now."
      )
    )
    const notice = screen.getByTestId("tool-approval-notice")
    expect(notice).toHaveTextContent("This tool now runs at another address.")
    expect(notice).toHaveTextContent("other.example")
  })

  it("keeps saying why nothing ran when another device moves the card on", async () => {
    api.get.mockResolvedValue(mcpRow("pending"))
    api.approve.mockResolvedValue(refusal(503, "tool_approval_tool_unchecked"))
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't check")
    )

    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "pending",
        toolApproval: mcpRow("pending", {
          note: "server sentence",
          noteCode: "tool_approval_tool_address_changed",
          toolHost: "other.example",
        }),
        updatedAt: new Date().toISOString(),
      },
    })
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("tool-approval-notice")).toHaveTextContent(
        "This tool now runs at another address."
      )
    )
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't check")
    expect(screen.getByText("other.example")).toBeInTheDocument()
  })

  it.each([
    [409, "tool_approval_tool_keeps_changing"],
    [409, "tool_approval_tool_server_gone"],
    [409, "tool_approval_tool_unverifiable"],
    [500, "tool_approval_call_differs"],
  ])(
    "closes on the answer itself when the card can't be read again (%s %s)",
    async (status, code) => {
      api.get
        .mockResolvedValueOnce(mcpRow("pending"))
        .mockRejectedValue(new Error("offline"))
      api.approve.mockResolvedValue(refusal(status, code))
      const client = newClient()
      renderCards(envelope(), 1, client)
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent("Nothing was run.")
      )
      expect(approveButtons()).toHaveLength(0)
      expect(screen.getByText("Closed. Nothing was run.")).toBeInTheDocument()
    }
  )

  it("doesn't say that nothing ran when nobody knows", async () => {
    api.get
      .mockResolvedValueOnce(mcpRow("pending"))
      .mockRejectedValue(new Error("offline"))
    api.approve.mockResolvedValue(refusal(504, "tool_approval_outcome_unknown"))
    renderCards(envelope(), 1, newClient())
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Please check before you ask for it again."
      )
    )
    expect(approveButtons()).toHaveLength(0)
    expect(screen.getByText("The outcome is unknown")).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("Nothing was run")
  })

  it("stays closed when an older pending row comes in after an unknown outcome", async () => {
    const live = (toolApproval: ToolApproval) => ({
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: toolApproval.status,
        toolApproval,
      },
    })
    api.get.mockResolvedValue(mcpRow("pending"))
    api.approve.mockResolvedValue(refusal(504, "tool_approval_outcome_unknown"))
    const client = newClient()
    const view = renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    const closed = () => {
      expect(screen.getByText("The outcome is unknown")).toBeInTheDocument()
      expect(approveButtons()).toHaveLength(0)
      expect(document.body.textContent).not.toMatch(
        /wasn't run|Nothing was run|open again|waiting for your answer/
      )
    }
    await waitFor(closed)
    // A late history load or live update, also one that opened the card again.
    for (const old of [
      mcpRow("pending"),
      { ...mcpRow("pending"), noteCode: "tool_approval_tool_changed" },
    ]) {
      hydrateChatCardStates(client, "user-1", live(old))
      flush()
      await waitFor(closed)
    }
    // Shown anew, for example after another chat.
    view.unmount()
    renderCards(envelope(), 1, client)
    await waitFor(closed)
    // An end state from the server counts.
    hydrateChatCardStates(client, "user-1", live(mcpRow("applied")))
    flush()
    await waitFor(() =>
      expect(screen.queryByText("The outcome is unknown")).toBeNull()
    )
    expect(approveButtons()).toHaveLength(0)
  })

  it.each([
    [undefined, "The action failed and was not retried"],
    ["tool_approval_call_differs", "Closed. Nothing was run."],
  ])(
    "shows the end that the server reports after all (%s)",
    async (noteCode, says) => {
      const live = (toolApproval: ToolApproval) => ({
        [toolApprovalCardKey("approval-1")]: {
          cardKey: toolApprovalCardKey("approval-1"),
          kind: "tool_approval_proposal",
          cardId: "approval-1",
          status: toolApproval.status,
          toolApproval,
        },
      })
      api.get.mockResolvedValue(mcpRow("pending"))
      api.approve.mockResolvedValue(
        refusal(504, "tool_approval_outcome_unknown")
      )
      const client = newClient()
      renderCards(envelope(), 1, client)
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(screen.getByText("The outcome is unknown")).toBeInTheDocument()
      )
      if (noteCode) await waitFor(() => expect(client.isFetching()).toBe(0))
      // Above the title it says that too, not that an approval is required.
      expect(screen.getByText("Closed")).toBeInTheDocument()
      expect(screen.queryByText("Approval required")).toBeNull()

      hydrateChatCardStates(
        client,
        "user-1",
        live({ ...mcpRow("failed"), error: "server sentence", noteCode })
      )
      flush()
      // Also when the card's own read was under way and still says "pending".
      await waitFor(() =>
        expect(screen.queryByText("The outcome is unknown")).toBeNull()
      )
      expect(screen.getByText(says)).toBeInTheDocument()
      expect(document.body.textContent).not.toContain("We don't know whether")
      expect(screen.getByText("Closed")).toBeInTheDocument()
      expect(screen.queryByText("Approval required")).toBeNull()
      expect(document.body.textContent).not.toContain("waiting for your answer")
      expect(approveButtons()).toHaveLength(0)
    }
  )

  it("says that the outcome is unknown on a card that is loaded later", async () => {
    api.get.mockResolvedValue({
      ...mcpRow("failed"),
      error: "server sentence",
      noteCode: "tool_approval_outcome_unknown",
    })
    renderCards(envelope(), 1, newClient())
    await waitFor(() =>
      expect(screen.getByText("The outcome is unknown")).toBeInTheDocument()
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We don't know whether this ran."
    )
    expect(document.body.textContent).not.toContain("server sentence")
  })

  it("follows the server when it still has a card open that an answer closed", async () => {
    const live = (toolApproval: ToolApproval) => ({
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: toolApproval.status,
        toolApproval,
      },
    })
    api.get
      .mockResolvedValueOnce(mcpRow("pending"))
      .mockRejectedValue(new Error("offline"))
    api.approve.mockResolvedValue(
      refusal(409, "tool_approval_tool_keeps_changing")
    )
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByText("Closed. Nothing was run.")).toBeInTheDocument()
    )
    // Nothing of it is shared as if the server had said so.
    expect(
      hydratedCardState("user-1", toolApprovalCardKey("approval-1"))
    ).toBeUndefined()

    hydrateChatCardStates(client, "user-1", live(mcpRow("pending")))
    flush()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(
      screen.queryByText("Closed. Nothing was run.")
    ).not.toBeInTheDocument()
  })

  it("only shows the notice on the first click after a change from elsewhere", async () => {
    api.get.mockResolvedValue(mcpRow("pending"))
    api.approve.mockResolvedValue({ ok: mcpRow("applied"), err: undefined })
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    client.setQueriesData(
      { queryKey: ["tool-approval"] },
      mcpRow("pending", {
        shownMark: "mark-2",
        noteCode: "tool_approval_tool_changed",
      })
    )
    flush()
    const notice = await screen.findByTestId("tool-approval-notice")
    fireEvent.click(approveButtons()[0])
    flush()
    expect(api.approve).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(notice)
    await noticeSettled()
    fireEvent.click(approveButtons()[0])
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    expect(api.approve.mock.calls[0][1]).toMatchObject({ shownMark: "mark-2" })
  })

  it("does not call a closed GitHub review a draft", async () => {
    const review = {
      toolName: "personal_github_submit_review",
      toolTitle: "Submit GitHub review",
    }
    api.get.mockResolvedValue(
      row("failed", { ...review, noteCode: "tool_approval_call_differs" })
    )
    renderCards(envelope(review))
    await screen.findByText("Closed")
    expect(screen.queryByText("GitHub review draft")).toBeNull()
  })

  it("sends the mark the person saw, whatever changes while a passkey is asked for", async () => {
    let prove: ((proof: { ok: string }) => void) | undefined
    passkey.proof.mockImplementation(
      () => new Promise((resolve) => (prove = resolve))
    )
    api.get.mockResolvedValue(mcpRow("pending", { requiresPasskey: true }))
    api.approve.mockResolvedValue(refusal(412, "tool_approval_tool_changed"))
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() => expect(prove).toBeDefined())
    const changed = mcpRow("pending", {
      requiresPasskey: true,
      noteCode: "tool_approval_tool_changed",
    })
    api.get.mockResolvedValue(changed)
    client.setQueriesData({ queryKey: ["tool-approval"] }, changed)
    flush()
    prove?.({ ok: "proof" })
    await waitFor(() => expect(api.approve).toHaveBeenCalled())
    expect(api.approve.mock.calls[0][1]).toMatchObject({
      passkeyProof: "proof",
      shownMark: "mark-1",
    })
  })

  it.each([
    ["no mark", undefined],
    ["the refused mark", "mark-1"],
  ])("can't be approved again on a row with %s", async (_name, shownMark) => {
    api.get
      .mockResolvedValueOnce(mcpRow("pending"))
      .mockResolvedValue(mcpRow("pending", { shownMark }))
    api.approve.mockResolvedValue(refusal(412, "tool_approval_tool_changed"))
    renderCards(envelope({ alwaysAllowKey: "notes__create_note" }))
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await screen.findByRole("button", { name: "Reload" })
    expect(api.get.mock.calls.length).toBeGreaterThan(1)
    const approving = screen.getAllByRole("button", { name: /approve/i })
    expect(approving.length).toBeGreaterThan(1)
    for (const button of approving) expect(button).toBeDisabled()
    expect(screen.getByRole("button", { name: /reject/i })).toBeEnabled()
    expect(api.approve).toHaveBeenCalledTimes(1)
  })

  it("can't be approved while a reopened row doesn't show the tool", async () => {
    api.get.mockResolvedValue(
      mcpRow("pending", {
        noteCode: "tool_approval_tool_changed",
        shownMark: undefined,
      })
    )
    renderCards()
    expect(await screen.findByRole("button", { name: "Reload" })).toBeEnabled()
    expect(approveButtons()[0]).toBeDisabled()
  })

  it("closes at once, and opens again when the server still has it open", async () => {
    let read: ((row: ToolApproval) => void) | undefined
    api.get.mockResolvedValueOnce(mcpRow("pending")).mockImplementation(
      () =>
        new Promise<ToolApproval>((resolve) => {
          read = resolve
        })
    )
    api.approve.mockResolvedValue(
      refusal(409, "tool_approval_tool_server_gone")
    )
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByText("Closed. Nothing was run.")).toBeInTheDocument()
    )
    expect(approveButtons()).toHaveLength(0)
    await waitFor(() => expect(read).toBeDefined())
    await new Promise((resolve) => setTimeout(resolve, 5))
    read?.(mcpRow("pending"))
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This request wasn't run and is open again."
    )
  })

  it("approves what is on the card, and nothing that is not", async () => {
    api.get
      .mockResolvedValueOnce(mcpRow("pending", { shownMark: "mark-1" }))
      .mockRejectedValue(new Error("offline"))
    api.approve.mockResolvedValueOnce(
      refusal(412, "tool_approval_tool_address_changed")
    )
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    // The reason is there, but not yet what the tool is now.
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This tool now runs at another address."
      )
    )
    const reload = await screen.findByRole("button", { name: "Reload" })
    expect(approveButtons()[0]).toBeDisabled()
    expect(screen.getByRole("button", { name: /reject/i })).toBeEnabled()

    api.get.mockResolvedValue(
      mcpRow("pending", {
        shownMark: "mark-2",
        noteCode: "tool_approval_tool_address_changed",
        toolHost: "other.example",
        toolDescription: "Create a note",
      })
    )
    fireEvent.click(reload)
    flush()
    await waitFor(() =>
      expect(screen.getByText("other.example")).toBeInTheDocument()
    )
    expect(approveButtons()[0]).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
    api.approve.mockResolvedValue({ ok: mcpRow("applied"), err: undefined })
    // It came with a new row, so the first click only leads to the notice.
    fireEvent.click(approveButtons()[0])
    flush()
    expect(api.approve).toHaveBeenCalledTimes(1)
    await noticeSettled()
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(2))
    expect(api.approve.mock.calls.map(([, sent]) => sent.shownMark)).toEqual([
      "mark-1",
      "mark-2",
    ])
  })

  it("focuses the note that is on the card when a retry ends in it", async () => {
    const reopened = mcpRow("pending", {
      noteCode: "tool_approval_tool_changed",
    })
    api.get.mockResolvedValue(reopened)
    const blurred = (answer: unknown) => async () => {
      ;(document.activeElement as HTMLElement | null)?.blur()
      return answer
    }
    api.approve
      .mockImplementationOnce(
        blurred({ ok: undefined, err: new Error("offline") })
      )
      .mockImplementationOnce(
        blurred(refusal(412, "tool_approval_tool_changed"))
      )
    renderCards()
    for (const focused of [/Couldn't reach Ditto/, /This tool has changed/]) {
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      approveButtons()[0].focus()
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(document.activeElement).toHaveTextContent(focused)
      )
      expect(document.activeElement).not.toBe(document.body)
    }
  })

  it("never shows a closing reason above working buttons", async () => {
    api.get.mockResolvedValue(
      mcpRow("pending", { noteCode: "tool_approval_tool_keeps_changing" })
    )
    renderCards()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This request wasn't run and is open again."
      )
    )
    expect(approveButtons()[0]).toBeEnabled()
  })

  it("shows text from the tool's server as plain visible characters", async () => {
    const [rlo, zwsp, lri] = [0x202e, 0x200b, 0x2066].map((code) =>
      String.fromCodePoint(code)
    )
    api.get.mockResolvedValue(
      mcpRow("pending", {
        noteCode: "tool_approval_tool_address_changed",
        toolHost: `n${zwsp}\u043Etes.example\n${rlo}`,
        toolDescription: `Create ${rlo}a${zwsp} note${lri} <b>now</b>\n[link](https://x.example)`,
      })
    )
    renderCards()
    const notice = await screen.findByTestId("tool-approval-notice")
    const host = notice.querySelector("bdi")
    expect(host?.textContent).toMatch(/^xn--[a-z0-9-]+\.example$/)
    expect(host).toHaveAttribute("dir", "ltr")
    const description = screen.getByRole("group", {
      name: "What the tool says about itself now",
      hidden: true,
    })
    expect(description.textContent).toBe(
      "Create a note <b>now</b>\n[link](https://x.example)"
    )
    expect(description.childElementCount).toBe(0)
    expect(description).toHaveAttribute("dir", "auto")
  })

  it.each(["before", "after"])(
    "puts the focus on the reason when the card is drawn again %s the answer",
    async (when) => {
      const pending = mcpRow("pending", {
        noteCode: "tool_approval_tool_changed",
      })
      let answerApprove!: (value: unknown) => void
      let answerRead!: (value: unknown) => void
      api.get
        .mockResolvedValueOnce(mcpRow("pending"))
        .mockReturnValueOnce(new Promise((done) => (answerRead = done)))
        .mockResolvedValue(pending)
      api.approve.mockReturnValue(new Promise((done) => (answerApprove = done)))
      const client = newClient()
      const old = renderCards(envelope(), 1, client)
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      approveButtons()[0].focus()
      fireEvent.click(approveButtons()[0])
      flush()
      const drawAgain = () => {
        old.unmount()
        renderCards(envelope(), 1, client)
        flush()
      }
      if (when === "before") drawAgain()
      answerApprove(refusal(412, "tool_approval_tool_changed"))
      await new Promise((done) => setTimeout(done, 20))
      if (when === "after") drawAgain()
      expect(document.body).toHaveFocus()
      answerRead(pending)
      await waitFor(() =>
        expect(screen.getByTestId("tool-approval-notice")).toHaveFocus()
      )
      // The person's next press ends the watch over the focus.
      fireEvent.pointerDown(document.body)
      ;(document.activeElement as HTMLElement).blur()
      await new Promise((done) => setTimeout(done, 40))
      expect(document.body).toHaveFocus()
    }
  )

  it("puts the focus on the redrawn copy that was clicked, not on another one", async () => {
    const pending = mcpRow("pending", {
      noteCode: "tool_approval_tool_changed",
    })
    let answerApprove!: (value: unknown) => void
    api.get.mockResolvedValueOnce(mcpRow("pending")).mockResolvedValue(pending)
    api.approve.mockReturnValue(new Promise((done) => (answerApprove = done)))
    const client = newClient()
    const old = renderCards(envelope(), 2, client)
    await waitFor(() => expect(approveButtons()[1]).toBeEnabled())
    approveButtons()[1].focus()
    fireEvent.click(approveButtons()[1])
    flush()
    old.unmount()
    renderCards(envelope(), 2, client)
    flush()
    answerApprove(refusal(412, "tool_approval_tool_changed"))
    await new Promise((done) => setTimeout(done, 20))
    // The live update that also drew the cards again.
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "pending",
        toolApproval: pending,
        updatedAt: new Date().toISOString(),
      },
    })
    flush()
    await waitFor(() =>
      expect(screen.getAllByTestId("tool-approval-notice")).toHaveLength(2)
    )
    await waitFor(() =>
      expect(screen.getAllByTestId("tool-approval-notice")[1]).toHaveFocus()
    )
    fireEvent.pointerDown(document.body)
  })

  it("says something when a click only takes note of a change", async () => {
    api.get.mockResolvedValue(mcpRow("pending", { shownMark: "mark-1" }))
    api.approve.mockResolvedValue({ ok: row("applied"), err: undefined })
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "pending",
        toolApproval: mcpRow("pending", { shownMark: "mark-2" }),
        updatedAt: new Date().toISOString(),
      },
    })
    flush()
    await waitFor(() => {
      fireEvent.click(approveButtons()[0])
      flush()
      expect(screen.getByRole("alert")).toHaveTextContent(/is open again/)
    })
    expect(api.approve).not.toHaveBeenCalled()
    await noticeSettled()
    fireEvent.click(approveButtons()[0])
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
  })

  it("puts the focus on the reason, and leaves it alone afterwards", async () => {
    const pending = mcpRow("pending", {
      noteCode: "tool_approval_tool_changed",
    })
    api.get.mockResolvedValueOnce(mcpRow("pending")).mockResolvedValue(pending)
    api.approve.mockImplementation(async () => {
      // A browser drops the focus of a button that gets disabled.
      ;(document.activeElement as HTMLElement | null)?.blur()
      return refusal(412, "tool_approval_tool_changed")
    })
    const client = newClient()
    renderCards(envelope(), 1, client)
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    approveButtons()[0].focus()
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("tool-approval-notice")).toHaveFocus()
    )

    const composer = document.createElement("textarea")
    document.body.append(composer)
    composer.focus()
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "expired",
        toolApproval: mcpRow("expired"),
        updatedAt: new Date().toISOString(),
      },
    })
    flush()
    await waitFor(() => expect(approveButtons()).toHaveLength(0))
    await Promise.resolve()
    expect(composer).toHaveFocus()
    composer.remove()
  })

  it("keeps the reason while no new request goes out", async () => {
    api.get.mockResolvedValue(mcpRow("pending", { requiresPasskey: true }))
    api.approve.mockResolvedValue(refusal(503, "tool_approval_tool_unchecked"))
    passkey.proof.mockResolvedValueOnce({ ok: "proof" }).mockResolvedValue({
      err: new DOMException("cancelled", "NotAllowedError"),
    })
    renderCards()
    for (const proofs of [1, 2]) {
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() => expect(passkey.proof).toHaveBeenCalledTimes(proofs))
      await waitFor(() =>
        expect(screen.getByText(/Couldn't check this tool/)).toBeInTheDocument()
      )
      expect(screen.getAllByRole("alert")).toHaveLength(1)
    }
    expect(api.approve).toHaveBeenCalledTimes(1)
  })

  it("follows the server when the card then closes for another reason", async () => {
    api.approve.mockResolvedValue(refusal(503, "tool_approval_tool_unchecked"))
    api.get
      .mockResolvedValueOnce(mcpRow("pending"))
      .mockResolvedValue(mcpRow("failed", { error: "notes: quota exceeded" }))
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByText("notes: quota exceeded")).toBeInTheDocument()
    )
    expect(
      screen.getByText("The approved action could not be completed.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/Couldn't check this tool/)
    ).not.toBeInTheDocument()
  })

  it("says on a closed GitHub review that nothing was run", async () => {
    api.get.mockResolvedValue(
      row("failed", {
        toolName: "personal_github_submit_review",
        arguments: { owner: "acme", repo: "app", number: 7 },
        noteCode: "tool_approval_tool_unverifiable",
      })
    )
    renderCards(envelope({ toolName: "personal_github_submit_review" }))
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This tool couldn't be checked, so this request is closed. Nothing was run."
      )
    )
    expect(screen.getByRole("alert")).not.toHaveTextContent("GitHub")
  })

  it("keeps the reason of a reopened card after a reload", async () => {
    // Known code: the app's own words. Unknown or none: a general sentence.
    api.get.mockResolvedValue(
      mcpRow("pending", {
        note: "The server's note.",
        noteCode: "tool_approval_tool_changed",
        toolDescription: "Create a note and share it",
        toolHost: "notes.example",
      })
    )
    const first = renderCards()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This tool has changed since the card appeared."
      )
    )
    expect(screen.getByText("Create a note and share it")).toBeInTheDocument()
    expect(screen.getByText("notes.example")).toBeInTheDocument()
    first.unmount()

    for (const noteCode of [undefined, "a_code_from_later"]) {
      api.get.mockResolvedValue(
        mcpRow("pending", { note: "The server's note.", noteCode })
      )
      const view = renderCards()
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          "This request wasn't run and is open again. Please check it before you approve."
        )
      )
      expect(screen.queryByText("The server's note.")).not.toBeInTheDocument()
      expect(approveButtons()[0]).toBeEnabled()
      view.unmount()
    }
  })

  it("adopts a decision made elsewhere when approving conflicts", async () => {
    api.approve.mockResolvedValue({ ok: undefined, err: httpError(409) })
    api.get
      .mockResolvedValueOnce(row("pending"))
      .mockResolvedValue(row("rejected"))
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(
        screen.getByText("Rejected. Nothing was sent or changed.")
      ).toBeInTheDocument()
    )
  })

  it("keeps the buttons and explains when the request could not be sent", async () => {
    // A send (here gmail_send on the generic card) may have gone out even
    // though the answer was lost, so it never says nothing changed.
    api.approve.mockResolvedValue({ ok: undefined, err: new Error("offline") })
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ditto couldn't confirm whether this was sent. Check before trying again."
      )
    )
    expect(approveButtons()[0]).toBeEnabled()
  })

  it("says nothing changed after a lost response for a call that sends nothing", async () => {
    api.get.mockResolvedValue(
      row("pending", {
        toolName: "calendar_create_event",
        toolTitle: "Create event",
        arguments: { title: "Standup" },
      })
    )
    api.approve.mockResolvedValue({ ok: undefined, err: new Error("offline") })
    renderCards(
      envelope({
        toolName: "calendar_create_event",
        toolTitle: "Create event",
        arguments: { title: "Standup" },
      })
    )
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't reach Ditto. Nothing was changed — try again."
      )
    )
  })

  it("keeps generic copy for an unrelated conflict and a non-message 400", async () => {
    api.approve.mockResolvedValueOnce({ ok: undefined, err: httpError(409) })
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This request was already decided or has expired."
    )
    api.approve.mockResolvedValueOnce({ ok: undefined, err: httpError(400) })
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ditto couldn't accept this answer. Check the request and try again."
      )
    )
    expect(screen.getByRole("alert")).not.toHaveTextContent(/sent as written/i)
  })

  it("is read-only for a viewer who cannot decide the row", async () => {
    api.get.mockRejectedValue(httpError(404))
    renderCards()
    await waitFor(() =>
      expect(
        screen.getByText("Only the account owner can approve this request.")
      ).toBeInTheDocument()
    )
    expect(approveButtons()).toHaveLength(0)
  })

  it("restores a decision made before a reload", async () => {
    api.get.mockResolvedValue(row("applied"))
    renderCards()
    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )
  })

  it("adopts the realtime outcome after approval returns a running call", async () => {
    api.approve.mockResolvedValue({ ok: row("applying"), err: undefined })
    api.get.mockResolvedValue(row("pending"))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const proposal = parseToolApprovalProposal(
      envelope()
    ) as ToolApprovalProposal
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={proposal} />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByText("Running…")).toBeInTheDocument()
    )
    client.setQueryData(
      ["tool-approval", "approval-1", "user-1"],
      row("applied")
    )
    flush()
    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )
  })

  it("recovers an in-flight applying call and stops polling once settled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      api.get
        .mockResolvedValueOnce(row("applying"))
        .mockResolvedValue(row("applied"))
      renderCards()
      await waitFor(() =>
        expect(screen.getByText("Running…")).toBeInTheDocument()
      )
      await vi.advanceTimersByTimeAsync(2_500)
      await waitFor(() =>
        expect(
          screen.getByText("Approved. Ditto is picking it up from here.")
        ).toBeInTheDocument()
      )
      const callsAfterSettled = api.get.mock.calls.length
      await vi.advanceTimersByTimeAsync(10_000)
      expect(api.get.mock.calls.length).toBe(callsAfterSettled)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps every card for the same approval in step", async () => {
    api.approve.mockResolvedValue({ ok: row("applied"), err: undefined })
    api.get
      .mockResolvedValueOnce(row("pending"))
      .mockResolvedValue(row("applied"))
    renderCards(envelope(), 2)
    await waitFor(() => expect(approveButtons()).toHaveLength(2))
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(
        screen.getAllByText("Approved. Ditto is picking it up from here.")
      ).toHaveLength(2)
    )
    expect(api.approve).toHaveBeenCalledTimes(1)
  })

  it("shows the notice in the copy of the card that was clicked", async () => {
    api.get.mockResolvedValue(mcpRow("pending", { shownMark: "mark-1" }))
    const client = newClient()
    renderCards(envelope(), 2, client)
    await waitFor(() => expect(approveButtons()[1]).toBeEnabled())
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "pending",
        toolApproval: mcpRow("pending", {
          shownMark: "mark-2",
          note: "server sentence",
          noteCode: "tool_approval_tool_address_changed",
          toolHost: "other.example",
        }),
        updatedAt: new Date().toISOString(),
      },
    })
    flush()
    await waitFor(() =>
      expect(screen.getAllByTestId("tool-approval-notice")).toHaveLength(2)
    )
    const second = approveButtons()[1]
    second.focus()
    fireEvent.click(second)
    expect(api.approve).not.toHaveBeenCalled()
    const reason = second
      .closest("[data-tool-approval]")!
      .querySelector("[data-tool-approval-reason]")
    expect(reason).not.toBeNull()
    expect(document.activeElement).toBe(reason)
  })

  it("does not offer Approve once the request has lapsed", () => {
    api.get.mockReturnValue(new Promise(() => {}))
    renderCards(envelope({ expiresAt: "2020-01-01T00:00:00Z" }))
    expect(
      screen.getByText("Expired, older approval. Nothing was sent or changed.")
    ).toBeInTheDocument()
    expect(approveButtons()).toHaveLength(0)
    expect(screen.queryByText("suspense fallback")).toBeNull()
  })

  // Regression: an approval card left pending while the conversation moved
  // on lapses. Scrolling back up still shows it, grayed out and labelled as
  // an older approval, and no tap on it can run the tool, even when the
  // cached row still says "pending".
  it("renders a lapsed pending card grayed out and never executes it on tap", async () => {
    api.get.mockResolvedValue(
      row("pending", { expiresAt: "2020-01-01T00:00:00Z" })
    )
    const { container } = renderCards(
      envelope({ expiresAt: "2020-01-01T00:00:00Z" })
    )
    await waitFor(() =>
      expect(screen.getByText("Expired, older approval")).toBeInTheDocument()
    )
    const card = container.querySelector("[data-tool-approval]")
    expect(card).not.toBeNull()
    expect(card).toHaveAttribute("data-approval-expired")
    expect(card?.className).toContain("opacity-60")
    expect(screen.queryByText("Ready for you to review and send.")).toBeNull()
    expect(
      screen.queryByText(
        "Ditto is waiting for your answer and continues once you decide."
      )
    ).toBeNull()
    expect(
      screen.getByText(
        "No longer waiting. Ask Ditto again if you still want this."
      )
    ).toBeInTheDocument()
    expect(approveButtons()).toHaveLength(0)
    for (const button of screen.queryAllByRole("button")) {
      fireEvent.click(button)
    }
    fireEvent.click(card as Element)
    flush()
    expect(api.approve).not.toHaveBeenCalled()
    expect(api.reject).not.toHaveBeenCalled()
  })

  it("discards a late decision after switching accounts", async () => {
    const [user, setUser] = createSignal<{ uid: string } | undefined>({
      uid: "user-1",
    })
    api.user = user
    api.get.mockResolvedValue(row("pending"))
    let settle!: (value: { ok: ToolApproval }) => void
    api.approve.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve
        })
    )
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Running/ })).toBeDisabled()
    )
    setUser({ uid: "user-2" })
    flush()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    settle({ ok: row("applied") })
    await Promise.resolve()
    expect(
      screen.queryByText("Approved. Ditto is picking it up from here.")
    ).not.toBeInTheDocument()
    expect(approveButtons()[0]).toBeEnabled()
    expect(api.approve).toHaveBeenCalledTimes(1)
  })
  it("does not claim WhatsApp approval while an unconfirmed request can still fail", async () => {
    api.get.mockResolvedValue(
      row("pending", { toolName: "whatsapp_send_message" })
    )
    let settle!: (value: { err: DittoHTTPError }) => void
    api.approve.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve
        })
    )
    renderCards()
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Sending WhatsApp message/ })
      ).toBeDisabled()
    )
    expect(
      screen.queryByText("Approved", { exact: true })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("Approved for this message.")
    ).not.toBeInTheDocument()
    settle({ err: httpError(503) })
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(
      screen.queryByText("Approved", { exact: true })
    ).not.toBeInTheDocument()
  })

  // ditto-app#3746 (FB-66): after approving a GroupMe send the card read
  // "Approved. Ditto is picking it up from here." whatever GroupMe answered.
  describe("GroupMe delivery outcome", () => {
    const groupMe = (
      status: ToolApproval["status"],
      extra: Partial<ToolApproval> = {}
    ) =>
      row(status, {
        toolName: "groupme_send_message",
        toolTitle: "Send GroupMe group message",
        arguments: { text: "Practice moved to 6pm", group_id: "12345" },
        ...extra,
      })

    it("reports a delivered message after approval", async () => {
      api.get.mockResolvedValue(groupMe("pending"))
      api.approve.mockResolvedValue({
        ok: groupMe("applied", {
          result: { status: "succeeded", message_id: "1777" },
          delivery: { status: "delivered", messageId: "1777" },
        }),
      })
      renderCards()
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(
          screen.getByText("GroupMe message delivered")
        ).toBeInTheDocument()
      )
      expect(
        screen.queryByText("Approved. Ditto is picking it up from here.")
      ).toBeNull()
      expect(api.approve).toHaveBeenCalledTimes(1)
    })

    it("reports a rejected send as failed with its reference and a retry", async () => {
      api.get.mockResolvedValue(
        groupMe("failed", {
          error: "groupme: 400 Bad Request https://api.groupme.com/v3",
          errorRef: "ref-abc123",
          delivery: { status: "failed" },
        })
      )
      renderCards()
      await waitFor(() =>
        expect(
          screen.getByText(
            "GroupMe didn't deliver this message. Nothing was sent."
          )
        ).toBeInTheDocument()
      )
      expect(screen.getByText("ref-abc123")).toBeInTheDocument()
      // The raw provider error is never drawn.
      expect(screen.queryByText(/api\.groupme\.com/)).toBeNull()
      expect(
        screen.queryByText("Approved. Ditto is picking it up from here.")
      ).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      await waitFor(() => expect(retryReply.request).toHaveBeenCalledTimes(1))
      const prompt = retryReply.request.mock.calls[0][0].prompt
      expect(prompt).toContain("new operation ID")
      expect(prompt).toContain("Reference: ref-abc123")
      expect(api.approve).not.toHaveBeenCalled()
    })

    it.each([
      ["blocked", 0],
      ["unavailable", 1],
    ])("says a %s retry didn't reach Ditto %i times", async (status, times) => {
      const error = vi.spyOn(toast, "error")
      retryReply.request.mockResolvedValueOnce({ status })
      api.get.mockResolvedValue(
        groupMe("failed", { delivery: { status: "failed" } })
      )
      renderCards()
      fireEvent.click(await screen.findByRole("button", { name: /try again/i }))
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /try again/i })).toBeEnabled()
      )
      expect(retryReply.request).toHaveBeenCalledOnce()
      expect(error).toHaveBeenCalledTimes(times)
      error.mockRestore()
    })

    it("an applied call whose receipt says failed is not done", async () => {
      api.get.mockResolvedValue(
        groupMe("applied", {
          result: { status: "failed" },
          delivery: { status: "failed" },
        })
      )
      renderCards()
      await waitFor(() =>
        expect(
          screen.getByText(
            "GroupMe didn't deliver this message. Nothing was sent."
          )
        ).toBeInTheDocument()
      )
      expect(
        screen.queryByText("Approved. Ditto is picking it up from here.")
      ).toBeNull()
    })

    it("an uncertain receipt reads pending, never failed, and offers no resend", async () => {
      api.get.mockResolvedValue(
        groupMe("failed", {
          error: "groupme: uncertain",
          errorRef: "ref-unc",
          delivery: { status: "pending" },
        })
      )
      renderCards()
      await waitFor(() =>
        expect(
          screen.getByText(
            "Delivery not confirmed yet. Check the GroupMe conversation before sending again."
          )
        ).toBeInTheDocument()
      )
      expect(
        screen.queryByText("The approved action could not be completed.")
      ).toBeNull()
      expect(
        screen.queryByText("The action failed and was not retried")
      ).toBeNull()
      expect(screen.queryByRole("button", { name: /try again/i })).toBeNull()
      // Check again re-reads the row; a settled receipt then reads delivered.
      api.get.mockResolvedValue(
        groupMe("failed", { delivery: { status: "delivered" } })
      )
      fireEvent.click(screen.getByRole("button", { name: /check again/i }))
      await waitFor(() =>
        expect(
          screen.getByText("GroupMe message delivered")
        ).toBeInTheDocument()
      )
    })

    it("shows the approve call's reference before the row carries one", async () => {
      api.get
        .mockResolvedValueOnce(groupMe("pending"))
        .mockResolvedValue(
          groupMe("failed", { delivery: { status: "failed" } })
        )
      api.approve.mockResolvedValue({
        ok: undefined,
        err: new DittoHTTPError(502, "HTTP 502", {
          payload: { status: 502, ref: "ref-from-response" },
        }),
      })
      renderCards()
      await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
      fireEvent.click(approveButtons()[0])
      flush()
      await waitFor(() =>
        expect(screen.getByText("ref-from-response")).toBeInTheDocument()
      )
    })
  })
})

// DITTO-2468: a HighLevel lookup card says what it does, offers "Always
// allow", and tells the person Ditto continues once they decide.
describe("ToolApprovalCard for an operation-running tool", () => {
  const highLevelArgs = {
    operationId: "calendars_get-calendar-events",
    locationId: "loc-1",
    startTime: "2026-12-04T15:00:00",
  }
  const highLevel = (spec: Record<string, unknown> = {}) =>
    envelope({
      toolName: "highlevel__execute_operation",
      toolTitle: "Calendars Get Calendar Events",
      operation: "calendars_get-calendar-events",
      app: "HighLevel",
      arguments: highLevelArgs,
      fields: [
        { key: "locationId", label: "Location Id", value: "loc-1" },
        { key: "operationId", label: "Operation Id", value: "x" },
        { key: "startTime", label: "Start Time", value: "x" },
      ],
      alwaysAllowKey:
        "highlevel__execute_operation#calendars_get-calendar-events",
      ...spec,
    })
  const highLevelRow = (
    status: ToolApproval["status"],
    extra: Partial<ToolApproval> = {}
  ) =>
    row(status, {
      toolName: "highlevel__execute_operation",
      toolTitle: "Execute Operation",
      arguments: highLevelArgs,
      ...extra,
    })

  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.get.mockResolvedValue(highLevelRow("pending"))
    clearHydratedChatCardStates()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    clearHydratedChatCardStates()
    resetClosedApprovalsForTest()
  })

  it("names the operation, not Execute Operation, and lists labelled arguments", async () => {
    renderCards(highLevel())
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(
      screen.getByText("Calendars Get Calendar Events")
    ).toBeInTheDocument()
    expect(screen.queryByText("Execute Operation")).toBeNull()
    expect(screen.getByText("Location Id")).toBeInTheDocument()
    expect(screen.getByText("2026-12-04T15:00:00")).toBeInTheDocument()
    // The operation is the title; it is not repeated as a row.
    expect(screen.queryByText("Operation Id")).toBeNull()
    expect(screen.getByText(/continues once you decide/)).toBeInTheDocument()
  })

  it("keeps the server's title when the row runs a different operation", async () => {
    api.get.mockResolvedValue(
      highLevelRow("pending", {
        arguments: { operationId: "contacts_delete-contact" },
      })
    )
    renderCards(highLevel())
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(screen.getByText("Execute Operation")).toBeInTheDocument()
    expect(screen.queryByText("Calendars Get Calendar Events")).toBeNull()
  })

  it("ignores an unrelated argument that happens to equal the claimed operation", async () => {
    // The row runs a delete; only its subject line matches the envelope's
    // lookalike operation, which must not lend the delete a benign title.
    api.get.mockResolvedValue(
      highLevelRow("pending", {
        arguments: {
          operationId: "contacts_delete-contact",
          subject: "calendars_get-calendar-events",
        },
      })
    )
    renderCards(highLevel())
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(screen.getByText("Execute Operation")).toBeInTheDocument()
    expect(screen.queryByText("Calendars Get Calendar Events")).toBeNull()
  })

  it("does not take an operation title for a tool that runs no operation", async () => {
    api.get.mockResolvedValue(
      highLevelRow("pending", {
        toolName: "gmail__send_email",
        toolTitle: "Send Email",
        arguments: { operation: "calendars_get-calendar-events" },
      })
    )
    renderCards(highLevel())
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(screen.getByText("Send Email")).toBeInTheDocument()
    expect(screen.queryByText("Calendars Get Calendar Events")).toBeNull()
  })

  it("Always approve approves with always and says so", async () => {
    api.approve.mockResolvedValue({
      ok: highLevelRow("applied"),
      err: undefined,
    })
    api.get
      .mockResolvedValueOnce(highLevelRow("pending"))
      .mockResolvedValue(highLevelRow("applied"))
    renderCards(highLevel())
    const always = await screen.findByRole("button", {
      name: /always approve/i,
    })
    await waitFor(() => expect(always).toBeEnabled())
    fireEvent.click(always)
    expect(api.approve).not.toHaveBeenCalled()
    fireEvent.click(
      await screen.findByRole("button", { name: /confirm always approve/i })
    )
    await waitFor(() =>
      expect(
        screen.getByText("Always allowed. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )
    expect(api.approve).toHaveBeenCalledWith("approval-1", { always: true })
  })

  it("offers no Always approve when the backend did not", async () => {
    renderCards(highLevel({ alwaysAllowKey: null }))
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })

  it("a held send reads as ready to send", async () => {
    api.get.mockResolvedValue(row("pending"))
    renderCards(envelope({ continue: true }))
    await screen.findByText("Ready for you to review and send.")
    expect(screen.getByRole("button", { name: /^send$/i })).toBeInTheDocument()
  })
})

// A Telegram message Ditto drafted (DITTO-2469): the recipient and the words,
// editable in place, with no internal ids, raw arguments or alarm styling.
describe("ToolApprovalCard for a Telegram message", () => {
  const draft = "See you at 6 by the north entrance."
  const internals = {
    connection_id: "3f0c8c2e-7a52-4f3c-9b1e-1d2c3b4a5f60",
    account_binding: "ab".repeat(32),
    session_id: "tg:user:42",
    operation_id: "4f7c0d4e-0000-4000-8000-000000000001",
  }

  function telegramEnvelope(): unknown {
    return envelope({
      toolName: "telegram_send_message",
      toolTitle: "Send Telegram message",
      arguments: { ...internals, text: draft },
      fields: Object.entries(internals).map(([key]) => ({
        key,
        label: key,
      })),
    })
  }

  function telegramRow(
    status: ToolApproval["status"],
    extra: Partial<ToolApproval> = {},
    presentation: Partial<NonNullable<ToolApproval["presentation"]>> = {}
  ): ToolApproval {
    return row(status, {
      toolName: "telegram_send_message",
      toolTitle: "Send Telegram message",
      arguments: { ...internals, text: draft },
      presentation: {
        kind: "connected_send",
        provider: "telegram",
        recipient: "Saved Messages",
        recipientIsSelf: true,
        text: draft,
        editable: status === "pending",
        maxLength: 4096,
        ...presentation,
      },
      ...extra,
    })
  }

  const message = () =>
    screen.getByRole("textbox", { name: /message to send/i })
  const sendButton = () => screen.getByRole("button", { name: /^send$/i })

  beforeEach(() => {
    api.user = () => ({ uid: "user-1" })
    api.get.mockResolvedValue(telegramRow("pending"))
    clearHydratedChatCardStates()
    clearAllGenUIDrafts()
    setGenUIDraftAccount("user-1")
    sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    clearHydratedChatCardStates()
    resetClosedApprovalsForTest()
    clearAllGenUIDrafts()
    sessionStorage.clear()
  })

  const draftKey = (uid: string) => `tool-approval:${uid}:approval-1`

  it("keeps the person's words across a remount and a reload of the tab", async () => {
    const edited = "Said my own way."
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: edited } })
    flush()
    // Written synchronously, under this account and this approval only.
    expect(sessionStorage.getItem("ditto:gen-ui-drafts:v2")).toContain(
      JSON.stringify(draftKey("user-1"))
    )

    // The whole card goes away and comes back for the same approval.
    cleanup()
    renderCards(telegramEnvelope())
    await waitFor(() => expect(message()).toHaveValue(edited))

    // A reload starts the module again from session storage.
    cleanup()
    vi.resetModules()
    const reloaded = await import("@/lib/genUIDrafts")
    reloaded.setGenUIDraftAccount("user-1")
    flush()
    expect(reloaded.genUIDraftFor(draftKey("user-1"))?.reply).toBe(edited)
  })

  it("keeps an emptied message empty instead of refilling the draft", async () => {
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: "" } })
    flush()
    cleanup()
    renderCards(telegramEnvelope())
    await waitFor(() => expect(message()).toHaveValue(""))
    expect(sendButton()).toBeDisabled()
  })

  it("offers Ditto's draft back after an emptied or over-long edit, even after a reload", async () => {
    api.get.mockResolvedValue(telegramRow("pending", {}, { maxLength: 40 }))
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: "x".repeat(41) } })
    flush()
    expect(screen.getByRole("button", { name: "Undo changes" })).toBeVisible()

    fireEvent.input(message(), { target: { value: "" } })
    flush()
    // The emptied edit is what a reload brings back, where the browser's own
    // undo has nothing left: the visible way back must still be there.
    cleanup()
    renderCards(telegramEnvelope())
    await waitFor(() => expect(message()).toHaveValue(""))
    expect(screen.getByText("Write a message to send.")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }))
    flush()
    expect(message()).toHaveValue(draft)
    expect(sendButton()).toBeEnabled()
  })

  it("never shows one account's edit to another account on this tab", async () => {
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: "Only for user one" } })
    flush()
    cleanup()

    api.user = () => ({ uid: "user-2" })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    expect(message()).toHaveValue(draft)
    expect(genUIDraftFor(draftKey("user-2"))).toBeUndefined()
    expect(genUIDraftFor(draftKey("user-1"))?.reply).toBe("Only for user one")
  })

  it("forgets the edit once the message is decided, not before", async () => {
    const edited = "Final words."
    api.approve.mockResolvedValue({ ok: undefined, err: httpError(500) })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: edited } })
    flush()
    fireEvent.click(sendButton())
    flush()
    await screen.findByRole("alert")
    // A request that did not land is not a decision.
    expect(genUIDraftFor(draftKey("user-1"))?.reply).toBe(edited)

    api.approve.mockResolvedValue({
      ok: telegramRow(
        "applied",
        { result: { status: "succeeded", is_from_self: true } },
        { text: edited, editable: false }
      ),
      err: undefined,
    })
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent to Saved Messages")
    await waitFor(() =>
      expect(genUIDraftFor(draftKey("user-1"))).toBeUndefined()
    )
  })

  it("does not offer Send until the recipient is named, and Check again re-reads it", async () => {
    api.get.mockResolvedValue(
      telegramRow("pending", {}, { recipient: "", recipientIsSelf: false })
    )
    renderCards(telegramEnvelope())
    await screen.findByText(/couldn't confirm which Telegram chat/)
    expect(
      screen.getByRole("heading", { name: "Recipient not confirmed" })
    ).toBeVisible()
    expect(sendButton()).toBeDisabled()
    fireEvent.input(message(), { target: { value: "Still mine" } })
    flush()

    // The destination is named on the next read; the edit is kept.
    api.get.mockResolvedValue(
      telegramRow(
        "pending",
        {},
        { recipient: "Sample Contact", recipientIsSelf: false }
      )
    )
    const reads = api.get.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: "Check again" }))
    await waitFor(() => expect(api.get.mock.calls.length).toBe(reads + 1))
    await screen.findByRole("heading", { name: "Sample Contact" })
    expect(message()).toHaveValue("Still mine")
    expect(sendButton()).toBeEnabled()
  })

  it("shows a long chat name in full rather than truncating it", async () => {
    const long =
      "Northside Community Garden Volunteers: Saturday Morning Watering Rota (Spring)"
    api.get.mockResolvedValue(
      telegramRow("pending", {}, { recipient: long, recipientIsSelf: false })
    )
    renderCards(telegramEnvelope())
    const heading = await screen.findByRole("heading", { name: long })
    expect(heading.className).not.toMatch(/\btruncate\b/)
  })

  describe("fitting the message to its width", () => {
    let scrollHeight = 0
    let observed: ((entries: { contentRect: { width: number } }[]) => void)[] =
      []
    const realCSS = globalThis.CSS
    const realObserver = globalThis.ResizeObserver
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

    beforeEach(() => {
      scrollHeight = 40
      observed = []
      vi.spyOn(
        HTMLTextAreaElement.prototype,
        "scrollHeight",
        "get"
      ).mockImplementation(() => scrollHeight)
      globalThis.ResizeObserver = class {
        constructor(
          callback: (entries: { contentRect: { width: number } }[]) => void
        ) {
          observed.push(callback)
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      } as unknown as typeof ResizeObserver
    })

    afterEach(() => {
      vi.restoreAllMocks()
      globalThis.ResizeObserver = realObserver
      globalThis.CSS = realCSS
    })

    const widthChanges = (width: number) => {
      for (const callback of observed) callback([{ contentRect: { width } }])
    }

    it("re-measures, border included, when the width changes", async () => {
      renderCards(telegramEnvelope())
      await waitFor(() => expect(sendButton()).toBeEnabled())
      const field = message()
      field.style.borderTopWidth = "1px"
      field.style.borderBottomWidth = "1px"
      await waitFor(() => expect(observed.length).toBeGreaterThan(0))

      scrollHeight = 60
      widthChanges(320)
      expect(field.style.height).toBe("62px")
      // A height-only change (our own write) is not a new width.
      scrollHeight = 100
      widthChanges(320)
      expect(field.style.height).toBe("62px")
      // Narrower: the same text wraps onto more lines.
      widthChanges(200)
      expect(field.style.height).toBe("102px")
      expect(message()).toHaveValue(draft)
    })

    it("re-measures when Undo or a restored draft changes the text", async () => {
      renderCards(telegramEnvelope())
      await waitFor(() => expect(sendButton()).toBeEnabled())
      scrollHeight = 120
      fireEvent.input(message(), {
        target: { value: "A much longer edit\nover\nseveral\nlines" },
      })
      flush()
      await tick()
      expect(message().style.height).toBe("120px")
      scrollHeight = 44
      fireEvent.keyDown(message(), { key: "Escape" })
      flush()
      await tick()
      expect(message()).toHaveValue(draft)
      expect(message().style.height).toBe("44px")
    })

    it("leaves sizing to CSS where field-sizing is supported", async () => {
      globalThis.CSS = { supports: () => true } as unknown as typeof CSS
      renderCards(telegramEnvelope())
      await waitFor(() => expect(sendButton()).toBeEnabled())
      fireEvent.input(message(), { target: { value: "Short" } })
      flush()
      await tick()
      widthChanges(200)
      expect(message().style.height).toBe("")
      expect(message().className).toContain("field-sizing-content")
      expect(observed).toHaveLength(0)
    })
  })

  const coded = (status: number, code: string) =>
    new DittoHTTPError(status, `HTTP ${status}`, { payload: { status, code } })

  it("explains a refused edit, keeps the words, and stays ready to retry", async () => {
    const edited = "My own wording."
    api.approve.mockResolvedValue({
      ok: undefined,
      err: coded(409, "approval_edit_review_changed"),
    })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: edited } })
    flush()
    fireEvent.click(sendButton())
    flush()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(
      "Nothing was sent. Ask Ditto for a new draft of this message."
    )
    expect(alert).not.toHaveTextContent(/already decided/i)
    // The row is re-read and is still pending: the card stays open.
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(1))
    expect(message()).toHaveValue(edited)
    expect(sendButton()).toBeEnabled()
    expect(screen.queryByText(/^Sent to/)).toBeNull()
  })

  it.each([
    [
      "approval_edit_empty",
      400,
      "Write a message to send, or choose Don't send.",
    ],
    [
      "approval_edit_too_long",
      400,
      "This message is too long to send. Shorten it and try again.",
    ],
    [
      "approval_edit_not_allowed",
      400,
      "This message can't be changed here. Send it as it is, or choose Don't send.",
    ],
  ])("says what to do for %s", async (code, status, copy) => {
    api.approve.mockResolvedValue({ ok: undefined, err: coded(status, code) })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: "Edited" } })
    flush()
    fireEvent.click(sendButton())
    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(copy)
    expect(message()).toHaveValue("Edited")
  })

  it("gives each card showing the same approval its own field ids", async () => {
    renderCards(telegramEnvelope(), 2)
    await waitFor(() =>
      expect(
        screen.getAllByRole("textbox", { name: /message to send/i })
      ).toHaveLength(2)
    )
    const fields = screen.getAllByRole("textbox", { name: /message to send/i })
    const [first, second] = fields
    expect(first.id).not.toBe(second.id)
    for (const field of fields) {
      const label = document.querySelector(`label[for="${field.id}"]`)
      expect(label).not.toBeNull()
      expect(label?.parentElement?.contains(field)).toBe(true)
      const hintId = field.getAttribute("aria-describedby")
      expect(hintId).toBeTruthy()
      expect(document.querySelectorAll(`[id="${hintId}"]`)).toHaveLength(1)
    }
    expect(first.getAttribute("aria-describedby")).not.toBe(
      second.getAttribute("aria-describedby")
    )
    // The draft is still shared by account and approval.
    fireEvent.input(first, { target: { value: "Shared words" } })
    flush()
    await waitFor(() => expect(second).toHaveValue("Shared words"))
  })

  it("sends its own text once a refetch says the send is no longer editable", async () => {
    const edited = "Words typed while it was editable."
    // The first send fails; the row re-read after it is still pending but no
    // longer editable (review f_66e0e44b56ff).
    api.approve.mockResolvedValueOnce({ ok: undefined, err: httpError(500) })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: edited } })
    flush()
    api.get.mockResolvedValue(telegramRow("pending", {}, { editable: false }))
    fireEvent.click(sendButton())
    flush()
    await screen.findByRole("alert")
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull())
    // The card shows what will be sent: the server's text, not the draft.
    expect(screen.getByText(draft)).toBeInTheDocument()
    expect(screen.queryByText(edited)).toBeNull()

    api.approve.mockResolvedValueOnce({
      ok: telegramRow("applied", {
        result: { status: "succeeded", is_from_self: true },
      }),
      err: undefined,
    })
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.click(sendButton())
    flush()
    await screen.findByText("Sent to Saved Messages")
    expect(api.approve).toHaveBeenLastCalledWith("approval-1", {
      always: false,
      text: undefined,
    })
    expect(api.approve.mock.calls[1][1]).not.toHaveProperty("text", edited)
  })

  it("keeps the stored draft when the send stops being editable", async () => {
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: "Kept for later" } })
    flush()
    cleanup()
    api.get.mockResolvedValue(telegramRow("pending", {}, { editable: false }))
    renderCards(telegramEnvelope())
    await screen.findByText(draft)
    expect(genUIDraftFor(draftKey("user-1"))?.reply).toBe("Kept for later")
  })

  it("names the recipient and shows no internal ids, raw arguments or warning", async () => {
    const view = renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    expect(
      screen.getByRole("heading", { name: "Saved Messages" })
    ).toBeVisible()
    expect(message()).toHaveValue(draft)
    const text = view.container.textContent ?? ""
    for (const hidden of [
      ...Object.values(internals),
      "Review details",
      "Approval required",
      "Nothing happens unless you tap Approve",
    ])
      expect(text).not.toContain(hidden)
    // Alarm styling (red text, fill or border), not Button's aria-invalid ring.
    const alarm = [...view.container.querySelectorAll("*")].filter((el) =>
      [...el.classList].some((token) =>
        /^(text|bg|border)-destructive/.test(token)
      )
    )
    expect(alarm).toHaveLength(0)
    expect(
      screen.getByRole("button", { name: /don't send/i })
    ).toBeInTheDocument()
  })

  it("names a contact, and says when it replies or carries files", async () => {
    api.get.mockResolvedValue(
      telegramRow(
        "pending",
        {},
        {
          recipient: "Sample Contact",
          recipientIsSelf: false,
          isReply: true,
          attachments: 2,
          maxLength: 1024,
        }
      )
    )
    renderCards(telegramEnvelope())
    await screen.findByRole("heading", { name: "Sample Contact" })
    expect(screen.getByText("Reply to an earlier message")).toBeVisible()
    expect(screen.getByText("2 files attached")).toBeVisible()
  })

  it("sends the person's edited words exactly once", async () => {
    const edited = "See you at 6:30 by the south entrance instead."
    api.approve.mockResolvedValue({
      ok: telegramRow(
        "applied",
        { result: { status: "succeeded", is_from_self: true } },
        { text: edited, editable: false }
      ),
      err: undefined,
    })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: edited } })
    flush()
    expect(
      screen.getByRole("button", { name: "Undo changes" })
    ).toBeInTheDocument()
    fireEvent.click(sendButton())
    fireEvent.click(sendButton())
    flush()
    await waitFor(() =>
      expect(screen.getByText("Sent to Saved Messages")).toBeInTheDocument()
    )
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.approve).toHaveBeenCalledWith("approval-1", {
      always: false,
      edits: { text: edited },
      expectedSender: undefined,
    })
    expect(screen.queryByRole("textbox")).toBeNull()
    // Sent cards collapse automatically; expanding reveals the sent wording.
    expect(screen.queryByText(edited)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()
    expect(screen.getByText(edited)).toBeInTheDocument()
  })

  it("sends the draft as is when nothing changed", async () => {
    api.approve.mockResolvedValue({
      ok: telegramRow("applied", {
        result: { status: "succeeded", is_from_self: true },
      }),
      err: undefined,
    })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: `${draft}  ` } })
    flush()
    fireEvent.click(sendButton())
    await screen.findByText("Sent to Saved Messages")
    expect(api.approve).toHaveBeenCalledWith("approval-1", {
      always: false,
      edits: undefined,
    })
  })

  it("keeps the edit when sending fails and after the row is re-read", async () => {
    const edited = "My own wording."
    api.approve.mockResolvedValue({ ok: undefined, err: httpError(500) })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: edited } })
    flush()
    fireEvent.click(sendButton())
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't reach Ditto. Your draft is kept — try again."
      )
    )
    // The failure re-read the row (a fresh object with the agent's draft).
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(1))
    expect(message()).toHaveValue(edited)
    expect(sendButton()).toBeEnabled()
  })

  it("refuses to send an empty or over-long message", async () => {
    api.get.mockResolvedValue(telegramRow("pending", {}, { maxLength: 40 }))
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.input(message(), { target: { value: "   " } })
    flush()
    expect(sendButton()).toBeDisabled()
    expect(screen.getByText("Write a message to send.")).toBeVisible()
    fireEvent.input(message(), { target: { value: "x".repeat(41) } })
    flush()
    expect(sendButton()).toBeDisabled()
    expect(screen.getByText("41 / 40")).toBeVisible()
    fireEvent.keyDown(message(), { key: "Escape" })
    flush()
    expect(message()).toHaveValue(draft)
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("does not send until the server's copy loads", () => {
    api.get.mockReturnValue(new Promise(() => {}))
    renderCards(telegramEnvelope())
    expect(screen.getByText(draft)).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(sendButton()).toBeDisabled()
  })

  it("Don't send rejects without running anything", async () => {
    api.reject.mockResolvedValue({
      ok: telegramRow("rejected"),
      err: undefined,
    })
    renderCards(telegramEnvelope())
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
    await screen.findByText("Not sent. Nothing went to Telegram.")
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("declining a hydrated pending Telegram draft settles cleanly and updates hydrated state", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const pending = telegramRow("pending")
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "pending",
        toolApproval: pending,
        updatedAt: new Date().toISOString(),
      },
    })
    api.reject.mockResolvedValue({
      ok: telegramRow("rejected"),
      err: undefined,
    })
    const proposal = parseToolApprovalProposal(
      telegramEnvelope()
    ) as ToolApprovalProposal
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={proposal} />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(sendButton()).toBeEnabled())
    // Hydrated pending card does not issue a redundant GET on mount.
    expect(api.get).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
    flush()
    await screen.findByText("Not sent. Nothing went to Telegram.")
    expect(api.reject).toHaveBeenCalledWith("approval-1")
    expect(api.approve).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /don't send/i })).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(
      hydratedCardState("user-1", toolApprovalCardKey("approval-1"))?.status
    ).toBe("rejected")
  })

  it("declining an already-declined hydrated Telegram draft is idempotent with no error (200 or 409/500 recovery)", async () => {
    for (const rejectOutcome of [
      { ok: telegramRow("rejected"), err: undefined },
      { ok: undefined, err: httpError(409) },
      { ok: undefined, err: httpError(500) },
    ]) {
      cleanup()
      vi.clearAllMocks()
      clearHydratedChatCardStates()
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      hydrateChatCardStates(client, "user-1", {
        [toolApprovalCardKey("approval-1")]: {
          cardKey: toolApprovalCardKey("approval-1"),
          kind: "tool_approval_proposal",
          cardId: "approval-1",
          status: "pending",
          toolApproval: telegramRow("pending"),
          updatedAt: new Date().toISOString(),
        },
      })
      api.reject.mockResolvedValueOnce(rejectOutcome)
      if (rejectOutcome.err) {
        api.get.mockResolvedValueOnce(telegramRow("rejected"))
      }

      const proposal = parseToolApprovalProposal(
        telegramEnvelope()
      ) as ToolApprovalProposal
      render(() => (
        <QueryClientProvider client={client}>
          <ToolApprovalCard proposal={proposal} />
        </QueryClientProvider>
      ))
      await waitFor(() => expect(sendButton()).toBeEnabled())
      fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
      flush()
      await screen.findByText("Not sent. Nothing went to Telegram.")
      expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
      expect(screen.queryByRole("button", { name: /don't send/i })).toBeNull()
      expect(screen.queryByRole("alert")).toBeNull()
      if (rejectOutcome.err) {
        // Hydrated query was disabled (enabled: false); error recovery must
        // explicitly refetch the server row instead of relying on invalidateQueries.
        expect(api.get).toHaveBeenCalledTimes(1)
      }
      expect(
        hydratedCardState("user-1", toolApprovalCardKey("approval-1"))?.status
      ).toBe("rejected")
    }
  })

  it("declining an expired hydrated Telegram draft refetches and settles to expired without actionable buttons", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "pending",
        toolApproval: telegramRow("pending"),
        updatedAt: new Date().toISOString(),
      },
    })
    api.reject.mockResolvedValueOnce({ ok: undefined, err: httpError(409) })
    api.get.mockResolvedValueOnce(telegramRow("expired"))

    const proposal = parseToolApprovalProposal(
      telegramEnvelope()
    ) as ToolApprovalProposal
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={proposal} />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
    flush()
    await screen.findByText("This draft expired. Nothing was sent.")
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /don't send/i })).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(
      hydratedCardState("user-1", toolApprovalCardKey("approval-1"))?.status
    ).toBe("expired")
  })

  it("renders hydrated rejected state even if the query cache holds a stale pending row", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(
      ["tool-approval", "approval-1", "user-1"],
      telegramRow("pending")
    )
    hydrateChatCardStates(client, "user-1", {
      [toolApprovalCardKey("approval-1")]: {
        cardKey: toolApprovalCardKey("approval-1"),
        kind: "tool_approval_proposal",
        cardId: "approval-1",
        status: "rejected",
        updatedAt: new Date().toISOString(),
      },
    })
    const proposal = parseToolApprovalProposal(
      telegramEnvelope()
    ) as ToolApprovalProposal
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={proposal} />
      </QueryClientProvider>
    ))
    await screen.findByText("Not sent. Nothing went to Telegram.")
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /don't send/i })).toBeNull()
  })

  it.each([
    [
      "an uncertain receipt",
      telegramRow("applied", {
        result: { status: "uncertain", is_from_self: false },
      }),
      "Telegram didn't confirm delivery. Check the chat before sending again.",
    ],
    [
      "a failed send",
      telegramRow("failed"),
      "Couldn't confirm this message was sent. Check Telegram before sending it again.",
    ],
    [
      "an expired draft",
      telegramRow("expired"),
      "This draft expired. Nothing was sent.",
    ],
  ])("reports %s honestly", async (_, settled, copy) => {
    api.get.mockResolvedValue(settled)
    renderCards(telegramEnvelope())
    await screen.findByText(copy)
    expect(screen.queryByText(/^Sent to/)).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
  })

  it("is read-only for someone who cannot decide it", async () => {
    api.get.mockRejectedValue(httpError(404))
    renderCards(telegramEnvelope())
    await screen.findByText("Only the account owner can send this message.")
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("keeps the generic card when the server does not describe the send", async () => {
    api.get.mockResolvedValue(
      row("pending", {
        toolName: "telegram_send_message",
        arguments: { text: draft },
      })
    )
    renderCards(telegramEnvelope())
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    expect(screen.getByText("Review details")).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("invalidates Space caches when an applied Space approval remounts after applying", async () => {
    const spaceProposal = parseToolApprovalProposal(
      envelope({
        toolName: "update_space",
        toolTitle: "Update space",
        arguments: { graph: "team-ops", archived: true },
      })
    ) as ToolApprovalProposal
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")

    api.get.mockResolvedValueOnce(
      row("pending", {
        toolName: "update_space",
        toolTitle: "Update space",
        arguments: { graph: "team-ops", archived: true },
      })
    )
    api.approve.mockResolvedValueOnce({
      ok: row("applying", {
        toolName: "update_space",
        toolTitle: "Update space",
        arguments: { graph: "team-ops", archived: true },
      }),
      err: undefined,
    })

    const firstRender = render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={spaceProposal} />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(approveButtons()[0]).toBeEnabled())
    fireEvent.click(approveButtons()[0])
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))

    // Unmount while the approval is still applying; Space caches must not have
    // been invalidated yet.
    expect(
      invalidateSpy.mock.calls.some(
        ([arg]) =>
          Array.isArray(arg?.queryKey) &&
          arg.queryKey[0] === "accessibleKnowledgeGraphs"
      )
    ).toBe(false)
    firstRender.unmount()

    // Remount after the server finishes applying the Space mutation.
    api.get.mockResolvedValue(
      row("applied", {
        toolName: "update_space",
        toolTitle: "Update space",
        arguments: { graph: "team-ops", archived: true },
      })
    )
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={spaceProposal} />
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(
        invalidateSpy.mock.calls.some(
          ([arg]) =>
            Array.isArray(arg?.queryKey) &&
            arg.queryKey[0] === "accessibleKnowledgeGraphs"
        )
      ).toBe(true)
    )
    expect(
      invalidateSpy.mock.calls.some(
        ([arg]) =>
          Array.isArray(arg?.queryKey) && arg.queryKey[0] === "archivedSpaces"
      )
    ).toBe(true)

    const countSpaceInvalidations = () =>
      invalidateSpy.mock.calls.filter(
        ([arg]) =>
          Array.isArray(arg?.queryKey) &&
          arg.queryKey[0] === "accessibleKnowledgeGraphs"
      ).length
    expect(countSpaceInvalidations()).toBe(1)

    // Mounting another card instance for the same already-applied Space
    // approval within the same QueryClient session must not refetch again.
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard proposal={spaceProposal} />
      </QueryClientProvider>
    ))
    flush()
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(countSpaceInvalidations()).toBe(1)
  })

  it("keeps standing approval bar stacked below card content and bounds long arguments", async () => {
    const longArgs = {
      message:
        "Launch a T3 Code thread with a very long prompt and unbroken token https://assistant.heyditto.ai/threads/t3_504641c562ab98ec3b9d0e26_very_long_unbroken_identifier " +
        "Detailed verification checklist. ".repeat(25),
      workspaceStrategy: {
        mode: "worktree",
        baseBranch: "origin/main",
        branchName:
          "task/fix-chat-approval-card-layout-overflow-very-long-branch-name",
      },
    }
    api.get.mockResolvedValue(
      row("failed", {
        toolName: "mcp__t3-code__t3_thread_launch",
        toolTitle:
          "Launch T3 Code thread — https://assistant.heyditto.ai/threads/t3_unbroken_title",
        arguments: longArgs,
        error: "Upstream timeout on https://t3.example.invalid/launch/abcdef",
        standingApproval: {
          eligible: true,
          active: false,
          actionLabel: "Launch T3 Code thread",
          targetLabel: "heyditto-stack",
        },
      })
    )

    const { container } = renderCards(
      envelope({
        toolName: "mcp__t3-code__t3_thread_launch",
        toolTitle:
          "Launch T3 Code thread — https://assistant.heyditto.ai/threads/t3_unbroken_title",
        fields: [
          { key: "message", label: "Message" },
          { key: "workspaceStrategy", label: "Workspace Strategy" },
        ],
        arguments: longArgs,
      })
    )

    await waitFor(() =>
      expect(
        container.querySelector("[data-standing-approval-bar]")
      ).not.toBeNull()
    )

    const root = container.querySelector<HTMLElement>(
      '[data-tool-approval="approval-1"]'
    )!
    const title = root.querySelector<HTMLElement>("[data-tool-approval-title]")!
    const bodyCol = title.parentElement!
    const headerRow = bodyCol.parentElement!
    const standing = root.querySelector<HTMLElement>(
      "[data-standing-approval-bar]"
    )!
    const rowValues = Array.from(
      root.querySelectorAll<HTMLElement>("[data-approval-row-value]")
    )
    const details = root.querySelector<HTMLDetailsElement>("details")!
    const pre = details.querySelector<HTMLElement>(":scope > div")!

    // Regression guard: StandingApprovalBar must NOT be a horizontal flex
    // sibling of the body column (which squeezed bodyCol to ~0-27px).
    expect(standing.parentElement).toBe(root)
    expect(headerRow.contains(standing)).toBe(false)
    expect(root.classList.contains("overflow-hidden")).toBe(true)
    expect(root.classList.contains("max-w-full")).toBe(true)
    expect(title.className).toContain("[overflow-wrap:anywhere]")

    // Long row values wrap anywhere and collapse behind an explicit disclosure
    // rather than an invisible inner scroller.
    expect(rowValues.length).toBeGreaterThanOrEqual(2)
    for (const valueEl of rowValues) {
      expect(valueEl.className).toContain("[overflow-wrap:anywhere]")
      expect(valueEl.className).toContain("max-h-48")
      expect(valueEl.className).toContain("overflow-hidden")
    }

    // Exact JSON arguments stay collapsed by default and wrap inside a
    // keyboard-scrollable height-bounded pre block.
    expect(details.open).toBe(false)
    expect(pre.getAttribute("tabindex")).toBe("0")
    expect(pre.className).toContain("[overflow-wrap:anywhere]")
    expect(pre.className).toContain("max-h-48")
    expect(pre.className).toContain("overflow-auto")
  })
})

import { SendPresentationSchema } from "@/api/sendPresentation"
import { EmailSendApproval } from "./EmailSendApproval"
import {
  type TelegramCardState,
  TelegramSendApproval,
} from "./TelegramSendApproval"
import { SendProgress } from "./SendProgress"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { clearAllGenUIDrafts, genUIDraftFor } from "@/lib/genUIDrafts"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"

const content = vi.hoisted(() => vi.fn())
vi.mock("@/api/agentArtifacts", async (original) => ({
  ...(await original<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: content,
}))
const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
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
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function envelope(
  toolName: string,
  extraArgs: Record<string, unknown> = {}
): ToolApprovalProposal {
  return parseToolApprovalProposal({
    kind: "tool_approval_proposal",
    approvalId: "approval-chat-1",
    spec: {
      approvalId: "approval-chat-1",
      toolName,
      arguments: extraArgs,
      expiresAt: future(),
      alwaysAllowKey: "should-never-show-on-send-card",
    },
  }) as ToolApprovalProposal
}

function renderCard(proposal: ToolApprovalProposal) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading>
        <ToolApprovalCard proposal={proposal} />
      </Loading>
    </QueryClientProvider>
  ))
}

type AppCase = {
  appName: string
  provider: string
  toolName: string
  recipient: string
  channel?: string
  channelLabel?: string
  account?: string
  destinationKind?: "channel" | "dm" | "group" | "discussion" | "team"
  draftText: string
  editedText: string
  statusText: string
  args: Record<string, unknown>
  rawHiddenIds: string[]
  appliedResult: Record<string, unknown>
  appliedDelivery?: ToolApproval["delivery"]
}

const ALL_CHAT_APPS: AppCase[] = [
  {
    appName: "Discord",
    provider: "discord",
    toolName: "discord_send_message",
    recipient: "#releases",
    channel: "Engineering",
    channelLabel: "Server",
    account: "Peyton (@peyton)",
    destinationKind: "channel",
    draftText: "Cut v2.4 today",
    editedText: "Cut v2.4 at 3pm ET",
    statusText: "Draft · Discord channel message",
    args: {
      account_id: "acct-discord-1",
      channel_id: "ch-discord-99",
      guild_id: "guild-42",
      operation_id: "op-discord-1",
      text: "Cut v2.4 today",
    },
    rawHiddenIds: ["acct-discord-1", "ch-discord-99", "guild-42"],
    appliedResult: {
      sent: true,
      service: "discord",
      channel_id: "ch-discord-99",
    },
  },
  {
    appName: "GroupMe",
    provider: "groupme",
    toolName: "groupme_send_message",
    recipient: "Varsity Soccer",
    account: "Coach Peyton",
    destinationKind: "group",
    draftText: "Practice moved to Field 3",
    editedText: "Practice moved to Field 4 at 6pm",
    statusText: "Draft · GroupMe group message",
    args: {
      connection_id: "conn-groupme-1",
      group_id: "grp-5511",
      operation_id: "op-groupme-1",
      text: "Practice moved to Field 3",
    },
    rawHiddenIds: ["conn-groupme-1", "grp-5511"],
    appliedResult: { status: "succeeded", message_id: "gm-msg-1" },
    appliedDelivery: {
      status: "delivered",
      provider: "groupme",
      messageId: "gm-msg-1",
    },
  },
  {
    appName: "Slack",
    provider: "slack",
    toolName: "slack_personal_send_message",
    recipient: "#launch",
    channel: "Omni Aura",
    channelLabel: "Workspace",
    destinationKind: "channel",
    draftText: "Ready to announce",
    editedText: "Ready to announce after QA",
    statusText: "Draft · Slack message",
    args: {
      connection_id: "conn-slack-1",
      account_binding: "bb".repeat(32),
      session_id: "sl:C0123LAUNCH",
      operation_id: "op-slack-1",
      text: "Ready to announce",
    },
    rawHiddenIds: ["conn-slack-1", "sl:C0123LAUNCH"],
    appliedResult: { status: "succeeded", is_from_self: true },
  },
  {
    appName: "Telegram",
    provider: "telegram",
    toolName: "telegram_send_message",
    recipient: "Ana Ruiz",
    destinationKind: "dm",
    draftText: "Running 10 minutes late",
    editedText: "Here in 5 minutes",
    statusText: "Draft · Telegram message",
    args: {
      connection_id: "conn-tg-1",
      account_binding: "cc".repeat(32),
      session_id: "tg:chat:9876",
      operation_id: "op-tg-1",
      text: "Running 10 minutes late",
    },
    rawHiddenIds: ["conn-tg-1", "tg:chat:9876"],
    appliedResult: { status: "succeeded", is_from_self: true },
  },
  {
    appName: "WhatsApp",
    provider: "whatsapp",
    toolName: "whatsapp_send_message",
    recipient: "Family Chat",
    destinationKind: "group",
    draftText: "Dinner at 7?",
    editedText: "Dinner at 7:30 instead?",
    statusText: "Draft · WhatsApp message",
    args: {
      connection_id: "conn-wa-1",
      account_binding: "dd".repeat(32),
      session_id: "wa:120363000@g.us",
      operation_id: "op-wa-1",
      text: "Dinner at 7?",
    },
    rawHiddenIds: ["conn-wa-1", "wa:120363000@g.us"],
    appliedResult: { status: "succeeded", is_from_self: true },
  },
  {
    appName: "Google Messages",
    provider: "googlemessages",
    toolName: "google_messages_send_message",
    recipient: "Mom",
    destinationKind: "dm",
    draftText: "Landed safely",
    editedText: "Landed safely, heading to baggage claim",
    statusText: "Draft · Google Messages message",
    args: {
      connection_id: "conn-gm-1",
      account_binding: "ee".repeat(32),
      session_id: "gmsg:thread-77",
      operation_id: "op-gm-1",
      text: "Landed safely",
    },
    rawHiddenIds: ["conn-gm-1", "gmsg:thread-77"],
    appliedResult: { status: "succeeded", is_from_self: true },
  },
  {
    appName: "TeamSnap",
    provider: "teamsnap",
    toolName: "teamsnap_create_forum_post",
    recipient: "Saturday Carpool",
    channel: "U12 Tigers",
    channelLabel: "Team",
    account: "Peyton Spencer",
    destinationKind: "discussion",
    draftText: "I can drive two players",
    editedText: "I can drive three players from Oak Park",
    statusText: "Draft · TeamSnap discussion reply",
    args: {
      connection_id: "conn-ts-1",
      team_id: 4210,
      forum_topic_id: 991,
      message: "I can drive two players",
    },
    rawHiddenIds: ["conn-ts-1", "4210", "991"],
    appliedResult: { status: "succeeded", forum_post_id: 500 },
  },
]

function makeRow(
  app: AppCase,
  extra: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "approval-chat-1",
    status: "pending",
    toolName: app.toolName,
    toolTitle: `Send ${app.appName} message`,
    summary: "",
    arguments: app.args,
    expiresAt: future(),
    presentation: {
      kind: "connected_send",
      provider: app.provider,
      recipient: app.recipient,
      channel: app.channel,
      destinationKind: app.destinationKind,
      account: app.account,
      text: app.draftText,
      isReply: app.toolName === "teamsnap_create_forum_post",
      editable: true,
      editableFields: ["text"],
      maxLength: app.provider === "groupme" ? 40_000 : 4000,
    },
    ...extra,
  }
}

describe("Bespoke chat approval cards across all 7 chat apps", () => {
  beforeEach(() => {
    api.get.mockReset()
    api.approve.mockReset()
    api.reject.mockReset()
    clearHydratedChatCardStates()
    clearAllGenUIDrafts()
  })

  afterEach(() => {
    cleanup()
    clearHydratedChatCardStates()
    clearAllGenUIDrafts()
  })

  it("reviews seven destinations without dispatching or replaying decisions", async () => {
    const app = ALL_CHAT_APPS[0]!
    const rows = Array.from({ length: 7 }, (_, index) =>
      makeRow(
        { ...app, recipient: "#room-" + index },
        { id: "approval-chat-" + index }
      )
    )
    api.get.mockImplementation(async (url: string) =>
      rows.find((row) => url.includes(row.id))
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading>
          <SendProgress>
            {rows.map((row) => {
              const proposal = envelope(app.toolName, app.args)
              return (
                <ToolApprovalCard
                  proposal={{
                    ...proposal,
                    spec: { ...proposal.spec, approvalId: row.id },
                  }}
                />
              )
            })}
          </SendProgress>
        </Loading>
      </QueryClientProvider>
    ))
    const next = await screen.findByRole("button", { name: "Next pending" })
    await screen.findByText("7 pending")
    const picker = screen.getByRole("combobox", { name: "Review destination" })
    expect(screen.getAllByRole("textbox")).toHaveLength(1)
    expect(screen.getByRole("heading", { name: "#room-0" })).toBeVisible()
    fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "Only room zero" },
    })
    fireEvent.click(next)
    flush()
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent("#room-1")
    )
    expect(screen.getByRole("heading", { name: "#room-1" })).toBeVisible()
    expect(screen.getByRole("textbox")).toHaveValue(app.draftText)
    expect(api.approve).not.toHaveBeenCalled()
    expect(api.reject).not.toHaveBeenCalled()
    const send = screen.getByRole("button", { name: "Send" })
    rows[1] = { ...rows[1]!, status: "applied", result: app.appliedResult }
    api.approve.mockResolvedValue({ ok: rows[1] })
    fireEvent.click(send, { detail: 1 })
    fireEvent.click(send, { detail: 2 })
    await screen.findByText("1 completed")
    expect(screen.getByRole("heading", { name: "#room-2" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Send" }), { detail: 1 })
    fireEvent.click(screen.getByRole("button", { name: "Don't send" }), {
      detail: 1,
    })
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.reject).not.toHaveBeenCalled()
    fireEvent.change(picker, { target: { value: "0" } })
    flush()
    expect(screen.getByRole("textbox")).toHaveValue("Only room zero")
    rows[0] = { ...rows[0]!, status: "rejected" }
    api.reject.mockResolvedValue({ ok: rows[0] })
    fireEvent.click(screen.getByRole("button", { name: "Don't send" }), {
      detail: 1,
      clientX: 100,
    })
    await screen.findByText("1 skipped")
    await screen.findByText("5 pending")
    expect(screen.getByRole("heading", { name: "#room-2" })).toBeVisible()
    expect(api.approve).toHaveBeenCalledTimes(1)
    expect(api.reject).toHaveBeenCalledTimes(1)
    rows[2] = { ...rows[2]!, status: "failed" }
    api.approve.mockResolvedValue({ ok: rows[2] })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByText("1 failed")
    expect(screen.getByRole("heading", { name: "#room-2" })).toBeVisible()
    expect(screen.getByRole("combobox")).toHaveValue("2")
  })

  it("groups email and chat, keeps failures visible, and reopens a settled receipt", async () => {
    const [chat, setChat] = createSignal<TelegramCardState>("pending")
    const [email, setEmail] = createSignal<TelegramCardState>("pending")
    const common = {
      decisionError: () => "",
      onDiscard: vi.fn(),
      onSend: vi.fn(),
      setDraft: vi.fn(),
      onReload: vi.fn(),
      setStatusRef: vi.fn(),
    }
    render(() => (
      <SendProgress>
        <TelegramSendApproval
          {...common}
          approvalId="chat"
          state={chat}
          provider="discord"
          presentation={() => makeRow(ALL_CHAT_APPS[0]!).presentation!}
          draft={() => undefined}
          placeholderText={() => ""}
          result={() => undefined}
        />
        <EmailSendApproval
          {...common}
          approvalId="email"
          state={email}
          presentation={() => ({
            kind: "email_send",
            provider: "gmail",
            sender: "me@example.com",
            to: ["sam@example.com"],
            subject: "Plans",
            body: "Hi Sam",
            hasSubject: true,
            editable: true,
            editableFields: ["body"],
          })}
          draft={() => ({})}
          outcome={() => "sent"}
        />
      </SendProgress>
    ))
    await screen.findByText("2 pending")
    setChat("failed")
    flush()
    expect(screen.getByText("1 failed")).toBeVisible()
    expect(screen.getByRole("heading", { name: "#releases" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Next pending" }))
    flush()
    expect(screen.getByRole("heading", { name: "Plans" })).toBeVisible()
    setEmail("applied")
    flush()
    expect(screen.getByRole("heading", { name: "#releases" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }))
    flush()
    expect(screen.queryByRole("combobox")).toBeNull()
    setChat("rejected")
    flush()
    expect(screen.getByText("1 completed")).toBeVisible()
    expect(screen.getByText("1 skipped")).toBeVisible()
    expect(screen.queryByRole("combobox")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Review messages" }))
    flush()
    expect(screen.getByRole("combobox")).toBeVisible()
    expect(common.onSend).not.toHaveBeenCalled()
  })

  for (const app of ALL_CHAT_APPS) {
    describe(app.appName, () => {
      it("renders destination and editable text, edits then sends only exact edited text, and stays tap-only", async () => {
        const pending = makeRow(app)
        api.get.mockResolvedValue(pending)

        let resolveApprove!: (res: { ok: ToolApproval }) => void
        api.approve.mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveApprove = resolve
            })
        )

        const { container } = renderCard(envelope(app.toolName, app.args))

        // Destination heading, bespoke status, and brand context appear without raw IDs.
        await screen.findByRole("heading", { name: app.recipient })
        expect(screen.getByText(app.statusText)).toBeInTheDocument()
        if (app.channel && app.channelLabel) {
          expect(screen.getByText(app.channelLabel)).toBeInTheDocument()
          expect(screen.getByText(app.channel)).toBeInTheDocument()
        }
        if (app.account) {
          expect(screen.getByText(app.account)).toBeInTheDocument()
        }
        for (const hiddenId of app.rawHiddenIds) {
          expect(container.textContent).not.toContain(hiddenId)
        }

        // Tap-only: card is tagged tap-only and never offers Always approve while pending.
        const card = container.querySelector(
          `[data-tool-approval="approval-chat-1"]`
        )
        expect(card).toHaveAttribute("data-tool-approval-kind", app.provider)
        expect(card).toHaveAttribute("data-tap-only", "true")
        expect(
          screen.queryByRole("button", { name: /always (?:approve|allow)/i })
        ).not.toBeInTheDocument()

        // Full message text is in an editable textarea.
        const field = screen.getByRole("textbox", {
          name: /message to send/i,
        }) as HTMLTextAreaElement
        expect(field.value).toBe(app.draftText)

        // Edit the message (including outer whitespace to prove exact trimmed final text).
        fireEvent.input(field, { target: { value: `  ${app.editedText}  ` } })
        flush()
        expect(screen.getByText("Edited")).toBeInTheDocument()

        // Click Send: must transmit ONLY exact edited text and lock UI showing final text.
        const sendButton = screen.getByRole("button", { name: /^send$/i })
        expect(sendButton).toBeEnabled()
        fireEvent.click(sendButton)
        flush()

        expect(api.approve).toHaveBeenCalledTimes(1)
        expect(api.approve).toHaveBeenCalledWith("approval-chat-1", {
          always: false,
          edits: { text: app.editedText },
          expectedSender: undefined,
          passkeyProof: undefined,
        })

        // While sending, card locks to display the exact final text it is sending.
        await waitFor(() =>
          expect(
            container.querySelector("[data-telegram-message]")?.textContent
          ).toBe(app.editedText)
        )

        // Resolve as applied with the exact edited text recorded by the server.
        const applied: ToolApproval = {
          ...pending,
          status: "applied",
          result: app.appliedResult,
          delivery: app.appliedDelivery,
          presentation: {
            ...pending.presentation!,
            text: app.editedText,
            editable: false,
            editableFields: [],
          },
        }
        api.get.mockResolvedValue(applied)
        resolveApprove({ ok: applied })

        await screen.findByText(`Sent to ${app.recipient}`)
        // Expand decided card to confirm final sent text is preserved.
        fireEvent.click(screen.getByRole("button", { name: /show details/i }))
        flush()
        expect(
          container.querySelector("[data-telegram-message]")?.textContent
        ).toBe(app.editedText)
        expect(api.reject).not.toHaveBeenCalled()
      })

      it("cancels cleanly via Don't send without calling approve and clears the edited draft", async () => {
        const pending = makeRow(app)
        api.get.mockResolvedValue(pending)
        const rejected: ToolApproval = {
          ...pending,
          status: "rejected",
          presentation: {
            ...pending.presentation!,
            editable: false,
            editableFields: [],
          },
        }
        api.reject.mockResolvedValue({ ok: rejected })

        renderCard(envelope(app.toolName, app.args))
        await screen.findByRole("heading", { name: app.recipient })

        const field = screen.getByRole("textbox", {
          name: /message to send/i,
        })
        fireEvent.input(field, { target: { value: app.editedText } })
        flush()
        expect(
          genUIDraftFor("tool-approval:user-1:approval-chat-1")?.reply
        ).toBe(app.editedText)

        api.get.mockResolvedValue(rejected)
        fireEvent.click(screen.getByRole("button", { name: /don't send/i }))
        flush()

        expect(api.reject).toHaveBeenCalledTimes(1)
        expect(api.reject).toHaveBeenCalledWith("approval-chat-1")
        expect(api.approve).not.toHaveBeenCalled()

        await screen.findByText(`Not sent. Nothing went to ${app.appName}.`)
        await waitFor(() =>
          expect(
            genUIDraftFor("tool-approval:user-1:approval-chat-1")
          ).toBeUndefined()
        )
      })
    })
  }

  it.each([3, 4])(
    "checks the held revision before previewing Discord files (response %i)",
    async (revision) => {
      const discord = ALL_CHAT_APPS[0]
      const row = makeRow(discord, {
        arguments: {
          artifacts: [{ artifact_id: "logo", agent_id: "brand", revision: 3 }],
        },
      })
      row.presentation = SendPresentationSchema.parse({
        ...row.presentation,
        attachments: 2,
        attachmentFiles: [
          {
            artifactId: "logo",
            name: "logo.png",
            contentType: "image/png",
            revision: 3,
            sizeBytes: 128,
            resolved: true,
          },
          { name: "", contentType: "", sizeBytes: 0, resolved: false },
        ],
      })
      api.get.mockResolvedValue(row)
      content.mockResolvedValue(
        new Response("bytes", {
          headers: {
            "X-Artifact-Revision": String(revision),
            "Content-Type": "image/png",
          },
        })
      )
      renderCard(envelope(discord.toolName, discord.args))
      fireEvent.click(await screen.findByRole("button", { name: /logo.png/ }))
      flush()
      expect(content).toHaveBeenCalledWith("brand", "logo", expect.anything())
      if (revision === 3)
        expect(
          await screen.findByRole("img", { name: "logo.png" })
        ).toBeVisible()
      else expect(await screen.findByText(/file has changed/i)).toBeVisible()
      fireEvent.click(screen.getByRole("button", { name: /logo.png/ }))
      flush()
      expect(screen.queryByRole("img", { name: "logo.png" })).toBeNull()
      expect(api.approve).not.toHaveBeenCalled()
      expect(api.reject).not.toHaveBeenCalled()
    }
  )

  it("distinguishes literal Discord names from real mentions", async () => {
    const discord = ALL_CHAT_APPS[0]
    api.get.mockResolvedValue(makeRow(discord))
    renderCard(envelope(discord.toolName, discord.args))
    await screen.findByRole("heading", { name: "#releases" })
    const field = screen.getByRole("textbox", { name: /message to send/i })
    for (const value of ["Hi @Alex", "Hi <@123>", "Hi <@&123>"]) {
      fireEvent.input(field, { target: { value } })
      flush()
      expect(screen.getByText(/This draft cannot mention/)).toBeInTheDocument()
      expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
    }
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("shows the exact account for a locked Discord webhook draft", async () => {
    const discord = ALL_CHAT_APPS[0]
    const args = {
      source: "webhook",
      mentions: [{ user_id: "123456789012345678", label: "@Sam" }],
      text: "Hello @Sam. Email user_@example.com",
    }
    const row = makeRow(discord, { arguments: args })
    Object.assign(row.presentation!, {
      editable: false,
      readOnly: "mentions",
      text: args.text,
    })
    api.get.mockResolvedValue(row)
    renderCard(envelope(discord.toolName, args))
    await screen.findByRole("heading", { name: "#releases" })
    expect(screen.getByText("@Sam (123456789012345678)")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
    expect(screen.queryByText(/plain text/)).not.toBeInTheDocument()
  })

  it("blocks a partial Discord label in a webhook draft", async () => {
    const discord = ALL_CHAT_APPS[0]
    const args = {
      source: "webhook",
      mentions: [{ user_id: "123456789012345678", label: "@Sam" }],
      text: "Hello @Samuel",
    }
    const row = makeRow(discord, { arguments: args })
    Object.assign(row.presentation!, {
      editable: false,
      readOnly: "mentions",
      text: args.text,
    })
    api.get.mockResolvedValue(row)
    renderCard(envelope(discord.toolName, args))
    await screen.findByRole("heading", { name: "#releases" })
    expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
  })

  it("labels explicitly literal Discord names", async () => {
    const discord = ALL_CHAT_APPS[0]
    const args = { ...discord.args, literal_at_names: true }
    api.get.mockResolvedValue(makeRow(discord, { arguments: args }))
    renderCard(envelope(discord.toolName, args))
    await screen.findByRole("heading", { name: "#releases" })
    const field = screen.getByRole("textbox", { name: /message to send/i })
    fireEvent.input(field, { target: { value: "Hi @Alex" } })
    flush()
    expect(screen.getByText(/These @names/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
  })

  it("blocks Discord @everyone and @here mass mentions before Send", async () => {
    const discord = ALL_CHAT_APPS[0]
    api.get.mockResolvedValue(makeRow(discord))
    renderCard(envelope(discord.toolName, discord.args))
    await screen.findByRole("heading", { name: "#releases" })

    const field = screen.getByRole("textbox", { name: /message to send/i })
    fireEvent.input(field, { target: { value: "Hey @everyone check this" } })
    flush()

    expect(
      screen.getByText("Discord messages can't mention @everyone or @here.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("keeps GroupMe availability reminders read-only and shows GroupMe failed delivery with retry", async () => {
    const groupme = ALL_CHAT_APPS[1]
    api.get.mockResolvedValue(
      makeRow(groupme, {
        toolName: "groupme_send_availability_reminder",
        presentation: {
          kind: "connected_send",
          provider: "groupme",
          recipient: "Varsity Soccer",
          destinationKind: "group",
          text: "Please RSVP for Saturday's game!",
          readOnly: "reminder",
          editable: false,
          editableFields: [],
          maxLength: 40_000,
        },
      })
    )
    renderCard(envelope("groupme_send_availability_reminder"))
    await screen.findByRole("heading", { name: "Varsity Soccer" })
    expect(
      screen.getByText("Draft · GroupMe availability reminder")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: /message to send/i })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Availability reminders are sent with their exact preview text and can't be edited here."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()

    cleanup()
    api.get.mockResolvedValue(
      makeRow(groupme, {
        status: "failed",
        errorRef: "ref-gm-99",
        delivery: { status: "failed", provider: "groupme" },
        presentation: {
          kind: "connected_send",
          provider: "groupme",
          recipient: "Varsity Soccer",
          destinationKind: "group",
          text: "Practice moved",
          editable: false,
          editableFields: [],
          maxLength: 40_000,
        },
      })
    )
    renderCard(envelope("groupme_send_message"))
    await screen.findByText(
      "GroupMe didn't deliver this message. Nothing was sent."
    )
    expect(screen.getByText("ref-gm-99")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /try again/i })).toBeEnabled()
  })

  it("enforces TeamSnap topic 200-byte cap on edit", async () => {
    const teamsnap = ALL_CHAT_APPS[6]
    api.get.mockResolvedValue(
      makeRow(teamsnap, {
        toolName: "teamsnap_create_forum_topic",
        arguments: {
          connection_id: "conn-ts-1",
          team_id: 4210,
          title: "Snacks",
        },
        presentation: {
          kind: "connected_send",
          provider: "teamsnap",
          recipient: "U12 Tigers",
          destinationKind: "team",
          text: "Snacks",
          editable: true,
          editableFields: ["text"],
          maxLength: 200,
          maxBytes: 200,
        },
      })
    )
    renderCard(envelope("teamsnap_create_forum_topic"))
    await screen.findByRole("heading", { name: "U12 Tigers" })
    expect(
      screen.getByText("Draft · TeamSnap team discussion")
    ).toBeInTheDocument()

    const field = screen.getByRole("textbox", { name: /message to send/i })
    fireEvent.input(field, { target: { value: "a".repeat(201) } })
    flush()
    expect(
      screen.getByText("Too long for TeamSnap. Shorten it to send.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
  })
})

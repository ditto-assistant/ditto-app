/**
 * `?scenario=x-repost-demo`: Ditto writes an X post, posts it after
 * approval, then shares it to the person's connected chats. Recorded for the
 * "post once, share everywhere" demo video (Video Studio, DITTO-3579).
 *
 * Every name, handle, id and link here is fictional. Nothing is sent: the
 * approval rows live in this module and only ids it hands out are answered.
 *
 * It follows the real product:
 *
 * - Posting to X is the Composio X toolkit's `TWITTER_CREATION_OF_A_POST`,
 *   an outbound write that the backend holds as a `composio_action_proposal`
 *   (backend pkg/api/v2/composio_code_tools.go, verdict "outbound" in
 *   pkg/services/toolverdicts). The chat shows the generic connected-app
 *   confirmation card; approving runs the call once.
 * - Sharing to chats is one native send per chat (`discord_send_message`,
 *   `telegram_send_message`, `google_messages_send_message`,
 *   `whatsapp_send_message`), each held as its own `tool_approval_proposal`
 *   with the server's send presentation (backend
 *   pkg/api/v5/tool_approval_person_edit.go). Each card is approved on its
 *   own; there is no "send to all" in chat.
 * - Before drafting, Ditto looks the chats up with each app's
 *   `*_search_chats` read tool.
 */
import type { Session } from "@/api/sessions"
import type { ContentV2 } from "@/types/memory"
import type { PromptOptions } from "../streams/simulatePrompt"
import {
  type addSimulatorConversation,
  simulatorSessions,
} from "../mockChatState"
import { simulatorScenario } from "../simulatorScenario"

export const X_REPOST_DEMO_SCENARIO = "x-repost-demo"

export const isXRepostDemoScenario = () =>
  simulatorScenario() === X_REPOST_DEMO_SCENARIO

// ---------------------------------------------------------------------------
// Fixtures (fictional)
// ---------------------------------------------------------------------------

/** The person's X account, as the Composio connection labels it. */
export const X_DEMO_ACCOUNT = {
  name: "Maya Rivera",
  handle: "mayaonnorthstar",
} as const

export const X_DEMO_POST_ID = "1866204417305190400"
export const X_DEMO_POST_URL = `https://x.com/${X_DEMO_ACCOUNT.handle}/status/${X_DEMO_POST_ID}`

export const X_DEMO_POST_TEXT =
  "Northstar Notes 2.0 is out today. Notes now work offline and sync when you reconnect, search finds the words inside your photos, and shared notebooks update live for everyone in them. It is a free update for every plan. notes.example.com/2"

/** The prompts the recorder types, matched loosely so a retake can vary. */
export const X_DEMO_PROMPTS = {
  post: "Write a short X post announcing Northstar Notes 2.0 and post it from my account.",
  share:
    "Nice. Share the post to my launch chats on Discord, Telegram, Google Messages and WhatsApp.",
} as const

export type XDemoProvider =
  | "discord"
  | "telegram"
  | "googlemessages"
  | "whatsapp"

export interface XDemoChat {
  /** Stable key, also the approval id suffix. */
  key: string
  provider: XDemoProvider
  /** The chat's name as its app shows it. */
  name: string
  /** Server (Discord) the channel is in. */
  server?: string
  /** The connected account the card names (Discord shows one). */
  account?: string
  destinationKind: "channel" | "group" | "dm"
  /** Whether Ditto shares the post here. */
  share: boolean
  /** The message Ditto drafts for this chat. */
  text?: string
}

const DISCORD_ACCOUNT = "Maya (@maya.rivera)"

/**
 * The person's connected chats. The shared ones get a send; the rest are
 * found by the search but left alone, as a real lookup returns more than the
 * request needs.
 */
export const X_DEMO_CHATS: readonly XDemoChat[] = [
  {
    key: "discord-announcements",
    provider: "discord",
    name: "#announcements",
    server: "Northstar Community",
    account: DISCORD_ACCOUNT,
    destinationKind: "channel",
    share: true,
    text: `Northstar Notes 2.0 is live: offline notes, search inside photos, and live shared notebooks. The full post is here: ${X_DEMO_POST_URL}`,
  },
  {
    key: "discord-beta",
    provider: "discord",
    name: "#beta-testers",
    server: "Northstar Community",
    account: DISCORD_ACCOUNT,
    destinationKind: "channel",
    share: true,
    text: `Thank you all for testing 2.0 with us. It shipped today, and a lot of your feedback is in it: ${X_DEMO_POST_URL}`,
  },
  {
    key: "discord-general",
    provider: "discord",
    name: "#general",
    server: "Northstar Community",
    account: DISCORD_ACCOUNT,
    destinationKind: "channel",
    share: false,
  },
  {
    key: "telegram-users",
    provider: "telegram",
    name: "Northstar Notes Users",
    destinationKind: "group",
    share: true,
    text: `Northstar Notes 2.0 is out. Update the app to get offline notes and photo search. Details: ${X_DEMO_POST_URL}`,
  },
  {
    key: "telegram-makers",
    provider: "telegram",
    name: "Indie Makers Circle",
    destinationKind: "group",
    share: true,
    text: `We just shipped Northstar Notes 2.0 after four months of work. Here is the announcement if you want a look: ${X_DEMO_POST_URL}`,
  },
  {
    key: "googlemessages-team",
    provider: "googlemessages",
    name: "Northstar Team",
    destinationKind: "group",
    share: true,
    text: `It's live! The launch post is up: ${X_DEMO_POST_URL}`,
  },
  {
    key: "googlemessages-jordan",
    provider: "googlemessages",
    name: "Jordan Lee",
    destinationKind: "dm",
    share: false,
  },
  {
    key: "whatsapp-crew",
    provider: "whatsapp",
    name: "Launch Crew",
    destinationKind: "group",
    share: true,
    text: `2.0 is out. Thanks for everything this week. Post is here if you want to share it: ${X_DEMO_POST_URL}`,
  },
  {
    key: "whatsapp-family",
    provider: "whatsapp",
    name: "Rivera Family",
    destinationKind: "group",
    share: true,
    text: `The app I have been working on had its big update today! Here it is: ${X_DEMO_POST_URL}`,
  },
]

export const xDemoSharedChats = () => X_DEMO_CHATS.filter((chat) => chat.share)

const PROVIDER_LABEL: Record<XDemoProvider, string> = {
  discord: "Discord",
  telegram: "Telegram",
  googlemessages: "Google Messages",
  whatsapp: "WhatsApp",
}

const SEND_TOOL: Record<XDemoProvider, string> = {
  discord: "discord_send_message",
  telegram: "telegram_send_message",
  googlemessages: "google_messages_send_message",
  whatsapp: "whatsapp_send_message",
}

const SEARCH_TOOL: Record<XDemoProvider, string> = {
  discord: "discord_search_chats",
  telegram: "telegram_search_chats",
  googlemessages: "google_messages_search_chats",
  whatsapp: "whatsapp_search_chats",
}

const PROVIDERS: readonly XDemoProvider[] = [
  "discord",
  "telegram",
  "googlemessages",
  "whatsapp",
]

/** The connected chats as the sidebar's connector threads. */
export function xDemoConnectorSessions(now = new Date()): Session[] {
  return X_DEMO_CHATS.map((chat, index) => {
    const at = new Date(now.getTime() - (index + 1) * 7 * 60_000).toISOString()
    return {
      id: `external:x-repost-${chat.key}`,
      type: "external",
      title: chat.name,
      status: "active",
      pinned: false,
      metadata: {
        source: chat.provider,
        provider: chat.provider,
        logoKey: chat.provider,
        connector: PROVIDER_LABEL[chat.provider],
        chat: chat.name,
        connectorThreadKind: chat.destinationKind,
      },
      createdAt: at,
      updatedAt: at,
    }
  })
}

/** Adds the connected chats to the account (scenario only, once). */
export function seedXRepostDemoScenario() {
  if (simulatorSessions.some((s) => s.id.startsWith("external:x-repost-")))
    return
  simulatorSessions.unshift(...xDemoConnectorSessions())
}

if (
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  isXRepostDemoScenario()
)
  seedXRepostDemoScenario()

/** Approval ids this scenario hands out; only these are answered here. */
const ID_PREFIX = "x-repost-"
export const X_DEMO_POST_PROPOSAL_ID = `${ID_PREFIX}post`
export const xDemoSendApprovalId = (chat: XDemoChat) =>
  `${ID_PREFIX}send-${chat.key}`

// ---------------------------------------------------------------------------
// Approval rows (server stand-in)
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000
const expiresAt = () => new Date(Date.now() + HOUR_MS).toISOString()

/** Opaque routing the real send carries; the card must not show it. */
function sendRouting(chat: XDemoChat): Record<string, unknown> {
  const n = X_DEMO_CHATS.indexOf(chat) + 1
  const opId = `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`
  if (chat.provider === "discord")
    return {
      account_id: "sim-discord-account",
      guild_id: "sim-guild-northstar",
      channel_id: `sim-channel-${chat.key}`,
      operation_id: opId,
    }
  return {
    connection_id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`,
    account_binding: "0".repeat(64),
    session_id: `sim:${chat.key}`,
    operation_id: opId,
  }
}

type SendStatus = "pending" | "applying" | "applied" | "rejected"
type PostStatus = "pending" | "executing" | "approved" | "denied"

interface SendRow {
  chat: XDemoChat
  status: SendStatus
  text: string
}

const sendRows = new Map<string, SendRow>()
let postStatus: PostStatus | undefined

/** Test-only and per turn: forget every decision. */
export function resetXRepostDemo(): void {
  sendRows.clear()
  postStatus = undefined
}

function sendArguments(chat: XDemoChat, text: string) {
  return { ...sendRouting(chat), text }
}

function sendRow(id: string, row: SendRow) {
  const { chat } = row
  const decided = row.status !== "pending"
  return {
    id,
    status: row.status,
    toolName: SEND_TOOL[chat.provider],
    toolTitle: `Send ${PROVIDER_LABEL[chat.provider]} message`,
    summary: "",
    arguments: sendArguments(chat, row.text),
    expiresAt: expiresAt(),
    presentation: {
      kind: "connected_send" as const,
      provider: chat.provider,
      recipient: chat.name,
      ...(chat.server ? { channel: chat.server } : {}),
      ...(chat.account ? { account: chat.account } : {}),
      destinationKind: chat.destinationKind,
      text: row.text,
      editable: !decided,
      editableFields: decided ? [] : ["text"],
      maxLength: chat.provider === "discord" ? 2000 : 4000,
    },
    ...(row.status === "applied"
      ? {
          result:
            chat.provider === "discord"
              ? { sent: true, service: "discord" }
              : { status: "succeeded", is_from_self: true },
        }
      : {}),
  }
}

function postRow() {
  return {
    proposalId: X_DEMO_POST_PROPOSAL_ID,
    status: postStatus ?? "pending",
    toolkitSlug: "twitter",
    appName: "Twitter",
    toolSlug: "TWITTER_CREATION_OF_A_POST",
    actionName: "Creation of a post",
    account: `@${X_DEMO_ACCOUNT.handle}`,
    arguments: { text: X_DEMO_POST_TEXT },
    expiresAt: expiresAt(),
    createdAt: new Date().toISOString(),
    ...(postStatus === "approved"
      ? {
          executedAt: new Date().toISOString(),
          // Composio's X result: the new post's id and text, no URL.
          result: {
            successful: true,
            data: {
              id: X_DEMO_POST_ID,
              text: X_DEMO_POST_TEXT,
              edit_history_tweet_ids: [X_DEMO_POST_ID],
            },
          },
        }
      : {}),
  }
}

type Response = {
  handled: true
  status: number
  body: unknown
  delayMs?: number
}

const ok = (body: unknown, delayMs?: number): Response => ({
  handled: true,
  status: 200,
  body,
  ...(delayMs ? { delayMs } : {}),
})
const refuse = (status: number, message: string): Response => ({
  handled: true,
  status,
  body: { error: message, message },
})

function editedText(raw: unknown): string | undefined {
  let body = raw
  if (typeof raw === "string") {
    try {
      body = JSON.parse(raw)
    } catch {
      return undefined
    }
  }
  if (!body || typeof body !== "object") return undefined
  const edits = (body as { edits?: unknown }).edits
  const text =
    edits && typeof edits === "object"
      ? (edits as { text?: unknown }).text
      : undefined
  return typeof text === "string" && text.trim() ? text.trim() : undefined
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Answers the approval reads and decisions for this scenario's ids, and
 * nothing else (any other id falls through to the simulator's other routes).
 */
export async function xRepostDemoResponse(
  path: string,
  method: string,
  body?: unknown
): Promise<Response | undefined> {
  const send = path.match(
    /^\/api\/v5\/tool-approvals\/(x-repost-send-[a-z0-9-]+)(?:\/(approve|reject))?(?:\?|$)/
  )
  if (send) {
    const id = send[1]
    const row = sendRows.get(id)
    if (!row) return refuse(404, "This request has ended.")
    const action = send[2]
    if (method === "GET" && !action) return ok(sendRow(id, row))
    if (method !== "POST" || !action) return undefined
    if (row.status !== "pending")
      return refuse(409, "This request was already decided.")
    if (action === "reject") {
      row.status = "rejected"
      return ok(sendRow(id, row))
    }
    row.text = editedText(body) ?? row.text
    row.status = "applying"
    await sleep(600)
    row.status = "applied"
    return ok(sendRow(id, row))
  }
  const post = path.match(
    /^\/api\/v2\/users\/[^/]+\/composio\/actions\/(x-repost-post)(?:\/(approve|deny))?(?:\?|$)/
  )
  if (!post) return undefined
  if (postStatus === undefined) return refuse(404, "This request has ended.")
  const action = post[2]
  if (method === "GET" && !action) return ok(postRow())
  if (method !== "POST" || !action) return undefined
  if (postStatus !== "pending")
    return refuse(409, "This action was already decided.")
  if (action === "deny") {
    postStatus = "denied"
    return ok(postRow())
  }
  postStatus = "executing"
  await sleep(900)
  postStatus = "approved"
  return ok(postRow())
}

// ---------------------------------------------------------------------------
// Chat turns
// ---------------------------------------------------------------------------

export type XDemoTurn = "post" | "share"

/** Which scripted turn a prompt starts, or null to fall through. */
export function xRepostDemoTurnFor(inputText: string): XDemoTurn | null {
  if (!isXRepostDemoScenario()) return null
  const text = inputText.toLowerCase()
  if (/\b(share|repost|send)\b/.test(text) && /\bchats?\b/.test(text))
    return "share"
  if (/\b(x|tweet|post)\b/.test(text) && /\b(write|draft|post)\b/.test(text))
    return "post"
  return null
}

interface ScriptedCall {
  id: string
  name: string
  args: Record<string, unknown>
  output: unknown
  ms: number
}

const POST_INTRO =
  "Here's a draft for your X account. It's under the 280 character limit and leads with what changed."
const POST_OUTRO = `It posts from @${X_DEMO_ACCOUNT.handle} only when you approve the card.`

const shareIntro = () =>
  postStatus === "approved"
    ? `Your post is live at ${X_DEMO_POST_URL}. I found your launch chats and wrote a short message for each one.`
    : "I found your launch chats and wrote a short message for each one. The X post isn't approved yet, so approve it before these go out."
const shareOutro = () => {
  const chats = xDemoSharedChats()
  return `That's ${chats.length} messages across Discord, Telegram, Google Messages and WhatsApp. Each card sends only when you approve it, and you can edit the text first.`
}

function postCalls(): ScriptedCall[] {
  return [
    {
      id: "x-repost-call-post",
      name: "TWITTER_CREATION_OF_A_POST",
      args: { text: X_DEMO_POST_TEXT },
      output: {
        kind: "composio_action_proposal",
        proposalId: X_DEMO_POST_PROPOSAL_ID,
        status: "awaiting_confirmation",
        message:
          "Review request created. The action was not run. Tell the user to approve or reject the on-screen card; do not claim the action completed.",
        spec: {
          proposalId: X_DEMO_POST_PROPOSAL_ID,
          appName: "Twitter",
          toolkitSlug: "twitter",
          actionName: "Creation of a post",
          toolSlug: "TWITTER_CREATION_OF_A_POST",
          account: `@${X_DEMO_ACCOUNT.handle}`,
          arguments: { text: X_DEMO_POST_TEXT },
          expiresAt: expiresAt(),
        },
      },
      ms: 700,
    },
  ]
}

function searchCalls(): ScriptedCall[] {
  return PROVIDERS.map((provider) => ({
    id: `x-repost-call-search-${provider}`,
    name: SEARCH_TOOL[provider],
    args: { query: "launch" },
    output: {
      result: {
        chats: X_DEMO_CHATS.filter((chat) => chat.provider === provider).map(
          (chat) => ({
            name: chat.name,
            ...(chat.server ? { server: chat.server } : {}),
            kind: chat.destinationKind,
          })
        ),
      },
    },
    ms: 450,
  }))
}

function sendCalls(): ScriptedCall[] {
  return xDemoSharedChats().map((chat) => {
    const id = xDemoSendApprovalId(chat)
    const args = sendArguments(chat, chat.text ?? "")
    return {
      id: `x-repost-call-${chat.key}`,
      name: SEND_TOOL[chat.provider],
      args,
      output: {
        kind: "tool_approval_proposal",
        approvalId: id,
        status: "pending",
        spec: {
          approvalId: id,
          toolName: SEND_TOOL[chat.provider],
          toolTitle: `Send ${PROVIDER_LABEL[chat.provider]} message`,
          summary: "",
          arguments: args,
          expiresAt: expiresAt(),
        },
      },
      ms: 260,
    }
  })
}

/** The calls a turn makes, in order. Exported for tests. */
export function xRepostDemoCalls(turn: XDemoTurn): ScriptedCall[] {
  return turn === "post" ? postCalls() : [...searchCalls(), ...sendCalls()]
}

/** Opens this turn's approval rows, as parking the calls does. */
function openApprovals(turn: XDemoTurn) {
  if (turn === "post") {
    postStatus = "pending"
    return
  }
  for (const chat of xDemoSharedChats())
    sendRows.set(xDemoSendApprovalId(chat), {
      chat,
      status: "pending",
      text: chat.text ?? "",
    })
}

const chunksOf = (text: string) =>
  text.match(/[\s\S]{1,18}(?:\s|$)|[\s\S]{1,18}/g) ?? [text]

export async function runXRepostDemoTurn(
  opts: PromptOptions,
  turn: XDemoTurn,
  record: typeof addSimulatorConversation
): Promise<string> {
  opts.onOpen?.()
  opts.onChatEmote?.({
    mood: "focused",
    phase: "prompt",
    motion: "",
    confidence: 0.9,
  })
  let text = ""
  const output: ContentV2[] = []
  const say = async (piece: string) => {
    for (const chunk of chunksOf(piece)) {
      await sleep(40)
      text += chunk
      opts.textCallback?.(chunk)
    }
  }
  const flushText = (from: number) => {
    if (text.length > from)
      output.push({ type: "text", content: text.slice(from) })
    return text.length
  }

  await sleep(500)
  let mark = 0
  if (turn === "post") {
    await say(`${POST_INTRO}\n\n> ${X_DEMO_POST_TEXT}\n\n`)
  } else {
    await say(`${shareIntro()}\n\n`)
  }
  mark = flushText(mark)
  openApprovals(turn)
  for (const call of xRepostDemoCalls(turn)) {
    const args = JSON.stringify(call.args)
    const result = JSON.stringify(call.output)
    opts.onToolCallProgress?.({ id: call.id, name: call.name, arguments: args })
    await sleep(call.ms)
    opts.onToolCallCompleted?.(call.id, call.name)
    opts.onToolResult?.({
      id: call.id,
      originToolName: call.name,
      output: result,
    })
    output.push(
      {
        type: "tool_call",
        content: "",
        toolCall: { id: call.id, name: call.name, args },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: call.id, output: result },
      }
    )
  }
  await say(turn === "post" ? POST_OUTRO : shareOutro())
  flushText(mark)
  opts.onChatEmote?.({
    mood: "dimples",
    phase: "response",
    motion: "",
    confidence: 0.9,
  })
  const memory = record(opts.sessionId, opts.input, text)
  memory.output = output
  opts.onPairID?.(memory.id)
  return text
}

/**
 * `?scenario=oaxaca-trip`: one spoken sentence, "Make a page about the Oaxaca
 * trip and send it to my friend.", becomes a travel page that lands in the
 * friend's Google Messages. Recorded for the "One sentence to Oaxaca" demo
 * video.
 *
 * Every person, address, id and link here is fictional. Nothing is sent: the
 * approval rows live in this module and only ids it hands out are answered.
 *
 * The turn follows the backend's page-link flow (backend
 * pkg/api/v2/chat_page.go, pkg/core/chat_page_link.go):
 *
 * 1. Personal plans: `search_memories` for the trip and the people in it
 *    (the memory is the only place the hot chocolate tradition lives), and the
 *    recalled memory heads the reply as `seed.memories`.
 * 2. A narrow inbox search (`gmail__fetch_emails`), then the latest
 *    confirmation (`gmail__fetch_message_by_message_id`). Only the later email
 *    has the class's new time; the page uses just the new time.
 * 3. The recipient: `google_messages_resolve_contact` must return one exact,
 *    sendable direct conversation.
 * 4. `artifacts` create (a self-contained HTML page) and present.
 * 5. `publish_artifact` with artifact_id, recipient, channel and a message
 *    without a URL, held for approval (the chat's PageLinkApproval card).
 * 6. Only after that approval returns a url: `google_messages_send_message`
 *    with the message and that exact URL, held as its own send approval.
 *
 * In production, step 6 arrives in a resumed turn after the approval. Here the
 * same reply waits for each decision and carries on, which shows the same
 * cards in the same order.
 */
import type { Session } from "@/api/sessions"
import type { ContentV2 } from "@/types/memory"
import type { PromptOptions } from "../streams/simulatePrompt"
import {
  type addSimulatorConversation,
  simulatorSessions,
} from "../mockChatState"
import {
  simulatorArtifactsSnapshot,
  updateSimulatorArtifacts,
} from "../mockFetchDittoAPI"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { setSimulatorDictationScript } from "../simulatorDictation"
import {
  isOaxacaTripScenario,
  OAXACA_EMAILS,
  OAXACA_FRIEND,
  OAXACA_LATEST_EMAIL,
  OAXACA_MEMORY,
  OAXACA_MESSAGE,
  OAXACA_PAGE,
  OAXACA_PROMPT,
  OAXACA_SEND_TEXT,
  OAXACA_SHARE_URL,
  type OaxacaEmail,
} from "./oaxacaTripFixtures"

export * from "./oaxacaTripFixtures"

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

const THEO_SESSION_ID = "external:oaxaca-googlemessages-theo"

/** Maya's existing Google Messages conversation with Theo. */
export function oaxacaConnectorSession(now = new Date()): Session {
  const at = new Date(now.getTime() - 3 * 60 * 60_000).toISOString()
  return {
    id: THEO_SESSION_ID,
    type: "external",
    title: OAXACA_FRIEND,
    status: "active",
    pinned: false,
    metadata: {
      source: "googlemessages",
      provider: "googlemessages",
      logoKey: "googlemessages",
      connector: "Google Messages",
      chat: OAXACA_FRIEND,
      connectorThreadKind: "dm",
    },
    createdAt: at,
    updatedAt: at,
  }
}

/** The reply's recalled-memory pill. */
export const oaxacaSeedMemories = () => [
  {
    pairID: OAXACA_MEMORY.pairID,
    preview: `User: ${OAXACA_MEMORY.prompt}`,
    timestamp: OAXACA_MEMORY.timestamp,
  },
]

/** Adds Theo's conversation and the voice line (scenario only, once). */
export function seedOaxacaTripScenario() {
  if (!simulatorSessions.some((s) => s.id === THEO_SESSION_ID))
    simulatorSessions.unshift(oaxacaConnectorSession())
  // The recorder replaces this with the voiced take and its word timings.
  setSimulatorDictationScript({ text: OAXACA_PROMPT })
}

if (
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  isOaxacaTripScenario()
)
  seedOaxacaTripScenario()

/** Saves the page as the `artifacts` create call does. */
function savePage() {
  if (simulatorArtifactsSnapshot().some((a) => a.id === OAXACA_PAGE.id)) return
  const bytes = new TextEncoder().encode(OAXACA_PAGE.html).length
  updateSimulatorArtifacts((artifacts) => [
    {
      ...(artifacts[0] ?? {
        downloadURL: "",
        fileURL: "",
        previewURL: "",
        storageKey: "",
        fileID: "",
        sourcePairID: "simulator-pair-1",
        messageRole: "assistant",
        contentIndex: 0,
      }),
      id: OAXACA_PAGE.id,
      userId: SIMULATOR_USER_ID,
      agentId: OAXACA_PAGE.agentId,
      path: OAXACA_PAGE.path,
      title: OAXACA_PAGE.title,
      artifactType: "html",
      fileType: "html",
      contentType: "text/html; charset=utf-8",
      content: OAXACA_PAGE.html,
      originalFilename: "oaxaca-weekend.html",
      metadata: { source: "simulator" },
      revision: 1,
      editable: true,
      sizeBytes: bytes,
      totalLines: OAXACA_PAGE.html.split("\n").length,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    ...artifacts,
  ])
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  )
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")
}

// ---------------------------------------------------------------------------
// Approval rows (server stand-in)
// ---------------------------------------------------------------------------

export const OAXACA_LINK_APPROVAL_ID = "oaxaca-page-link"
export const OAXACA_SEND_APPROVAL_ID = "oaxaca-send-theo"

type Status = "pending" | "applying" | "applied" | "rejected"

interface Row {
  status: Status
  arguments: Record<string, unknown>
  text?: string
  decided: Promise<Status>
  settle: (status: Status) => void
}

const rows = new Map<string, Row>()
const HOUR_MS = 60 * 60 * 1000
const expiresAt = () => new Date(Date.now() + HOUR_MS).toISOString()

/** Test-only and per turn: forget every decision. */
export function resetOaxacaTrip(): void {
  for (const row of rows.values()) row.settle("rejected")
  rows.clear()
}

function openRow(id: string, args: Record<string, unknown>, text?: string) {
  let settle!: (status: Status) => void
  const decided = new Promise<Status>((resolve) => {
    settle = resolve
  })
  const row: Row = { status: "pending", arguments: args, text, decided, settle }
  rows.set(id, row)
  return row
}

/** Opaque routing the real send carries; the card must not show it. */
const SEND_ROUTING = {
  source: "live",
  account_id: "sim-googlemessages-account",
  channel_id: "sim-googlemessages-theo",
  operation_id: "00000000-0000-4000-8000-000000000431",
}

function linkRow(row: Row) {
  return {
    id: OAXACA_LINK_APPROVAL_ID,
    status: row.status,
    toolName: "publish_artifact",
    toolTitle: "Create page link",
    summary: "",
    surface: "chat",
    arguments: row.arguments,
    expiresAt: expiresAt(),
    ...(row.status === "applied"
      ? { result: { url: OAXACA_SHARE_URL, visibility: "unlisted" } }
      : {}),
  }
}

function sendRow(row: Row) {
  const decided = row.status !== "pending"
  const text = row.text ?? OAXACA_SEND_TEXT
  return {
    id: OAXACA_SEND_APPROVAL_ID,
    status: row.status,
    toolName: "google_messages_send_message",
    toolTitle: "Send Google Messages message",
    summary: "",
    arguments: { ...SEND_ROUTING, text },
    expiresAt: expiresAt(),
    presentation: {
      kind: "connected_send" as const,
      provider: "googlemessages",
      recipient: OAXACA_FRIEND,
      destinationKind: "dm",
      text,
      editable: !decided,
      editableFields: decided ? [] : ["text"],
      maxLength: 4000,
    },
    ...(row.status === "applied"
      ? { result: { status: "succeeded", is_from_self: true } }
      : {}),
  }
}

type Response = { handled: true; status: number; body: unknown }
const ok = (body: unknown): Response => ({ handled: true, status: 200, body })
const refuse = (status: number, message: string): Response => ({
  handled: true,
  status,
  body: { error: message, message },
})

/**
 * The send card's edit, as connectedSendReviewRequests.ts reads it: no edit
 * keeps the draft, a non-empty `text` replaces it, and an empty text or any
 * other field is refused.
 */
function sendEdit(
  raw: unknown
):
  | { text?: string }
  | { error: "approval_edit_empty" | "approval_edit_not_allowed" } {
  let body = raw
  if (typeof raw === "string") {
    try {
      body = raw ? JSON.parse(raw) : undefined
    } catch {
      return { error: "approval_edit_not_allowed" }
    }
  }
  const edits =
    body && typeof body === "object"
      ? (body as { edits?: unknown }).edits
      : undefined
  if (edits === undefined || edits === null) return {}
  if (typeof edits !== "object" || Array.isArray(edits))
    return { error: "approval_edit_not_allowed" }
  const fields = edits as Record<string, unknown>
  for (const [key, value] of Object.entries(fields))
    if (key !== "text" && value !== undefined && value !== null)
      return { error: "approval_edit_not_allowed" }
  if (fields.text === undefined || fields.text === null) return {}
  if (typeof fields.text !== "string")
    return { error: "approval_edit_not_allowed" }
  const text = fields.text.trim()
  return text ? { text } : { error: "approval_edit_empty" }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Answers this scenario's approval reads and decisions, nothing else. */
export async function oaxacaTripResponse(
  path: string,
  method: string,
  body?: unknown
): Promise<Response | undefined> {
  const match = path.match(
    /^\/api\/v5\/tool-approvals\/(oaxaca-[a-z-]+)(?:\/(approve|reject))?(?:\?|$)/
  )
  if (!match) return undefined
  const id = match[1]!
  const row = rows.get(id)
  if (!row) return refuse(404, "This request has ended.")
  const view = () =>
    ok(id === OAXACA_LINK_APPROVAL_ID ? linkRow(row) : sendRow(row))
  const action = match[2]
  if (method === "GET" && !action) return view()
  if (method !== "POST" || !action) return undefined
  if (row.status !== "pending")
    return refuse(409, "This request was already decided.")
  if (action === "reject") {
    row.status = "rejected"
    row.settle("rejected")
    return view()
  }
  if (id === OAXACA_SEND_APPROVAL_ID) {
    const edit = sendEdit(body)
    if ("error" in edit) return refuse(400, edit.error)
    row.text = edit.text ?? row.text
  }
  row.status = "applying"
  await sleep(id === OAXACA_SEND_APPROVAL_ID ? 900 : 600)
  row.status = "applied"
  row.settle("applied")
  return view()
}

// ---------------------------------------------------------------------------
// The turn
// ---------------------------------------------------------------------------

/** True for the spoken request (matched loosely so a retake can vary). */
export function isOaxacaTripPrompt(inputText: string): boolean {
  if (!isOaxacaTripScenario()) return false
  const text = inputText.toLowerCase()
  return (
    /\boaxaca\b/.test(text) &&
    /\b(page|site|webpage)\b/.test(text) &&
    /\b(send|share)\b/.test(text)
  )
}

interface ScriptedCall {
  id: string
  name: string
  args: Record<string, unknown>
  output: unknown
  ms: number
}

const emailSummary = (mail: OaxacaEmail) => ({
  messageId: mail.messageId,
  threadId: "sim-thread-oaxaca-class",
  sender: mail.sender,
  subject: mail.subject,
  messageTimestamp: mail.date,
  preview: { body: mail.body.slice(0, 90) },
})

/** Reads before drafting: memory, inbox, recipient. Exported for tests. */
export function oaxacaResearchCalls(): ScriptedCall[] {
  return [
    {
      id: "oaxaca-call-memories",
      name: "search_memories",
      args: { queries: ["Oaxaca trip with my friend, plans and traditions"] },
      output: {
        queries: [
          {
            query_index: 0,
            results: [
              {
                id: OAXACA_MEMORY.pairID,
                timestamp: OAXACA_MEMORY.timestamp,
                summary: `User: ${OAXACA_MEMORY.prompt}\nDitto: ${OAXACA_MEMORY.response}`,
              },
            ],
          },
        ],
      },
      ms: 900,
    },
    {
      id: "oaxaca-call-inbox",
      name: "gmail__fetch_emails",
      args: { query: "Oaxaca cooking class", max_results: 5 },
      output: {
        successful: true,
        data: { messages: [...OAXACA_EMAILS].reverse().map(emailSummary) },
      },
      ms: 1100,
    },
    {
      id: "oaxaca-call-latest",
      name: "gmail__fetch_message_by_message_id",
      args: { message_id: OAXACA_LATEST_EMAIL.messageId },
      output: {
        successful: true,
        data: {
          ...emailSummary(OAXACA_LATEST_EMAIL),
          messageText: OAXACA_LATEST_EMAIL.body,
        },
      },
      ms: 700,
    },
    {
      id: "oaxaca-call-recipient",
      name: "google_messages_resolve_contact",
      args: { name: OAXACA_FRIEND },
      output: {
        status: "single_exact_match",
        can_send: true,
        contact: { name: OAXACA_FRIEND, kind: "dm" },
        account_id: SEND_ROUTING.account_id,
        channel_id: SEND_ROUTING.channel_id,
      },
      ms: 600,
    },
  ]
}

function pageCalls(): ScriptedCall[] {
  const artifact = {
    id: OAXACA_PAGE.id,
    agent_id: OAXACA_PAGE.agentId,
    title: OAXACA_PAGE.title,
    path: OAXACA_PAGE.path,
    revision: 1,
  }
  return [
    {
      id: "oaxaca-call-create",
      name: "artifacts",
      args: {
        operation: "create",
        path: OAXACA_PAGE.path,
        title: OAXACA_PAGE.title,
      },
      output: { operation: "create", artifact },
      ms: 1600,
    },
    {
      id: "oaxaca-call-present",
      name: "artifacts",
      args: { operation: "present", artifact_id: OAXACA_PAGE.id },
      output: { operation: "present", artifact },
      ms: 350,
    },
  ]
}

function proposalCall(
  callId: string,
  approvalId: string,
  toolName: string,
  toolTitle: string,
  args: Record<string, unknown>
): ScriptedCall {
  return {
    id: callId,
    name: toolName,
    args,
    output: {
      kind: "tool_approval_proposal",
      approvalId,
      status: "pending",
      spec: {
        approvalId,
        toolName,
        toolTitle,
        summary: "",
        arguments: args,
        expiresAt: expiresAt(),
      },
    },
    ms: 500,
  }
}

/** The page-link request: no URL in the message, all four fields together. */
export async function oaxacaLinkArguments() {
  return {
    artifact_id: OAXACA_PAGE.id,
    agent_id: OAXACA_PAGE.agentId,
    title: OAXACA_PAGE.title,
    visibility: "unlisted",
    revision: 1,
    sha256: await sha256Hex(OAXACA_PAGE.html),
    recipient: OAXACA_FRIEND,
    channel: "Google Messages",
    message: OAXACA_MESSAGE,
  }
}

const FOUND = `Your friend on this trip is ${OAXACA_FRIEND}, and you already have a Google Messages chat with him. The latest email from the cooking school moves Saturday's class to 10:30 AM, so the page uses the new time, with hot chocolate after the market like always.`
const PAGE_READY = `To send the page to ${OAXACA_FRIEND}, I need an unlisted link first. Anyone with the link can open it.`
const LINK_READY = `The link is ready. Here's the text for ${OAXACA_FRIEND}; it sends only when you approve it.`
const SENT = `Sent to ${OAXACA_FRIEND} in Google Messages.`
const STOPPED = "Okay, I kept the page private and sent nothing."

const chunksOf = (text: string) =>
  text.match(/[\s\S]{1,18}(?:\s|$)|[\s\S]{1,18}/g) ?? [text]

export async function runOaxacaTripTurn(
  opts: PromptOptions,
  record: typeof addSimulatorConversation
): Promise<string> {
  resetOaxacaTrip()
  opts.onOpen?.()
  opts.onChatEmote?.({
    mood: "focused",
    phase: "prompt",
    motion: "",
    confidence: 0.9,
  })
  const seedMemories = oaxacaSeedMemories()
  opts.onSeedMemories?.({ memories: seedMemories })

  let text = ""
  const output: ContentV2[] = []
  let mark = 0
  const flushText = () => {
    if (text.length > mark)
      output.push({ type: "text", content: text.slice(mark) })
    mark = text.length
  }
  const say = async (piece: string) => {
    for (const chunk of chunksOf(piece)) {
      await sleep(40)
      text += chunk
      opts.textCallback?.(chunk)
    }
  }
  const call = async (c: ScriptedCall) => {
    flushText()
    const args = JSON.stringify(c.args)
    const result = JSON.stringify(c.output)
    opts.onToolCallProgress?.({ id: c.id, name: c.name, arguments: args })
    await sleep(c.ms)
    opts.onToolCallCompleted?.(c.id, c.name)
    opts.onToolResult?.({ id: c.id, originToolName: c.name, output: result })
    output.push(
      {
        type: "tool_call",
        content: "",
        toolCall: { id: c.id, name: c.name, args },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: c.id, output: result },
      }
    )
  }

  await sleep(500)
  for (const c of oaxacaResearchCalls()) await call(c)
  savePage()
  for (const c of pageCalls()) await call(c)
  // Narration between tool calls folds into the reply's working state, so
  // what Ditto found leads the text under the page, as a real reply reads.
  await say(`${FOUND}\n\n${PAGE_READY}\n\n`)

  const linkArgs = await oaxacaLinkArguments()
  const link = openRow(OAXACA_LINK_APPROVAL_ID, linkArgs)
  await call(
    proposalCall(
      "oaxaca-call-link",
      OAXACA_LINK_APPROVAL_ID,
      "publish_artifact",
      "Create page link",
      linkArgs
    )
  )

  if ((await link.decided) === "applied") {
    await sleep(700)
    await say(`${LINK_READY}\n\n`)
    const sendArgs = { ...SEND_ROUTING, text: OAXACA_SEND_TEXT }
    const send = openRow(OAXACA_SEND_APPROVAL_ID, sendArgs, OAXACA_SEND_TEXT)
    await call(
      proposalCall(
        "oaxaca-call-send",
        OAXACA_SEND_APPROVAL_ID,
        "google_messages_send_message",
        "Send Google Messages message",
        sendArgs
      )
    )
    const sent = (await send.decided) === "applied"
    await sleep(400)
    await say(sent ? SENT : STOPPED)
  } else {
    await say(STOPPED)
  }
  flushText()

  opts.onChatEmote?.({
    mood: "dimples",
    phase: "response",
    motion: "",
    confidence: 0.9,
  })
  const memory = record(opts.sessionId, opts.input, text)
  memory.output = output
  memory.seedMemories = seedMemories
  opts.onPairID?.(memory.id)
  return text
}

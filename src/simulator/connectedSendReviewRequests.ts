/** Stateful local responses for the real approval cards' WhatsApp, Slack,
 * Gmail and Outlook views (DITTO-2469). Synthetic only: no provider is
 * called, no address is real, and nothing leaves the simulator. Approve
 * applies an edit the way the server does (only the fields sent, checked)
 * and echoes the result; contacts answer from a fixed sample list. */
import type { SendPresentation } from "@/api/sendPresentation"
import { chatTooLong, normalizeAddress, sendLength } from "@/lib/sendEdit"

export type ConnectedSendVariant =
  | "whatsapp"
  | "slack-self"
  | "gmail"
  | "gmail-html"
  | "gmail-html-images"
  | "gmail-sender-unknown"
  | "gmail-contacts-off"
  | "gmail-contacts-failing"
  | "gmail-uncertain"
  | "gmail-sender-changed"
  | "outlook"
  | "outlook-reply"
  | "outlook-draft"
  | "gmail-reply"
  | "slack-channel"
  | "slack-blocks"
  | "gmail-compose"
  | "gmail-alias"
  | "gmail-cc-only"
  | "gmail-head-style"
  | "gmail-remote-style"
  | "outlook-reply-unknown"

const ALL_VARIANTS: readonly ConnectedSendVariant[] = [
  "whatsapp",
  "slack-self",
  "gmail",
  "gmail-html",
  "gmail-html-images",
  "gmail-sender-unknown",
  "gmail-contacts-off",
  "gmail-contacts-failing",
  "gmail-uncertain",
  "gmail-sender-changed",
  "outlook",
  "outlook-reply",
  "outlook-draft",
  "gmail-reply",
  "slack-channel",
  "slack-blocks",
  "gmail-compose",
  "gmail-alias",
  "gmail-cc-only",
  "gmail-head-style",
  "gmail-remote-style",
  "outlook-reply-unknown",
]

/** Which card a variant draws: a native tool approval or a connected app's. */
export const connectedSendSource = (variant: ConnectedSendVariant) =>
  variant.startsWith("outlook") ||
  variant === "gmail-reply" ||
  variant === "gmail-compose" ||
  variant === "gmail-alias" ||
  variant === "gmail-cc-only" ||
  variant === "gmail-head-style" ||
  variant === "gmail-remote-style" ||
  variant.startsWith("slack-channel") ||
  variant === "slack-blocks"
    ? "composio"
    : "tool"

const CONTACTS = [
  { name: "Ana Ruiz", email: "ana.ruiz@example.com" },
  { name: "Ana Okafor", email: "ana.okafor@example.org" },
  { name: "Bo Lindqvist", email: "bo@example.net" },
  { name: "Priya Shah", email: "priya.shah@example.com" },
  { name: "Sam Carter", email: "sam@example.com" },
]

const HTML_BODY =
  "<p>Hi Sam,</p><p>Here's the plan for <strong>Thursday</strong>:</p><ul><li>Meet at 6 by the north entrance</li><li>Bring the <em>blue folder</em></li></ul><p>See you there.</p>"

const routing = {
  connection_id: "00000000-0000-4000-8000-000000000011",
  account_binding: "0".repeat(64),
  session_id: "sample:session",
  operation_id: "00000000-0000-4000-8000-000000000012",
}

type Scope = {
  id: string
  variant: ConnectedSendVariant
  status: string
  presentation: SendPresentation
  arguments: Record<string, unknown>
  result?: unknown
}

// Per variant and page load: the first time a variant is shown after a
// reload it has the same id as the first time before, so its draft (kept
// under that id) comes back, like a real card re-reading one approval.
const shown = new Map<ConnectedSendVariant, number>()
let current: Scope | undefined
let contactQueries: string[] = []

export function clearConnectedSendReview() {
  current = undefined
  contactQueries = []
}

/** Contact queries the sample has answered, newest last. */
export function connectedSendContactQueries(): string[] {
  return [...contactQueries]
}

function email(
  provider: "gmail" | "outlook",
  overrides: Partial<SendPresentation> = {}
): SendPresentation {
  return {
    kind: "email_send",
    provider,
    sender: provider === "gmail" ? "you@example.com" : "you@contoso.example",
    to: ["sam@example.com"],
    cc: [],
    bcc: [],
    subject: "Thursday plan",
    body: "Hi Sam,\n\nMeet at 6 by the north entrance, and bring the blue folder.\n\nSee you there.",
    bodyFormat: "text",
    hasSubject: true,
    toRequired: provider === "outlook",
    editable: true,
    editableFields: ["to", "cc", "bcc", "subject", "body"],
    maxLength: 100000,
    ...overrides,
  }
}

function presentationFor(variant: ConnectedSendVariant): SendPresentation {
  switch (variant) {
    case "whatsapp":
      return {
        kind: "connected_send",
        provider: "whatsapp",
        recipient: "Sample Contact",
        text: "Running ten minutes late, save me a seat.",
        editable: true,
        editableFields: ["text"],
        maxLength: 4000,
      }
    case "slack-self":
      return {
        kind: "connected_send",
        provider: "slack",
        recipient: "",
        recipientIsSelf: true,
        text: "Reminder: send the Q3 numbers to finance by Friday.",
        editable: true,
        editableFields: ["text"],
        maxLength: 4000,
        maxBytes: 4000,
      }
    case "slack-channel":
      return {
        kind: "connected_send",
        provider: "slack",
        recipient: "#launch-room",
        text: "*Launch is go* for 10am. Thanks, everyone.",
        editable: true,
        editableFields: ["text"],
        maxLength: 12000,
      }
    case "slack-blocks":
      return {
        kind: "connected_send",
        provider: "slack",
        recipient: "#launch-room",
        text: "Launch checklist",
        readOnly: "blocks",
        editable: false,
        editableFields: [],
        maxLength: 12000,
      }
    case "gmail-html":
      return email("gmail", { body: HTML_BODY, bodyFormat: "html" })
    case "gmail-html-images":
      return email("gmail", {
        body: `<p>Our new logo:</p><img src="https://images.example.invalid/logo.png" alt="Logo">${HTML_BODY}`,
        bodyFormat: "html",
      })
    case "gmail-sender-unknown":
      return email("gmail", { sender: "", editable: false, editableFields: [] })
    case "gmail-reply":
      return email("gmail", {
        subject: "",
        hasSubject: false,
        isReply: true,
        reply: "thread",
        attachments: 1,
        body: HTML_BODY,
        bodyFormat: "html",
        editableFields: ["to", "cc", "bcc", "body"],
      })
    case "outlook":
      return email("outlook", { toRequired: true })
    // Connected Gmail compose (GMAIL_SEND_EMAIL): the path the baseline's
    // real Gmail cards take. Cc or Bcc alone is enough for it.
    case "gmail-compose":
      return email("gmail", { signature: true })
    case "gmail-alias":
      return email("gmail", { from: "team@example.com", signature: true })
    case "gmail-cc-only":
      return email("gmail", {
        to: [],
        cc: ["sam@example.com"],
        signature: true,
      })
    case "gmail-head-style":
      return email("gmail", {
        bodyFormat: "html",
        body: `<html><head><style>p{color:#245}</style></head><body>${HTML_BODY}</body></html>`,
      })
    case "gmail-remote-style":
      return email("gmail", {
        bodyFormat: "html",
        body: `<p style="background:url(https://track.example.invalid/p.gif);position:fixed;inset:0;z-index:99">Hi Sam,</p>${HTML_BODY}`,
      })
    case "outlook-reply-unknown":
      return email("outlook", {
        to: [],
        subject: "",
        hasSubject: false,
        toFixed: true,
        recipientUnknown: true,
        isReply: true,
        reply: "message",
        body: "Thanks, that works for me.",
        editable: false,
        editableFields: [],
      })
    case "outlook-reply":
      return email("outlook", {
        to: ["sam@example.com"],
        subject: "",
        hasSubject: false,
        toFixed: true,
        isReply: true,
        reply: "message",
        attachments: 2,
        body: "Thanks, that works for me. I'll bring the folder.",
        editableFields: ["cc", "bcc", "body"],
      })
    case "outlook-draft":
      return email("outlook", {
        readOnly: "draft",
        editable: false,
        editableFields: [],
      })
    default:
      // Native gmail_send needs a To.
      return email("gmail", { toRequired: true })
  }
}

const toolNames: Partial<Record<ConnectedSendVariant, string>> = {
  whatsapp: "whatsapp_send_message",
  "slack-self": "slack_personal_send_message",
}

const composioTools: Partial<
  Record<ConnectedSendVariant, [string, string, string]>
> = {
  outlook: ["outlook", "Outlook", "OUTLOOK_SEND_EMAIL"],
  "outlook-reply": ["outlook", "Outlook", "OUTLOOK_REPLY_EMAIL"],
  "outlook-draft": ["outlook", "Outlook", "OUTLOOK_SEND_DRAFT"],
  "gmail-reply": ["gmail", "Gmail", "GMAIL_REPLY_TO_THREAD"],
  "gmail-compose": ["gmail", "Gmail", "GMAIL_SEND_EMAIL"],
  "gmail-alias": ["gmail", "Gmail", "GMAIL_SEND_EMAIL"],
  "gmail-cc-only": ["gmail", "Gmail", "GMAIL_SEND_EMAIL"],
  "gmail-head-style": ["gmail", "Gmail", "GMAIL_SEND_EMAIL"],
  "gmail-remote-style": ["gmail", "Gmail", "GMAIL_SEND_EMAIL"],
  "outlook-reply-unknown": ["outlook", "Outlook", "OUTLOOK_REPLY_EMAIL"],
  "slack-channel": ["slack", "Slack", "SLACK_SEND_MESSAGE"],
  "slack-blocks": ["slack", "Slack", "SLACK_SEND_MESSAGE"],
}

/** The held tool a native variant parks, for its envelope. */
export const connectedSendToolName = (variant: ConnectedSendVariant) =>
  toolNames[variant] ?? "gmail_send"

/** The connected app and action a Composio variant proposes. */
export const connectedSendComposioTool = (variant: ConnectedSendVariant) =>
  composioTools[variant] ?? ["gmail", "Gmail", "GMAIL_SEND_EMAIL"]

export function prepareConnectedSendReview(
  variant: ConnectedSendVariant = "gmail"
): string {
  const source = connectedSendSource(variant)
  const n = (shown.get(variant) ?? 0) + 1
  shown.set(variant, n)
  const index = ALL_VARIANTS.indexOf(variant) + 1
  const id =
    source === "tool"
      ? `review-send-${variant}-${n}`
      : `00000000-0000-4000-8000-${String(index * 1000 + n).padStart(12, "0")}`
  const presentation = presentationFor(variant)
  current = {
    id,
    variant,
    status: "pending",
    presentation,
    arguments:
      presentation.kind === "connected_send"
        ? { ...routing, text: presentation.text }
        : {
            to: presentation.to?.join(", "),
            subject: presentation.subject,
            body: presentation.body,
          },
  }
  contactQueries = []
  return id
}

function parse(raw: unknown): Record<string, unknown> {
  let body = raw
  if (typeof raw === "string") {
    try {
      body = JSON.parse(raw)
    } catch {
      return {}
    }
  }
  return body && typeof body === "object"
    ? (body as Record<string, unknown>)
    : {}
}

function rowFor(scope: Scope) {
  if (connectedSendSource(scope.variant) === "tool")
    return {
      id: scope.id,
      status: scope.status,
      toolName: connectedSendToolName(scope.variant),
      toolTitle: "Send",
      summary: "",
      arguments: scope.arguments,
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      presentation: scope.presentation,
      result: scope.result,
    }
  const [toolkit, app, tool] = connectedSendComposioTool(scope.variant)
  return {
    proposalId: scope.id,
    status: scope.status,
    toolkitSlug: toolkit,
    appName: app,
    toolSlug: tool,
    actionName: "Send",
    account: "ca_sample_pinned",
    arguments: scope.arguments,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    createdAt: new Date().toISOString(),
    presentation: scope.presentation,
    result: scope.result,
  }
}

type Response = {
  handled: true
  status: number
  body: unknown
  delayMs?: number
}

const refuse = (status: number, code: string): Response => ({
  handled: true,
  status,
  body: { error: code, code, message: "Sample refusal" },
})

/** Applies an edit the way the server would, or answers its refusal. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const SUBJECT_CONTROL = /[\u0000-\u001f\u007f-\u009f]/

function applyEdit(
  scope: Scope,
  edits: Record<string, unknown>
): { refusal: Response } | { next: SendPresentation } {
  const p = scope.presentation
  const allowed = new Set(p.editableFields ?? [])
  const no = (code: string) => ({ refusal: refuse(400, code) })
  // As the server decodes edits: a JSON null is the field left out, and any
  // other value of the wrong type is refused, never ignored.
  const present = (key: string) =>
    edits[key] !== undefined && edits[key] !== null
  for (const key of Object.keys(edits)) {
    if (!allowed.has(key) && present(key))
      return no("approval_edit_not_allowed")
  }
  for (const key of ["text", "subject", "body"] as const)
    if (present(key) && typeof edits[key] !== "string")
      return no("approval_edit_not_allowed")
  const next = { ...p }
  for (const field of ["to", "cc", "bcc"] as const) {
    if (!present(field)) continue
    const value = edits[field]
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
      return no("approval_edit_not_allowed")
    // The card's own address rule, 254-byte bound included (review
    // f_17cee5feb856).
    if (value.some((item) => normalizeAddress(item as string) === null))
      return no("approval_edit_invalid_recipient")
    next[field] = value as string[]
  }
  const total =
    (next.to?.length ?? 0) + (next.cc?.length ?? 0) + (next.bcc?.length ?? 0)
  if (p.kind === "email_send" && total > 50)
    return no("approval_edit_too_many_recipients")
  if (!p.toFixed && p.kind === "email_send" && total === 0)
    return no("approval_edit_no_recipient")
  // A reply's recipient is fixed: it needs no To (review f_2016d3a000fd).
  if (p.toRequired && !p.toFixed && (next.to?.length ?? 0) === 0)
    return no("approval_edit_no_recipient")
  if (present("subject")) {
    // The server's subject rule: trimmed, no control character anywhere
    // (tab, NUL, CR/LF), at most 500 characters.
    const subject = (edits.subject as string).trim()
    if (SUBJECT_CONTROL.test(subject) || sendLength(subject) > 500)
      return no("approval_edit_invalid_subject")
    next.subject = subject
  }
  if (present("body")) {
    const body = edits.body as string
    if ([...body].length > (p.maxLength ?? 100_000))
      return no("approval_edit_too_long")
    next.body = body
  }
  if (
    p.kind === "email_send" &&
    !(next.subject ?? "").trim() &&
    !(next.body ?? "").trim()
  )
    return no("approval_edit_empty")
  if (present("text")) {
    const text = (edits.text as string).trim()
    if (!text) return no("approval_edit_empty")
    // The same character and UTF-8 byte limits the card and server apply.
    if (chatTooLong(text, p.maxLength ?? 4000, p.maxBytes))
      return no("approval_edit_too_long")
    next.text = text
  }
  return { next: { ...next, editable: false, editableFields: [] } }
}

// Ids this fixture hands out. Only these are answered here: a stale one
// (an earlier sample, or after the review was cleared) gets a handled 404
// so a draft can never reach a real API, and any other id passes through
// to the simulator's other routes untouched.
const OWNED_TOOL_ID = /^review-send-[a-z0-9-]+$/
const OWNED_PROPOSAL_ID = /^00000000-0000-4000-8000-\d{12}$/
export const ownsConnectedSendId = (id: unknown) =>
  typeof id === "string" &&
  (OWNED_TOOL_ID.test(id) || OWNED_PROPOSAL_ID.test(id))

export async function connectedSendReviewResponse(
  path: string,
  method: string,
  raw?: unknown
): Promise<Response | undefined> {
  if (
    path.startsWith("/api/v5/approval-contacts/search") &&
    method === "POST"
  ) {
    const body = parse(raw)
    if (!ownsConnectedSendId(body.id)) return undefined
    if (!current || body.id !== current.id || current.status !== "pending")
      return refuse(404, "not_found")
    const query = String(body.query ?? "").toLowerCase()
    contactQueries.push(query)
    if (current.variant === "gmail-contacts-off")
      return {
        handled: true,
        status: 200,
        body: { status: "not_connected", provider: "google", contacts: [] },
      }
    if (current.variant === "gmail-contacts-failing")
      return refuse(502, "contacts_failed")
    const contacts = CONTACTS.filter(
      (contact) =>
        contact.name.toLowerCase().includes(query) ||
        contact.email.includes(query)
    )
    // A short query answers slowly, so typing on past it shows a slower,
    // older answer is dropped rather than replacing the newer one.
    return {
      handled: true,
      status: 200,
      delayMs: query.length <= 2 ? 900 : 150,
      body: { status: "ok", provider: "google", contacts },
    }
  }
  const tool = path.match(
    /^\/api\/v5\/tool-approvals\/(review-send-[^/?]+)(?:\/(approve|reject))?(?:\?|$)/
  )
  const composio = path.match(
    /^\/api\/v2\/users\/[^/]+\/composio\/actions\/(00000000-0000-4000-8000-\d{12})(?:\/(approve|deny))?(?:\?|$)/
  )
  const match = tool ?? composio
  if (!match) return undefined
  if (!current || current.id !== match[1]) return refuse(404, "review_ended")
  const scope = current
  const action = match[2]
  if (method === "GET" && !action)
    return { handled: true, status: 200, body: rowFor(scope) }
  if (method !== "POST" || !action) return undefined
  if (scope.status !== "pending") return refuse(409, "already_decided")
  if (action === "reject" || action === "deny") {
    scope.status = tool ? "rejected" : "denied"
    scope.presentation = {
      ...scope.presentation,
      editable: false,
      editableFields: [],
    }
    return { handled: true, status: 200, body: rowFor(scope) }
  }
  const body = parse(raw)
  if (scope.variant === "gmail-sender-changed")
    return refuse(409, "approval_edit_sender_changed")
  // `edits` absent or null is an ordinary approval; anything but an
  // object is refused, as the server's decode does.
  if (
    body.edits !== undefined &&
    body.edits !== null &&
    (typeof body.edits !== "object" || Array.isArray(body.edits))
  )
    return refuse(400, "approval_edit_not_allowed")
  const edits = (body.edits ?? {}) as Record<string, unknown>
  const checked = applyEdit(scope, edits)
  if ("refusal" in checked) return checked.refusal
  // Claimed before the slow part, as the server claims before it runs: a
  // second approve (or a reject) now gets 409, and the row reads as
  // running, not as a pending draft still open for edits or contacts.
  scope.status = tool ? "applying" : "executing"
  scope.presentation = checked.next
  await new Promise((resolve) => setTimeout(resolve, 700))
  if (current !== scope) return refuse(404, "review_ended")
  scope.status = tool ? "applied" : "approved"
  const [toolkit] = connectedSendComposioTool(scope.variant)
  scope.result =
    scope.variant === "gmail-uncertain"
      ? {}
      : scope.presentation.kind === "email_send"
        ? toolkit === "outlook" && !tool
          ? { status_code: 202 }
          : { id: "sample-message-1", threadId: "sample-thread-1" }
        : tool
          ? { status: "succeeded", is_from_self: true }
          : { data: { ok: true, ts: "1700000000.000100" } }
  return { handled: true, status: 200, body: rowFor(scope) }
}

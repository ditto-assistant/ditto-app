import { msg, type TranslateFn } from "@/i18n"
import type { ToolApproval } from "@/api/chatToolApprovals"

/**
 * What a person needs to decide about a held tool call: who asked, what it does
 * and with which values, all in words. Nothing here reads as code: `askedBy` and
 * `asked_by` are both "Asked by", and nested values are rows, not JSON.
 */
export type ApprovalReview = Pick<
  ToolApproval,
  | "toolName"
  | "toolTitle"
  | "summary"
  | "arguments"
  | "presentation"
  | "requestedBy"
  | "surface"
  | "endpointId"
  | "computerName"
  | "computerTargetApp"
  | "computerTargetOrigin"
  | "createdAt"
  | "expiresAt"
>

export type ReviewValue =
  | { kind: "text"; text: string; exact?: string }
  | { kind: "list"; items: ReviewValue[] }
  | { kind: "group"; fields: ReviewField[] }
export type ReviewField = { label: string; value: ReviewValue }

const ACRONYMS = new Map(
  [
    "AI",
    "API",
    "CC",
    "BCC",
    "CSS",
    "CSV",
    "DM",
    "HTML",
    "HTTP",
    "ID",
    "IDs",
    "IP",
    "JSON",
    "KG",
    "PDF",
    "PR",
    "SMS",
    "SQL",
    "UI",
    "UID",
    "URL",
    "URLs",
    "UTC",
    "UUID",
  ].map((word) => [word.toLowerCase(), word])
)

/** Text that needs the width of the card: a message, not a name or an address. */
export const isLongText = (value: ReviewValue): boolean =>
  value.kind === "text" &&
  (value.text.length > 120 || value.text.trim().includes("\n"))

/** `askedBy`, `asked_by`, `ASKED-BY` → "Asked by"; `userID` → "User ID". */
export function readableName(name: string): string {
  const words = name
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, (whole, caps: string, rest: string) =>
      // "userIDs" is "user IDs", not "user I Ds".
      ACRONYMS.has(whole.toLowerCase()) ? whole : `${caps} ${rest}`
    )
    .split(/[\s_.\-/]+/)
    .filter(Boolean)
    .map((word) => ACRONYMS.get(word.toLowerCase()) ?? word.toLowerCase())
  if (words.length === 0) return name
  const [first, ...rest] = words
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ")
}

const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/

function readableTime(value: string): string | undefined {
  if (!ISO_TIME.test(value)) return undefined
  const time = new Date(value)
  return Number.isNaN(time.getTime())
    ? undefined
    : time.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
}

function nestedJSON(value: string): unknown {
  if (!/^\s*[[{]/.test(value)) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === "object" ? parsed : undefined
  } catch {
    return undefined
  }
}

function reviewValue(value: unknown, t: TranslateFn): ReviewValue {
  if (value === null || value === undefined)
    return { kind: "text", text: t(msg("None")) }
  if (typeof value === "boolean")
    return { kind: "text", text: value ? t(msg("Yes")) : t(msg("No")) }
  if (typeof value === "string") {
    if (value === "") return { kind: "text", text: t(msg("Empty")) }
    const nested = nestedJSON(value)
    if (nested !== undefined) return reviewValue(nested, t)
    const time = readableTime(value)
    return time
      ? { kind: "text", text: time, exact: value }
      : { kind: "text", text: value }
  }
  if (Array.isArray(value))
    return value.length
      ? { kind: "list", items: value.map((item) => reviewValue(item, t)) }
      : { kind: "text", text: t(msg("None")) }
  if (typeof value === "object") {
    const fields = valueFields(value as Record<string, unknown>, t)
    return fields.length
      ? { kind: "group", fields }
      : { kind: "text", text: t(msg("None")) }
  }
  return { kind: "text", text: String(value) }
}

/** Every value of a call, in its own order. Nothing is left out. */
export function valueFields(
  values: Record<string, unknown>,
  t: TranslateFn
): ReviewField[] {
  return Object.entries(values).map(([name, value]) => ({
    label: readableName(name),
    value: reviewValue(value, t),
  }))
}

const isBlank = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0)

/**
 * What the call does. A send the server describes in words shows those words;
 * its raw arguments carry only ids beside them.
 */
export function reviewFields(
  review: ApprovalReview,
  t: TranslateFn
): ReviewField[] {
  const text = (label: string, value: string | null | undefined) =>
    value ? [{ label, value: { kind: "text" as const, text: value } }] : []
  const people = (label: string, value: string[] | null | undefined) =>
    text(label, value?.join(", "))
  const send = review.presentation
  if (send) {
    const said = [
      ...text(
        t(msg("To")),
        send.recipientIsSelf ? t(msg("Yourself")) : send.recipient
      ),
      ...text(t(msg("In")), send.channel),
      ...people(t(msg("To")), send.to),
      ...people(t(msg("CC")), send.cc),
      ...people(t(msg("BCC")), send.bcc),
      ...text(t(msg("From")), send.sender || send.account),
      ...text(t(msg("Subject")), send.subject),
      ...text(t(msg("Message")), send.text || plainBody(send)),
    ]
    if (said.length) return said
  }
  return [
    ...text(t(msg("Computer")), review.computerName),
    ...text(t(msg("App")), review.computerTargetApp),
    ...text(t(msg("Website")), review.computerTargetOrigin),
    ...messageFirst(valueFields(review.arguments ?? {}, t)),
  ]
}

const RECIPIENT = /^(to|cc|bcc)$|\brecipients?\b|\battendees\b/i
const DESTINATION = /\b(channel|chat)\b/i
const SUBJECT = /^(subject|title)$/i
/** How a message is delivered. It says nothing to the person who approves it. */
const PLUMBING = /^(is HTML|(thread|message) ID)$/i

/**
 * A call that carries a message reads as one: who gets it, the subject, the
 * words, and then the rest. Any other call keeps its own order.
 */
function messageFirst(fields: ReviewField[]): ReviewField[] {
  if (!fields.some(({ value }) => isLongText(value))) return fields
  const rank = ({ label, value }: ReviewField) =>
    RECIPIENT.test(label) || DESTINATION.test(label)
      ? 0
      : SUBJECT.test(label)
        ? 1
        : isLongText(value)
          ? 2
          : PLUMBING.test(label)
            ? 4
            : 3
  return fields.toSorted((a, b) => rank(a) - rank(b))
}

function plainBody(
  send: NonNullable<ApprovalReview["presentation"]>
): string | undefined {
  if (!send.body) return undefined
  if (send.bodyFormat !== "html") return send.body
  const page = new DOMParser().parseFromString(
    send.body.replace(/<(br|\/p|\/div|\/li|\/h\d)\b/gi, "\n<$1"),
    "text/html"
  )
  return page.body.textContent?.replace(/\n{3,}/g, "\n\n").trim() || undefined
}

/** How many rows a closed card shows. */
const SHORT_ROWS = 4

/**
 * The rows of a closed card: the first few with something in them, on a line
 * each. `more` says that the open card shows more than these.
 */
export function shortFields(
  review: ApprovalReview,
  t: TranslateFn
): { fields: ReviewField[]; more: boolean } {
  const all = reviewFields(review, t)
  // Two names can read the same, such as asked_by and askedBy. One with a value
  // keeps the label.
  const given = Object.entries(
    (!review.presentation && review.arguments) || {}
  ).map(([name, value]) => ({ label: readableName(name), value }))
  const filled = new Set(
    given.filter(({ value }) => !isBlank(value)).map(({ label }) => label)
  )
  const blank = new Set(
    given.map(({ label }) => label).filter((label) => !filled.has(label))
  )
  const lines = all.flatMap(({ label, value }): ReviewField[] => {
    if (blank.has(label)) return []
    const line = oneLine(value)
    return line ? [{ label, value: { kind: "text", text: line } }] : []
  })
  const long = lines.findIndex(({ value }) => isLongText(value))
  // With the message and who gets it in view, its ids add nothing.
  const shown =
    long >= 0 && lines.some(({ label }) => RECIPIENT.test(label))
      ? lines.filter(({ label }) => !PLUMBING.test(label))
      : lines
  // The message and everything before it, such as each recipient, always show.
  const fields = shown.slice(0, Math.max(SHORT_ROWS, long + 1))
  return { fields, more: fields.length < all.length }
}

function oneLine(value: ReviewValue): string | undefined {
  if (value.kind === "text") return value.text
  if (value.kind === "group") return undefined
  const items = value.items.map((item) =>
    item.kind === "text" ? item.text : undefined
  )
  return items.every((item) => item !== undefined)
    ? items.join(", ")
    : undefined
}

/** Servers whose own name is not the one people know. */
const APP_NAMES = new Map([["googlesuper", "Google"]])

/** What is asked for, and in which app: "Update feature flag" in "Backroom". */
export function reviewAction(
  review: Pick<ApprovalReview, "toolName" | "toolTitle">
): { action: string; app?: string } {
  const separator = review.toolName.lastIndexOf("__")
  const server = separator > 0 ? review.toolName.slice(0, separator) : ""
  const title = review.toolTitle?.trim() ?? ""
  // A connected server's tool is titled "server: what it does".
  const named = /^([^:]{1,40}): (\S.*)$/su.exec(title)
  const ownServer =
    named &&
    (!server ||
      readableName(named[1]) ===
        readableName(APP_NAMES.get(server.toLowerCase()) ?? server))
  const action = ownServer
    ? named[2]
    : title ||
      readableName(
        separator > 0 ? review.toolName.slice(separator + 2) : review.toolName
      )
  const app = ownServer
    ? named[1]
    : (APP_NAMES.get(server.toLowerCase()) ?? server)
  return {
    action: action.charAt(0).toUpperCase() + action.slice(1),
    app: app ? readableName(app) : undefined,
  }
}

export function reviewTitle(
  review: Pick<ApprovalReview, "toolName" | "toolTitle">,
  t: TranslateFn
): string {
  const { action, app } = reviewAction(review)
  if (/[.?!…]$/u.test(action)) return action
  return app && !action.toLowerCase().includes(app.toLowerCase())
    ? t(msg("{{action}} in {{app}}?"), { action, app })
    : t(msg("{{action}}?"), { action })
}

/**
 * Who asked, by the name the person knows best, and where that was. `name` is
 * never a guess: with nothing recorded it says only that an agent asked.
 */
export function whoAsked(
  review: ApprovalReview,
  t: TranslateFn
): { name: string; kind: "agent" | "workflow" | "computer"; where: string[] } {
  const by = review.requestedBy ?? {}
  const inChat = review.surface === "chat"
  const name =
    by.agent ||
    by.client ||
    by.workflow ||
    (inChat ? "Ditto" : by.endpoint) ||
    review.computerName ||
    t(msg("An agent"))
  const where = [
    by.session,
    by.workflow && by.workflow !== name ? by.workflow : undefined,
    by.endpoint && by.endpoint !== name
      ? t(msg("via {{endpoint}}"), { endpoint: by.endpoint })
      : !by.endpoint && review.endpointId
        ? t(msg("via one of your endpoints"))
        : undefined,
    by.person ? t(msg("for {{person}}"), { person: by.person }) : undefined,
  ].filter((part): part is string => !!part)
  return {
    name,
    kind:
      name === by.workflow
        ? "workflow"
        : name === review.computerName
          ? "computer"
          : "agent",
    where,
  }
}

/** Where the call came from, for the open card. */
export function originFields(
  review: ApprovalReview,
  t: TranslateFn
): ReviewField[] {
  const by = review.requestedBy ?? {}
  const rows: [string, string | null | undefined][] = [
    [t(msg("Agent")), by.agent],
    [t(msg("Asked from")), by.client],
    [t(msg("Workflow")), by.workflow],
    [t(msg("Session")), by.session],
    [t(msg("Endpoint")), by.endpoint],
    [t(msg("Person")), by.person],
    [t(msg("Tool")), review.toolName],
    [t(msg("Asked at")), readableTime(review.createdAt ?? "")],
    [t(msg("Expires")), readableTime(review.expiresAt ?? "")],
  ]
  return rows.flatMap(([label, text]) =>
    text ? [{ label, value: { kind: "text", text } }] : []
  )
}

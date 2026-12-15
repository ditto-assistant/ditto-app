/**
 * The app's half of editing a held send on its approval card (DITTO-2469).
 * The server is the authority (backend pkg/services/sendedit): these rules
 * mirror it so a person sees a problem as they type rather than as a refusal,
 * and so only what they actually changed travels with Send.
 */

/** Fields an approval may let a person change. */
export type SendEditField = "text" | "to" | "cc" | "bcc" | "subject" | "body"

/** Most recipients across To, Cc and Bcc each, as the server allows. */
export const MAX_RECIPIENTS = 50
const MAX_ADDRESS_BYTES = 254
export const MAX_SUBJECT_CHARS = 500

const encoder = new TextEncoder()

/** Characters as the server counts them (Unicode code points, trimmed). */
export const sendLength = (text: string) => [...text.trim()].length

/** Bytes as Slack counts them (UTF-8, trimmed). */
export const sendBytes = (text: string) =>
  encoder.encode(text.trim()).byteLength

/** True when text is over a chat app's limit (characters, then bytes). */
export function chatTooLong(
  text: string,
  maxLength: number,
  maxBytes?: number | null
): boolean {
  if (sendLength(text) > maxLength) return true
  return !!maxBytes && sendBytes(text) > maxBytes
}

const DISCORD_MASS_MENTION = /@(?:everyone|here)\b/i

export function withoutDiscordEmails(text: string): string {
  return text.replace(/[\p{L}\p{N}][_%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+/giu, " ")
}

/** True when text contains a Discord @everyone or @here mass mention. */
export function containsDiscordMassMention(text: string): boolean {
  return DISCORD_MASS_MENTION.test(withoutDiscordEmails(text))
}

// A control character anywhere (a line break included) is how a header is
// injected, so it is refused rather than trimmed.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/
// Characters a bare address never needs; each would make it a display name,
// a group or a list rather than one mailbox.
const NOT_BARE = /[\s<>()[\]\\,;:"]/

/**
 * The address as the server will accept it, or null. Only a bare
 * `local@domain.tld`: no display name, no list, no control characters.
 */
export function normalizeAddress(raw: string): string | null {
  if (CONTROL.test(raw)) return null
  const address = raw.trim()
  if (!address || encoder.encode(address).byteLength > MAX_ADDRESS_BYTES)
    return null
  if (NOT_BARE.test(address)) return null
  const at = address.lastIndexOf("@")
  if (at <= 0 || at !== address.indexOf("@")) return null
  const domain = address.slice(at + 1)
  if (
    !domain.includes(".") ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..")
  )
    return null
  const local = address.slice(0, at)
  if (local.startsWith(".") || local.endsWith(".") || local.includes(".."))
    return null
  return address
}

/** Splits pasted or typed text into candidate addresses. */
export function splitAddressInput(text: string): string[] {
  return text
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

const addressKey = (address: string) => address.trim().toLowerCase()

/** Whether a list already holds this address (case-insensitively). */
export const hasAddress = (list: readonly string[], address: string) =>
  list.some((item) => addressKey(item) === addressKey(address))

/** The same addresses in the same order, ignoring case. */
export function sameAddresses(
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined
): boolean {
  const left = a ?? []
  const right = b ?? []
  return (
    left.length === right.length &&
    left.every((item, index) => addressKey(item) === addressKey(right[index]))
  )
}

/** The recipient lists of an email. */
export const RECIPIENT_FIELDS = ["to", "cc", "bcc"] as const
export type RecipientList = (typeof RECIPIENT_FIELDS)[number]

/**
 * The person's changes to an email, field by field. An absent field is
 * untouched; an empty list or string is a change (a removed Cc, a cleared
 * subject). `pending` is text typed into a recipient field but not yet
 * added: kept with the draft so it survives a remount, and resolved (or
 * refused) when the person sends.
 */
export type EmailDraft = Partial<{
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  pending: Partial<Record<RecipientList, string>>
}>

/** What the card is showing before any change, from the server. */
export type EmailShown = {
  to?: readonly string[] | null
  cc?: readonly string[] | null
  bcc?: readonly string[] | null
  subject?: string | null
  body?: string | null
}

/** The edit to send: only fields that differ from what the server holds. */
export function emailEdits(
  shown: EmailShown,
  draft: EmailDraft,
  editable: readonly string[]
): EmailDraft {
  const out: EmailDraft = {}
  const allowed = (field: SendEditField) => editable.includes(field)
  for (const field of RECIPIENT_FIELDS) {
    const value = draft[field]
    if (
      value !== undefined &&
      allowed(field) &&
      !sameAddresses(value, shown[field])
    )
      out[field] = [...value]
  }
  if (
    draft.subject !== undefined &&
    allowed("subject") &&
    draft.subject.trim() !== (shown.subject ?? "").trim()
  )
    out.subject = draft.subject.trim()
  if (
    draft.body !== undefined &&
    allowed("body") &&
    draft.body !== (shown.body ?? "")
  )
    out.body = draft.body
  return out
}

/**
 * Folds typed-but-unadded recipient text into the lists, as Send does. A
 * field whose pending text is not entirely valid addresses is returned in
 * `unresolved`, and the email must not be sent: dropping what the person
 * typed would send to fewer people than they asked for.
 */
export function resolvePending(
  lists: Record<RecipientList, readonly string[]>,
  pending: EmailDraft["pending"]
): {
  lists: Record<RecipientList, string[]>
  unresolved: RecipientList[]
  added: RecipientList[]
} {
  const out = {
    to: [...lists.to],
    cc: [...lists.cc],
    bcc: [...lists.bcc],
  }
  const unresolved: RecipientList[] = []
  const added: RecipientList[] = []
  for (const field of RECIPIENT_FIELDS) {
    const parts = splitAddressInput(pending?.[field] ?? "")
    if (parts.length === 0) continue
    const addresses = parts.map(normalizeAddress)
    if (addresses.some((address) => address === null)) {
      unresolved.push(field)
      continue
    }
    for (const address of addresses as string[])
      if (!hasAddress(out[field], address)) out[field].push(address)
    added.push(field)
  }
  return { lists: out, unresolved, added }
}

/**
 * Why the email can't be sent as edited, or undefined when it can. The
 * rules are the server's (backend sendedit.MergeEmail): at most 50
 * recipients across To, Cc and Bcc; at least one unless a reply's
 * recipient is fixed; a To where the app needs one (Outlook's send, native
 * Gmail; connected Gmail takes Cc or Bcc alone); and a subject or a body,
 * not necessarily both.
 */
export type EmailProblem =
  | "unresolved-recipient"
  | "no-recipient"
  | "no-to"
  | "too-many"
  | "invalid-subject"
  | "empty"

export function emailProblem(
  current: Record<RecipientList, readonly string[]> & {
    subject: string
    /** Whether the body as it will be sent has content. */
    bodyHasContent: boolean
    unresolved?: readonly RecipientList[]
  },
  options: { toFixed?: boolean; hasSubject?: boolean; toRequired?: boolean }
): EmailProblem | undefined {
  if (current.unresolved?.length) return "unresolved-recipient"
  const total = current.to.length + current.cc.length + current.bcc.length
  if (total > MAX_RECIPIENTS) return "too-many"
  if (!options.toFixed && total === 0) return "no-recipient"
  if (options.toRequired && !options.toFixed && current.to.length === 0)
    return "no-to"
  if (
    options.hasSubject &&
    // The server's rule (sendedit.checkSubject): trimmed first, then no
    // control character anywhere inside and at most 500 characters.
    (CONTROL.test(current.subject.trim()) ||
      sendLength(current.subject) > MAX_SUBJECT_CHARS)
  )
    return "invalid-subject"
  if (!current.subject.trim() && !current.bodyHasContent) return "empty"
  return undefined
}

/** genUIDrafts stores every field as a list; these map an email draft to it. */
export function emailDraftToFields(
  draft: EmailDraft
): Record<string, string[]> {
  const fields: Record<string, string[]> = {}
  for (const field of RECIPIENT_FIELDS) {
    const value = draft[field]
    if (value !== undefined) fields[field] = [...value]
    const typed = draft.pending?.[field]
    if (typed) fields[`pending:${field}`] = [typed]
  }
  if (draft.subject !== undefined) fields.subject = [draft.subject]
  if (draft.body !== undefined) fields.body = [draft.body]
  return fields
}

export function emailDraftFromFields(
  fields: Record<string, string[]> | undefined
): EmailDraft {
  const draft: EmailDraft = {}
  if (!fields) return draft
  for (const field of RECIPIENT_FIELDS) {
    if (fields[field]) draft[field] = [...fields[field]]
    const typed = fields[`pending:${field}`]?.[0]
    if (typed) draft.pending = { ...draft.pending, [field]: typed }
  }
  if (fields.subject) draft.subject = fields.subject[0] ?? ""
  if (fields.body) draft.body = fields.body[0] ?? ""
  return draft
}

/**
 * A keystroke that belongs to an IME composition (its confirming Enter
 * included, and the legacy keyCode 229): never a command to add a
 * recipient or send.
 */
export const isComposingKey = (event: KeyboardEvent) =>
  event.isComposing || event.keyCode === 229

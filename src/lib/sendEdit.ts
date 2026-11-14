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

/**
 * The person's changes to an email, field by field. An absent field is
 * untouched; an empty list or string is a change (a removed Cc, a cleared
 * subject).
 */
export type EmailDraft = Partial<{
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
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
  for (const field of ["to", "cc", "bcc"] as const) {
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

/** Why the email can't be sent as edited, or undefined when it can. */
export type EmailProblem =
  | "no-recipient"
  | "too-many"
  | "invalid-subject"
  | "empty-body"

export function emailProblem(
  current: Required<Pick<EmailDraft, "to" | "cc" | "bcc">> & {
    subject: string
    body: string
  },
  options: { toFixed?: boolean; hasSubject?: boolean }
): EmailProblem | undefined {
  if (!options.toFixed && current.to.length === 0) return "no-recipient"
  if (
    current.to.length > MAX_RECIPIENTS ||
    current.cc.length > MAX_RECIPIENTS ||
    current.bcc.length > MAX_RECIPIENTS
  )
    return "too-many"
  if (
    options.hasSubject &&
    (CONTROL.test(current.subject) ||
      sendLength(current.subject) > MAX_SUBJECT_CHARS)
  )
    return "invalid-subject"
  if (!current.body.trim()) return "empty-body"
  return undefined
}

/** genUIDrafts stores every field as a list; these map an email draft to it. */
export function emailDraftToFields(
  draft: EmailDraft
): Record<string, string[]> {
  const fields: Record<string, string[]> = {}
  for (const field of ["to", "cc", "bcc"] as const) {
    const value = draft[field]
    if (value !== undefined) fields[field] = [...value]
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
  for (const field of ["to", "cc", "bcc"] as const) {
    if (fields[field]) draft[field] = [...fields[field]]
  }
  if (fields.subject) draft.subject = fields.subject[0] ?? ""
  if (fields.body) draft.body = fields.body[0] ?? ""
  return draft
}

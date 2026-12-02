import type { SendPresentation } from "@/api/sendPresentation"
import {
  notificationScopeUserId,
  onNotificationScopeReset,
} from "@/components/notifications/notificationList"
import { msg } from "@/i18n"
import type { useT } from "@/i18n"
import { toast } from "@/lib/toast"

type Translate = ReturnType<typeof useT>

const MAX_NOTIFIED_GMAIL_SENDS = 200
const notifiedGmailSends = new Set<string>()

onNotificationScopeReset(() => notifiedGmailSends.clear())

function hasCcOrBccRecipients(
  presentation: Pick<SendPresentation, "cc" | "bcc"> | undefined
): boolean {
  if (!presentation) return false
  return [presentation.cc, presentation.bcc].some((list) =>
    (list ?? []).some((entry) => entry.trim())
  )
}

/**
 * Compact recipient summary across To, Cc and Bcc (deduplicated, preserving
 * order) for sent-receipt copy. Never includes email body or secrets.
 */
export function emailRecipientSummary(
  presentation: Pick<SendPresentation, "to" | "cc" | "bcc"> | undefined,
  t: Translate
): string | undefined {
  if (!presentation) return undefined
  const seen = new Set<string>()
  const recipients: string[] = []
  for (const list of [presentation.to, presentation.cc, presentation.bcc]) {
    for (const entry of list ?? []) {
      const trimmed = entry.trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      recipients.push(trimmed)
    }
  }
  if (recipients.length === 0) return undefined
  if (recipients.length === 1) return recipients[0]
  return t(msg("{{recipient}} +{{count}}"), {
    recipient: recipients[0],
    count: recipients.length - 1,
  })
}

/**
 * Recipient label for sent receipts: uses "To ..." for To-only sends and
 * neutral "Recipients: ..." whenever Cc or Bcc includes an address.
 */
export function emailRecipientReceiptLabel(
  presentation: Pick<SendPresentation, "to" | "cc" | "bcc"> | undefined,
  t: Translate
): string | undefined {
  const recipient = emailRecipientSummary(presentation, t)
  if (!recipient) return undefined
  return hasCcOrBccRecipients(presentation)
    ? t(msg("Recipients: {{recipient}}"), { recipient })
    : t(msg("To {{recipient}}"), { recipient })
}

export interface GmailSentReceiptParams {
  scope: string
  source: "tool" | "composio"
  id: string
  presentation: SendPresentation | undefined
  t: Translate
}

/**
 * Emits a system notification confirming a Gmail email or reply was sent.
 * Callers must only invoke this after the server confirms the send (Gmail
 * returned a sent message id); failures, uncertain deliveries, Outlook 202
 * acceptances, and "Don't send" dismissals must never call this.
 *
 * Rejects receipts whose scope does not match the active notification account
 * scope so a late completion from a previous account cannot leak into the
 * current account's notification history.
 *
 * Deduplicated per account scope + source + id so background refetches,
 * remounts, or duplicate card instances emit at most once.
 */
export function emitGmailSentReceipt(params: GmailSentReceiptParams): boolean {
  const { scope, source, id, presentation, t } = params
  if (!id || !presentation) return false
  if (presentation.kind !== "email_send" || presentation.provider !== "gmail")
    return false

  const activeScope = notificationScopeUserId()
  if (!scope || !activeScope || scope !== activeScope) return false

  const dedupeKey = `${scope}\u0000${source}\u0000${id}`
  if (notifiedGmailSends.has(dedupeKey)) return false
  notifiedGmailSends.add(dedupeKey)
  if (notifiedGmailSends.size > MAX_NOTIFIED_GMAIL_SENDS) {
    const oldest = notifiedGmailSends.values().next().value
    if (oldest !== undefined) notifiedGmailSends.delete(oldest)
  }

  const title = presentation.isReply
    ? t(msg("Gmail reply sent"))
    : t(msg("Gmail email sent"))
  const recipient = emailRecipientSummary(presentation, t)
  const hasCcOrBcc = hasCcOrBccRecipients(presentation)
  const sender = presentation.sender?.trim()
  const description =
    recipient && sender
      ? hasCcOrBcc
        ? t(msg("Recipients: {{recipient}} · from {{sender}}"), {
            recipient,
            sender,
          })
        : t(msg("To {{recipient}} · from {{sender}}"), { recipient, sender })
      : recipient
        ? hasCcOrBcc
          ? t(msg("Recipients: {{recipient}}"), { recipient })
          : t(msg("To {{recipient}}"), { recipient })
        : sender
          ? t(msg("Sent from {{sender}}"), { sender })
          : undefined

  toast.success(title, {
    id: `gmail-sent:${encodeURIComponent(scope)}:${source}:${id}`,
    kind: "system",
    description,
    retention: "history",
  })
  return true
}

/** Test-only reset for the session-level deduplication set. */
export function resetGmailSentReceiptsForTest(): void {
  notifiedGmailSends.clear()
}

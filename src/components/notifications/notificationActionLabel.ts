import { msg } from "@/i18n"

/**
 * Source keys for progress copy; callers translate the result with their useT.
 * A localized/custom action can supply an explicit pendingLabel when its
 * operation cannot be inferred from English copy; the generic key is localized
 * too. Static msg calls keep every possible output in translation extraction.
 */
export function getNotificationPendingLabel(label: string): string {
  const value = label.trim().toLowerCase()
  if (/^(try again|retry)\b/.test(value)) return msg("Retrying…")
  if (/^delete\b/.test(value)) return msg("Deleting…")
  if (/^remove\b/.test(value)) return msg("Removing…")
  if (/^send\b/.test(value)) return msg("Sending…")
  if (/^allow\b/.test(value)) return msg("Allowing…")
  if (/^(don't run|don’t run|decline|reject)\b/.test(value))
    return msg("Declining…")
  if (/^cancel\b/.test(value)) return msg("Canceling…")
  if (/^undo\b/.test(value)) return msg("Undoing…")
  if (/^reconnect\b/.test(value)) return msg("Reconnecting…")
  if (/^connect\b/.test(value)) return msg("Connecting…")
  if (/^copy\b/.test(value)) return msg("Copying…")
  if (/^save\b/.test(value)) return msg("Saving…")
  if (/^update\b/.test(value)) return msg("Updating…")
  return msg("Processing…")
}

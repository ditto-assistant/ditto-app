/**
 * The turn Ditto runs when the person decides on a card it was waiting on
 * (backend `core.ResumeAfterApproval`, DITTO-2468). Its input is a server
 * event, not something the person typed, so the feed draws its marker
 * ("Approved · Get Calendar Events") above Ditto's reply instead of a user
 * bubble.
 *
 * Only the server-owned `messageOrigin` selects it — history rows and the live
 * socket frame both carry it — so no message text can pass itself off as one.
 */
export const APPROVAL_OUTCOME_ORIGIN = "approval_outcome"

const MAX_MARKER_LENGTH = 160

/** The marker for an approval outcome turn's prompt, or null for any other. */
export function approvalOutcomeMarker(
  prompt: string,
  messageOrigin?: string
): string | null {
  if (messageOrigin !== APPROVAL_OUTCOME_ORIGIN) return null
  const marker = (prompt.split("\n")[0] ?? "").trim()
  if (!marker) return null
  return marker.length > MAX_MARKER_LENGTH
    ? `${marker.slice(0, MAX_MARKER_LENGTH - 1)}…`
    : marker
}

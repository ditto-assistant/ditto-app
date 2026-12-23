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
  if (marker.length <= MAX_MARKER_LENGTH) return marker
  // Cut by UTF-16 unit, then drop a high surrogate whose pair the cut split,
  // so an emoji at the boundary never renders as a replacement character.
  const cut = marker
    .slice(0, MAX_MARKER_LENGTH - 1)
    .replace(/[\uD800-\uDBFF]$/, "")
  return `${cut}…`
}

/**
 * How the marker's icon reads: the decision went ahead (approved, applied,
 * sent), it did not (declined, dismissed, failed), or the marker names no
 * decision this app knows. Read from the marker's leading verb, which the
 * backend writes (`core.ApprovalOutcomeMarker`) and which is the only part the
 * live stream frame carries; the origin gate above keeps typed text out.
 */
export type ApprovalOutcomeTone = "positive" | "negative" | "neutral"

const MARKER_VERB_TONES: Record<string, ApprovalOutcomeTone> = {
  Approved: "positive",
  "Always allowed": "positive",
  Applied: "positive",
  Sent: "positive",
  // A provider API key saved on its card (DITTO-2731).
  Saved: "positive",
  Declined: "negative",
  Dismissed: "negative",
  "Approved, but it failed": "negative",
}

export function approvalOutcomeTone(marker: string): ApprovalOutcomeTone {
  const verb = marker.split(" · ")[0]?.trim() ?? ""
  return MARKER_VERB_TONES[verb] ?? "neutral"
}

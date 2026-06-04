// Persisted resolution of an in-chat agent approval card (job or workflow).
//
// The cards render with local-only "pending → applied/cancelled" state, which
// resets to "pending" every time the card re-mounts (chat refresh, scrolling
// an old thread back into view). That made an already-approved or already-
// dismissed task look actionable again. We key the user's decision by the
// job/workflow id in localStorage so the resolved state survives a refresh.

export type ApprovalDecision = "applied" | "cancelled"

const PREFIX = "ditto:agent-approval:"

export function getApprovalDecision(id: string): ApprovalDecision | null {
  if (!id) return null
  try {
    const v = localStorage.getItem(PREFIX + id)
    return v === "applied" || v === "cancelled" ? v : null
  } catch {
    return null
  }
}

export function setApprovalDecision(
  id: string,
  decision: ApprovalDecision
): void {
  if (!id) return
  try {
    localStorage.setItem(PREFIX + id, decision)
  } catch {
    // Best-effort: a failed write just means the card falls back to "pending".
  }
}

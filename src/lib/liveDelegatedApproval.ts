/**
 * Live approval card helpers (backend voice_delegation + DITTO-3497 verbal
 * approval contract).
 *
 * Kept outside LiveModeContext so components can import them while tests mock
 * the context module.
 */

/**
 * True when the server marked the card as a voice-delegated action
 * (`delegated: true` on the server's top-level `user_approval_request` frame).
 * Never read from model-controlled tool arguments.
 */
export function isDelegatedApproval(approval: {
  delegated?: boolean
}): boolean {
  return approval.delegated === true
}

/**
 * True when the action must remain strictly tap-only (sends, payments,
 * deletions, merges, or any non-delegated parked voice tool).
 */
export function isTapOnlyApproval(approval: {
  delegated?: boolean
  tapOnly?: boolean
}): boolean {
  if (approval.tapOnly === true) return true
  return !isDelegatedApproval(approval)
}

/**
 * True when the card may be approved verbally once the app has read back its
 * exact action and target and the user explicitly says "approve".
 */
export function canApproveByVoice(approval: {
  delegated?: boolean
  tapOnly?: boolean
}): boolean {
  return isDelegatedApproval(approval) && approval.tapOnly !== true
}

const READ_BACK_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "on",
  "in",
  "for",
  "via",
  "with",
  "and",
  "or",
  "is",
  "at",
  "by",
])

function readBackTokens(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (tok) =>
        tok.length > 0 &&
        !READ_BACK_STOP_WORDS.has(tok) &&
        (tok.length >= 2 || /^\d+$/.test(tok))
    )
}

/**
 * Verifies that assistant speech read back every significant token of both the
 * server-derived action and target. Mirrors backend `readBackVerifiedForCard`.
 */
export function matchesApprovalReadBack(
  spokenText: string,
  action?: string,
  target?: string
): boolean {
  if (!action?.trim() || !target?.trim() || !spokenText.trim()) return false
  const actionTokens = readBackTokens(action)
  const targetTokens = readBackTokens(target)
  if (actionTokens.length === 0 || targetTokens.length === 0) return false
  const spoken = new Set(readBackTokens(spokenText))
  return (
    actionTokens.every((tok) => spoken.has(tok)) &&
    targetTokens.every((tok) => spoken.has(tok))
  )
}

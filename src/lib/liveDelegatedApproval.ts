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

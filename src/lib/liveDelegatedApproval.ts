/**
 * A live approval card for an action the attached agent prepared in a
 * delegated task (backend voice_delegation, DITTO-2353). Unlike a parked voice
 * tool, it may also be confirmed by a clear spoken "send", which the backend
 * checks against the user's own transcribed words; the button stays
 * authoritative either way.
 *
 * Kept outside LiveModeContext so components can import it while tests mock
 * the context module.
 */
export function isDelegatedApproval(approval: {
  args: Record<string, unknown>
}): boolean {
  return approval.args.delegated === true
}

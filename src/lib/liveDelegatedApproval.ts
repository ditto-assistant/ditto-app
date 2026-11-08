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
//
// The marker is the server's top-level `delegated` field on the
// user_approval_request frame, never a tool argument: a model's arguments to a
// parked voice tool must not be able to switch that card to the "say send"
// wording.
export function isDelegatedApproval(approval: {
  delegated?: boolean
}): boolean {
  return approval.delegated === true
}

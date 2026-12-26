import type { ChatSocketEvent } from "@/api/chatSocket"
import { msg, type TranslateFn } from "@/i18n"
import {
  isOrgFundingErrorCode,
  isOutOfCreditsErrorCode,
  isProviderKeyFundsErrorCode,
  isSpendLimitErrorCode,
  type UserFacingError,
} from "@/lib/errors/userFacingError"

// The turn the backend starts so an agent can report on a workflow run
// (core.WorkflowRunTurnPrefix). The prefix is reserved: the server refuses it
// on anything a person sends.
const WORKFLOW_RUN_TURN = /^workflow-run:[^:]+:/

/**
 * Whether a chat turn is Ditto reporting on a workflow run. Its text is the
 * run's title, not something the person wrote (DITTO-4459).
 */
export const isWorkflowRunWake = (
  event: Pick<ChatSocketEvent, "clientMessageID">
): boolean => WORKFLOW_RUN_TURN.test(event.clientMessageID ?? "")

/**
 * What a failed report says. The usual copy promises that the person's message
 * is saved and can be sent again; here there is no such message, and the run
 * itself is unaffected.
 */
export function workflowRunWakeError(
  failure: UserFacingError,
  code: string | undefined,
  t: TranslateFn
): UserFacingError {
  const title = t(msg("Ditto couldn't respond to a workflow"))
  if (isOutOfCreditsErrorCode(code))
    return {
      ...failure,
      title,
      message: t(
        msg(
          "You're out of credits. Add credits, upgrade your plan, or connect your own API key to keep going."
        )
      ),
    }
  if (
    isProviderKeyFundsErrorCode(code) ||
    code === "provider_authentication_failed"
  )
    return {
      ...failure,
      title,
      message: t(
        msg("Your AI provider key needs attention. Review it to keep going.")
      ),
    }
  // Copy about a limit or a plan names its own fix.
  if (
    isSpendLimitErrorCode(code) ||
    isOrgFundingErrorCode(code) ||
    failure.action === "upgrade" ||
    failure.action === "update_settings"
  )
    return { ...failure, title }
  return {
    ...failure,
    title,
    message: t(msg("You can still open the run to see what happened.")),
  }
}

import { msg, type TranslateFn } from "@/i18n"
import { isConnectionError } from "./userFacingError"

/** What to say when deleting an agent for good failed. */
export function agentDeleteFailure(error: unknown, t: TranslateFn): string {
  return isConnectionError(error)
    ? t(msg("Couldn't delete the agent. Check your connection and try again."))
    : t(msg("Couldn't delete the agent. Try again."))
}

import {
  toUserFacingError,
  type UserErrorAction,
  type UserFacingError,
} from "@/lib/errors"
import { msg, type TranslateFn } from "@/i18n"

// What the person can do about a refused draft, other than reword it.
const REFUSAL_ACTIONS: ReadonlySet<UserErrorAction> = new Set([
  "add_credits",
  "upgrade",
  "update_settings",
  "request_access",
  "wait",
] as const)

/**
 * Why Ditto refused to draft, when rewording the request can't help: no
 * credits left, a spending limit, a payment on hold. Undefined for any other
 * failure.
 */
export function draftRefusal(
  error: unknown,
  t: TranslateFn
): UserFacingError | undefined {
  const refusal = toUserFacingError(error, t)
  if (!refusal.action || !REFUSAL_ACTIONS.has(refusal.action)) return undefined
  // Drafting always runs on Ditto's own model, so the usual "or connect your
  // own API key" would not get a draft made.
  if (refusal.action === "add_credits")
    return {
      ...refusal,
      message: t(msg("Add credits, then try drafting again.")),
    }
  return refusal
}

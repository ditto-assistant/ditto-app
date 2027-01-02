import {
  BLOCKED_ACCOUNT_MESSAGE,
  isBlockedAccountCode,
} from "@/lib/blockedAccount"
import { isCancelledError } from "@tanstack/solid-query"
import { msg, type TranslateFn } from "@/i18n"
import {
  AuthRequiredError,
  DittoHTTPError,
  getErrorCode,
  getErrorStatus,
  isProviderKeyUndecryptableError,
  isUsageAccessError,
  ResponseValidationError,
} from "@/types/errors"
import { accountExistsRefusal } from "./accountExistsRefusal"
import { agentShareRefusal } from "./agentShareRefusal"
import { bittensorRefusal } from "./bittensorRefusal"
import { profileAccountRefusal } from "./profileAccountRefusal"
import { limitRefusal } from "./limitRefusal"
import { mergeRefusal, PINNED_MERGE_VERDICTS } from "./mergeRefusal"
import { pluginRefusal } from "./pluginRefusal"
import { spaceTemplateRefusal } from "./spaceTemplateRefusal"

/**
 * What the person can do about an error. Mirrors go-kit errs `Action` — the
 * backend sends it as `action` in the error body; when it doesn't, it is
 * inferred from the code and status here.
 */
export type UserErrorAction =
  | "retry"
  | "wait"
  | "sign_in"
  | "fix_input"
  | "upgrade"
  | "add_credits"
  | "reconnect"
  | "update_settings"
  | "update_app"
  | "request_access"
  | "contact_support"

/**
 * The only shape an error should take on its way to the screen.
 *
 * `title` and `message` are written for the person, never taken from the
 * error: backend text, stack traces, provider bodies and zod issues stay in
 * `technical`, which is only ever copied (with the reference) or sent to the
 * feedback agent — never rendered. `action` is the thing the person can do,
 * and is the first button. When there is nothing to do, `reportable` is true
 * and the surface offers "Send feedback" instead.
 */
export type UserFacingError = {
  title: string
  message: string
  action?: UserErrorAction
  retryable: boolean
  /** Nothing the user can do fixes it; offer to report it. */
  reportable: boolean
  code?: string
  status?: number
  /** The organization whose spending limit refused the work, when known. */
  spendLimitCompanyId?: string
  /** The backend `ref` (request id). Finds the log line and error_events row. */
  referenceId?: string
  /**
   * Detail for the console and the report. Never render this. Holds no server
   * response text (DITTO-2337).
   */
  technical: string
}

export type UserFacingErrorOptions = {
  /** What failed, in the user's words: "Couldn't rename the chat". Becomes the title. */
  operation?: string
  /** The person only asked something, so nothing of theirs could have changed. */
  readOnly?: boolean
}

const identity: TranslateFn = (key, params) =>
  params
    ? key.replace(/\{\{(\w+)\}\}/g, (m, n: string) =>
        n in params ? String(params[n]) : m
      )
    : key

// A workflow the backend won't save as written (see workflowInvalidReason).
const WORKFLOW_INVALID_CODE = "workflow_invalid"
// A draft write for a workflow that another tab created in the meantime.
const WORKFLOW_ALREADY_CREATED_CODE = "workflow_already_created"

const ACTIONS: ReadonlySet<string> = new Set<UserErrorAction>([
  "retry",
  "wait",
  "sign_in",
  "fix_input",
  "upgrade",
  "add_credits",
  "reconnect",
  "update_settings",
  "update_app",
  "request_access",
  "contact_support",
])

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function payloadOf(error: unknown): Record<string, unknown> | undefined {
  if (error instanceof DittoHTTPError) return asRecord(error.payload)
  return asRecord(error)
}

/** The backend reference for an error, from its body or Request-Id header. */
export function getErrorReference(error: unknown): string | undefined {
  if (error instanceof DittoHTTPError && error.referenceId) {
    return error.referenceId
  }
  const payload = payloadOf(error)
  const ref = payload?.ref ?? payload?.referenceId
  if (typeof ref === "string" && ref) return ref
  if (error instanceof Error && error.cause) {
    return getErrorReference(error.cause)
  }
  return undefined
}

function backendAction(error: unknown): UserErrorAction | undefined {
  const action = payloadOf(error)?.action
  return typeof action === "string" && ACTIONS.has(action)
    ? (action as UserErrorAction)
    : undefined
}

function backendRetryable(error: unknown): boolean | undefined {
  const retryable = payloadOf(error)?.retryable
  return typeof retryable === "boolean" ? retryable : undefined
}

/**
 * An HTTP error's message and body are the server's response text, which can
 * repeat what the person submitted (a secret, a key). Only its kind, status
 * and code are kept; the reference finds the rest in the server's own record.
 */
function technicalOf(error: unknown): string {
  if (error instanceof DittoHTTPError) {
    const code = payloadOf(error)?.code
    return [error.name, error.status, typeof code === "string" ? code : ""]
      .filter((part) => part !== "")
      .join(" · ")
  }
  if (error instanceof Error) return `${error.name}: ${error.message}`
  try {
    return typeof error === "string" ? error : JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function isOffline(
  error: unknown,
  status: number | undefined,
  code: string | undefined
): boolean {
  // Someone answered, so the connection is not what failed.
  if (status !== undefined) return false
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true
  }
  if (code === "auth/network-request-failed") return true
  // fetch rejects with a TypeError, but several layers (LLM.ts, the queue
  // transport) rethrow it as a plain Error with the same text.
  return (
    error instanceof Error &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(
      error.message
    )
  )
}

/** The request never reached a server, so it is worth repeating once there is a connection. */
export function isConnectionError(error: unknown): boolean {
  return isOffline(error, getErrorStatus(error), getErrorCode(error))
}

function isTimeout(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "TimeoutError") ||
    (error instanceof Error && /timed? ?out/i.test(error.message))
  )
}

/**
 * True when an async query or fetch was cancelled rather than failing:
 * TanStack Query's CancelledError (e.g. an overlapping invalidation or
 * cancelQueries) or an AbortError from an AbortSignal.
 */
export function isRequestCancelledError(error: unknown, depth = 0): boolean {
  if (depth > 4) return false
  if (isCancelledError(error)) return true
  if (error instanceof DOMException && error.name === "AbortError") return true
  if (error instanceof Error && error.name === "AbortError") return true
  if (error instanceof Error && error.cause !== undefined) {
    return isRequestCancelledError(error.cause, depth + 1)
  }
  return false
}

type Verdict = Omit<
  UserFacingError,
  "code" | "status" | "spendLimitCompanyId" | "referenceId" | "technical"
>

const EXPECTED_CONNECTOR_CONFLICTS: ReadonlySet<string> = new Set([
  "connection_sync_running",
  "connection_busy",
  "send_in_progress",
  "send_receipt_pending",
])

/**
 * Backend codes that mean the user's own Ditto credit balance or spending
 * budget is exhausted (distinct from `provider_insufficient_credits`, which is
 * an upstream/BYOK provider balance issue).
 */
export const OUT_OF_CREDITS_ERROR_CODES: ReadonlySet<string> = new Set([
  "wallet_funds_exhausted",
  "payment_required",
  "resource_funds_exhausted",
])

export function isOutOfCreditsErrorCode(code: string | undefined): boolean {
  return !!code && OUT_OF_CREDITS_ERROR_CODES.has(code)
}

/**
 * The org or member monthly spending limit was reached (backend DQ007).
 */
export function isSpendLimitErrorCode(code: string | undefined): boolean {
  return code === "resource_spend_limit_reached"
}

/**
 * The organization whose limit was reached: `params.companyId` on an API
 * error, `spendLimitCompanyId` on a failed chat turn.
 */
function spendLimitCompanyOf(
  payload: Record<string, unknown> | undefined
): string | undefined {
  const id =
    payload?.spendLimitCompanyId ?? asRecord(payload?.params)?.companyId
  return typeof id === "string" && id ? id : undefined
}

/**
 * The organization cannot fund this member (backend DQ006): no assigned
 * license, or its owner's plan lapsed. An owner or admin fixes it, after which
 * the saved turn can be retried.
 */
export function isOrgFundingErrorCode(code: string | undefined): boolean {
  return (
    code === "resource_access_denied" ||
    code === "resource_subscription_required"
  )
}

/**
 * The person's own provider key cannot pay for the turn: its account is out of
 * credits, or the key hit a spending limit set with the provider. Never the
 * Ditto balance.
 */
export function isProviderKeyFundsErrorCode(code: string | undefined): boolean {
  return (
    code === "provider_insufficient_credits" ||
    code === "provider_key_limit_reached"
  )
}

/**
 * A connected-chat refusal the backend sends on purpose while a connection is
 * syncing, reconnecting or still settling a send. It clears on its own, so a
 * surface shows its own copy instead of a generic failure (DITTO-1228).
 */
export function isExpectedConnectorConflict(code: string | undefined): boolean {
  return !!code && EXPECTED_CONNECTOR_CONFLICTS.has(code)
}

/**
 * Turn anything thrown into copy a person can act on. Classification reads the
 * backend's machine fields (`code`, `action`, `retryable`, status) — never its
 * message text.
 */
export function toUserFacingError(
  error: unknown,
  t: TranslateFn = identity,
  options: UserFacingErrorOptions = {}
): UserFacingError {
  // WebSocket errors carry the same machine fields without an HTTP wrapper.
  const payload = payloadOf(error)
  const status =
    getErrorStatus(error) ??
    (typeof payload?.status === "number" ? payload.status : undefined)
  const code = getErrorCode(error)
  const verdict = classify(error, status, code, t)
  if (code === "prompt_unavailable" && options.readOnly) {
    verdict.message = t(
      msg(
        "The AI help isn't available right now. Please try again in a few minutes."
      )
    )
  }
  // Held funds are never a reason to buy credits, and always worth retrying,
  // whatever action or retryable flag rode along. Some merge refusals keep
  // their verdict the same way (PINNED_MERGE_VERDICTS).
  const pinned =
    code === "wallet_funds_reserved" ||
    // "Sign in again" only reloads, which keeps the old sign-in.
    code === "email_confirmation_required" ||
    code === "recent_sign_in_required" ||
    code === "conversation_feed_invalid" ||
    isBlockedAccountCode(code) ||
    (code !== undefined && PINNED_MERGE_VERDICTS.has(code))
  const action = pinned
    ? verdict.action
    : (backendAction(error) ?? verdict.action)
  const retryable = pinned
    ? verdict.retryable
    : (backendRetryable(error) ?? verdict.retryable)
  return {
    ...verdict,
    title: options.operation ?? verdict.title,
    action,
    retryable,
    reportable: verdict.reportable && !isUserFixable(action),
    code,
    status,
    ...(isSpendLimitErrorCode(code)
      ? { spendLimitCompanyId: spendLimitCompanyOf(payload) }
      : {}),
    referenceId: getErrorReference(error),
    technical: technicalOf(error),
  }
}

function isUserFixable(action: UserErrorAction | undefined): boolean {
  return (
    action === "sign_in" ||
    action === "fix_input" ||
    action === "upgrade" ||
    action === "add_credits" ||
    action === "reconnect" ||
    action === "update_settings" ||
    action === "request_access"
  )
}

function classify(
  error: unknown,
  status: number | undefined,
  code: string | undefined,
  t: TranslateFn
): Verdict {
  if (
    error instanceof AuthRequiredError ||
    status === 401 ||
    // Firebase could not renew the session's token.
    code === "auth/user-token-expired" ||
    code === "auth/user-not-found" ||
    code === "auth/invalid-user-token" ||
    code === "auth/invalid-refresh-token"
  ) {
    return {
      title: t(msg("You're signed out")),
      message: t(msg("Sign in again to continue.")),
      action: "sign_in",
      retryable: false,
      reportable: false,
    }
  }

  // The backend geoblock (Tier 1 sanctioned regions). Nothing in the app can
  // change it and it is not a fault, so no retry and no feedback prompt; the
  // copy says what the limitation is and nothing more (backend#1702).
  if (
    code === "region_blocked" ||
    payloadOf(error)?.type === "https://heyditto.ai/problems/region-blocked"
  ) {
    return {
      title: t(msg("Ditto isn't available in your region")),
      message: t(
        msg(
          "Due to regulatory restrictions, Ditto can't be used from your current location."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }

  if (isBlockedAccountCode(code)) {
    return {
      title: t(msg("This account is blocked")),
      // Whole, because a caller's own title can replace the one above.
      message: t(BLOCKED_ACCOUNT_MESSAGE),
      retryable: false,
      reportable: false,
    }
  }

  if (code === "passport_simulator_restore_unavailable") {
    return {
      title: t(msg("Open the app to restore")),
      message: t(
        msg(
          "Encrypted passport restore requires a preview or the real app. The simulator cannot unlock real archives."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "passport_unlock_failed") {
    return {
      title: t(msg("Could not unlock passport")),
      message: t(
        msg(
          "Use the vault password or recovery code that was valid when you downloaded this passport."
        )
      ),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "organization_uses_owner_funding") {
    return {
      title: t(msg("This org uses its owner's funding")),
      message: t(
        msg("Review automatic refills in the owner's billing settings.")
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }

  if (
    code === "orchestration_unavailable" ||
    code === "orchestration_stopped"
  ) {
    return {
      title: t(msg("Fast tools couldn't complete this turn")),
      message: t(
        msg(
          "Turn off Fast tools in the model picker, or adjust its limit and try again."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "organization_funding_limit_reached") {
    return {
      title: t(msg("Your Pro org slot is in use")),
      message: t(
        msg(
          "Review the org already funded by your Pro plan before switching funding."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "organization_funding_reconciliation_required") {
    return {
      title: t(msg("Review org billing before switching")),
      message: t(
        msg(
          "Your org's existing billing needs attention before it can use your Pro plan. Your credits have not changed."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "organization_funding_required") {
    return {
      title: t(msg("Pro is required to fund this org")),
      message: t(
        msg(
          "Choose an active Pro plan before sharing its credits with your org."
        )
      ),
      action: "upgrade",
      retryable: false,
      reportable: false,
    }
  }

  // Space templates and Space capacity. Before the 402/403/404/409 status
  // fallbacks below, which would call a Space limit "out of credits".
  const template = spaceTemplateRefusal(error, code, t)
  if (template) return template
  const limit = limitRefusal(error, code, t)
  if (limit) return limit
  const accountExists = accountExistsRefusal(code, t)
  if (accountExists) return accountExists
  const agentShare = agentShareRefusal(code, t)
  if (agentShare) return agentShare
  // Archived Spaces are read-only on purpose; nothing is broken or lost.
  if (code === "space_archived") {
    return {
      title: t(msg("This Space is archived")),
      message: t(
        msg(
          "It's read-only, and everything in it is kept. Its owner or an organization admin can restore it in Settings → Spaces & sharing."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }

  // A file's name is its path, so creating or renaming one onto another is
  // refused. Not the 409 below: nothing changed and a refresh won't help.
  if (code === "artifact_path_taken") {
    return {
      title: t(msg("That name is taken")),
      message: t(
        msg(
          "A file with this name already exists. Choose another name and try again."
        )
      ),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }

  // A file the Library doesn't store, such as an SVG: trying again won't help.
  if (code === "artifact_type_unsupported") {
    return {
      title: t(msg("File type not supported")),
      message: t(
        msg(
          "This file type isn't supported. Choose a different type, such as PNG, PDF or TXT."
        )
      ),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }

  // Space and account merges: before the status fallbacks, which would call
  // a refused merge "not found" or "conflict" without saying what to do.
  const merge = mergeRefusal(code, t)
  if (merge) return merge
  // Plugin-store imports: same reason, and GitHub's 502 is not Ditto's fault.
  const plugin = pluginRefusal(code, t)
  if (plugin) return plugin
  // Wallet sign-in: before the status fallbacks, which would call an expired
  // request "gone" or a declined signature "forbidden" (DITTO-2803).
  const bittensor = bittensorRefusal(code, t)
  if (bittensor) return bittensor
  const profileAccount = profileAccountRefusal(code, t)
  if (profileAccount) return profileAccount

  // Funds held by in-flight work are not spent: waiting releases them, and
  // telling the person to buy credits would be wrong (DITTO-1912).
  if (code === "wallet_funds_reserved") {
    return {
      title: t(msg("Credits are in use")),
      message: t(
        msg(
          "Some of your credits are held for work that's still finishing. Try again in a moment."
        )
      ),
      action: "wait",
      retryable: true,
      reportable: false,
    }
  }
  // A course Space's student billing (DITTO-4055). The org-funded allowance
  // for this student is used up: only the instructor can raise it.
  if (code === "course_coach_limit_reached") {
    return {
      title: t(msg("Course coach limit reached")),
      message: t(
        msg(
          "You've reached this course's monthly coach limit. Ask your instructor for more."
        )
      ),
      action: "request_access",
      retryable: true,
      reportable: false,
    }
  }
  // The course bills the student's own credits and none are left.
  if (code === "course_coach_credits_required") {
    return {
      title: t(msg("Add credits to keep using the coach")),
      message: t(
        msg(
          "This course's coach uses your Ditto credits. Add credits to keep using the coach."
        )
      ),
      action: "add_credits",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "course_coach_billing_refused") {
    return {
      title: t(msg("Coach billing changed")),
      message: t(
        msg("This course's coach billing changed. Send your message again.")
      ),
      action: "retry",
      retryable: true,
      reportable: false,
    }
  }
  // An org's monthly spending limit (or this member's share of it) is used
  // up. Credits may remain, so "add credits" would be wrong; only the owner
  // whose plan funds the org can raise it (admins can't). Before the 402 fallback below.
  if (isSpendLimitErrorCode(code)) {
    return {
      title: t(msg("Monthly spending limit reached")),
      message: t(
        msg(
          "You've used your monthly spending limit for this organization. Only the owner who funds the organization can raise it, in the Admin console on the web. It also resets with the next billing period."
        )
      ),
      action: "update_settings",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "resource_access_denied") {
    return {
      title: t(msg("Organization license required")),
      message: t(
        msg(
          "Ask an organization owner or admin to assign you a license, then try again."
        )
      ),
      action: "request_access",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "resource_subscription_required") {
    return {
      title: t(msg("Organization funding requires a Pro plan")),
      message: t(
        msg(
          "Ask the organization owner to activate an eligible Pro plan in Usage settings, then try again."
        )
      ),
      action: "upgrade",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "resource_subscription_expired") {
    return {
      title: t(msg("Subscription expired")),
      message: t(msg("Renew your subscription in Usage settings to continue.")),
      action: "upgrade",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "resource_payment_hold") {
    return {
      title: t(msg("Billing needs attention")),
      message: t(
        msg("Resolve the payment hold in Usage settings to continue.")
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  // The person's own provider key, not their Ditto balance. Before the 402
  // fallback below.
  if (code === "provider_insufficient_credits") {
    return {
      title: t(msg("Provider credits needed")),
      message: t(
        msg(
          "Your selected AI provider is out of credits. Add provider credits, switch models, or remove your API key to use Ditto billing. Your message is saved."
        )
      ),
      action: "update_settings",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "provider_key_limit_reached") {
    return {
      title: t(msg("Your API key reached its spending limit")),
      message: t(
        msg(
          "Raise the limit with the provider, switch models, or remove your API key to use Ditto billing. Your message is saved."
        )
      ),
      action: "update_settings",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "saved_workflow_limit_reached") {
    return {
      title: t(msg("You've reached your saved workflow limit")),
      message: t(
        msg(
          "Delete a workflow you no longer need or upgrade your plan, then try again."
        )
      ),
      action: "upgrade",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "active_workflow_limit_reached") {
    return {
      title: t(msg("You've reached your active workflow limit")),
      message: t(
        msg(
          "Pause a workflow you no longer need or upgrade your plan, then try again."
        )
      ),
      action: "upgrade",
      retryable: false,
      reportable: false,
    }
  }
  // The plan is missing its workflow allowance: ours to repair, so the turn
  // can be retried and reported.
  if (code === "workflow_capacity_unavailable") {
    return {
      title: t(msg("Couldn't check your workflow allowance")),
      message: t(
        msg(
          "Nothing was changed. Try again in a moment, or send feedback if it keeps happening."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  // The plan can't pick this model by hand; credits would not change that.
  // Before the 402 fallback below.
  if (code === "model_upgrade_required") {
    return {
      title: t(msg("Your plan doesn't include this model")),
      message: t(
        msg(
          "Picking a model needs Pro or your own provider key. Add a key to pick the models it runs, or upgrade to Pro to pick any model."
        )
      ),
      action: "upgrade",
      retryable: false,
      reportable: false,
    }
  }
  if (
    status === 402 ||
    isOutOfCreditsErrorCode(code) ||
    isUsageAccessError(error)
  ) {
    return {
      title: t(msg("You're out of credits")),
      message: t(msg("Add credits or connect your own API key to keep going.")),
      action: "add_credits",
      retryable: false,
      reportable: false,
    }
  }
  if (
    isProviderKeyUndecryptableError(error) ||
    code === "provider_key_undecryptable" ||
    code === "provider_authentication_failed"
  ) {
    return {
      title: t(msg("Your saved API key needs attention")),
      message: t(msg("Re-enter the key in Settings to continue.")),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  // DITTO-2772: no provider for the chosen model currently meets Ditto's
  // privacy requirements (no training, plus zero retention for ZDR models).
  // Ditto never retries without them, so the fix is another model.
  if (code === "model_privacy_unavailable") {
    return {
      title: t(msg("This model isn't available privately right now")),
      message: t(
        msg(
          "No provider for it meets Ditto's privacy protections at the moment. Choose a different model in Settings."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  // The help inside a document or workbook: no model answered. Nobody picks a model
  // there, so there is none to change.
  if (code === "prompt_unavailable") {
    return {
      title: t(msg("A service Ditto depends on is having trouble")),
      message: t(
        msg(
          "The AI help isn't available right now. Your document wasn't changed. Please try again in a few minutes."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  // DITTO-4667: the chosen model's provider doesn't offer it in the person's country.
  if (code === "model_region_unavailable") {
    return {
      title: t(msg("This model isn't available in your region")),
      message: t(msg("Choose a different model in Settings.")),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  // DITTO-4662: the chosen model failed, and Ditto's backup model reads no sound
  // or files of this kind. The turn is not sent on to a model that can't.
  if (code === "fallback_attachment_unsupported") {
    return {
      title: t(msg("The AI model isn't available right now")),
      message: t(
        msg(
          "The backup model can't read what you attached. Try again in a few minutes, choose another model, or send the content as text."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "tee_inference_unavailable") {
    return {
      title: t(msg("TEE inference is unavailable right now")),
      message: t(
        msg(
          "No confidential TEE provider could handle this turn. Try again in a moment, or turn off TEE-only mode in Settings → Models."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "tee_inference_client_update") {
    return {
      title: t(msg("Update Ditto for TEE-only mode")),
      message: t(
        msg(
          "Update to the latest version of Ditto to keep chatting with TEE-only mode enabled."
        )
      ),
      action: "update_app",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "tee_only_model_required") {
    return {
      title: t(msg("Only TEE models can be used right now")),
      message: t(
        msg(
          "TEE-only mode is enabled. Choose Auto or a TEE model, or turn off TEE-only mode in Settings → Models."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "provider_base_url_lookup_unavailable") {
    return {
      title: t(msg("Couldn't check the provider URL")),
      message: t(
        msg(
          "The provider URL could not be checked right now. Try saving again."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "provider_base_url_invalid") {
    return {
      title: t(msg("Check the provider URL")),
      message: t(
        msg(
          "Enter a public HTTP or HTTPS base URL without credentials, a query, or a fragment. Local and private addresses are not supported."
        )
      ),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "handle_required") {
    return {
      title: t(msg("Claim a Ditto handle first")),
      message: t(
        msg(
          "Links show your Ditto handle. Claim one in Settings, then try again."
        )
      ),
      action: "update_settings",
      retryable: false,
      reportable: false,
    }
  }
  // Handle refusals (PUT /api/v4/users/{uid}/username). The message is a full
  // sentence so the handle field can show it inline (handleRefusalMessage).
  if (code === "username_reserved") {
    return {
      title: t(msg("Choose a different handle")),
      message: t(msg("That handle is reserved. Try another one.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "username_taken") {
    return {
      title: t(msg("Choose a different handle")),
      message: t(msg("That handle is already taken. Try another one.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "username_invalid") {
    return {
      title: t(msg("Check your handle")),
      message: t(msg("Use 3-20 letters, numbers, or underscores.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "username_cooldown") {
    return {
      title: t(msg("You can't change your handle yet")),
      message: t(msg("You can change your handle once every 30 days.")),
      retryable: false,
      reportable: false,
    }
  }
  // A Space's public handle (PUT /api/v5/agents/{agent}/artifacts/{id}/share
  // with a handle, DITTO-2028). Same inline contract as the username codes.
  if (code === "public_handle_reserved") {
    return {
      title: t(msg("Choose a different handle")),
      message: t(msg("That handle is reserved. Try another one.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "public_handle_taken") {
    return {
      title: t(msg("Choose a different handle")),
      message: t(msg("That handle is already taken. Try another one.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "public_handle_invalid") {
    return {
      title: t(msg("Check the handle")),
      message: t(msg("Use 3-30 lowercase letters, numbers, or hyphens.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "public_handle_denied") {
    return {
      title: t(msg("You can't change this handle")),
      message: t(
        msg(
          "Only a Space owner or company manager can change its public handle."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }
  const vault = vaultRefusal(code, t)
  if (vault) return vault
  const connect = connectRefusal(error, code, t)
  if (connect) return connect
  if (code === "generation_failed") {
    return {
      title: t(msg("Ditto couldn't respond")),
      message: t(
        msg(
          "This may be temporary. Your message is saved, so you can try again."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "response_not_saved") {
    return {
      title: t(msg("Ditto couldn't save the response")),
      message: t(
        msg(
          "Your message is saved. Try again, or send feedback if it keeps happening."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "turn_interrupted") {
    return {
      title: t(msg("Ditto was interrupted")),
      message: t(
        msg("Your message is saved. Try again to finish the response.")
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "moderation_unavailable") {
    return {
      title: t(msg("Safety checks are temporarily unavailable")),
      message: t(
        msg(
          "Your message is saved. Try again in a moment, or send feedback if it keeps happening."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "turn_setup_failed") {
    return {
      title: t(msg("Ditto couldn't start this response")),
      message: t(
        msg(
          "Your message is saved. Try again, or send feedback if it keeps happening."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "provider_stream_incomplete") {
    return {
      title: t(msg("The response was cut off")),
      message: t(
        msg("Your message is saved. Try again to get a complete reply.")
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "inference_provider_unavailable") {
    return {
      title: t(msg("The AI provider is temporarily unavailable")),
      message: t(msg("Your message is saved. Try again in a moment.")),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "worker_timeout") {
    return {
      title: t(msg("Ditto stopped before finishing")),
      message: t(msg("Your message is saved. Try again to get a response.")),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "invalid_prompt") {
    return {
      title: t(msg("Ditto couldn't process this message")),
      message: t(
        msg(
          "Your message is saved. Try rewording it or removing an attachment."
        )
      ),
      action: "fix_input",
      retryable: false,
      reportable: true,
    }
  }
  // The provider's own safety filter withheld the reply. The same message to
  // the same model is refused again, so this never suggests a plain retry.
  if (code === "provider_content_filtered") {
    return {
      title: t(msg("The AI provider blocked this reply")),
      message: t(
        msg(
          "Its content filter stopped the response. Your message is saved. Try rewording it or choosing a different model."
        )
      ),
      action: "fix_input",
      retryable: false,
      reportable: true,
    }
  }
  // Workflow approvals. Each says what happened to the action, because the
  // next thing the person needs to know is whether it is still waiting.
  if (code === "workflow_action_not_run") {
    return {
      title: t(msg("The action didn't run")),
      message: t(
        msg(
          "It's still waiting for your approval. Try again in a moment, or send feedback if it keeps happening."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  // A paused one-time workflow whose time passed has nothing left to resume.
  if (code === "schedule_expired") {
    return {
      title: t(msg("This one-time run's time has passed")),
      message: t(msg("Set a new time to schedule it again, or run it now.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === "workflow_run_ended") {
    return {
      title: t(msg("This workflow run already ended")),
      message: t(
        msg(
          "Its action can't be applied anymore. Reject it to clear it, or start a new run."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "workflow_action_resolve_failed") {
    return {
      title: t(msg("Your decision may not have been saved")),
      message: t(
        msg(
          "Refresh to see whether it went through before trying again. If it keeps happening, send feedback."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  // A teammate's queued message in a shared chat: only its sender may change
  // it, and only the sender or a workspace admin may move or cancel it.
  if (code === "turn_not_owned") {
    return {
      title: t(msg("That message isn't yours to change")),
      message: t(
        msg(
          "A teammate sent it. Only they can edit it; they or a workspace admin can move or cancel it."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }
  // A connected chat app mid-lifecycle (DITTO-1228). These 409s protect the
  // connection on purpose; each clears on its own, so the copy says to wait
  // rather than "something changed" (the generic 409 below).
  if (code === "connection_sync_running") {
    return {
      title: t(msg("This connection is already syncing")),
      message: t(msg("Try again in a moment, once the sync finishes.")),
      action: "wait",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "connection_busy") {
    return {
      title: t(msg("This connection is reconnecting or disconnecting")),
      message: t(msg("Wait for it to finish, then try again in a moment.")),
      action: "wait",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "send_in_progress") {
    return {
      title: t(msg("Still sending your message")),
      message: t(msg("Wait a moment before sending it again.")),
      action: "wait",
      retryable: true,
      reportable: false,
    }
  }
  if (code === "send_receipt_pending") {
    return {
      title: t(msg("Your message may already be sent")),
      message: t(
        msg(
          "Its confirmation hasn't arrived yet. Wait a moment before sending it again."
        )
      ),
      action: "wait",
      retryable: true,
      reportable: false,
    }
  }
  // Ditto has no sign-in client for this app yet, so the 503 fallback's "try
  // again in a moment" would be wrong.
  if (code === "connector_oauth_not_configured") {
    return {
      title: t(msg("Something went wrong")),
      message: t(msg("This app can't be connected right now.")),
      retryable: false,
      reportable: true,
    }
  }
  if (code === "connector_send_rejected") {
    return {
      title: t(msg("Nothing was sent")),
      message: t(msg("The chat app didn't accept the message. Try again.")),
      retryable: true,
      reportable: false,
    }
  }
  if (code === "connector_delete_rejected") {
    return {
      title: t(msg("The delete didn't go through")),
      message: t(msg("The chat app didn't accept it. Try again.")),
      retryable: true,
      reportable: false,
    }
  }
  // Moving a conversation to a new chat. Each refusal says why and, where
  // there is one, what makes it possible.
  if (code === "move_busy") {
    return {
      title: t(msg("Ditto is still replying")),
      message: t(msg("Move the conversation once the reply has finished.")),
      retryable: true,
      reportable: false,
    }
  }
  if (code === "move_summarized") {
    return {
      title: t(msg("This conversation can't be moved anymore")),
      message: t(msg("Ditto has already summarized this part of the chat.")),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "move_nothing_before") {
    return {
      title: t(msg("This is already the start of the chat")),
      message: t(msg("There's nothing earlier here to separate it from.")),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "move_not_found") {
    return {
      title: t(msg("That message isn't in this chat anymore")),
      message: t(msg("It may have been moved or deleted.")),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "move_forbidden") {
    return {
      title: t(msg("You can't move these messages")),
      message: t(
        msg("Only the people who wrote them, or a workspace admin, can.")
      ),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "move_no_origin") {
    return {
      title: t(msg("This chat wasn't moved from anywhere")),
      message: t(msg("There's no earlier chat to put it back in.")),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "move_origin_gone") {
    return {
      title: t(msg("The chat this came from is gone")),
      message: t(
        msg("It was archived or deleted, so this conversation stays here.")
      ),
      retryable: false,
      reportable: false,
    }
  }
  // A workflow the backend won't save as written. The surface that saved it
  // shows the backend's reason inline (workflowInvalidReason); this is the
  // fallback everywhere else.
  if (code === WORKFLOW_INVALID_CODE) {
    return {
      title: t(msg("This workflow needs a change")),
      message: t(msg("Check its steps, then try again.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (code === WORKFLOW_ALREADY_CREATED_CODE) {
    return {
      title: t(msg("This workflow was already created")),
      message: t(msg("Your changes here weren't saved.")),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "conversation_feed_invalid") {
    return {
      title: t(msg("Chat history is out of date")),
      message: t(
        msg(
          "This page of chat history is out of date. Try again to refresh from the latest messages."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "conversation_feed_unavailable") {
    return {
      title: t(msg("Couldn't load chat history")),
      message: t(
        msg(
          "Chat history couldn't be reached right now. Try again, or send feedback if it keeps happening."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (code === "workspace_access_revoked" || status === 403) {
    return {
      title: t(msg("You don't have access to this")),
      message: t(
        msg("Ask the owner for access, or send feedback if this looks wrong.")
      ),
      action: "request_access",
      retryable: false,
      reportable: true,
    }
  }
  if (isOffline(error, status, code)) {
    return {
      title: t(msg("You're offline")),
      message: t(msg("Check your connection and try again.")),
      action: "retry",
      retryable: true,
      reportable: false,
    }
  }
  if (
    status === 429 ||
    code === "rate_limited" ||
    code === "provider_rate_limited" ||
    code === "upstream_rate_limited"
  ) {
    return {
      title: t(msg("Too many requests right now")),
      message: t(msg("Wait a few seconds, then try again.")),
      action: "wait",
      retryable: true,
      reportable: false,
    }
  }
  if (isTimeout(error) || status === 504 || code === "provider_timeout") {
    return {
      title: t(msg("That took too long")),
      message: t(msg("Nothing was lost. Try again in a moment.")),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (
    status === 502 ||
    status === 503 ||
    code === "provider_unavailable" ||
    code === "upstream_unavailable" ||
    code === "upstream_error"
  ) {
    return {
      title: t(msg("A service Ditto depends on is having trouble")),
      message: t(msg("Try again in a moment.")),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  // backend#4607: a file opened by id that does not exist, including a chat
  // link whose id the model garbled. Say which of the two it may be; there is
  // nothing to retry.
  if (code === "artifact_not_found") {
    return {
      title: t(msg("This file doesn't exist")),
      message: t(msg("It may have been deleted, or the link to it is broken.")),
      retryable: false,
      reportable: true,
    }
  }
  if (status === 404 || code === "not_found") {
    return {
      title: t(msg("We couldn't find that")),
      message: t(msg("It may have been moved or deleted.")),
      retryable: false,
      reportable: true,
    }
  }
  if (
    code === "account_delete_owns_organization" ||
    code === "account_delete_manages_organization"
  ) {
    return {
      title: t(msg("Your account can't be deleted yet")),
      message:
        code === "account_delete_owns_organization"
          ? t(
              msg(
                "You're the only owner of one of your organizations. Make somebody else an owner or delete the organization first, then delete your account."
              )
            )
          : t(
              msg(
                "Without you, nobody could manage access in one of your organizations. Give another owner full access or delete the organization first, then delete your account."
              )
            ),
      retryable: false,
      reportable: false,
    }
  }
  // A deletion that waits before its first step (WaitingDeletion).
  if (code === "account_deletion_waits") {
    return {
      title: t(msg("The account with this address will be deleted")),
      message: t(
        msg(
          "To keep it, sign in the way you did before and take the deletion back in Settings. Otherwise, you can sign up again once it's deleted."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "account_being_deleted") {
    return {
      title: t(msg("The account with this address is being deleted")),
      message: t(msg("You can sign up again once that is done.")),
      retryable: false,
      reportable: false,
    }
  }
  if (code === "privacy_request_not_waiting") {
    return {
      title: t(msg("The deletion can't be taken back any more")),
      message: t(msg("It has already started, or was taken back before.")),
      retryable: false,
      reportable: false,
    }
  }
  if (status === 409 || code === "conflict") {
    return {
      title: t(msg("That changed while you were working")),
      message: t(msg("Refresh and try again.")),
      action: "retry",
      retryable: true,
      reportable: false,
    }
  }
  if (status === 413 || code === "too_large") {
    return {
      title: t(msg("That's too large")),
      message: t(msg("Try a smaller file or a shorter message.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  const fields = asRecord(payloadOf(error)?.fields)
  if (fields && Object.keys(fields).length > 0) {
    return {
      title: t(msg("Some details need another look")),
      message: t(msg("Check the highlighted fields and try again.")),
      action: "fix_input",
      retryable: false,
      reportable: false,
    }
  }
  if (error instanceof ResponseValidationError) {
    return {
      title: t(msg("Ditto sent back something unexpected")),
      message: t(
        msg(
          "This may clear up after the app updates. If it keeps happening, send feedback."
        )
      ),
      retryable: true,
      reportable: true,
    }
  }
  // Shown where "Confirm it's you" can't open, such as outside the app shell.
  if (code === "recent_sign_in_required") {
    return {
      title: t(msg("Confirm it's you")),
      message: t(
        msg(
          "Sign out, sign in again and repeat the step within ten minutes. Nothing was changed."
        )
      ),
      retryable: false,
      reportable: false,
    }
  }
  // FB-75: Live setup did not fit even after the backend left out overflow
  // connected-app tools. Retrying unchanged fails the same way, so say what
  // to shorten; the ref finds the logged sizes.
  if (code === "live_setup_too_large") {
    return {
      title: t(msg("Live Mode couldn't start")),
      message: t(
        msg(
          "Your instructions are too long for a voice call. Shorten your custom instructions or turn off some connected apps, then try again."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return {
      title: t(msg("That request didn't go through")),
      message: t(msg("Try again. If it keeps happening, send feedback.")),
      retryable: true,
      reportable: true,
    }
  }
  if (code === "live_connection_failed") {
    return {
      title: t(msg("Live Mode disconnected")),
      message: t(
        msg(
          "The connection couldn’t continue. Automatic retries have stopped. Try again when you’re ready."
        )
      ),
      action: "retry",
      retryable: true,
      reportable: true,
    }
  }
  return {
    title: t(msg("Something went wrong on our side")),
    message: t(
      msg(
        "It's been logged. Try again, or send feedback so the team can look into it."
      )
    ),
    action: "retry",
    retryable: true,
    reportable: true,
  }
}

/**
 * The secrets vault and provider credentials (PUT /api/v5/secrets,
 * DITTO-2321). Each is something the person fixes by retyping, waiting or
 * renaming, so none of them is reportable. None echoes the token: the copy is
 * fixed per code.
 */
function vaultRefusal(
  code: string | undefined,
  t: TranslateFn
): Verdict | null {
  switch (code) {
    case "bad_passphrase":
      return {
        title: t(msg("Check your vault passphrase")),
        message: t(
          msg("That isn't your vault passphrase. Check it and try again.")
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "bad_recovery_code":
      return {
        title: t(msg("Check your recovery code")),
        message: t(
          msg(
            "That recovery code doesn't open this vault. Check it and try again."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "recovery_kit_changed":
      return {
        title: t(msg("Recovery kit already replaced")),
        message: t(
          msg(
            "Another window or device issued a newer recovery kit. Use that code, or try again to create a new one."
          )
        ),
        action: "retry",
        retryable: true,
        reportable: false,
      }
    case "vault_locked":
      return {
        title: t(msg("Your vault is locked for now")),
        message: t(
          msg(
            "Too many wrong passphrases. Wait before trying again, or reset your passphrase with your recovery kit."
          )
        ),
        action: "wait",
        retryable: true,
        reportable: false,
      }
    case "secret_name_taken":
      return {
        title: t(msg("Choose another secret name")),
        message: t(
          msg(
            "A secret in this project already uses that name. Your saved secrets are unchanged."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "discord_token_rejected":
      return {
        title: t(msg("Discord rejected this bot token")),
        message: t(
          msg("Discord rejected this bot token — check it and try again.")
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "discord_token_format":
      return {
        title: t(msg("Check the bot token")),
        message: t(
          msg(
            "That doesn't look like a Discord bot token. Copy it from the Discord Developer Portal: your application, then Bot, then Reset Token."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "discord_token_not_bot":
      return {
        title: t(msg("That isn't a bot token")),
        message: t(
          msg(
            "That token belongs to a Discord user account, not a bot. Use the token from your application's Bot page."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "discord_bot_mismatch":
      return {
        title: t(msg("That token is for a different bot")),
        message: t(
          msg(
            "Rotating keeps the same bot. Add the new bot under its own name instead."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "secret_provider_conflict":
      return {
        title: t(msg("That name is already in use")),
        message: t(
          msg(
            "A different kind of secret already uses that name. Pick another name, or delete the existing secret first."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "discord_rate_limited":
      return {
        title: t(msg("Discord is busy checking tokens")),
        message: t(msg("Wait a minute, then try again. Nothing was saved.")),
        action: "wait",
        retryable: true,
        reportable: false,
      }
    case "discord_unavailable":
      return {
        title: t(msg("Couldn't reach Discord")),
        message: t(
          msg(
            "Nothing was saved. Try again shortly, or send feedback if it keeps happening."
          )
        ),
        action: "retry",
        retryable: true,
        reportable: true,
      }
    default:
      return null
  }
}

/** Connecting a chat app: refusals the person can act on (DITTO-1965). */
function connectRefusal(
  error: unknown,
  code: string | undefined,
  t: TranslateFn
): Verdict | undefined {
  switch (code) {
    case "telegram_phone_invalid":
      return {
        title: t(msg("Check the phone number")),
        message: t(
          msg(
            "Telegram didn't accept that number. Check it, including the country code."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "telegram_phone_banned":
      return {
        title: t(msg("Telegram won't sign in this number")),
        message: t(
          msg(
            "Contact Telegram support about this number, or connect a different one."
          )
        ),
        retryable: false,
        reportable: false,
      }
    case "telegram_rate_limited": {
      const minutes = retryAfterMinutes(error)
      return {
        title: t(msg("Telegram is limiting login attempts")),
        message:
          minutes === undefined
            ? t(msg("Wait a while, then try again."))
            : minutes === 1
              ? t(msg("Try again in 1 minute."))
              : t(msg("Try again in {{minutes}} minutes."), { minutes }),
        action: "wait",
        retryable: true,
        reportable: false,
      }
    }
    case "telegram_code_invalid":
      return {
        title: t(msg("That code didn't work")),
        message: t(msg("Check the code Telegram sent and enter it again.")),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "telegram_code_expired":
      return {
        title: t(msg("That code expired")),
        message: t(msg("Start connecting again to get a new code.")),
        retryable: false,
        reportable: false,
      }
    case "telegram_password_invalid":
      return {
        title: t(msg("That password didn't work")),
        message: t(
          msg(
            "Check your Telegram two-step verification password and try again."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "telegram_no_account":
      return {
        title: t(msg("No Telegram account for this number")),
        message: t(
          msg("Create an account in the Telegram app, then connect it here.")
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "connect_session_expired":
      return {
        title: t(msg("This sign-in expired")),
        message: t(msg("Start connecting again.")),
        retryable: false,
        reportable: false,
      }
    case CONNECTOR_ACTION_REQUIRED_CODE: {
      // The backend writes this message for the person (chatconnect's
      // user-actionable errors, e.g. "add a login email in Telegram first"),
      // so it is shown as-is when it reads like one sentence.
      const reason = connectorActionReason(error)
      return {
        title: t(msg("This connection needs a change")),
        message:
          reason ?? t(msg("Check the details you entered and try again.")),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    }
    default:
      return undefined
  }
}

const CONNECTOR_ACTION_REQUIRED_CODE = "connector_action_required"

function retryAfterMinutes(error: unknown): number | undefined {
  const ms = payloadOf(error)?.retryAfterMs
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return undefined
  }
  return Math.max(1, Math.ceil(ms / 60_000))
}

/**
 * The backend's own copy for a `connector_action_required` error. Like
 * workflowInvalidReason, it is one of the few backend messages rendered as-is:
 * the backend only sends it for errors marked safe for people to read.
 */
export function connectorActionReason(error: unknown): string | undefined {
  if (getErrorCode(error) !== CONNECTOR_ACTION_REQUIRED_CODE) return undefined
  const message = payloadOf(error)?.message
  if (typeof message !== "string") return undefined
  const reason = message.trim()
  if (!reason || reason.length > 400 || /[\r\n]/.test(reason)) return undefined
  return reason
}

const HANDLE_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "username_reserved",
  "username_taken",
  "username_invalid",
  "username_cooldown",
  "public_handle_reserved",
  "public_handle_taken",
  "public_handle_invalid",
  "public_handle_denied",
])

/**
 * The app's copy for a handle the backend refused, for the handle field to
 * show inline. Picked from the error's `code`, never its text. Anything else
 * (network, server fault) returns undefined and goes through notifyError.
 */
export function handleRefusalMessage(
  error: unknown,
  t: TranslateFn = identity
): string | undefined {
  const code = getErrorCode(error)
  if (!code || !HANDLE_REFUSAL_CODES.has(code)) return undefined
  return toUserFacingError(error, t).message
}

/** The draft being saved is a live workflow by now: created in another tab. */
export const isWorkflowAlreadyCreated = (error: unknown): boolean =>
  getErrorCode(error) === WORKFLOW_ALREADY_CREATED_CODE

/**
 * The backend's reason a workflow can't be saved, for the editor to show next
 * to its save button. This is the one backend message rendered as-is: for
 * `workflow_invalid` the backend writes `message` for the person ("Step 2 reads
 * web pages without asking; allow it or remove the call"). Any other error, or
 * one without a usable message, returns undefined and goes through
 * toUserFacingError / notifyError as usual.
 */
export function workflowInvalidReason(error: unknown): string | undefined {
  if (getErrorCode(error) !== WORKFLOW_INVALID_CODE) return undefined
  const message = payloadOf(error)?.message
  if (typeof message !== "string") return undefined
  const reason = message.trim()
  // A person-readable sentence, not a dump: one line, a sane length.
  if (!reason || reason.length > 400 || /[\r\n]/.test(reason)) return undefined
  return reason
}

/**
 * Plain-text details for "Copy details" and for the feedback prompt: the
 * reference first, because that is what the team looks up.
 */
export function formatErrorDetails(
  error: UserFacingError,
  context: { where?: string; when?: Date } = {}
): string {
  const lines = [
    error.referenceId ? `Reference: ${error.referenceId}` : undefined,
    `Error: ${error.title}`,
    error.code ? `Code: ${error.code}` : undefined,
    error.status ? `Status: ${error.status}` : undefined,
    context.where ? `Where: ${context.where}` : undefined,
    `When: ${(context.when ?? new Date()).toISOString()}`,
  ]
  return lines.filter(Boolean).join("\n")
}

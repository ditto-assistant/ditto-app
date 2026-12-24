import { randomUUID } from "node:crypto"
import { z } from "zod"
import {
  AI_DATA_CONSENT_VERSION,
  aiDataConsentAcknowledgement,
  aiDataConsentMetadata,
  aiDataConsentStatusFromAcknowledgements,
  hasAcceptedCurrentAIDataConsent,
} from "@/api/aiDataConsentPolicy"
import {
  hasAcceptedCurrentTOS,
  termsAcceptanceRequest,
} from "@/api/termsOfServicePolicy"
import { recordTermsAndAIConsent } from "@/components/onboarding/recordConsent"
import { initialSignupEmailChoices } from "@/components/onboarding/SignupEmailChoices"
import type { AuthConsentStep } from "./contracts"
import { authAPI, type AuthAPIResult, type AuthRequestContext } from "./server"

/**
 * The backend's consent gate (pkg/services/consentgate, DITTO-2772) refuses
 * an OAuth approval or an app's access request from an account that has not
 * agreed to the current Terms and the AI processing notice, with errs code
 * `consent_required` and action `accept_terms`. The auth site answers that
 * with the app's own consent step (DITTO-2792).
 */
export const CONSENT_REQUIRED_CODE = "consent_required"
export const ACCEPT_TERMS_ACTION = "accept_terms"

export function consentRequired(
  result: Pick<AuthAPIResult<unknown>, "status" | "code" | "action">
): boolean {
  return (
    result.status === 403 &&
    (result.code === CONSENT_REQUIRED_CODE ||
      result.action === ACCEPT_TERMS_ACTION)
  )
}

/** The step's own fields, which are never replayed into the decision. */
const STEP_FIELDS = new Set([
  "csrfToken",
  "returnTo",
  "actingUserID",
  "userID",
  "consent_agreed",
  "email_updates",
  "email_choices_shown",
  "terms_id",
])

/** The original decision's fields, so agreeing can make it again unchanged. */
export function replayFields(form: FormData): Array<[string, string]> {
  const fields: Array<[string, string]> = []
  for (const [name, value] of form.entries())
    if (typeof value === "string" && !STEP_FIELDS.has(name))
      fields.push([name, value])
  return fields
}

const termsSchema = z.object({
  id: z.number(),
  content: z.string(),
  version: z.string(),
})
const statusSchema = z.object({
  has_accepted: z.boolean(),
  ever_accepted: z.boolean().optional(),
  tos_version: z.string().optional(),
})
const acknowledgementsSchema = z.object({
  acknowledgements: z.array(
    z.object({
      acknowledgementKey: z.string(),
      metadata: z.record(z.string(), z.unknown()).optional(),
      createdAt: z.string().optional(),
      updatedAt: z.string().optional(),
    })
  ),
})

function readTerms(context: AuthRequestContext) {
  return authAPI<unknown>(context, "/api/v2/terms-of-service")
}

function readTermsStatus(context: AuthRequestContext, userID: string) {
  return authAPI<unknown>(
    context,
    `/api/v2/users/${encodeURIComponent(userID)}/tos-status`
  )
}

/** A lookup that failed in transport, logged, read as unavailable. */
function unavailable(lookup: string) {
  return (error: unknown): AuthAPIResult<unknown> => {
    console.error("Loading the consent step failed", { lookup, error })
    return { status: 503, data: null }
  }
}

/**
 * What the consent step shows. A lookup that fails, even in transport, still
 * shows the step: without the Terms it says they couldn't load, and agreeing
 * then records nothing (see recordConsent).
 */
export async function loadConsentStep(
  context: AuthRequestContext,
  userID: string,
  form: FormData,
  action: AuthConsentStep["action"],
  hasEmail = true
): Promise<AuthConsentStep> {
  const [terms, status] = await Promise.all([
    readTerms(context).catch(unavailable("terms")),
    readTermsStatus(context, userID).catch(unavailable("status")),
  ])
  const document = termsSchema.safeParse(terms.data)
  const acceptance = statusSchema.safeParse(status.data)
  return {
    action,
    terms: document.success
      ? { id: document.data.id, content: document.data.content }
      : null,
    // Only a known first acceptance for an account with an email address:
    // wallet-only and re-accepting accounts have no signup email choices.
    firstAcceptance:
      hasEmail && acceptance.success && acceptance.data.ever_accepted === false,
    replay: replayFields(form),
  }
}

/**
 * Record the account's agreement exactly as the app's useAcceptTerms does:
 * the current Terms (with signup email choices on a first acceptance), then
 * the AI processing acknowledgement, each only when not already on record.
 *
 * `emailUpdates` is the signup email opt-in, or null when the step did not
 * show the choices; choices are posted only when shown and still a first
 * acceptance, so no notice is recorded that the person did not see.
 *
 * `shownTermsID` is the Terms document the step showed. Agreement is recorded
 * only for that document: when it never loaded, or the current Terms changed
 * since, nothing is recorded and the step is shown again (`termsChanged`).
 * On any other failure, the refusal that stopped it, for its reference.
 */
export async function recordConsent(
  context: AuthRequestContext,
  userID: string,
  emailUpdates: boolean | null,
  shownTermsID: string | null
): Promise<
  | { ok: true }
  | { ok: false; termsChanged: true }
  | { ok: false; termsChanged?: false; failure: AuthAPIResult<unknown> }
> {
  let failure: AuthAPIResult<unknown> | undefined
  try {
    const [terms, status, acknowledgements] = await Promise.all([
      readTerms(context),
      readTermsStatus(context, userID),
      authAPI<unknown>(context, "/api/v5/user-acknowledgements"),
    ])
    const document = termsSchema.safeParse(terms.data)
    if (!document.success) return { ok: false, failure: terms }
    if (shownTermsID !== String(document.data.id))
      return { ok: false, termsChanged: true }
    const acceptance = statusSchema.safeParse(status.data)
    if (!acceptance.success) return { ok: false, failure: status }
    const acknowledged = acknowledgementsSchema.safeParse(acknowledgements.data)
    if (!acknowledged.success) return { ok: false, failure: acknowledgements }

    await recordTermsAndAIConsent({
      // `has_accepted` is the current Terms (backend CheckUserTOSStatus);
      // a status without its version is not re-posted, which the backend
      // would refuse. The retried decision re-checks consent either way.
      termsAccepted: () =>
        hasAcceptedCurrentTOS(acceptance.data, document.data, undefined) ||
        (acceptance.data.has_accepted && !acceptance.data.tos_version),
      acceptTerms: async () => {
        const result = await authAPI<{ success?: unknown }>(
          context,
          "/api/v2/terms-of-service/accept",
          {
            method: "POST",
            body: termsAcceptanceRequest(
              userID,
              document.data.id,
              true,
              emailUpdates !== null && acceptance.data.ever_accepted === false
                ? {
                    ...initialSignupEmailChoices(),
                    newsletter: emailUpdates,
                    productUpdates: emailUpdates,
                  }
                : undefined
            ),
          }
        )
        if (result.data?.success === true) return true
        failure = result
        return false
      },
      aiAccepted: () =>
        hasAcceptedCurrentAIDataConsent(
          aiDataConsentStatusFromAcknowledgements(
            acknowledged.data.acknowledgements
          )
        ),
      acceptAI: async () => {
        const result = await authAPI<unknown>(
          context,
          "/api/v5/user-acknowledgements",
          {
            method: "PUT",
            body: aiDataConsentAcknowledgement(
              {
                version: AI_DATA_CONSENT_VERSION,
                metadata: aiDataConsentMetadata("post_tos", true),
              },
              new Date().toISOString()
            ),
          }
        )
        if (result.status >= 200 && result.status < 300) return
        failure = result
        throw new Error("Failed to record AI processing consent")
      },
    })
    return { ok: true }
  } catch (error) {
    // A refusal carries the backend's own reference.
    if (failure) return { ok: false, failure }
    // Anything else (a lookup or write dropped or timed out) is logged here
    // under a reference the step shows, as the middleware's own catch does.
    const referenceId = randomUUID()
    console.error("Recording consent failed", { referenceId, error })
    return { ok: false, failure: { status: 503, data: null, referenceId } }
  }
}

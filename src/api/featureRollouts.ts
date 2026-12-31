import { z } from "zod"
import { APP_VERSION } from "@/lib/appVersion"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { getPlatformString } from "@/lib/platform"
import { getErrorStatus, ResponseValidationError } from "@/types/errors"

/**
 * Feature rollouts (backend DITTO-2989, docs/feature-exposure.md): a sticky
 * randomized holdout's gate, and the report the app makes when it actually
 * draws one of a feature's two experiences on screen. The server derives the
 * account from the token, accepts only rollouts its own registry names, and
 * keeps the first exposure per account; nothing here carries content, URLs
 * or identifiers.
 */

/** The inbox-first setup holdout (backend featureexposure.InboxFirstSetupHoldout). */
export const INBOX_FIRST_SETUP_ROLLOUT = "inbox-first-setup-2026-12"

/** Surfaces the backend registers for that rollout, per variant. */
export const INBOX_FIRST_SETUP_SURFACES = {
  treatment: "setup_inbox",
  control: "setup_ask_anything",
} as const

export type RolloutVariant = "treatment" | "control"

const AssignmentResponseSchema = z.object({
  assigned: z.boolean(),
  reason: z.string().optional(),
  assignment: z
    .object({
      rollout: z.string(),
      arm: z.enum(["treatment", "holdout"]),
      variant: z.enum(["treatment", "control"]),
      revision: z.number(),
      assignedAt: z.string(),
    })
    .optional(),
})

/**
 * The gate's answer: the variant the account's arm is served, `null` when it
 * holds no arm (not eligible: the feature's ordinary flag decides), or
 * "unavailable" when the server could not answer (an older backend without
 * the endpoint, a network failure). Unavailable also falls back to the flag.
 */
export type AssignmentAnswer =
  | { variant: RolloutVariant; arm: "treatment" | "holdout" }
  | null
  | "unavailable"

/**
 * Asks the gate for uid's arm. Sent only under uid's own token
 * (expectedUserID): after an account switch it is dropped, never sent for the
 * next account.
 */
export async function requestRolloutAssignment(
  rollout: string,
  uid: string
): Promise<AssignmentAnswer> {
  const result = await fetchDittoAPI(
    `/api/v5/feature-rollouts/${encodeURIComponent(rollout)}/assignment`,
    AssignmentResponseSchema,
    { method: "POST", expectedUserID: uid }
  )
  if (result.err) return "unavailable"
  const { assigned, assignment } = result.ok
  if (!assigned) return null
  // Assigned but no arm in the answer: not an answer to act on.
  if (!assignment) return "unavailable"
  return { variant: assignment.variant, arm: assignment.arm }
}

const ExposureResponseSchema = z.object({
  exposure: z.object({ variant: z.string(), first: z.boolean() }),
})

/** The allowlisted platform names the backend accepts. */
export function exposurePlatform(): "web" | "ios" | "android" | "desktop" {
  const p = getPlatformString()
  return p === "pwa" ? "web" : p
}

const RETRYABLE_4XX = new Set([401, 408, 425, 429])

/**
 * Reports that uid was shown `variant` on its registered surface. "done"
 * when the server has it (or will never take it: a backend without the
 * endpoint, a rollout it does not know), "retry" for a failure worth another
 * attempt on a later render.
 */
export async function reportRolloutExposure(
  rollout: string,
  uid: string,
  exposure: { variant: RolloutVariant; surface: string }
): Promise<"done" | "retry"> {
  const result = await fetchDittoAPI(
    `/api/v5/feature-rollouts/${encodeURIComponent(rollout)}/exposure`,
    ExposureResponseSchema,
    {
      method: "POST",
      // The build that drew it: the backend keeps a strict X.Y.Z only.
      body: {
        ...exposure,
        platform: exposurePlatform(),
        appVersion: APP_VERSION,
      },
      expectedUserID: uid,
    }
  )
  return reportOutcome(result.err)
}

const FlagExposureResponseSchema = z.object({ recorded: z.boolean() })

/**
 * Reports that uid got to the point where `flag`'s feature shows, and was
 * shown it ("treatment") or not ("control"). For flags on a percentage
 * rollout; the server ignores it for any other.
 */
export async function reportFlagExposure(
  flag: string,
  uid: string,
  variant: RolloutVariant
): Promise<"done" | "retry"> {
  const result = await fetchDittoAPI(
    `/api/v5/feature-flags/${encodeURIComponent(flag)}/exposure`,
    FlagExposureResponseSchema,
    {
      method: "POST",
      body: { variant, platform: exposurePlatform(), appVersion: APP_VERSION },
      expectedUserID: uid,
    }
  )
  return reportOutcome(result.err)
}

function reportOutcome(err: Error | undefined): "done" | "retry" {
  if (!err) return "done"
  if (err.name === "AbortError") return "retry"
  // A refusal (an old backend's 404 or HTML 200, an unknown rollout) will
  // refuse again; timeouts, 401, 429, 5xx and network failures are worth a
  // retry (the server keeps only the first exposure, so a repeat is safe).
  if (err instanceof ResponseValidationError) return "done"
  const status = getErrorStatus(err)
  return status !== undefined &&
    status >= 400 &&
    status < 500 &&
    !RETRYABLE_4XX.has(status)
    ? "done"
    : "retry"
}

import { z } from "zod"
import { acquisitionForSetup } from "@/lib/acquisitionPrivacy"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * The account-level onboarding record: who this person says they are (role),
 * where they came from (first-touch acquisition), which setup steps they have
 * finished or skipped, and the new-account credit offer.
 *
 * It is the server-side counterpart of the template journeys in
 * `@/api/onboarding`: a journey is one installed template, this is the account.
 * Completion checks for individual steps still come from the systems that own
 * them (ToS status, the handle, live connections) — `steps` only records the
 * person's own answers, such as "skip this for now".
 */

export const ONBOARDING_ROLES = [
  "developer",
  "founder",
  "product",
  "design",
  "marketing",
  "sales",
  "support",
  "operations",
  "finance",
  "research",
  "student",
  "creator",
  "other",
] as const

export const OnboardingRoleSchema = z.enum(ONBOARDING_ROLES)
export type OnboardingRole = z.infer<typeof OnboardingRoleSchema>

export const OnboardingStepResolutionSchema = z.enum(["completed", "skipped"])
export type OnboardingStepResolution = z.infer<
  typeof OnboardingStepResolutionSchema
>

const CreditRewardSchema = z.object({
  group: z.string(),
  amount: z.number(),
  grantedAt: z.string().optional(),
})

export const OnboardingCreditsSchema = z.object({
  signupGrant: z.number(),
  cap: z.number(),
  earned: z.number(),
  eligible: z.boolean(),
  eligibleUntil: z.string().nullable().optional(),
  rewards: z.array(CreditRewardSchema).default([]),
  catalog: z
    .array(z.object({ group: z.string(), amount: z.number() }))
    .default([]),
})
export type OnboardingCredits = z.infer<typeof OnboardingCreditsSchema>

export const OnboardingProfileSchema = z.object({
  exists: z.boolean(),
  // Tolerate a role this build does not know yet: the server allowlist can
  // grow before the app ships, and an unknown role must not fail the parse.
  role: z.string().default(""),
  roleDetail: z.string().default(""),
  acquisition: z.record(z.string(), z.string()).default({}),
  /** The latest landing context a visit reported; `acquisition` is the first. */
  lastTouch: z.record(z.string(), z.string()).default({}),
  lastTouchAt: z.string().nullable().optional(),
  steps: z
    .record(z.string(), z.string())
    .default({})
    .transform((steps) => {
      const out: Record<string, OnboardingStepResolution> = {}
      for (const [id, value] of Object.entries(steps)) {
        if (value === "completed" || value === "skipped") out[id] = value
      }
      return out
    }),
  startedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  dismissedAt: z.string().nullable().optional(),
  revision: z.number().int().default(0),
  credits: OnboardingCreditsSchema.nullable().optional(),
})
export type OnboardingProfile = z.infer<typeof OnboardingProfileSchema>

export type OnboardingProfilePatch = {
  role?: OnboardingRole
  roleDetail?: string
  acquisition?: Record<string, string>
  steps?: Record<string, OnboardingStepResolution>
  completed?: boolean
  dismissed?: boolean
}

export const ONBOARDING_PROFILE_PATH = "/api/v5/onboarding/profile"

export const getOnboardingProfile = () =>
  fetchDittoAPIOrThrow(ONBOARDING_PROFILE_PATH, OnboardingProfileSchema, {
    cache: "no-store",
  })

export const patchOnboardingProfile = (
  patch: OnboardingProfilePatch,
  /** Refuse to write for any other account (an in-app switch). */
  expectedUserID?: string
) =>
  fetchDittoAPIOrThrow(ONBOARDING_PROFILE_PATH, OnboardingProfileSchema, {
    method: "PATCH",
    body: patch.acquisition
      ? { ...patch, acquisition: acquisitionForSetup(patch.acquisition) }
      : patch,
    // Reloading after consent can cancel this small first-touch write before
    // setup resumes. Leave unrelated patches out of the keepalive quota.
    ...(patch.acquisition && expectedUserID ? { keepalive: true } : {}),
    ...(expectedUserID ? { expectedUserID } : {}),
  })

/** An account that has never started setup, as the server reports it. */
export const EMPTY_ONBOARDING_PROFILE: OnboardingProfile = {
  exists: false,
  role: "",
  roleDetail: "",
  acquisition: {},
  lastTouch: {},
  steps: {},
  startedAt: null,
  completedAt: null,
  dismissedAt: null,
  revision: 0,
  credits: null,
}

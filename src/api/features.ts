import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Feature-flag keys (mirror the backend feature_flags rows / featureflags consts).
export const FLAG_COMPANIES = "companies"
export const FLAG_DEDICATED_GRAPHS = "dedicated_graphs"
export const FLAG_APPS = "apps"
export const FLAG_GRAPH_SHARING = "graph_sharing"
export const FLAG_COMPANY_GROUP_CHAT = "company_group_chat"
export const FLAG_SLACK = "slack"

// GET /api/v5/features → the caller's resolved {key: bool} map.
export const FeaturesResponseSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
})
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>

// ===== Staff admin (Settings → Admin) =====

export const FeatureFlagOverrideSchema = z.object({
  subjectType: z.string(), // 'user' | 'company' | 'domain'
  subjectId: z.string(),
  state: z.boolean(),
  // Optional display enrichment (newer backends): user subjects get
  // email/username, company subjects get slug/name. Older rows/backends omit
  // them, so renderers must fall back to the raw subjectId.
  email: z.string().optional(),
  username: z.string().optional(),
  slug: z.string().optional(),
  name: z.string().optional(),
})
export type FeatureFlagOverride = z.infer<typeof FeatureFlagOverrideSchema>
export const AdminFeatureFlagSchema = z.object({
  key: z.string(),
  description: z.string().default(""),
  enabled: z.boolean(),
  rolloutPct: z.number().int(),
  minPlanTier: z.number().int(),
  // The backend marshals a Go nil slice as JSON null — accept null/absent and
  // normalize to [] (zod .default() only covers undefined, not null).
  overrides: z
    .array(FeatureFlagOverrideSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type AdminFeatureFlag = z.infer<typeof AdminFeatureFlagSchema>
export const AdminFeatureFlagsResponseSchema = z.object({
  flags: z.array(AdminFeatureFlagSchema).default([]),
})

export function listAdminFeatureFlags() {
  return fetchDittoAPI(
    "/api/v5/admin/feature-flags",
    AdminFeatureFlagsResponseSchema
  )
}

export function updateFeatureFlag(
  key: string,
  input: { enabled: boolean; rolloutPct: number; minPlanTier: number }
) {
  return fetchDittoAPI(
    `/api/v5/admin/feature-flags/${encodeURIComponent(key)}`,
    AdminFeatureFlagSchema,
    { method: "PATCH", body: input }
  )
}

// PUT an override. Prefer `subject` (a @handle, email, uid, or company
// slug/uuid — the server resolves it, 404ing with a message when it can't);
// `subjectId` is the legacy raw-id field. Exactly one should be provided, and
// when `subject` is used subjectId is omitted from the payload entirely.
export type SetFeatureFlagOverrideInput = {
  subjectType: "user" | "company" | "domain"
  state: boolean
} & (
  | { subject: string; subjectId?: never }
  | { subjectId: string; subject?: never }
)

export function setFeatureFlagOverride(
  key: string,
  input: SetFeatureFlagOverrideInput
) {
  const body =
    input.subject !== undefined
      ? {
          subjectType: input.subjectType,
          subject: input.subject,
          state: input.state,
        }
      : {
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          state: input.state,
        }
  return fetchDittoAPI(
    `/api/v5/admin/feature-flags/${encodeURIComponent(key)}/overrides`,
    z.object({ ok: z.boolean() }),
    { method: "PUT", body }
  )
}

export function deleteFeatureFlagOverride(
  key: string,
  subjectType: string,
  subjectId: string
) {
  const q = new URLSearchParams({ subjectType, subjectId }).toString()
  return fetchDittoAPI(
    `/api/v5/admin/feature-flags/${encodeURIComponent(key)}/overrides?${q}`,
    z.object({ ok: z.boolean() }),
    { method: "DELETE" }
  )
}

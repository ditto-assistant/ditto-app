import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Feature-flag keys (mirror the backend feature_flags rows / featureflags consts).
export const FLAG_COMPANIES = "companies"
export const FLAG_DEDICATED_GRAPHS = "dedicated_graphs"
export const FLAG_APPS = "apps"
export const FLAG_GRAPH_SHARING = "graph_sharing"
export const FLAG_COMPANY_GROUP_CHAT = "company_group_chat"

// GET /api/v5/features → the caller's resolved {key: bool} map.
export const FeaturesResponseSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
})
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>

// ===== Staff admin (Settings → Admin) =====

export const FeatureFlagOverrideSchema = z.object({
  subjectType: z.string(), // 'user' | 'company'
  subjectId: z.string(),
  state: z.boolean(),
})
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

export function setFeatureFlagOverride(
  key: string,
  input: { subjectType: "user" | "company"; subjectId: string; state: boolean }
) {
  return fetchDittoAPI(
    `/api/v5/admin/feature-flags/${encodeURIComponent(key)}/overrides`,
    z.object({ ok: z.boolean() }),
    { method: "PUT", body: input }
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

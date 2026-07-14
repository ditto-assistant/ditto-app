import { z } from "zod"

// Feature-flag keys (mirror the backend feature_flags rows / featureflags consts).
export const FLAG_COMPANIES = "companies"
export const FLAG_COMPANY_CREATION_WHITELIST = "company_creation_whitelist"
export const FLAG_DEDICATED_GRAPHS = "dedicated_graphs"
export const FLAG_APPS = "apps"
export const FLAG_GRAPH_SHARING = "graph_sharing"
export const FLAG_COMPANY_GROUP_CHAT = "company_group_chat"
export const FLAG_SLACK = "slack"
export const FLAG_DOCX_ARTIFACTS = "docx_artifacts"

// GET /api/v5/features → the caller's resolved {key: bool} map.
export const FeaturesResponseSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
})
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>

import { z } from "zod"

// Feature-flag keys (mirror the backend feature_flags rows / featureflags consts).
export const FLAG_COMPANIES = "companies"
export const FLAG_COMPANY_CREATION_WHITELIST = "company_creation_whitelist"
export const FLAG_DEDICATED_GRAPHS = "dedicated_graphs"
export const FLAG_APPS = "apps"
export const FLAG_GRAPH_SHARING = "graph_sharing"
export const FLAG_COMPANY_GROUP_CHAT = "company_group_chat"
export const FLAG_SLACK = "slack"
export const FLAG_DISCORD = "discord"
export const FLAG_DOCX_ARTIFACTS = "docx_artifacts"
// Gates the Connections tab and every connector route. Ships off; verified
// @omniaura.ai staff get it via the backend's staff bypass.
export const FLAG_CHAT_CONNECTORS = "chat_connectors"
// Gates BYO execution harnesses (Claude Code / Codex / Cursor / Antigravity) for
// agent jobs. Off = Ditto Code only (the always-available default).
export const FLAG_MULTI_HARNESS = "multi_harness"
// Gates the generated in-chat UI tool and the V2 Cards attention surface.
// Backroom owns rollout; the frontend fails closed while flags are unresolved.
export const FLAG_GEN_UI = "gen_ui"

// GET /api/v5/features → the caller's resolved {key: bool} map.
export const FeaturesResponseSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
})
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>

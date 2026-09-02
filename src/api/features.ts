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
// Gates the chat apps in Settings → Apps and every connector route. Ships off;
// verified @omniaura.ai staff get it via the backend's staff bypass.
export const FLAG_CHAT_CONNECTORS = "chat_connectors"
// Gates SENDING from the native connector chat view (composer). Read + the
// native view itself ride on chat_connectors; this one fails closed so the
// composer shows its "Sending not enabled" state until rollout flips it.
export const FLAG_CHAT_CONNECTORS_SEND = "chat_connectors_send"
// Gates BYO execution harnesses (Claude Code / Codex / Cursor / Antigravity) for
// agent jobs. Off = Ditto Code only (the always-available default).
export const FLAG_MULTI_HARNESS = "multi_harness"
// Gates the durable notification inbox: agent jobs, chat turns finished while
// you were elsewhere, friend requests, merge suggestions, graph transfers.
// Ships off; with it off the app behaves exactly as it does today (the toasts
// these events raise stay toasts, and the existing file-share path is
// untouched — it predates this flag and is deliberately not gated by it).
export const FLAG_NOTIFICATIONS = "notifications"
// Gates the Settings -> Secrets tab (the per-user encrypted vault). Backroom
// owns rollout; the frontend fails closed while flags are unresolved, so the
// tab stays hidden rather than flashing in and calling vault routes an
// environment may not have deployed yet.
export const FLAG_SECRETS = "secrets"
// Gates the generated in-chat UI tool and the V2 Cards attention surface.
// Backroom owns rollout; the frontend fails closed while flags are unresolved.
export const FLAG_GEN_UI = "gen_ui"
// Gates the V2 shell itself. Off = the V2 early-access waitlist screen replaces
// the app. Only this (V2) build reads the flag, so the backend row is inert for
// prod clients. Backroom owns rollout; verified staff get it via the staff
// bypass. NOTE: unlike other flags this one must NOT be read through
// useFeature() — that helper collapses "still loading" into false, which would
// flash the waitlist at someone who does have access. See useV2Access.
export const FLAG_V2 = "v2"

// GET /api/v5/features → the caller's resolved {key: bool} map.
export const FeaturesResponseSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
})
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>

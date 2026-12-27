import { z } from "zod"
import { UserPreferencesUpdateSchema } from "@/api/userPreferences"

const SettingChangeSchema = z.object({
  key: z.string(),
  label: z.string(),
  from: z.string().default(""),
  to: z.string(),
})

/**
 * SettingsProposalSchema mirrors the backend settingsProposal emitted by the
 * in-chat set_* tools (pkg/api/v2/chatv2-settings-tools.go). The tool only
 * PROPOSES a change; this card applies it when the user confirms.
 */
export const SettingsProposalSchema = z.object({
  kind: z.literal("settings_proposal"),
  domain: z.string(),
  changes: z.array(SettingChangeSchema),
  patch: UserPreferencesUpdateSchema,
  status: z.string(),
})

export type SettingsProposal = z.infer<typeof SettingsProposalSchema>

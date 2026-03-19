import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const ComposerShortcutIdSchema = z.enum([
  "expand",
  "attachments",
  "camera",
  "photo_library",
  "pdf",
  "audio_file",
  "voice",
  "model",
  "live_mode",
  "settings",
])

export const MessageActionIdSchema = z.enum([
  "copy",
  "bookmark",
  "show_memories",
  "delete",
])

export const ComposerShortcutsSchema = z.object({
  version: z.literal(1),
  pinned: z.array(ComposerShortcutIdSchema),
})

export const MessageActionsSchema = z.object({
  version: z.literal(1),
  inline: z.array(MessageActionIdSchema),
})

export const DevicePreferencesSchema = z.object({
  device_id: z.string(),
  composer_shortcuts: ComposerShortcutsSchema,
  message_actions: MessageActionsSchema,
  has_saved_preferences: z.boolean(),
  updated_at: z.string().optional(),
})

export const UpdateDevicePreferencesRequestSchema = z.object({
  target_device_id: z.string().optional(),
  apply_to_all_devices: z.boolean().optional(),
  composer_shortcuts: ComposerShortcutsSchema.optional(),
  message_actions: MessageActionsSchema.optional(),
})

export type ComposerShortcutId = z.infer<typeof ComposerShortcutIdSchema>
export type MessageActionId = z.infer<typeof MessageActionIdSchema>
export type ComposerShortcuts = z.infer<typeof ComposerShortcutsSchema>
export type MessageActions = z.infer<typeof MessageActionsSchema>
export type DevicePreferences = z.infer<typeof DevicePreferencesSchema>
export type UpdateDevicePreferencesRequest = z.infer<
  typeof UpdateDevicePreferencesRequestSchema
>

export function updateDevicePreferences(
  preferences: UpdateDevicePreferencesRequest
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/device-preferences`,
    DevicePreferencesSchema,
    {
      method: "PATCH",
      body: preferences,
    }
  )
}

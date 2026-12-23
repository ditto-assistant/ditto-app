import type { User as FirebaseUser } from "firebase/auth"
import { APPEARANCE_THEME_VALUES } from "@/lib/appearance"
import { z } from "zod"
import type { AppearancePatch } from "@/lib/appearance"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  ChatAppsPreferences,
  DittoCodePreferences,
  EnterKeyBehavior,
  PreferredModels,
  RemoteControlDeliveryMode,
  SidebarPreferences,
  ToolPreferences,
  UserSchema,
  VoicePreferences,
} from "./getUser"

/** Validates PATCH payloads for user preferences (rejects unknown keys). */
export const UserPreferencesUpdateSchema = z
  .object({
    theme: z.enum(["light", "dark", "system"]).optional(),
    appearance: z
      .object({
        theme: z.enum(APPEARANCE_THEME_VALUES).optional(),
        accent: z.object({ hue: z.number() }).nullable().optional(),
        fontFamily: z.enum(["system", "serif", "mono"]).optional(),
        fontSize: z.enum(["small", "medium", "large"]).optional(),
        // Continuous text scale (pinch gesture + Settings slider). Bounds match
        // TEXT_SCALE_MIN/MAX; the client clamps before sending, and this
        // rejects an out-of-range value rather than storing one.
        textScale: z.number().min(0.85).max(2).optional(),
        textSpacing: z.enum(["tight", "normal", "relaxed"]).optional(),
        density: z.enum(["compact", "comfortable"]).optional(),
        radius: z.enum(["sharp", "default", "rounded"]).optional(),
        userChat: z
          .object({
            family: z.enum(["system", "serif", "mono"]).optional(),
            style: z.enum(["normal", "italic"]).optional(),
          })
          .optional(),
        agentChat: z
          .object({
            family: z.enum(["system", "serif", "mono"]).optional(),
            style: z.enum(["normal", "italic"]).optional(),
          })
          .optional(),
        customPalette: z.record(z.string(), z.string()).nullable().optional(),
      })
      .optional(),
    reasoningEffort: z
      .enum(["", "minimal", "low", "medium", "high", "xhigh"])
      .optional(),
    enterKeyBehavior: z.enum(["send", "newline"]).optional(),
    promptAutocomplete: z.boolean().optional(),
    teeOnly: z.boolean().optional(),
    preferredModels: z
      .object({
        mainModel: z.string().optional(),
        programmerModel: z.string().optional(),
        imageModel: z.string().optional(),
        imageModelSize: z.string().optional(),
      })
      .optional(),
    voice: z
      .object({
        readAloudVoice: z.string().optional(),
        realtimeModel: z.enum(["fast", "smart"]).optional(),
      })
      .optional(),
    dittoCode: z
      .object({
        model: z.string(),
        customInstructions: z.string(),
        harness: z.string().optional(),
      })
      .optional(),
    sidebar: z
      .object({
        organize: z.enum(["by-agent", "one-list"]).optional(),
        sort: z.enum(["priority", "updated", "manual"]).optional(),
      })
      .optional(),
    telegramAgentLabel: z
      .object({ key: z.string().regex(/^[a-f0-9]{64}$/), enabled: z.boolean() })
      .optional(),
    chatApps: z
      .object({
        order: z.array(z.string()),
        hiddenApps: z.array(z.string()),
      })
      .optional(),
    tools: z
      .object({
        imageGeneration: z.boolean().optional(),
        googleSearch: z.boolean().optional(),
        readLinks: z.boolean().optional(),
        githubTools: z.boolean().optional(),
        githubReadOnly: z.boolean().optional(),
        codeMode: z.boolean().optional(),
      })
      .optional(),
    remoteControlDeliveryMode: z.enum(["queue", "steer"]).optional(),
    timezone: z.string().optional(),
    byokFallback: z
      .object({
        enabled: z.boolean().optional(),
        targetKind: z.enum(["all", "provider", "model"]).optional(),
        targetValue: z.string().optional(),
        monthlyLimitCents: z.number().int().min(100).max(50_000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

// Type definitions for preference updates
export type UserPreferencesUpdate = {
  preferredModels?: Partial<PreferredModels>
  theme?: "light" | "dark" | "system"
  appearance?: AppearancePatch
  tools?: Partial<ToolPreferences>
  enterKeyBehavior?: EnterKeyBehavior
  remoteControlDeliveryMode?: RemoteControlDeliveryMode
  promptAutocomplete?: boolean
  teeOnly?: boolean
  voice?: Partial<VoicePreferences>
  dittoCode?: DittoCodePreferences
  sidebar?: SidebarPreferences
  telegramAgentLabel?: { key: string; enabled: boolean }
  chatApps?: Required<ChatAppsPreferences>
  reasoningEffort?: ReasoningEffort
  /** IANA timezone name. Omit to leave the stored zone unchanged. */
  timezone?: string
  /**
   * Opt-in Ditto-billed fallback when the person's own API key fails. Turning
   * it on spends Ditto credits, so only send it from a person's explicit tap.
   */
  byokFallback?: {
    enabled?: boolean
    targetKind?: "all" | "provider" | "model"
    targetValue?: string
    monthlyLimitCents?: number
  }
}

export type ReasoningEffort =
  | ""
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"

/**
 * Updates user preferences on the server
 * @param preferences The preferences to update
 * @returns Result<User> - caller can check for "HTTP 402" in error for payment required
 */
export function updateUserPreferences(
  preferences: UserPreferencesUpdate,
  kgId?: string,
  user?: FirebaseUser
) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v2/users/${userId}${kgId ? `?kgId=${encodeURIComponent(kgId)}` : ""}`,
    UserSchema,
    {
      method: "PATCH",
      body: preferences,
      ...(user ? { user } : {}),
    }
  )
}

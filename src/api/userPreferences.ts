import { z } from "zod"
import type { AppearancePatch } from "@/lib/appearance"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  DittoCodePreferences,
  EnterKeyBehavior,
  MemoryPreferences,
  PreferredModels,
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
        theme: z
          .enum([
            "system",
            "light",
            "dark",
            "sepia",
            "high-contrast",
            "midnight",
            "custom",
          ])
          .optional(),
        accent: z.object({ hue: z.number() }).nullable().optional(),
        fontFamily: z.enum(["system", "serif", "mono"]).optional(),
        fontSize: z.enum(["small", "medium", "large"]).optional(),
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
      })
      .optional(),
    dittoCode: z
      .object({
        model: z.string(),
        customInstructions: z.string(),
        harness: z.string().optional(),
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
    memory: z
      .object({
        shortTermMemoryCount: z.number().optional(),
        longTermMemoryChain: z.array(z.number()).optional(),
      })
      .optional(),
  })
  .strict()

// Type definitions for preference updates
export type UserPreferencesUpdate = {
  preferredModels?: Partial<PreferredModels>
  theme?: "light" | "dark" | "system"
  appearance?: AppearancePatch
  tools?: Partial<ToolPreferences>
  memory?: Partial<MemoryPreferences>
  enterKeyBehavior?: EnterKeyBehavior
  voice?: Partial<VoicePreferences>
  dittoCode?: DittoCodePreferences
  reasoningEffort?: ReasoningEffort
  /**
   * IANA timezone name (e.g. "America/New_York"). The server cuts day, week and
   * month boundaries for memory search in this zone, so an absent one makes
   * "yesterday" and per-day timelines wrong by up to a day for anyone not in
   * UTC. Omit to leave the stored zone alone — the server treats an empty
   * string as keep-unchanged, so a client that cannot resolve a zone must not
   * send one rather than blanking out a good value.
   */
  timezone?: string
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
export function updateUserPreferences(preferences: UserPreferencesUpdate) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}`,
    UserSchema,
    {
      method: "PATCH",
      body: preferences,
    }
  )
}

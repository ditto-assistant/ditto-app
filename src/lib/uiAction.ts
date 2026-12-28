import { z } from "zod"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import type { SettingsAppRequest } from "@/lib/settingsAppRequest"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

export const UIActionSchema = z.object({
  kind: z.literal("ui_action"),
  title: z.string().default("Continue with Ditto"),
  description: z.string().default(""),
  action: z.object({
    type: z.literal("open_setting"),
    target: z.string().min(1),
  }),
})

export type UIAction = z.infer<typeof UIActionSchema>

export function parseUIAction(value: unknown): UIAction | null {
  const result = UIActionSchema.safeParse(value)
  return result.success ? result.data : null
}

export function parseUIActionOutput(output: unknown): UIAction | null {
  const record = findStructuredOutputRecord(
    output,
    (candidate) => candidate.kind === "ui_action"
  )
  return parseUIAction(record)
}

const SETTINGS_TAB_BY_TARGET: Record<string, SettingsSurfaceTab> = {
  "preferences.theme": "preferences",
  "preferences.accent": "preferences",
  "preferences.interface-font": "preferences",
  "preferences.chat-fonts": "preferences",
  "preferences.font-size": "preferences",
  "preferences.text-spacing": "preferences",
  "preferences.density": "preferences",
  "preferences.radius": "preferences",
  "preferences.enter-key": "preferences",
  "apps.github": "apps",
  "apps.discord-bot": "apps",
  "apps.bittensor-discord": "apps",
  "models.main": "models",
  "voice.read-aloud": "voice",
  "ditto-code.model": "ditto-code",
  "memory.controls": "groups",
  "usage.billing": "usage",
  "mcp.keys": "mcp",
  "developer.graph-transfers": "consoles",
  "secrets.add": "secrets",
  "secrets.discord": "secrets",
  "secrets.manage": "secrets",
}

export function settingsTabForUIActionTarget(
  target: string
): SettingsSurfaceTab | null {
  return SETTINGS_TAB_BY_TARGET[target] ?? null
}

/** Targets that open one app's dialog at a section, not just its tab. */
const SETTINGS_APP_BY_TARGET: Record<string, SettingsAppRequest> = {
  "apps.discord-bot": { appId: "discord", section: "own-bot" },
  "apps.bittensor-discord": { appId: "__bittensor_discord" },
}

export function settingsAppForUIActionTarget(
  target: string
): SettingsAppRequest | null {
  return SETTINGS_APP_BY_TARGET[target] ?? null
}

import { z } from "zod"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"

export const UIActionSchema = z.object({
  kind: z.literal("ui_action"),
  title: z.string().default("Continue with Ditto"),
  description: z.string().default(""),
  action: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("open_setting"),
      target: z.string().min(1),
    }),
    z.object({
      type: z.literal("show_onboarding_step"),
      target: z.string().min(1),
    }),
  ]),
})

export type UIAction = z.infer<typeof UIActionSchema>

export function parseUIAction(value: unknown): UIAction | null {
  const result = UIActionSchema.safeParse(value)
  return result.success ? result.data : null
}

export function parseUIActionOutput(output: string): UIAction | null {
  try {
    return parseUIAction(JSON.parse(output))
  } catch {
    return null
  }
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
  "models.main": "models",
  "voice.read-aloud": "voice",
  "ditto-code.model": "ditto-code",
  "memory.controls": "memory",
  "usage.billing": "usage",
  "mcp.keys": "mcp",
  "developer.graph-transfers": "developer",
}

export function settingsTabForUIActionTarget(
  target: string
): SettingsSurfaceTab | null {
  return SETTINGS_TAB_BY_TARGET[target] ?? null
}

export const V2_ONBOARDING_STEP_BY_TARGET: Readonly<Record<string, number>> = {
  welcome: 2,
  "setup-deck": 3,
  "connect-chats": 4,
  "connect-files": 5,
  "connect-accounts": 6,
  activate: 7,
  notifications: 8,
  unlock: 9,
  confirm: 10,
}

export function onboardingStepForUIAction(action: UIAction): number | null {
  if (action.action.type !== "show_onboarding_step") return null
  return V2_ONBOARDING_STEP_BY_TARGET[action.action.target] ?? null
}

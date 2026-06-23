import { z } from "zod"
import type { UserPreferencesUpdate } from "@/api/userPreferences"

export const SettingsFocusTargetSchema = z.enum([
  "preferences.theme",
  "preferences.accent",
  "preferences.interface-font",
  "preferences.chat-fonts",
  "preferences.font-size",
  "preferences.text-spacing",
  "preferences.density",
  "preferences.radius",
  "preferences.enter-key",
  "apps.github",
  "models.main",
  "voice.read-aloud",
  "ditto-code.model",
  "memory.controls",
  "usage.billing",
  "mcp.keys",
  "developer.graph-transfers",
])

export type SettingsFocusTarget = z.infer<typeof SettingsFocusTargetSchema>

export type SettingsFocusTab =
  | "preferences"
  | "apps"
  | "models"
  | "voice"
  | "ditto-code"
  | "memory"
  | "usage"
  | "mcp"
  | "developer"

const focusTargetLabels: Record<SettingsFocusTarget, string> = {
  "preferences.theme": "Theme",
  "preferences.accent": "Accent color",
  "preferences.interface-font": "Interface font",
  "preferences.chat-fonts": "Chat fonts",
  "preferences.font-size": "Global font size",
  "preferences.text-spacing": "Text spacing",
  "preferences.density": "Density",
  "preferences.radius": "Corner radius",
  "preferences.enter-key": "Enter key behavior",
  "apps.github": "GitHub",
  "models.main": "Model preferences",
  "voice.read-aloud": "Voice",
  "ditto-code.model": "Ditto Code model",
  "memory.controls": "Memory controls",
  "usage.billing": "Billing",
  "mcp.keys": "MCP keys",
  "developer.graph-transfers": "Graph transfers",
}

export function getSettingsTabForFocusTarget(
  target: SettingsFocusTarget
): SettingsFocusTab {
  if (target.startsWith("preferences.")) return "preferences"
  if (target.startsWith("apps.")) return "apps"
  if (target.startsWith("models.")) return "models"
  if (target.startsWith("voice.")) return "voice"
  if (target.startsWith("ditto-code.")) return "ditto-code"
  if (target.startsWith("memory.")) return "memory"
  if (target.startsWith("usage.")) return "usage"
  if (target.startsWith("mcp.")) return "mcp"
  return "developer"
}

export function getSettingsFocusTargetLabel(
  target: SettingsFocusTarget
): string {
  return focusTargetLabels[target]
}

export function getSettingsFocusTargetForPreferencesPatch(
  patch: UserPreferencesUpdate
): SettingsFocusTarget | null {
  const appearance = patch.appearance
  if (appearance) {
    if (appearance.accent !== undefined) return "preferences.accent"
    if (
      appearance.theme !== undefined ||
      appearance.customPalette !== undefined
    )
      return "preferences.theme"
    if (appearance.fontFamily !== undefined) return "preferences.interface-font"
    if (appearance.userChat !== undefined || appearance.agentChat !== undefined)
      return "preferences.chat-fonts"
    if (appearance.fontSize !== undefined) return "preferences.font-size"
    if (appearance.textSpacing !== undefined) return "preferences.text-spacing"
    if (appearance.density !== undefined) return "preferences.density"
    if (appearance.radius !== undefined) return "preferences.radius"
  }

  if (patch.enterKeyBehavior !== undefined) return "preferences.enter-key"
  if (patch.tools?.githubTools !== undefined) return "apps.github"
  if (patch.tools?.githubReadOnly !== undefined) return "apps.github"
  if (patch.preferredModels !== undefined) return "models.main"
  if (patch.voice !== undefined) return "voice.read-aloud"
  if (patch.dittoCode !== undefined) return "ditto-code.model"
  if (patch.memory !== undefined) return "memory.controls"

  return null
}

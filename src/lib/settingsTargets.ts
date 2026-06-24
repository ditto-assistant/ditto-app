import { z } from "zod"
import type { UserPreferencesUpdate } from "@/api/userPreferences"

export const SettingsFocusTargetSchema = z.enum([
  "general.account",
  "general.profile",
  "general.ai-data",
  "preferences.theme",
  "preferences.accent",
  "preferences.interface-font",
  "preferences.chat-fonts",
  "preferences.font-size",
  "preferences.text-spacing",
  "preferences.density",
  "preferences.radius",
  "preferences.enter-key",
  "friends.add",
  "friends.requests",
  "friends.list",
  "graphs.picker",
  "graphs.address",
  "graphs.sharing",
  "graphs.subscribers",
  "graphs.shared-with-me",
  "graphs.subscribe",
  "graphs.subscriptions",
  "graphs.app-graphs",
  "graphs.dedicated",
  "usage.api-keys",
  "usage.billing",
  "apps.data-sharing",
  "apps.cross-app",
  "apps.invitations",
  "apps.discover",
  "apps.google",
  "apps.services",
  "apps.github",
  "agents.accounts",
  "agents.integrations",
  "archived.agents",
  "models.main",
  "voice.read-aloud",
  "ditto-code.model",
  "ditto-code.instructions",
  "memory.controls",
  "mcp.setup",
  "mcp.keys",
  "mcp.servers",
  "developer.organization",
  "developer.api-keys",
  "developer.graph-transfers",
  "developer.tryout",
  "developer.publish",
  "developer.apps",
  "import.memory",
  "passport.export",
  "passport.structure",
  "dev.api-base",
  "about.release-notes",
  "danger.delete-account",
])

export type SettingsFocusTarget = z.infer<typeof SettingsFocusTargetSchema>

export type SettingsFocusTab =
  | "general"
  | "preferences"
  | "friends"
  | "graphs"
  | "usage"
  | "apps"
  | "agents"
  | "archived"
  | "models"
  | "voice"
  | "ditto-code"
  | "memory"
  | "mcp"
  | "developer"
  | "import"
  | "passport"
  | "dev"
  | "about"
  | "danger"

const focusTargetLabels: Record<SettingsFocusTarget, string> = {
  "general.account": "Account",
  "general.profile": "Profile",
  "general.ai-data": "AI data sharing",
  "preferences.theme": "Theme",
  "preferences.accent": "Accent color",
  "preferences.interface-font": "Interface font",
  "preferences.chat-fonts": "Chat fonts",
  "preferences.font-size": "Global font size",
  "preferences.text-spacing": "Text spacing",
  "preferences.density": "Density",
  "preferences.radius": "Corner radius",
  "preferences.enter-key": "Enter key behavior",
  "friends.add": "Add friend",
  "friends.requests": "Friend requests",
  "friends.list": "Friends list",
  "graphs.picker": "Graph picker",
  "graphs.address": "Graph address",
  "graphs.sharing": "Graph sharing",
  "graphs.subscribers": "Graph subscribers",
  "graphs.shared-with-me": "Shared graphs",
  "graphs.subscribe": "Subscribe to graph",
  "graphs.subscriptions": "Graph subscriptions",
  "graphs.app-graphs": "App graphs",
  "graphs.dedicated": "Dedicated graphs",
  "usage.api-keys": "API keys",
  "usage.billing": "Billing",
  "apps.data-sharing": "App data sharing",
  "apps.cross-app": "Cross-app access",
  "apps.invitations": "App invitations",
  "apps.discover": "Discover apps",
  "apps.google": "Google accounts",
  "apps.services": "Google services",
  "apps.github": "GitHub",
  "agents.accounts": "Agent accounts",
  "agents.integrations": "Agent integrations",
  "archived.agents": "Archived agents",
  "models.main": "Model preferences",
  "voice.read-aloud": "Voice",
  "ditto-code.model": "Ditto Code model",
  "ditto-code.instructions": "Ditto Code instructions",
  "memory.controls": "Memory controls",
  "mcp.setup": "MCP setup",
  "mcp.keys": "MCP keys",
  "mcp.servers": "MCP servers",
  "developer.organization": "Developer organization",
  "developer.api-keys": "Developer API keys",
  "developer.graph-transfers": "Graph transfers",
  "developer.tryout": "Tryout link",
  "developer.publish": "Publish app",
  "developer.apps": "Developer apps",
  "import.memory": "Import memory",
  "passport.export": "Passport export",
  "passport.structure": "Passport structure",
  "dev.api-base": "API backend",
  "about.release-notes": "Release notes",
  "danger.delete-account": "Delete account",
}

export function getSettingsTabForFocusTarget(
  target: SettingsFocusTarget
): SettingsFocusTab {
  if (target.startsWith("general.")) return "general"
  if (target.startsWith("preferences.")) return "preferences"
  if (target.startsWith("friends.")) return "friends"
  if (target.startsWith("graphs.")) return "graphs"
  if (target.startsWith("usage.")) return "usage"
  if (target.startsWith("apps.")) return "apps"
  if (target.startsWith("agents.")) return "agents"
  if (target.startsWith("archived.")) return "archived"
  if (target.startsWith("models.")) return "models"
  if (target.startsWith("voice.")) return "voice"
  if (target.startsWith("ditto-code.")) return "ditto-code"
  if (target.startsWith("memory.")) return "memory"
  if (target.startsWith("mcp.")) return "mcp"
  if (target === "developer.graph-transfers") return "graphs"
  if (target.startsWith("developer.")) return "developer"
  if (target.startsWith("import.")) return "import"
  if (target.startsWith("passport.")) return "passport"
  if (target.startsWith("dev.")) return "dev"
  if (target.startsWith("about.")) return "about"
  return "danger"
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

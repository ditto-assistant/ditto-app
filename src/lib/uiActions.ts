import { z } from "zod"
import { UserPreferencesUpdateSchema } from "@/api/userPreferences"
import {
  getSettingsFocusTargetLabel,
  getSettingsTabForFocusTarget,
  SettingsFocusTargetSchema,
} from "@/lib/settingsTargets"

export const UiSurfaceSchema = z.enum([
  "new-chat",
  "chat",
  "files",
  "settings",
  "agent-tasks",
  "memories",
  "code",
])

export const UiSettingsTabSchema = z.enum([
  "general",
  "preferences",
  "friends",
  "graphs",
  "usage",
  "apps",
  "agents",
  "archived",
  "ditto-code",
  "models",
  "memory",
  "voice",
  "mcp",
  "developer",
  "import",
  "passport",
  "dev",
  "about",
  "danger",
])

export const UiMemoriesTabSchema = z.enum(["map", "subjects", "insights"])

const UiActionBaseSchema = z.object({
  id: z.string().optional(),
  label: z.string().optional(),
  description: z.string().optional(),
})

export const UiActionSchema = z.discriminatedUnion("type", [
  UiActionBaseSchema.extend({
    type: z.literal("open_surface"),
    surface: UiSurfaceSchema,
    settingsTab: UiSettingsTabSchema.optional(),
    settingsTarget: SettingsFocusTargetSchema.optional(),
    memoriesTab: UiMemoriesTabSchema.optional(),
    workspaceId: z.string().nullable().optional(),
  }),
  UiActionBaseSchema.extend({
    type: z.literal("open_settings_tab"),
    tab: UiSettingsTabSchema,
    target: SettingsFocusTargetSchema.optional(),
  }),
  UiActionBaseSchema.extend({
    type: z.literal("open_setting"),
    target: SettingsFocusTargetSchema,
  }),
  UiActionBaseSchema.extend({
    type: z.literal("open_memories_tab"),
    tab: UiMemoriesTabSchema,
  }),
  UiActionBaseSchema.extend({
    type: z.literal("open_files"),
    workspaceId: z.string().nullable().optional(),
  }),
  UiActionBaseSchema.extend({
    type: z.literal("apply_preferences"),
    patch: UserPreferencesUpdateSchema,
    confirmation: z.enum(["required"]).default("required"),
  }),
])

export const UiActionResultWireSchema = z.object({
  kind: z.literal("ui_action"),
  title: z.string().optional(),
  description: z.string().optional(),
  status: z.string().optional(),
  action: UiActionSchema.optional(),
  actions: z.array(UiActionSchema).optional(),
})

export type UiAction = z.infer<typeof UiActionSchema>
export type UiActionResult = Omit<
  z.infer<typeof UiActionResultWireSchema>,
  "action" | "actions"
> & {
  actions: UiAction[]
}
export type UiSettingsTab = z.infer<typeof UiSettingsTabSchema>
export type InlineSettingsActionTarget = {
  tab: UiSettingsTab
  target?: z.infer<typeof SettingsFocusTargetSchema>
}

const surfaceLabels: Record<z.infer<typeof UiSurfaceSchema>, string> = {
  "new-chat": "New chat",
  chat: "Chat",
  files: "Files",
  settings: "Settings",
  "agent-tasks": "Tasks",
  memories: "Memories",
  code: "Code",
}

const settingsTabLabels: Record<z.infer<typeof UiSettingsTabSchema>, string> = {
  general: "Account",
  preferences: "Personalize",
  friends: "Friends",
  graphs: "Graphs",
  usage: "Usage",
  apps: "Apps",
  agents: "Agents",
  archived: "Archived",
  "ditto-code": "Ditto Code",
  models: "Models",
  memory: "Memory",
  voice: "Voice",
  mcp: "MCP",
  developer: "Developer",
  import: "Import",
  passport: "Passport",
  dev: "Dev",
  about: "About",
  danger: "Danger",
}

const memoriesTabLabels: Record<z.infer<typeof UiMemoriesTabSchema>, string> = {
  map: "Memory map",
  subjects: "Subjects",
  insights: "Insights",
}

export function parseUiActionResult(value: unknown): UiActionResult | null {
  const parsed = UiActionResultWireSchema.safeParse(value)
  if (!parsed.success) return null

  const actions =
    parsed.data.actions ?? (parsed.data.action ? [parsed.data.action] : [])
  if (actions.length === 0) return null

  return {
    kind: parsed.data.kind,
    title: parsed.data.title,
    description: parsed.data.description,
    status: parsed.data.status,
    actions,
  }
}

export function getUiActionLabel(action: UiAction): string {
  if (action.label) return action.label

  switch (action.type) {
    case "open_surface":
      if (action.surface === "settings" && action.settingsTarget) {
        return `Open ${getSettingsFocusTargetLabel(action.settingsTarget)}`
      }
      if (action.surface === "settings" && action.settingsTab) {
        return `Open ${settingsTabLabels[action.settingsTab]} settings`
      }
      if (action.surface === "memories" && action.memoriesTab) {
        return `Open ${memoriesTabLabels[action.memoriesTab]}`
      }
      return `Open ${surfaceLabels[action.surface]}`
    case "open_settings_tab":
      if (action.target) {
        return `Open ${getSettingsFocusTargetLabel(action.target)}`
      }
      return `Open ${settingsTabLabels[action.tab]} settings`
    case "open_setting":
      return `Open ${getSettingsFocusTargetLabel(action.target)}`
    case "open_memories_tab":
      return `Open ${memoriesTabLabels[action.tab]}`
    case "open_files":
      return "Open Files"
    case "apply_preferences":
      return "Apply settings"
  }
}

export function getUiActionDescription(action: UiAction): string {
  if (action.description) return action.description

  switch (action.type) {
    case "open_surface":
      if (action.surface === "settings") {
        return "Open the relevant settings controls here."
      }
      return "Move the workspace to this view."
    case "open_settings_tab":
    case "open_setting":
      return "Open the relevant settings controls here."
    case "open_memories_tab":
    case "open_files":
      return "Move the workspace to this view."
    case "apply_preferences":
      return "Review this settings change before it is saved."
  }
}

export function isPreferenceUiAction(action: UiAction): boolean {
  return action.type === "apply_preferences"
}

export function getInlineSettingsActionTarget(
  action: UiAction
): InlineSettingsActionTarget | null {
  switch (action.type) {
    case "open_setting":
      return {
        tab: getSettingsTabForFocusTarget(action.target),
        target: action.target,
      }
    case "open_settings_tab":
      return {
        tab: action.tab,
        target: action.target,
      }
    case "open_surface":
      if (action.surface !== "settings") return null
      if (action.settingsTarget) {
        return {
          tab: getSettingsTabForFocusTarget(action.settingsTarget),
          target: action.settingsTarget,
        }
      }
      return {
        tab: action.settingsTab ?? "general",
      }
    default:
      return null
  }
}

export function isInlineSettingsUiAction(action: UiAction): boolean {
  return getInlineSettingsActionTarget(action) !== null
}

import {
  normalizeSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  normalizeWorkspacePanel,
  type WorkspacePanel,
} from "@/hooks/useWorkspaceMode"

export type AppActionKind = "open_settings_tab" | "navigate" | "open_surface"

interface AppActionBase {
  id: string
  kind: AppActionKind
  title: string
  description: string
  cta: string
  source?: "onboarding" | "chat"
}

export interface OpenSettingsTabAction extends AppActionBase {
  kind: "open_settings_tab"
  tab: SettingsSurfaceTab
  target?: string
}

export interface NavigateAction extends AppActionBase {
  kind: "navigate"
  path: string
}

export interface OpenSurfaceAction extends AppActionBase {
  kind: "open_surface"
  surface: WorkspacePanel
}

export type AppAction =
  | OpenSettingsTabAction
  | NavigateAction
  | OpenSurfaceAction

export interface AppActionDescriptor {
  id: string
  title: string
  description: string
  aliases: readonly string[]
  action: AppAction
}

const readString = (record: Record<string, unknown>, key: string) =>
  typeof record[key] === "string" ? record[key].trim() : ""

const readRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const settingsTabFromTarget = (target: string): SettingsSurfaceTab | null => {
  const normalized = target.trim().toLowerCase()
  const firstSegment = normalized.split(".")[0] ?? normalized
  if (firstSegment === "developer") return "dev"
  if (
    firstSegment === "theme" ||
    firstSegment === "appearance" ||
    firstSegment === "personalization" ||
    firstSegment === "accent" ||
    firstSegment === "color" ||
    firstSegment === "palette" ||
    firstSegment === "font" ||
    firstSegment === "typography" ||
    firstSegment === "density" ||
    firstSegment === "radius" ||
    firstSegment === "keyboard"
  ) {
    return "preferences"
  }
  if (
    firstSegment === "account" ||
    firstSegment === "profile" ||
    firstSegment === "avatar" ||
    firstSegment === "handle" ||
    firstSegment === "logout" ||
    firstSegment === "log-out" ||
    firstSegment === "ai-data" ||
    firstSegment === "privacy"
  ) {
    return "general"
  }
  if (
    firstSegment === "github" ||
    firstSegment === "google" ||
    firstSegment === "gmail" ||
    firstSegment === "calendar" ||
    firstSegment === "docs" ||
    firstSegment === "sheets" ||
    firstSegment === "workspace"
  ) {
    return "apps"
  }
  if (
    firstSegment === "billing" ||
    firstSegment === "subscription" ||
    firstSegment === "plan" ||
    firstSegment === "api-key" ||
    firstSegment === "api-keys" ||
    firstSegment === "apikey" ||
    firstSegment === "byok" ||
    firstSegment === "provider-key"
  ) {
    return "usage"
  }
  if (
    firstSegment === "mcp-key" ||
    firstSegment === "mcp-keys" ||
    firstSegment === "mcp-server" ||
    firstSegment === "mcp-servers" ||
    firstSegment === "codex" ||
    firstSegment === "claude" ||
    firstSegment === "cursor" ||
    firstSegment === "opencode" ||
    firstSegment === "open-code" ||
    firstSegment === "antigravity"
  ) {
    return "mcp"
  }
  if (firstSegment === "read-aloud" || firstSegment === "tts") return "voice"
  if (firstSegment === "short-term-memory") return "memory"
  if (
    firstSegment === "model" ||
    firstSegment === "models" ||
    firstSegment === "main-model" ||
    firstSegment === "provider" ||
    firstSegment === "reasoning" ||
    firstSegment === "zero-data-retention"
  ) {
    return "models"
  }
  if (
    firstSegment === "agent" ||
    firstSegment === "agents" ||
    firstSegment === "openclaw" ||
    firstSegment === "hermes"
  ) {
    return "agents"
  }
  if (
    firstSegment === "api-base" ||
    firstSegment === "backend" ||
    firstSegment === "dev-backend"
  ) {
    return "dev"
  }
  if (firstSegment === "version" || firstSegment === "about") return "about"
  if (firstSegment === "delete-account") return "danger"
  return (
    normalizeSettingsSurfaceTab(normalized) ??
    normalizeSettingsSurfaceTab(firstSegment)
  )
}

export const parseAppAction = (value: unknown): AppAction | null => {
  const root = readRecord(value)
  if (!root) return null
  const nestedAction = readRecord(root.action)
  const actionRecord =
    root.kind === "app_action" ||
    root.kind === "modal_action" ||
    root.kind === "ui_action"
      ? (nestedAction ?? root)
      : root
  const kind =
    readString(actionRecord, "kind") ||
    readString(actionRecord, "type") ||
    readString(actionRecord, "action") ||
    readString(root, "kind")
  const id =
    readString(actionRecord, "id") ||
    readString(root, "id") ||
    `chat-action-${kind || "unknown"}`
  const title =
    readString(actionRecord, "title") ||
    readString(root, "title") ||
    "Open surface"
  const description =
    readString(actionRecord, "description") ||
    readString(root, "description") ||
    "Open this in Ditto."
  const cta =
    readString(actionRecord, "cta") ||
    readString(root, "cta") ||
    title ||
    "Open"
  const source = "chat" as const

  if (kind === "open_setting") {
    const target =
      readString(actionRecord, "target") || readString(root, "target")
    const tab = settingsTabFromTarget(target)
    if (!tab) return null
    return {
      id,
      kind: "open_settings_tab",
      tab,
      target,
      title,
      description,
      cta,
      source,
    }
  }

  if (kind === "open_settings_tab") {
    const tab = normalizeSettingsSurfaceTab(readString(actionRecord, "tab"))
    if (!tab) return null
    const target =
      readString(actionRecord, "target") || readString(root, "target")
    return {
      id,
      kind,
      tab,
      target: target || undefined,
      title,
      description,
      cta,
      source,
    }
  }

  if (kind === "navigate") {
    const path = readString(actionRecord, "path")
    if (!path) return null
    return { id, kind, path, title, description, cta, source }
  }

  if (kind === "open_surface") {
    const surface = normalizeWorkspacePanel(readString(actionRecord, "surface"))
    return { id, kind, surface, title, description, cta, source }
  }

  return null
}

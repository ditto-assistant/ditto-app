import { msg, type TranslateFn } from "@/i18n"
import type { EntryState } from "@/lib/pluginSkills"

export type PluginBadgeVariant =
  | "success"
  | "warning"
  | "destructive"
  | "secondary"
  | "outline"

export function licenseStatusLabel(status: string, t: TranslateFn): string {
  switch (status) {
    case "allowed":
      return t(msg("Allowed"))
    case "review":
      return t(msg("Needs review"))
    case "refused":
      return t(msg("Refused"))
    case "missing":
      return t(msg("No licence"))
    default:
      return status
  }
}

export function licenseBadgeVariant(status: string): PluginBadgeVariant {
  switch (status) {
    case "allowed":
      return "success"
    case "review":
      return "warning"
    case "refused":
    case "missing":
      return "destructive"
    default:
      return "secondary"
  }
}

/**
 * The accessible name of a control that repeats once per item, such as
 * "Show SKILL.md for weekly". The visible text stays whole inside it, so voice
 * control still matches what is on screen.
 */
export function controlNameFor(
  control: string,
  name: string,
  t: TranslateFn
): string {
  return t(msg("{{control}} for {{name}}"), { control, name })
}

/** The store a manifest flavour belongs to. Product names stay as they are. */
export function formatLabel(format: string, t: TranslateFn): string {
  switch (format) {
    case "claude":
      return "Claude Code"
    case "codex":
      return "Codex"
    case "cursor":
      return "Cursor"
    case "agent-plugins":
      return "agent-plugins.org"
    case "skills":
      return t(msg("SKILL.md folders"))
    default:
      return format
  }
}

export function componentKindLabel(kind: string, t: TranslateFn): string {
  switch (kind) {
    case "commands":
      return t(msg("Commands"))
    case "agents":
      return t(msg("Sub-agents"))
    case "hooks":
      return t(msg("Hooks"))
    case "mcp_stdio":
      return t(msg("Local MCP servers"))
    case "mcp_remote":
      return t(msg("Remote MCP servers"))
    case "lsp":
      return t(msg("Language servers"))
    case "apps":
      return t(msg("App connectors"))
    case "rules":
      return t(msg("Rules"))
    case "output_styles":
      return t(msg("Output styles"))
    case "user_config":
      return t(msg("User settings"))
    default:
      return kind
  }
}

export function skillStatusLabel(status: string, t: TranslateFn): string {
  switch (status) {
    case "importable":
      return t(msg("Imports"))
    case "deferred":
      return t(msg("Not yet supported"))
    case "blocked":
      return t(msg("Blocked"))
    case "separate":
      return t(msg("Set up separately"))
    default:
      return status
  }
}

export function changeLabel(change: string, t: TranslateFn): string {
  switch (change) {
    case "added":
      return t(msg("Added"))
    case "removed":
      return t(msg("Removed"))
    case "changed":
      return t(msg("Changed"))
    default:
      return change
  }
}

export function changeBadgeVariant(change: string): PluginBadgeVariant {
  switch (change) {
    case "added":
      return "success"
    case "removed":
      return "destructive"
    default:
      return "secondary"
  }
}

export function skillCountLabel(count: number, t: TranslateFn): string {
  return count === 1 ? t(msg("1 skill")) : t(msg("{{count}} skills"), { count })
}

/** One line on what choosing a catalog entry would bring. */
export function entryStateLabel(state: EntryState, t: TranslateFn): string {
  switch (state.kind) {
    case "importable":
      return state.importable === state.skills
        ? state.importable === 1
          ? t(msg("1 skill to import"))
          : t(msg("{{count}} skills to import"), { count: state.importable })
        : t(msg("{{count}} of {{total}} skills import"), {
            count: state.importable,
            total: state.skills,
          })
    case "nothing":
      return state.why === "licence"
        ? t(msg("Licence not accepted"))
        : state.why === "deferred"
          ? t(msg("Its skills need scripts Ditto can't run yet"))
          : t(msg("No skills to import"))
    case "inspect":
      return state.repository
        ? t(msg("In {{repository}}. Choose to inspect"), {
            repository: state.repository,
          })
        : t(msg("Choose to inspect"))
    case "unsupported":
      return state.reason
        ? t(msg("Can't be read: {{reason}}"), { reason: state.reason })
        : t(msg("Can't be read"))
  }
}

export function entryBadgeVariant(state: EntryState): PluginBadgeVariant {
  switch (state.kind) {
    case "importable":
      return "success"
    case "inspect":
      return "outline"
    case "nothing":
      return state.why === "licence" ? "destructive" : "secondary"
    case "unsupported":
      return "secondary"
  }
}

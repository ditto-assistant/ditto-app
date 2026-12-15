import type { DittoDesktopUpdateSnapshot } from "@/types/desktop"

/** How long a manual check's answer ("Up to date") stays on screen. */
export const CHECK_RESULT_MS = 4000

export type DesktopUpdateIcon =
  | "checking"
  | "current"
  | "available"
  | "downloading"
  | "ready"
  | "warning"

export type DesktopUpdateAction = "download" | "restart" | "check" | null

export interface DesktopUpdatePresentation {
  icon: DesktopUpdateIcon
  action: DesktopUpdateAction
  /** A short word shown beside the icon, only for a manual check's answer. */
  inline: "current" | "error" | null
}

const KINDS = new Set([
  "idle",
  "checking",
  "current",
  "available",
  "downloading",
  "ready",
  "error",
  "uncertain",
])

/** The shell's answer, or null for anything that is not one. */
export function parseUpdateSnapshot(
  value: unknown
): DittoDesktopUpdateSnapshot | null {
  if (!value || typeof value !== "object") return null
  const v = value as Record<string, unknown>
  if (!KINDS.has(v.kind as string)) return null
  const percent =
    typeof v.percent === "number" && Number.isFinite(v.percent)
      ? Math.min(100, Math.max(0, v.percent))
      : null
  const autoUpdateWhenIdle =
    typeof v.autoUpdateWhenIdle === "boolean" ? v.autoUpdateWhenIdle : undefined
  const idleRestartBlockedReasons = Array.isArray(v.idleRestartBlockedReasons)
    ? v.idleRestartBlockedReasons.filter(
        (reason): reason is string =>
          typeof reason === "string" && reason.trim().length > 0
      )
    : undefined
  return {
    kind: v.kind as DittoDesktopUpdateSnapshot["kind"],
    version: typeof v.version === "string" ? v.version : null,
    currentVersion:
      typeof v.currentVersion === "string" ? v.currentVersion : "",
    percent,
    manual: v.manual === true,
    failed: v.failed === "check" || v.failed === "download" ? v.failed : null,
    checkedAt: typeof v.checkedAt === "number" ? v.checkedAt : null,
    seq: typeof v.seq === "number" && Number.isFinite(v.seq) ? v.seq : 0,
    ...(autoUpdateWhenIdle !== undefined ? { autoUpdateWhenIdle } : {}),
    ...(idleRestartBlockedReasons !== undefined
      ? { idleRestartBlockedReasons }
      : {}),
  }
}

/**
 * Human-readable status summary for the opt-in idle-only auto-updater,
 * surfacing any local workloads currently holding back an automatic restart.
 */
export function formatIdleUpdateStatus(
  state: DittoDesktopUpdateSnapshot | null
): string {
  if (!state) return ""
  const versionLabel = state.version ? `Update ${state.version}` : "Update"
  const blockers = state.idleRestartBlockedReasons ?? []
  if (state.kind === "ready") {
    if (state.autoUpdateWhenIdle && blockers.length > 0) {
      return `${versionLabel} ready: waiting for local services to stop (${blockers.join(", ")}).`
    }
    if (state.autoUpdateWhenIdle) {
      return `${versionLabel} ready: will install automatically once Ditto is idle.`
    }
    return `${versionLabel} ready to install.`
  }
  if (state.kind === "downloading") {
    const pct = state.percent !== null ? ` (${Math.round(state.percent)}%)` : ""
    return `Downloading ${versionLabel.toLowerCase()}${pct}...`
  }
  if (state.kind === "available") {
    return `${versionLabel} is available.`
  }
  if (state.kind === "checking") {
    return "Checking for updates..."
  }
  if (state.kind === "current") {
    return state.currentVersion
      ? `Ditto Desktop ${state.currentVersion} is up to date.`
      : "Ditto Desktop is up to date."
  }
  if (state.kind === "error") {
    return state.failed === "download"
      ? "Update download failed. Try again when ready."
      : "Could not check for updates right now."
  }
  if (state.kind === "uncertain") {
    return "Update status could not be confirmed. Restart when ready."
  }
  if (state.autoUpdateWhenIdle && blockers.length > 0) {
    return `Idle auto-restart paused while active: ${blockers.join(", ")}.`
  }
  return state.currentVersion ? `Current version: ${state.currentVersion}` : ""
}

/**
 * What the sidebar button shows. Hidden (null) while there is nothing to say:
 * no update, a quiet background check, or a background check that failed.
 * The person only hears about checking when they asked for it.
 */
export function presentUpdate(
  state: DittoDesktopUpdateSnapshot | null,
  now: number
): DesktopUpdatePresentation | null {
  if (!state) return null
  const fresh =
    state.manual &&
    state.checkedAt !== null &&
    now - state.checkedAt < CHECK_RESULT_MS
  switch (state.kind) {
    case "available":
      return { icon: "available", action: "download", inline: null }
    case "downloading":
      return { icon: "downloading", action: null, inline: null }
    case "ready":
      return { icon: "ready", action: "restart", inline: null }
    case "uncertain":
      return { icon: "warning", action: "restart", inline: null }
    case "checking":
      return state.manual
        ? { icon: "checking", action: null, inline: null }
        : null
    case "error":
      // A download that failed stays until it is retried.
      if (state.failed === "download")
        return { icon: "warning", action: "download", inline: null }
      return fresh
        ? { icon: "warning", action: "check", inline: "error" }
        : null
    case "current":
      return fresh ? { icon: "current", action: null, inline: "current" } : null
    default:
      return null
  }
}

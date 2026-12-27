import { msg } from "@/i18n"
import type { AccessLogEntry } from "@/api/secrets"

/**
 * Display helpers for the vault. Kept separate from the components so the
 * wording of a security control lives in one place — a tier or outcome label
 * that drifts between two screens is how a user ends up misreading what a
 * credential is actually allowed to do.
 */

/** Tier labels. `sealed` is a promise, so it gets said plainly. */
export function tierLabel(tier: string): string {
  switch (tier) {
    case "sealed":
      return msg("Sealed")
    case "standard":
      return msg("Standard")
    default:
      return tier
  }
}

export function tierDescription(tier: string): string {
  switch (tier) {
    case "sealed":
      return msg(
        "Only usable while you're here to unlock it. Ditto's servers can't open it while you're away, and scheduled runs can't use it."
      )
    case "standard":
      return msg(
        "Usable by scheduled runs while you're away. Still encrypted at rest."
      )
    default:
      return ""
  }
}

export function accessModeLabel(mode: string): string {
  switch (mode) {
    case "ask":
      return msg("Ask each session")
    case "session":
      return msg("Once per session")
    case "always":
      return msg("Always allowed")
    default:
      return mode
  }
}

export function accessModeDescription(mode: string): string {
  switch (mode) {
    case "ask":
      return msg(
        "Ditto asks for your passphrase before each new session uses it."
      )
    case "session":
      return msg("One unlock covers the whole session.")
    case "always":
      return msg(
        "Pre-authorized: used without asking, including by scheduled runs. Give this only to credentials you'd hand out freely."
      )
    default:
      return ""
  }
}

/** Human name for an execution surface. */
export function surfaceLabel(surface: string): string {
  switch (surface) {
    case "chat":
      return msg("Chat")
    case "code_mode":
      return msg("Code Mode")
    case "ditto_code":
      return msg("Ditto Code")
    case "deployed_app":
      return msg("Deployed apps")
    case "automation":
      return msg("Automations")
    case "mcp":
      return msg("MCP servers")
    case "browser":
      return msg("Browser")
    case "chat_platform":
      return msg("Chat bots")
    default:
      return surface
  }
}

export function sessionKindLabel(kind: string): string {
  switch (kind) {
    case "browser_site":
      return msg("Website login")
    case "chat_thread":
      return msg("Chat thread")
    case "agent_job":
      return msg("Ditto Code run")
    case "workflow":
      return msg("Workflow")
    case "automation":
      return msg("Automation")
    case "mcp_key":
      return msg("MCP key")
    case "app_deploy":
      return msg("Deployed app")
    default:
      return kind
  }
}

/**
 * Access-log outcomes. The denials carry the most meaning here: a `denied_host`
 * row is the only visible trace of something trying to send a credential
 * somewhere it should not go, so it is worded as an event rather than a status.
 */
export function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case "granted":
      return msg("Used")
    case "denied_no_grant":
      return msg("Blocked: not unlocked")
    case "denied_host":
      return msg("Blocked: destination not allowed")
    case "denied_surface":
      return msg("Blocked: not allowed here")
    case "denied_sealed":
      return msg("Blocked: sealed")
    case "denied_not_found":
      return msg("No such secret")
    case "failed_unlock":
      return msg("Failed unlock attempt")
    case "failed_recovery":
      return msg("Failed recovery attempt")
    case "passphrase_recovered":
      return msg("Passphrase recovered")
    case "recovery_kit_reissued":
      return msg("Recovery kit replaced")
    case "created":
      return msg("Saved")
    case "rotated":
      return msg("Rotated")
    case "renamed":
      return msg("Renamed")
    case "revoked":
      return msg("Deleted")
    default:
      // Provider checks are audited as validation_failed:<reason>; the reason
      // is a fixed vocabulary, never provider text.
      if (outcome.startsWith("validation_failed")) return msg("Check failed")
      return outcome
  }
}

/**
 * The backend logs vault-level events (a failed unlock) against a "*" sentinel
 * for both the secret name and the surface, because no particular secret was
 * involved. Rendered raw, a user sees a row about a secret literally called
 * "*", which reads as corruption rather than as the security event it is.
 */
export const VAULT_LEVEL_SENTINEL = "*"

export function secretNameLabel(name: string): string {
  return name === VAULT_LEVEL_SENTINEL ? msg("Your vault") : name
}

export function surfaceLabelOrVault(surface: string): string {
  return surface === VAULT_LEVEL_SENTINEL
    ? msg("Passphrase entry")
    : surfaceLabel(surface)
}

/** True for outcomes worth drawing the user's eye to. */
export function isNotableOutcome(entry: AccessLogEntry): boolean {
  return (
    entry.outcome === "denied_host" ||
    entry.outcome === "denied_sealed" ||
    entry.outcome === "failed_unlock" ||
    entry.outcome === "failed_recovery" ||
    entry.outcome.startsWith("validation_failed")
  )
}

export function outcomeVariant(
  outcome: string
): "default" | "secondary" | "destructive" | "outline" | "success" {
  switch (outcome) {
    case "granted":
      return "success"
    case "denied_host":
    case "failed_unlock":
    case "failed_recovery":
      return "destructive"
    case "denied_not_found":
    case "passphrase_recovered":
      return "outline"
    default:
      return "secondary"
  }
}

/**
 * "in 3 h" / "expired" for a grant's wall clock.
 *
 * Takes the translate fn rather than calling useT itself: this module is plain
 * TypeScript so it can be unit-tested without mounting a component, and the
 * i18n context is only available inside one.
 */
export function relativeExpiry(
  iso: string,
  t: (key: string, params?: Record<string, string | number>) => string,
  now = Date.now()
): string {
  const ms = new Date(iso).getTime() - now
  if (Number.isNaN(ms)) return ""
  if (ms <= 0) return t(msg("expired"))
  const mins = Math.round(ms / 60_000)
  if (mins < 60) return t(msg("in {{n}} min"), { n: mins })
  const hours = Math.round(mins / 60)
  if (hours < 48) return t(msg("in {{n}} h"), { n: hours })
  return t(msg("in {{n}} d"), { n: Math.round(hours / 24) })
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString()
}

/** Scope "" is the user's default namespace, which needs a name in the UI. */
export function scopeLabel(scope: string): string {
  return scope === "" ? msg("Default") : scope
}

/** Whether the vault accepts this as a project's folder name. */
export const isSecretScope = (scope: string): boolean =>
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(scope)

/**
 * Splits a comma/newline-separated free-text field into a clean list.
 * Used for the host and domain inputs, where users paste from many sources.
 */
export function parseList(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/**
 * The shape of a Discord bot token: three base64url segments. Mirrors the
 * backend's offline check so an obviously wrong paste (a client secret, an
 * application id) fails before it costs a round trip.
 */
const DISCORD_BOT_TOKEN =
  /^[A-Za-z0-9_-]{18,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/

/** Trims what people paste around a token: whitespace and a "Bot " prefix. */
export function normalizeDiscordBotToken(raw: string): string {
  const trimmed = raw.trim()
  return /^bot\s+/i.test(trimmed) ? trimmed.replace(/^bot\s+/i, "") : trimmed
}

export function looksLikeDiscordBotToken(raw: string): boolean {
  return DISCORD_BOT_TOKEN.test(normalizeDiscordBotToken(raw))
}

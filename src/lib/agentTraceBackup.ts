/**
 * Renderer client for Ditto Desktop local coding-agent trace discovery,
 * encrypted local indexing, and zero-knowledge chunked backup (DITTO-3929).
 *
 * Security invariants:
 * - Strictly gated by `desktop_agent_trace_backup` (OFF by default). When
 *   `flagEnabled` is false, every method immediately returns `flag_disabled`
 *   without touching Electron IPC or the network.
 * - Fails closed on non-Desktop web browsers (`unsupported_web`).
 */
import { FLAG_DESKTOP_AGENT_TRACE_BACKUP } from "../api/features"
import type { DittoDesktopAgentTraceBackupResult } from "../types/desktop"

export { FLAG_DESKTOP_AGENT_TRACE_BACKUP }

export type AgentTraceBackupClientErrorCode =
  | "flag_disabled"
  | "unsupported_web"
  | "unavailable"
  | "invalid_input"
  | "untrusted_sender"
  | "shutting_down"
  | "failed"

function validateTrustedDittoOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== "https:") return null
    if (parsed.username || parsed.password) return null
    const host = parsed.hostname.toLowerCase()
    if (host !== "heyditto.ai" && !host.endsWith(".heyditto.ai")) {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

export type AgentTraceBackupClientResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: AgentTraceBackupClientErrorCode }

function getBridge() {
  if (typeof window === "undefined") return null
  return window.dittoDesktop?.agentTraceBackup ?? null
}

function normalizeResult<T>(
  result: DittoDesktopAgentTraceBackupResult<T>
): AgentTraceBackupClientResult<T> {
  if (result.ok && result.value !== undefined) {
    return { ok: true, value: result.value }
  }
  return { ok: false, code: result.code ?? "failed" }
}

export async function getAgentTraceBackupStatus(options: {
  readonly flagEnabled: boolean
}) {
  if (options.flagEnabled !== true) {
    return { ok: false, code: "flag_disabled" } as const
  }
  const bridge = getBridge()
  if (!bridge) {
    return { ok: false, code: "unsupported_web" } as const
  }
  return normalizeResult(await bridge.status({ flagEnabled: true }))
}

export async function discoverAndIndexAgentTraces(options: {
  readonly flagEnabled: boolean
  readonly enabledAdapters?: readonly string[]
}) {
  if (options.flagEnabled !== true) {
    return { ok: false, code: "flag_disabled" } as const
  }
  const bridge = getBridge()
  if (!bridge) {
    return { ok: false, code: "unsupported_web" } as const
  }
  return normalizeResult(
    await bridge.discoverAndIndex({
      flagEnabled: true,
      enabledAdapters: options.enabledAdapters,
    })
  )
}

export async function searchLocalAgentTraces(options: {
  readonly flagEnabled: boolean
  readonly query?: string
  readonly adapterId?: string
  readonly limit?: number
}) {
  if (options.flagEnabled !== true) {
    return { ok: false, code: "flag_disabled" } as const
  }
  const bridge = getBridge()
  if (!bridge) {
    return { ok: false, code: "unsupported_web" } as const
  }
  return normalizeResult(
    await bridge.search({
      flagEnabled: true,
      query: options.query,
      adapterId: options.adapterId,
      limit: options.limit,
    })
  )
}

export async function runEncryptedAgentTraceBackup(options: {
  readonly flagEnabled: boolean
  readonly userId: string
  readonly apiBase: string
  readonly authToken: string
  readonly enabledAdapters?: readonly string[]
  readonly scrubSecretsBeforeBackup?: boolean
}) {
  if (options.flagEnabled !== true) {
    return { ok: false, code: "flag_disabled" } as const
  }
  const bridge = getBridge()
  if (!bridge) {
    return { ok: false, code: "unsupported_web" } as const
  }
  const trustedOrigin = validateTrustedDittoOrigin(options.apiBase)
  if (!trustedOrigin) {
    return { ok: false, code: "invalid_input" } as const
  }
  return normalizeResult(
    await bridge.backupNow({
      flagEnabled: true,
      userId: options.userId,
      apiBase: trustedOrigin,
      authToken: options.authToken,
      enabledAdapters: options.enabledAdapters,
      scrubSecretsBeforeBackup: options.scrubSecretsBeforeBackup === true,
    })
  )
}

export async function wipeLocalAgentTraceBackupState() {
  const bridge = getBridge()
  if (!bridge) {
    return { ok: false, code: "unsupported_web" } as const
  }
  return normalizeResult(await bridge.wipeLocal())
}

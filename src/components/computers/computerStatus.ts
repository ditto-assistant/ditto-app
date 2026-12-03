import type { Computer, ComputerPresence } from "@/api/computers"
import { msg, type TranslateFn } from "@/i18n"

export type PresenceTone = "online" | "warn" | "muted"

export interface ComputerPresenceMeta {
  tone: PresenceTone
  label: string
  detail?: string
  /** True when `detail` is the idle cloud fallback ("Starts on demand") rather than active egress info. */
  isOnDemandFallback?: boolean
}

function formatCloudEgressDetail(
  computer: Computer,
  t: TranslateFn
): string | undefined {
  const egress = computer.cloud?.egress
  if (!egress) return undefined
  if (egress.mode === "desktop") {
    return egress.hostName
      ? t(msg("Via {{host}}"), { host: egress.hostName })
      : t(msg("Via Desktop"))
  }
  if (egress.fallback) {
    return t(msg("Cloud egress"))
  }
  return undefined
}

/**
 * Human-readable status label and semantic tone for a cloud or local computer.
 * Always paired with visible text so state never relies on color alone.
 */
export function computerPresenceMeta(
  computer: Computer,
  t: TranslateFn
): ComputerPresenceMeta {
  const presence: ComputerPresence = computer.presence

  if (computer.kind === "cloud") {
    const egressDetail = formatCloudEgressDetail(computer, t)

    switch (presence) {
      case "running":
        return {
          tone: "online",
          label: t(msg("Running")),
          detail: egressDetail,
        }
      case "recovering":
        return {
          tone: "warn",
          label: t(msg("Recovering")),
          detail: egressDetail,
        }
      case "unavailable":
        return {
          tone: "muted",
          label: t(msg("Unavailable")),
        }
      default:
        return {
          tone: "muted",
          label: t(msg("Ready")),
          detail: egressDetail ?? t(msg("Starts on demand")),
          isOnDemandFallback: !egressDetail,
        }
    }
  }

  switch (presence) {
    case "online":
      return { tone: "online", label: t(msg("Online")) }
    case "idle":
      return { tone: "online", label: t(msg("Idle")) }
    case "asleep":
      return { tone: "muted", label: t(msg("Asleep")) }
    case "locked":
      return { tone: "warn", label: t(msg("Locked")) }
    case "permissions_needed": {
      const perms = computer.capabilities.permissions
      if (perms) {
        if (!perms.screenRecording && !perms.accessibility) {
          return {
            tone: "warn",
            label: t(msg("Screen Recording & Accessibility off")),
          }
        }
        if (!perms.screenRecording) {
          return {
            tone: "warn",
            label: t(msg("Screen Recording off")),
          }
        }
        if (!perms.accessibility) {
          return {
            tone: "warn",
            label: t(msg("Accessibility off")),
          }
        }
      }
      return { tone: "warn", label: t(msg("Permissions needed")) }
    }
    case "disabled":
      return { tone: "muted", label: t(msg("Paused")) }
    default:
      return { tone: "muted", label: t(msg("Offline")) }
  }
}

export function computerSubtitle(
  computer: Computer,
  t: TranslateFn,
  options?: { browserIsOpen?: boolean }
): string {
  const meta = computerPresenceMeta(computer, t)
  const parts: string[] = []

  if (computer.kind === "cloud" && options?.browserIsOpen) {
    parts.push(t(msg("Open in a window")))
    if (meta.tone !== "online") {
      parts.push(meta.label)
    }
    if (meta.detail && !meta.isOnDemandFallback) {
      parts.push(meta.detail)
    }
    return parts.join(" · ")
  }

  parts.push(meta.label)
  if (meta.detail) {
    parts.push(meta.detail)
  } else if (computer.lastActionSummary) {
    parts.push(computer.lastActionSummary)
  }
  return parts.join(" · ")
}

export function shortKeyFingerprint(fingerprint: string | undefined): string {
  if (!fingerprint) return ""
  const clean = fingerprint.replace(/^sha256:/, "")
  if (clean.length <= 16) return fingerprint
  return `${clean.slice(0, 8)}…${clean.slice(-8)}`
}

export function formatComputerTimestamp(
  iso: string | null | undefined
): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

export function keyAlgorithmLabel(
  keyAlg: string | undefined,
  t: TranslateFn
): string {
  switch ((keyAlg ?? "").toLowerCase()) {
    case "secure-enclave-p256":
    case "secure_enclave_p256":
      return t(msg("Secure Enclave (P-256)"))
    case "p256":
    case "ecdsa-p256":
      return t(msg("Keychain (P-256)"))
    case "ed25519":
      return t(msg("Ed25519"))
    default:
      return keyAlg || t(msg("Device key"))
  }
}

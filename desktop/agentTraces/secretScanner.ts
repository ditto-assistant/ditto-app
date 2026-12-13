/**
 * Deterministic local secret scanner & redactor for coding-agent traces
 * (DITTO-3929).
 *
 * Runs strictly on-device before any extracted text enters Ditto Desktop's
 * local search index, and optionally before chunking when the user enables
 * `scrubSecretsBeforeBackup`. Also marks records containing detected secrets
 * with `donationQuarantined: true` for future DITTO-2969 donation pipelines.
 */
import type { SecretCategory, SecretScanResult } from "./types"

interface PatternRule {
  readonly category: SecretCategory
  readonly regex: RegExp
}

const SECRET_RULES: readonly PatternRule[] = [
  {
    category: "private_key_block",
    regex:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  },
  {
    category: "github_token",
    regex: /(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}/g,
  },
  {
    category: "openai_or_anthropic_key",
    regex: /(?:\b|_)sk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{16,}/g,
  },
  {
    category: "ditto_token",
    regex: /(?:\b|_)ditto_(?:mcp|inf|key)_[A-Za-z0-9_-]{16,}/g,
  },
  {
    category: "hippius_key",
    regex: /(?:\b|_)hip_[A-Za-z0-9_-]{16,}/g,
  },
  {
    category: "slack_token",
    regex: /(?:\b|_)xox[abprs]-[A-Za-z0-9-]{10,}/g,
  },
  {
    category: "aws_access_key",
    regex: /(?:\b|_)A(?:KIA|SIA)[0-9A-Z]{16}\b/g,
  },
  {
    category: "stripe_key",
    regex: /(?:\b|_)[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
  },
  {
    category: "google_key",
    regex: /(?:\b|_)AIza[0-9A-Za-z_-]{35}/g,
  },
  {
    category: "google_key",
    regex: /(?:\b|_)ya29\.[0-9A-Za-z_-]{20,}/g,
  },
  {
    category: "gitlab_token",
    regex: /(?:\b|_)glpat-[A-Za-z0-9_-]{20,}/g,
  },
  {
    category: "npm_token",
    regex: /(?:\b|_)npm_[A-Za-z0-9]{36}/g,
  },
  {
    category: "huggingface_token",
    regex: /(?:\b|_)hf_[A-Za-z0-9]{24,}/g,
  },
  {
    category: "sendgrid_key",
    regex: /(?:\b|_)SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  },
  {
    category: "telegram_bot_token",
    regex: /(?:\b|_)\d{8,10}:[A-Za-z0-9_-]{35}/g,
  },
  {
    category: "jwt",
    regex:
      /(?:\b|_)eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
  {
    category: "url_credentials",
    regex: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s/@]+@/gi,
  },
  {
    category: "auth_header",
    regex:
      /\bauthorization["']?\s*[:=]\s*["']?(?:bearer\s+[A-Za-z0-9._~+/=-]{16,}|basic\s+[A-Za-z0-9+/=]{12,}|token\s+[A-Za-z0-9._~+/=-]{16,})["']?/gi,
  },
  {
    category: "auth_header",
    regex: /\bbearer\s+[A-Za-z0-9._~+/=-]{20,}/gi,
  },
  {
    category: "credential_assignment",
    regex:
      /\b[a-z0-9_-]{0,32}(?:api[-_]?key|access[-_]?key|secret[-_]?key|private[-_]?key|access[-_]?token|auth[-_]?token|client[-_]?secret|password|passphrase|passwd)\d*["']?\s*(?:[:=]|:=|=>)\s*(?:"[^"\n]{1,512}"|'[^'\n]{1,512}'|[^\s"'<>]{1,512})/gi,
  },
]

const CREDENTIAL_CONTEXT_RE =
  /(?:^|[\s"'`:=_-])(?:secret|token|key|password|passwd|passphrase|auth|credential|bearer|private|signing|seed)(?:$|[\s"'`:=_-])/i

const HIGH_ENTROPY_CANDIDATE_RE = /\b[A-Za-z0-9_+/=-]{20,128}\b/g
const HEX_ONLY_RE = /^[0-9a-fA-F]+$/
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/
const ALREADY_REDACTED_RE = /\[REDACTED:[A-Z0-9_]+\]/

export function shannonEntropy(input: string): number {
  if (input.length === 0) return 0
  const freq = new Map<string, number>()
  for (let i = 0; i < input.length; i++) {
    const ch = input[i] ?? ""
    freq.set(ch, (freq.get(ch) ?? 0) + 1)
  }
  let entropy = 0
  for (const count of freq.values()) {
    const p = count / input.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

function isHighEntropySecretToken(token: string): boolean {
  if (token.length < 20 || token.length > 128) return false
  if (token.includes("/") && !token.includes("=")) {
    // Avoid flagging POSIX file paths.
    return false
  }
  const hasDigit = /\d/.test(token)
  const hasAlpha = /[A-Za-z]/.test(token)
  if (!hasDigit || !hasAlpha) return false
  const entropy = shannonEntropy(token)
  if (HEX_ONLY_RE.test(token) || BASE58_RE.test(token)) {
    return entropy > 3.0
  }
  return entropy > 4.5
}

export function scanAndRedactSecrets(input: string): SecretScanResult {
  if (!input) {
    return {
      redactedText: input,
      findingCount: 0,
      countsByCategory: {},
      donationQuarantined: false,
    }
  }

  let text = input
  const counts: Partial<Record<SecretCategory, number>> = {}
  let total = 0

  const recordMatch = (category: SecretCategory): string => {
    counts[category] = (counts[category] ?? 0) + 1
    total++
    return `[REDACTED:${category.toUpperCase()}]`
  }

  for (const rule of SECRET_RULES) {
    rule.regex.lastIndex = 0
    text = text.replace(rule.regex, (match) => {
      if (ALREADY_REDACTED_RE.test(match)) return match
      if (rule.category === "credential_assignment") {
        // Require a digit or symbol in the assigned value so prose like
        // "password: expired" is not falsely flagged.
        const sepIdx = Math.max(match.indexOf("="), match.indexOf(":"))
        const rhs = sepIdx >= 0 ? match.slice(sepIdx + 1) : match
        if (!/[0-9!#$%^&*+=/~]/.test(rhs)) return match
      }
      // Preserve a leading underscore separator when a boundary rule matched it.
      if (match.startsWith("_")) {
        return `_${recordMatch(rule.category)}`
      }
      return recordMatch(rule.category)
    })
  }

  // Secondary entropy pass scans line-by-line via indexOf without materializing
  // an unbounded array of all lines for large newline-dense artifacts.
  let out = ""
  let pos = 0
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos)
    const end = nl === -1 ? text.length : nl
    const line = text.slice(pos, end)
    if (CREDENTIAL_CONTEXT_RE.test(line)) {
      HIGH_ENTROPY_CANDIDATE_RE.lastIndex = 0
      out += line.replace(HIGH_ENTROPY_CANDIDATE_RE, (candidate) => {
        if (candidate.startsWith("REDACTED")) return candidate
        if (!isHighEntropySecretToken(candidate)) return candidate
        return recordMatch("high_entropy_secret")
      })
    } else {
      out += line
    }
    if (nl === -1) break
    out += "\n"
    pos = nl + 1
  }

  return {
    redactedText: out,
    findingCount: total,
    countsByCategory: counts,
    donationQuarantined: total > 0,
  }
}

/**
 * Incrementally scans a large text artifact in bounded line-aligned windows
 * (preserving multi-line PEM private key blocks across window boundaries) so
 * giant newline-dense files do not allocate unbounded line arrays or run
 * regexes over hundreds of megabytes in one shot.
 */
export function scanAndRedactSecretsIncremental(
  input: string,
  windowChars = 256 * 1024
): SecretScanResult {
  if (!input || input.length <= windowChars) {
    return scanAndRedactSecrets(input)
  }
  const effectiveWindow = Math.max(4096, windowChars)
  const parts: string[] = []
  const counts: Partial<Record<SecretCategory, number>> = {}
  let total = 0
  let pos = 0

  while (pos < input.length) {
    let end = Math.min(input.length, pos + effectiveWindow)
    if (end < input.length) {
      // Search ONLY the current window for private-key PEM headers so scanning
      // stays linear and non-key PEM blocks (like CERTIFICATE) cannot bypass
      // the window bound.
      const windowSlice = input.slice(pos, end)
      const localPemIdx = windowSlice.lastIndexOf("-----BEGIN ")
      const pemStart = localPemIdx >= 0 ? pos + localPemIdx : -1
      const pemHeaderEnd = pemStart >= 0 ? input.indexOf("\n", pemStart) : -1
      const pemHeader =
        pemStart >= 0
          ? input.slice(
              pemStart,
              pemHeaderEnd === -1 ? input.length : pemHeaderEnd
            )
          : ""
      const isPrivateKey =
        /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/.test(pemHeader)
      const pemEnd = isPrivateKey ? input.indexOf("-----END ", pemStart) : -1
      if (isPrivateKey && (pemEnd === -1 || pemEnd > end)) {
        const afterEnd =
          pemEnd >= 0 ? input.indexOf("\n", pemEnd) : input.length
        end = afterEnd >= 0 ? afterEnd + 1 : input.length
      } else {
        // Always extend to the end of the current line (or EOF) so a secret
        // inside an oversized line is never split across two scan windows.
        const nextNl = input.indexOf("\n", end)
        end = nextNl !== -1 ? nextNl + 1 : input.length
      }
    }
    const chunk = input.slice(pos, end)
    const res = scanAndRedactSecrets(chunk)
    parts.push(res.redactedText)
    total += res.findingCount
    for (const [cat, cnt] of Object.entries(res.countsByCategory)) {
      const key = cat as SecretCategory
      counts[key] = (counts[key] ?? 0) + (cnt ?? 0)
    }
    pos = end
  }

  return {
    redactedText: parts.join(""),
    findingCount: total,
    countsByCategory: counts,
    donationQuarantined: total > 0,
  }
}

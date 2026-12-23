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
      /\b[a-z0-9_-]{0,32}(?:api[-_]?key|access[-_]?key|secret[-_]?key|private[-_]?key|access[-_]?token|auth[-_]?token|client[-_]?secret|password|passphrase|passwd)\d*["']?\s*(?::=|=>|[:=])\s*(?:"[^"\n]+"|'[^'\n]+'|[^\s"'<>]+)/gi,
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
      if (rule.category === "credential_assignment") {
        // Require a digit or symbol in the assigned value after the FIRST
        // assignment operator (treating multi-char operators like ":=" and "=>"
        // as a single separator) so ordinary prose/code like "password: expired"
        // or 'password := "hello"' is not falsely flagged, while values
        // containing inner "=" or ":" still inspect the full value.
        const sepMatch = /(?::=|=>|[:=])/.exec(match)
        const rhs = sepMatch
          ? match.slice(sepMatch.index + sepMatch[0].length)
          : match
        if (ALREADY_REDACTED_RE.test(match)) {
          // Skip pure already-redacted values like `token=[REDACTED:GITHUB_TOKEN]`,
          // but still redact if unredacted secret text surrounds an inner redaction
          // (e.g. a quoted credential containing a redacted PEM block).
          const remaining = rhs
            .replace(/\[REDACTED:[A-Z0-9_]+\]/g, "")
            .replace(/["'\s]/g, "")
          if (remaining.length === 0) return match
        } else if (!/[0-9!#$%^&*+=/~]/.test(rhs)) {
          return match
        }
      } else if (ALREADY_REDACTED_RE.test(match)) {
        return match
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

const MAX_PEM_WINDOW_EXTENSION = 32 * 1024
const MAX_LINE_SNAP_EXTENSION = 8 * 1024
const MAX_CREDENTIAL_EXTENSION = 4 * 1024
const PEM_CONTINUATION_OVERLAP = 96
const BOUNDARY_CHECK_RADIUS = 2048

const PRIVATE_KEY_BEGIN_RE = /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/
const PRIVATE_KEY_END_RE = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/
const CREDENTIAL_ASSIGN_PREFIX_RE =
  /\b[a-z0-9_-]{0,32}(?:api[-_]?key|access[-_]?key|secret[-_]?key|private[-_]?key|access[-_]?token|auth[-_]?token|client[-_]?secret|password|passphrase|passwd)\d*["']?\s*(?::=|=>|[:=])\s*/gi

interface SplitCredentialMatch {
  readonly start: number
  readonly quote: '"' | "'" | null
}

/**
 * Checks whether a credential assignment starting inside [pos, cut) is still
 * open at `cut` (either an unclosed quoted value or an unquoted value whose
 * characters continue across `cut`).
 */
function findSplitCredentialAssignment(
  input: string,
  pos: number,
  cut: number
): SplitCredentialMatch | null {
  const slice = input.slice(pos, cut)
  if (!CREDENTIAL_CONTEXT_RE.test(slice)) return null

  CREDENTIAL_ASSIGN_PREFIX_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CREDENTIAL_ASSIGN_PREFIX_RE.exec(slice)) !== null) {
    const absStart = pos + match.index
    const absValStart = absStart + match[0].length
    if (absValStart >= cut) {
      // Assignment operator sits right at the boundary; value begins in next window.
      return { start: absStart, quote: null }
    }
    const firstChar = input[absValStart]
    if (firstChar === '"' || firstChar === "'") {
      const nl = input.indexOf("\n", absValStart + 1)
      const close = input.indexOf(firstChar, absValStart + 1)
      const terminatedBeforeCut =
        (nl !== -1 && nl < cut) || (close !== -1 && close < cut)
      if (!terminatedBeforeCut) {
        return { start: absStart, quote: firstChar }
      }
      // Advance regex past the closed quoted value.
      if (close !== -1 && close < cut) {
        CREDENTIAL_ASSIGN_PREFIX_RE.lastIndex = close - pos + 1
      }
    } else {
      // Unquoted value continues until whitespace, quote, or angle bracket.
      let idx = absValStart
      while (idx < cut && !/[\s"'<>]/.test(input[idx] ?? "")) {
        idx++
      }
      if (
        idx === cut &&
        cut < input.length &&
        !/[\s"'<>]/.test(input[cut] ?? "")
      ) {
        return { start: absStart, quote: null }
      }
      if (idx > absValStart) {
        CREDENTIAL_ASSIGN_PREFIX_RE.lastIndex = idx - pos
      }
    }
  }
  return null
}

/**
 * Finds the earliest start index > pos of any non-PEM secret or high-entropy
 * token that straddles `cut` within a bounded radius around `cut`.
 */
function findStraddlingSecretStart(
  input: string,
  pos: number,
  cut: number
): number {
  const bandStart = Math.max(pos, cut - BOUNDARY_CHECK_RADIUS)
  const bandEnd = Math.min(input.length, cut + BOUNDARY_CHECK_RADIUS)
  const band = input.slice(bandStart, bandEnd)
  let earliest = -1

  for (const rule of SECRET_RULES) {
    if (rule.category === "private_key_block") continue
    rule.regex.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = rule.regex.exec(band)) !== null) {
      const absStart = bandStart + m.index
      const absEnd = absStart + m[0].length
      if (absStart < cut && absEnd > cut) {
        if (earliest === -1 || absStart < earliest) {
          earliest = absStart
        }
        break
      }
      if (absStart >= cut) break
    }
  }

  HIGH_ENTROPY_CANDIDATE_RE.lastIndex = 0
  let hm: RegExpExecArray | null
  while ((hm = HIGH_ENTROPY_CANDIDATE_RE.exec(band)) !== null) {
    const absStart = bandStart + hm.index
    const absEnd = absStart + hm[0].length
    if (absStart < cut && absEnd > cut) {
      if (earliest === -1 || absStart < earliest) {
        earliest = absStart
      }
      break
    }
    if (absStart >= cut) break
  }

  // Also avoid splitting a "-----BEGIN " PEM header across a window boundary.
  const pemBandStart = Math.max(pos, cut - 96)
  const pemBandEnd = Math.min(input.length, cut + 96)
  const pemIdx = input.slice(pemBandStart, pemBandEnd).indexOf("-----BEGIN ")
  if (pemIdx >= 0) {
    const absPem = pemBandStart + pemIdx
    if (absPem < cut && absPem + 64 > cut) {
      if (earliest === -1 || absPem < earliest) {
        earliest = absPem
      }
    }
  }

  return earliest
}

function hasUnclosedPrivateKeyPem(chunk: string): boolean {
  const lastBeginIdx = chunk.lastIndexOf("-----BEGIN ")
  if (lastBeginIdx < 0) return false
  const headerEnd = chunk.indexOf("\n", lastBeginIdx)
  const header = chunk.slice(
    lastBeginIdx,
    headerEnd === -1
      ? Math.min(chunk.length, lastBeginIdx + 128)
      : Math.min(headerEnd, lastBeginIdx + 128)
  )
  return (
    PRIVATE_KEY_BEGIN_RE.test(header) &&
    !PRIVATE_KEY_END_RE.test(chunk.slice(lastBeginIdx))
  )
}

function findSafeWindowCut(
  input: string,
  pos: number,
  targetEnd: number
): number {
  // 1. Prefer cutting right after a newline within MAX_LINE_SNAP_EXTENSION,
  //    unless a PEM header starts inside the snap extension (stop before it so
  //    the next window handles the PEM block cleanly).
  const nextNl = input.indexOf("\n", targetEnd)
  if (nextNl !== -1 && nextNl - targetEnd <= MAX_LINE_SNAP_EXTENSION) {
    const snappedEnd = nextNl + 1
    const nextPem = input.indexOf("-----BEGIN ", targetEnd)
    if (nextPem !== -1 && nextPem < snappedEnd) {
      return targetEnd
    }
    return snappedEnd
  }

  // 2. For oversized single lines, start from a whitespace boundary within
  //    4 KiB if available (falling back to targetEnd), then back up past any
  //    secret or credential assignment that would be split by the cut.
  let cut = targetEnd
  const searchFloor = Math.max(pos + 1, targetEnd - 4096)
  for (let i = targetEnd - 1; i >= searchFloor; i--) {
    const code = input.charCodeAt(i)
    if (code === 0x20 || code === 0x09) {
      cut = i + 1
      break
    }
  }

  // Iteratively back up if `cut` splits a credential assignment or any
  // recognized secret token (bounded to 4 adjustments to stay O(window)).
  for (let attempt = 0; attempt < 4; attempt++) {
    let adjusted = cut
    const splitCred = findSplitCredentialAssignment(input, pos, adjusted)
    if (splitCred && splitCred.start > pos && splitCred.start < adjusted) {
      adjusted = splitCred.start
    }
    const straddleStart = findStraddlingSecretStart(input, pos, adjusted)
    if (straddleStart > pos && straddleStart < adjusted) {
      adjusted = straddleStart
    }
    if (adjusted === cut) break
    cut = adjusted
  }

  return cut
}

/**
 * Incrementally scans a large text artifact in bounded windows (preserving
 * multi-line private-key PEM blocks and secrets near boundaries) so giant
 * newline-dense or single-line artifacts never allocate unbounded line arrays
 * or bypass the window size bound.
 */
export function scanAndRedactSecretsIncremental(
  input: string,
  windowChars = 256 * 1024,
  onWindow?: (windowLength: number) => void
): SecretScanResult {
  if (!input || input.length <= windowChars) {
    onWindow?.(input.length)
    return scanAndRedactSecrets(input)
  }
  const effectiveWindow = Math.max(4096, windowChars)
  const parts: string[] = []
  const counts: Partial<Record<SecretCategory, number>> = {}
  let total = 0
  let pos = 0
  let inPrivateKeyPem = false
  let pendingCredentialClose: '"' | "'" | "unquoted" | null = null

  while (pos < input.length) {
    // Handle continuation windows of a private-key PEM block whose END marker
    // lies beyond MAX_PEM_WINDOW_EXTENSION (or is missing through EOF).
    if (inPrivateKeyPem) {
      const scanEnd = Math.min(input.length, pos + effectiveWindow)
      const slice = input.slice(pos, scanEnd)
      const endMatch = PRIVATE_KEY_END_RE.exec(slice)
      if (endMatch) {
        let absAfterEnd = pos + endMatch.index + endMatch[0].length
        if (input[absAfterEnd] === "\r") absAfterEnd++
        if (input[absAfterEnd] === "\n") absAfterEnd++
        onWindow?.(absAfterEnd - pos)
        pos = absAfterEnd
        inPrivateKeyPem = false
        continue
      }
      if (scanEnd >= input.length) {
        // Unclosed private-key block through EOF: discard remaining body.
        onWindow?.(input.length - pos)
        pos = input.length
        inPrivateKeyPem = false
        break
      }
      // Keep a small tail overlap so a split "-----END ...-----" marker is
      // detected in the next window while discarding the already-redacted body.
      const advanceTo = Math.max(pos + 1, scanEnd - PEM_CONTINUATION_OVERLAP)
      onWindow?.(advanceTo - pos)
      pos = advanceTo
      continue
    }

    // Handle continuation windows of an oversized credential assignment (>1
    // window wide) so trailing secret bytes are never emitted unredacted.
    if (pendingCredentialClose !== null) {
      const scanEnd = Math.min(input.length, pos + effectiveWindow)
      let closeIdx = -1
      if (pendingCredentialClose === "unquoted") {
        for (let i = pos; i < scanEnd; i++) {
          if (/[\s"'<>]/.test(input[i] ?? "")) {
            closeIdx = i
            break
          }
        }
      } else {
        const qIdx = input.indexOf(pendingCredentialClose, pos)
        const nlIdx = input.indexOf("\n", pos)
        if (qIdx !== -1 && qIdx < scanEnd && (nlIdx === -1 || qIdx < nlIdx)) {
          closeIdx = qIdx + 1
        } else if (nlIdx !== -1 && nlIdx < scanEnd) {
          closeIdx = nlIdx
        }
      }
      if (closeIdx !== -1) {
        onWindow?.(closeIdx - pos)
        pos = closeIdx
        pendingCredentialClose = null
        continue
      }
      onWindow?.(scanEnd - pos)
      pos = scanEnd
      continue
    }

    let end = Math.min(input.length, pos + effectiveWindow)
    let entersCredentialContinuation: '"' | "'" | "unquoted" | null = null

    if (end < input.length) {
      // Search ONLY the current window for private-key PEM headers so scanning
      // stays linear and non-key PEM blocks (like CERTIFICATE) or unclosed
      // headers cannot bypass the window bound.
      const windowSlice = input.slice(pos, end)
      const localPemIdx = windowSlice.lastIndexOf("-----BEGIN ")
      const pemStart = localPemIdx >= 0 ? pos + localPemIdx : -1
      const pemHeaderEnd = pemStart >= 0 ? input.indexOf("\n", pemStart) : -1
      const pemHeader =
        pemStart >= 0
          ? input.slice(
              pemStart,
              pemHeaderEnd === -1
                ? Math.min(input.length, pemStart + 128)
                : Math.min(pemHeaderEnd, pemStart + 128)
            )
          : ""
      const isPrivateKey = PRIVATE_KEY_BEGIN_RE.test(pemHeader)
      const pemAlreadyClosed =
        isPrivateKey && PRIVATE_KEY_END_RE.test(input.slice(pemStart, end))

      if (isPrivateKey && !pemAlreadyClosed) {
        const pemSearchEnd = Math.min(
          input.length,
          end + MAX_PEM_WINDOW_EXTENSION
        )
        const pemTail = input.slice(pemStart, pemSearchEnd)
        const endMatch = PRIVATE_KEY_END_RE.exec(pemTail)
        if (endMatch) {
          const absEndMarkerEnd = pemStart + endMatch.index + endMatch[0].length
          const afterEnd = input.indexOf("\n", absEndMarkerEnd)
          end =
            afterEnd >= 0 && afterEnd - end <= MAX_PEM_WINDOW_EXTENSION
              ? afterEnd + 1
              : absEndMarkerEnd
        }
        // Otherwise keep `end` bounded; `hasUnclosedPrivateKeyPem(chunk)` below
        // enables PEM continuation redaction for subsequent windows.
      } else {
        end = findSafeWindowCut(input, pos, end)
      }

      // Guard BOTH branches so neither PEM extension nor newline/delimiter cuts
      // can leave a credential assignment split across `end`.
      const splitCred = findSplitCredentialAssignment(input, pos, end)
      if (splitCred) {
        if (splitCred.start > pos) {
          end = splitCred.start
        } else {
          const extLimit = Math.min(
            input.length,
            end + MAX_CREDENTIAL_EXTENSION
          )
          let extendedEnd = -1
          if (splitCred.quote) {
            const qIdx = input.indexOf(splitCred.quote, end)
            const nlIdx = input.indexOf("\n", end)
            if (
              qIdx !== -1 &&
              qIdx < extLimit &&
              (nlIdx === -1 || qIdx < nlIdx)
            ) {
              extendedEnd = qIdx + 1
            } else if (nlIdx !== -1 && nlIdx < extLimit) {
              extendedEnd = nlIdx + 1
            }
          } else {
            for (let i = end; i < extLimit; i++) {
              if (/[\s"'<>]/.test(input[i] ?? "")) {
                extendedEnd = i
                break
              }
            }
          }
          if (extendedEnd !== -1) {
            end = extendedEnd
          } else {
            entersCredentialContinuation = splitCred.quote ?? "unquoted"
          }
        }
      }
    }

    if (entersCredentialContinuation !== null) {
      // Single credential assignment exceeds window + extension: redact the
      // entire first window and discard continuation bytes in later windows.
      const rawChunk = input.slice(pos, end)
      onWindow?.(rawChunk.length)
      parts.push("[REDACTED:CREDENTIAL_ASSIGNMENT]")
      counts.credential_assignment = (counts.credential_assignment ?? 0) + 1
      total++
      pos = end
      pendingCredentialClose = entersCredentialContinuation
      if (hasUnclosedPrivateKeyPem(rawChunk)) {
        inPrivateKeyPem = true
      }
      continue
    }

    const chunk = input.slice(pos, end)
    onWindow?.(chunk.length)
    const res = scanAndRedactSecrets(chunk)
    parts.push(res.redactedText)
    total += res.findingCount
    for (const [cat, cnt] of Object.entries(res.countsByCategory)) {
      const key = cat as SecretCategory
      counts[key] = (counts[key] ?? 0) + (cnt ?? 0)
    }
    pos = end
    if (pos < input.length && hasUnclosedPrivateKeyPem(chunk)) {
      inPrivateKeyPem = true
    }
  }

  return {
    redactedText: parts.join(""),
    findingCount: total,
    countsByCategory: counts,
    donationQuarantined: total > 0,
  }
}

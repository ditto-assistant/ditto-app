/**
 * Live approval card helpers (backend voice_delegation + DITTO-3497 verbal
 * approval contract).
 *
 * Kept outside LiveModeContext so components can import them while tests mock
 * the context module.
 */

/**
 * True when the server marked the card as a voice-delegated action
 * (`delegated: true` on the server's top-level `user_approval_request` frame).
 * Never read from model-controlled tool arguments.
 */
export function isDelegatedApproval(approval: {
  delegated?: boolean
}): boolean {
  return approval.delegated === true
}

/**
 * True when the card may be approved verbally once the app has read back its
 * exact action and target and the user explicitly says "approve". Only the
 * server sets the two labels: on delegated cards, and on feedback reports to
 * the Ditto team.
 */
export function canApproveByVoice(approval: {
  tapOnly?: boolean
  approvalAction?: string
  approvalTarget?: string
}): boolean {
  return (
    approval.tapOnly !== true &&
    !!approval.approvalAction?.trim() &&
    !!approval.approvalTarget?.trim()
  )
}

const READ_BACK_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "on",
  "in",
  "for",
  "via",
  "with",
  "and",
  "or",
  "is",
  "at",
  "by",
])

function readBackTokens(text: string): string[] {
  const normalized = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase()
  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "word" })
      : null
  const segments = segmenter
    ? Array.from(segmenter.segment(normalized), ({ segment, isWordLike }) =>
        isWordLike ? segment : ""
      )
    : normalized
        .replace(
          /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/gu,
          " $1 "
        )
        .split(/[^\p{L}\p{N}]+/u)
  return segments
    .flatMap((segment) => segment.split(/[^\p{L}\p{N}]+/u))
    .filter(
      (tok) =>
        tok.length > 0 &&
        !READ_BACK_STOP_WORDS.has(tok) &&
        (tok.length >= 2 || /^\d+$/.test(tok) || !/^[a-z0-9]+$/.test(tok))
    )
}

function containsTokenSequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let matched = true
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false
        break
      }
    }
    if (matched) return true
  }
  return false
}

/**
 * Verifies that assistant speech read back both the server-derived action and
 * target as coherent contiguous phrases (ignoring minor stop words and
 * punctuation). Mirrors backend `readBackVerifiedForCard`.
 */
export function matchesApprovalReadBack(
  spokenText: string,
  action?: string,
  target?: string
): boolean {
  if (!action?.trim() || !target?.trim() || !spokenText.trim()) return false
  const actionTokens = readBackTokens(action)
  const targetTokens = readBackTokens(target)
  if (actionTokens.length === 0 || targetTokens.length === 0) return false
  const spoken = readBackTokens(spokenText)
  return (
    containsTokenSequence(spoken, actionTokens) &&
    containsTokenSequence(spoken, targetTokens)
  )
}

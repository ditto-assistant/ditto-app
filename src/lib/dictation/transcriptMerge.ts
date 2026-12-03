export interface DictationTranscriptState {
  /** Existing composer text captured when dictation began. */
  baseText: string
  /** Finalized segments committed by the transcription server, in order. */
  committedSegments: readonly string[]
  /** Current interim (partial) transcript that may still be revised. */
  partialText: string
}

export interface RenderedDictationTranscript {
  /** Base text plus all committed (final) segments. */
  stableText: string
  /** Current uncommitted interim segment, trimmed. */
  interimText: string
  /** Full live composer text: baseText + committed + partial. */
  fullText: string
  /** Dictated text alone (committed + partial, without baseText). */
  dictatedText: string
  /** Whether any dictated text (committed or partial) has been received. */
  hasDictatedText: boolean
}

const NO_SPACE_BEFORE_RE = /^([.,!?;:)\]}%]|['’](?:s|t|re|ve|ll|d|m)\b)/i
const NO_SPACE_AFTER_RE = /([\s([{“‘"/-])$/

/**
 * Joins two transcript fragments with natural spacing while preserving
 * existing trailing whitespace/newlines and avoiding spaces before punctuation.
 */
export function joinTranscriptSegment(left: string, right: string): string {
  const next = right.trim()
  if (!next) return left
  if (!left) return next
  if (NO_SPACE_AFTER_RE.test(left) && !/[\p{L}\p{N}_]"$/u.test(left))
    return `${left}${next}`
  if (NO_SPACE_BEFORE_RE.test(next)) return `${left}${next}`
  return `${left} ${next}`
}

export function createDictationTranscript(
  baseText = ""
): DictationTranscriptState {
  return {
    baseText,
    committedSegments: [],
    partialText: "",
  }
}

export function applyPartialTranscript(
  state: DictationTranscriptState,
  partial: string
): DictationTranscriptState {
  const normalized = partial.trim()
  if (normalized === state.partialText) return state
  return {
    ...state,
    partialText: normalized,
  }
}

export function applyCommittedTranscript(
  state: DictationTranscriptState,
  committed: string
): DictationTranscriptState {
  const normalized = committed.trim()
  if (!normalized) {
    if (!state.partialText) return state
    return {
      ...state,
      partialText: "",
    }
  }
  return {
    ...state,
    committedSegments: [...state.committedSegments, normalized],
    partialText: "",
  }
}

export function clearPartialTranscript(
  state: DictationTranscriptState
): DictationTranscriptState {
  if (!state.partialText) return state
  return {
    ...state,
    partialText: "",
  }
}

/**
 * Promotes any remaining partial transcript into a committed segment when a
 * session stops or closes before a final committed_transcript arrives.
 */
export function finalizeDictationTranscript(state: DictationTranscriptState): {
  state: DictationTranscriptState
  text: string
} {
  const nextState = state.partialText
    ? applyCommittedTranscript(state, state.partialText)
    : state
  const rendered = renderDictationTranscript(nextState)
  return {
    state: nextState,
    text: rendered.fullText,
  }
}

export function renderDictationTranscript(
  state: DictationTranscriptState
): RenderedDictationTranscript {
  let dictatedCommitted = ""
  for (const segment of state.committedSegments) {
    dictatedCommitted = joinTranscriptSegment(dictatedCommitted, segment)
  }

  const stableText = joinTranscriptSegment(state.baseText, dictatedCommitted)
  const interimText = state.partialText
  const dictatedText = joinTranscriptSegment(dictatedCommitted, interimText)
  const fullText = joinTranscriptSegment(stableText, interimText)

  return {
    stableText,
    interimText,
    fullText,
    dictatedText,
    hasDictatedText: dictatedText.length > 0,
  }
}

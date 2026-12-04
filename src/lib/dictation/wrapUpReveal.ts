const MAX_WRAP_UP_STEPS = 12
const MIN_STEP_INTERVAL_MS = 28
const MAX_STEP_INTERVAL_MS = 55
const TARGET_WRAP_UP_DURATION_MS = 360

/**
 * Finds the longest shared prefix between `displayed` and `finalText` that
 * ends on a clean whitespace boundary (or covers the full `displayed` string
 * when `finalText` extends it directly).
 */
function findSharedWordPrefixLength(
  displayed: string,
  finalText: string
): number {
  const maxLen = Math.min(displayed.length, finalText.length)
  let common = 0
  while (common < maxLen && displayed[common] === finalText[common]) {
    common += 1
  }

  if (common === displayed.length) {
    return common
  }

  // Back up to the last whitespace boundary so we never slice mid-word.
  let boundary = common
  while (boundary > 0 && !/\s/.test(finalText[boundary - 1]!)) {
    boundary -= 1
  }
  return boundary
}

/**
 * Splits the trailing revision of `finalText` beyond `displayedText` into
 * bounded word-by-word steps for a subtle post-Stop streaming wrap-up reveal.
 * Returns `[]` when the composer already matches `finalText`.
 */
export function buildDictationWrapUpSteps(
  displayedText: string,
  finalText: string
): string[] {
  if (displayedText === finalText) return []
  if (!finalText) return [""]

  const prefixLen = findSharedWordPrefixLength(displayedText, finalText)
  const prefix = finalText.slice(0, prefixLen)
  const suffix = finalText.slice(prefixLen)
  if (!suffix) return [finalText]

  const tokens = suffix.match(/\s*\S+/g)
  if (!tokens || tokens.length <= 1) {
    return [finalText]
  }

  const chunkSize = Math.max(1, Math.ceil(tokens.length / MAX_WRAP_UP_STEPS))
  const steps: string[] = []
  let acc = prefix

  for (let i = 0; i < tokens.length; i += chunkSize) {
    for (let j = i; j < Math.min(tokens.length, i + chunkSize); j += 1) {
      acc += tokens[j]!
    }
    steps.push(acc)
  }

  if (steps[steps.length - 1] !== finalText) {
    steps[steps.length - 1] = finalText
  }

  return steps
}

export function computeWrapUpStepIntervalMs(stepCount: number): number {
  if (stepCount <= 1) return 0
  return Math.max(
    MIN_STEP_INTERVAL_MS,
    Math.min(
      MAX_STEP_INTERVAL_MS,
      Math.round(TARGET_WRAP_UP_DURATION_MS / stepCount)
    )
  )
}

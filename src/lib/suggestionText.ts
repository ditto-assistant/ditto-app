import { createSignal } from "solid-js"

/**
 * The comparable form of a suggested or sent message: case, Unicode width,
 * zero-width characters, runs of whitespace and wrapping quotes/terminal
 * punctuation do not make two suggestions different. "Run the tests." and
 * "run the tests" are the same suggestion to a reader.
 */
export function suggestionTextKey(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[​-‍⁠﻿]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[\s"'`“”‘’«»]+/, "")
    .replace(/[\s"'`“”‘’«».!?。！？…]+$/, "")
}

/** Distinct suggestions in first-seen order; blanks are dropped. */
export function distinctSuggestions(texts: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of texts) {
    const text = raw.trim()
    const key = suggestionTextKey(text)
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(text)
  }
  return result
}

// Follow-up buttons currently mounted in the feed. The composer's own
// follow-up ghost text must not repeat one of them: the reader would see the
// same suggestion twice, once as a button and once in the composer.
const [visibleFollowUps, setVisibleFollowUps] = createSignal<
  ReadonlyMap<symbol, readonly string[]>
>(new Map())

/** Register a card's follow-up texts while it is on screen; returns the unregister. */
export function registerVisibleFollowUps(texts: readonly string[]): () => void {
  const keys = distinctSuggestions(texts).map(suggestionTextKey)
  if (keys.length === 0) return () => {}
  const token = Symbol("follow-ups")
  setVisibleFollowUps((current) => new Map(current).set(token, keys))
  return () =>
    setVisibleFollowUps((current) => {
      if (!current.has(token)) return current
      const next = new Map(current)
      next.delete(token)
      return next
    })
}

/** Whether a follow-up with this text is already shown as a card button. */
export function isVisibleFollowUp(text: string): boolean {
  const key = suggestionTextKey(text)
  if (!key) return false
  for (const keys of visibleFollowUps().values()) {
    if (keys.includes(key)) return true
  }
  return false
}

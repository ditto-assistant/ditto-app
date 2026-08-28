import { createSignal } from "solid-js"

/**
 * Which chat turns were born from a Gen UI card.
 *
 * A card submit becomes an ordinary user message, and once the pair lands
 * there is nothing on it saying "this came from a card" — the bubble reads
 * like the user typed it. This store remembers the link for the live session
 * so the bubble can wear a chip pointing back at its card. It is in-memory
 * on purpose: durable provenance needs the backend to echo it on the pair
 * (tracked as a gen_ui-flagged backend follow-up), at which point the bubble
 * falls back to that.
 */
export type GenUIProvenance = {
  uiId: string
  cardTitle: string
  actionLabel: string
}

const [entries, setEntries] = createSignal<
  ReadonlyMap<string, GenUIProvenance>
>(new Map())

/** Record a card submit under every id the turn may resurface as. */
export function recordGenUIProvenance(
  pairIds: readonly (string | undefined)[],
  provenance: GenUIProvenance
): void {
  const ids = pairIds.filter((id): id is string => !!id)
  if (ids.length === 0) return
  setEntries((current) => {
    const next = new Map(current)
    for (const id of ids) next.set(id, provenance)
    return next
  })
}

export function genUIProvenanceFor(
  pairId: string
): GenUIProvenance | undefined {
  return entries().get(pairId)
}

/** Test-only reset so suites do not leak provenance into each other. */
export function clearGenUIProvenance(): void {
  setEntries(new Map())
}

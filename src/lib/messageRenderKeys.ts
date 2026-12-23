// A sent turn first renders under a temporary `pending-*` id and is renamed to
// its saved pair id once the reply is stored (swapPendingPairId). Keying the
// feed row by the saved id would dispose and rebuild the whole turn the moment
// it finishes: every message part, markdown block and menu, plus focus and
// selection inside it. The row keeps the id it was first drawn with instead.

const LIMIT = 500
const firstIdBySavedId = new Map<string, string>()
type RenderKeyListener = (savedId: string, firstId: string) => void
const listeners = new Set<RenderKeyListener>()

/**
 * Be told whenever a row is renamed: `savedId` is the row's new id and
 * `firstId` the id it had just before. Listeners must be idempotent — a cache
 * updater that renames may run more than once.
 */
export function onMessageRenderKeyLinked(
  listener: RenderKeyListener
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Record that `savedId` is the row first drawn as `firstId`. */
export function rememberMessageRenderKey(savedId: string, firstId: string) {
  if (!savedId || !firstId || savedId === firstId) return
  for (const listener of listeners) listener(savedId, firstId)
  firstIdBySavedId.set(savedId, firstIdBySavedId.get(firstId) ?? firstId)
  if (firstIdBySavedId.size > LIMIT) {
    const oldest = firstIdBySavedId.keys().next().value
    if (oldest !== undefined) firstIdBySavedId.delete(oldest)
  }
}

/** The id a message's row is keyed by: the one it was first drawn with. */
export function messageRenderKey(id: string): string {
  return firstIdBySavedId.get(id) ?? id
}

/**
 * Every other id the row `id` has had, in either direction: the id it was
 * first drawn with and every id it was renamed to since.
 */
export function messageRenderAliases(id: string): string[] {
  // Transitive closure over the stored links, so a chain recorded out of
  // order (pair → remote before remote → pending) still connects.
  const aliases = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const [savedId, firstId] of firstIdBySavedId) {
      const hasSaved = aliases.has(savedId)
      const hasFirst = aliases.has(firstId)
      if (hasSaved === hasFirst) continue
      aliases.add(hasSaved ? firstId : savedId)
      grew = true
    }
  }
  aliases.delete(id)
  return [...aliases]
}

export function resetMessageRenderKeys() {
  firstIdBySavedId.clear()
}

// A sent turn first renders under a temporary `pending-*` id and is renamed to
// its saved pair id once the reply is stored (swapPendingPairId). Keying the
// feed row by the saved id would dispose and rebuild the whole turn the moment
// it finishes: every message part, markdown block and menu, plus focus and
// selection inside it. The row keeps the id it was first drawn with instead.

const LIMIT = 500
const firstIdBySavedId = new Map<string, string>()

/** Record that `savedId` is the row first drawn as `firstId`. */
export function rememberMessageRenderKey(savedId: string, firstId: string) {
  if (!savedId || !firstId || savedId === firstId) return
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

export function resetMessageRenderKeys() {
  firstIdBySavedId.clear()
}

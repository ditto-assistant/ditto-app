import { createSignal } from "solid-js"

/**
 * Bridge between the chat composer and the Search surface.
 *
 * Search has one input, not two. The surface used to carry its own field above
 * the results while the composer sat below it doing something else entirely —
 * two boxes on one screen, neither obviously the one to type in. The composer
 * is the input now, so it needs a way to hand its text and its submit to a
 * surface that renders somewhere else in the tree.
 *
 * A module-level signal rather than context: the composer lives in ChatFeed's
 * chrome and the surface inside its Switch, so there is no shared provider to
 * hang this on without restructuring both.
 */
const [searchAskRequest, setSearchAskRequest] = createSignal(0)

/** Bumped when the composer submits on the Search surface. */
export const v2SearchAskRequest = searchAskRequest

export function requestV2SearchAsk(): void {
  setSearchAskRequest((current) => current + 1)
}

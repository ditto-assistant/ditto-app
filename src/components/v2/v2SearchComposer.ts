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

/**
 * Whether Search is mid-card-flow (a turn running, or an answer card on
 * screen). The composer hides for the duration: once cards appear, every
 * exchange happens inside them, and a second input floating below the panel
 * made it unclear which one the agent was listening to. ChatFeed reads this
 * to gate the composer; the Search surface owns writing it.
 */
const [searchCardFlow, setSearchCardFlow] = createSignal(false)

export const v2SearchCardFlowActive = searchCardFlow

export function setV2SearchCardFlowActive(active: boolean): void {
  setSearchCardFlow(active)
}

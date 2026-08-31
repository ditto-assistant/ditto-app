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
const [searchAskRequest, setSearchAskRequest] = createSignal<{
  seq: number
  text: string
}>({ seq: 0, text: "" })

/**
 * Bumped when the composer submits on the Search surface, carrying the text it
 * submitted.
 *
 * The text rides along rather than being re-read from the shared query signal
 * because the composer clears itself on submit. Reading the signal afterwards
 * raced that clear and asked Ditto an empty question.
 */
export const v2SearchAskRequest = searchAskRequest

export function requestV2SearchAsk(text: string): void {
  setSearchAskRequest((current) => ({ seq: current.seq + 1, text }))
}

/**
 * Bumped when Search wants the composer emptied — "New search", and every
 * submit.
 *
 * The composer owns its own text, and the Search surface only ever wrote to the
 * shared query signal. So "New search" cleared the surface's copy while the
 * composer silently kept the old text, and the next thing typed was appended to
 * it: searching "world news" and then "food near me" asked Ditto
 * "world newsfood near me". The agent answered the mash-up with another
 * clarifying card, which is what the looping felt like.
 */
const [searchClearRequest, setSearchClearRequest] = createSignal(0)

export const v2SearchClearRequest = searchClearRequest

export function requestV2SearchClear(): void {
  setSearchClearRequest((current) => current + 1)
}

/**
 * Keyboard intent from the always-mounted composer to the Search surface.
 *
 * The textarea keeps focus while quick results update, matching the V1 command
 * palette: arrows move a visual selection and Enter opens it. A distinct
 * `ask` action preserves V2's deeper answer mode on Cmd/Ctrl+Enter.
 */
export type V2SearchNavigationAction = "next" | "previous" | "activate"

const [searchNavigationRequest, setSearchNavigationRequest] = createSignal<{
  seq: number
  action: V2SearchNavigationAction
}>({ seq: 0, action: "activate" })

export const v2SearchNavigationRequest = searchNavigationRequest

export function requestV2SearchNavigation(
  action: V2SearchNavigationAction
): void {
  setSearchNavigationRequest((current) => ({
    seq: current.seq + 1,
    action,
  }))
}

/**
 * DOM id of the quick result selected while focus stays in the composer.
 * Exposing it lets the textarea use `aria-activedescendant`, so keyboard
 * navigation is announced instead of being only a visual highlight.
 */
const [searchActiveDescendant, setSearchActiveDescendantSignal] = createSignal<
  string | undefined
>(undefined)

export const v2SearchActiveDescendant = searchActiveDescendant

export function setV2SearchActiveDescendant(id?: string): void {
  setSearchActiveDescendantSignal(id)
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

/**
 * A history entry the user picked in the Search sidebar, to be put back on the
 * surface.
 *
 * Same module-signal bridge as the ask request above, and for the same reason:
 * the sidebar lives in the shell (V2SidebarContext) while the surface renders
 * inside ChatFeed's Switch, so there is no shared provider to hang this on.
 *
 * The CARD rides along rather than being re-fetched by the surface, because a
 * restore must not touch the network at all — the whole point is that the user
 * sees their answer back instantly and no turn is fired.
 */
const [searchRestoreRequest, setSearchRestoreRequest] = createSignal<{
  seq: number
  query: string
  /** Raw gen_ui tool output, exactly as the original turn produced it. */
  card: string
}>({ seq: 0, query: "", card: "" })

export const v2SearchRestoreRequest = searchRestoreRequest

export function requestV2SearchRestore(query: string, card: string): void {
  setSearchRestoreRequest((current) => ({
    seq: current.seq + 1,
    query,
    card,
  }))
}
// preview retrigger 7cc70a6b

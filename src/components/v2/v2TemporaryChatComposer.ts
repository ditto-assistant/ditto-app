import { createSignal } from "solid-js"
import type { ScrollToBottomControl } from "@/components/CustomScrollToBottom"

/**
 * Bridge between the always-mounted chat composer and the Temporary Chats
 * surface.
 *
 * The surface has one visible input, not two: it borrows the composer DOM that
 * lives in ChatFeed's chrome while keeping its draft separate from the chat
 * draft (see `useSurfaceCoordinator().temporaryChatDraft`). The composer sits
 * in ChatFeed's chrome and the surface inside its Switch, so there is no
 * shared provider to hang this on — module-level signals carry the intent.
 */
const [sendRequest, setSendRequest] = createSignal<{
  seq: number
  text: string
}>({ seq: 0, text: "" })

/**
 * Bumped when the composer submits on the Temporary Chats surface, carrying
 * the text it submitted. The text rides along rather than being re-read from
 * the draft because the composer clears itself on submit; reading the draft
 * afterwards would race that clear and send an empty message.
 */
export const v2TemporaryChatSendRequest = sendRequest

export function requestV2TemporaryChatSend(text: string): void {
  setSendRequest((current) => ({ seq: current.seq + 1, text }))
}

/** Bumped when the composer's Stop control is pressed on the surface. */
const [stopRequest, setStopRequest] = createSignal(0)

export const v2TemporaryChatStopRequest = stopRequest

export function requestV2TemporaryChatStop(): void {
  setStopRequest((current) => current + 1)
}

/**
 * Whether the active temporary chat has a turn in flight. The composer reads
 * this to show Stop instead of Send: the surface owns the stream, so the
 * composer's own streaming state (tied to the conversation store) never sees
 * it.
 */
const [streaming, setStreaming] = createSignal(false)

export const v2TemporaryChatStreaming = streaming

export function setV2TemporaryChatStreaming(active: boolean): void {
  setStreaming(active)
}

/**
 * The surface's "Jump to latest" control. The button itself lives in the
 * composer shelf (SendMessage), the same place the chat feed's does, so the
 * surface publishes its scroller's control here and ChatFeed hands it over
 * while the Temporary Chats surface is the one on screen.
 */
const [scrollControl, setScrollControl] =
  createSignal<ScrollToBottomControl | null>(null)

export const v2TemporaryChatScrollControl = scrollControl

export function setV2TemporaryChatScrollControl(
  control: ScrollToBottomControl | null
): void {
  setScrollControl(control)
}

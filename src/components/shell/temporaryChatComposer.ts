import { createSignal } from "solid-js"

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
/** What the composer had attached when it submitted on the surface. */
export interface TemporaryChatAttachments {
  /** Picked image Files or camera data URLs. */
  images: ReadonlyArray<File | string>
  documents: readonly File[]
  audios: readonly File[]
}

const NO_ATTACHMENTS: TemporaryChatAttachments = {
  images: [],
  documents: [],
  audios: [],
}

const [sendRequest, setSendRequest] = createSignal<{
  seq: number
  text: string
  attachments: TemporaryChatAttachments
}>({ seq: 0, text: "", attachments: NO_ATTACHMENTS })

/**
 * Bumped when the composer submits on the Temporary Chats surface, carrying
 * the text and attachments it submitted. They ride along rather than being
 * re-read from the composer because it clears itself on submit; reading
 * afterwards would race that clear and send an empty message (DITTO-834: the
 * attachments used to be left behind entirely).
 */
export const temporaryChatSendRequest = sendRequest

export function requestTemporaryChatSend(
  text: string,
  attachments: TemporaryChatAttachments = NO_ATTACHMENTS
): void {
  setSendRequest((current) => ({ seq: current.seq + 1, text, attachments }))
}

const [attachmentRestore, setAttachmentRestore] = createSignal<{
  seq: number
  chatID: string
  attachments: TemporaryChatAttachments
}>({ seq: 0, chatID: "", attachments: NO_ATTACHMENTS })

/**
 * Bumped when a temporary turn could not upload its files, carrying them back
 * so the composer re-attaches what it cleared on submit — but only while the
 * same temporary chat is still open, never into the next one.
 */
export const temporaryChatAttachmentRestore = attachmentRestore

export function requestTemporaryChatAttachmentRestore(
  chatID: string,
  attachments: TemporaryChatAttachments
): void {
  setAttachmentRestore((current) => ({
    seq: current.seq + 1,
    chatID,
    attachments,
  }))
}

/** Bumped when the composer's Stop control is pressed on the surface. */
const [stopRequest, setStopRequest] = createSignal(0)

export const temporaryChatStopRequest = stopRequest

export function requestTemporaryChatStop(): void {
  setStopRequest((current) => current + 1)
}

/**
 * Whether the active temporary chat has a turn in flight. The composer reads
 * this to show Stop instead of Send: the surface owns the stream, so the
 * composer's own streaming state (tied to the conversation store) never sees
 * it.
 */
const [streaming, setStreaming] = createSignal(false)

export const temporaryChatStreaming = streaming

export function setTemporaryChatStreaming(active: boolean): void {
  setStreaming(active)
}

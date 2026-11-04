/**
 * The composer as two machines (DITTO-2108, "Composer" in the chat surface
 * rebuild).
 *
 * The DRAFT machine follows the text field, including an IME composition that
 * is still open (Gboard keeps the current word open until it is committed):
 *
 *   Empty ──type──▶ Drafting ──compositionstart──▶ Composing
 *     ▲                │  ▲                            │
 *     └──send/clear────┘  └──────compositionend────────┘
 *
 * The TURN machine follows this composer's send and then the server:
 *
 *   Idle ──send──▶ Submitting ──server takes it──▶ Waiting ──tokens──▶ Streaming
 *     ▲                │                              │                   │
 *     └───fail/cancel──┴──────────────done/error/stop─┴───────────────────┘
 *
 * Send is ONE transition on both: the draft goes to Empty and the turn to
 * Submitting in the same synchronous step, so no frame shows an empty, idle
 * composer between them (the 0.5-0.7 s "Live button" flash on the Pixel).
 *
 * The send button is a pure function of the pair:
 *
 *   draft \ turn   Idle                 Submitting / Waiting / Streaming
 *   Empty          Live                 Stop
 *   Drafting       Send                 Queue
 *   Composing      Send, commits word   Queue, commits word
 *
 * The functions here are the whole decision; SendMessage supplies the inputs
 * and renders the result. They hold no state of their own.
 */

export type DraftState = "empty" | "drafting" | "composing"
export type TurnState = "idle" | "submitting" | "waiting" | "streaming"

export type SendAction = "live" | "send" | "queue" | "stop"
export type SendControl = {
  action: SendAction
  /** An IME composition is open: commit the word before reading the field. */
  commitsWordFirst: boolean
}

/**
 * The value the device capture and the stylesheet read from
 * `data-composer-mode`. Kept from before the machines existed.
 */
export type ComposerMode = "idle" | "ready" | "queue" | "stop"

export function draftStateFor(input: {
  hasContent: boolean
  composing: boolean
}): DraftState {
  if (input.composing) return "composing"
  return input.hasContent ? "drafting" : "empty"
}

/**
 * The visible turn. Each input has its own source and lifecycle, so they stay
 * separate signals in SendMessage and only meet here:
 * - `submitting`: this composer consumed a draft and nothing from the server
 *   has taken the turn over yet;
 * - `waiting`: the server (or this device's prompt stream) holds a turn for
 *   the visible chat that has not produced output yet;
 * - `streaming`: the visible chat's reply is being written.
 */
export function turnStateFor(input: {
  submitting: boolean
  waiting: boolean
  streaming: boolean
}): TurnState {
  if (input.streaming) return "streaming"
  if (input.waiting) return "waiting"
  if (input.submitting) return "submitting"
  return "idle"
}

export const turnIsBusy = (turn: TurnState): boolean => turn !== "idle"

/**
 * `queues` says whether a send now would join the chat's queue rather than
 * start a turn. It is wider than "the visible turn is busy": a backlog, or a
 * reply streaming in another chat, also routes a new message to the queue,
 * and a surface without a queue (a temporary chat, a new code task) never
 * shows Queue even while it is busy.
 */
export function sendControlFor(
  draft: DraftState,
  turn: TurnState,
  options: { queues: boolean }
): SendControl {
  const commitsWordFirst = draft === "composing"
  if (draft === "empty") {
    return {
      action: turnIsBusy(turn) ? "stop" : "live",
      commitsWordFirst: false,
    }
  }
  return { action: options.queues ? "queue" : "send", commitsWordFirst }
}

export function composerModeFor(control: SendControl): ComposerMode {
  switch (control.action) {
    case "live":
      return "idle"
    case "send":
      return "ready"
    case "queue":
      return "queue"
    case "stop":
      return "stop"
  }
}

/**
 * Remove one attachment by identity, found when the remove button is pressed.
 *
 * An attachment's identity is the entry itself: a `File` object (unique per
 * pick) or the URL string of an image already uploaded. The lists stay
 * `Array<string | File>` because ComposeContext, the send rollback and draft
 * recovery share that shape. What matters is that the remove button no longer
 * carries an index captured when it rendered: after an earlier image was
 * removed, that index named the neighbour. Two entries with the same URL are
 * the same image, so removing either is the same edit.
 */
export function removeAttachment<T>(list: readonly T[], item: T): T[] {
  const at = list.indexOf(item)
  if (at < 0) return [...list]
  return [...list.slice(0, at), ...list.slice(at + 1)]
}

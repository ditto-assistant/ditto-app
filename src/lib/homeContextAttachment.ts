import { createSignal } from "solid-js"

/**
 * A Home conversation carried into another agent's chat (DITTO-2915).
 *
 * It travels as a context blurb, not as text: the composer shows a removable
 * "From Home" chip and stays the person's own. The next message sent from that
 * chat carries `homeContext: {sessionId}`; the backend reads the session's
 * turns from the main agent's thread itself and gives them to the agent as
 * quoted context, so nothing the client writes becomes the agent's prompt.
 */
export interface HomeContextAttachment {
  uid: string
  /** The graph the Home session lives in ("" = personal main). */
  kgID: string
  sessionId: string
  /**
   * The agent of the new chat it was opened with. The blurb belongs to that
   * draft: it shows, and is sent, only while that draft is the composer's.
   */
  agentId: string
  /** The first Home question, for the chip's label. */
  title: string
  turns: number
}

/** The wire field on a chat send. */
export interface HomeContextRef {
  sessionId: string
}

const [attachment, setAttachment] = createSignal<HomeContextAttachment | null>(
  null
)
// The latest attachment written, visible before the next flush (a send may
// read it in the same task the chat was opened in).
let latest: HomeContextAttachment | null = null

export function attachHomeContext(next: HomeContextAttachment): void {
  latest = { ...next, title: next.title.trim().slice(0, 200) }
  setAttachment(latest)
}

export function clearHomeContext(): void {
  latest = null
  setAttachment(null)
}

const matches = (
  value: HomeContextAttachment | null,
  uid: string | undefined,
  kgID: string | undefined,
  agentId: string | undefined
): value is HomeContextAttachment =>
  !!value &&
  !!uid &&
  value.uid === uid &&
  value.kgID === (kgID ?? "") &&
  !!agentId &&
  value.agentId === agentId

/** The attachment for this account, graph and new-chat agent, reactively. */
export function homeContextFor(
  uid: string | undefined,
  kgID: string | undefined,
  agentId: string | undefined
): HomeContextAttachment | null {
  const value = attachment()
  return matches(value, uid, kgID, agentId) ? value : null
}

/**
 * What a send from this account and graph should carry, read without
 * tracking. Taking it does not clear it: the composer clears it once the send
 * has started, so a refused send keeps its context.
 */
export function pendingHomeContext(
  uid: string | undefined,
  kgID: string | undefined,
  agentId: string | undefined
): HomeContextRef | null {
  const value = latest
  return matches(value, uid, kgID, agentId)
    ? { sessionId: value.sessionId }
    : null
}

/** Clip a Home question to a chip-sized label. */
export function homeContextLabel(title: string, limit = 60): string {
  const text = title.replace(/\s+/g, " ").trim()
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text
}

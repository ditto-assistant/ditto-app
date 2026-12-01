import { createSignal } from "solid-js"

/**
 * Content another app shared into Ditto through the OS share sheet
 * (DITTO-3110). Every source — the Android intent, the iOS Share extension and
 * the installed web app's Web Share Target — is normalised to this shape
 * before the person picks an agent.
 */
export type IncomingShare = {
  /** Native share id, or the service worker's id for a web share. */
  id: string
  source: "android" | "ios" | "web"
  title?: string
  text?: string
  url?: string
  files: File[]
  /**
   * The agent picked in the share sheet itself (an Android Sharing Shortcut or
   * an iOS suggested contact). Without it the app asks which agent.
   */
  targetAgentId?: string
  /** Files the share carried that Ditto could not read or keep. */
  skippedFiles: number
}

const URL_PATTERN = /^https?:\/\/\S+$/i

/**
 * The draft text for a share: the shared text, plus a title or link the text
 * does not already contain. Browsers split one shared page across these fields
 * inconsistently (Safari puts the link in `url`, Chrome on Android in `text`),
 * so each piece is added only once.
 */
export function incomingShareText(
  share: Pick<IncomingShare, "title" | "text" | "url">
): string {
  const text = share.text?.trim() ?? ""
  const url = share.url?.trim() ?? ""
  const title = share.title?.trim() ?? ""
  const parts: string[] = []
  // A bare title is a page name; keep it only when it adds something.
  if (title && !text.includes(title) && title !== url) parts.push(title)
  if (text) parts.push(text)
  if (url && !text.includes(url)) parts.push(url)
  return parts.join("\n")
}

/** Splits a shared link out of the text field when the sender put it there. */
export function normalizeSharedFields(fields: {
  title?: string | null
  text?: string | null
  url?: string | null
}): Pick<IncomingShare, "title" | "text" | "url"> {
  const clean = (value?: string | null) => value?.trim() || undefined
  let text = clean(fields.text)
  let url = clean(fields.url)
  if (!url && text && URL_PATTERN.test(text)) {
    url = text
    text = undefined
  }
  return { title: clean(fields.title), text, url }
}

export function hasShareContent(share: IncomingShare): boolean {
  return share.files.length > 0 || incomingShareText(share).length > 0
}

// Shares wait here until someone is signed in and picks an agent. Usually
// there is one; a second share received meanwhile queues behind it.
const [queue, setQueue] = createSignal<IncomingShare[]>([])

export const incomingShares = queue

export function enqueueIncomingShare(share: IncomingShare): void {
  if (!hasShareContent(share)) return
  setQueue((current) =>
    current.some((existing) => existing.id === share.id)
      ? current
      : [...current, share]
  )
}

export function dismissIncomingShare(id: string): void {
  setQueue((current) => current.filter((share) => share.id !== id))
}

/** Test hook. */
export function resetIncomingSharesForTest(): void {
  setQueue([])
  setHandoff(null)
  unclaimed = null
}

/**
 * Files on their way into one chat's composer. The composer that owns
 * `draftThreadId` takes them once it is showing that chat and knows which
 * attachments its model accepts, then routes them like a drop.
 */
export type SharedAttachmentHandoff = {
  seq: number
  uid: string
  draftThreadId: string
  files: File[]
}

// The signal tells composers a handoff is waiting; the plain variable is the
// one-shot claim. Solid 2 applies signal writes at the next flush, so two
// composers reacting in the same flush would both still read the signal as
// set — only the variable can say the first one already took it.
const [handoff, setHandoff] = createSignal<SharedAttachmentHandoff | null>(null)
let unclaimed: SharedAttachmentHandoff | null = null
let handoffSeq = 0

export const sharedAttachmentHandoff = handoff

export function handOffSharedAttachments(
  uid: string,
  draftThreadId: string,
  files: File[]
): void {
  if (!uid || !draftThreadId || files.length === 0) return
  handoffSeq += 1
  unclaimed = { seq: handoffSeq, uid, draftThreadId, files }
  setHandoff(unclaimed)
}

/** One-shot: the first composer to claim a handoff gets its files. */
export function takeSharedAttachments(
  seq: number
): SharedAttachmentHandoff | null {
  if (!unclaimed || unclaimed.seq !== seq) return null
  const taken = unclaimed
  unclaimed = null
  setHandoff(null)
  return taken
}

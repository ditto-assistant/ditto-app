/**
 * Out-of-band composer submits — a voice prompt from Live Mode, "Send
 * feedback" on an error — swap the person's draft aside, send their own
 * text, and put the draft back. Run two at once and the second reaches the
 * composer mid-submit and is refused; run one while a reply is still
 * streaming and the composer's busy guard drops it. So they queue: one at a
 * time, each waiting for the composer to be free before it swaps the draft.
 */

import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import type { LivePromptControl } from "@/lib/livePromptEvents"

/** Long enough for a streaming reply to finish, within the 80s claim limit. */
export const ASIDE_BUSY_WAIT_MS = 60_000
export const ASIDE_BUSY_POLL_MS = 150

export function createAsideQueue(options: {
  /** True while the composer would refuse a submit (in flight, responding). */
  isBusy: () => boolean
  maxWaitMs?: number
  pollMs?: number
}): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()

  const waitUntilFree = async (): Promise<void> => {
    const deadline = Date.now() + (options.maxWaitMs ?? ASIDE_BUSY_WAIT_MS)
    while (options.isBusy() && Date.now() < deadline) {
      await new Promise((resolve) =>
        setTimeout(resolve, options.pollMs ?? ASIDE_BUSY_POLL_MS)
      )
    }
  }

  return <T>(task: () => Promise<T>): Promise<T> => {
    // Past the wait the task still runs: the composer's own receipt then
    // says why it could not send, rather than the request vanishing.
    const run = tail.then(async () => {
      await waitUntilFree()
      return task()
    })
    tail = run.catch(() => undefined)
    return run
  }
}

/**
 * The composer text once an aside finishes. The aside put `placed` in the
 * composer (a successful submit then clears it); anything else there now was
 * typed while it submitted. Restore the stashed draft and keep that typing.
 */
export function restoreAsideText(
  draft: string,
  placed: string,
  current: string
): string {
  const typed =
    placed && current.startsWith(placed)
      ? current.slice(placed.length)
      : current
  if (!typed) return draft
  if (!draft) return typed
  const joiner = /\s$/.test(draft) || /^\s/.test(typed) ? "" : " "
  return `${draft}${joiner}${typed}`
}

/**
 * Attachments once an aside finishes: the aside cleared the list, so anything
 * there now was added while it submitted. Keep both, stashed ones first.
 */
export function restoreAsideList<T>(
  stashed: readonly T[],
  current: readonly T[]
): T[] {
  // The aside emptied the list, so everything in `current` is new — even a
  // data URL equal to a stashed one is a second attachment the person added.
  return [...stashed, ...current]
}

/** What an aside sends along with its text. */
export interface AsideAttachments<Image, Doc, Audio> {
  images?: readonly Image[]
  documents?: readonly Doc[]
  audios?: readonly Audio[]
}

/** A refused submit leaves the aside's own files behind; they are not a draft. */
const withoutPlaced = <T>(current: readonly T[], placed?: readonly T[]): T[] =>
  current.filter((item) => !placed?.includes(item))

export interface ComposerSubmitOptions {
  targetThreadID?: string
  voiceAgent?: boolean
  /** Called when nothing can stop the send any more and its row is drawn. */
  onSending?: () => void
}

/** The slice of the chat composer an aside reads and writes. */
export interface AsideComposer<Image, Doc, Audio, Mention = unknown> {
  message: () => string
  setMessage: (value: string) => void
  /** Mentions belong to the draft text; the submit path serializes them. */
  mentions: () => Mention[]
  setMentions: (value: Mention[]) => void
  images: () => Image[]
  setImages: (value: Image[]) => void
  documents: () => Doc[]
  setDocuments: (value: Doc[]) => void
  audios: () => Audio[]
  setAudios: (value: Audio[]) => void
  /** A message edit in progress: submitting now would replace that message. */
  isEditing: () => boolean
  /** Restore the stashed draft before the active account is published. */
  registerAccountRestore?: (
    restore: () => void,
    hasDraft: boolean,
    orphan: () => void
  ) => () => void
  deferAccountRestore?: (restore: () => void) => void
  accountScope?: () => string
  canRestoreAccountScope?: (scope: string) => boolean
  orphanAccountDraft?: (
    scope: string,
    snapshot: {
      draft: string
      placed: string
      mentions: Mention[]
      images: Image[]
      documents: Doc[]
      audios: Audio[]
    }
  ) => void
  submit: (options?: ComposerSubmitOptions) => Promise<ComposeSubmitReceipt>
}

/**
 * Send `text` through the composer as its own message, then put the person's
 * composer back. Run it inside the aside queue. An aside is always a new
 * message: while an edit is open, submitting would take the edit path and
 * replace (delete) the message being edited, so it is refused instead.
 */
export async function runAside<Image, Doc, Audio, Mention>(
  composer: AsideComposer<Image, Doc, Audio, Mention>,
  text: string,
  options?: ComposerSubmitOptions,
  control?: LivePromptControl,
  attached: AsideAttachments<Image, Doc, Audio> = {}
): Promise<ComposeSubmitReceipt> {
  // Live Mode may have given up while this waited its turn.
  if (control?.signal.aborted)
    return { status: "cancelled", reason: "Live Mode withdrew it." }
  if (composer.isEditing())
    return { status: "blocked", reason: "Finish the message edit first." }
  control?.accept()
  const draft = composer.message()
  const draftMentions = composer.mentions()
  const pendingImages = composer.images()
  const pendingDocuments = composer.documents()
  const pendingAudios = composer.audios()
  const accountScope = composer.accountScope?.()
  let restored = false
  let unregister = () => {}
  const restore = () => {
    if (restored) return
    restored = true
    unregister()
    composer.setMessage(restoreAsideText(draft, text, composer.message()))
    composer.setMentions(restoreAsideList(draftMentions, composer.mentions()))
    composer.setImages(
      restoreAsideList(
        pendingImages,
        withoutPlaced(composer.images(), attached.images)
      )
    )
    composer.setDocuments(
      restoreAsideList(
        pendingDocuments,
        withoutPlaced(composer.documents(), attached.documents)
      )
    )
    composer.setAudios(
      restoreAsideList(
        pendingAudios,
        withoutPlaced(composer.audios(), attached.audios)
      )
    )
  }
  const orphan = () => {
    if (restored || accountScope === undefined || !composer.orphanAccountDraft)
      return
    restored = true
    unregister()
    composer.orphanAccountDraft(accountScope, {
      draft,
      placed: text,
      mentions: [...draftMentions],
      images: [...pendingImages],
      documents: [...pendingDocuments],
      audios: [...pendingAudios],
    })
  }
  unregister =
    composer.registerAccountRestore?.(
      restore,
      !!draft ||
        draftMentions.length > 0 ||
        pendingImages.length > 0 ||
        pendingDocuments.length > 0 ||
        pendingAudios.length > 0,
      orphan
    ) ?? unregister
  try {
    composer.setImages([...(attached.images ?? [])])
    composer.setDocuments([...(attached.documents ?? [])])
    composer.setAudios([...(attached.audios ?? [])])
    // The aside's text has no mentions; the draft's must not ride along.
    composer.setMentions([])
    composer.setMessage(text)
    await Promise.resolve()
    if (
      accountScope !== undefined &&
      composer.canRestoreAccountScope &&
      !composer.canRestoreAccountScope(accountScope)
    )
      return { status: "blocked", reason: "The account is still switching." }
    return await composer.submit(options)
  } finally {
    // The person may have kept typing or attaching while this submitted;
    // put their draft back without discarding what they added.
    if (
      accountScope === undefined ||
      !composer.canRestoreAccountScope ||
      composer.canRestoreAccountScope(accountScope)
    )
      restore()
    else composer.deferAccountRestore?.(restore)
  }
}

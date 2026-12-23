import { createSignal } from "solid-js"

/**
 * What the user has typed into a Gen UI card but not yet sent, keyed by uiId.
 *
 * A card is rendered by a component that unmounts constantly: the modal host
 * (`GenUICardModal`) mounts the card inside a `<Show>`, so closing the modal
 * DESTROYS the card and every signal in it. Field state lived in those
 * signals, which meant closing a six-field form to go re-read the message
 * behind it silently threw the answers away — and the card reopened seeded
 * from `input.value`, looking like nothing had ever been typed.
 *
 * So the draft lives outside the component, keyed by the card's identity
 * rather than by the component instance. The inline chat copy and the modal
 * copy of the same card therefore also share one draft, which is what a user
 * expects from two views of one form.
 *
 * SESSION storage, deliberately, not local:
 *  - It survives a reload and a remount, which is the whole point.
 *  - It dies with the tab, so a half-typed answer about someone's finances is
 *    not left on disk for the next person to sign in on a shared device. The
 *    key carries no uid (a card renders from a tool result, with no account
 *    context in scope), so tab lifetime is what keeps one account's draft out
 *    of another's session.
 *
 * Every field is OPTIONAL, and that is load-bearing rather than convenience.
 * A present key is an edit the user made — including the edit "I emptied
 * this" — and an absent key means "never touched, use whatever the card
 * shipped". Collapsing the two would make a cleared field silently refill
 * with the model's seed value the next time the modal opened.
 */
export type GenUIDraft = {
  /**
   * Field values by input id.
   *
   * A list even for single-value fields: a multi-select answer is a list, and
   * one shape for every kind means the persisted record never has to say
   * which kind wrote it — the card decides that from its own schema on the
   * way back in.
   */
  fields?: Record<string, string[]>
  /** Free text typed into an option field's "Other…" box, by input id. */
  other?: Record<string, string>
  /** Item ids picked in the card's `options` sections. */
  picked?: string[]
  /** The action the user selected, on a card that offers several. */
  actionId?: string
  /** Text typed into the card's free-text reply box. */
  reply?: string
  /** Local copy only. Never included in the chat response. */
  gmailReply?: string
  /** Client clock (epoch ms) of the last edit, used to prune old drafts. */
  updatedAt: number
}

const STORAGE_KEY = "ditto:gen-ui-drafts:v1"

/** Cards outlive their usefulness quickly; a week-old form answer does not. */
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Enough for any realistic session, small enough to never threaten quota. */
const MAX_DRAFTS = 40

const storage = (): Storage | null => {
  try {
    if (typeof sessionStorage === "undefined") return null
    return sessionStorage
  } catch {
    // Blocked storage (private mode, hardened settings) must not break typing.
    return null
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : []

/** Tolerant parse: an unreadable draft is "no draft", never a throw. */
const parseDraft = (value: unknown): GenUIDraft | null => {
  if (!isRecord(value)) return null
  const draft: GenUIDraft = {
    updatedAt:
      typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt)
        ? value.updatedAt
        : 0,
  }
  if (isRecord(value.fields)) {
    const fields: Record<string, string[]> = {}
    for (const [key, raw] of Object.entries(value.fields)) {
      fields[key] = stringList(raw)
    }
    draft.fields = fields
  }
  if (isRecord(value.other)) {
    const other: Record<string, string> = {}
    for (const [key, raw] of Object.entries(value.other)) {
      if (typeof raw === "string") other[key] = raw
    }
    draft.other = other
  }
  if (Array.isArray(value.picked)) draft.picked = stringList(value.picked)
  if (typeof value.actionId === "string") draft.actionId = value.actionId
  if (typeof value.reply === "string") draft.reply = value.reply
  if (typeof value.gmailReply === "string") draft.gmailReply = value.gmailReply
  return draft
}

/**
 * True when a draft records no edit at all, so it can simply be dropped.
 *
 * Note what does NOT count as empty: `fields: { budget: [] }`. That is the
 * user having cleared a field the card pre-filled, which must outlive the
 * modal exactly like any other edit.
 */
export const isEmptyGenUIDraft = (draft: GenUIDraft): boolean =>
  draft.reply === undefined &&
  draft.gmailReply === undefined &&
  draft.actionId === undefined &&
  draft.picked === undefined &&
  Object.keys(draft.other ?? {}).length === 0 &&
  Object.keys(draft.fields ?? {}).length === 0

const readStoredDrafts = (): Map<string, GenUIDraft> => {
  const store = storage()
  const drafts = new Map<string, GenUIDraft>()
  if (!store) return drafts
  try {
    const raw = store.getItem(STORAGE_KEY)
    if (!raw) return drafts
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return drafts
    const cutoff = Date.now() - DRAFT_TTL_MS
    for (const [uiId, value] of Object.entries(parsed)) {
      const draft = parseDraft(value)
      if (!draft || draft.updatedAt < cutoff || isEmptyGenUIDraft(draft)) {
        continue
      }
      drafts.set(uiId, draft)
    }
  } catch {
    return new Map()
  }
  return drafts
}

const writeStoredDrafts = (drafts: ReadonlyMap<string, GenUIDraft>): void => {
  const store = storage()
  if (!store) return
  // Newest first, then capped: an abandoned card from earlier in the session
  // matters less than the form being typed into right now.
  const kept = [...drafts.entries()]
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_DRAFTS)
  try {
    if (kept.length === 0) {
      store.removeItem(STORAGE_KEY)
      return
    }
    store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // Quota or a blocked store. The in-memory copy still serves this tab, so
    // closing and reopening the modal keeps working; only a reload loses it.
  }
}

const [drafts, setDrafts] =
  createSignal<ReadonlyMap<string, GenUIDraft>>(readStoredDrafts())

/** Reactive read. Returns undefined when this card has nothing saved. */
export function genUIDraftFor(uiId: string): GenUIDraft | undefined {
  if (!uiId) return undefined
  return drafts().get(uiId)
}

/**
 * Merges a partial edit into one card's draft.
 *
 * A patch rather than a whole record so a field edit, a choice and the reply
 * box can each write independently without reading the others back first.
 */
export function saveGenUIDraft(
  uiId: string,
  patch: Partial<Omit<GenUIDraft, "updatedAt">>
): void {
  if (!uiId) return
  setDrafts((current) => {
    const existing = current.get(uiId)
    const next: GenUIDraft = {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
    }
    const updated = new Map(current)
    if (isEmptyGenUIDraft(next)) updated.delete(uiId)
    else updated.set(uiId, next)
    writeStoredDrafts(updated)
    return updated
  })
}

/** Forgets one card's draft — the card was answered, or its answer was sent. */
export function clearGenUIDraft(uiId: string): void {
  if (!uiId) return
  setDrafts((current) => {
    if (!current.has(uiId)) return current
    const updated = new Map(current)
    updated.delete(uiId)
    writeStoredDrafts(updated)
    return updated
  })
}

/** Forgets every draft. Used on sign-out and by tests and harnesses. */
export function clearAllGenUIDrafts(): void {
  setDrafts(new Map())
  const store = storage()
  try {
    store?.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to do: the in-memory map is already empty.
  }
}

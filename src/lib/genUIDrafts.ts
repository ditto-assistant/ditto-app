import { createSignal } from "solid-js"
import { onAccountStorageForgotten } from "@/lib/accountStorage"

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
 *    not left on disk for the next person to sign in on a shared device.
 *
 * Each draft belongs to the account that typed it. Two accounts can have the
 * same card in front of them (a shared Space), and neither sees or changes the
 * other's. Typed with nobody signed in, it is only kept in memory.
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

const STORAGE_KEY = "ditto:gen-ui-drafts:v2"
// An earlier version kept them by card only, without the account.
const UNOWNED_STORAGE_KEY = "ditto:gen-ui-drafts:v1"

/** Cards outlive their usefulness quickly; a week-old form answer does not. */
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Per account. Enough for any session, small enough to never threaten quota. */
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

/** By account, then by uiId. */
type Drafts = ReadonlyMap<string, ReadonlyMap<string, GenUIDraft>>

const parseDrafts = (value: unknown): Map<string, GenUIDraft> => {
  const drafts = new Map<string, GenUIDraft>()
  if (!isRecord(value)) return drafts
  const cutoff = Date.now() - DRAFT_TTL_MS
  for (const [uiId, raw] of Object.entries(value)) {
    const draft = parseDraft(raw)
    if (!draft || draft.updatedAt < cutoff || isEmptyGenUIDraft(draft)) continue
    drafts.set(uiId, draft)
  }
  return drafts
}

const readStored = (key: string): unknown => {
  try {
    return JSON.parse(storage()?.getItem(key) ?? "null")
  } catch {
    return null
  }
}

const readStoredDrafts = (): Drafts => {
  const stored = readStored(STORAGE_KEY)
  if (!isRecord(stored)) return new Map()
  return new Map(
    Object.entries(stored).map(([uid, value]) => [uid, parseDrafts(value)])
  )
}

let lastWriteStored = true
const writeStoredDrafts = (drafts: Drafts): void => {
  // Newest first, then capped: an abandoned card from earlier in the session
  // matters less than the form being typed into right now.
  const kept = [...drafts]
    .filter(([uid, own]) => uid !== "" && own.size > 0)
    .map(([uid, own]) => [
      uid,
      Object.fromEntries(
        [...own]
          .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
          .slice(0, MAX_DRAFTS)
      ),
    ])
  try {
    const store = storage()
    if (kept.length === 0) store?.removeItem(STORAGE_KEY)
    else store?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)))
    lastWriteStored = true
  } catch {
    lastWriteStored = false
    // Quota or a blocked store. The in-memory copy still serves this tab, so
    // closing and reopening the modal keeps working; only a reload loses it.
  }
}

const [drafts, setDrafts] = createSignal<Drafts>(readStoredDrafts())

// Plain for writes, which must not wait for a flush to know whose they are, and
// a signal so that an open card shows the next account its own draft. The auth
// provider sets it while it is being created.
let account = ""
const [shownAccount, setShownAccount] = createSignal("", { ownedWrite: true })

/** The auth provider names the signed-in account ("" for nobody). */
export function setGenUIDraftAccount(uid: string): void {
  if (uid === account) return
  account = uid
  setShownAccount(uid)
}

/** Whose draft a card is showing now. Take it before waiting, to clear later. */
export const genUIDraftAccount = (): string => account

/** Change one account's drafts. `change` returns false when nothing did. */
function updateDrafts(
  uid: string,
  change: (own: Map<string, GenUIDraft>) => boolean
): void {
  setDrafts((current) => {
    const own = new Map(current.get(uid))
    if (!change(own)) return current
    const updated = new Map(current)
    if (own.size > 0) updated.set(uid, own)
    else updated.delete(uid)
    writeStoredDrafts(updated)
    return updated
  })
}

/** Reactive read. Returns undefined when this card has nothing saved. */
export function genUIDraftFor(uiId: string): GenUIDraft | undefined {
  if (!uiId) return undefined
  return drafts().get(shownAccount())?.get(uiId)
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
  updateDrafts(account, (own) => {
    const next: GenUIDraft = {
      ...own.get(uiId),
      ...patch,
      updatedAt: Date.now(),
    }
    if (isEmptyGenUIDraft(next)) own.delete(uiId)
    else own.set(uiId, next)
    return true
  })
}

/**
 * Forgets one card's draft — the card was answered, or its answer was sent.
 * After waiting for that, name the account it was sent as: another one may be
 * signed in by then, with a draft of its own.
 */
export function clearGenUIDraft(uiId: string, uid = account): void {
  if (!uiId) return
  updateDrafts(uid, (own) => own.delete(uiId))
}

/** Forgets every draft. Used by tests and harnesses. */
export function clearAllGenUIDrafts(): void {
  setDrafts(new Map())
  const store = storage()
  try {
    store?.removeItem(STORAGE_KEY)
    store?.removeItem(UNOWNED_STORAGE_KEY)
  } catch {
    // Nothing to do: the in-memory map is already empty.
  }
}

// As file drafts: gone when the person removes the account or signs out, and
// kept when the session ended without them asking.
onAccountStorageForgotten((uid, unsavedWork) => {
  if (unsavedWork === "keep") return
  updateDrafts(uid, (own) => {
    const had = own.size > 0
    own.clear()
    return had
  })
})

/** An approval's or an away reply's id names its account. */
const namedAccount = (uiId: string): string | undefined =>
  /^(?:tool-approval|composio-proposal|away-reply):([^:]*):/.exec(uiId)?.[1]

/**
 * Give drafts from before they had an account to the one that typed them. Call
 * once it is known who is signed in; `accounts` is everyone who is. An id that
 * names its account tells. Others are a single account's own; with more accounts,
 * or none signed in, they can be shown to no one, so they go.
 */
export function settleUnownedGenUIDrafts(
  uid: string,
  accounts: readonly string[]
): void {
  const unowned = parseDrafts(readStored(UNOWNED_STORAGE_KEY))
  const everyone = [...new Set([uid, ...accounts])].filter(Boolean)
  for (const owner of everyone) {
    updateDrafts(owner, (own) => {
      let changed = false
      for (const [uiId, draft] of unowned) {
        if (own.has(uiId)) continue
        const named = namedAccount(uiId)
        const only = everyone.length === 1 && uid !== "" ? uid : undefined
        if ((named ?? only) !== owner) continue
        own.set(uiId, draft)
        changed = true
      }
      return changed
    })
  }
  // Only once they are stored under their accounts. Otherwise the next load
  // tries again.
  if (!lastWriteStored) return
  try {
    storage()?.removeItem(UNOWNED_STORAGE_KEY)
  } catch {
    // Nothing else to clear.
  }
}

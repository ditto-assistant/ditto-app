import { createOptimistic, createRoot, createSignal } from "solid-js"
// Types only: this file is part of what the app loads first.
import type { createTodo, Todo } from "@/api/todos"

export type NotAdded = { id: string; todo: Parameters<typeof createTodo>[0] }

/**
 * What a person has typed into a to-do but not sent. It lives outside the card
 * because the board, a to-do's own page and the rest of the app each draw their
 * own, and leaving one used to throw the text away (DITTO-5073).
 *
 * Kept in session storage so a reload keeps it too. It ends with the tab, on
 * sign-out, or when the text is sent, cancelled or cleared.
 */
export type TodoDraft = {
  /** The box for the board's next to-do. */
  title?: string
  /** To-dos the board couldn't add, in the order they failed (DITTO-5304). */
  notAdded?: readonly NotAdded[]
  comment?: string
  link?: string
  /**
   * An open edit, and the to-do as it was when it was opened. `due` is a
   * calendar day or ""; edits kept before the field existed have none.
   */
  edit?: {
    title: string
    notes: string
    due?: string
    base: { title: string; notes: string; due?: string }
  }
  /** Open edits of posted comments, by comment ID. */
  comments?: Record<string, { text: string; original: string }>
  /** The to-do the text is for, to show it with if that is deleted (DITTO-5432). */
  todo?: DraftTodo
}
export type DraftTodo = Pick<
  Todo,
  "id" | "key" | "title" | "status" | "priority" | "position"
> & { graph: string }
type Drafts = Readonly<Record<string, TodoDraft>>

const STORAGE_KEY = "ditto:todo-drafts:v1"
const NONE: TodoDraft = {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const hasText = (value: unknown, ...keys: string[]) =>
  isRecord(value) && keys.every((key) => typeof value[key] === "string")

/** Only this file writes the entry, so an unexpected shape is just dropped. */
const isDraft = (value: unknown): value is TodoDraft =>
  isRecord(value) &&
  [value.title, value.comment, value.link].every(
    (text) => text === undefined || typeof text === "string"
  ) &&
  (value.notAdded === undefined ||
    (Array.isArray(value.notAdded) &&
      value.notAdded.every(
        (entry) => hasText(entry, "id") && hasText(entry.todo, "title")
      ))) &&
  (value.edit === undefined ||
    (isRecord(value.edit) &&
      hasText(value.edit, "title", "notes") &&
      hasText(value.edit.base, "title", "notes") &&
      [value.edit, value.edit.base].every(
        (edit) =>
          isRecord(edit) &&
          (edit.due === undefined || typeof edit.due === "string")
      ))) &&
  (value.comments === undefined ||
    (isRecord(value.comments) &&
      Object.values(value.comments).every((edit) =>
        hasText(edit, "text", "original")
      ))) &&
  (value.todo === undefined ||
    (hasText(value.todo, "graph", "id", "key", "title", "status") &&
      isRecord(value.todo) &&
      typeof value.todo.priority === "number" &&
      typeof value.todo.position === "number"))

function read(): Drafts {
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? "{}"
    )
    if (!isRecord(stored)) return {}
    const drafts: Record<string, TodoDraft> = {}
    for (const [key, value] of Object.entries(stored))
      if (isDraft(value)) drafts[key] = value
    return drafts
  } catch {
    return {}
  }
}

function write(drafts: Drafts) {
  try {
    if (Object.keys(drafts).length)
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(drafts))
    else sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Blocked or full. The copy in memory still lasts until a reload.
  }
}

// While the page reloads its data, Solid holds back signal writes that meet
// that data, until the new data is in. Words typed meanwhile would be missing
// from what is sent (DITTO-5374), so `newest` always has them, and the
// optimistic copy shows them at once.
let newest = read()
// Written while a card goes away, too.
const [settled, setSettled] = createSignal<Drafts>(newest, { ownedWrite: true })
const [drafts, showDrafts] = createRoot(() =>
  createOptimistic<Drafts>(() => settled(), { ownedWrite: true })
)
function setDrafts(change: (current: Drafts) => Drafts) {
  const next = change(newest)
  if (next === newest) return
  newest = next
  setSettled(() => next)
  showDrafts(() => next)
}

const draftKey = (uid: string | undefined, id: string) => `${uid ?? ""}/${id}`

/** Drops what holds no text, so an empty draft is no draft. */
function compact(draft: TodoDraft): TodoDraft | undefined {
  const next: TodoDraft = {
    ...(draft.title ? { title: draft.title } : {}),
    ...(draft.notAdded?.length ? { notAdded: draft.notAdded } : {}),
    ...(draft.comment ? { comment: draft.comment } : {}),
    ...(draft.link ? { link: draft.link } : {}),
    ...(draft.edit ? { edit: draft.edit } : {}),
    ...(Object.keys(draft.comments ?? {}).length
      ? { comments: draft.comments }
      : {}),
  }
  if (!Object.keys(next).length) return undefined
  return draft.todo ? { ...next, todo: draft.todo } : next
}

/** The to-dos on the page, by draft key. */
let listed: ReadonlyMap<string, DraftTodo> = new Map()

/** Called with each list that loads, so a draft knows which to-do it is for. */
export function rememberTodos(
  uid: string | undefined,
  todos: readonly DraftTodo[]
) {
  listed = new Map(todos.map((todo) => [draftKey(uid, todo.id), todo]))
  // Text typed earlier goes by the to-do's newest title and column.
  for (const todo of todos) {
    const kept = newest[draftKey(uid, todo.id)]
    if (kept && JSON.stringify(kept.todo) !== JSON.stringify(todo))
      updateTodoDraft(uid, todo.id, (draft) => ({ ...draft }))
  }
}

type UnsentText = {
  kind: "title" | "notes" | "comment" | "commentEdit" | "link"
  text: string
}

/** The words that would be lost with this draft. */
export function unsentTexts(draft: TodoDraft): UnsentText[] {
  const { edit, comment, comments = {}, link } = draft
  const texts: UnsentText[] = []
  const keep = (kind: UnsentText["kind"], text = "") => {
    if (text.trim()) texts.push({ kind, text })
  }
  if (edit && edit.title !== edit.base.title) keep("title", edit.title)
  if (edit && edit.notes !== edit.base.notes) keep("notes", edit.notes)
  keep("link", link)
  for (const { text, original } of Object.values(comments))
    if (text !== original) keep("commentEdit", text)
  keep("comment", comment)
  return texts
}

/**
 * Reactive: this Space's to-dos that have unsent text. Settled, not the
 * optimistic copy: it is read in memos, which that one breaks (DITTO-5374).
 */
export const todosWithUnsentText = (
  uid: string | undefined,
  graph: string
): DraftTodo[] =>
  Object.entries(settled()).flatMap(([key, draft]) =>
    draft.todo?.graph === graph &&
    key === draftKey(uid, draft.todo.id) &&
    unsentTexts(draft).length
      ? [draft.todo]
      : []
  )

/** Reactive, to show. `id` is a to-do's ID, or names a board's own box. */
export const todoDraft = (uid: string | undefined, id: string): TodoDraft =>
  drafts()[draftKey(uid, id)] ?? NONE

/** Not reactive: everything typed so far. Send this, never what is shown. */
export const typedTodoDraft = (
  uid: string | undefined,
  id: string
): TodoDraft => newest[draftKey(uid, id)] ?? NONE

export function updateTodoDraft(
  uid: string | undefined,
  id: string,
  change: (draft: TodoDraft) => TodoDraft
) {
  const key = draftKey(uid, id)
  setDrafts((current) => {
    const { [key]: before = NONE, ...rest } = current
    const after = change(before)
    if (after === before) return current
    const kept = compact({ ...after, todo: listed.get(key) ?? before.todo })
    const next = kept ? { ...rest, [key]: kept } : rest
    write(next)
    return next
  })
}

export function updateCommentEdit(
  uid: string | undefined,
  id: string,
  commentId: string,
  change: (
    edit: { text: string; original: string } | undefined
  ) => { text: string; original: string } | undefined
) {
  updateTodoDraft(uid, id, (draft) => {
    const { [commentId]: before, ...comments } = draft.comments ?? {}
    const after = change(before)
    if (after === before) return draft
    return {
      ...draft,
      comments: after ? { ...comments, [commentId]: after } : comments,
    }
  })
}

/** Closes edits that changed nothing, so they aren't open on return. */
export function dropUntouchedEdits(uid: string | undefined, id: string) {
  updateTodoDraft(uid, id, (draft) => {
    const { edit, comments = {} } = draft
    const touched = Object.entries(comments).filter(
      ([, comment]) => comment.text !== comment.original
    )
    const untouched =
      !!edit &&
      edit.title === edit.base.title &&
      edit.notes === edit.base.notes &&
      edit.due === edit.base.due
    if (!untouched && touched.length === Object.keys(comments).length)
      return draft
    return {
      ...draft,
      edit: untouched ? undefined : edit,
      comments: Object.fromEntries(touched),
    }
  })
}

/** Called when an account is removed or signed out. */
export function forgetTodoDrafts(uid: string) {
  setDrafts((current) => {
    const next = Object.fromEntries(
      Object.entries(current).filter(([key]) => !key.startsWith(`${uid}/`))
    )
    write(next)
    return next
  })
}

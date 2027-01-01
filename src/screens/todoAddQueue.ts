import { createSignal, flush } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useCreateTodo } from "@/hooks/useTodos"
import { type NotAdded, todoDraft, updateTodoDraft } from "@/lib/todoDrafts"

type NewTodo = NotAdded["todo"]

/**
 * Sends new to-dos one at a time, in the order they were typed, so the box can
 * take the next one while the last is still saving (DITTO-4462). Those that
 * fail are kept with the board's other unsent text, under `draftId`.
 */
export function useAddQueue(
  uid: string | undefined,
  draftId: string,
  on: {
    onAdded: (todo: NewTodo) => void
    /** Returns true if it took the to-do back; otherwise it waits in `failed`. */
    onFailed: (todo: NewTodo) => boolean
  }
) {
  const { user } = useAuth()
  const create = useCreateTodo()
  const [saving, setSaving] = createSignal(false)
  const failed = () => todoDraft(uid, draftId).notAdded ?? []
  const setFailed = (
    change: (entries: readonly NotAdded[]) => readonly NotAdded[]
  ) =>
    updateTodoDraft(uid, draftId, (kept) => ({
      ...kept,
      notAdded: change(kept.notAdded ?? []),
    }))
  const waiting: NotAdded[] = []
  let running = false

  const send = async (entry: NotAdded) => {
    waiting.push(entry)
    if (running) return
    running = true
    setSaving(true)
    try {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const current = next
        // Changes not on the page yet would wait for the save with it, leaving
        // the sent title in the box.
        flush()
        try {
          await create.mutate(current.todo)
        } catch {
          // notifyError in the hook shows the reason.
          // A signed-out account's text must not be kept again.
          if (user()?.uid === uid && !on.onFailed(current.todo))
            setFailed((entries) => [...entries, current])
          continue
        }
        on.onAdded(current.todo)
      }
    } finally {
      running = false
      setSaving(false)
    }
  }
  const discard = (id: string) =>
    setFailed((entries) => entries.filter((entry) => entry.id !== id))

  return {
    saving,
    failed,
    // One still waiting when the account changes must not go to the new one.
    add: (todo: NewTodo) =>
      void send({
        id: crypto.randomUUID(),
        todo: { ...todo, expectedUserID: user()?.uid },
      }),
    retry: (id: string) => {
      const entry = failed().find((other) => other.id === id)
      if (!entry) return
      discard(id)
      void send(entry)
    },
    discard,
  }
}

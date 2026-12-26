import { createSignal, flush } from "solid-js"
import type { createTodo } from "@/api/todos"
import { useAuth } from "@/hooks/useAuth"
import { useCreateTodo } from "@/hooks/useTodos"

type NewTodo = Parameters<typeof createTodo>[0]
type Entry = { id: number; todo: NewTodo }

/**
 * Sends new to-dos one at a time, in the order they were typed, so the box can
 * take the next one while the last is still saving (DITTO-4462).
 */
export function useAddQueue(on: {
  onAdded: (todo: NewTodo) => void
  /** Returns true if it took the to-do back; otherwise it waits in `failed`. */
  onFailed: (todo: NewTodo) => boolean
}) {
  const { user } = useAuth()
  const create = useCreateTodo()
  const [saving, setSaving] = createSignal(false)
  const [failed, setFailed] = createSignal<Entry[]>([])
  const waiting: Entry[] = []
  let running = false
  let lastId = 0

  const send = async (entry: Entry) => {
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
          if (!on.onFailed(current.todo))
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
  const discard = (id: number) =>
    setFailed((entries) => entries.filter((entry) => entry.id !== id))

  return {
    saving,
    failed,
    // One still waiting when the account changes must not go to the new one.
    add: (todo: NewTodo) =>
      void send({
        id: ++lastId,
        todo: { ...todo, expectedUserID: user()?.uid },
      }),
    retry: (id: number) => {
      const entry = failed().find((other) => other.id === id)
      if (!entry) return
      discard(id)
      void send(entry)
    },
    discard,
  }
}

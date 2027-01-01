import { createSignal, flush } from "solid-js"
import type { TodoStatus } from "@/api/todos"

/**
 * Status changes the server hasn't answered yet, so a card can show the press
 * at once (DITTO-5188). The card keeps its place until the change is saved:
 * moving it on the press would put the next card under a double-click.
 */
export function useStatusSaves(
  save: (id: string, status: TodoStatus) => Promise<unknown>
) {
  const [wanted, setWanted] = createSignal<ReadonlyMap<string, TodoStatus>>(
    new Map()
  )
  // Read by the save loop, which must not wait for a render.
  const latest = new Map<string, TodoStatus>()
  const publish = () => {
    setWanted(new Map(latest))
    // Otherwise the save's own transition holds this back until it ends.
    flush()
  }
  return {
    /** The status pressed for this to-do, while it is being saved. */
    wanted: (id: string) => wanted().get(id),
    /**
     * Resolves to the status saved last, or undefined when the save failed or
     * an earlier press is already saving. One to-do's changes go one at a time,
     * so a quick second press can't reach the server first.
     */
    async set(id: string, status: TodoStatus): Promise<TodoStatus | undefined> {
      const saving = latest.has(id)
      latest.set(id, status)
      publish()
      if (saving) return undefined
      try {
        let sent: TodoStatus
        do {
          sent = latest.get(id)!
          await save(id, sent)
        } while (latest.get(id) !== sent)
        return sent
      } catch {
        return undefined // The mutation reports the error.
      } finally {
        latest.delete(id)
        publish()
      }
    },
  }
}

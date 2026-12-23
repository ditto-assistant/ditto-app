import { type Accessor, createEffect, createMemo, createSignal } from "solid-js"

// Leave local ranking synchronous. While a user types, keep searching the
// existing catalog and ask the server for older files after a short pause.
export function useMentionFileTerm(
  term: Accessor<string>,
  active: Accessor<boolean>
) {
  const [settled, setSettled] = createSignal("")
  createEffect(
    () => (active() ? term().trim() : ""),
    (value) => {
      if (!value) {
        setSettled("")
        return
      }
      const timer = setTimeout(() => setSettled(value), 110)
      return () => clearTimeout(timer)
    }
  )
  return createMemo(() => (active() && term().trim() ? settled() : ""))
}

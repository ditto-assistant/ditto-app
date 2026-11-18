import { type Accessor, createEffect, createSignal } from "solid-js"

/**
 * `open()`, one task late on the way up and immediate on the way down.
 *
 * A chrome toggle (the sidebar fold, the notifications bell) must commit its
 * own visible state on the click, even while unrelated query data is still
 * landing. In Solid 2 a flush that reads a node another transaction holds
 * JOINS that transaction (signals `joinFuture`, rule A15), and a refetch's
 * results are held until every render-read sibling lands: on a warm reload
 * the restored queries' refetch kept ~250 writes held for the whole slowest
 * refetch (DITTO-2802, 4 s with the conversation history held 4 s). A toggle
 * that MOUNTS query-reading content in the same flush (the notification
 * list, the folded Launcher's agent directory) is entangled with that hold,
 * so the bell's `aria-expanded` and the fold itself waited with it.
 *
 * Gate the data-backed part on this instead of on `open`: the click's flush
 * then reads only chrome state and commits at once, and the content mounts
 * in the next task, where a hold can only delay the content, behind the
 * placeholder the chrome renders meanwhile. Closing is synchronous: tearing
 * content down reads nothing.
 */
export function createDeferredOpen(open: Accessor<boolean>): Accessor<boolean> {
  const [ready, setReady] = createSignal(false)
  createEffect(open, (isOpen) => {
    if (!isOpen) {
      setReady(false)
      return
    }
    const timer = setTimeout(() => setReady(true), 0)
    return () => clearTimeout(timer)
  })
  return () => open() && ready()
}

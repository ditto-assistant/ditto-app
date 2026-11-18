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

type IdleWindow = Window & {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout: number }
  ) => number
  cancelIdleCallback?: (handle: number) => void
}

/**
 * `createDeferredOpen` for content that is cheap to keep: mounts once and
 * stays mounted, so only the first open can wait for it.
 *
 * Mounting is still never part of the toggle's own flush (see above). It
 * happens on the first idle period after setup, or one task after the first
 * open if that comes sooner, and after that the toggle flips chrome state
 * only. The owner keeps the mounted content hidden and inert while closed.
 */
export function createRetainedOpen(
  open: Accessor<boolean>,
  { idleTimeoutMs = 4000 }: { idleTimeoutMs?: number } = {}
): Accessor<boolean> {
  const [mounted, setMounted] = createSignal(false)
  // A plain flag, not the signal: Solid applies signal writes at the flush,
  // and the effects below only need to know a mount was already requested.
  let requested = false
  const mount = () => {
    if (requested) return
    requested = true
    setMounted(true)
  }
  createEffect(open, (isOpen) => {
    if (!isOpen || requested) return
    const timer = setTimeout(mount, 0)
    return () => clearTimeout(timer)
  })
  createEffect(
    () => true,
    () => {
      if (requested) return
      const idle = window as IdleWindow
      if (idle.requestIdleCallback) {
        const handle = idle.requestIdleCallback(mount, {
          timeout: idleTimeoutMs,
        })
        return () => idle.cancelIdleCallback?.(handle)
      }
      const timer = setTimeout(mount, idleTimeoutMs)
      return () => clearTimeout(timer)
    }
  )
  return mounted
}

/**
 * Run `fn` once the browser has painted the current frame: a task queued from
 * the next animation frame runs after that frame's paint. Returns a cancel.
 *
 * For a click whose visible answer is cheap (a row's selection) but whose
 * consequence is not (mounting another surface): commit the answer in the
 * click's own flush, then do the rest here, so the click paints first instead
 * of waiting for everything it causes (DITTO-2802). A hidden tab runs no
 * animation frames, so a timeout runs `fn` if no frame comes.
 */
export function afterNextPaint(
  fn: () => void,
  { fallbackMs = 100 }: { fallbackMs?: number } = {}
): () => void {
  let done = false
  let task: ReturnType<typeof setTimeout> | undefined
  const run = () => {
    if (done) return
    done = true
    cancelAnimationFrame(frame)
    clearTimeout(task)
    clearTimeout(fallback)
    fn()
  }
  const frame = requestAnimationFrame(() => {
    task = setTimeout(run, 0)
  })
  const fallback = setTimeout(run, fallbackMs)
  return () => {
    done = true
    cancelAnimationFrame(frame)
    clearTimeout(task)
    clearTimeout(fallback)
  }
}

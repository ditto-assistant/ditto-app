import { type Accessor, createEffect, createSignal, untrack } from "solid-js"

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
 * of waiting for everything it causes (DITTO-2802).
 *
 * A page that is not visible paints nothing and runs no animation frames, so
 * there `fn` runs on the next task, and a page hidden while waiting runs it at
 * once. A visible page waits for its frame however long a janky frame takes:
 * a short timeout would run `fn` before the paint it exists to wait for. The
 * last-resort timeout only covers a frame that never comes.
 */
export function afterNextPaint(
  fn: () => void,
  { lastResortMs = 2000 }: { lastResortMs?: number } = {}
): () => void {
  let done = false
  let frame: number | undefined
  let task: ReturnType<typeof setTimeout> | undefined
  let lastResort: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    done = true
    if (frame !== undefined) cancelAnimationFrame(frame)
    clearTimeout(task)
    clearTimeout(lastResort)
    document.removeEventListener("visibilitychange", onVisibility)
  }
  const run = () => {
    if (done) return
    stop()
    fn()
  }
  const onVisibility = () => {
    if (document.visibilityState !== "visible") run()
  }
  if (document.visibilityState !== "visible") {
    task = setTimeout(run, 0)
    return stop
  }
  document.addEventListener("visibilitychange", onVisibility)
  frame = requestAnimationFrame(() => {
    task = setTimeout(run, 0)
  })
  lastResort = setTimeout(run, lastResortMs)
  return stop
}

/**
 * `key()`, but a change from one key to another reaches readers only after
 * the browser has painted: until then this answers `undefined`.
 *
 * For content keyed by scope, such as Home by space. A space switch must
 * paint the new space (its name, a skeleton) on the click. Mounting the
 * space's whole surface in that same flush made the click's own task carry
 * it, and nothing could paint until it finished (DITTO-3065). Gate the keyed
 * content on this: the click unmounts the old content in its flush, the
 * owner shows its skeleton, and the new content mounts after the paint.
 *
 * The first key, and a key that comes back from `undefined`, pass at once:
 * only a change between two keys waits. The last of several quick changes
 * wins, and nothing for an earlier key ever mounts.
 */
export function createPaintedKey<T extends string | number>(
  key: Accessor<T | undefined>
): Accessor<T | undefined> {
  // A key is never a function, so this is a plain signal, not a compute.
  const [painted, setPainted] = createSignal<T | undefined>(
    untrack(key) as Exclude<T | undefined, Function>
  )
  createEffect(key, (next) => {
    const shown = untrack(painted)
    if (next === shown) return
    if (next === undefined || shown === undefined) {
      setPainted(() => next)
      return
    }
    return afterNextPaint(() => setPainted(() => next))
  })
  return () => {
    const next = key()
    const shown = painted()
    if (next === undefined) return undefined
    return shown === undefined || next === shown ? next : undefined
  }
}

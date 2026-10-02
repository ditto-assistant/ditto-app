/**
 * Run `callback` two animation frames from now, once the DOM has settled — or
 * as soon as the page is hidden. A hidden page runs no animation frames, so a
 * frame-deferred cache write (the pending→durable pair id swap) would wait
 * until the tab is shown again, and a reload in the meantime would persist the
 * client placeholder id. Nothing is painted while hidden, so there is no
 * layout to wait for. Runs at most once.
 */
export const afterLayoutSettles = (callback: () => void) => {
  let done = false
  const run = () => {
    if (done) return
    done = true
    document.removeEventListener("visibilitychange", onVisibilityChange)
    callback()
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") run()
  }
  if (document.visibilityState === "hidden") {
    run()
    return
  }
  document.addEventListener("visibilitychange", onVisibilityChange)
  requestAnimationFrame(() => requestAnimationFrame(run))
}

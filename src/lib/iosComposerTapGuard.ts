// FB-29 / DITTO-2993: on iOS native, the composer focuses itself on
// pointerdown so WKWebView does not pan the viewport. The keyboard then starts
// opening and the composer moves up with it before the tap ends. WebKit
// dispatches the tap's compatibility `mousedown`/`click` after `touchend`,
// hit-testing the ORIGINAL tap point, which by then is empty space beneath the
// lifted composer (usually `#root`). That `mousedown` blurs the editor and the
// keyboard closes again: the open-close jitter users saw.
//
// The guard swallows only that one stale pair: the first `mousedown` and
// `click` after the focusing pointerdown, only while the composer still has
// focus, and only when they land outside the composer. Any later pointerdown
// (a real second tap) or the timeout disarms it. The timeout runs from the
// finger lifting, not from the press: WebKit sends the stale pair after
// `touchend`, however long the finger rested on the composer.

const DEFAULT_TIMEOUT_MS = 800

export function armComposerTapGuard(
  composer: HTMLElement,
  options: { doc?: Document; timeoutMs?: number } = {}
): () => void {
  const doc = options.doc ?? composer.ownerDocument
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const view = doc.defaultView ?? window
  let mousedownSeen = false
  let staleMouseDownSeen = false
  let disarmed = false

  const isStale = (event: Event): boolean => {
    if (doc.activeElement !== composer) return false
    const target = event.target
    return !(target instanceof Node && composer.contains(target))
  }

  const onMouseDown = (event: MouseEvent) => {
    if (mousedownSeen) return
    mousedownSeen = true
    // preventDefault on mousedown keeps focus where it is.
    if (isStale(event)) {
      staleMouseDownSeen = true
      event.preventDefault()
    }
  }

  const onClick = (event: MouseEvent) => {
    // Only the click that completes the swallowed mousedown is stale; a click
    // with no compatibility mousedown before it (assistive technology,
    // element.click()) is a real activation.
    if (staleMouseDownSeen && isStale(event)) {
      event.preventDefault()
      event.stopPropagation()
    }
    disarm()
  }

  const onPointerDown = () => disarm()

  let timer: number | undefined
  const onRelease = () => {
    view.clearTimeout(timer)
    timer = view.setTimeout(() => disarm(), timeoutMs)
  }

  function disarm() {
    if (disarmed) return
    disarmed = true
    view.clearTimeout(timer)
    doc.removeEventListener("mousedown", onMouseDown, true)
    doc.removeEventListener("click", onClick, true)
    doc.removeEventListener("pointerdown", onPointerDown, true)
    doc.removeEventListener("pointerup", onRelease, true)
    doc.removeEventListener("pointercancel", onRelease, true)
  }

  doc.addEventListener("mousedown", onMouseDown, true)
  doc.addEventListener("click", onClick, true)
  // The arming pointerdown is already past the document capture phase, so
  // this only sees the next tap.
  doc.addEventListener("pointerdown", onPointerDown, true)
  doc.addEventListener("pointerup", onRelease, true)
  doc.addEventListener("pointercancel", onRelease, true)
  return disarm
}

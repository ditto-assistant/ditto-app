import { type Accessor, createSignal, onSettled } from "solid-js"

/**
 * Pixel companions that are on screen and can host a minimized live call's
 * controls. While at least one is visible, the call's controls grow out of
 * Pixel's side above the composer and the floating live orb dock stays
 * hidden, so the orb never sits on top of Pixel (it used to float
 * bottom-right, exactly where Pixel peeks over the composer rim).
 *
 * Visibility, not mounting, is what counts: the chat composer stays mounted
 * with `display: none` while the mobile directory or the camera is open
 * (ChatFeed `keepComposerMounted`, HomeScreen `isCameraOpen`), and a call
 * must not lose its only controls to a hidden Pixel.
 */
const [visibleHosts, setVisibleHosts] = createSignal<ReadonlySet<HTMLElement>>(
  new Set()
)

export const pixelLiveHostMounted: Accessor<boolean> = () =>
  visibleHosts().size > 0

function setHostVisible(el: HTMLElement, visible: boolean): void {
  setVisibleHosts((prev) => {
    if (prev.has(el) === visible) return prev
    const next = new Set(prev)
    if (visible) next.add(el)
    else next.delete(el)
    return next
  })
}

/**
 * Makes a `ref` that registers Pixel's element as a live host for its
 * owner's lifetime, counted only while it is visible in the viewport. Call it
 * in the component body and pass the result: `ref={pixelLiveHostRef()}`.
 */
export function pixelLiveHostRef(
  needsImmediateVisibility: Accessor<boolean> = () => true
): (el: HTMLElement) => void {
  let element: HTMLElement | undefined
  onSettled(() => {
    const el = element
    if (!el) return
    // Seed from layout right away: a composer mounted with display: none has
    // no boxes. The observer's first callback is async, and until then the
    // orb would otherwise flash over Pixel or Pixel's controls would mount
    // hidden.
    // Without a live call the observer can provide the first measurement.
    // Avoid forcing the entire new surface through layout on mount.
    if (
      typeof IntersectionObserver === "undefined" ||
      needsImmediateVisibility()
    )
      setHostVisible(el, el.getClientRects().length > 0)
    if (typeof IntersectionObserver === "undefined") {
      return () => setHostVisible(el, false)
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        setHostVisible(el, entry.isIntersecting)
      }
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      setHostVisible(el, false)
    }
  })
  return (el) => {
    element = el
  }
}

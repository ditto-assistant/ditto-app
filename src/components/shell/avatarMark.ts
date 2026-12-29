import { createEffect, createSignal } from "solid-js"

type OnScreenListener = (isIntersecting: boolean) => void

let sharedOnScreenCtor: typeof IntersectionObserver | undefined
let sharedOnScreenObserver: IntersectionObserver | undefined
const sharedOnScreenListeners = new Map<Element, OnScreenListener>()

function getSharedOnScreenObserver(): IntersectionObserver {
  if (sharedOnScreenObserver && sharedOnScreenCtor === IntersectionObserver) {
    return sharedOnScreenObserver
  }
  sharedOnScreenObserver?.disconnect()
  sharedOnScreenListeners.clear()
  sharedOnScreenCtor = IntersectionObserver
  sharedOnScreenObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry) continue
        if (entry.target) {
          sharedOnScreenListeners.get(entry.target)?.(!!entry.isIntersecting)
        } else {
          for (const notify of sharedOnScreenListeners.values()) {
            notify(!!entry.isIntersecting)
          }
        }
      }
    },
    { threshold: 0.1 }
  )
  return sharedOnScreenObserver
}

/**
 * Whether `element` is on screen, so looping motion can pause when it is
 * not. Shares a single IntersectionObserver across all mounted avatars and
 * stays true where IntersectionObserver is unavailable.
 */
export function createOnScreen(element: () => Element | undefined) {
  const [visible, setVisible] = createSignal(true)
  createEffect(element, (target) => {
    if (!target || typeof IntersectionObserver === "undefined") return
    const observer = getSharedOnScreenObserver()
    sharedOnScreenListeners.set(target, setVisible)
    observer.observe(target)
    return () => {
      sharedOnScreenListeners.delete(target)
      if (typeof observer.unobserve === "function") {
        observer.unobserve(target)
      }
      if (sharedOnScreenListeners.size === 0) {
        observer.disconnect()
        if (sharedOnScreenObserver === observer) {
          sharedOnScreenObserver = undefined
          sharedOnScreenCtor = undefined
        }
      }
    }
  })
  return visible
}

/**
 * The side of a mark centred in a `box`-pixel avatar at about `ratio` of its
 * size, chosen so the gap on each side is a whole pixel. An odd gap puts every
 * edge of the mark on a half pixel, which the browser antialiases into a soft
 * outline at 1x and 3x (DITTO-1901).
 */
export function centeredMarkSize(box: number, ratio: number): number {
  return box - 2 * Math.round((box - box * ratio) / 2)
}

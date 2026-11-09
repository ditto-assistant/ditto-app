/** Simulator-only experiment: mount a turn near the viewport and keep it
 * mounted thereafter. This deliberately does not discard interactive state. */
export function createLazyTurnMount() {
  const pending = new Map<Element, () => void>()
  let observer: IntersectionObserver | undefined
  let attached = false
  let disabled = false

  const watch = (element: Element, mount: () => void) => {
    if (disabled || (attached && !observer)) {
      mount()
      return () => {}
    }
    pending.set(element, mount)
    observer?.observe(element)
    return () => {
      pending.delete(element)
      observer?.unobserve(element)
    }
  }

  const attach = (root: HTMLElement) => {
    attached = true
    if (typeof IntersectionObserver === "undefined") {
      disabled = true
      for (const mount of pending.values()) mount()
      pending.clear()
      return () => {
        attached = false
      }
    }
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const mount = pending.get(entry.target)
          if (!mount) continue
          pending.delete(entry.target)
          observer?.unobserve(entry.target)
          mount()
        }
      },
      { root, rootMargin: "200% 0px" }
    )
    for (const element of pending.keys()) observer.observe(element)
    return () => {
      observer?.disconnect()
      observer = undefined
      attached = false
      pending.clear()
    }
  }

  const failOpen = () => {
    if (attached) return
    disabled = true
    for (const mount of pending.values()) mount()
    pending.clear()
  }
  return { watch, attach, failOpen }
}

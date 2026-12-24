export function isFocusDropped(
  extraDropped?: (active: HTMLElement) => boolean
): boolean {
  const active = document.activeElement
  if (
    !active ||
    active === document.body ||
    active === document.documentElement ||
    !(active instanceof Element) ||
    !active.isConnected ||
    active.closest("[inert]")
  ) {
    return true
  }
  return active instanceof HTMLElement
    ? (extraDropped?.(active) ?? false)
    : false
}

export function restoreFocusIfDropped(
  target: HTMLElement | null | undefined,
  options?: {
    preventScroll?: boolean
    extraDropped?: (active: HTMLElement) => boolean
  }
): boolean {
  if (!isFocusDropped(options?.extraDropped)) return false
  if (!target?.isConnected) return false
  target.focus(options?.preventScroll ? { preventScroll: true } : undefined)
  return document.activeElement === target
}

export function scheduleRestoreFocusIfDropped(
  resolveTarget: () => HTMLElement | null | undefined,
  options?: {
    preventScroll?: boolean
    extraDropped?: (active: HTMLElement) => boolean
  }
): () => void {
  const frame = requestAnimationFrame(() => {
    restoreFocusIfDropped(resolveTarget(), options)
  })
  return () => cancelAnimationFrame(frame)
}

/**
 * For a view that swaps in place: focuses the target once it mounts, and again
 * if a later remount (its queries settling) drops focus. Stops at the person's
 * next key or press, or after `windowMs`. Returns a cancel.
 */
export function holdFocusWhileDropped(
  resolveTarget: () => HTMLElement | null | undefined,
  options?: { preventScroll?: boolean; windowMs?: number }
): () => void {
  const deadline = performance.now() + (options?.windowMs ?? 5000)
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    document.removeEventListener("keydown", stop, true)
    document.removeEventListener("pointerdown", stop, true)
  }
  const watch = () => {
    if (performance.now() > deadline) {
      stop()
      return
    }
    restoreFocusIfDropped(resolveTarget(), options)
    frame = requestAnimationFrame(watch)
  }
  document.addEventListener("keydown", stop, true)
  document.addEventListener("pointerdown", stop, true)
  frame = requestAnimationFrame(watch)
  return stop
}

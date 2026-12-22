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

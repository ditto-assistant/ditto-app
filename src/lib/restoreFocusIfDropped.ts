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

/** Keys that are part of typing a letter: capitals, accents and IMEs. */
const TYPING_KEYS = new Set([
  "Shift",
  "CapsLock",
  "AltGraph",
  "Dead",
  "Process",
  "Unidentified",
])

/**
 * For a view that swaps in place: focuses the target once it mounts, and again
 * if a later remount (its queries settling) drops focus. Stops at the person's
 * next key or press, or after `windowMs`. Returns a cancel.
 *
 * With `waitThroughTyping`, letters typed before the target has focus don't end
 * the wait. Use it when the target is a text field that people type into as
 * soon as they ask for it.
 */
export function holdFocusWhileDropped(
  resolveTarget: () => HTMLElement | null | undefined,
  options?: {
    preventScroll?: boolean
    windowMs?: number
    extraDropped?: (active: HTMLElement) => boolean
    waitThroughTyping?: boolean
  }
): () => void {
  const deadline = performance.now() + (options?.windowMs ?? 5000)
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    document.removeEventListener("keydown", onKeyDown, true)
    document.removeEventListener("pointerdown", stop, true)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      options?.waitThroughTyping &&
      (event.key.length === 1 || TYPING_KEYS.has(event.key)) &&
      (!resolveTarget()?.isConnected || isFocusDropped(options.extraDropped))
    )
      return
    stop()
  }
  const watch = () => {
    if (performance.now() > deadline) {
      stop()
      return
    }
    restoreFocusIfDropped(resolveTarget(), options)
    frame = requestAnimationFrame(watch)
  }
  document.addEventListener("keydown", onKeyDown, true)
  document.addEventListener("pointerdown", stop, true)
  frame = requestAnimationFrame(watch)
  return stop
}

/**
 * For a button that its own press removes or disables: call this before the
 * state change. Moves focus to `control`, or to the text `field` when there is
 * no control. The field is only for keyboard presses, so that a tap doesn't
 * open the on-screen keyboard.
 */
export function moveFocusFromPressed(
  event: MouseEvent,
  targets: {
    control?: HTMLElement | null
    field?: HTMLElement | null
  }
): void {
  // Enter and Space fire a click with no pointer click count.
  const isKeyboard = event.detail === 0
  const target = targets.control ?? (isKeyboard ? targets.field : null)
  target?.focus({ preventScroll: !isKeyboard })
}

/**
 * For `onKeyDown` around buttons that hand focus to each other, such as Remove
 * and its Undo: without it, an Enter held down would press them in turn.
 */
export function ignoreHeldEnter(event: KeyboardEvent): void {
  if (
    event.repeat &&
    event.key === "Enter" &&
    event.target instanceof Element &&
    event.target.closest("button")
  )
    event.preventDefault()
}

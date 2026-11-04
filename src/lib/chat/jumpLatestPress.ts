/**
 * Press handling for the "Jump to latest" pills, which must leave the soft
 * keyboard as they found it.
 *
 * Open keyboard: the pill cancels `mousedown` so the composer keeps focus. A
 * press that blurs it closes the keyboard, the pill moves before the finger
 * lifts, and iOS Safari drops the click.
 *
 * Hidden keyboard: the composer can still hold DOM focus, because Android
 * Chrome keeps the field focused when Gboard is dismissed. Chrome re-shows the
 * keyboard after any tap while an editable field is focused, so a jump with
 * the focus held would summon it. For a touch press with no keyboard showing,
 * the click drops that leftover focus instead.
 */

/** Soft keyboard state as the viewport owners publish it on `<body>`. */
export const softKeyboardOpen = (): boolean =>
  document.body.classList.contains("kb-open") ||
  document.body.classList.contains("ios-keyboard-open")

const focusedEditable = (): HTMLElement | null => {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return null
  return active.matches(
    "textarea, input, [contenteditable]:not([contenteditable='false'])"
  )
    ? active
    : null
}

export interface JumpLatestPress {
  onPointerDown: (event: PointerEvent) => void
  onMouseDown: (event: MouseEvent) => void
  /** Call from the click handler, after the jump. */
  release: () => void
}

export function createJumpLatestPress(): JumpLatestPress {
  let touchPress = false
  return {
    onPointerDown: (event) => {
      touchPress = event.pointerType === "touch"
    },
    onMouseDown: (event) => event.preventDefault(),
    release: () => {
      const wasTouch = touchPress
      touchPress = false
      // A mouse or pen user is at a hardware keyboard: keep them typing.
      if (!wasTouch || softKeyboardOpen()) return
      focusedEditable()?.blur()
    },
  }
}

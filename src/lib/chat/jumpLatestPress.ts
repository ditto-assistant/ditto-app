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
 *
 * Keyboard activation: the pill is the focused element, and it unmounts once
 * the feed reaches latest, which would drop focus to `<body>` (DITTO-4100).
 * The click moves focus on to the nearest message input instead, the same
 * target as the "Skip to message input" link.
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

/** Message inputs a jump hands keyboard focus to, nearest first. */
const COMPOSER_SELECTOR =
  '[data-testid="chat-composer-textarea"], .connector-composer-field'

const focusable = (element: HTMLElement): boolean => {
  if (
    !element.isConnected ||
    element.matches(
      ":disabled, [aria-readonly='true'], [contenteditable='false']"
    ) ||
    element.closest('[aria-hidden="true"], [inert], [hidden]')
  ) {
    return false
  }
  return typeof element.checkVisibility !== "function"
    ? true
    : element.checkVisibility({ visibilityProperty: true })
}

/**
 * Move focus from a pill that is about to hide to the closest message input
 * around it, else the closest programmatic focus target (`#main-content`).
 */
export function focusAfterJump(pill: HTMLElement): void {
  let scope = pill.parentElement
  while (scope) {
    for (const input of scope.querySelectorAll<HTMLElement>(
      COMPOSER_SELECTOR
    )) {
      if (!focusable(input)) continue
      input.focus({ preventScroll: true })
      if (document.activeElement === input) return
    }
    scope = scope.parentElement
  }
  const fallback = pill.parentElement?.closest<HTMLElement>("[tabindex='-1']")
  fallback?.focus({ preventScroll: true })
}

export interface JumpLatestPress {
  onPointerDown: (event: PointerEvent) => void
  onMouseDown: (event: MouseEvent) => void
  /**
   * Call from the click handler, after the jump, with the pill. A pill that
   * holds focus was activated from the keyboard; focus moves to the message
   * input so it is not lost when the pill hides.
   */
  release: (pill?: HTMLElement | null) => void
}

export function createJumpLatestPress(): JumpLatestPress {
  let touchPress = false
  return {
    onPointerDown: (event) => {
      touchPress = event.pointerType === "touch"
    },
    onMouseDown: (event) => event.preventDefault(),
    release: (pill) => {
      const wasTouch = touchPress
      touchPress = false
      // Pointer presses never focus the pill (mousedown is cancelled above),
      // so a focused pill means Enter or Space. A touch press on a pill that
      // kept focus from earlier keyboard use stays on the touch path: moving
      // focus to the composer would summon the soft keyboard.
      if (pill && !wasTouch && document.activeElement === pill) {
        focusAfterJump(pill)
        return
      }
      // A mouse or pen user is at a hardware keyboard: keep them typing.
      if (!wasTouch || softKeyboardOpen()) return
      focusedEditable()?.blur()
    },
  }
}

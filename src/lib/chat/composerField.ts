/**
 * The composer's text field, written by one owner (DITTO-2108).
 *
 * The textarea is uncontrolled: what the user and their IME type stays in the
 * DOM, and the draft is written into the field only when the two disagree
 * (send cleared it, a draft was restored, a suggestion or mention was
 * accepted). No write ever happens while an IME composition is open. A write
 * asked for during one is held and applied at `compositionend`.
 *
 * Why: Gboard keeps the word being typed open as a composition and holds its
 * own copy of it. Clearing the field under an open composition left that copy
 * in the keyboard, which typed it back seconds later. A Pixel 8 Pro saw the
 * start of a sent message reappear 5.1 s after the send cleared the box.
 * Chrome tells the keyboard to drop its copy when it finishes the composition
 * itself, which it does when focus leaves the field. That is what
 * `commitComposition` uses.
 */

/**
 * Editable composer element surface shared by native `<textarea>` fields and
 * the TipTap rich-text composer (`ComposerRichEditor`).
 */
export type ComposerTextElement = HTMLElement & {
  value: string
  disabled?: boolean
  /** Split the rich selection without round-tripping through Markdown. */
  insertLineBreak?: () => void
  selectionStart: number | null
  selectionEnd: number | null
  setSelectionRange: (start: number, end: number) => void
}

export function isComposerTextElement(
  target: unknown
): target is ComposerTextElement {
  if (
    typeof HTMLTextAreaElement !== "undefined" &&
    target instanceof HTMLTextAreaElement
  ) {
    return true
  }
  return (
    typeof HTMLElement !== "undefined" &&
    target instanceof HTMLElement &&
    target.getAttribute("data-composer-rich-text") === "true"
  )
}

export type ComposerField = {
  /** Adopt the field and show `initial` in it. */
  attach(element: ComposerTextElement, initial: string): void
  /** True from compositionstart until compositionend on the attached field. */
  composing(): boolean
  /**
   * True when an empty write was held because an IME composition stayed open
   * and no newer user input has superseded it. Prevents callers from reading
   * stale DOM text as a fresh unsent draft on Android Gboard.
   */
  hasHeldClear(): boolean
  /**
   * The draft is now `value`; show it: now, or at compositionend if one is
   * open. A draft that did not change writes nothing, so the field keeps what
   * the user typed even if the draft signal has not caught up yet.
   */
  write(value: string, options?: { replace?: boolean }): void
  /**
   * Finish an open composition so its word is part of the value and the IME
   * has let go of it. Resolves once compositionend has fired, or after a
   * short wait if the browser did not end it (the held write then waits for
   * the real compositionend).
   */
  commitComposition(): Promise<void>
}

const COMMIT_WAIT_MS = 150

export function createComposerField(
  options: { onComposingChange?: (composing: boolean) => void } = {}
): ComposerField {
  let element: ComposerTextElement | undefined
  let open = false
  let held: string | null = null
  // True only while an empty write is held behind an open composition and no
  // newer raw input event has arrived on the field.
  let heldClearActive = false
  // The draft as last asked for, and whether the user has typed since the
  // field was adopted (until then the field must show the draft).
  let draft = ""
  let touched = false
  let endWaiters: Array<() => void> = []

  const setOpen = (next: boolean) => {
    if (open === next) return
    open = next
    options.onComposingChange?.(next)
  }

  const apply = (value: string) => {
    if (!element || element.value === value) return
    element.value = value
  }

  const onStart = () => setOpen(true)
  const onInput = () => {
    touched = true
    heldClearActive = false
  }
  const onEnd = () => {
    setOpen(false)
    heldClearActive = false
    // Applied inside compositionend, before any input event that follows it
    // (Firefox sends one), so that event already reads the held value.
    if (held !== null) {
      const value = held
      held = null
      apply(value)
    }
    const waiters = endWaiters
    endWaiters = []
    for (const resolve of waiters) resolve()
  }

  return {
    attach(next, initial) {
      if (element !== next) {
        if (element) {
          element.removeEventListener("compositionstart", onStart, true)
          element.removeEventListener("compositionend", onEnd, true)
          element.removeEventListener("input", onInput, true)
        }
        element = next
        setOpen(false)
        held = null
        heldClearActive = false
        touched = false
        next.addEventListener("compositionstart", onStart, true)
        next.addEventListener("compositionend", onEnd, true)
        next.addEventListener("input", onInput, true)
      }
      draft = initial
      if (!touched) apply(initial)
    },
    composing: () => open,
    hasHeldClear: () => open && held === "" && heldClearActive,
    write(value, options) {
      if (value === draft && !options?.replace) {
        // Unchanged draft: only an untouched field is brought back to it.
        if (!touched && !open) apply(value)
        return
      }
      draft = value
      if (open) {
        // The draft caught up with what is being composed: nothing to write,
        // and a write held earlier is older than this typing, so it goes.
        held = element?.value === value ? null : value
        heldClearActive = held === ""
        return
      }
      held = null
      heldClearActive = false
      apply(value)
    },
    async commitComposition() {
      const field = element
      if (!field || !open) return
      const ended = new Promise<void>((resolve) => endWaiters.push(resolve))
      const hadFocus = document.activeElement === field
      // There is no web API that commits a composition. Blink and WebKit
      // finish it when focus leaves the field (and Chrome then tells the IME
      // to drop its copy), so move focus out and straight back. Both happen
      // in this task, so no frame shows the field unfocused.
      field.blur()
      if (hadFocus) field.focus({ preventScroll: true })
      if (!open) return
      await Promise.race([
        ended,
        new Promise<void>((resolve) => setTimeout(resolve, COMMIT_WAIT_MS)),
      ])
    },
  }
}

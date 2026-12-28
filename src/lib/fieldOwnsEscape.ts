import { isComposingKey } from "./isComposingKey"

/**
 * Escape from inside a text field that holds text belongs to that field, not
 * to a page-level "leave" hotkey such as Settings' Escape (DITTO-4195).
 *
 * Without this, Escape in a half-written workflow description closed Settings
 * and threw the draft away, and Escape in a search box closed Settings instead
 * of clearing the search.
 */

const TEXT_INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
])

function isTextInput(element: Element): element is HTMLInputElement {
  return (
    element instanceof HTMLInputElement &&
    TEXT_INPUT_TYPES.has(element.type.toLowerCase())
  )
}

/** The editable field that `target` sits in, when it holds any text. */
export function filledTextField(
  target: EventTarget | null
): HTMLElement | null {
  if (!(target instanceof Element)) return null
  if (target instanceof HTMLTextAreaElement || isTextInput(target)) {
    if (target.disabled || target.readOnly) return null
    return target.value === "" ? null : target
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return target.textContent?.trim() ? target : null
  }
  return null
}

/**
 * Returns true when the input method or a filled field owns Escape and the
 * caller must leave the page open.
 *
 * A search box is cleared and keeps focus (browsers disagree on doing this
 * natively). Any other field keeps its text and loses focus, so a second
 * Escape reaches the page.
 */
export function yieldEscapeToFilledField(event: KeyboardEvent): boolean {
  // Candidate selection can begin before the field has any committed text.
  if (isComposingKey(event)) return true
  const field = filledTextField(event.target)
  if (!field) return false
  if (field instanceof HTMLInputElement && field.type === "search") {
    event.preventDefault()
    field.value = ""
    field.dispatchEvent(new Event("input", { bubbles: true }))
    return true
  }
  field.blur()
  return true
}

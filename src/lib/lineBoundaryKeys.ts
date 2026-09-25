/**
 * Home/End caret navigation for text fields.
 *
 * On Apple platforms the browser follows the AppKit convention and maps
 * Home/End to "scroll to beginning/end of document" instead of moving the
 * caret. Inside the composer that means a keystroke meant to jump to the start
 * of what you are typing scroll-chains out of the textarea and pages the chat
 * feed to the top or bottom. Windows and Linux already move the caret, so the
 * interception is limited to the platforms where the native behavior is wrong.
 *
 * The replacement moves the caret to the start/end of the *logical* line (the
 * run of text between newlines) rather than the wrapped visual line, which is
 * the boundary macOS itself does not offer — ⌘←/⌘→ still handle visual lines.
 * Adding Cmd/Ctrl jumps to the start/end of the whole value, and Shift extends
 * the selection instead of collapsing it.
 */

import { getPlatformInfo } from "@/lib/platform"

export type SelectionDirection = "forward" | "backward" | "none"

export interface LineBoundaryKeyInput {
  key: string
  shiftKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  value: string
  selectionStart: number
  selectionEnd: number
  selectionDirection?: SelectionDirection | null
}

export interface LineBoundarySelection {
  start: number
  end: number
  direction: SelectionDirection
}

type TextField = HTMLTextAreaElement | HTMLInputElement

const SELECTABLE_INPUT_TYPES = new Set([
  "email",
  "password",
  "search",
  "tel",
  "text",
  "url",
])

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max)

const logicalLineStart = (value: string, index: number) =>
  value.lastIndexOf("\n", index - 1) + 1

const logicalLineEnd = (value: string, index: number) => {
  const next = value.indexOf("\n", index)
  return next === -1 ? value.length : next
}

/**
 * Selection the field should end up with, or `null` when the keystroke is not
 * a Home/End caret move this module owns.
 */
export function resolveLineBoundarySelection(
  input: LineBoundaryKeyInput
): LineBoundarySelection | null {
  const toLineStart = input.key === "Home"
  if (!toLineStart && input.key !== "End") return null
  // Alt-modified Home/End has no caret meaning we want to claim.
  if (input.altKey) return null

  const { value } = input
  const start = clamp(input.selectionStart, value.length)
  const end = clamp(
    Math.max(input.selectionEnd, input.selectionStart),
    value.length
  )
  const shift = input.shiftKey === true
  const wholeValue = input.metaKey === true || input.ctrlKey === true

  // The edge that moves: with Shift the far end of an existing selection stays
  // anchored, otherwise the selection collapses onto the side being asked for.
  const focus =
    shift && start !== end
      ? input.selectionDirection === "backward"
        ? start
        : end
      : toLineStart
        ? start
        : end
  const anchor = focus === start ? end : start

  const target = wholeValue
    ? toLineStart
      ? 0
      : value.length
    : toLineStart
      ? logicalLineStart(value, focus)
      : logicalLineEnd(value, focus)

  if (!shift) {
    return { start: target, end: target, direction: "none" }
  }

  if (target === anchor) {
    return { start: target, end: target, direction: "none" }
  }

  return {
    start: Math.min(anchor, target),
    end: Math.max(anchor, target),
    direction: target < anchor ? "backward" : "forward",
  }
}

/**
 * True on the platforms whose native Home/End scrolls instead of moving the
 * caret. Elsewhere the browser already does the right thing and is left alone.
 */
export function shouldInterceptLineBoundaryKeys(): boolean {
  const { isMac, isIOS } = getPlatformInfo()
  return isMac || isIOS
}

const isTextField = (node: unknown): node is TextField => {
  if (node instanceof HTMLTextAreaElement) return true
  return (
    node instanceof HTMLInputElement &&
    SELECTABLE_INPUT_TYPES.has(node.type.toLowerCase())
  )
}

/**
 * Keydown handler for a text field: moves the caret to the line (or value)
 * boundary and stops the native scroll. Returns true when the event was
 * handled, so callers can skip their own Home/End behavior.
 */
export function handleLineBoundaryKeyDown(event: KeyboardEvent): boolean {
  if (event.isComposing) return false
  if (event.key !== "Home" && event.key !== "End") return false
  if (!shouldInterceptLineBoundaryKeys()) return false

  const field = event.currentTarget ?? event.target
  if (!isTextField(field)) return false
  if (field.selectionStart === null || field.selectionEnd === null) return false

  const next = resolveLineBoundarySelection({
    key: event.key,
    shiftKey: event.shiftKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    value: field.value,
    selectionStart: field.selectionStart,
    selectionEnd: field.selectionEnd,
    selectionDirection: field.selectionDirection ?? undefined,
  })
  if (!next) return false

  event.preventDefault()
  if (field.selectionStart !== next.start || field.selectionEnd !== next.end) {
    field.setSelectionRange(next.start, next.end, next.direction)
  }
  return true
}

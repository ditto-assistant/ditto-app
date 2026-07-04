export const MOBILE_KEYBOARD_DISMISSED_EVENT = "ditto:mobile-keyboard-dismissed"

const IOS_KEYBOARD_HEIGHT_THRESHOLD = 150

export interface IOSKeyboardStateInput {
  initialHeight: number
  viewportHeight: number
  activeElement: Element | null
  dismissedKeyboardFocus: HTMLElement | null
}

export interface IOSKeyboardStateResult {
  keyboardHeight: number
  isKeyboardOpen: boolean
  nextInitialHeight: number
  dismissedKeyboardFocus: HTMLElement | null
}

export function getEditableElement(
  element: Element | null
): HTMLElement | null {
  if (!(element instanceof HTMLElement)) return null
  if (
    element.isContentEditable ||
    element.getAttribute("contenteditable") === "true" ||
    element.getAttribute("contenteditable") === ""
  ) {
    return element
  }
  if (element instanceof HTMLInputElement) return element
  if (element instanceof HTMLTextAreaElement) return element
  if (element instanceof HTMLSelectElement) return element
  return null
}

export function evaluateIOSKeyboardState(
  input: IOSKeyboardStateInput
): IOSKeyboardStateResult {
  const keyboardHeight = Math.max(0, input.initialHeight - input.viewportHeight)
  const editableFocus = getEditableElement(input.activeElement)
  const hasDismissedFocus =
    !!editableFocus && editableFocus === input.dismissedKeyboardFocus
  const hasRecoveredViewport = keyboardHeight <= IOS_KEYBOARD_HEIGHT_THRESHOLD
  const shouldSuppressDismissedFocus =
    hasDismissedFocus && !hasRecoveredViewport
  const isKeyboardOpen =
    !!editableFocus &&
    !shouldSuppressDismissedFocus &&
    keyboardHeight > IOS_KEYBOARD_HEIGHT_THRESHOLD

  return {
    keyboardHeight,
    isKeyboardOpen,
    nextInitialHeight: isKeyboardOpen
      ? input.initialHeight
      : Math.max(input.initialHeight, input.viewportHeight),
    dismissedKeyboardFocus: shouldSuppressDismissedFocus
      ? input.dismissedKeyboardFocus
      : null,
  }
}

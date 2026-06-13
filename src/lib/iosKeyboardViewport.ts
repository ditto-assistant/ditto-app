export const IOS_KEYBOARD_TARGET_ATTRIBUTE = "data-ditto-ios-keyboard-target"
export const IOS_KEYBOARD_TARGET_SELECTOR = `[${IOS_KEYBOARD_TARGET_ATTRIBUTE}="true"]`
export const IOS_KEYBOARD_MIN_HEIGHT_PX = 120

export interface IOSKeyboardViewportInput {
  baselineHeight: number
  visualViewportHeight: number | null | undefined
  visualViewportOffsetTop?: number | null | undefined
  activeElement?: Element | null
  minKeyboardHeight?: number
}

export interface IOSKeyboardViewportState {
  hasKeyboardTargetFocus: boolean
  isKeyboardOpen: boolean
  keyboardHeight: number
  visualViewportBottom: number
  visualViewportHeight: number
}

const positiveFinite = (value: number | null | undefined): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0

export function isIOSKeyboardTargetFocused(element: Element | null): boolean {
  if (!element || typeof HTMLElement === "undefined") return false
  if (!(element instanceof HTMLElement)) return false
  return !!element.closest(IOS_KEYBOARD_TARGET_SELECTOR)
}

export function computeIOSKeyboardViewportState(
  input: IOSKeyboardViewportInput
): IOSKeyboardViewportState {
  const baselineHeight = positiveFinite(input.baselineHeight)
  const visualViewportHeight = positiveFinite(input.visualViewportHeight)
  const visualViewportOffsetTop = positiveFinite(input.visualViewportOffsetTop)
  const visualViewportBottom = visualViewportOffsetTop + visualViewportHeight
  const minKeyboardHeight =
    input.minKeyboardHeight ?? IOS_KEYBOARD_MIN_HEIGHT_PX
  const hasKeyboardTargetFocus = isIOSKeyboardTargetFocused(
    input.activeElement ?? null
  )
  const rawKeyboardHeight = Math.max(0, baselineHeight - visualViewportBottom)
  const keyboardHeight =
    hasKeyboardTargetFocus && rawKeyboardHeight >= minKeyboardHeight
      ? Math.round(rawKeyboardHeight)
      : 0

  return {
    hasKeyboardTargetFocus,
    isKeyboardOpen: keyboardHeight > 0,
    keyboardHeight,
    visualViewportBottom,
    visualViewportHeight,
  }
}

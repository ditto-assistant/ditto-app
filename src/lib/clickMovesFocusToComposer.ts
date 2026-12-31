/**
 * Whether opening a chat from this click should put the caret in the message
 * box. Only a mouse or trackpad press does. Enter, Space and screen readers
 * send a click with no press count and keep their place in the list. On a touch
 * screen, focus would open the keyboard over the chat.
 */
export const clickMovesFocusToComposer = (event: MouseEvent): boolean =>
  event.detail > 0 && !window.matchMedia("(pointer: coarse)").matches

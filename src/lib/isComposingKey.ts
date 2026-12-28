/**
 * A keystroke that belongs to an IME composition (its confirming Enter
 * included, and the legacy keyCode 229). Never treat it as a command such as
 * send, save, navigate, or dismiss.
 *
 * Some browsers report the confirming key as 229 after `isComposing` has
 * already cleared, so both signals are required.
 */
export const isComposingKey = (event: KeyboardEvent) =>
  event.isComposing || event.keyCode === 229

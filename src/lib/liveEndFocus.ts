import { ignoreHeldKey } from "./ignoreHeldKey"
import { holdFocusWhileDropped, isFocusDropped } from "./restoreFocusIfDropped"
import { isElementVisible } from "./tabbable"

const LAUNCHER = "[data-testid='live-mode-launcher']"
const COMPOSER = "[data-testid='chat-composer-textarea']"

const firstVisible = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((element) =>
    isElementVisible(element)
  )

/**
 * Call before a press or shortcut stops the call, because the call's controls
 * go away with it. Keyboard focus that was on one of them then moves to the
 * button that starts a call, or to the message box when a draft has put Send in
 * that button's place. Focus anywhere else stays. Pointer presses are left
 * alone: focusing the message box would open the on-screen keyboard.
 */
export function returnFocusAfterLiveEnd(event: UIEvent): void {
  // Key events, and the clicks that Enter and Space fire, have no click count.
  if (event.detail !== 0 || isFocusDropped()) return
  // A held Enter would otherwise start a new call.
  ignoreHeldKey()
  holdFocusWhileDropped(() => firstVisible(LAUNCHER) ?? firstVisible(COMPOSER))
}

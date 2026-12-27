import { ignoreHeldKey } from "./ignoreHeldKey"
import { holdFocusWhileDropped } from "./restoreFocusIfDropped"
import { isElementVisible } from "./tabbable"

const LAUNCHER = "[data-testid='live-mode-launcher']"
const COMPOSER = "[data-testid='chat-composer-textarea']"

const firstVisible = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((element) =>
    isElementVisible(element)
  )

/**
 * Call from an End button before the call stops, because the button goes away
 * with the call. Keyboard focus then moves to the button that starts a call,
 * or to the message box when a draft has put Send in that button's place.
 * Pointer presses are left alone: focusing the message box would open the
 * on-screen keyboard.
 */
export function returnFocusAfterLiveEnd(event: MouseEvent): void {
  if (event.detail !== 0) return
  // A held Enter would otherwise start a new call.
  ignoreHeldKey()
  holdFocusWhileDropped(() => firstVisible(LAUNCHER) ?? firstVisible(COMPOSER))
}

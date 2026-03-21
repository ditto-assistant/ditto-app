import { createSignal } from "solid-js"

/**
 * Module-level signal for tracking whether the welcome/home screen is visible.
 * Shared between ChatFeed (controls visibility) and TopBar (shows branded header).
 */
const [isHomeVisible, setHomeVisible] = createSignal(true)

export { isHomeVisible, setHomeVisible }

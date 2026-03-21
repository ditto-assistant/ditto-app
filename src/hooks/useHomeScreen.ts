import { createSignal } from "solid-js"

/**
 * isHomeVisible: read by TopBar to show branded header vs thread label.
 * Set by ChatFeed based on whether the welcome dashboard is actually rendering.
 *
 * requestHome: called by TopBar's home button. ChatFeed watches this and
 * sets wantsHome(true) in response.
 */
const [isHomeVisible, setHomeVisible] = createSignal(false)
const [homeRequested, setHomeRequested] = createSignal(false)

function requestHome() {
  setHomeRequested(true)
}

function consumeHomeRequest(): boolean {
  if (homeRequested()) {
    setHomeRequested(false)
    return true
  }
  return false
}

export { isHomeVisible, setHomeVisible, requestHome, consumeHomeRequest }

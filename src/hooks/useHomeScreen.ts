import { createSignal } from "solid-js"

/**
 * isHomeVisible: read by TopBar to show branded header vs thread label.
 * Set by ChatFeed based on whether the welcome dashboard is actually rendering.
 *
 * homeRequestCount: incremented by requestHome(), watched by ChatFeed to
 * set wantsHome(true). Using a counter avoids the boolean toggle problem
 * where setting true→false in the same effect prevents re-triggering.
 */
const [isHomeVisible, setHomeVisible] = createSignal(false)
const [homeRequestCount, setHomeRequestCount] = createSignal(0)

function requestHome() {
  setHomeRequestCount((c) => c + 1)
}

export { isHomeVisible, setHomeVisible, homeRequestCount, requestHome }

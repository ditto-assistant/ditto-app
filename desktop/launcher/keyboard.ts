/** How often an open bar looks whether it still has the keyboard. */
const LOOK_MS = 50

export interface KeyboardWatch {
  visible: () => boolean
  focused: () => boolean
  /** True while losing the keyboard must not close the bar. */
  held: () => boolean
  /** Takes Esc from the app in front, and returns what gives it back. */
  takeEscape: (pressed: () => void) => () => void
  close: () => void
}

/**
 * Closes the bar when the person clicks away, and on Esc even when another app
 * has the keyboard. Returns what ends the watch.
 *
 * It looks instead of listening. On macOS, Electron reports focus and blur when
 * a window becomes or stops being the *main* one. The bar opens over another
 * app without activating Ditto, so it only ever becomes the *key* one, and a
 * click away from it reports nothing.
 */
export function watchKeyboard(watch: KeyboardWatch): () => void {
  let had = false
  let misses = 0
  let giveBack: (() => void) | undefined
  const release = () => {
    giveBack?.()
    giveBack = undefined
  }
  const stop = () => {
    clearInterval(timer)
    release()
  }
  const timer = setInterval(() => {
    if (!watch.visible()) return stop()
    if (watch.focused()) {
      had = true
      misses = 0
      return release()
    }
    // One look can fall between two windows.
    if (++misses < 2) return
    // Speech goes on without the keyboard. What was heard then stays until the
    // person comes back to it or presses Esc.
    if (watch.held()) had = false
    if (had) {
      stop()
      watch.close()
    } else giveBack ??= watch.takeEscape(watch.close)
  }, LOOK_MS)
  return stop
}

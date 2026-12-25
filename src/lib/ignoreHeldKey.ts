/**
 * Call when a press moves focus to another control: a key that is still held
 * down would otherwise go on to press that one too. Repeats are dropped until
 * the key is released or another is pressed.
 */
export function ignoreHeldKey(): void {
  const stop = () => {
    window.removeEventListener("keydown", onKeyDown, true)
    window.removeEventListener("keyup", stop, true)
    window.removeEventListener("blur", stop)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.repeat) {
      stop()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener("keydown", onKeyDown, true)
  window.addEventListener("keyup", stop, true)
  window.addEventListener("blur", stop)
}

import { captureChatScrollState, restoreChatScrollState } from "./chat-scroll"

/** Remember reading intent before a native keyboard/composer height change.
 * ResizeObserver runs after layout, so computing bottom intent there is too
 * late. Only viewport-height changes restore; content updates and width reflow
 * remain owned by their existing anchor-preservation callers.
 */
export function createIOSFeedResizePreserver(
  container: HTMLElement,
  scope: () => unknown
) {
  let snapshot = captureChatScrollState(container)
  let width = container.clientWidth
  let currentScope = scope()
  let userInput = false
  let inputFrame: number | undefined
  const remember = () => {
    snapshot = captureChatScrollState(container)
    width = container.clientWidth
    currentScope = scope()
  }
  const movedByUser = () =>
    userInput &&
    snapshot &&
    container.scrollTop !==
      Math.min(
        snapshot.scrollTop,
        Math.max(0, container.scrollHeight - container.clientHeight)
      )
  const onScroll = () => {
    // Resizing can clamp scrollTop and dispatch scroll before RO delivery.
    // Preserve the pre-resize intent unless the reader caused that scroll.
    if (
      movedByUser() ||
      !snapshot ||
      container.clientHeight === snapshot.clientHeight
    ) {
      remember()
      userInput = false
    }
  }
  const onInput = () => {
    userInput = true
    if (inputFrame !== undefined) cancelAnimationFrame(inputFrame)
    inputFrame = requestAnimationFrame(() => {
      if (movedByUser()) remember()
      userInput = false
      inputFrame = undefined
    })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      [
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        " ",
      ].includes(event.key)
    )
      onInput()
  }
  container.addEventListener("scroll", onScroll, { passive: true })
  container.addEventListener("wheel", onInput, { passive: true })
  container.addEventListener("touchmove", onInput, { passive: true })
  container.addEventListener("keydown", onKeyDown)

  return {
    resize() {
      if (!container.isConnected) return
      // Some native scrolls publish their event after resize delivery. Actual
      // movement following input is authoritative even before that event.
      if (movedByUser()) remember()
      const height = container.clientHeight
      if (
        snapshot &&
        snapshot.clientHeight > 0 &&
        height > 0 &&
        height !== snapshot.clientHeight &&
        width === container.clientWidth &&
        currentScope === scope()
      ) {
        if (snapshot.wasAtBottom)
          restoreChatScrollState(snapshot, { container })
        else if (snapshot.anchor)
          restoreChatScrollState(snapshot, { container, mode: "anchor-only" })
        else
          container.scrollTop = Math.min(
            snapshot.scrollTop,
            Math.max(0, container.scrollHeight - height)
          )
      }
      userInput = false
      remember()
    },
    dispose() {
      if (inputFrame !== undefined) cancelAnimationFrame(inputFrame)
      container.removeEventListener("scroll", onScroll)
      container.removeEventListener("wheel", onInput)
      container.removeEventListener("touchmove", onInput)
      container.removeEventListener("keydown", onKeyDown)
    },
  }
}

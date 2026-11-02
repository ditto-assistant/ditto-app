import {
  captureChatScrollState,
  readChatScrollMetrics,
  restoreChatScrollState,
} from "./chat-scroll"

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
  let anchorFrame: number | undefined
  const anchorElement = () =>
    snapshot?.anchor
      ? Array.from(
          container.querySelectorAll<HTMLElement>(
            ".message-pair[data-message-id]"
          )
        ).find((row) => row.dataset.messageId === snapshot?.anchor?.messageId)
      : undefined
  let anchor = anchorElement()
  const remember = () => {
    if (anchorFrame !== undefined) cancelAnimationFrame(anchorFrame)
    anchorFrame = undefined
    snapshot = captureChatScrollState(container)
    anchor = anchorElement()
    width = container.clientWidth
    currentScope = scope()
  }
  const rememberScroll = () => {
    const metrics = readChatScrollMetrics(container)!
    // Keep input/bottom intent current even when resize arrives before RAF.
    // Reuse a visible anchor instead of measuring every row on each scroll.
    const anchorRect =
      anchor?.isConnected && container.contains(anchor)
        ? anchor.getBoundingClientRect()
        : undefined
    const containerRect = anchorRect
      ? container.getBoundingClientRect()
      : undefined
    snapshot = {
      ...metrics,
      anchor:
        anchorRect && containerRect
          ? {
              messageId: anchor!.dataset.messageId!,
              offsetTop: anchorRect.top - containerRect.top,
            }
          : undefined,
    }
    width = container.clientWidth
    currentScope = scope()
    if (
      anchorRect &&
      containerRect &&
      anchorRect.bottom > containerRect.top + 4 &&
      anchorRect.top < containerRect.bottom - 4
    )
      return
    // An offscreen row remains valid until the coalesced refresh chooses a new
    // visible anchor. Even a burst of fast scrolls only scans once per frame.
    if (anchorFrame !== undefined) return
    anchorFrame = requestAnimationFrame(() => {
      anchorFrame = undefined
      // A keyboard resize may land before this callback. Do not replace its
      // pre-resize intent with measurements from the new viewport.
      if (
        container.isConnected &&
        snapshot?.clientHeight === container.clientHeight &&
        width === container.clientWidth &&
        currentScope === scope()
      )
        remember()
    })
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
      if (
        snapshot?.clientHeight === container.clientHeight &&
        width === container.clientWidth &&
        currentScope === scope()
      )
        rememberScroll()
      else remember()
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
      if (anchorFrame !== undefined) cancelAnimationFrame(anchorFrame)
      container.removeEventListener("scroll", onScroll)
      container.removeEventListener("wheel", onInput)
      container.removeEventListener("touchmove", onInput)
      container.removeEventListener("keydown", onKeyDown)
    },
  }
}

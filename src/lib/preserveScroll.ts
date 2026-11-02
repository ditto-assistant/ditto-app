// getScrollParent walks up from `el` to the nearest scrollable ancestor.
export function getScrollParent(
  el: HTMLElement | null | undefined
): HTMLElement | null {
  let node = el?.parentElement
  while (node) {
    const style = getComputedStyle(node)
    if (
      /(auto|scroll|overlay)/.test(style.overflowY) &&
      node.scrollHeight > node.clientHeight
    ) {
      return node
    }
    node = node.parentElement
  }
  return null
}

// preserveScrollAcross runs `mutate`, then pins the nearest scrollable ancestor
// of `el` back to its prior scrollTop for a few frames. Some Solid + async DOM
// updates (e.g. a picker mounting and loading data) shift scroll a frame or two
// after the initial commit, so a single restore isn't enough.
export function preserveScrollAcross(
  el: HTMLElement | null | undefined,
  mutate: () => void
): void {
  const sp = getScrollParent(el)
  const top = sp?.scrollTop ?? 0
  mutate()
  if (!sp) return
  let frames = 0
  const restore = () => {
    if (sp.scrollTop !== top) sp.scrollTop = top
    if (frames++ < 6) requestAnimationFrame(restore)
  }
  requestAnimationFrame(restore)
}

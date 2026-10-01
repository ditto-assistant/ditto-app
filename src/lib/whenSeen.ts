/**
 * Call `onSeen` once an element has really been looked at: at least `ratio`
 * of it inside the viewport, in a visible tab, for `ms` without a break.
 * Returns a function that stops watching.
 *
 * Without IntersectionObserver (an old browser, a test DOM) nothing is ever
 * reported: an element is not called seen on a guess.
 */
export function whenSeen(
  el: Element,
  onSeen: () => void,
  { ratio = 0.5, ms = 1_000 }: { ratio?: number; ms?: number } = {}
): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  let inView = false
  let done = false

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  const stop = () => {
    done = true
    clear()
    observer.disconnect()
    document.removeEventListener("visibilitychange", evaluate)
  }
  function evaluate() {
    if (done) return
    if (!inView || document.visibilityState !== "visible") {
      clear()
      return
    }
    if (timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      if (done || !inView || document.visibilityState !== "visible") return
      stop()
      onSeen()
    }, ms)
  }
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1]
      inView = !!entry?.isIntersecting && entry.intersectionRatio >= ratio
      evaluate()
    },
    { threshold: [ratio] }
  )
  observer.observe(el)
  document.addEventListener("visibilitychange", evaluate)
  return stop
}

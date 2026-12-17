// Local Mac diagnostic for the first visible paragraph of the newest reply.
// Chromium reports its presentation time asynchronously. Never substitute
// observer delivery time, sidebar selection, DOM insertion or an animation tick.
const marker = "ditto-agent-reply"
const body =
  '.message-pair[data-latest-turn] [data-reply-role="assistant"] .markdown-content'
type TextPaint = PerformanceEntry & {
  identifier: string
  element: Element | null
  renderTime: number
  intersectionRect: DOMRectReadOnly
}

export function formatAgentPaint(sample: unknown): string | undefined {
  if (
    !Array.isArray(sample) ||
    sample.length !== 5 ||
    !sample.every(
      (value) => Number.isInteger(value) && value >= -1 && value <= 30000
    )
  )
    return
  const [input, frame, feed, text, paint] = sample
  return `agent-paint input=${input} frame=${frame} feed=${feed} text=${text} paint=${paint}`
}

export function observeAgentPaint(report: (sample: number[]) => void) {
  if (!PerformanceObserver.supportedEntryTypes.includes("element")) return
  let cancel: (() => void) | undefined
  document.addEventListener(
    "click",
    (event) => {
      cancel?.()
      const button =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(
              ".bot-row__open[data-agent-thread]"
            )
          : null
      const thread = button?.dataset.agentThread
      const feed = () => document.querySelector<HTMLElement>(".messages-list")
      if (!thread || feed()?.dataset.agentThread === thread) return

      const start = event.timeStamp
      const elapsed = (time = performance.now()) =>
        Math.max(0, Math.round(time - start))
      const input = elapsed()
      let frame = -1,
        mounted = -1,
        text = -1
      const marked = new Set<Element>()
      const raf = requestAnimationFrame(() => {
        frame = elapsed()
      })
      const changes = new MutationObserver(() => {
        const list = feed()
        if (list?.dataset.agentThread !== thread) return
        if (mounted < 0) mounted = elapsed()
        for (const el of list.querySelectorAll(
          body + " :is(p,li,blockquote,pre)"
        )) {
          if (marked.has(el) || !el.textContent?.trim()) continue
          el.setAttribute("elementtiming", marker)
          marked.add(el)
          if (text < 0) text = elapsed()
        }
      })
      const paints = new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries() as TextPaint[]) {
          const el = entry.element
          const rect = entry.intersectionRect
          if (
            entry.identifier !== marker ||
            entry.renderTime <= start ||
            !el ||
            !marked.has(el) ||
            !el.isConnected ||
            !el.matches(body + " *") ||
            el.closest<HTMLElement>(".messages-list")?.dataset.agentThread !==
              thread ||
            rect.width <= 0 ||
            rect.height <= 0
          )
            continue
          const hit = document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2
          )
          if (!hit || !el.contains(hit)) continue
          finish(elapsed(entry.renderTime))
          break
        }
      })
      const timeout = setTimeout(() => finish(-1), 10000)
      function finish(paint: number) {
        if (cancel !== stop) return
        stop()
        report([input, frame, mounted, text, paint])
      }
      function stop() {
        cancel = undefined
        clearTimeout(timeout)
        cancelAnimationFrame(raf)
        changes.disconnect()
        paints.disconnect()
        for (const el of marked) el.removeAttribute("elementtiming")
      }
      cancel = stop
      paints.observe({ type: "element" })
      changes.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-agent-thread", "data-latest-turn"],
      })
    },
    true
  )
}

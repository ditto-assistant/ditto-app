// Local Mac diagnostic for the first visible paragraph of the newest reply.
// Chromium reports its presentation time asynchronously. Never substitute
// observer delivery time, sidebar selection, DOM insertion or an animation tick.
const marker = "ditto-agent-reply"
const body = '[data-reply-role="assistant"] .markdown-content'

// A scheduled save may follow the last real turn. Never measure the note,
// an older answer behind a pending user turn, or a different thread.
export function replyTurn(list: Element) {
  // Timeline order can differ from page order after reconciliation.
  const rows = Array.from(list.querySelectorAll(".message-pair"))
  const latest = rows.find((row) => row.hasAttribute("data-latest-turn"))
  const activity = (row: Element) => row.querySelector(".agent-activity-note")
  if (!latest || !activity(latest)) return latest
  const turn = rows.reverse().find((row) => !activity(row))
  return turn?.querySelector(body) ? turn : undefined
}

type TextPaint = PerformanceEntry & {
  identifier: string
  element: Element | null
  renderTime: number
  paintTime?: number
  intersectionRect: DOMRectReadOnly
}

export function formatAgentPaint(sample: unknown): string | undefined {
  if (
    !Array.isArray(sample) ||
    sample.length !== 8 ||
    !sample.every(
      (value) => Number.isInteger(value) && value >= -1 && value <= 30000
    )
  )
    return
  const [input, frame, feed, text, paint, rendered, next, busy] = sample
  return `agent-paint input=${input} frame=${frame} feed=${feed} text=${text} paint=${paint} rendered=${rendered} next=${next} busy=${busy}`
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
      let next = -1
      let nextFrame: number | undefined
      const marked = new Set<Element>()
      const raf = requestAnimationFrame(() => {
        frame = elapsed()
        nextFrame = requestAnimationFrame(() => {
          next = elapsed()
        })
      })
      const changes = new MutationObserver(() => {
        const list = feed()
        if (list?.dataset.agentThread !== thread) return
        if (mounted < 0) mounted = elapsed()
        const turn = replyTurn(list)
        if (!turn) return
        for (const el of turn.querySelectorAll(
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
          const list = feed()
          if (
            entry.identifier !== marker ||
            entry.renderTime <= start ||
            !el ||
            !marked.has(el) ||
            !el.isConnected ||
            !el.matches(body + " *") ||
            list?.dataset.agentThread !== thread ||
            !replyTurn(list)?.contains(el) ||
            rect.width <= 0 ||
            rect.height <= 0
          )
            continue
          const hit = document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2
          )
          if (!hit || !el.contains(hit)) continue
          finish(
            elapsed(entry.renderTime),
            entry.paintTime ? elapsed(entry.paintTime) : -1
          )
          break
        }
      })
      const tasks: PerformanceEntry[] | undefined =
        PerformanceObserver.supportedEntryTypes.includes("longtask")
          ? []
          : undefined
      const longTasks =
        tasks &&
        new PerformanceObserver((entries) =>
          tasks.push(...entries.getEntries())
        )
      longTasks?.observe({ type: "longtask" })
      const timeout = setTimeout(() => finish(-1), 10000)
      function finish(paint: number, rendered = -1) {
        if (cancel !== stop) return
        stop()
        // Long tasks are a lower bound. Short tasks and compositor time
        // are deliberately excluded. Clip overlap to the presentation time.
        const busy =
          text < 0 || paint < 0 || !tasks
            ? -1
            : Math.round(
                tasks.reduce(
                  (ms, task) =>
                    ms +
                    Math.max(
                      0,
                      Math.min(start + paint, task.startTime + task.duration) -
                        Math.max(start + text, task.startTime)
                    ),
                  0
                )
              )
        report([input, frame, mounted, text, paint, rendered, next, busy])
      }
      function stop() {
        cancel = undefined
        clearTimeout(timeout)
        cancelAnimationFrame(raf)
        if (nextFrame !== undefined) cancelAnimationFrame(nextFrame)
        if (longTasks) tasks?.push(...longTasks.takeRecords())
        longTasks?.disconnect()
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

import type { Page } from "playwright"

/** Exercises the real viewport handlers without resizing the layout viewport.
 * Synthetic geometry does not claim a physical phone keyboard was tested. */
export async function runMobileKeyboardDock(page: Page, viewportId: string) {
  if (viewportId === "desktop") return { skipped: "mobile command drawer" }
  const composer = page.getByTestId("chat-composer-textarea")
  const draft = "Keep my draft while I scroll with the keyboard open"
  await composer.fill(draft)
  await page.waitForTimeout(250)
  const result = await page.evaluate(async (draft) => {
    const viewport = window.visualViewport!
    const initialHeight = viewport.height
    const android = document.body.classList.contains("platform-android")
    const pwa = document.body.classList.contains("platform-pwa")
    if (android && !pwa)
      throw new Error("Android PWA fixture is not standalone")
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )!
    const main = document.getElementById("main-content")!
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const drawer = document.querySelector<HTMLElement>(
      ".v2-mobile-command-region"
    )!
    const removals: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const removed of record.removedNodes) {
          for (const [name, node] of [
            ["main", main],
            ["input", input],
            ["feed", feed],
          ] as const) {
            if (removed === node || removed.contains(node)) removals.push(name)
          }
        }
      }
    })
    observer.observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
    })
    let height = initialHeight
    let offsetTop = 0
    Object.defineProperty(viewport, "height", {
      configurable: true,
      get: () => height,
    })
    Object.defineProperty(viewport, "offsetTop", {
      configurable: true,
      get: () => offsetTop,
    })
    const frames: Record<string, unknown>[] = []
    const errors: string[] = []
    input.focus({ preventScroll: true })
    for (const step of [
      {
        phase: "keyboard-open",
        height: initialHeight - 350,
        offset: 0,
        event: "resize",
        fraction: 0.45,
      },
      {
        phase: "scroll-down-panned",
        height: initialHeight - 350,
        offset: 60,
        event: "scroll",
        fraction: 0.7,
      },
      {
        phase: "scroll-bottom-panned",
        height: initialHeight - 350,
        offset: 120,
        event: "scroll",
        fraction: 1,
      },
      {
        phase: "scroll-back-panned",
        height: initialHeight - 350,
        offset: 30,
        event: "scroll",
        fraction: 0.45,
      },
      {
        phase: "partial-keyboard-close",
        height: initialHeight - 100,
        offset: 20,
        event: "resize",
        fraction: 0.7,
      },
      {
        phase: "keyboard-reopen",
        height: initialHeight - 400,
        offset: 0,
        event: "resize",
        fraction: 1,
      },
      {
        phase: "keyboard-close",
        height: initialHeight,
        offset: 0,
        event: "resize",
        fraction: 1,
      },
    ]) {
      height = step.height
      offsetTop = step.offset
      feed.scrollTop = (feed.scrollHeight - feed.clientHeight) * step.fraction
      feed.dispatchEvent(new Event("scroll"))
      viewport.dispatchEvent(new Event(step.event))
      // Read after ResizeObserver and the responsive drawer's state transition.
      await new Promise<void>((resolve) => setTimeout(resolve, 300))
      const rect = drawer.getBoundingClientRect()
      const inputRect = input.getBoundingClientRect()
      const visibleBottom = height + offsetTop
      const gap = visibleBottom - rect.bottom
      const frame = {
        phase: step.phase,
        height,
        offsetTop,
        visibleBottom,
        drawerBottom: rect.bottom,
        gap,
        inputTop: inputRect.top,
        inputBottom: inputRect.bottom,
        layoutHeight: window.innerHeight,
        focused: document.activeElement === input,
        sameInput:
          document.querySelector('[data-testid="chat-composer-textarea"]') ===
          input,
        draft: input.value,
        scrollTop: feed.scrollTop,
      }
      frames.push(frame)
      if (Math.abs(gap) > 1)
        errors.push(`${step.phase}: gap ${gap}px under composer drawer`)
      if (inputRect.top < offsetTop - 1 || inputRect.bottom > visibleBottom + 1)
        errors.push(`${step.phase}: composer outside visible viewport`)
      if (!frame.focused || !frame.sameInput || input.value !== draft)
        errors.push(`${step.phase}: composer lost focus, identity, or draft`)
    }
    observer.disconnect()
    if (removals.length) errors.push(`removed ${removals.join(", ")}`)
    return { android, pwa, frames, errors, removals }
  }, draft)
  if (result.errors.length) throw new Error(JSON.stringify(result))
  return result
}

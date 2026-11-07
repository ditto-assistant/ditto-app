import type { Page } from "playwright"

/**
 * The composer stays docked to the bottom of what is visible, focused and
 * holding its draft, while the keyboard opens, partly closes, reopens and
 * closes, and while the feed is scrolled with it open.
 *
 * iOS Safari changes only the visual viewport (it pans and shrinks it over a
 * full-height layout), so that strategy is driven by faking
 * visualViewport.height/offsetTop and runs the real ViewportModel handlers.
 *
 * Android runs with interactive-widget=resizes-content (index.html): Chrome
 * shrinks the LAYOUT viewport for the keyboard, so the visible bottom is
 * innerHeight and nothing pans. That is emulated by resizing the page's
 * viewport, the same resize Chrome performs. The old Android fixture faked a
 * visual-viewport pan over a full-height layout, a model the app no longer
 * follows by design, so it failed for a keyboard the product now handles.
 *
 * Synthetic geometry does not claim a physical phone keyboard was tested.
 */
export async function runMobileKeyboardDock(page: Page, viewportId: string) {
  if (viewportId === "desktop") return { skipped: "mobile command drawer" }
  const composer = page.getByTestId("chat-composer-textarea")
  const draft = "Keep my draft while I scroll with the keyboard open"
  await composer.fill(draft)
  await page.waitForTimeout(250)
  const android = await page.evaluate(() =>
    document.body.classList.contains("platform-android")
  )
  if (android) return runAndroidResizesContentDock(page, draft)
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
      ".mobile-command-region"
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
      // `fraction` is from the oldest loaded row. The feed is column-reverse
      // (native scrollTop 0 at the latest message, negative above it); a
      // positive value here would clamp to the latest every time.
      const max = Math.max(0, feed.scrollHeight - feed.clientHeight)
      feed.scrollTop = -(max - max * step.fraction)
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

type DockFrame = {
  phase: string
  height: number
  layoutHeight: number
  visibleBottom: number
  drawerBottom: number
  gap: number
  inputTop: number
  inputBottom: number
  keyboardOpen: boolean
  focused: boolean
  sameInput: boolean
  draft: string
  fromLatest: number
}

declare global {
  interface Window {
    __dockRemovals?: string[]
  }
}

async function runAndroidResizesContentDock(page: Page, draft: string) {
  const size = page.viewportSize()!
  const initialHeight = size.height
  const setup = await page.evaluate(() => {
    const pwa = document.body.classList.contains("platform-pwa")
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )!
    const main = document.getElementById("main-content")!
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const removals: string[] = []
    window.__dockRemovals = removals
    new MutationObserver((records) => {
      for (const record of records)
        for (const removed of record.removedNodes)
          for (const [name, node] of [
            ["main", main],
            ["input", input],
            ["feed", feed],
          ] as const)
            if (removed === node || removed.contains(node)) removals.push(name)
    }).observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
    })
    input.focus({ preventScroll: true })
    return { pwa }
  })
  if (!setup.pwa) throw new Error("Android PWA fixture is not standalone")
  const frames: DockFrame[] = []
  const errors: string[] = []
  for (const step of [
    { phase: "keyboard-open", height: initialHeight - 350, fraction: 0.45 },
    { phase: "scroll-while-open", height: initialHeight - 350, fraction: 0.7 },
    { phase: "scroll-to-latest", height: initialHeight - 350, fraction: 1 },
    { phase: "scroll-back", height: initialHeight - 350, fraction: 0.45 },
    {
      phase: "partial-keyboard-close",
      height: initialHeight - 100,
      fraction: 0.7,
    },
    { phase: "keyboard-reopen", height: initialHeight - 400, fraction: 1 },
    { phase: "keyboard-close", height: initialHeight, fraction: 1 },
  ]) {
    if (page.viewportSize()!.height !== step.height)
      await page.setViewportSize({ width: size.width, height: step.height })
    const frame = await page.evaluate(
      async ({ step, initialHeight }) => {
        const input = document.querySelector<HTMLTextAreaElement>(
          '[data-testid="chat-composer-textarea"]'
        )!
        const feed = document.querySelector<HTMLElement>(
          ".messages-scroll-view"
        )!
        const drawer = document.querySelector<HTMLElement>(
          ".mobile-command-region"
        )!
        // `fraction` is measured from the oldest loaded row, as before; the
        // feed is column-reverse, so native scrollTop is 0 at the latest
        // message and -(max) at the oldest.
        const max = Math.max(0, feed.scrollHeight - feed.clientHeight)
        feed.scrollTop = -(max - max * step.fraction)
        feed.dispatchEvent(new Event("scroll"))
        // Read after ResizeObserver and the responsive drawer's transition.
        await new Promise<void>((resolve) => setTimeout(resolve, 300))
        const viewport = window.visualViewport!
        const rect = drawer.getBoundingClientRect()
        const inputRect = input.getBoundingClientRect()
        const visibleBottom = viewport.offsetTop + viewport.height
        return {
          phase: step.phase,
          height: step.height,
          layoutHeight: window.innerHeight,
          visibleBottom,
          drawerBottom: rect.bottom,
          gap: visibleBottom - rect.bottom,
          inputTop: inputRect.top,
          inputBottom: inputRect.bottom,
          keyboardOpen: document.body.classList.contains("kb-open"),
          focused: document.activeElement === input,
          sameInput:
            document.querySelector('[data-testid="chat-composer-textarea"]') ===
            input,
          draft: input.value,
          fromLatest: Math.min(
            Math.max(0, feed.scrollHeight - feed.clientHeight),
            Math.max(0, -feed.scrollTop)
          ),
          keyboardExpected: initialHeight - step.height > 150,
        }
      },
      { step, initialHeight }
    )
    const { keyboardExpected, ...recorded } = frame
    frames.push(recorded)
    if (frame.layoutHeight !== step.height)
      errors.push(
        `${step.phase}: layout viewport ${frame.layoutHeight}px, expected the resizes-content ${step.height}px`
      )
    if (Math.abs(frame.gap) > 1)
      errors.push(`${step.phase}: gap ${frame.gap}px under composer drawer`)
    if (frame.inputTop < -1 || frame.inputBottom > frame.visibleBottom + 1)
      errors.push(`${step.phase}: composer outside visible viewport`)
    if (frame.keyboardOpen !== keyboardExpected)
      errors.push(`${step.phase}: kb-open is ${frame.keyboardOpen}`)
    if (!frame.focused || !frame.sameInput || frame.draft !== draft)
      errors.push(`${step.phase}: composer lost focus, identity, or draft`)
  }
  const removals = await page.evaluate(() => window.__dockRemovals ?? [])
  if (removals.length) errors.push(`removed ${removals.join(", ")}`)
  const result = {
    android: true,
    pwa: setup.pwa,
    model: "resizes-content",
    frames,
    errors,
    removals,
  }
  if (errors.length) throw new Error(JSON.stringify(result))
  return result
}

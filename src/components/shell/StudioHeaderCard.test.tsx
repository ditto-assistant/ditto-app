import { flush as flushSync } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import StudioHeaderCard from "./StudioHeaderCard"

const policy = vi.hoisted(() => ({ spatial: true }))
vi.mock("@/lib/interfaceMotion", () => ({
  interfaceSpatialMotionAllowed: () => policy.spatial,
  useInterfaceMotionPolicy: () => {},
}))

type DrawerName = "memory" | "notifications" | "history" | "search" | "context"
type Frame = Record<string, string | number | undefined>

class TestAnimation {
  currentTime: number | null = 0
  playState: AnimationPlayState = "running"
  onfinish: ((event: AnimationPlaybackEvent) => void) | null = null
  oncancel: ((event: AnimationPlaybackEvent) => void) | null = null
  readonly finished: Promise<TestAnimation>
  private resolveFinished!: (animation: TestAnimation) => void
  readonly effect: {
    getKeyframes: () => Frame[]
    getComputedTiming: () => { progress: number; duration: number }
  }
  cancel = vi.fn(() => {
    this.playState = "idle"
    this.oncancel?.(new Event("cancel") as AnimationPlaybackEvent)
  })
  finish = vi.fn(() => {
    if (this.playState !== "running") return
    this.currentTime = this.duration
    this.playState = "finished"
    this.onfinish?.(new Event("finish") as AnimationPlaybackEvent)
    this.resolveFinished(this)
  })
  commitStyles = vi.fn(() => {
    for (const property of ["opacity", "transform", "clipPath"]) {
      const value = this.value(property)
      if (value !== undefined) {
        this.target.style[property as "opacity" | "transform" | "clipPath"] =
          value
      }
    }
  })

  constructor(
    readonly target: HTMLElement,
    readonly frames: Frame[],
    readonly duration: number
  ) {
    this.finished = new Promise((resolve) => {
      this.resolveFinished = resolve
    })
    this.effect = {
      getKeyframes: () => frames,
      getComputedTiming: () => ({
        progress: this.progress,
        duration: this.duration,
      }),
    }
  }

  get progress(): number {
    return Math.min(1, Number(this.currentTime ?? 0) / (this.duration || 1))
  }

  value(property: string): string | undefined {
    const start = this.frames[0]?.[property]
    const end = this.frames.at(-1)?.[property]
    if (start === undefined || end === undefined) return undefined
    const a = String(start)
    const b = String(end)
    const from = a.match(/-?\d*\.?\d+/g)?.map(Number) ?? []
    const to = b.match(/-?\d*\.?\d+/g)?.map(Number) ?? []
    if (!from.length || from.length !== to.length) {
      return this.progress < 1 ? a : b
    }
    let index = 0
    return b.replace(/-?\d*\.?\d+/g, () => {
      const i = index++
      return String(from[i] + (to[i] - from[i]) * this.progress)
    })
  }
}

const originalAnimate = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "animate"
)
const animations: TestAnimation[] = []
const resizeObservers: TestResizeObserver[] = []
class TestResizeObserver {
  readonly observed = new Set<Element>()
  observe = vi.fn((element: Element) => this.observed.add(element))
  unobserve = vi.fn((element: Element) => this.observed.delete(element))
  disconnect = vi.fn(() => this.observed.clear())
  constructor(readonly callback: ResizeObserverCallback) {
    resizeObservers.push(this)
  }
  resize(element: Element): void {
    if (!this.observed.has(element)) return
    this.callback(
      [{ target: element } as ResizeObserverEntry],
      this as unknown as ResizeObserver
    )
  }
}

function runningFor(element: Element): TestAnimation[] {
  return animations.filter(
    (animation) =>
      animation.target === element && animation.playState === "running"
  )
}

function animatedStyle(element: Element, property: string): string | undefined {
  return runningFor(element).at(-1)?.value(property)
}

function translateY(transform: string): number {
  const direct = transform.match(/translateY\((-?[\d.]+)px\)/)
  if (direct) return Number(direct[1])
  const translate = transform.match(/translate(?:3d)?\([^,]+,\s*(-?[\d.]+)px/)
  return translate ? Number(translate[1]) : 0
}

function rect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    bottom: top + height,
    left: 0,
    right: 600,
    width: 600,
    height,
    toJSON: () => ({}),
  }
}

async function flush(): Promise<void> {
  // Deliver native MutationObserver callbacks, then a frame for clients that
  // coalesce resize work. Animation progress is controlled separately.
  await Promise.resolve()
  await vi.advanceTimersByTimeAsync(20)
  flushSync()
  await Promise.resolve()
}

async function finishAnimations(): Promise<void> {
  animations
    .filter((animation) => animation.playState === "running")
    .forEach((animation) => animation.finish())
  await flush()
}

function fixture() {
  const view = render(() => (
    <header
      class="shell-header"
      data-header-drawer-layout="idle"
      data-history-layout="idle"
    >
      <StudioHeaderCard />
      <div
        class="header-memory-drawer"
        data-active="false"
        data-height="240"
        inert
        aria-hidden="true"
      >
        <button>Personal memory</button>
      </div>
      <div
        class="header-notifications-drawer"
        data-active="false"
        data-height="140"
        inert
        aria-hidden="true"
      >
        <button>Read notification</button>
      </div>
      <div
        class="header-context-drawer"
        data-active="false"
        data-height="320"
        inert
        aria-hidden="true"
      >
        <button>Close chat details</button>
      </div>
      <div class="header-history-deck" data-height="54">
        <div class="header-history-panel" data-active="false">
          <button class="header-history-chip">Load older messages</button>
        </div>
      </div>
      <div class="quick-search is-header">
        <div class="quick-search-results" data-height="180">
          <button>Search result</button>
        </div>
      </div>
    </header>
  ))
  const header = view.container.querySelector<HTMLElement>("header")!
  const backing = header.querySelector<HTMLElement>(".studio-header-card")!
  const drawers: Record<DrawerName, HTMLElement> = {
    memory: header.querySelector(".header-memory-drawer")!,
    context: header.querySelector(".header-context-drawer")!,
    notifications: header.querySelector(".header-notifications-drawer")!,
    history: header.querySelector(".header-history-deck")!,
    search: header.querySelector(".quick-search-results")!,
  }
  const activate = async (name: DrawerName | null) => {
    header.dataset.headerDrawerLayout = name ?? "idle"
    header.dataset.historyLayout = name === "history" ? "history" : "idle"
    header.classList.toggle("is-search-open", name === "search")
    drawers.search.classList.toggle("has-content", name === "search")
    for (const item of ["memory", "notifications", "context"] as const) {
      drawers[item].dataset.active = String(item === name)
      drawers[item].inert = item !== name
      drawers[item].setAttribute("aria-hidden", String(item !== name))
    }
    drawers.history.querySelector<HTMLElement>(
      ".header-history-panel"
    )!.dataset.active = String(name === "history")
    await flush()
  }
  return { ...view, header, backing, drawers, activate }
}

/** The header margin a drawer reserves below it. The history deck overlays the
 * feed instead (the feed keeps a matching spacer at its top). */
function clearanceFor(
  name: DrawerName,
  view: ReturnType<typeof fixture>
): number {
  return name === "history" ? 0 : Number(view.drawers[name].dataset.height)
}

beforeEach(() => {
  policy.spatial = true
  animations.length = 0
  resizeObservers.length = 0
  vi.useFakeTimers()
  vi.stubGlobal("ResizeObserver", TestResizeObserver)
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16)
  )
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id))
  const nativeStyle = window.getComputedStyle.bind(window)
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = nativeStyle(element)
    return new Proxy(style, {
      get(target, property) {
        if (typeof property === "string") {
          const value = animatedStyle(element, property)
          if (value !== undefined) return value
        }
        const value = Reflect.get(target, property, target)
        return typeof value === "function" ? value.bind(target) : value
      },
    })
  })
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("shell-header")) return rect(20, 60)
      const height = Number(
        this.dataset.height ?? (parseFloat(this.style.height) || 0)
      )
      const transform = animatedStyle(this, "transform") ?? this.style.transform
      return rect(80 + translateY(transform), height)
    }
  )
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(60)
  vi.spyOn(HTMLElement.prototype, "clientTop", "get").mockReturnValue(0)
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return Number(this.dataset.height ?? (parseFloat(this.style.height) || 0))
    }
  )
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return Number(this.dataset.height ?? (parseFloat(this.style.height) || 0))
    }
  )
  vi.stubGlobal("Animation", TestAnimation)
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: vi.fn(function (
      this: HTMLElement,
      keyframes: Frame[],
      options: KeyframeAnimationOptions
    ) {
      const animation = new TestAnimation(
        this,
        keyframes,
        Number(options.duration ?? 0)
      )
      animations.push(animation)
      return animation as unknown as Animation
    }),
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalAnimate) {
    Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate)
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "animate")
  }
  delete document.documentElement.dataset.interfaceMotion
  delete document.documentElement.dataset.interfaceInput
})

describe("shared header card motion lifecycle", () => {
  it("keeps delayed content animations valid for short motion preferences", async () => {
    const view = fixture()
    view.header.style.setProperty("--app-motion-surface", "40ms")
    await flush()

    await view.activate("memory")

    expect(animations.length).toBeGreaterThan(0)
    expect(animations.every((animation) => animation.duration >= 0)).toBe(true)
  })

  it.each<DrawerName>([
    "memory",
    "notifications",
    "history",
    "search",
    "context",
  ])(
    "reveals %s inside the shared backing without scaling its content",
    async (name) => {
      const view = fixture()
      await flush()
      await view.activate(name)
      expect(view.header.dataset.studioCardVisible).toBe("true")
      const backing = runningFor(view.backing).at(-1)
      expect(backing).toBeDefined()
      expect(view.backing.getBoundingClientRect().bottom).toBe(80)
      const bodyMotions = animations.filter(
        (animation) =>
          animation.target === view.drawers[name] ||
          view.drawers[name].contains(animation.target)
      )
      expect(bodyMotions.length).toBeGreaterThan(0)
      for (const animation of bodyMotions) {
        expect(
          animation.frames.every(
            (frame) => !String(frame.transform ?? "").includes("scale")
          )
        ).toBe(true)
      }
      await finishAnimations()
      expect(view.backing.getBoundingClientRect().bottom).toBe(
        80 + Number(view.drawers[name].dataset.height)
      )
      expect(parseFloat(getComputedStyle(view.header).marginBottom)).toBe(
        clearanceFor(name, view)
      )
    }
  )

  it.each(["memory", "context", "history"] as const)(
    "retains the %s shared edge until exit finishes while the parent makes contents inert",
    async (name) => {
      const view = fixture()
      await flush()
      await view.activate(name)
      await finishAnimations()
      await view.activate(null)
      expect(view.header.dataset.studioCardVisible).toBe("true")
      if (name !== "history") {
        expect(view.drawers[name].inert).toBe(true)
        expect(view.drawers[name]).toHaveAttribute("aria-hidden", "true")
      }
      expect(parseFloat(getComputedStyle(view.header).marginBottom)).toBe(
        clearanceFor(name, view)
      )
      for (const animation of animations.filter(
        (item) => item.playState === "running"
      )) {
        animation.currentTime = animation.duration / 2
      }
      expect(parseFloat(getComputedStyle(view.header).marginBottom)).toBe(
        clearanceFor(name, view) / 2
      )
      await finishAnimations()
      expect(view.header.dataset.studioCardVisible).toBe("false")
      expect(parseFloat(getComputedStyle(view.header).marginBottom)).toBe(0)
    }
  )

  it.each(["memory", "context", "history"] as const)(
    "reverses an unfinished %s exit from its visible edge",
    async (name) => {
      const view = fixture()
      await flush()
      await view.activate(name)
      await finishAnimations()
      await view.activate(null)
      const closing = runningFor(view.backing).at(-1)!
      closing.currentTime = closing.duration / 2
      for (const animation of runningFor(view.header))
        animation.currentTime = animation.duration / 2
      const clearance = parseFloat(getComputedStyle(view.header).marginBottom)
      const midway = view.backing.getBoundingClientRect().bottom
      expect(midway).toBeGreaterThan(80)
      expect(midway).toBeLessThan(
        80 + Number(view.drawers[name].dataset.height)
      )
      await view.activate(name)
      expect(view.backing.getBoundingClientRect().bottom).toBeCloseTo(midway)
      expect(
        parseFloat(getComputedStyle(view.header).marginBottom)
      ).toBeCloseTo(clearance)
      expect(closing.cancel).toHaveBeenCalled()
      await finishAnimations()
      expect(view.header.dataset.studioCardVisible).toBe("true")
      expect(view.backing.getBoundingClientRect().bottom).toBe(
        80 + Number(view.drawers[name].dataset.height)
      )
    }
  )

  it("lets the history deck overlay the feed instead of resizing it", async () => {
    const view = fixture()
    await flush()
    const clearances: number[] = []
    const sample = () =>
      clearances.push(parseFloat(getComputedStyle(view.header).marginBottom))
    await view.activate("history")
    sample()
    for (const animation of runningFor(view.header))
      animation.currentTime = animation.duration / 2
    sample()
    await finishAnimations()
    sample()
    // The deck still opens in the shared backing.
    expect(view.backing.getBoundingClientRect().bottom).toBe(
      80 + Number(view.drawers.history.dataset.height)
    )
    await view.activate(null)
    sample()
    await finishAnimations()
    sample()
    // Reaching the top of a chat shows the deck and loading an older page hides
    // it again; reserving its height would move the text in the feed below.
    expect(clearances).toEqual([0, 0, 0, 0, 0])
    expect(runningFor(view.header)).toHaveLength(0)
  })

  it("does not rescan panels for history button text while still observing deck resizes", async () => {
    const view = fixture()
    await view.activate("history")
    await finishAnimations()
    const scans = vi.spyOn(view.header, "querySelectorAll")
    const button = view.header.querySelector(".header-history-chip")!
    button.append(document.createTextNode(" loading"))
    await flush()
    expect(scans).not.toHaveBeenCalled()

    const observer = resizeObservers.find((item) =>
      item.observed.has(view.drawers.history)
    )!
    view.drawers.history.dataset.height = "70"
    observer.resize(view.drawers.history)
    await flush()
    expect(scans).toHaveBeenCalled()
  })

  it("observes drawers inserted after mount and retargets when their contents grow", async () => {
    const view = fixture()
    await flush()
    view.drawers.memory.remove()
    await flush()
    expect(
      resizeObservers.every(
        (observer) => !observer.observed.has(view.drawers.memory)
      )
    ).toBe(true)
    const late = document.createElement("div")
    late.className = "header-memory-drawer"
    late.dataset.active = "true"
    late.dataset.height = "100"
    late.textContent = "Loaded memory choices"
    view.header.append(late)
    view.header.dataset.headerDrawerLayout = "memory"
    await flush()
    const observer = resizeObservers.find((item) => item.observed.has(late))
    expect(observer).toBeDefined()
    await finishAnimations()
    late.dataset.height = "220"
    observer!.resize(late)
    await flush()
    expect(runningFor(view.backing).length).toBeGreaterThan(0)
    await finishAnimations()
    expect(view.backing.getBoundingClientRect().bottom).toBe(300)
  })

  it.each([
    ["interfaceMotion", "memory"],
    ["interfaceInput", "memory"],
    ["interfaceMotion", "history"],
    ["interfaceInput", "history"],
  ] as const)(
    "settles every moving layer when %s requests immediate motion for %s",
    async (preference, name) => {
      const view = fixture()
      await flush()
      await view.activate(name)
      expect(
        animations.some((animation) => animation.playState === "running")
      ).toBe(true)
      policy.spatial = false
      document.documentElement.dataset[preference] =
        preference === "interfaceMotion" ? "reduced" : "keyboard"
      await flush()
      expect(
        animations.filter((animation) => animation.playState === "running")
      ).toHaveLength(0)
      expect(view.header.dataset.studioCardVisible).toBe("true")
      expect(parseFloat(getComputedStyle(view.header).marginBottom)).toBe(
        clearanceFor(name, view)
      )
      await view.activate(null)
      expect(view.header.dataset.studioCardVisible).toBe("false")
      expect(parseFloat(getComputedStyle(view.header).marginBottom)).toBe(0)
    }
  )

  it("cancels animation work and disconnects resize observers when unmounted", async () => {
    const view = fixture()
    await flush()
    await view.activate("history")
    const active = animations.filter(
      (animation) => animation.playState === "running"
    )
    view.unmount()
    expect(view.header.style.marginBottom).toBe("")
    expect(active.length).toBeGreaterThan(0)
    for (const animation of active) expect(animation.cancel).toHaveBeenCalled()
    for (const observer of resizeObservers)
      expect(observer.disconnect).toHaveBeenCalled()
    const count = animations.length
    view.header.dataset.headerDrawerLayout = "notifications"
    document.documentElement.dataset.interfaceInput = "keyboard"
    await flush()
    expect(animations).toHaveLength(count)
  })
})

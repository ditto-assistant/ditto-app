import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PixelAvatar, {
  PIXEL_COLORS,
  PIXEL_PROPS,
  PIXEL_SHAPES,
  pixelLookFor,
  storedPixelLook,
} from "./PixelAvatar"

class InstantImage {
  complete = true
  naturalWidth = 264
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(_value: string) {
    queueMicrotask(() => this.onload?.())
  }
}

describe("PixelAvatar", () => {
  beforeEach(() => {
    vi.stubGlobal("Image", InstantImage)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("always gives Main Ditto tide color, round shape, and no prop", () => {
    const look = pixelLookFor({
      id: "main",
      kind: "main",
      name: "Ditto",
      description: "Code writer music lawyer",
    })
    expect(look).toEqual({ color: "tide", shape: "round", prop: "none" })
  })

  it("honors explicit Pixel avatar customizations on Main Ditto and custom agents", () => {
    expect(
      pixelLookFor({
        id: "main",
        kind: "main",
        name: "Charles",
        pixelLook: { color: "coral", shape: "ears" },
      })
    ).toEqual({ color: "coral", shape: "ears", prop: "none" })

    expect(
      pixelLookFor({
        id: "a1",
        name: "Code",
        paperLook: { body: 1, tint: 4, eyewear: 1 },
        pixelLook: { color: "violet", shape: "drop" },
      })
    ).toMatchObject({ color: "violet", shape: "drop" })

    expect(storedPixelLook({ color: "rose", shape: "bean" })).toEqual({
      color: "rose",
      shape: "bean",
    })
    expect(
      storedPixelLook({ color: "neon", shape: "triangle" })
    ).toBeUndefined()
    expect(storedPixelLook({ body: 2, tint: 1 })).toBeUndefined()
  })

  it("suppresses role props when hideProp is true", () => {
    const { container } = render(() => (
      <PixelAvatar
        id="a2"
        name="Writer"
        size={64}
        pixelLook={{ color: "sky", shape: "squircle" }}
        hideProp
      />
    ))
    const root = container.querySelector(".pixel-avatar")!
    expect(root.getAttribute("data-pixel-color")).toBe("sky")
    expect(root.getAttribute("data-pixel-shape")).toBe("squircle")
    expect(root.querySelector(".pixel-avatar__prop")).toBeNull()
  })

  it("assigns role-matched outfits and colours from agent name/description", () => {
    expect(pixelLookFor({ id: "a1", name: "Code" })).toEqual({
      color: "signal",
      shape: "tall",
      prop: "hoodie",
    })
    expect(pixelLookFor({ id: "a2", name: "Writer" })).toEqual({
      color: "amber",
      shape: "squircle",
      prop: "readers",
    })
    expect(pixelLookFor({ id: "a3", name: "Inbox" })).toEqual({
      color: "violet",
      shape: "wide",
      prop: "headset",
    })
    expect(pixelLookFor({ id: "a4", name: "Legal" })).toEqual({
      color: "silver",
      shape: "round",
      prop: "tie",
    })
    expect(pixelLookFor({ id: "a5", name: "Music" })).toEqual({
      color: "coral",
      shape: "ears",
      prop: "cansmax",
    })
    expect(pixelLookFor({ id: "a6", name: "Study" })).toEqual({
      color: "sky",
      shape: "drop",
      prop: "scholar",
    })
    // Multi-word agents sharing a role keyword keep distinct colours/shapes by id.
    const a54 = pixelLookFor({ id: "archive-54", name: "Archive assistant 54" })
    const a55 = pixelLookFor({ id: "archive-55", name: "Archive assistant 55" })
    expect(a54.prop).toBe("bowtie")
    expect(a55.prop).toBe("bowtie")
    expect(a54.color !== a55.color || a54.shape !== a55.shape).toBe(true)
  })

  it("is deterministic for generic ids across the 8 colours, 7 shapes, and props", () => {
    const first = pixelLookFor({ id: "agent-alpha-42", name: "Helper" })
    const second = pixelLookFor({ id: "agent-alpha-42", name: "Helper" })
    expect(first).toEqual(second)
    expect(PIXEL_COLORS).toContain(first.color)
    expect(PIXEL_SHAPES).toContain(first.shape)
    expect(PIXEL_PROPS).toContain(first.prop)
  })

  it("respects stored legacy PaperLook tint and body indices", () => {
    const look = pixelLookFor({
      id: "agent-stored",
      name: "Custom",
      paperLook: { body: 1, tint: 4, eyewear: 1 },
    })
    expect(look.shape).toBe("squircle")
    expect(look.color).toBe("silver")
    expect(look.prop).toBe("readers")
  })

  it("pauses animations when off screen and switches to thinking face while working", () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      }
    )

    const { container } = render(() => (
      <PixelAvatar id="main" kind="main" size={40} working />
    ))
    const root = container.querySelector(".pixel-avatar")!
    expect(root.classList.contains("pixel-avatar--working")).toBe(true)
    expect(root.getAttribute("data-pixel-face")).toBe("thinking")
    expect(root.getAttribute("data-motion")).toBe("running")
    expect(root.querySelector("svg g[data-sway]")).not.toBeNull()

    report([{ isIntersecting: false }])
    flush()
    expect(root.getAttribute("data-motion")).toBe("paused")

    report([{ isIntersecting: true }])
    flush()
    expect(root.getAttribute("data-motion")).toBe("running")
  })

  it("reflects live emote mood overrides", () => {
    const { container } = render(() => (
      <PixelAvatar id="main" kind="main" size={40} mood="celebrate" />
    ))
    expect(
      container.querySelector(".pixel-avatar")?.getAttribute("data-pixel-face")
    ).toBe("joy")
  })

  it("uses minimal compact rendering at sidebar sizes and detailed props at larger sizes", () => {
    const { container: small } = render(() => (
      <PixelAvatar id="a2" name="Writer" size={36} />
    ))
    const smallRoot = small.querySelector(".pixel-avatar")!
    expect(smallRoot.getAttribute("data-pixel-tier")).toBe("compact")
    expect(smallRoot.querySelector(".pixel-avatar__prop")).toBeNull()
    expect(smallRoot.querySelector(".pixel-avatar__bits")).toBeNull()

    const { container: large } = render(() => (
      <PixelAvatar id="a2" name="Writer" size={64} />
    ))
    const largeRoot = large.querySelector(".pixel-avatar")!
    expect(largeRoot.getAttribute("data-pixel-tier")).toBe("detailed")
    expect(largeRoot.querySelector(".pixel-avatar__prop")).not.toBeNull()
    for (const avatar of [smallRoot, largeRoot]) {
      expect(avatar.querySelector(".pixel-avatar__face")).not.toBeNull()
      expect(
        avatar.querySelector(
          "pattern, stop, .pixel-avatar__bits, .pixel-avatar__halo"
        )
      ).toBeNull()
      expect(avatar.getAttribute("style")).toContain("--px-look-delay")
    }
  })

  it("burrows down into the animated MemoryOrb when departed and rises back when returning", () => {
    vi.useFakeTimers()
    const [departed, setDeparted] = createSignal(false)
    const [working, setWorking] = createSignal(false)
    const [active, setActive] = createSignal(false)

    const { container } = render(() => (
      <PixelAvatar
        id="main"
        kind="main"
        size={40}
        departed={departed()}
        working={working()}
        active={active()}
      />
    ))
    const root = container.querySelector(".pixel-avatar")!
    expect(root.classList.contains("pixel-avatar--working")).toBe(false)
    expect(root.classList.contains("pixel-avatar--active")).toBe(false)
    expect(root.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow")).toBeNull()
    expect(root.querySelector("clipPath")).toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow-well")).toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow-rim")).toBeNull()

    // Reactive Solid 2.0 array class bindings update live on prop changes.
    setWorking(true)
    setActive(true)
    flush()
    expect(root.classList.contains("pixel-avatar--working")).toBe(true)
    expect(root.classList.contains("pixel-avatar--active")).toBe(true)

    // Departing plays diving animation and mounts the animated MemoryOrb (no empty hole).
    setDeparted(true)
    flush()
    expect(root.getAttribute("data-departed")).toBe("true")
    expect(root.classList.contains("pixel-avatar--departed")).toBe(true)
    expect(root.classList.contains("pixel-avatar--diving")).toBe(true)
    const orb = root.querySelector('[data-testid="sidebar-memory-orb"]')
    expect(orb).not.toBeNull()
    expect(orb?.getAttribute("data-motion")).toBe("running")
    // Mounting the idle animation must not copy a sprite into a new canvas.
    expect(orb?.querySelector(".ditto-memory-orb-idle")?.tagName).toBe("SPAN")
    expect(orb?.querySelector("canvas:not(.ditto-memory-orb-rec)")).toBeNull()
    expect(orb?.querySelector("canvas.ditto-memory-orb-rec")).not.toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow")).not.toBeNull()
    expect(root.querySelector("clipPath")).not.toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow-well")).toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow-rim")).toBeNull()

    vi.advanceTimersByTime(320)
    flush()
    expect(root.classList.contains("pixel-avatar--diving")).toBe(true)

    vi.advanceTimersByTime(70)
    flush()
    expect(root.classList.contains("pixel-avatar--diving")).toBe(false)
    expect(
      root.querySelector('[data-testid="sidebar-memory-orb"]')
    ).not.toBeNull()

    // Returning fades out the MemoryOrb and unmounts it once Pixel rises back.
    setDeparted(false)
    flush()
    expect(root.classList.contains("pixel-avatar--departed")).toBe(false)
    expect(root.classList.contains("pixel-avatar--rising")).toBe(true)
    expect(
      root.querySelector('[data-testid="sidebar-memory-orb"]')
    ).not.toBeNull()

    vi.advanceTimersByTime(390)
    flush()
    expect(root.classList.contains("pixel-avatar--rising")).toBe(false)
    expect(root.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(root.querySelector(".pixel-avatar__burrow")).toBeNull()
    expect(root.querySelector("clipPath")).toBeNull()

    vi.useRealTimers()
  })

  it("pauses the departed MemoryOrb off-screen and respects prefers-reduced-motion", () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      }
    )

    const { container, unmount } = render(() => (
      <PixelAvatar id="custom-1" name="Writer" size={32} departed active />
    ))
    const orb = container.querySelector('[data-testid="sidebar-memory-orb"]')!
    expect(orb).not.toBeNull()
    expect(orb.getAttribute("data-motion")).toBe("running")

    report([{ isIntersecting: false }])
    flush()
    expect(orb.getAttribute("data-motion")).toBe("paused")

    report([{ isIntersecting: true }])
    flush()
    expect(orb.getAttribute("data-motion")).toBe("running")
    unmount()

    // Under prefers-reduced-motion, departing skips transition classes and keeps orb static.
    const originalMatchMedia = window.matchMedia
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    try {
      const [departed, setDeparted] = createSignal(false)
      const { container: reduced } = render(() => (
        <PixelAvatar id="main" kind="main" size={40} departed={departed()} />
      ))
      const root = reduced.querySelector(".pixel-avatar")!
      setDeparted(true)
      flush()
      expect(root.classList.contains("pixel-avatar--diving")).toBe(false)
      const staticOrb = root.querySelector('[data-testid="sidebar-memory-orb"]')
      expect(staticOrb).not.toBeNull()
      expect(staticOrb?.getAttribute("data-motion")).toBe("paused")

      setDeparted(false)
      flush()
      expect(root.classList.contains("pixel-avatar--rising")).toBe(false)
      expect(
        root.querySelector('[data-testid="sidebar-memory-orb"]')
      ).toBeNull()
    } finally {
      vi.stubGlobal("matchMedia", originalMatchMedia)
    }
  })

  it("ignores historical recall pulses on mount and defers off-screen pulses until visible", async () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const raf = vi.fn(() => 1)
    vi.stubGlobal("requestAnimationFrame", raf)
    vi.stubGlobal("cancelAnimationFrame", vi.fn())

    const [departed, setDeparted] = createSignal(true)
    const [memoryPulse, setMemoryPulse] = createSignal(4)
    const { container } = render(() => (
      <PixelAvatar
        id="main"
        kind="main"
        size={40}
        departed={departed()}
        active={departed()}
        memoryPulse={memoryPulse()}
      />
    ))
    await Promise.resolve()
    flush()

    const orb = container.querySelector('[data-testid="sidebar-memory-orb"]')!
    // Historical counter (4) present at mount must NOT trigger a recall flash.
    expect(orb.classList.contains("is-lit")).toBe(false)

    // Scroll off-screen, then emit a new recall pulse: must stay paused with no rAF.
    report([{ isIntersecting: false }])
    flush()
    raf.mockClear()
    setMemoryPulse(5)
    flush()
    expect(orb.classList.contains("is-lit")).toBe(false)
    expect(raf).not.toHaveBeenCalled()

    // Scrolling back on-screen replays the deferred recall pulse cleanly.
    report([{ isIntersecting: true }])
    flush()
    expect(orb.classList.contains("is-lit")).toBe(true)
    expect(raf).toHaveBeenCalled()

    // Pausing mid-recall cancels the loop and preserves the pulse for resume.
    report([{ isIntersecting: false }])
    flush()
    expect(orb.classList.contains("is-lit")).toBe(false)
    raf.mockClear()
    report([{ isIntersecting: true }])
    flush()
    expect(orb.classList.contains("is-lit")).toBe(true)
    expect(raf).toHaveBeenCalled()

    // Returning home, receiving a recall while hidden, and departing again
    // captures the new baseline instead of replaying a stale flash.
    vi.useFakeTimers()
    setDeparted(false)
    flush()
    vi.advanceTimersByTime(450)
    flush()
    expect(
      container.querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
    setMemoryPulse(6)
    flush()
    setDeparted(true)
    flush()
    await Promise.resolve()
    flush()
    const remountedOrb = container.querySelector(
      '[data-testid="sidebar-memory-orb"]'
    )!
    expect(remountedOrb.classList.contains("is-lit")).toBe(false)
    vi.useRealTimers()
  })

  it("does not replay a completed recall pulse after pausing and resuming", async () => {
    vi.useFakeTimers()
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    let rafCallback: FrameRequestCallback | null = null
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallback = cb
      return 1
    })
    vi.stubGlobal("cancelAnimationFrame", vi.fn())

    try {
      const [memoryPulse, setMemoryPulse] = createSignal(0)
      const { container } = render(() => (
        <PixelAvatar
          id="main"
          kind="main"
          size={40}
          departed
          active
          memoryPulse={memoryPulse()}
        />
      ))
      await Promise.resolve()
      flush()

      const orb = container.querySelector('[data-testid="sidebar-memory-orb"]')!
      setMemoryPulse(1)
      flush()
      expect(orb.classList.contains("is-lit")).toBe(true)

      // Advance the recall animation past the final frame and finish the 240ms settle timer.
      expect(rafCallback).not.toBeNull()
      rafCallback!(performance.now() + 10_000)
      vi.advanceTimersByTime(300)
      flush()
      expect(orb.classList.contains("is-lit")).toBe(false)

      // Pausing and resuming after settle must not replay the completed recall.
      report([{ isIntersecting: false }])
      flush()
      report([{ isIntersecting: true }])
      flush()
      expect(orb.classList.contains("is-lit")).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

import { readFileSync } from "node:fs"
import { render } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import PaperAvatar, {
  centeredMarkSize,
  PAPER_TINTS,
  paperLookFor,
  storedPaperLook,
} from "./PaperAvatar"

describe("PaperAvatar", () => {
  it("gives each bot a stable look derived from its id", () => {
    expect(paperLookFor("ops")).toEqual(paperLookFor("ops"))
    const looks = new Set(
      [
        "ops",
        "research",
        "coding",
        "planning",
        "launch",
        "work",
        "scratch",
      ].map((id) => JSON.stringify(paperLookFor(id)))
    )
    expect(looks.size).toBeGreaterThan(4)
  })

  it("keeps every derived look within the family", () => {
    for (let i = 0; i < 200; i++) {
      const look = paperLookFor(`agent-${i}`)
      expect(look.body).toBeLessThan(7)
      expect(look.tint).toBeLessThan(PAPER_TINTS.length)
      expect(look.eyewear).toBeLessThan(4)
      expect(look.headwear).toBeLessThan(7)
      expect(look.extra).toBeLessThan(4)
    }
  })

  it("lets a persisted look override the derived one and ignores junk", () => {
    expect(storedPaperLook({ body: 2, tint: 4, eyewear: "x" })).toEqual({
      body: 2,
      tint: 4,
      eyewear: undefined,
      headwear: undefined,
      extra: undefined,
    })
    expect(storedPaperLook("nope")).toEqual({})
    const { container } = render(() => (
      <PaperAvatar id="ops" size={36} look={{ body: 2, tint: 4 }} />
    ))
    const svg = container.querySelector("svg")!
    expect(svg).toHaveAttribute("data-body", "2")
    expect(svg).toHaveAttribute("data-tint", "carbon")
    expect(svg).toHaveAttribute("aria-hidden", "true")
  })

  it("draws the working state only while working", () => {
    const { container, unmount } = render(() => (
      <PaperAvatar id="ops" size={36} working />
    ))
    const working = container.querySelector(".paper-avatar--working")
    expect(working).not.toBeNull()
    expect(working?.querySelectorAll(".paper-avatar__tap")).toHaveLength(2)
    expect(working?.getAttribute("data-motion")).toBe("running")
    unmount()
    const idle = render(() => <PaperAvatar id="ops" size={36} />).container
    expect(idle.querySelector(".paper-avatar--working")).toBeNull()
    expect(idle.querySelector("svg.paper-avatar")).not.toBeNull()
  })
})

// DITTO-1901: avatars stay crisp on high-density screens.
// vitest runs from the repository root; jsdom's import.meta.url is not a file URL.
const css = readFileSync("src/components/shell/BotSidebar.css", "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
)
describe("PaperAvatar sharpness", () => {
  it("centres a mark on whole pixels at every avatar size", () => {
    for (let box = 16; box <= 96; box++)
      for (const ratio of [0.6, 0.62, 0.78]) {
        const mark = centeredMarkSize(box, ratio)
        expect((box - mark) % 2, `${box}px at ${ratio}`).toBe(0)
        expect(Math.abs(mark - box * ratio)).toBeLessThanOrEqual(1)
      }
  })

  it("draws the working face on whole pixels and rocks it inside the SVG", () => {
    for (const size of [24, 28, 32, 36, 40, 56]) {
      const { container, unmount } = render(() => (
        <PaperAvatar id="ops" size={size} working />
      ))
      const body = container.querySelector<HTMLElement>(".paper-avatar__body")!
      for (const value of [body.style.left, body.style.width])
        expect(Number.isInteger(parseFloat(value)), `${size}: ${value}`).toBe(
          true
        )
      const svg = body.querySelector("svg")!
      expect(svg.getAttribute("width")).toBe(
        String(parseFloat(body.style.width))
      )
      // The moving part is an SVG group, repainted as vectors; no HTML box
      // inside the avatar is the motion target.
      const sway = svg.querySelector(":scope > g[data-sway]")
      expect(sway).not.toBeNull()
      expect(container.querySelectorAll("[data-sway]")).toHaveLength(1)
      unmount()
    }
  })

  it("rocks with 2D transforms only, on SVG groups only", () => {
    // A 3D transform or a transformed HTML box is composited as a bitmap and
    // resampled each frame: that is the blur this guards against.
    const keyframes = css.slice(css.indexOf("@keyframes paper-work-body"))
    const body = keyframes.slice(0, keyframes.indexOf("@keyframes", 1))
    expect(body).toMatch(/transform:/)
    expect(body).not.toMatch(
      /rotate[XYZ]|rotate3d|matrix3d|perspective|translate[Z3]|scale[Z3]/i
    )
    const users = [
      ...css.matchAll(/([^{}]+)\{[^}]*animation:\s*paper-work-body/g),
    ]
    expect(users.length).toBeGreaterThan(0)
    for (const [, selector] of users)
      for (const part of selector.split(","))
        expect(part.trim(), "animated selector").toMatch(/\[data-sway\]$/)
    expect(css).not.toMatch(/perspective\s*:/)
  })

  it("stops every sway for reduced motion", () => {
    // The reduced-motion override must name each animated selector itself; a
    // broader `*` rule loses to the more specific rule that starts it.
    const stop = [...css.matchAll(/([^{}]+)\{\s*animation:\s*none/g)].find(
      ([, selector]) => selector.includes(".paper-avatar--working *")
    )
    expect(stop).toBeDefined()
    const stopped = stop![1].split(",").map((part) => part.trim())
    const animated = [
      ...css.matchAll(/([^{}]+)\{[^}]*animation:\s*paper-work-body/g),
    ].flatMap(([, selector]) => selector.split(",").map((part) => part.trim()))
    expect(animated.length).toBeGreaterThan(0)
    for (const selector of animated) expect(stopped).toContain(selector)
  })

  it("shares one IntersectionObserver across mounted working avatars and disconnects when all unmount", () => {
    let constructed = 0
    let disconnects = 0
    const observed = new Set<Element>()
    let report: (
      entries: Array<{ target?: Element; isIntersecting: boolean }>
    ) => void = () => {}

    class TrackingObserver {
      constructor(cb: typeof report) {
        constructed += 1
        report = cb
      }
      observe(el: Element) {
        observed.add(el)
      }
      unobserve(el: Element) {
        observed.delete(el)
      }
      disconnect() {
        disconnects += 1
        observed.clear()
      }
    }

    const prev = globalThis.IntersectionObserver
    globalThis.IntersectionObserver =
      TrackingObserver as unknown as typeof IntersectionObserver
    try {
      const a = render(() => <PaperAvatar id="shared-a" working size={32} />)
      const b = render(() => <PaperAvatar id="shared-b" working size={32} />)
      expect(constructed).toBe(1)
      expect(observed.size).toBe(2)

      const elA = a.container.querySelector(".paper-avatar--working")!
      const elB = b.container.querySelector(".paper-avatar--working")!
      report([{ target: elA, isIntersecting: false }])
      flush()
      expect(elA.getAttribute("data-motion")).toBe("paused")
      expect(elB.getAttribute("data-motion")).toBe("running")

      a.unmount()
      expect(disconnects).toBe(0)
      expect(observed.size).toBe(1)

      b.unmount()
      expect(disconnects).toBe(1)
      expect(observed.size).toBe(0)
    } finally {
      globalThis.IntersectionObserver = prev
    }
  })
})

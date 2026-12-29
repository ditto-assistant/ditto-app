import { readFileSync } from "node:fs"
import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { centeredMarkSize, createOnScreen } from "./avatarMark"
import { storedPaperLook } from "./storedPaperLook"

it("reads a stored look and ignores junk", () => {
  expect(storedPaperLook({ body: 2, tint: 4, eyewear: "x" })).toEqual({
    body: 2,
    tint: 4,
    eyewear: undefined,
    headwear: undefined,
    extra: undefined,
  })
  expect(storedPaperLook("nope")).toEqual({})
})

// DITTO-1901: avatars stay crisp on high-density screens.
describe("avatar mark sharpness", () => {
  // vitest runs from the repository root; jsdom's import.meta.url is not a file URL.
  const css = readFileSync(
    "src/components/shell/BotSidebar.css",
    "utf8"
  ).replace(/\/\*[\s\S]*?\*\//g, "")
  const animated = [
    ...css.matchAll(/([^{}]+)\{[^}]*animation:\s*agent-mark-sway/g),
  ].flatMap(([, selector]) => selector.split(",").map((part) => part.trim()))

  it("centres a mark on whole pixels at every avatar size", () => {
    for (let box = 16; box <= 96; box++)
      for (const ratio of [0.6, 0.62, 0.78]) {
        const mark = centeredMarkSize(box, ratio)
        expect((box - mark) % 2, `${box}px at ${ratio}`).toBe(0)
        expect(Math.abs(mark - box * ratio)).toBeLessThanOrEqual(1)
      }
  })

  it("rocks with 2D transforms only, on SVG groups only", () => {
    // A 3D transform or a transformed HTML box is composited as a bitmap and
    // resampled each frame: that is the blur this guards against.
    const keyframes = css.slice(css.indexOf("@keyframes agent-mark-sway"))
    const body = keyframes.slice(0, keyframes.indexOf("@media"))
    expect(body).toMatch(/transform:/)
    expect(body).not.toMatch(
      /rotate[XYZ]|rotate3d|matrix3d|perspective|translate[Z3]|scale[Z3]/i
    )
    expect(animated.length).toBeGreaterThan(0)
    for (const selector of animated) expect(selector).toMatch(/\[data-sway\]$/)
    expect(css).not.toMatch(/perspective\s*:/)
  })

  it("stops every sway for reduced motion", () => {
    // The override must name each animated selector itself; a broader rule
    // loses to the more specific rule that starts it.
    const stopped = [
      ...css.matchAll(/([^{}]+)\{\s*animation:\s*none/g),
    ].flatMap(([, selector]) => selector.split(",").map((part) => part.trim()))
    for (const selector of animated) expect(stopped).toContain(selector)
  })
})

describe("createOnScreen", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("shares one IntersectionObserver and disconnects after the last avatar", () => {
    let constructed = 0
    let disconnects = 0
    const observed = new Set<Element>()
    let report: (
      entries: Array<{ target?: Element; isIntersecting: boolean }>
    ) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          constructed += 1
          report = callback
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
    )
    const Probe = () => {
      const [root, setRoot] = createSignal<HTMLElement>()
      const visible = createOnScreen(root)
      return <i ref={setRoot} data-visible={String(visible())} />
    }
    const a = render(() => <Probe />)
    const b = render(() => <Probe />)
    expect(constructed).toBe(1)
    expect(observed.size).toBe(2)

    const elA = a.container.querySelector("i")!
    const elB = b.container.querySelector("i")!
    report([{ target: elA, isIntersecting: false }])
    flush()
    expect(elA.dataset.visible).toBe("false")
    expect(elB.dataset.visible).toBe("true")

    a.unmount()
    expect(disconnects).toBe(0)
    expect(observed.size).toBe(1)
    b.unmount()
    expect(disconnects).toBe(1)
  })
})

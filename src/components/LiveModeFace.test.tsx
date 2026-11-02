/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import LiveModeFace, {
  liveModeFaceClass,
  type LiveModeFaceState,
  liveModeMouthShape,
} from "./LiveModeFace"

afterEach(() => cleanup())

describe("LiveModeFace", () => {
  it.each([
    ["idle", null],
    ["connecting", "is-loading"],
    ["reconnecting", "is-loading"],
    ["listening", "is-intrigued"],
    ["speaking", "is-speaking"],
    ["tool_calling", "is-loading"],
    ["resume_unavailable", "is-surprised"],
  ] satisfies [LiveModeFaceState, string | null][])(
    "maps %s to the authored Paper Ditto state",
    (state, expected) => {
      expect(liveModeFaceClass(state)).toBe(expected)
    }
  )

  it("maps assistant output amplitude to a bounded mouth shape", () => {
    expect(liveModeMouthShape(0)).toEqual({ open: 0, wide: 1 })

    const quiet = liveModeMouthShape(0.04)
    const loud = liveModeMouthShape(0.4)

    expect(quiet.open).toBeGreaterThan(0)
    expect(loud.open).toBeGreaterThan(quiet.open)
    expect(loud.open).toBeLessThanOrEqual(1)
    expect(loud.wide).toBeLessThanOrEqual(1)
  })

  it("keeps one face mounted while live audio drives its mouth", () => {
    const [state, setState] = createSignal<LiveModeFaceState>("listening")
    const [amplitude, setAmplitude] = createSignal(0)
    const { container } = render(() => (
      <LiveModeFace state={state()} amplitude={amplitude()} />
    ))
    const face = container.querySelector<SVGSVGElement>("svg.paperditto")

    expect(face).toBeTruthy()
    expect(face).toHaveClass("is-intrigued")

    setState("speaking")
    setAmplitude(0.2)
    flush()

    expect(container.querySelector("svg.paperditto")).toBe(face)
    expect(face).toHaveClass("is-speaking")
    expect(face).not.toHaveClass("is-intrigued")
    expect(
      Number(face?.style.getPropertyValue("--pd-mouth-open"))
    ).toBeGreaterThan(0)
    expect(
      Number(face?.style.getPropertyValue("--pd-mouth-wide"))
    ).toBeLessThanOrEqual(1)

    setAmplitude(0)
    flush()
    expect(face?.style.getPropertyValue("--pd-mouth-open")).toBe("0")
  })
})

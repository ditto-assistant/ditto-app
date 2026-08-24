/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import LiveModeFace, {
  liveModeFaceClass,
  type LiveModeFaceState,
} from "./LiveModeFace"

afterEach(() => cleanup())

describe("LiveModeFace", () => {
  it.each([
    ["idle", null],
    ["connecting", "is-loading"],
    ["reconnecting", "is-loading"],
    ["listening", "is-intrigued"],
    ["speaking", "is-talking"],
    ["tool_calling", "is-loading"],
    ["resume_unavailable", "is-surprised"],
  ] satisfies [LiveModeFaceState, string | null][])(
    "maps %s to the authored Paper Ditto state",
    (state, expected) => {
      expect(liveModeFaceClass(state)).toBe(expected)
    }
  )

  it("keeps one face mounted while the authored talking track animates its mouth", () => {
    const [state, setState] = createSignal<LiveModeFaceState>("listening")
    const { container } = render(() => <LiveModeFace state={state()} />)
    const face = container.querySelector<SVGSVGElement>("svg.paperditto")

    expect(face).toBeTruthy()
    expect(face).toHaveClass("is-intrigued")

    setState("speaking")

    expect(container.querySelector("svg.paperditto")).toBe(face)
    expect(face).toHaveClass("is-talking")
    expect(face).not.toHaveClass("is-intrigued")
    expect(face?.style.getPropertyValue("--pd-mouth-open")).toBe("")
    expect(face?.style.getPropertyValue("--pd-mouth-wide")).toBe("")
  })
})

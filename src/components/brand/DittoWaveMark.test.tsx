/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import {
  DittoWaveGlyph,
  DittoWaveWordmark,
} from "@/components/brand/DittoWaveMark"

afterEach(() => cleanup())

describe("DittoWaveGlyph", () => {
  it("uses two punched round eyes and a round-ended bowl", () => {
    const { container } = render(() => <DittoWaveGlyph />)

    expect(screen.getByRole("img", { name: "Ditto" })).toBeTruthy()
    expect(container.querySelectorAll(".ditto-wave-eye")).toHaveLength(2)
    expect(container.querySelectorAll(".ditto-wave-infill")).toHaveLength(1)
    expect(container.querySelector("rect")).toBeNull()
    expect(container.querySelector(".ditto-wave-bowl")).toBeTruthy()
  })
})

describe("DittoWaveWordmark", () => {
  it("keeps both t letters as the approved unified silhouette behind draw masks", () => {
    const { container } = render(() => <DittoWaveWordmark />)
    const letters = [...container.querySelectorAll(".ditto-wave-t")]
    const maskStrokes = [
      ...container.querySelectorAll(".ditto-wave-t-mask-stroke"),
    ]

    expect(letters).toHaveLength(2)
    expect(letters[0].getAttribute("d")).toBe(letters[1].getAttribute("d"))
    expect(letters[0].getAttribute("d")).toContain(
      "M 114.17 10.55 A 6.355 6.355"
    )
    expect(letters[0].getAttribute("d")).not.toContain("H 127.33")
    expect(letters[0].classList.contains("ditto-wave-letter")).toBe(true)
    expect(letters[0].classList.contains("ditto-wave-stroke")).toBe(false)
    expect(letters.every((letter) => letter.hasAttribute("mask"))).toBe(true)
    expect(maskStrokes).toHaveLength(2)
    expect(maskStrokes[0].getAttribute("d")).toBe(
      maskStrokes[1].getAttribute("d")
    )
    expect(maskStrokes[0].getAttribute("d")).toBe(
      "M 104.435 27.72 H 124.175 M 114.17 16.905 V 66.675"
    )
    expect(maskStrokes[1].hasAttribute("transform")).toBe(false)
    expect(letters[1].parentElement?.getAttribute("transform")).toBe(
      "translate(39.22 0)"
    )
    expect(maskStrokes[0].getAttribute("pathLength")).toBe("1")
    expect(container.querySelectorAll(".ditto-wave-infill")).toHaveLength(0)
    expect(container.querySelector(".ditto-foot")).toBeNull()
    expect(container.querySelector(".ditto-t1-stem")).toBeNull()
  })

  it("applies the wave assembly state", () => {
    const { container } = render(() => <DittoWaveWordmark animateIn />)

    expect(
      container.querySelector("svg")?.classList.contains("is-assembling")
    ).toBe(true)
  })
})

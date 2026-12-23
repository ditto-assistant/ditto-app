/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import {
  LiveFaceWordmarkMorph,
  LiveModeFaceMark,
} from "@/components/brand/LiveFaceWordmarkMorph"

afterEach(() => cleanup())

describe("LiveModeFaceMark", () => {
  it("renders the static Live Mode face used by wave-grid logo assets", () => {
    const { container } = render(() => <LiveModeFaceMark />)

    expect(screen.getByRole("img", { name: "Ditto" })).toBeTruthy()
    expect(
      container.querySelector(".ditto-live-wordmark-morph__paper")
    ).toBeTruthy()
    expect(
      container.querySelector(".ditto-live-wordmark-morph__outline")
    ).toBeTruthy()
    expect(
      container.querySelectorAll(".ditto-live-wordmark-morph__eye")
    ).toHaveLength(2)
    expect(
      container.querySelectorAll(".ditto-live-wordmark-morph__glint")
    ).toHaveLength(2)
    expect(
      container.querySelector(".ditto-live-wordmark-morph__smile")
    ).toBeTruthy()
    expect(container.querySelector(".ditto-wave-round-glyph")).toBeNull()
  })
})

describe("LiveFaceWordmarkMorph", () => {
  it("uses the asset-kit face-to-wordmark choreography without a wave layer", () => {
    const { container } = render(() => <LiveFaceWordmarkMorph />)

    expect(container.querySelector(".is-animating")).toBeTruthy()
    expect(
      container.querySelector(".ditto-live-wordmark-morph__face")
    ).toBeTruthy()
    expect(
      container.querySelector(".ditto-live-wordmark-morph__wordmark")
    ).toBeTruthy()
    expect(container.querySelector("canvas")).toBeNull()
  })
})

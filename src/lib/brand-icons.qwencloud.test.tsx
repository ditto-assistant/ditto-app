import { render } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { SiQwenCloud } from "./brand-icons"

describe("SiQwenCloud", () => {
  it("renders the official 6-petal QwenCloud symbol using currentColor", () => {
    const { container } = render(() => <SiQwenCloud />)
    const img = container.querySelector("[role=img]")
    expect(img?.getAttribute("aria-label")).toBe("QwenCloud logo")
    const svg = container.querySelector("svg")
    expect(svg?.getAttribute("viewBox")).toBe("-0.92 -0.5 29 29")
    const paths = container.querySelectorAll("svg path")
    expect(paths).toHaveLength(6)
    for (const path of paths) {
      expect(path.getAttribute("fill")).toBe("currentColor")
      expect((path.getAttribute("d") ?? "").length).toBeGreaterThan(100)
    }
  })
})

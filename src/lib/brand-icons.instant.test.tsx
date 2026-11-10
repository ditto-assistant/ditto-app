import { render } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { SiInstant } from "./brand-icons"

describe("SiInstant", () => {
  // The mark is Instant's official symbol (instantnetwork.ai favicon). Its
  // <path> must carry exactly one d attribute: innerHTML keeps only the first
  // of duplicate attributes, so a stray d="A" would erase the shape.
  it("renders the official Instant symbol path", () => {
    const { container } = render(() => <SiInstant />)
    const paths = container.querySelectorAll("svg path")
    expect(paths).toHaveLength(1)
    const d = paths[0].getAttribute("d") ?? ""
    expect(d.startsWith("M159.104 0C184.713")).toBe(true)
    expect(d.endsWith("V101.343Z")).toBe(true)
    expect(paths[0].getAttribute("fill")).toBe("currentColor")
    expect(container.querySelector("svg")?.getAttribute("viewBox")).toBe(
      "0 0 262 213"
    )
  })
})

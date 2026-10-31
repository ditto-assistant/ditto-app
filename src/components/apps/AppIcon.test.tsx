import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import AppIcon from "./AppIcon"

afterEach(cleanup)

const initialOf = (container: HTMLElement) =>
  container.querySelector("[data-app-icon-initial]")?.textContent ?? null

describe("AppIcon", () => {
  it("renders a plain lazy image when no label is given", () => {
    const { container } = render(() => (
      <AppIcon url="https://example.test/logo.svg" alt="" />
    ))
    const img = container.querySelector("img")
    expect(img?.getAttribute("src")).toBe("https://example.test/logo.svg")
    expect(img?.getAttribute("loading")).toBe("lazy")
    expect(initialOf(container)).toBeNull()
  })

  it("shows the app's initial until the logo has loaded, then only the logo", () => {
    const { container } = render(() => (
      <AppIcon
        url="https://example.test/linear.svg"
        alt=""
        fallbackLabel="Linear"
        loading="eager"
      />
    ))
    const img = container.querySelector("img")!
    expect(img.getAttribute("loading")).toBe("eager")
    // Before the image loads the tile must not be an empty grey square.
    expect(initialOf(container)).toBe("L")
    expect(img.className).toContain("opacity-0")

    fireEvent.load(img)
    flush()
    expect(initialOf(container)).toBeNull()
    expect(container.querySelector("img")?.className).not.toContain("opacity-0")
  })

  it("shows the app's initial when the logo fails to load", () => {
    const { container } = render(() => (
      <AppIcon
        url="https://example.test/broken.svg"
        alt=""
        fallbackLabel="notion"
      />
    ))
    fireEvent.error(container.querySelector("img")!)
    flush()
    expect(container.querySelector("img")).toBeNull()
    expect(initialOf(container)).toBe("N")
  })

  it("shows the app's initial when there is no logo URL", () => {
    const { container } = render(() => (
      <AppIcon url="" alt="" fallbackLabel="Linear" />
    ))
    expect(container.querySelector("img")).toBeNull()
    expect(initialOf(container)).toBe("L")
  })

  it("keeps a full Unicode code point in a fallback initial", () => {
    const { container } = render(() => (
      <AppIcon url="" alt="" fallbackLabel="🚀 Launch" />
    ))
    expect(initialOf(container)).toBe("🚀")
  })

  it("keeps the generic glyph when there is no URL and no label", () => {
    const { container } = render(() => <AppIcon url="" alt="" />)
    expect(initialOf(container)).toBeNull()
    expect(container.querySelector("svg")).not.toBeNull()
  })
})

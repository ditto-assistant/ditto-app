import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import AppIcon from "./AppIcon"

afterEach(cleanup)

describe("AppIcon", () => {
  it("renders the logo image when a URL is given", () => {
    const { container } = render(() => (
      <AppIcon
        url="https://example.test/linear.svg"
        alt=""
        fallbackLabel="Linear"
      />
    ))
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.test/linear.svg"
    )
    expect(container.querySelector("[data-app-icon-initial]")).toBeNull()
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
    expect(
      container.querySelector("[data-app-icon-initial]")?.textContent
    ).toBe("N")
  })

  it("shows the app's initial when there is no logo URL", () => {
    const { container } = render(() => (
      <AppIcon url="" alt="" fallbackLabel="Linear" />
    ))
    expect(
      container.querySelector("[data-app-icon-initial]")?.textContent
    ).toBe("L")
  })

  it("keeps the generic glyph when no label is given", () => {
    const { container } = render(() => <AppIcon url="" alt="" />)
    expect(container.querySelector("[data-app-icon-initial]")).toBeNull()
    expect(container.querySelector("svg")).not.toBeNull()
  })
})

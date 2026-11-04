import { afterEach, describe, expect, it } from "vitest"
import { holdA2UIComponentStyles } from "./a2uiComponentStyles"

const attached = () =>
  document.querySelectorAll("#ditto-a2ui-component-styles").length

describe("holdA2UIComponentStyles", () => {
  afterEach(() =>
    document.getElementById("ditto-a2ui-component-styles")?.remove()
  )

  it("attaches one style element while any surface holds it", () => {
    expect(attached()).toBe(0)
    const first = holdA2UIComponentStyles()
    const second = holdA2UIComponentStyles()
    expect(attached()).toBe(1)
    first()
    expect(attached()).toBe(1)
    second()
    expect(attached()).toBe(0)
  })

  it("ignores a repeated release", () => {
    const first = holdA2UIComponentStyles()
    const second = holdA2UIComponentStyles()
    first()
    first()
    expect(attached()).toBe(1)
    second()
    expect(attached()).toBe(0)
  })
})

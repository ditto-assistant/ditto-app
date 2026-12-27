import { describe, expect, it } from "vitest"
import { busyControlAttrs } from "./busyControlAttrs"

describe("busyControlAttrs", () => {
  it("returns no attributes when the control is idle", () => {
    expect(busyControlAttrs(false)).toEqual({})
  })

  it("marks a busy control aria-disabled and aria-busy", () => {
    expect(busyControlAttrs(true)).toEqual({
      "aria-disabled": "true",
      "aria-busy": "true",
    })
  })
})

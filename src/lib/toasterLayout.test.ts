import { describe, expect, it } from "vitest"
import { getToasterLayout, NATIVE_TOASTER_TOP } from "./toasterLayout"

describe("getToasterLayout", () => {
  it("keeps the existing web offset without an inline top override", () => {
    expect(getToasterLayout({ isNative: false, isPWA: false })).toEqual({
      offset: 50,
    })
  })

  it("keeps the existing PWA offset without an inline top override", () => {
    expect(getToasterLayout({ isNative: false, isPWA: true })).toEqual({
      offset: 120,
    })
  })

  it("positions native iOS toasts below the status bar and app top edge", () => {
    expect(getToasterLayout({ isNative: true, isPWA: false })).toEqual({
      offset: 50,
      style: {
        top: NATIVE_TOASTER_TOP,
      },
    })
  })

  it("positions native Android toasts below the notification bar and app top edge", () => {
    expect(getToasterLayout({ isNative: true, isPWA: false })).toEqual({
      offset: 50,
      style: {
        top: NATIVE_TOASTER_TOP,
      },
    })
  })
})

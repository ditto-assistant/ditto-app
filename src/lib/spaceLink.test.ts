import { afterEach, describe, expect, it, vi } from "vitest"
import {
  buildSpaceLink,
  PUBLIC_APP_ORIGIN,
  signedOutSpaceDestination,
} from "./spaceLink"

const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => platform.native,
}))

describe("buildSpaceLink", () => {
  afterEach(() => {
    platform.native = false
  })

  it("links a Space by its ?graph= alias on this origin", () => {
    expect(buildSpaceLink("app_123")).toBe(
      `${window.location.origin}/?graph=app_123`
    )
  })

  it("encodes company aliases", () => {
    expect(buildSpaceLink("acme/eng")).toBe(
      `${window.location.origin}/?graph=acme%2Feng`
    )
  })

  it("has no link for Personal Space", () => {
    expect(buildSpaceLink("main")).toBeNull()
    expect(buildSpaceLink("  ")).toBeNull()
  })

  it("uses the public app inside a native shell", () => {
    platform.native = true
    expect(buildSpaceLink("app_123")).toBe(
      `${PUBLIC_APP_ORIGIN}/?graph=app_123`
    )
  })
})

describe("signedOutSpaceDestination", () => {
  it("keeps only the Space", () => {
    expect(signedOutSpaceDestination("?graph=acme%2Feng&artifact=x")).toBe(
      "/?graph=acme%2Feng"
    )
  })

  it("ignores Personal Space and visits without a Space", () => {
    expect(signedOutSpaceDestination("?graph=main")).toBeNull()
    expect(signedOutSpaceDestination("")).toBeNull()
    expect(signedOutSpaceDestination("?connect=x")).toBeNull()
  })
})

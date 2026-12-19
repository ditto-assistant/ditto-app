import { afterEach, describe, expect, it, vi } from "vitest"
import {
  buildSpaceLink,
  DEV_APP_ORIGIN,
  PUBLIC_APP_ORIGIN,
  shareableAppOrigin,
  signedOutSpaceDestination,
  STAGING_APP_ORIGIN,
  subscriptionDestination,
  subscriptionHandle,
} from "./spaceLink"

const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => platform.native,
}))

describe("buildSpaceLink", () => {
  afterEach(() => {
    platform.native = false
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    vi.unstubAllGlobals()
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

  it("resolves packaged desktop origins by release channel", () => {
    const originalLocation = window.location
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })

    expect(shareableAppOrigin()).toBe(PUBLIC_APP_ORIGIN)
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      releaseChannel: "staging",
    }
    expect(shareableAppOrigin()).toBe(STAGING_APP_ORIGIN)
    expect(buildSpaceLink("app_123")).toBe(
      `${STAGING_APP_ORIGIN}/?graph=app_123`
    )
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      releaseChannel: "dev",
    }
    expect(shareableAppOrigin()).toBe(DEV_APP_ORIGIN)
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

describe("subscription links", () => {
  it("keeps the exact company child across sign-in", () => {
    const handle = subscriptionHandle("@heydittoai/novelty-search")
    expect(handle).toBe("heydittoai/novelty-search")
    expect(subscriptionDestination(handle!)).toBe(
      "/?subscribe=@heydittoai/novelty-search"
    )
  })
  it.each(["", "@", "org/", "org/a/b", "//evil", "org/..", "a&redirect=x"])(
    "rejects %s",
    (value) => {
      expect(subscriptionHandle(value)).toBeNull()
    }
  )
})

it("preserves campaign tags without forwarding routing or credentials", () => {
  expect(
    subscriptionDestination(
      "heydittoai/novelty-search",
      "?utm_source=x&utm_campaign=novelty&twclid=123&graph=other&token=secret&redirect=evil"
    )
  ).toBe(
    "/?subscribe=@heydittoai/novelty-search&utm_source=x&utm_campaign=novelty&twclid=123"
  )
})

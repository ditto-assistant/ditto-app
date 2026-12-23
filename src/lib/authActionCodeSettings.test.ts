import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getAuthActionCodeSettings,
  HOSTED_LOGIN_URL,
  withActionCodeSettingsFallback,
} from "./authActionCodeSettings"

const mocks = vi.hoisted(() => ({
  state: { isNativePlatform: false },
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
  },
}))

const originalLocation = window.location

function setHostname(hostname: string) {
  Object.defineProperty(window, "location", {
    value: { hostname, origin: `https://${hostname}` },
    writable: true,
    configurable: true,
  })
}

beforeEach(() => {
  mocks.state.isNativePlatform = false
})

afterEach(() => {
  Object.defineProperty(window, "location", {
    value: originalLocation,
    writable: true,
    configurable: true,
  })
})

describe("getAuthActionCodeSettings", () => {
  it("sends native builds to the hosted login page", () => {
    mocks.state.isNativePlatform = true
    setHostname("ditto-app-dev--pr999-anything.web.app")

    expect(getAuthActionCodeSettings()).toEqual({
      url: HOSTED_LOGIN_URL,
      handleCodeInApp: false,
    })
  })

  it("sends packaged desktop custom-scheme origins to the hosted login page", () => {
    Object.defineProperty(window, "location", {
      value: {
        hostname: "app",
        origin: "ditto-desktop://app",
        protocol: "ditto-desktop:",
      },
      writable: true,
      configurable: true,
    })

    expect(getAuthActionCodeSettings()).toEqual({
      url: HOSTED_LOGIN_URL,
      handleCodeInApp: false,
    })
  })

  it.each([
    "localhost",
    "app.heyditto.ai",
    "staging-app.heyditto.ai",
    "ditto-app-dev.web.app",
    // Firebase Hosting authorizes each preview channel when it creates it, so
    // a preview gets the user back to the preview rather than to Firebase's
    // own handler.
    "ditto-app-dev--pr2649-feat-account-crede-abc12345.web.app",
  ])("returns an origin continue URL on %s", (hostname) => {
    setHostname(hostname)

    expect(getAuthActionCodeSettings()).toEqual({
      url: `https://${hostname}/login`,
      handleCodeInApp: false,
    })
  })
})

describe("withActionCodeSettingsFallback", () => {
  it("passes the resolved settings through on success", async () => {
    setHostname("app.heyditto.ai")
    const send = vi.fn(async () => "sent")

    await expect(withActionCodeSettingsFallback(send)).resolves.toBe("sent")
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith({
      url: "https://app.heyditto.ai/login",
      handleCodeInApp: false,
    })
  })

  it.each(["auth/unauthorized-continue-uri", "auth/invalid-continue-uri"])(
    "retries once without settings on %s",
    async (code) => {
      setHostname("app.heyditto.ai")
      const send = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error("rejected"), { code }))
        .mockResolvedValueOnce("sent")

      await expect(withActionCodeSettingsFallback(send)).resolves.toBe("sent")
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith(undefined)
    }
  )

  it("rethrows any other error without retrying", async () => {
    setHostname("app.heyditto.ai")
    const send = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("nope"), { code: "auth/invalid-email" })
      )

    await expect(withActionCodeSettingsFallback(send)).rejects.toMatchObject({
      code: "auth/invalid-email",
    })
    expect(send).toHaveBeenCalledTimes(1)
  })
})

import { describe, expect, it } from "vitest"
import {
  buildFirefoxFallbackUserAgent,
  createGoogleMessagesLoginSelector,
  selectGoogleMessagesCookies,
  stripEmbeddedBrowserTokens,
} from "./googleMessagesCookies"

const signedIn = [
  { name: "SID", domain: ".google.com", value: "sid" },
  { name: "HSID", domain: ".google.com", value: "hsid" },
  { name: "SSID", domain: ".google.com", value: "ssid" },
  { name: "APISID", domain: ".google.com", value: "apisid" },
  { name: "SAPISID", domain: ".google.com", value: "sapisid" },
  { name: "__Secure-1PSIDTS", domain: ".google.com", value: "ts" },
  { name: "NID", domain: ".google.com", value: "nid" },
  { name: "_ga", domain: ".google.com", value: "tracking" },
  { name: "SID", domain: "example.com", value: "other-site" },
]

describe("selectGoogleMessagesCookies", () => {
  it("is not ready until Messages for web has set OSID on messages.google.com", () => {
    const selection = selectGoogleMessagesCookies([
      ...signedIn,
      { name: "OSID", domain: "accounts.google.com", value: "wrong-host" },
    ])
    expect(selection.ready).toBe(false)
    expect(selection.missing).toEqual(["OSID"])
    expect(selection.cookies.OSID).toBeUndefined()
  })

  it("keeps only Google auth cookies once messages.google.com sets OSID", () => {
    const selection = selectGoogleMessagesCookies([
      { name: "SAPISID", domain: "messages.google.com", value: "host-only" },
      ...signedIn,
      { name: "__Secure-3PSID", domain: ".google.com", value: "extra" },
      { name: "OSID", domain: "messages.google.com", value: "osid" },
      { name: "__Secure-OtherApp", domain: ".google.com", value: "unrelated" },
      { name: "__Host-OtherApp", domain: ".google.com", value: "unrelated-2" },
    ])
    expect(selection.ready).toBe(true)
    expect(selection.missing).toEqual([])
    expect(selection.cookies).toEqual({
      SID: "sid",
      HSID: "hsid",
      SSID: "ssid",
      APISID: "apisid",
      SAPISID: "sapisid",
      OSID: "osid",
      "__Secure-1PSIDTS": "ts",
    })
  })

  it("uses the account cookies scoped to Google, even with Messages host duplicates", () => {
    const selection = selectGoogleMessagesCookies([
      ...signedIn,
      { name: "OSID", domain: "messages.google.com", value: "osid" },
      {
        name: "__Secure-1PSIDTS",
        domain: "messages.google.com",
        value: "msg-ts",
      },
    ])
    expect(selection.ready).toBe(true)
    expect(selection.cookies["__Secure-1PSIDTS"]).toBe("ts")
  })

  it("never lets another site's cookie stand in for a Google one", () => {
    const selection = selectGoogleMessagesCookies([
      { name: "SID", domain: "example.com", value: "other-site" },
      { name: "OSID", domain: "evil.example", value: "fake" },
      { name: "OSID", domain: "notgoogle.com", value: "fake-2" },
    ])
    expect(selection.cookies).toEqual({})
    expect(selection.missing).toHaveLength(6)
  })

  it("ignores fields scoped to other Google hosts even when they arrive first", () => {
    const other = [
      { name: "SID", domain: "google.com", value: "host-only" },
      { name: "SID", domain: "accounts.google.com", value: "accounts-only" },
      {
        name: "OSID",
        domain: "other.messages.google.com",
        value: "not-messages",
      },
    ]
    expect(selectGoogleMessagesCookies(other).cookies).toEqual({})
    const selection = selectGoogleMessagesCookies([...other, ...signedIn])
    expect(selection.ready).toBe(false)
    expect(selection.cookies.SID).toBe("sid")
  })

  it("waits briefly for a late timestamp, but never requires it or shares readiness", () => {
    let time = 10
    const select = createGoogleMessagesLoginSelector(() => time)
    const all = [
      ...signedIn,
      { name: "OSID", domain: "messages.google.com", value: "osid" },
    ]
    const partial = all.filter((field) => field.name !== "__Secure-1PSIDTS")
    expect(select(partial).ready).toBe(false)
    time += 750
    expect(select(partial).ready).toBe(false)
    expect(select(all).ready).toBe(true)
    expect(select(partial).ready).toBe(false)
    time += 1500
    expect(select(partial).ready).toBe(true)
    expect(createGoogleMessagesLoginSelector(() => time)(partial).ready).toBe(
      false
    )
    expect(select([]).ready).toBe(false)
    expect(select(partial).ready).toBe(false)
  })

  it("drops values that could not travel safely in a Cookie header", () => {
    const selection = selectGoogleMessagesCookies([
      { name: "SID", domain: ".google.com", value: "bad;value" },
      { name: "HSID", domain: ".google.com", value: "bad\nvalue" },
      { name: "SSID", domain: ".google.com", value: "" },
    ])
    expect(selection.cookies).toEqual({})
  })
})

describe("stripEmbeddedBrowserTokens", () => {
  it("strips Electron, Ditto, and ditto-pwa tokens while keeping stock Chrome UA", () => {
    expect(
      stripEmbeddedBrowserTokens(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/3.167.0 Chrome/142.0.0.0 Electron/43.8.6 Safari/537.36"
      )
    ).toBe(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
    )
    expect(
      stripEmbeddedBrowserTokens(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ditto-pwa/3.128.5 Chrome/145.0.0.0 Electron/43.8.6 Safari/537.36"
      )
    ).toBe(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36"
    )
  })
})

describe("buildFirefoxFallbackUserAgent", () => {
  it("builds a platform-appropriate Firefox desktop User-Agent", () => {
    expect(buildFirefoxFallbackUserAgent("darwin")).toContain(
      "Macintosh; Intel Mac OS X 10.15"
    )
    expect(buildFirefoxFallbackUserAgent("win32")).toContain(
      "Windows NT 10.0; Win64; x64"
    )
    expect(buildFirefoxFallbackUserAgent("linux")).toContain(
      "X11; Linux x86_64"
    )
    expect(buildFirefoxFallbackUserAgent("darwin")).toContain("Firefox/")
  })
})

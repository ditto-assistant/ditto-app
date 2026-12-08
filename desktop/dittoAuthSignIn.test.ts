import { describe, expect, it } from "vitest"
import {
  buildDittoAuthSignInURL,
  resolveDesktopAuthOrigin,
  resolveDesktopHostedAppOrigin,
  startDittoAuthSignIn,
} from "./browserSignIn"

describe("resolveDesktopAuthOrigin", () => {
  it("maps bundled, production, staging, preview, and loopback origins to auth.heyditto.ai", () => {
    expect(resolveDesktopAuthOrigin("ditto-desktop://app")).toBe(
      "https://auth.heyditto.ai"
    )
    expect(
      resolveDesktopAuthOrigin("ditto-desktop://app", undefined, "staging")
    ).toBe("https://staging-auth.heyditto.ai")
    expect(resolveDesktopAuthOrigin("https://assistant.heyditto.ai")).toBe(
      "https://auth.heyditto.ai"
    )
    expect(resolveDesktopAuthOrigin("https://app.heyditto.ai")).toBe(
      "https://auth.heyditto.ai"
    )
    expect(resolveDesktopAuthOrigin("https://staging-app.heyditto.ai")).toBe(
      "https://staging-auth.heyditto.ai"
    )
    expect(resolveDesktopAuthOrigin("https://pr-4394-app.heyditto.ai")).toBe(
      "https://pr-4394-auth.heyditto.ai"
    )
    expect(
      resolveDesktopAuthOrigin("http://localhost:3000", "http://127.0.0.1:4173")
    ).toBe("http://127.0.0.1:4173")
    // Rejects untrusted override origins.
    expect(
      resolveDesktopAuthOrigin("ditto-desktop://app", "https://evil.example")
    ).toBe("https://auth.heyditto.ai")
  })
})

describe("resolveDesktopHostedAppOrigin", () => {
  it("maps custom-scheme bundled origins to hosted web origins for external browser sign-in", () => {
    expect(resolveDesktopHostedAppOrigin("ditto-desktop://app")).toBe(
      "https://assistant.heyditto.ai"
    )
    expect(
      resolveDesktopHostedAppOrigin("ditto-desktop://app", "staging")
    ).toBe("https://staging-app.heyditto.ai")
    expect(resolveDesktopHostedAppOrigin("ditto-desktop://app", "dev")).toBe(
      "https://ditto-app-dev.web.app"
    )
    expect(resolveDesktopHostedAppOrigin("http://localhost:3000")).toBe(
      "http://localhost:3000"
    )
  })
})

describe("startDittoAuthSignIn", () => {
  it("opens auth.heyditto.ai/desktop-sign-in and accepts a one-time custom token", async () => {
    let openedUrl = ""
    const handle = startDittoAuthSignIn({
      authOrigin: "https://auth.heyditto.ai",
      pairingCode: "482910",
      createState: () => "a".repeat(43),
      openExternal: async (url) => {
        openedUrl = url
        const parsed = new URL(url)
        const port = parsed.searchParams.get("port")
        const state = parsed.searchParams.get("state")
        const res = await fetch(`http://127.0.0.1:${port}/callback`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: "https://auth.heyditto.ai",
          },
          body: new URLSearchParams({
            state: state ?? "",
            customToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
          }),
        })
        expect(res.status).toBe(200)
      },
    })

    const result = await handle.result
    expect(result).toEqual({
      ok: true,
      customToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
    })
    expect(openedUrl).toContain("https://auth.heyditto.ai/desktop-sign-in?")
    expect(openedUrl).toContain("code=482910")
  })

  it("rejects mismatched state and untrusted origins", async () => {
    const handle = startDittoAuthSignIn({
      authOrigin: "https://auth.heyditto.ai",
      pairingCode: "123456",
      createState: () => "b".repeat(43),
      openExternal: async (url) => {
        const port = new URL(url).searchParams.get("port")
        const badOrigin = await fetch(`http://127.0.0.1:${port}/callback`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: "https://evil.example",
          },
          body: new URLSearchParams({
            state: "b".repeat(43),
            customToken: "token",
          }),
        })
        expect(badOrigin.status).toBe(403)
        const badState = await fetch(`http://127.0.0.1:${port}/callback`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: "https://auth.heyditto.ai",
          },
          body: new URLSearchParams({
            state: "c".repeat(43),
            customToken: "token",
          }),
        })
        expect(badState.status).toBe(403)
        handle.cancel()
      },
    })

    expect(await handle.result).toEqual({ ok: false, code: "cancelled" })
  })

  it("builds a clean desktop-sign-in URL", () => {
    const url = buildDittoAuthSignInURL(
      "https://auth.heyditto.ai",
      51234,
      "state123",
      "000123"
    )
    expect(url).toBe(
      "https://auth.heyditto.ai/desktop-sign-in?port=51234&state=state123&code=000123"
    )
  })
})

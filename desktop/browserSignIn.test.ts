// @vitest-environment node
import { describe, expect, it } from "vitest"
import { type BrowserSignInProvider, startBrowserSignIn } from "./browserSignIn"

const APP_ORIGIN = "https://assistant.heyditto.ai"
const STATE = "s".repeat(43)

function credential(providerId: string, extra: object = {}): string {
  return JSON.stringify({ providerId, signInMethod: providerId, ...extra })
}

function begin(
  options: { timeoutMs?: number; provider?: BrowserSignInProvider } = {}
) {
  let resolveOpened: (url: URL) => void = () => undefined
  const opened = new Promise<URL>((resolve) => (resolveOpened = resolve))
  const handle = startBrowserSignIn({
    appOrigin: APP_ORIGIN,
    provider: options.provider ?? "google",
    pairingCode: "042137",
    createState: () => STATE,
    openExternal: async (url) => resolveOpened(new URL(url)),
    timeoutMs: options.timeoutMs,
  })
  return { handle, opened }
}

function post(
  opened: URL,
  fields: Record<string, string>,
  origin: string | null = APP_ORIGIN
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  }
  if (origin) headers.Origin = origin
  return fetch(`http://127.0.0.1:${opened.searchParams.get("port")}/callback`, {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  })
}

describe("desktop sign-in in the default browser", () => {
  it("opens the sign-in page under /oauth/ with the provider, port, state and code", async () => {
    const { handle, opened } = begin({ provider: "github" })
    const url = await opened
    expect(url.origin).toBe(APP_ORIGIN)
    // Every shipped service worker sends /oauth/ to the network, so an old
    // cached build cannot answer this page.
    expect(url.pathname).toBe("/oauth/desktop-sign-in")
    expect(url.searchParams.get("provider")).toBe("github")
    expect(url.searchParams.get("state")).toBe(STATE)
    expect(url.searchParams.get("code")).toBe("042137")
    expect(Number(url.searchParams.get("port"))).toBeGreaterThan(0)
    handle.cancel()
    await expect(handle.result).resolves.toEqual({
      ok: false,
      code: "cancelled",
    })
  })

  it.each([
    ["google", "google.com"],
    ["apple", "apple.com"],
    ["github", "github.com"],
    ["twitter", "twitter.com"],
  ] as const)(
    "returns a serialized %s credential posted with the matching state",
    async (provider, providerId) => {
      const { handle, opened } = begin({ provider })
      const url = await opened
      const sent = credential(providerId, { accessToken: "token" })
      // What Chrome actually sends for an https page posting to 127.0.0.1.
      const response = await post(
        url,
        { state: STATE, credential: sent },
        "null"
      )
      expect(response.status).toBe(200)
      expect(await response.text()).toContain("You're signed in")
      await expect(handle.result).resolves.toEqual({
        ok: true,
        credential: sent,
      })
    }
  )

  it("returns Microsoft's Firebase ID token handoff unchanged", async () => {
    const { handle, opened } = begin({ provider: "microsoft" })
    const url = await opened
    expect(url.searchParams.get("provider")).toBe("microsoft")
    const sent = JSON.stringify({
      providerId: "microsoft.com",
      firebaseIdToken: "firebase-id-token",
    })
    const response = await post(url, { state: STATE, credential: sent }, "null")
    expect(response.status).toBe(200)
    await expect(handle.result).resolves.toEqual({
      ok: true,
      credential: sent,
    })
  })

  it("refuses a credential for a different provider than the one requested", async () => {
    const { handle, opened } = begin({ provider: "apple" })
    const url = await opened
    const response = await post(url, {
      state: STATE,
      credential: credential("google.com"),
    })
    expect(response.status).toBe(400)
    await expect(handle.result).resolves.toEqual({
      ok: false,
      code: "failed",
    })
  })

  it("rejects a wrong state or a foreign origin and keeps waiting", async () => {
    const { handle, opened } = begin()
    const url = await opened
    const sent = credential("google.com")
    expect(
      (await post(url, { state: "x".repeat(43), credential: sent })).status
    ).toBe(403)
    expect(
      (
        await post(
          url,
          { state: STATE, credential: sent },
          "https://evil.example"
        )
      ).status
    ).toBe(403)
    expect(
      (await post(url, { state: STATE, credential: sent }, null)).status
    ).toBe(403)

    expect((await post(url, { state: STATE, credential: sent })).status).toBe(
      200
    )
    await expect(handle.result).resolves.toEqual({
      ok: true,
      credential: sent,
    })
  })

  it("closes the listener once it has the credential", async () => {
    const { handle, opened } = begin()
    const url = await opened
    await post(url, { state: STATE, credential: credential("google.com") })
    await handle.result
    await new Promise((resolve) => setTimeout(resolve, 20))
    await expect(
      post(url, { state: STATE, credential: credential("google.com") })
    ).rejects.toThrow()
  })

  it("answers an oversized body with 413 and keeps waiting", async () => {
    const { handle, opened } = begin()
    const url = await opened
    const response = await post(url, {
      state: STATE,
      credential: "x".repeat(70 * 1024),
    })
    expect(response.status).toBe(413)
    expect(await response.text()).toBe("Request too large")
    handle.cancel()
    await handle.result
  })

  it("refuses to start without a six-digit pairing code or a known provider", () => {
    const base = {
      appOrigin: APP_ORIGIN,
      openExternal: async () => undefined,
    }
    expect(() =>
      startBrowserSignIn({ ...base, provider: "google", pairingCode: "12ab" })
    ).toThrow(/pairing code/)
    expect(() =>
      startBrowserSignIn({
        ...base,
        provider: "facebook" as BrowserSignInProvider,
        pairingCode: "123456",
      })
    ).toThrow(/provider/)
  })

  it("times out when the browser never comes back", async () => {
    const { handle, opened } = begin({ timeoutMs: 30 })
    await opened
    await expect(handle.result).resolves.toEqual({
      ok: false,
      code: "timeout",
    })
  })
})

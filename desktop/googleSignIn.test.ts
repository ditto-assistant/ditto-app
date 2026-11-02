// @vitest-environment node
import { describe, expect, it } from "vitest"
import { startGoogleSignIn } from "./googleSignIn"

const APP_ORIGIN = "https://assistant.heyditto.ai"
const STATE = "s".repeat(43)

function begin(options: { timeoutMs?: number } = {}) {
  let resolveOpened: (url: URL) => void = () => undefined
  const opened = new Promise<URL>((resolve) => (resolveOpened = resolve))
  const handle = startGoogleSignIn({
    appOrigin: APP_ORIGIN,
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

describe("desktop Google sign-in in the default browser", () => {
  it("opens the app's handoff page on the app origin with a loopback port and state", async () => {
    const { handle, opened } = begin()
    const url = await opened
    expect(url.origin).toBe(APP_ORIGIN)
    expect(url.pathname).toBe("/connect/desktop-google")
    expect(url.searchParams.get("state")).toBe(STATE)
    expect(url.searchParams.get("code")).toBe("042137")
    expect(Number(url.searchParams.get("port"))).toBeGreaterThan(0)
    handle.cancel()
    await expect(handle.result).resolves.toEqual({
      ok: false,
      code: "cancelled",
    })
  })

  it("returns the credential posted with the matching state from the app origin", async () => {
    const { handle, opened } = begin()
    const url = await opened
    const response = await post(url, {
      state: STATE,
      idToken: "id-token",
      accessToken: "access-token",
    })
    expect(response.status).toBe(200)
    await expect(handle.result).resolves.toEqual({
      ok: true,
      idToken: "id-token",
      accessToken: "access-token",
    })
  })

  it("rejects a wrong state or a foreign origin and keeps waiting", async () => {
    const { handle, opened } = begin()
    const url = await opened
    expect(
      (await post(url, { state: "x".repeat(43), idToken: "stolen" })).status
    ).toBe(403)
    expect(
      (
        await post(
          url,
          { state: STATE, idToken: "stolen" },
          "https://evil.example"
        )
      ).status
    ).toBe(403)
    expect((await post(url, { state: STATE, idToken: "x" }, null)).status).toBe(
      403
    )

    // What Chrome actually sends for an https page posting to 127.0.0.1.
    const ok = await post(url, { state: STATE, idToken: "real" }, "null")
    expect(ok.status).toBe(200)
    await expect(handle.result).resolves.toEqual({
      ok: true,
      idToken: "real",
      accessToken: undefined,
    })
  })

  it("closes the listener once it has the credential", async () => {
    const { handle, opened } = begin()
    const url = await opened
    await post(url, { state: STATE, idToken: "once" })
    await handle.result
    await new Promise((resolve) => setTimeout(resolve, 20))
    await expect(
      post(url, { state: STATE, idToken: "again" })
    ).rejects.toThrow()
  })

  it("answers an oversized body with 413 and keeps waiting", async () => {
    const { handle, opened } = begin()
    const url = await opened
    const response = await post(url, {
      state: STATE,
      idToken: "x".repeat(70 * 1024),
    })
    expect(response.status).toBe(413)
    expect(await response.text()).toBe("Request too large")
    handle.cancel()
    await handle.result
  })

  it("delivers the signed-in page before closing", async () => {
    const { handle, opened } = begin()
    const url = await opened
    const response = await post(url, { state: STATE, idToken: "page" })
    expect(await response.text()).toContain("You're signed in")
    await handle.result
  })

  it("refuses to start without a six-digit pairing code", () => {
    expect(() =>
      startGoogleSignIn({
        appOrigin: APP_ORIGIN,
        pairingCode: "12ab",
        openExternal: async () => undefined,
      })
    ).toThrow(/pairing code/)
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

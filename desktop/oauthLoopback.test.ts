import http from "node:http"
import { describe, expect, it } from "vitest"
import {
  expectOAuthLoopbackState,
  oauthLoopbackAPIBase,
  oauthLoopbackLocation,
  startOAuthLoopback,
  stopOAuthLoopback,
} from "./oauthLoopback"

function get(
  port: number,
  path: string
): Promise<{ status?: number; location?: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path, agent: false }, (res) => {
        res.resume()
        res.on("end", () =>
          resolve({ status: res.statusCode, location: res.headers.location })
        )
      })
      .on("error", reject)
  })
}

describe("oauthLoopbackAPIBase", () => {
  it("accepts only an API origin", () => {
    expect(oauthLoopbackAPIBase("https://api.heyditto.ai")).toBe(
      "https://api.heyditto.ai"
    )
    expect(oauthLoopbackAPIBase("https://api.heyditto.ai/")).toBe(
      "https://api.heyditto.ai"
    )
    expect(oauthLoopbackAPIBase("http://localhost:3400")).toBe(
      "http://localhost:3400"
    )
    for (const bad of [
      "http://api.heyditto.ai",
      "https://api.heyditto.ai/evil",
      "https://user:pw@api.heyditto.ai",
      "https://api.heyditto.ai?x=1",
      "javascript:alert(1)",
      42,
    ])
      expect(oauthLoopbackAPIBase(bad)).toBeUndefined()
  })

  it("forwards the raw authorization response", () => {
    expect(
      oauthLoopbackLocation("https://api.heyditto.ai", "code=a%2Bb&state=s")
    ).toBe(
      "https://api.heyditto.ai/api/v2/mcp/oauth/callback?code=a%2Bb&state=s"
    )
  })
})

describe("startOAuthLoopback", () => {
  it("refuses an invalid API base", async () => {
    expect(await startOAuthLoopback("http://evil.example")).toEqual({
      ok: false,
      error: "Invalid API base",
    })
  })

  it("relays one /callback to Ditto's callback, then stops", async () => {
    let stopped!: () => void
    const closed = new Promise<void>((resolve) => (stopped = resolve))
    const started = await startOAuthLoopback("https://api.example.test", {
      preferredPort: 0,
      onStop: stopped,
    })
    if (!started.ok) throw new Error(started.error)
    expect((await get(started.port, "/other")).status).toBe(404)
    // Not armed yet: even the right shape is refused.
    expect((await get(started.port, "/callback?code=c&state=s")).status).toBe(
      404
    )
    expect(expectOAuthLoopbackState(started.port, "s")).toBe(true)
    const res = await get(started.port, "/callback?code=c&state=s")
    expect(res.status).toBe(302)
    expect(res.location).toBe(
      "https://api.example.test/api/v2/mcp/oauth/callback?code=c&state=s"
    )
    await closed
    await expect(
      get(started.port, "/callback?code=c&state=s")
    ).rejects.toThrow()
  })

  it("refuses forged and malformed callbacks without stopping", async () => {
    const started = await startOAuthLoopback("https://api.example.test", {
      preferredPort: 0,
    })
    if (!started.ok) throw new Error(started.error)
    expect(expectOAuthLoopbackState(started.port, "real")).toBe(true)
    for (const path of [
      "/callback?code=evil&state=forged",
      "/callback?code=evil",
      "/callback?error=access_denied",
    ])
      expect((await get(started.port, path)).status).toBe(404)
    expect((await get(started.port, "//[")).status).toBe(400)
    const res = await get(started.port, "/callback?code=c&state=real")
    expect(res.status).toBe(302)
    expect(res.location).toBe(
      "https://api.example.test/api/v2/mcp/oauth/callback?code=c&state=real"
    )
  })

  it("arms only a running relay with a usable state", async () => {
    expect(expectOAuthLoopbackState(1, "s")).toBe(false)
    const started = await startOAuthLoopback("https://api.example.test", {
      preferredPort: 0,
    })
    if (!started.ok) throw new Error(started.error)
    expect(expectOAuthLoopbackState(started.port, "")).toBe(false)
    expect(expectOAuthLoopbackState(started.port, "x".repeat(513))).toBe(false)
    expect(expectOAuthLoopbackState(started.port, 7)).toBe(false)
    stopOAuthLoopback(started.port)
  })

  it("can be stopped before anything arrives", async () => {
    let stopped!: () => void
    const closed = new Promise<void>((resolve) => (stopped = resolve))
    const started = await startOAuthLoopback("https://api.example.test", {
      preferredPort: 0,
      onStop: stopped,
    })
    if (!started.ok) throw new Error(started.error)
    stopOAuthLoopback(started.port)
    await closed
    await expect(get(started.port, "/callback")).rejects.toThrow()
  })
})

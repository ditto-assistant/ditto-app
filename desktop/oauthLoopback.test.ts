import http from "node:http"
import { describe, expect, it } from "vitest"
import {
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

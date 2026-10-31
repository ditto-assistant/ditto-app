import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: mocks.fetch,
  fetchWithDittoHeadersForUser: mocks.fetch,
}))
import { createAgentJob, isAgentJobStartTimeout } from "./agentJobs"

describe("createAgentJob start timeout", () => {
  beforeEach(() => {
    // A request the server never answers, like one held past a proxy deadline.
    mocks.fetch.mockReset().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason)
          )
        })
    )
  })

  it("stops waiting once the start budget is spent", async () => {
    const outcome = await Promise.race([
      createAgentJob(
        "qa-owner",
        { prompt: "Run tests", billingMode: "ditto_tokens" },
        { timeoutMs: 50 }
      ).then(
        () => "resolved",
        (error: unknown) => error
      ),
      new Promise((resolve) =>
        setTimeout(() => resolve("still waiting"), 2_000)
      ),
    ])
    expect(isAgentJobStartTimeout(outcome)).toBe(true)
  })

  it("still sends the start where AbortSignal.timeout is missing", async () => {
    const timeout = AbortSignal.timeout
    Reflect.deleteProperty(AbortSignal, "timeout")
    try {
      mocks.fetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "job-1" }), { status: 201 })
      )
      await createAgentJob(
        "qa-owner",
        { prompt: "Run tests", billingMode: "ditto_tokens" },
        { timeoutMs: 50 }
      ).catch(() => undefined)
      expect(mocks.fetch).toHaveBeenCalledOnce()
    } finally {
      AbortSignal.timeout = timeout
    }
  })

  it("does not classify other failures as a timeout", () => {
    expect(isAgentJobStartTimeout(new TypeError("Failed to fetch"))).toBe(false)
    expect(isAgentJobStartTimeout(new DOMException("x", "AbortError"))).toBe(
      false
    )
  })
})

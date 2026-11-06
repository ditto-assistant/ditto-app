import { describe, expect, it } from "vitest"
import { largeAccountFixture } from "./largeAccount"

describe("generated large-account fixtures", () => {
  it("generates deterministic, disjoint accounts with valid agent ownership", () => {
    const now = Date.UTC(2026, 10, 6)
    const options = {
      prefix: "alpha",
      agentCount: 7,
      chatCount: 30,
      todayCount: 8,
    }
    const first = largeAccountFixture(now, options)
    const again = largeAccountFixture(now, options)
    const other = largeAccountFixture(now, { ...options, prefix: "beta" })
    expect(first).toEqual(again)
    expect(first.agents).toHaveLength(7)
    expect(first.sessions).toHaveLength(30)
    expect(new Set(first.agents.map((agent) => agent.id)).size).toBe(7)
    expect(
      first.sessions.every(
        (session) =>
          session.agentId === "main" ||
          first.agents.some((agent) => agent.id === session.agentId)
      )
    ).toBe(true)
    const ids = new Set(
      [...first.agents, ...first.sessions].map((row) => row.id)
    )
    expect(
      [...other.agents, ...other.sessions].some((row) => ids.has(row.id))
    ).toBe(false)
  })

  it("rejects invalid generation parameters instead of creating bad IDs", () => {
    expect(() =>
      largeAccountFixture(0, {
        prefix: "bad/path",
        agentCount: 1,
        chatCount: 1,
        todayCount: 0,
      })
    ).toThrow()
    expect(() =>
      largeAccountFixture(0, {
        prefix: "valid",
        agentCount: 0,
        chatCount: 1,
        todayCount: 0,
      })
    ).toThrow()
    expect(() =>
      largeAccountFixture(0, {
        prefix: "valid",
        agentCount: 1,
        chatCount: 1,
        todayCount: 2,
      })
    ).toThrow()
  })
})

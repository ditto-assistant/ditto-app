import { expect, it } from "vitest"
import { formatAgentPaint } from "./agentPaint"

it("logs only bounded integer timings including missing paint", () => {
  expect(formatAgentPaint([3, 14, 35, 45, 60])).toBe(
    "agent-paint input=3 frame=14 feed=35 text=45 paint=60"
  )
  expect(formatAgentPaint([3, 14, -1, -1, -1])).toContain("paint=-1")
  for (const bad of [
    null,
    {},
    [1, 2, 3, 4],
    [1, 2, 3, 4, 5, "private"],
    ["private", 1, 2, 3, 4],
    [1, 2, 3, 4, Infinity],
    [1, 2, 3, 4, 1.5],
    [1, 2, 3, 4, 30001],
  ])
    expect(formatAgentPaint(bad)).toBeUndefined()
})

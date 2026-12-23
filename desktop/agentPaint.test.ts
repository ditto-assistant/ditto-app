import { expect, it } from "vitest"
import { formatAgentPaint, replyTurn } from "./agentPaint"

it("logs only bounded integer timings including missing paint", () => {
  expect(formatAgentPaint([3, 14, 35, 45, 60, 52, 62, 0])).toBe(
    "agent-paint input=3 frame=14 feed=35 text=45 paint=60 rendered=52 next=62 busy=0"
  )
  expect(formatAgentPaint([3, 14, -1, -1, -1, -1, -1, -1])).toContain(
    "paint=-1"
  )
  for (const bad of [
    null,
    {},
    [1, 2, 3, 4],
    [1, 2, 3, 4, 5, 6, 7, "private"],
    ["private", 1, 2, 3, 4],
    [1, 2, 3, 4, Infinity],
    [1, 2, 3, 4, 5, 6, 7, 1.5],
    [1, 2, 3, 4, 5, 6, 7, 30001],
  ])
    expect(formatAgentPaint(bad)).toBeUndefined()
})

it("only looks past trailing activity notes on a settled feed", () => {
  const row = (latest: boolean, kind = "reply") => ({
    hasAttribute: (key: string) => latest && key === "data-latest-turn",
    querySelector: (selector: string) =>
      selector === ".agent-activity-note"
        ? kind === "exchange" || kind === "saved"
        : selector === '[data-reply-role="assistant"] .markdown-content' &&
          kind === "reply",
  })
  const read = (...rows: ReturnType<typeof row>[]) =>
    replyTurn({ querySelectorAll: () => rows } as unknown as Element)
  const answer = row(false)
  const note = row(true, "saved")
  const pending = row(true, "pending")
  expect(read(answer, row(false, "exchange"), note)).toBe(answer)
  expect(read(answer, row(false, "pending"), note)).toBeUndefined()
  expect(read(answer, row(false, "saved"), note)).toBe(answer)
  expect(read(answer, pending)).toBe(pending)
  expect(read(note, answer)).toBe(answer)
  expect(read(note)).toBeUndefined()
  expect(read(answer)).toBeUndefined()
  expect(read()).toBeUndefined()
})

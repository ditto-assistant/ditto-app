import { describe, expect, it } from "vitest"
import {
  LONG_THREAD_MAX_TURNS,
  LONG_THREAD_SESSION_ID,
  longThreadFixture,
} from "./longThread"

describe("long-thread scenario fixture", () => {
  it("builds the requested number of turns, newest first", () => {
    const { session, history } = longThreadFixture(200, 0)
    expect(session.id).toBe(LONG_THREAD_SESSION_ID)
    expect(history).toHaveLength(200)
    expect(history[0]?.id).toBe("sim-lt-200")
    expect(history.at(-1)?.id).toBe("sim-lt-1")
    expect(new Set(history.map((turn) => turn.id)).size).toBe(200)
  })

  it("is the same thread for the same size", () => {
    expect(longThreadFixture(60, 0)).toEqual(longThreadFixture(60, 0))
  })

  it("mixes every row kind the feed renders", () => {
    const parts = longThreadFixture(60, 0).history.flatMap((turn) => [
      ...(turn.input ?? []),
      ...(turn.output ?? []),
    ])
    const kinds = new Set(parts.map((part) => part.type))
    for (const kind of ["text", "image", "tool_call", "tool_result"])
      expect(kinds).toContain(kind)
    expect(kinds).toContain("seed_memories")
    const markdown = parts
      .filter((part) => part.type === "text")
      .map((part) => part.content)
    expect(markdown.some((body) => body.includes("```ts"))).toBe(true)
    expect(markdown.some((body) => body.includes("| --- |"))).toBe(true)
  })

  it("caps the size", () => {
    expect(longThreadFixture(1e9, 0).history).toHaveLength(
      LONG_THREAD_MAX_TURNS
    )
  })
})

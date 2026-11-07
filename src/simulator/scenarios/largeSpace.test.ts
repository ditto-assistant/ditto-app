import type { Memory } from "@/types/memory"
import { describe, expect, it } from "vitest"
import {
  LARGE_SPACE_SPECS,
  largeSpaceFixture,
  largeSpaceHistoryPage,
  largeSpaceSessionId,
} from "./largeSpace"

const subnet = LARGE_SPACE_SPECS["large-space-subnet"]

describe("large-space scenario", () => {
  largeSpaceFixture("large-space-subnet", Date.UTC(2026, 10, 7))
  const longest = largeSpaceSessionId(subnet, 0, 0)

  it("pages the longest Router session to its last turn", () => {
    const first = largeSpaceHistoryPage(longest, [], 0, 5)!
    expect(first.items).toHaveLength(5)
    expect(first.nextCursor).toBe("5")
    const last = largeSpaceHistoryPage(longest, [], 3420, 5)!
    expect(last.items).toHaveLength(4)
    expect(last.nextCursor).toBe("")
    // The giant turn sits where prod's does: 40,319 parts at rank 3,422.
    expect(last.items[1].output).toHaveLength(40_319)
  })

  it("pairs every tool call with its result and dates turns inside the session", () => {
    for (const turn of largeSpaceHistoryPage(longest, [], 3418, 6)!.items) {
      const calls = (turn.output ?? []).filter(
        (p) => p.type === "tool_call"
      ).length
      const results = (turn.output ?? []).filter(
        (p) => p.type === "tool_result"
      )
      expect(results).toHaveLength(calls)
    }
    const session = largeSpaceFixture(
      "large-space-subnet",
      Date.UTC(2026, 10, 7)
    ).sessions.find((s) => s.id === longest)!
    const oldest = largeSpaceHistoryPage(longest, [], 3423, 1)!.items[0]
    expect(new Date(session.createdAt).getTime()).toBeLessThanOrEqual(
      new Date(oldest.timestamp).getTime()
    )
  })

  it("keeps turns sent in this run in front of the generated history", () => {
    const sent = [{ id: "sent-2" }, { id: "sent-1" }] as Memory[]
    const first = largeSpaceHistoryPage(longest, sent, 0, 5)!
    expect(first.items.map((m) => m.id).slice(0, 2)).toEqual([
      "sent-2",
      "sent-1",
    ])
    expect(first.items).toHaveLength(5)
    const second = largeSpaceHistoryPage(longest, sent, 5, 5)!
    // No turn is skipped or repeated across the boundary.
    const third = largeSpaceHistoryPage(longest, sent, 0, 10)!
    expect([...first.items, ...second.items].map((m) => m.id)).toEqual(
      third.items.map((m) => m.id)
    )
    const end = largeSpaceHistoryPage(longest, sent, 3424, 5)!
    expect(end.items).toHaveLength(2)
    expect(end.nextCursor).toBe("")
  })

  it("leaves other threads to the regular history", () => {
    expect(largeSpaceHistoryPage("sim-main", [], 0, 5)).toBeUndefined()
  })
})

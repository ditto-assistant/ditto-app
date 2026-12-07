import type { Memory } from "@/types/memory"
import { describe, expect, it } from "vitest"
import {
  LARGE_SPACE_SPECS,
  largeSpaceFixture,
  largeSpaceHistoryPage,
  largeSpaceMemoryById,
  largeSpaceMemoryCount,
  largeSpaceMemoryPage,
  largeSpaceSessionId,
  largeSpaceSubjectForMemory,
  largeSpaceSubjects,
  seededLargeSpaceSpec,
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

describe("DITTO-2802 offline benchmark corpus", () => {
  it.each([20_000, 50_000] as const)(
    "accounts for exactly %i memories without materializing their bodies",
    (count) => {
      const spec = seededLargeSpaceSpec(count)
      expect(largeSpaceMemoryCount(spec)).toBe(count)
      expect(seededLargeSpaceSpec(count)).toEqual(spec)
      expect(seededLargeSpaceSpec(count, 7).endpoints).not.toEqual(
        spec.endpoints
      )
      expect(
        spec.endpoints.reduce((n, endpoint) => n + endpoint.sessions.length, 0)
      ).toBe(369)
      expect(
        spec.endpoints.every((endpoint) =>
          endpoint.sessions.every((n) => Number.isSafeInteger(n) && n > 0)
        )
      ).toBe(true)
    }
  )

  it.each(["large-space-20k", "large-space-50k"] as const)(
    "pages one consistent history/graph corpus in %s",
    (scenario) => {
      const firstFixture = largeSpaceFixture(scenario)
      expect(largeSpaceFixture(scenario)).toEqual(firstFixture)
      const spec = LARGE_SPACE_SPECS[scenario]
      const total = largeSpaceMemoryCount(spec)
      const page = largeSpaceMemoryPage(scenario, 0, 10)
      const split = [
        ...largeSpaceMemoryPage(scenario, 0, 5).items,
        ...largeSpaceMemoryPage(scenario, 5, 5).items,
      ]
      expect(split).toEqual(page.items)
      for (const memory of page.items) {
        expect(largeSpaceMemoryById(memory.id)).toEqual(memory)
        expect(largeSpaceSubjectForMemory(scenario, memory.id)?.id).toBe(
          "sim-ls-subject-0"
        )
      }
      const end = largeSpaceMemoryPage(scenario, total - 3, 10)
      expect(end.items).toHaveLength(3)
      expect(end.nextCursor).toBe("")
      expect(largeSpaceMemoryPage(scenario, total, 10).items).toEqual([])
      expect(
        largeSpaceSubjects(scenario).reduce(
          (sum, node) => sum + node.pairCount,
          0
        )
      ).toBe(total)
      expect(() => largeSpaceMemoryPage(scenario, -1, 10)).toThrow()
    }
  )
})

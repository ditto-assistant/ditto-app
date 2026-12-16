import { describe, expect, it } from "vitest"
import { agentHistoryWindow } from "./agentHistoryWindow"

const rows = Array.from({ length: 32 }, (_, i) => ({ id: String(i) }))
const initial = { revision: 0, all: false }
const open = agentHistoryWindow(undefined, "a", true, rows, initial)
describe("oversized agent history", () => {
  it("mounts the newest two and reveals cached rows before paging", () => {
    expect(open.start).toBe(30)
    let state = open
    for (let revision = 1; revision <= 6; revision++) {
      state = agentHistoryWindow(state, "a", true, rows, {
        revision,
        all: false,
      })
      expect(state.start).toBe(30 - 5 * revision)
    }
    expect(agentHistoryWindow(state, "b", true, rows, initial).start).toBe(30)
  })

  it("preserves the oldest visible turn on append and removal above it", () => {
    const next = agentHistoryWindow(
      open,
      "a",
      true,
      [...rows.slice(1), { id: "new" }],
      initial
    )
    expect(next.start).toBe(29)
    expect(next.first).toBe(open.first)
    expect(
      agentHistoryWindow(next, "a", true, rows.slice(31), initial).start
    ).toBe(0)
  })

  it("reveals all cached candidates for a reply jump and resets on account changes", () => {
    const jump = { revision: 1, all: true }
    const expanded = agentHistoryWindow(open, "a", true, rows, jump)
    expect(expanded.start).toBe(0)
    expect(agentHistoryWindow(expanded, "b", true, rows, jump).start).toBe(30)
  })

  it("leaves Main, compact fills, and existing readers alone", () => {
    expect(
      agentHistoryWindow(undefined, "main", false, rows, initial).start
    ).toBe(0)
    const small = agentHistoryWindow(
      undefined,
      "a",
      true,
      rows.slice(0, 6),
      initial
    )
    expect(small.start).toBe(0)
    expect(agentHistoryWindow(small, "a", true, rows, initial).start).toBe(0)
  })
})

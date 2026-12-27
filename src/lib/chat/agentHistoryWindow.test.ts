import { describe, expect, it } from "vitest"
import {
  agentHistoryWindow,
  hasHiddenReply,
  SETTLED_ROWS_KEPT,
  SETTLED_ROWS_MAX,
  settledTrimTarget,
} from "./agentHistoryWindow"

const rows = Array.from({ length: 32 }, (_, i) => ({ id: String(i) }))
const initial = { revision: 0 }
const open = agentHistoryWindow(undefined, "a", true, rows, initial)
describe("oversized agent history", () => {
  it("mounts the newest two and reveals cached rows before paging", () => {
    expect(open.start).toBe(30)
    let state = open
    for (let revision = 1; revision <= 6; revision++) {
      state = agentHistoryWindow(state, "a", true, rows, {
        revision,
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

  it("reveals only batches containing or preceding a hidden reply, never a missing one", () => {
    expect(hasHiddenReply(rows, open.start, "missing")).toBe(false)
    expect(hasHiddenReply(rows, open.start, "31")).toBe(false)
    expect(hasHiddenReply(rows, open.start, "28")).toBe(true)
    const expanded = agentHistoryWindow(open, "a", true, rows, { revision: 1 })
    expect(expanded.start).toBe(25)
    expect(hasHiddenReply(rows, expanded.start, "28")).toBe(false)
    const trim = { revision: 2, trimTo: "29" }
    expect(agentHistoryWindow(expanded, "a", true, rows, trim).start).toBe(29)
    expect(agentHistoryWindow(expanded, "b", true, rows, trim).start).toBe(30)
  })

  it("keeps the current range if the visible trim target vanishes", () => {
    const expanded = agentHistoryWindow(open, "a", true, rows, { revision: 1 })
    const trim = { revision: 2, trimTo: "28" }
    const remaining = rows.filter((row) => row.id !== "28")
    expect(agentHistoryWindow(expanded, "a", true, remaining, trim).start).toBe(
      25
    )
    expect(
      agentHistoryWindow(expanded, "a", true, remaining.slice(1), trim).start
    ).toBe(24)
  })

  it("bounds a lost anchor even when the page shrinks", () => {
    const remaining = rows.slice(0, 24)
    expect(agentHistoryWindow(open, "a", true, remaining, initial).start).toBe(
      22
    )
    const trim = { revision: 1, trimTo: "31" }
    expect(agentHistoryWindow(open, "a", true, remaining, trim).start).toBe(22)
    expect(
      agentHistoryWindow(open, "a", true, remaining.slice(0, 1), trim).start
    ).toBe(0)
  })

  it("shows a saved note and its answer first even if the fill lands a commit later", () => {
    const fill = rows.slice(-6)
    const note = agentHistoryWindow(
      undefined,
      "a",
      true,
      fill.slice(-1),
      initial,
      1
    )
    for (const prev of [undefined, note]) {
      const state = agentHistoryWindow(prev, "a", true, fill, initial, 1)
      expect(state.start).toBe(4)
      expect(
        agentHistoryWindow(state, "a", true, fill, { revision: 1 }, 1).start
      ).toBe(0)
    }
    expect(
      agentHistoryWindow(undefined, "main", false, fill, initial, 1).start
    ).toBe(0)
  })

  it("includes the answer behind multiple saves without mounting older replies", () => {
    const notes = agentHistoryWindow(
      undefined,
      "a",
      true,
      rows.slice(-2),
      initial,
      2
    )
    for (const previous of [undefined, notes]) {
      const state = agentHistoryWindow(previous, "a", true, rows, initial, 2)
      expect(state.start).toBe(29)
      expect(
        agentHistoryWindow(state, "a", true, rows, { revision: 1 }, 2).start
      ).toBe(24)
    }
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

  it("trims a chat that grew while its reader stayed at the latest turn", () => {
    const turns = Array.from({ length: SETTLED_ROWS_MAX + 1 }, (_, i) => ({
      id: `t${i}`,
    }))
    const latest = turns.at(-1)!.id
    const short = agentHistoryWindow(
      undefined,
      "a",
      true,
      turns.slice(0, 3),
      initial
    )
    const grown = agentHistoryWindow(short, "a", true, turns, initial)
    expect(grown.start).toBe(0)
    expect(settledTrimTarget(turns.slice(1), 0, latest)).toBeUndefined()
    const trimTo = settledTrimTarget(turns, 0, latest)
    const reveal = { revision: 1, trimTo }
    const trimmed = agentHistoryWindow(grown, "a", true, turns, reveal)
    expect(turns.length - trimmed.start).toBe(SETTLED_ROWS_KEPT)
    // Trimmed turns come back from the cache, five at a time.
    expect(
      agentHistoryWindow(trimmed, "a", true, turns, { revision: 2 }).start
    ).toBe(trimmed.start - 5)
    // Main is never windowed.
    expect(agentHistoryWindow(grown, "a", false, turns, reveal).start).toBe(0)
  })

  it("never trims a turn on screen or an unknown one", () => {
    const turns = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}` }))
    expect(settledTrimTarget(turns, 0, "t10")).toBe("t10")
    expect(settledTrimTarget(turns, 0, "gone")).toBeUndefined()
    expect(settledTrimTarget(turns, 30, "t59")).toBeUndefined()
  })
})

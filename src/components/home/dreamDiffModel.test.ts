import { describe, expect, it } from "vitest"
import {
  type DreamDiffChangeset,
  type DreamDiffItem,
  DreamDiffResponseSchema,
  withDecidedItem,
} from "@/api/dreamDiff"
import {
  decidedCount,
  diffLines,
  pendingCounts,
  ranLastNight,
} from "./dreamDiffModel"

const item = (overrides: Partial<DreamDiffItem>): DreamDiffItem => ({
  id: "i1",
  kind: "merge",
  title: "Saved twice",
  detail: "",
  pairIDs: ["a", "b"],
  keepPairID: "a",
  status: "pending",
  retired: 0,
  sources: [
    { pairID: "a", text: "first", at: "2026-03-02T00:00:00Z" },
    { pairID: "b", text: "second", at: "2026-04-02T00:00:00Z" },
  ],
  ...overrides,
})

describe("diffLines", () => {
  it("keeps the chosen memory of a merge and retires the rest", () => {
    expect(diffLines(item({})).map((line) => line.role)).toEqual([
      "keep",
      "retire",
    ])
  })

  it("follows the person's pick on a contradiction", () => {
    const lines = diffLines(item({ kind: "contradiction" }), "b")
    expect(lines.map((line) => line.role)).toEqual(["retire", "keep"])
  })

  it("retires a stale memory and leaves a promote's sources alone", () => {
    expect(diffLines(item({ kind: "stale" }))[0].role).toBe("retire")
    expect(
      diffLines(item({ kind: "promote" })).every(
        (line) => line.role === "context"
      )
    ).toBe(true)
  })
})

describe("changeset bookkeeping", () => {
  const changeset: DreamDiffChangeset = DreamDiffResponseSchema.parse({
    changeset: {
      id: "c1",
      createdAt: "2026-11-13T03:12:00Z",
      counts: { merge: 1, contradiction: 0, stale: 1, promote: 0 },
      pending: 2,
      items: [item({}), item({ id: "i2", kind: "stale" })],
    },
  }).changeset!

  it("recounts pending after a decision", () => {
    const next = withDecidedItem(
      changeset,
      item({
        status: "accepted",
        retired: 1,
        sources: [
          { pairID: "a", text: "first", at: "2026-03-02T00:00:00Z" },
          { pairID: "b", text: "", missing: true },
        ],
      })
    )
    // The retired memory keeps the text the person read, to strike through.
    expect(next.items[0].sources[1]).toMatchObject({
      text: "second",
      missing: true,
    })
    expect(next.pending).toBe(1)
    expect(decidedCount(next)).toBe(1)
    expect(pendingCounts(next)).toEqual({
      merge: 0,
      contradiction: 0,
      stale: 1,
      promote: 0,
    })
  })

  it("calls a run from the small hours last night", () => {
    const now = new Date("2026-11-13T09:00:00")
    expect(ranLastNight("2026-11-13T03:12:00", now)).toBe(true)
    expect(ranLastNight("2026-11-10T03:12:00", now)).toBe(false)
  })
})

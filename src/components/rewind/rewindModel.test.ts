import { describe, expect, it } from "vitest"
import { RewindSchema } from "@/api/rewind"
import { simulatorRewind } from "@/simulator/routes/rewind"
import { shareSpec } from "./RewindSurface"
import { initials, sourceShares, sparkline, storyCards } from "./rewindModel"

const identity = ((s: string, vars?: Record<string, unknown>) =>
  s.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars?.[k] ?? ""))) as never

describe("rewind model", () => {
  it("parses the simulator fixture with the API schema", () => {
    expect(() => RewindSchema.parse(simulatorRewind(2026))).not.toThrow()
  })

  it("shows narrative cards only when the year supports them", () => {
    const full = RewindSchema.parse(simulatorRewind(2026))
    expect(storyCards(full)).toEqual([
      "total",
      "subjects",
      "person",
      "changed",
      "goal",
      "week",
      "question",
      "outro",
    ])
    const thin = {
      ...full,
      person: undefined,
      changedMind: undefined,
      droppedGoal: undefined,
      repeatedQuestion: undefined,
    }
    expect(storyCards(thin)).toEqual(["total", "subjects", "week", "outro"])
  })

  it("splits sources into whole percentages that add up to 100", () => {
    const shares = sourceShares([
      { key: "chat", count: 1 },
      { key: "telegram", count: 1 },
      { key: "slack", count: 1 },
    ])
    expect(shares.reduce((sum, s) => sum + s.pct, 0)).toBe(100)
    const folded = sourceShares(
      [1, 2, 3, 4, 5, 6].map((n) => ({ key: `s${n}`, count: 10 - n })),
      4
    )
    expect(folded.map((s) => s.key)).toEqual(["s1", "s2", "s3", "s4", "other"])
  })

  it("marks the peak week on the sparkline", () => {
    const chart = sparkline(
      [
        { key: "a", count: 1 },
        { key: "b", count: 9 },
        { key: "c", count: 2 },
      ],
      100,
      50,
      0
    )
    expect(chart.peak).toEqual({ x: 50, y: 0 })
    expect(chart.line.startsWith("M0.0 ")).toBe(true)
  })

  it("never puts a quote or a full name into a share image", () => {
    const r = RewindSchema.parse(simulatorRewind(2026))
    for (const kind of storyCards(r)) {
      const spec = shareSpec(kind, r, identity)
      const text = JSON.stringify(spec)
      expect(text).not.toContain("Jonah")
      for (const quote of [
        r.changedMind!.before,
        r.changedMind!.after,
        ...r.droppedGoal!.quotes,
        ...r.repeatedQuestion!.quotes,
      ])
        expect(text).not.toContain(quote.text)
    }
    expect(initials("Jonah Park")).toBe("J. P.")
  })
})

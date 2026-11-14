import { describe, expect, it } from "vitest"
import type { TwoSelvesDuel } from "@/api/twoSelves"
import { scrubberModel } from "./twoSelvesModel"

const receipt = (pairId: string, at: string) => ({ pairId, at, quote: "q" })

const duel: TwoSelvesDuel = {
  topic: "Remote work",
  pastStance: "a",
  presentStance: "b",
  shiftAt: "2025-07-01T00:00:00.000Z",
  rounds: [
    {
      point: "p",
      past: receipt("m1", "2025-01-01T00:00:00.000Z"),
      present: receipt("m4", "2026-01-01T00:00:00.000Z"),
    },
  ],
  timeline: [
    { pairId: "m4", at: "2026-01-01T00:00:00.000Z", side: "present" },
    { pairId: "m1", at: "2025-01-01T00:00:00.000Z", side: "past" },
    { pairId: "m2", at: "2025-04-01T00:00:00.000Z", side: "past" },
    { pairId: "m3", at: "2025-10-01T00:00:00.000Z", side: "present" },
    { pairId: "bad", at: "not a date", side: "present" },
  ],
}

describe("scrubberModel", () => {
  it("orders dots by date inside the track and links quoted memories to rounds", () => {
    const model = scrubberModel(duel)
    expect(model.dots.map((d) => d.pairId)).toEqual(["m1", "m2", "m3", "m4"])
    expect(model.dots[0].x).toBe(3)
    expect(model.dots[3].x).toBe(97)
    expect(model.dots.map((d) => d.round)).toEqual([0, -1, -1, 0])
    expect(model.shiftX).toBeGreaterThan(model.dots[1].x)
    expect(model.shiftX).toBeLessThan(model.dots[2].x)
    expect(model.pastTo).toBe("2025-04-01T00:00:00.000Z")
    expect(model.presentFrom).toBe("2025-10-01T00:00:00.000Z")
  })
})

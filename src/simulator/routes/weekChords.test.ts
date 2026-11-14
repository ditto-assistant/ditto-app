import { describe, expect, it } from "vitest"
import { WeekChordsResponseSchema } from "@/api/weekChords"
import { buildProgression } from "@/components/week/weekMusic"
import type { SimulatorReply } from "./router"
import { weekChordsRoutes } from "./weekChords"
import { simulatorWeekMemories, WEEK_DAYS } from "./weekChordsFixtures"

const call = (tz: string) => {
  const route = weekChordsRoutes[0]
  const result = route.handler({
    params: {},
    query: new URLSearchParams({ tz }),
    body: {},
    method: "GET",
    path: "/api/v5/week-chords",
  }) as SimulatorReply
  return WeekChordsResponseSchema.parse(result.body)
}

describe("simulator week-chords route", () => {
  it("answers the schema the app parses, today last", () => {
    const week = call("America/Toronto")
    expect(week.days).toHaveLength(7)
    expect(week.days[6].date).toBe(
      new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" })
    )
    expect(week.days.filter((day) => day.memoryCount === 0)).toHaveLength(1)
  })

  it("plays a calm week home and every cited memory opens", () => {
    const week = call("UTC")
    const progression = buildProgression(week.days, {
      weekTone: week.weekTone,
    })
    expect(progression.bars[6].cadence).toBe("home")
    const known = new Set(simulatorWeekMemories().map((memory) => memory.id))
    for (const day of week.days)
      for (const memory of day.memories)
        expect(known.has(memory.pairID)).toBe(true)
    expect(known.size).toBe(
      WEEK_DAYS.reduce((sum, day) => sum + day.memories.length, 0)
    )
  })
})

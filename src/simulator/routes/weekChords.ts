import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { simulatorScenario } from "../simulatorScenario"
import { reply, route } from "./router"
import {
  localDate,
  WEEK_CHAOTIC_TONES,
  WEEK_DAYS,
  weekMemoryTimestamp,
} from "./weekChordsFixtures"

const snippet = (text: string) =>
  text.length <= 140 ? text : `${text.slice(0, 137).trimEnd()}...`

/** Synthetic data only; routes exist solely in simulator builds. */
export const weekChordsRoutes = [
  route("GET", "/api/v5/week-chords", ({ query }) => {
    const timezone = query.get("tz") || "UTC"
    const chaotic = simulatorScenario() === "week-chaotic"
    const days = WEEK_DAYS.map((day, index) => {
      const restless = chaotic && day.count === 0
      const mood = chaotic ? WEEK_CHAOTIC_TONES[index] : null
      return {
        date: localDate(timezone, day.ago),
        memoryCount: restless ? 9 : day.count,
        subjects: restless
          ? [{ id: "sim-subject-support", label: "Customer support", count: 6 }]
          : day.subjects,
        tone: mood ? mood.tone : day.tone,
        caption: mood ? mood.caption : day.caption,
        memories: day.memories.map((memory) => ({
          pairID: memory.id,
          title: memory.prompt,
          snippet: snippet(memory.response),
          timestamp: weekMemoryTimestamp(day.ago, memory.hour),
        })),
      }
    })
    return reply({
      kgID: query.get("graph") || `user_memories_${SIMULATOR_USER_ID}`,
      timezone,
      from: `${days[0].date}T00:00:00Z`,
      to: `${days[6].date}T23:59:59Z`,
      fetchedAt: new Date().toISOString(),
      total: days.reduce((sum, day) => sum + day.memoryCount, 0),
      weekTone: chaotic ? "chaotic" : "calm",
      toneSource: "model",
      days,
    })
  }),
]

import { describe, expect, it } from "vitest"
import { AmnesiaResultSchema } from "@/api/amnesiaAB"
import { handleSimulatorRoutes } from "./index"
import { findSimulatorMemory, simulatorMemoryText } from "./memoryFixtures"

const ask = (question: string) =>
  handleSimulatorRoutes("/api/v5/amnesia-ab", "POST", { question })

describe("simulator Memory A/B", () => {
  it.each([
    "What should I cook tonight?",
    "Help me plan my week",
    "What's my next step on Hiring?",
    "What gift should I get someone close to me?",
  ])("answers %s in the wire shape the app parses", (question) => {
    const res = ask(question)
    expect(res?.status).toBe(200)
    const out = AmnesiaResultSchema.parse(res?.body)
    expect(out.question).toBe(question)
    expect(out.stranger.length).toBeGreaterThan(80)
    const ids = new Set(out.memories.map((m) => m.id))
    for (const segment of out.segments)
      for (const id of segment.memoryIds) expect(ids.has(id)).toBe(true)
    expect(out.usedIds.every((id) => ids.has(id))).toBe(true)
  })

  it("cites only memories the rest of the simulator can open", () => {
    const out = AmnesiaResultSchema.parse(ask("Help me plan my week")?.body)
    expect(out.usedIds.length).toBeGreaterThan(2)
    for (const id of out.usedIds) {
      const memory = findSimulatorMemory(id)
      expect(memory?.id).toBe(id)
      // An unknown id would open the synthesized stand-in instead.
      expect(simulatorMemoryText(memory!, "prompt")).not.toContain(
        "Drive access rollout memo"
      )
    }
  })

  it("refuses an empty question like the backend", () => {
    expect(ask("   ")?.status).toBe(400)
  })
})

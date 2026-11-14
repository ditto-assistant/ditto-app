import { describe, expect, it } from "vitest"
import {
  TwoSelvesDuelSchema,
  TwoSelvesSuggestionsSchema,
} from "@/api/twoSelves"
import { simulatorVerdictContent, twoSelvesRoutes } from "./twoSelves"
import { twoSelvesTopics } from "./twoSelvesFixtures"

const handler = (method: string, pattern: string) =>
  twoSelvesRoutes.find((r) => r.method === method && r.pattern === pattern)!
    .handler

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter(Boolean)
    .join(" ")

describe("two selves simulator fixtures", () => {
  it("quotes every receipt word for word from the correct side", () => {
    for (const topic of twoSelvesTopics) {
      const half = Math.floor(topic.memories.length / 2)
      const past = topic.memories.slice(0, half)
      const present = topic.memories.slice(half)
      expect(topic.rounds.length).toBeGreaterThanOrEqual(3)
      for (const round of topic.rounds) {
        const p = past.find((m) => m.id === round.past.id)
        const n = present.find((m) => m.id === round.present.id)
        expect(p, `${round.past.id} is a past memory`).toBeDefined()
        expect(n, `${round.present.id} is a present memory`).toBeDefined()
        expect(words(p!.text)).toContain(words(round.past.quote))
        expect(words(n!.text)).toContain(words(round.present.quote))
      }
    }
  })

  it("serves responses the app schemas accept", () => {
    const suggestions = TwoSelvesSuggestionsSchema.parse(
      (
        handler("GET", "/api/v5/two-selves/suggestions")({} as never) as {
          body: unknown
        }
      ).body
    )
    expect(suggestions.suggestions).toHaveLength(3)
    const duel = handler(
      "POST",
      "/api/v5/two-selves/duel"
    )({ body: { topic: "Should I go back to the office?" } } as never) as {
      body: unknown
    }
    const parsed = TwoSelvesDuelSchema.parse(duel.body)
    expect(parsed.topic).toBe("Remote work")
    expect(parsed.timeline.filter((p) => p.side === "past")).toHaveLength(4)
  })

  it("writes the dated belief the backend writes", () => {
    const content = simulatorVerdictContent({
      topic: "Remote work",
      verdict: "present",
      pastStance: "Working from home gives me my best focus.",
      presentStance: "I do my best work in the studio, next to the team.",
      note: "Two studio days is the sweet spot.",
    })
    expect(content).toMatch(
      /^As of \w+ \d{4}, on Remote work, I stand by my current view: I do my best work in the studio, next to the team\. I used to think: Working from home gives me my best focus\. I have moved on from that\. In my words: Two studio days is the sweet spot\.$/
    )
    expect(simulatorVerdictContent({ topic: "x", verdict: "maybe" })).toBe(null)
  })
})

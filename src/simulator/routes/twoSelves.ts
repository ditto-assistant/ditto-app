/**
 * Two Selves (Receipts Duel) for the simulator: suggestions, duels and
 * verdicts answered from twoSelvesFixtures.ts, shaped exactly like the
 * backend's /api/v5/two-selves/* responses.
 */
import { failure, reply, route } from "./router"
import {
  rememberTwoSelvesRuling,
  type TwoSelvesFixtureTopic,
  twoSelvesTopics,
} from "./twoSelvesFixtures"

const memoryAt = (topic: TwoSelvesFixtureTopic, id: string) =>
  topic.memories.find((memory) => memory.id === id)?.at ?? ""

function duelFor(topic: TwoSelvesFixtureTopic) {
  const half = Math.floor(topic.memories.length / 2)
  return {
    subjectId: topic.subjectId,
    topic: topic.topic,
    pastStance: topic.pastStance,
    presentStance: topic.presentStance,
    shiftAt: memoryAt(topic, topic.shiftId),
    rounds: topic.rounds.map((round) => ({
      point: round.point,
      past: {
        at: memoryAt(topic, round.past.id),
        pairId: round.past.id,
        quote: round.past.quote,
        source: "Ditto",
      },
      present: {
        at: memoryAt(topic, round.present.id),
        pairId: round.present.id,
        quote: round.present.quote,
        source: "Ditto",
      },
    })),
    timeline: topic.memories.map((memory, index) => ({
      at: memory.at,
      pairId: memory.id,
      side: index < half ? "past" : "present",
    })),
    dropped: 0,
  }
}

const findTopic = (body: Record<string, unknown>) => {
  const subjectId = typeof body.subjectId === "string" ? body.subjectId : ""
  if (subjectId) return twoSelvesTopics.find((t) => t.subjectId === subjectId)
  const text = typeof body.topic === "string" ? body.topic.toLowerCase() : ""
  if (!text.trim()) return undefined
  return twoSelvesTopics.find((t) =>
    t.keywords.some((keyword) => text.includes(keyword))
  )
}

const monthYear = () =>
  new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" })

const trimEnd = (text: string) => text.trim().replace(/[.!? ]+$/, "")

/** The same wording the backend's VerdictContent writes. */
export function simulatorVerdictContent(body: Record<string, unknown>) {
  const str = (key: string) =>
    typeof body[key] === "string" ? (body[key] as string).trim() : ""
  const topic = str("topic")
  const past = trimEnd(str("pastStance"))
  const present = trimEnd(str("presentStance"))
  const note = str("note")
  const when = monthYear()
  let content: string
  switch (body.verdict) {
    case "present":
      content = `As of ${when}, on ${topic}, I stand by my current view: ${present}. I used to think: ${past}. I have moved on from that.`
      break
    case "past":
      content = `As of ${when}, on ${topic}, I side with my earlier view: ${past}. Lately I had been saying: ${present}, but I am going back to my earlier view.`
      break
    case "both":
      content = `As of ${when}, on ${topic}, I hold both views; it depends on the situation. Earlier: ${past}. More recently: ${present}.`
      break
    default:
      return null
  }
  return note ? `${content} In my words: ${note}` : content
}

export const twoSelvesRoutes = [
  route("GET", "/api/v5/two-selves/suggestions", () =>
    reply({
      suggestions: twoSelvesTopics.map((topic) => ({
        subjectId: topic.subjectId,
        topic: topic.topic,
        headline: topic.headline,
        pastStance: topic.pastStance,
        presentStance: topic.presentStance,
        from: topic.memories[0].at,
        to: topic.memories[topic.memories.length - 1].at,
        memoryCount: topic.memories.length,
      })),
    })
  ),
  route("POST", "/api/v5/two-selves/duel", ({ body }) => {
    const topic = findTopic(body)
    if (!topic) {
      return reply(
        {
          error:
            "There is not enough history on this topic yet to hear both sides.",
          message:
            "There is not enough history on this topic yet to hear both sides.",
          code: "two_selves_not_enough_history",
          status: 422,
        },
        422
      )
    }
    return reply(duelFor(topic))
  }),
  route("POST", "/api/v5/two-selves/verdict", ({ body }) => {
    const content = simulatorVerdictContent(body)
    if (!content || !String(body.topic ?? "").trim()) {
      return failure(400, "Pick a topic and a ruling, then try again.")
    }
    const saved = { pairId: `sim-two-selves-verdict-${Date.now()}`, content }
    rememberTwoSelvesRuling(saved.pairId, content)
    return reply(saved)
  }),
]

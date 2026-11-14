import { describe, expect, it } from "vitest"
import type { EchoQuestion, EchoRound } from "@/api/echo"
import {
  choiceForKey,
  echoRecall,
  echoShareText,
  nextOpenIndex,
  splitPrompt,
} from "./echoModel"

const question = (
  id: string,
  result?: Partial<NonNullable<EchoQuestion["result"]>>
): EchoQuestion => ({
  id,
  kind: "place",
  subject: `Private subject ${id}`,
  prompt: "You planned the offsite in ____ for May.",
  choices: ["Porto", "Lisbon", "Rome"],
  memory: { at: "2026-04-01T00:00:00Z" },
  ...(result
    ? {
        result: {
          reveal: "You planned the offsite in Lisbon for May.",
          excerpt: "secret memory text",
          pairId: `pair-${id}`,
          choice: 1,
          answer: 1,
          correct: true,
          disputed: false,
          ...result,
        },
      }
    : {}),
})

const round = (questions: EchoQuestion[]): EchoRound => ({
  day: "2026-11-13",
  number: 12,
  questions,
  subjects: [],
  streak: { current: 4, best: 9, playedToday: true },
  score: questions.filter((q) => q.result?.correct).length,
  xp: 0,
  complete: true,
  notEnough: false,
})

describe("echoShareText", () => {
  it("shares squares only, never memory content", () => {
    const text = echoShareText(
      round([
        question("q1", {}),
        question("q2", { correct: false, choice: 0 }),
        question("q3", { correct: false, choice: 0, disputed: true }),
        question("q4"),
      ])
    )
    expect(text).toBe("Echo #12 1/4 · 4🔥\n🟩🟥🟨⬜")
    expect(text).not.toMatch(/Private|Lisbon|secret/)
  })
})

describe("prompt and progress helpers", () => {
  it("splits a prompt around its blank", () => {
    expect(splitPrompt("You met ____ in Lisbon.")).toEqual([
      "You met ",
      " in Lisbon.",
    ])
    expect(splitPrompt("No blank")).toEqual(["No blank", ""])
  })

  it("resumes at the first unanswered question", () => {
    expect(nextOpenIndex(round([question("a", {}), question("b")]))).toBe(1)
    expect(nextOpenIndex(round([question("a", {})]))).toBe(1)
  })

  it("maps number keys to choices", () => {
    expect(choiceForKey("1", 4)).toBe(0)
    expect(choiceForKey("4", 4)).toBe(3)
    expect(choiceForKey("4", 3)).toBeNull()
    expect(choiceForKey("0", 4)).toBeNull()
    expect(choiceForKey("Enter", 4)).toBeNull()
  })
})

describe("echoRecall", () => {
  it("names the best-remembered and the fading subject", () => {
    const view = echoRecall([
      { subject: "Team offsite", correct: 3, total: 3 },
      { subject: "Physio", correct: 1, total: 2 },
      { subject: "Halcyon pilot", correct: 0, total: 3 },
    ])
    expect(view.strongest?.subject).toBe("Team offsite")
    expect(view.fading?.subject).toBe("Halcyon pilot")
  })

  it("says nothing is fading when everything is remembered", () => {
    expect(
      echoRecall([{ subject: "Team offsite", correct: 2, total: 2 }]).fading
    ).toBeUndefined()
  })
})

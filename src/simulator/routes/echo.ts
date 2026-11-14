/**
 * Echo, the daily memory game, for the simulator persona (Maya Rivera).
 *
 * Mirrors backend pkg/services/echo: a question carries no answer and no
 * memory text until it is answered, answers are idempotent, and a dispute
 * ("Actually, it was...") applies only to a wrong answer. Each question's
 * memory resolves through findSimulatorMemory, so "Open memory" works.
 */
import { makeSimulatorMemory } from "../mockChatState"
import { failure, reply, route } from "./router"

interface SimEchoQuestion {
  id: string
  kind: "person" | "place" | "date" | "project" | "number" | "thing"
  subject: string
  prompt: string
  choices: string[]
  answer: number
  pairId: string
  at: string
  source?: string
  said: string
  response: string
}

const QUESTIONS: SimEchoQuestion[] = [
  {
    id: "q1",
    kind: "place",
    subject: "Team offsite",
    prompt: "You planned the team offsite in ____ for the second week of May.",
    choices: ["Porto", "Lisbon", "Barcelona", "Valencia"],
    answer: 1,
    pairId: "sim-echo-offsite",
    at: "2026-03-18T16:20:00.000Z",
    said: "Book the team offsite in Lisbon for the second week of May, somewhere near the river with room for eleven.",
    response:
      "Three venues in Belém fit eleven people and have a riverside terrace. The second week of May is open at two of them.",
  },
  {
    id: "q2",
    kind: "person",
    subject: "Launch prep",
    prompt: "____ flagged that signup emails were landing in spam.",
    choices: ["Jordan", "Priya", "Riley", "Sam"],
    answer: 2,
    pairId: "sim-echo-dkim",
    at: "2026-04-21T09:05:00.000Z",
    source: "Telegram",
    said: "Riley flagged that signup emails are landing in spam. Can you check what changed in DNS this week?",
    response:
      "The DKIM record has a typo in the selector. Fixing the selector should move signup emails back to the inbox.",
  },
  {
    id: "q3",
    kind: "date",
    subject: "Ana's visit",
    prompt: "Your sister Ana lands from Porto on ____.",
    choices: ["May 30", "June 21", "July 2", "June 14"],
    answer: 3,
    pairId: "sim-echo-ana",
    at: "2026-04-02T19:40:00.000Z",
    said: "My sister Ana lands from Porto on June 14. Plan a dinner for four that evening, nothing too far from the airport.",
    response:
      "Two places near the airport take bookings for four on June 14 and have vegetarian menus Ana would like.",
  },
  {
    id: "q4",
    kind: "number",
    subject: "Halcyon pilot",
    prompt: "The Halcyon pilot has signed ____ design partners.",
    choices: ["36", "58", "42", "24"],
    answer: 2,
    pairId: "sim-echo-halcyon",
    at: "2026-04-09T14:10:00.000Z",
    said: "Update for the investor note: the Halcyon pilot has 42 design partners signed and 9 more in legal review.",
    response:
      "Lead with the 42 signed partners, then the 9 in review as pipeline. Keep churn out of this note until the quarter closes.",
  },
  {
    id: "q5",
    kind: "project",
    subject: "Onboarding redesign",
    prompt: "You named the onboarding redesign Project ____.",
    choices: ["Tidewater", "Lighthouse", "Northstar", "Driftwood"],
    answer: 0,
    pairId: "sim-echo-tidewater",
    at: "2026-03-27T11:30:00.000Z",
    said: "Call the onboarding redesign Project Tidewater so it stops getting confused with Halcyon in standups.",
    response:
      "Renamed in the tracker. Tidewater now owns the three onboarding tickets that sat under Halcyon.",
  },
  {
    id: "q6",
    kind: "person",
    subject: "Physio",
    prompt: "____ moved your physio sessions to Thursday mornings.",
    choices: ["Dr. Lindqvist", "Dr. Okafor", "Dr. Patel", "Dr. Moreau"],
    answer: 1,
    pairId: "sim-echo-physio",
    at: "2026-04-14T08:15:00.000Z",
    said: "Dr. Okafor moved my physio sessions to Thursday mornings at 8, so keep those free on my calendar.",
    response:
      "Thursday mornings from 8 to 9 are now blocked as physio for the next six weeks.",
  },
  {
    id: "q7",
    kind: "place",
    subject: "Jordan's farewell",
    prompt: "You picked ____ for Jordan's farewell lunch.",
    choices: ["Tartine", "Café Lumen", "Blue Bottle", "Bar Pisellino"],
    answer: 1,
    pairId: "sim-echo-farewell",
    at: "2026-04-24T12:50:00.000Z",
    said: "Let's do Jordan's farewell lunch at Café Lumen on Friday. Book the long table by the window.",
    response:
      "I booked the long table at Café Lumen for Friday at 12:30, for nine people.",
  },
]

/** The memories behind today's questions, for findSimulatorMemory. */
export const echoSimulatorMemories = QUESTIONS.map((q) =>
  makeSimulatorMemory(q.pairId, q.said, q.response, q.at)
)

// Earlier rounds, as the backend's per-subject tally would read them.
const HISTORY: Record<string, { correct: number; total: number }> = {
  "Team offsite": { correct: 3, total: 3 },
  "Launch prep": { correct: 2, total: 3 },
  "Halcyon pilot": { correct: 0, total: 3 },
  "Ana's visit": { correct: 2, total: 2 },
  Physio: { correct: 1, total: 2 },
}
const PRIOR_STREAK = 3
const BEST_STREAK = 9
const NUMBER = 12

interface SimAnswer {
  q: string
  choice: number
  correct: boolean
  disputed: boolean
}
let answers: SimAnswer[] = []

const today = () => {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const excerpt = (q: SimEchoQuestion) => `${q.said}\n${q.response}`

function simRound() {
  const complete = answers.length >= QUESTIONS.length
  const score = answers.filter((a) => a.correct).length
  const streak = complete ? PRIOR_STREAK + 1 : PRIOR_STREAK
  const tally = new Map(
    Object.entries(HISTORY).map(([subject, v]) => [subject, { ...v }])
  )
  for (const a of answers) {
    const q = QUESTIONS.find((x) => x.id === a.q)
    if (!q || a.disputed) continue
    const t = tally.get(q.subject) ?? { correct: 0, total: 0 }
    t.total++
    if (a.correct) t.correct++
    tally.set(q.subject, t)
  }
  const subjects = [...tally.entries()]
    .map(([subject, v]) => ({ subject, ...v }))
    .sort(
      (a, b) =>
        b.correct * a.total - a.correct * b.total ||
        b.total - a.total ||
        a.subject.localeCompare(b.subject)
    )
  return {
    day: today(),
    number: NUMBER,
    questions: QUESTIONS.map((q) => {
      const a = answers.find((x) => x.q === q.id)
      return {
        id: q.id,
        kind: q.kind,
        subject: q.subject,
        prompt: q.prompt,
        choices: q.choices,
        memory: { at: q.at, ...(q.source ? { source: q.source } : {}) },
        ...(a
          ? {
              result: {
                reveal: q.prompt.replace("____", q.choices[q.answer]),
                excerpt: excerpt(q),
                pairId: q.pairId,
                choice: a.choice,
                answer: q.answer,
                correct: a.correct,
                disputed: a.disputed,
              },
            }
          : {}),
      }
    }),
    subjects: complete ? subjects : [],
    streak: { current: streak, best: BEST_STREAK, playedToday: complete },
    score,
    xp: score * 10 + (complete ? streak * 5 : 0),
    complete,
    notEnough: false,
  }
}

export const echoRoutes = [
  route("GET", "/api/v5/echo/status", () => {
    const r = simRound()
    return reply({
      day: r.day,
      number: r.number,
      streak: r.streak,
      score: r.score,
      total: QUESTIONS.length,
      started: answers.length > 0,
      ready: true,
    })
  }),
  route("GET", "/api/v5/echo/today", () => reply(simRound())),
  route("POST", "/api/v5/echo/answer", ({ body }) => {
    const id = String(body.questionId ?? "")
    const q = QUESTIONS.find((x) => x.id === id)
    if (!q) return failure(400, "That answer could not be recorded.")
    const existing = answers.find((a) => a.q === id)
    if (body.dispute === true) {
      if (!existing || existing.correct)
        return failure(400, "That answer could not be recorded.")
      answers = answers.map((a) => (a.q === id ? { ...a, disputed: true } : a))
      return reply(simRound())
    }
    if (existing) return reply(simRound())
    const choice = Number(body.choice)
    if (!Number.isInteger(choice) || choice < 0 || choice >= q.choices.length)
      return failure(400, "That answer could not be recorded.")
    answers = [
      ...answers,
      { q: id, choice, correct: choice === q.answer, disputed: false },
    ]
    return reply(simRound())
  }),
]

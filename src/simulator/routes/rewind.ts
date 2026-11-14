/**
 * GET /api/v5/rewind for the simulator persona (Maya Rivera). Synthetic only:
 * the counts, subjects and quotes are a plausible year for Maya, a product
 * designer running an onboarding redesign while growing a raised-bed garden.
 * Quote pair ids are prefixed `sim-rewind-` so they never collide with the
 * other fixtures.
 */
import { reply, route } from "./router"

const at = (year: number, month: number, day: number, hour = 10) =>
  new Date(Date.UTC(year, month - 1, day, hour, 0, 0)).toISOString()

/** Monday-start weeks from the week holding Jan 1 to the week holding now. */
function weeks(year: number, until: Date): { key: string; count: number }[] {
  const jan1 = new Date(Date.UTC(year, 0, 1))
  const start = new Date(jan1)
  start.setUTCDate(jan1.getUTCDate() - ((jan1.getUTCDay() + 6) % 7))
  const out: { key: string; count: number }[] = []
  let seed = 7
  for (
    let d = new Date(start);
    d < until && out.length < 53;
    d.setUTCDate(d.getUTCDate() + 7)
  ) {
    seed = (seed * 9301 + 49297) % 233280
    const key = d.toISOString().slice(0, 10)
    const base = 14 + Math.round((seed / 233280) * 22)
    // Launch week for the onboarding redesign, and a quieter August.
    const count =
      key === `${year}-03-09`
        ? 68
        : d.getUTCMonth() === 7
          ? Math.round(base * 0.55)
          : base
    out.push({ key, count })
  }
  return out
}

export function simulatorRewind(year: number) {
  const now = new Date()
  const end = new Date(Date.UTC(year + 1, 0, 1))
  const to = now < end ? now : end
  const weekly = weeks(year, to)
  const total = weekly.reduce((sum, w) => sum + w.count, 0)
  const chat = Math.round(total * 0.58)
  const telegram = Math.round(total * 0.22)
  const slack = Math.round(total * 0.13)
  const busiest = weekly.reduce((best, w) => (w.count > best.count ? w : best))
  return {
    year,
    kgID: "user_memories_simulator",
    timezone: "America/Toronto",
    from: at(year, 1, 1, 5),
    to: to.toISOString(),
    generatedAt: at(year, 11, 10, 14),
    cached: true,
    complete: true,
    total,
    firstAt: at(year, 1, 2, 15),
    lastAt: to.toISOString(),
    sources: [
      { key: "chat", count: chat },
      { key: "telegram", count: telegram },
      { key: "slack", count: slack },
      { key: "mcp", count: total - chat - telegram - slack },
    ],
    subjects: [
      {
        id: "sim-subject-onboarding",
        label: "Onboarding redesign",
        count: 212,
      },
      { id: "sim-subject-garden-beds", label: "Raised-bed garden", count: 148 },
      { id: "sim-subject-jonah", label: "Jonah", count: 131 },
      { id: "sim-subject-pricing", label: "Pricing page", count: 96 },
      { id: "sim-subject-hiring", label: "Hiring a designer", count: 74 },
      { id: "sim-subject-lisbon", label: "Lisbon trip", count: 58 },
    ],
    person: { id: "sim-subject-jonah", label: "Jonah", count: 131 },
    weeks: weekly,
    busiestWeek: busiest,
    changedMind: {
      topic: "annual pricing",
      before: {
        pairID: "sim-rewind-pricing-1",
        at: at(year, 2, 11),
        source: "chat",
        text: "Keep pricing monthly only. Annual plans lock early users in before we have earned it.",
      },
      after: {
        pairID: "sim-rewind-pricing-2",
        at: at(year, 9, 23),
        source: "slack",
        text: "Add an annual plan with two months free. The churn numbers make the case on their own.",
      },
    },
    droppedGoal: {
      goal: "learn conversational Portuguese before Lisbon",
      mentions: 4,
      lastAt: at(year, 4, 9),
      quotes: [
        {
          pairID: "sim-rewind-portuguese-1",
          at: at(year, 1, 6),
          source: "chat",
          text: "Goal for this year: hold a real conversation in Portuguese by the Lisbon trip.",
        },
        {
          pairID: "sim-rewind-portuguese-2",
          at: at(year, 2, 2),
          source: "telegram",
          text: "Plan me twenty minutes of Portuguese practice a day around design reviews.",
        },
        {
          pairID: "sim-rewind-portuguese-3",
          at: at(year, 3, 14),
          source: "chat",
          text: "Quiz me on ordering food in Portuguese, I keep mixing up the verbs.",
        },
        {
          pairID: "sim-rewind-portuguese-4",
          at: at(year, 4, 9),
          source: "chat",
          text: "Portuguese streak broke during launch week. Pick it back up on Monday.",
        },
      ],
    },
    repeatedQuestion: {
      question: "How long do I blanch green beans before freezing?",
      times: 3,
      quotes: [
        {
          pairID: "sim-rewind-beans-1",
          at: at(year, 7, 8),
          source: "chat",
          text: "How long do green beans need in boiling water before they go in the freezer?",
        },
        {
          pairID: "sim-rewind-beans-2",
          at: at(year, 8, 2),
          source: "telegram",
          text: "Blanching time for green beans again? Second harvest is in.",
        },
        {
          pairID: "sim-rewind-beans-3",
          at: at(year, 8, 29),
          source: "chat",
          text: "Remind me how long to blanch green beans, last batch of the year.",
        },
      ],
    },
  }
}

export const rewindRoutes = [
  route("GET", "/api/v5/rewind", ({ query }) => {
    const year = Number(query.get("year")) || new Date().getFullYear()
    return reply(simulatorRewind(year))
  }),
]

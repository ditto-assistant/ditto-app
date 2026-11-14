/**
 * Memory A/B (POST /api/v5/amnesia-ab) for the simulator persona, Maya Rivera.
 * Every memory id below already exists in the simulator's fixtures
 * (mockChatState seed memories and memoryFixtures' subject memories), so a
 * tapped chip opens the same conversation the rest of the app shows.
 */
import { failure, route } from "./router"

interface FixtureMemory {
  id: string
  title: string
  source: string
  timestamp: string
}

interface Fixture {
  stranger: string
  segments: Array<{ text: string; memoryIds: string[] }>
  memories: FixtureMemory[]
}

const memories = {
  recipes: {
    id: "sim-memory-recipes",
    title: "Favorite pasta sauce recipes",
    source: "chat",
    timestamp: "2026-02-02T18:40:00Z",
  },
  allergy: {
    id: "sim-memory-allergy",
    title: "Allergic to tomato leaves",
    source: "chat",
    timestamp: "2026-03-30T09:12:00Z",
  },
  garden: {
    id: "sim-memory-garden",
    title: "Raised-bed garden plan",
    source: "chat",
    timestamp: "2026-04-12T15:04:00Z",
  },
  hiring: {
    id: "sim-memory-hiring-1",
    title: "Senior designer interview loop",
    source: "chat",
    timestamp: "2026-04-27T15:30:00Z",
  },
  research: {
    id: "sim-memory-research-1",
    title: "Customer interviews on memory recall",
    source: "chat:slack:research",
    timestamp: "2026-04-25T10:15:00Z",
  },
  support: {
    id: "sim-memory-support-1",
    title: "Support ticket themes",
    source: "mcp",
    timestamp: "2026-04-26T09:40:00Z",
  },
} satisfies Record<string, FixtureMemory>

const cooking: Fixture = {
  stranger:
    "A simple weeknight option is a sheet-pan dinner: chicken thighs or chickpeas with whatever vegetables you have, olive oil, garlic and a squeeze of lemon, roasted at 220°C for about 30 minutes. If you want something faster, a stir-fry with rice works well. Pasta with a jarred sauce and a side salad is another easy choice. Pick based on what is already in your fridge and how much time you have.",
  segments: [
    { text: "Make the ", memoryIds: [] },
    {
      text: "brown-butter sage sauce from your saved recipes",
      memoryIds: [memories.recipes.id],
    },
    {
      text: ", and use the note you left last time: less butter, more sage. ",
      memoryIds: [memories.recipes.id],
    },
    { text: "Toss it with whatever pasta you have and add ", memoryIds: [] },
    {
      text: "the lettuce from the cedar beds",
      memoryIds: [memories.garden.id],
    },
    { text: " as a quick side salad. ", memoryIds: [] },
    {
      text: "If you go for the slow-roasted marinara instead, the fruit is fine for you, but wear gloves when you pick from the vines, since the leaves are what you react to.",
      memoryIds: [memories.allergy.id, memories.recipes.id],
    },
  ],
  memories: [memories.recipes, memories.garden, memories.allergy],
}

const week: Fixture = {
  stranger:
    "Start by listing your fixed commitments, then block two or three focused work sessions on the days you have the most energy. Group meetings together where you can, keep one buffer afternoon for anything that slips, and pick the three outcomes that would make the week a success. Review the plan on Wednesday and adjust. Leave room for rest, exercise and time with people who matter to you.",
  segments: [
    { text: "Three things anchor this week. ", memoryIds: [] },
    {
      text: "First, finish the senior designer interview loop: the portfolio walkthrough and the 90-minute onboarding critique both need a date",
      memoryIds: [memories.hiring.id],
    },
    { text: ". Second, ", memoryIds: [] },
    {
      text: "fold the Drive permission tickets into the staged rollout review",
      memoryIds: [memories.support.id],
    },
    {
      text: " instead of opening a new track. Third, block an hour to ",
      memoryIds: [],
    },
    {
      text: "write up the five customer interviews, since three of them trust recall more when Ditto cites its source",
      memoryIds: [memories.research.id],
    },
    { text: ". Keep Saturday morning for ", memoryIds: [] },
    {
      text: "the garden: peppers and squash go in after the mid-May frost",
      memoryIds: [memories.garden.id],
    },
    { text: ".", memoryIds: [] },
  ],
  memories: [
    memories.hiring,
    memories.support,
    memories.research,
    memories.garden,
  ],
}

const nextStep: Fixture = {
  stranger:
    "A good next step is to write down where the project stands today, the single biggest open question, and who can answer it. Then schedule a short conversation with that person this week. Break the remaining work into small tasks with owners and dates, and decide what you will measure to know it is working. Revisit the plan in two weeks.",
  segments: [
    { text: "Your next step is ", memoryIds: [] },
    {
      text: "the design critique stage: send the onboarding flow to candidates ahead of the 90-minute session",
      memoryIds: [memories.hiring.id],
    },
    { text: ", and ", memoryIds: [] },
    {
      text: "keep the take-home optional so strong candidates with full-time jobs can still apply",
      memoryIds: [memories.hiring.id],
    },
    {
      text: ". After that, line up the values conversation with the founders.",
      memoryIds: [],
    },
  ],
  memories: [memories.hiring, memories.research],
}

const gift: Fixture = {
  stranger:
    "Think about what the person enjoys and what they have mentioned wanting lately. Experiences such as a class, concert tickets or a nice dinner are often remembered longer than objects. A thoughtful book, a quality version of something they use every day, or a handwritten note with a small gift also works well.",
  segments: [
    {
      text: "Ditto found nothing about the people close to you, so this answer stays general: ",
      memoryIds: [],
    },
    {
      text: "an experience you can share usually lands better than an object. Tell Ditto who it is for and what they love, and the next answer will be about them.",
      memoryIds: [],
    },
  ],
  memories: [],
}

function pickFixture(question: string): Fixture {
  const q = question.toLowerCase()
  if (/cook|dinner|eat|recipe|meal|lunch/.test(q)) return cooking
  if (/week|plan|schedule|today|tomorrow/.test(q)) return week
  if (/gift|present|birthday/.test(q)) return gift
  return nextStep
}

export const amnesiaABRoutes = [
  route("POST", "/api/v5/amnesia-ab", ({ body }) => {
    const question =
      typeof body.question === "string" ? body.question.trim() : ""
    if (!question || question.length > 500)
      return failure(400, "Ask a question of up to 500 characters.")
    const fixture = pickFixture(question)
    const used = new Set(fixture.segments.flatMap((s) => s.memoryIds))
    return {
      question,
      stranger: fixture.stranger,
      segments: fixture.segments,
      memories: fixture.memories,
      usedIds: fixture.memories.map((m) => m.id).filter((id) => used.has(id)),
      model: "openai/gpt-5.6-luna",
    }
  }),
]

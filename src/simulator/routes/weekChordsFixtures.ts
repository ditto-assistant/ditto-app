/**
 * Maya's last seven days for "Your Week in Chords". Synthetic data only.
 *
 * Dates are relative to today so the week is always "this week". The memories
 * are also served by memoryFixtures.ts, so tapping one on /week opens it in
 * the memory viewer like any other memory.
 */
import type { Memory } from "@/types/memory"
import { makeSimulatorMemory } from "../mockChatState"

type Tone = "calm" | "tense" | "joyful" | "chaotic"

export interface WeekFixtureDay {
  /** Days before today (6 = first bar, 0 = today). */
  ago: number
  count: number
  subjects: Array<{ id: string; label: string; count: number }>
  tone: Tone | null
  caption: string | null
  memories: Array<{
    id: string
    prompt: string
    response: string
    hour: number
  }>
}

const launch = { id: "sim-subject-launch", label: "Launch planning" }
const pricing = { id: "sim-subject-pricing", label: "Pricing" }
const hiring = { id: "sim-subject-hiring", label: "Hiring" }
const research = { id: "sim-subject-research", label: "Market research" }
const support = { id: "sim-subject-support", label: "Customer support" }

export const WEEK_DAYS: WeekFixtureDay[] = [
  {
    ago: 6,
    count: 14,
    subjects: [
      { ...launch, count: 9 },
      { ...research, count: 3 },
    ],
    tone: "joyful",
    caption: "Launch date finally locked",
    memories: [
      {
        id: "sim-week-1-a",
        prompt: "We picked the launch date. Help me tell the team.",
        response:
          "Drafted a short note for the team channel: launch is set for the first Tuesday of next month, the beta list gets access two days earlier, and the go or no-go review moves to the Friday before.",
        hour: 10,
      },
      {
        id: "sim-week-1-b",
        prompt: "List what has to be true before we open the beta list.",
        response:
          "Four things: Drive permission prompts fixed, the pricing page live, support macros written for the top five questions, and the onboarding email reviewed by two people outside the team.",
        hour: 15,
      },
    ],
  },
  {
    ago: 5,
    count: 19,
    subjects: [
      { ...pricing, count: 11 },
      { ...launch, count: 6 },
    ],
    tone: "tense",
    caption: "Pricing tiers keep shifting",
    memories: [
      {
        id: "sim-week-2-a",
        prompt: "Compare the three pricing options again with the new costs.",
        response:
          "Option B still covers costs at the starter tier with a 31% margin. Option A loses money for anyone above 400 messages a month, and option C confuses the free tier with the trial.",
        hour: 9,
      },
      {
        id: "sim-week-2-b",
        prompt: "Finance wants a usage cap on the starter plan. Draft a reply.",
        response:
          "Suggested a soft cap at 1,500 messages with a clear in-app notice at 80%, so nobody hits a wall mid-task, and a review of real usage after the first month.",
        hour: 14,
      },
      {
        id: "sim-week-2-c",
        prompt: "Which launch tasks move if pricing slips a week?",
        response:
          "The pricing page, the billing emails and the beta invite copy all depend on final numbers. Everything else, including the support macros, can go ahead.",
        hour: 18,
      },
    ],
  },
  {
    ago: 4,
    count: 22,
    subjects: [
      { ...pricing, count: 12 },
      { ...launch, count: 8 },
      { ...support, count: 2 },
    ],
    tone: "tense",
    caption: "The deadline thread",
    memories: [
      {
        id: "sim-week-3-a",
        prompt: "Summarize the deadline thread with the design team.",
        response:
          "The team can finish the pricing page by Thursday if copy is final on Wednesday morning. The open question is whether annual plans ship on day one or a week later.",
        hour: 11,
      },
      {
        id: "sim-week-3-b",
        prompt:
          "Write the decision note: annual plans ship a week after launch.",
        response:
          "Wrote the note with the reason up front: a single price list on launch day keeps support simple. Annual plans follow seven days later and a launch discount for anyone who subscribed monthly in week one.",
        hour: 17,
      },
    ],
  },
  {
    ago: 3,
    count: 0,
    subjects: [],
    tone: null,
    caption: null,
    memories: [],
  },
  {
    ago: 2,
    count: 6,
    subjects: [{ ...hiring, count: 4 }],
    tone: "calm",
    caption: "A calm interview loop",
    memories: [
      {
        id: "sim-week-5-a",
        prompt: "Prep questions for tomorrow's product designer interview.",
        response:
          "Six questions built around the onboarding critique, plus one about a project that failed and what the candidate changed afterwards.",
        hour: 16,
      },
      {
        id: "sim-week-5-b",
        prompt: "Notes from the portfolio walkthrough with Priya.",
        response:
          "Strong systems thinking and clear writing. Follow up on how she works with engineering under deadline pressure.",
        hour: 13,
      },
    ],
  },
  {
    ago: 1,
    count: 11,
    subjects: [
      { ...research, count: 5 },
      { ...launch, count: 4 },
    ],
    tone: "joyful",
    caption: "Customers asked for citations",
    memories: [
      {
        id: "sim-week-6-a",
        prompt: "What did today's two customer calls have in common?",
        response:
          "Both want to see where an answer came from. One called the source links the reason she trusts recall, and both asked to pin memories they never want lost.",
        hour: 12,
      },
      {
        id: "sim-week-6-b",
        prompt: "Add memory citations to the launch story.",
        response:
          "Added a line to the launch post and the demo script: every recalled memory links to the conversation it came from.",
        hour: 16,
      },
    ],
  },
  {
    ago: 0,
    count: 8,
    subjects: [
      { ...launch, count: 6 },
      { ...support, count: 2 },
    ],
    tone: "calm",
    caption: "Launch notes sent, exhale",
    memories: [
      {
        id: "sim-week-7-a",
        prompt: "Tidy the launch notes so I can send them.",
        response:
          "Final launch notes are ready: dates, owners, the go or no-go checklist and the support rota for launch week.",
        hour: 10,
      },
      {
        id: "sim-week-7-b",
        prompt: "Plan a quiet weekend. Nothing work related.",
        response:
          "Saturday morning at the farmers market, then the cedar beds: peas and lettuce go in along the south fence. Sunday is free.",
        hour: 17,
      },
    ],
  },
]

/** A scattered week for `?scenario=week-chaotic`. */
export const WEEK_CHAOTIC_TONES: Array<{ tone: Tone; caption: string }> = [
  { tone: "chaotic", caption: "Five fires before lunch" },
  { tone: "tense", caption: "Pricing tiers keep shifting" },
  { tone: "chaotic", caption: "Three deadlines, one day" },
  { tone: "chaotic", caption: "Weekend inbox, no rest" },
  { tone: "tense", caption: "Interview loop overran" },
  { tone: "joyful", caption: "Customers asked for citations" },
  { tone: "chaotic", caption: "Launch notes rewritten twice" },
]

const DAY_MS = 86_400_000

/** Today's date (YYYY-MM-DD) in a time zone, shifted by whole days. */
export const localDate = (
  timeZone: string,
  daysAgo: number,
  now = Date.now()
) => {
  const format = (zone: string) =>
    new Date(now - daysAgo * DAY_MS).toLocaleDateString("en-CA", {
      timeZone: zone,
    })
  try {
    return format(timeZone)
  } catch {
    return format("UTC")
  }
}

const memoryTimestamp = (ago: number, hour: number) => {
  const date = localDate("UTC", ago)
  return `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`
}

/** Every week memory as a Memory, for the memory viewer and lookups. */
export function simulatorWeekMemories(): Memory[] {
  return WEEK_DAYS.flatMap((day) =>
    day.memories.map((memory) =>
      makeSimulatorMemory(
        memory.id,
        memory.prompt,
        memory.response,
        memoryTimestamp(day.ago, memory.hour)
      )
    )
  )
}

export const weekMemoryTimestamp = memoryTimestamp

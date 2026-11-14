/**
 * Two Selves fixtures for the simulator persona (Maya Rivera, product
 * designer). Every round quotes its cited memory word for word, the same
 * check the backend runs (pkg/services/twoselves/quotes.go); the test next
 * to this file enforces it, so a fixture can never show a receipt the
 * memory does not contain.
 *
 * Plain data only: memoryFixtures.ts imports these memories so a tapped
 * receipt opens the real conversation in the memory viewer.
 */
import type { Memory } from "@/types/memory"
import { makeSimulatorMemory } from "../mockChatState"

export interface TwoSelvesFixtureMemory {
  id: string
  at: string
  text: string
  reply: string
}

export interface TwoSelvesFixtureRound {
  point: string
  past: { id: string; quote: string }
  present: { id: string; quote: string }
}

export interface TwoSelvesFixtureTopic {
  subjectId: string
  topic: string
  keywords: string[]
  headline: string
  pastStance: string
  presentStance: string
  shiftId: string
  /** Oldest first; the first half is "past", the rest "present". */
  memories: TwoSelvesFixtureMemory[]
  rounds: TwoSelvesFixtureRound[]
}

export const twoSelvesTopics: TwoSelvesFixtureTopic[] = [
  {
    subjectId: "sim-two-selves-remote",
    topic: "Remote work",
    keywords: ["remote", "office", "studio", "wfh"],
    headline: "You changed your mind about remote work.",
    pastStance: "Working from home gives me my best focus.",
    presentStance: "I do my best work in the studio, next to the team.",
    shiftId: "sim-two-selves-remote-4",
    memories: [
      {
        id: "sim-two-selves-remote-1",
        at: "2025-02-11T08:20:00.000Z",
        text: "Remote work is the best thing that happened to my focus. No commute means two extra hours of deep work before anyone pings me.",
        reply:
          "Noted. I'll keep your mornings free of meeting suggestions before 10.",
      },
      {
        id: "sim-two-selves-remote-2",
        at: "2025-04-03T16:05:00.000Z",
        text: "I do not miss the office at all. A good Slack thread beats a meeting that could have been a doc.",
        reply:
          "I'll draft async updates for the design reviews instead of booking calls.",
      },
      {
        id: "sim-two-selves-remote-3",
        at: "2025-06-19T07:45:00.000Z",
        text: "Sketching at the kitchen table again. The quiet mornings are where my best design ideas come from.",
        reply: "Saved the three onboarding sketches to your Aurora folder.",
      },
      {
        id: "sim-two-selves-remote-4",
        at: "2025-08-27T19:30:00.000Z",
        text: "Our offsite in Lisbon surprised me. We settled the pricing page in one afternoon after three weeks of async threads.",
        reply:
          "I added the pricing page decision and the offsite notes to the launch plan.",
      },
      {
        id: "sim-two-selves-remote-5",
        at: "2025-12-09T09:10:00.000Z",
        text: "I am going into the studio three days a week now. Hallway critiques catch problems before they reach Figma.",
        reply:
          "Updated your calendar holds: studio Monday, Tuesday and Thursday.",
      },
      {
        id: "sim-two-selves-remote-6",
        at: "2026-03-14T18:40:00.000Z",
        text: "Remote days blur together. I lose the small conversations that shape the work.",
        reply:
          "Want me to move Friday's design sync into the studio when people are in?",
      },
      {
        id: "sim-two-selves-remote-7",
        at: "2026-07-22T12:00:00.000Z",
        text: "Proposed studio Tuesdays and Thursdays for the whole design team. Decisions land in a day instead of a week.",
        reply: "Drafted the proposal for the team channel with the new rhythm.",
      },
      {
        id: "sim-two-selves-remote-8",
        at: "2026-10-05T08:00:00.000Z",
        text: "I still guard one quiet morning at home each week for deep work, but the studio is where the team thinks out loud.",
        reply: "Wednesday mornings stay blocked as home focus time.",
      },
    ],
    rounds: [
      {
        point: "Where does your best work happen?",
        past: {
          id: "sim-two-selves-remote-3",
          quote: "The quiet mornings are where my best design ideas come from.",
        },
        present: {
          id: "sim-two-selves-remote-5",
          quote: "Hallway critiques catch problems before they reach Figma.",
        },
      },
      {
        point: "Meetings or threads?",
        past: {
          id: "sim-two-selves-remote-2",
          quote:
            "A good Slack thread beats a meeting that could have been a doc.",
        },
        present: {
          id: "sim-two-selves-remote-7",
          quote: "Decisions land in a day instead of a week.",
        },
      },
      {
        point: "What does a day at home give you?",
        past: {
          id: "sim-two-selves-remote-1",
          quote:
            "No commute means two extra hours of deep work before anyone pings me.",
        },
        present: {
          id: "sim-two-selves-remote-6",
          quote:
            "Remote days blur together. I lose the small conversations that shape the work.",
        },
      },
      {
        point: "Is there a middle ground?",
        past: {
          id: "sim-two-selves-remote-2",
          quote: "I do not miss the office at all.",
        },
        present: {
          id: "sim-two-selves-remote-8",
          quote:
            "I still guard one quiet morning at home each week for deep work",
        },
      },
    ],
  },
  {
    subjectId: "sim-two-selves-running",
    topic: "Morning runs",
    keywords: ["run", "running", "5k", "marathon"],
    headline: "You went from 5:40 alarms to evening runs.",
    pastStance: "A run only counts if it happens before 7am.",
    presentStance: "Evening runs suit my energy, and I run faster.",
    shiftId: "sim-two-selves-running-4",
    memories: [
      {
        id: "sim-two-selves-running-1",
        at: "2025-01-08T06:55:00.000Z",
        text: "Runs only count before 7am. If I skip the morning slot the whole day goes sideways.",
        reply: "Logged your 6k loop by the river.",
      },
      {
        id: "sim-two-selves-running-2",
        at: "2025-03-30T05:50:00.000Z",
        text: "Set the alarm for 5:40 again. Morning runs are my non-negotiable.",
        reply: "Alarm reminder saved for weekdays.",
      },
      {
        id: "sim-two-selves-running-3",
        at: "2025-06-02T06:30:00.000Z",
        text: "Dragged myself out at 6am and ran the slowest 5k of the year.",
        reply: "Logged it. That is three slow mornings in a row.",
      },
      {
        id: "sim-two-selves-running-4",
        at: "2025-10-15T19:20:00.000Z",
        text: "Tried an evening run after the design review and it was my fastest 5k in months.",
        reply: "Logged 5k in 24:10, your best since March.",
      },
      {
        id: "sim-two-selves-running-5",
        at: "2026-02-20T20:05:00.000Z",
        text: "Evening runs fit my energy better. Mornings are for sketching now.",
        reply: "Moved your run reminder to 6:30pm.",
      },
      {
        id: "sim-two-selves-running-6",
        at: "2026-09-11T18:45:00.000Z",
        text: "Signed up for the October half marathon. The plan is three evening runs and one long Sunday morning run.",
        reply: "Built the 12-week plan around your evening slots.",
      },
    ],
    rounds: [
      {
        point: "When do you run best?",
        past: {
          id: "sim-two-selves-running-1",
          quote: "Runs only count before 7am.",
        },
        present: {
          id: "sim-two-selves-running-5",
          quote: "Evening runs fit my energy better.",
        },
      },
      {
        point: "What did the stopwatch say?",
        past: {
          id: "sim-two-selves-running-3",
          quote: "ran the slowest 5k of the year",
        },
        present: {
          id: "sim-two-selves-running-4",
          quote: "it was my fastest 5k in months",
        },
      },
      {
        point: "What survived?",
        past: {
          id: "sim-two-selves-running-2",
          quote: "Morning runs are my non-negotiable.",
        },
        present: {
          id: "sim-two-selves-running-6",
          quote: "three evening runs and one long Sunday morning run",
        },
      },
    ],
  },
  {
    subjectId: "sim-two-selves-onboarding",
    topic: "The onboarding rewrite",
    keywords: ["onboarding", "rewrite"],
    headline: "You argued for a rewrite, then fixed three screens.",
    pastStance: "The onboarding flow needs a rewrite from scratch.",
    presentStance: "Fixing the screens people use beats a clean slate.",
    shiftId: "sim-two-selves-onboarding-4",
    memories: [
      {
        id: "sim-two-selves-onboarding-1",
        at: "2025-05-06T14:00:00.000Z",
        text: "The onboarding flow is beyond saving. We should rewrite it from scratch with the new design system.",
        reply: "Started a rewrite brief in your Aurora docs.",
      },
      {
        id: "sim-two-selves-onboarding-2",
        at: "2025-06-24T11:30:00.000Z",
        text: "Pitched the full onboarding rewrite to Jordan. Eight weeks, new components, no legacy screens.",
        reply: "Saved the pitch deck and Jordan's questions.",
      },
      {
        id: "sim-two-selves-onboarding-3",
        at: "2025-08-12T17:15:00.000Z",
        text: "Rewrite estimate slipped to fourteen weeks. Still worth it for a clean foundation.",
        reply: "Updated the roadmap with the new estimate.",
      },
      {
        id: "sim-two-selves-onboarding-4",
        at: "2025-11-03T10:00:00.000Z",
        text: "Session replays show people drop at three screens, not twelve. Fixing those three first.",
        reply: "Listed the three screens with their drop-off rates.",
      },
      {
        id: "sim-two-selves-onboarding-5",
        at: "2026-01-28T15:45:00.000Z",
        text: "Shipped the new permissions screen inside the old flow. Activation went up 9 percent in two weeks.",
        reply: "Added the activation chart to the weekly update.",
      },
      {
        id: "sim-two-selves-onboarding-6",
        at: "2026-05-19T09:20:00.000Z",
        text: "A rewrite would have cost us a quarter. Small fixes to the screens people use beat a clean slate.",
        reply: "Saved this as a principle in your design notes.",
      },
    ],
    rounds: [
      {
        point: "How big is the problem?",
        past: {
          id: "sim-two-selves-onboarding-1",
          quote: "The onboarding flow is beyond saving.",
        },
        present: {
          id: "sim-two-selves-onboarding-4",
          quote:
            "Session replays show people drop at three screens, not twelve.",
        },
      },
      {
        point: "What does it cost?",
        past: {
          id: "sim-two-selves-onboarding-2",
          quote: "Eight weeks, new components, no legacy screens.",
        },
        present: {
          id: "sim-two-selves-onboarding-6",
          quote: "A rewrite would have cost us a quarter.",
        },
      },
      {
        point: "What wins?",
        past: {
          id: "sim-two-selves-onboarding-3",
          quote: "Still worth it for a clean foundation.",
        },
        present: {
          id: "sim-two-selves-onboarding-5",
          quote: "Activation went up 9 percent in two weeks.",
        },
      },
    ],
  },
]

/** Rulings saved this session, so "Open memory" shows the saved text. */
const savedRulings: Memory[] = []

export const rememberTwoSelvesRuling = (pairID: string, content: string) => {
  savedRulings.push(
    makeSimulatorMemory(
      pairID,
      content,
      "Saved. I'll quote this view from now on.",
      new Date().toISOString()
    )
  )
}

/** Every Two Selves memory as a viewer-ready simulator memory. */
export const twoSelvesMemories = (): Memory[] => [
  ...twoSelvesTopics.flatMap((topic) =>
    topic.memories.map((memory) =>
      makeSimulatorMemory(memory.id, memory.text, memory.reply, memory.at)
    )
  ),
  ...savedRulings,
]

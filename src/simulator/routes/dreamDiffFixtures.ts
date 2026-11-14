/**
 * Dream Diff fixtures for the simulator persona: the memories a night shift
 * proposes to merge, question, retire or promote. They are registered with
 * memoryFixtures.knownMemories so every source link opens the real memory.
 * Synthetic data only.
 */
import type { Memory } from "@/types/memory"
import { makeSimulatorMemory } from "../mockChatState"

type Fixture = [id: string, prompt: string, response: string, at: string]

const fixtures: Fixture[] = [
  // Merges
  [
    "sim-dream-beds-a",
    "Planning two cedar raised beds along the south fence this spring.",
    "Good spot. The south fence gets the most sun, so peas and lettuce can go in first.",
    "2026-03-02T16:20:00.000Z",
  ],
  [
    "sim-dream-beds-b",
    "The garden plan is two 4x8 cedar beds on the south fence, peas and lettuce first, peppers after the last frost.",
    "Saved the bed layout and the planting order.",
    "2026-04-11T09:05:00.000Z",
  ],
  [
    "sim-dream-standup-a",
    "Team standup moved to 9:30 on Tuesdays and Thursdays.",
    "Noted. I'll stop suggesting 9:00 meetings on those days.",
    "2026-05-06T14:10:00.000Z",
  ],
  [
    "sim-dream-standup-b",
    "Reminder for later: standup is 9:30 on Tue and Thu now.",
    "Got it.",
    "2026-05-20T08:45:00.000Z",
  ],
  [
    "sim-dream-standup-c",
    "Standups are at 9:30, twice a week.",
    "Saved.",
    "2026-06-03T08:50:00.000Z",
  ],
  [
    "sim-dream-marinara-a",
    "My marinara: San Marzano tomatoes, slow roasted with a whole head of garlic for two hours.",
    "Saved your slow-roasted marinara.",
    "2026-04-02T19:30:00.000Z",
  ],
  [
    "sim-dream-marinara-b",
    "Save the slow-roasted marinara again: San Marzanos, garlic, two hours at 300F, basil at the end.",
    "Saved, with the basil note.",
    "2026-08-14T18:55:00.000Z",
  ],
  [
    "sim-dream-portfolio-a",
    "The senior designer loop starts with a portfolio walkthrough.",
    "Added it as stage one of the interview loop.",
    "2026-04-27T15:40:00.000Z",
  ],
  [
    "sim-dream-portfolio-b",
    "First stage of the design interview is the portfolio review, 45 minutes, two interviewers.",
    "Updated the loop with the length and the panel.",
    "2026-05-12T11:15:00.000Z",
  ],
  // Contradictions
  [
    "sim-dream-coffee-march",
    "I take my coffee black, no sugar.",
    "Noted for café suggestions.",
    "2026-03-09T07:55:00.000Z",
  ],
  [
    "sim-dream-coffee-october",
    "Switched to oat milk flat whites, black coffee is over for me.",
    "Noted. Oat milk flat whites from now on.",
    "2026-10-21T08:10:00.000Z",
  ],
  [
    "sim-dream-launch-sept",
    "Aurora launches publicly on September 15.",
    "Added September 15 to the launch plan.",
    "2026-06-18T17:00:00.000Z",
  ],
  [
    "sim-dream-launch-oct",
    "The Aurora launch moved to October 6 so the status page can ship first.",
    "Moved the launch plan to October 6.",
    "2026-09-02T13:25:00.000Z",
  ],
  // Stale facts
  [
    "sim-dream-lisbon",
    "Flying to Lisbon on June 12 for the design conference, back on the 16th.",
    "Saved the trip dates.",
    "2026-05-01T10:00:00.000Z",
  ],
  [
    "sim-dream-investor-update",
    "Draft the Q2 investor update by June 30.",
    "I'll remind you the week before.",
    "2026-06-10T12:30:00.000Z",
  ],
  [
    "sim-dream-framer-trial",
    "The Framer trial for the landing page ends August 3.",
    "Noted the trial end date.",
    "2026-07-20T16:45:00.000Z",
  ],
  // Repeated corrections
  [
    "sim-dream-brief-1",
    "Shorter replies please, bullet points are fine.",
    "Understood.",
    "2026-07-02T09:20:00.000Z",
  ],
  [
    "sim-dream-brief-2",
    "Too long again. Keep it to a few lines.",
    "Sorry about that. Keeping it short.",
    "2026-08-19T21:05:00.000Z",
  ],
  [
    "sim-dream-brief-3",
    "Can you keep answers brief unless I ask for detail?",
    "Will do.",
    "2026-10-03T13:40:00.000Z",
  ],
  [
    "sim-dream-metric-1",
    "Use metric for the garden measurements.",
    "Switching to centimeters.",
    "2026-04-20T17:15:00.000Z",
  ],
  [
    "sim-dream-metric-2",
    "Centimeters please, not inches.",
    "Got it, centimeters.",
    "2026-06-30T18:00:00.000Z",
  ],
]

export const simulatorDreamDiffMemories: Memory[] = fixtures.map(
  ([id, prompt, response, at]) => makeSimulatorMemory(id, prompt, response, at)
)

const byID = new Map(fixtures.map((fixture) => [fixture[0], fixture]))

export const dreamDiffSource = (pairID: string) => {
  const fixture = byID.get(pairID)
  return {
    pairID,
    at: fixture?.[3],
    text: fixture?.[1] ?? "",
  }
}

type ItemSeed = {
  id: string
  kind: "merge" | "contradiction" | "stale" | "promote"
  title: string
  detail: string
  question?: string
  proposal?: string
  keepPairID?: string
  pairIDs: string[]
}

export const dreamDiffItemSeeds: ItemSeed[] = [
  {
    id: "dd-merge-standup",
    kind: "merge",
    title: "Standup time, saved three times",
    detail:
      "Three memories record the same 9:30 Tuesday and Thursday standup. Keep the first and retire the copies.",
    proposal: "Standup is at 9:30 on Tuesdays and Thursdays.",
    keepPairID: "sim-dream-standup-a",
    pairIDs: [
      "sim-dream-standup-a",
      "sim-dream-standup-b",
      "sim-dream-standup-c",
    ],
  },
  {
    id: "dd-contra-coffee",
    kind: "contradiction",
    title: "Your coffee order changed",
    detail: "These two can't both be current.",
    question:
      "In March you said you take your coffee black. In October you switched to oat milk flat whites. Which is current?",
    keepPairID: "sim-dream-coffee-october",
    pairIDs: ["sim-dream-coffee-march", "sim-dream-coffee-october"],
  },
  {
    id: "dd-merge-beds",
    kind: "merge",
    title: "Raised beds, described twice",
    detail:
      "The April memory has everything the March one does, plus the bed size and planting order.",
    proposal:
      "Two 4x8 cedar beds on the south fence, peas and lettuce first, peppers after the last frost.",
    keepPairID: "sim-dream-beds-b",
    pairIDs: ["sim-dream-beds-a", "sim-dream-beds-b"],
  },
  {
    id: "dd-stale-lisbon",
    kind: "stale",
    title: "The Lisbon trip is over",
    detail:
      "You flew back on June 16. Retire it so trip planning stops treating it as upcoming.",
    pairIDs: ["sim-dream-lisbon"],
  },
  {
    id: "dd-promote-brief",
    kind: "promote",
    title: "You keep asking for shorter replies",
    detail:
      "Three times since July. Make it a standing preference so you never have to say it again.",
    proposal: "Keep replies to a few lines unless I ask for detail.",
    pairIDs: ["sim-dream-brief-1", "sim-dream-brief-2", "sim-dream-brief-3"],
  },
  {
    id: "dd-contra-launch",
    kind: "contradiction",
    title: "Two launch dates for Aurora",
    detail: "The plan moved once. Only one date can be right.",
    question:
      "In June you said Aurora launches September 15. In September you moved it to October 6. Which is current?",
    keepPairID: "sim-dream-launch-oct",
    pairIDs: ["sim-dream-launch-sept", "sim-dream-launch-oct"],
  },
  {
    id: "dd-merge-marinara",
    kind: "merge",
    title: "The marinara recipe, saved twice",
    detail:
      "The August version adds the oven temperature and the basil. Keep it and retire the April one.",
    proposal:
      "Slow-roasted marinara: San Marzanos, a head of garlic, two hours at 300F, basil at the end.",
    keepPairID: "sim-dream-marinara-b",
    pairIDs: ["sim-dream-marinara-a", "sim-dream-marinara-b"],
  },
  {
    id: "dd-stale-investor",
    kind: "stale",
    title: "Q2 investor update deadline passed",
    detail: "June 30 has come and gone, and the reminder still sits in memory.",
    pairIDs: ["sim-dream-investor-update"],
  },
  {
    id: "dd-merge-portfolio",
    kind: "merge",
    title: "Portfolio stage, noted twice",
    detail:
      "Both describe stage one of the designer loop. The May memory has the length and the panel.",
    proposal:
      "Stage one of the senior designer loop is a 45 minute portfolio review with two interviewers.",
    keepPairID: "sim-dream-portfolio-b",
    pairIDs: ["sim-dream-portfolio-a", "sim-dream-portfolio-b"],
  },
  {
    id: "dd-stale-framer",
    kind: "stale",
    title: "The Framer trial ended",
    detail: "The trial ended on August 3.",
    pairIDs: ["sim-dream-framer-trial"],
  },
  {
    id: "dd-promote-metric",
    kind: "promote",
    title: "Metric units, asked for twice",
    detail: "Both times for the garden. Remember it everywhere.",
    proposal: "Use metric units.",
    pairIDs: ["sim-dream-metric-1", "sim-dream-metric-2"],
  },
]

export const dreamDiffDream =
  "A cedar raised bed flew to Lisbon to present its portfolio, and a pot of marinara took the minutes."

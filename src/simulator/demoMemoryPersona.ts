/**
 * `?demo` memory graph: one coherent fictional person, so a product video of
 * Library → Memories shows topics, subjects and memories that read like a
 * real account instead of QA fixtures. Only `simulatorDemoMode()` reads it;
 * every other simulator run keeps the default fixtures.
 *
 * Every memory is a question-and-answer pair, as the backend stores them, and
 * every subject links back to the pairs it was extracted from.
 */
import type { Memory } from "@/types/memory"
import { makeSimulatorMemory } from "./mockChatState"
import { DEMO_CHATGPT_IMPORTED_PAIRS } from "./demoChatGPTImport"
import { simulatorDemoMode } from "./simulatorScenario"

export const demoMemoryPersonaActive = (): boolean => simulatorDemoMode()

type DemoSubject = {
  id: string
  title: string
  description: string
  pairCount: number
  cluster: number
}

const CLUSTERS = [
  { id: 0, label: "Marathon Training", coherence: 0.86 },
  { id: 1, label: "Work & Design", coherence: 0.81 },
  { id: 2, label: "Home & Family", coherence: 0.78 },
  { id: 3, label: "Cooking", coherence: 0.74 },
  { id: 4, label: "Travel", coherence: 0.72 },
  { id: 5, label: "Learning Spanish", coherence: 0.7 },
]

const s = (
  slug: string,
  title: string,
  pairCount: number,
  cluster: number,
  description: string
): DemoSubject => ({
  id: `demo-subject-${slug}`,
  title,
  pairCount,
  cluster,
  description,
})

export const DEMO_AUSTIN_SUBJECT = "demo-subject-austin"
export const DEMO_AUSTIN_PAIR = "8c1f4e2a-6b3d-4f7a-9e05-2d7b1a6c3f94"

const SUBJECTS: DemoSubject[] = [
  s(
    "chicago-marathon",
    "Chicago Marathon",
    9,
    0,
    "Maya's goal race this fall, aiming to finish under four hours."
  ),
  s(
    "long-runs",
    "Long runs",
    7,
    0,
    "Saturday long runs, building from 12 to 20 miles over the block."
  ),
  s(
    "training-plan",
    "Training plan",
    6,
    0,
    "An 18-week plan with four runs a week and one strength day."
  ),
  s(
    "it-band",
    "IT band",
    4,
    0,
    "A tight left IT band after long runs; foam rolling and hip work help."
  ),
  s(
    "running-shoes",
    "Running shoes",
    3,
    0,
    "Rotates a cushioned trainer for long runs and a lighter pair for tempo days."
  ),
  s(
    "race-fueling",
    "Race-day fueling",
    3,
    0,
    "A gel every 40 minutes, practiced on long runs first."
  ),
  s(
    "lady-bird-lake",
    "Lady Bird Lake",
    2,
    0,
    "The flat 10-mile trail loop Maya used for long runs."
  ),
  s(
    "austin",
    "Austin",
    1,
    0,
    "Where Maya lives: she moved there with Sam in early 2025."
  ),
  s(
    "product-design",
    "Product design",
    8,
    1,
    "Maya's work as a senior product designer at Fernway."
  ),
  s(
    "fernway",
    "Fernway",
    6,
    1,
    "The health-tech startup where Maya leads design for the mobile app."
  ),
  s(
    "design-system",
    "Design system",
    4,
    1,
    "Fernway's shared components, tokens and accessibility rules."
  ),
  s(
    "user-research",
    "User research",
    3,
    1,
    "Interview plans and synthesis for the onboarding redesign."
  ),
  s(
    "portfolio",
    "Portfolio",
    2,
    1,
    "Case studies Maya is refreshing for speaking invitations."
  ),
  s(
    "sam",
    "Sam",
    6,
    2,
    "Maya's partner; a high-school chemistry teacher who bakes on weekends."
  ),
  s(
    "biscuit",
    "Biscuit",
    4,
    2,
    "Their three-year-old corgi, who needs short walks on hot days."
  ),
  s(
    "moms-birthday",
    "Mom's birthday",
    2,
    2,
    "Every March 14; she loves orchids and handwritten cards."
  ),
  s(
    "weekend-plans",
    "Weekend plans",
    2,
    2,
    "Farmers market Saturdays after the long run."
  ),
  s(
    "vegetarian",
    "Vegetarian",
    5,
    3,
    "Maya has been vegetarian for six years and keeps meals high in protein."
  ),
  s(
    "meal-prep",
    "Meal prep",
    4,
    3,
    "Sunday batch cooking: grain bowls, lentil soup and overnight oats."
  ),
  s(
    "sourdough",
    "Sourdough",
    2,
    3,
    "Sam's starter, named Doug, and the weekend loaf schedule."
  ),
  s(
    "kyoto-trip",
    "Kyoto trip",
    4,
    4,
    "A spring trip with Sam to see the cherry blossoms."
  ),
  s(
    "ryokan",
    "Ryokan",
    2,
    4,
    "A traditional inn near Arashiyama for two nights."
  ),
  s(
    "packing-list",
    "Packing list",
    2,
    4,
    "Carry-on only, with running gear for an easy riverside run."
  ),
  s(
    "spanish",
    "Spanish",
    3,
    5,
    "Daily 15-minute practice to talk with Sam's family in Oaxaca."
  ),
  s(
    "conversation-practice",
    "Conversation practice",
    2,
    5,
    "Weekly calls with a tutor on Thursday evenings."
  ),
]

const E = (
  a: string,
  b: string,
  weight: number,
  type: "cooccur" | "semantic" = "cooccur",
  pairCount = 2
) => ({
  src: `demo-subject-${a}`,
  dst: `demo-subject-${b}`,
  type,
  weight,
  pairCount,
})

const EDGES = [
  E("chicago-marathon", "training-plan", 0.92, "cooccur", 5),
  E("chicago-marathon", "long-runs", 0.88, "cooccur", 4),
  E("chicago-marathon", "race-fueling", 0.7, "semantic"),
  E("training-plan", "long-runs", 0.8, "cooccur", 4),
  E("long-runs", "it-band", 0.74, "cooccur", 3),
  E("long-runs", "running-shoes", 0.6),
  E("long-runs", "race-fueling", 0.62),
  E("long-runs", "lady-bird-lake", 0.7),
  E("lady-bird-lake", "austin", 0.82, "cooccur", 1),
  E("training-plan", "it-band", 0.5, "semantic"),
  E("running-shoes", "it-band", 0.45, "semantic"),
  E("austin", "long-runs", 0.5, "cooccur", 1),
  E("product-design", "fernway", 0.9, "cooccur", 5),
  E("product-design", "design-system", 0.76, "cooccur", 3),
  E("fernway", "user-research", 0.66),
  E("product-design", "portfolio", 0.58),
  E("design-system", "user-research", 0.42, "semantic"),
  E("sam", "biscuit", 0.8, "cooccur", 3),
  E("sam", "weekend-plans", 0.6),
  E("sam", "moms-birthday", 0.4, "semantic"),
  E("vegetarian", "meal-prep", 0.84, "cooccur", 3),
  E("meal-prep", "sourdough", 0.5),
  E("kyoto-trip", "ryokan", 0.86, "cooccur", 2),
  E("kyoto-trip", "packing-list", 0.7),
  E("spanish", "conversation-practice", 0.8, "cooccur", 2),
]

// Links between topics, for the overview's cluster edges.
const CLUSTER_EDGES = [
  { src: 0, dst: 2, weight: 0.5 },
  { src: 0, dst: 3, weight: 0.4 },
  { src: 2, dst: 4, weight: 0.45 },
  { src: 2, dst: 5, weight: 0.35 },
  { src: 1, dst: 0, weight: 0.2 },
]

type DemoPair = {
  id: string
  title: string
  prompt: string
  response: string
  timestamp: string
  subjects: string[]
}

const PAIRS: DemoPair[] = [
  {
    id: DEMO_AUSTIN_PAIR,
    title: "Long-run route near home",
    prompt:
      "We just moved to Austin! Find me a flat 10-mile route near our new place for Saturday long runs.",
    response:
      "Welcome to Austin! The Butler Hike-and-Bike Trail around Lady Bird Lake is your best bet: it's mostly flat, shaded, and a full loop is about 10 miles. Start early, since it gets busy after 8am, and there are water fountains near the Lamar and First Street bridges.",
    timestamp: "2025-02-08T14:20:00.000Z",
    subjects: ["austin", "lady-bird-lake", "long-runs"],
  },
  {
    id: "3e9a7c51-0d4b-4a8e-b6f2-71c5e8d2a043",
    title: "Chicago Marathon plan",
    prompt:
      "I got into the Chicago Marathon! Build me an 18-week plan. I'd love to finish under four hours.",
    response:
      "Congrats! Here's an 18-week plan with four runs a week: an easy run, a tempo run, a recovery run, and a Saturday long run that builds from 12 to 20 miles. Sub-four means a 9:09 average pace, so your tempo days target 8:45. One strength day for hips and glutes will help keep injuries away.",
    timestamp: "2026-06-02T13:05:00.000Z",
    subjects: ["chicago-marathon", "training-plan", "long-runs"],
  },
  {
    id: "b47d2e90-5a1c-4c3f-8e6d-0f9a3b7c2e18",
    title: "IT band after long runs",
    prompt: "My left IT band is tight after every long run. What should I do?",
    response:
      "Foam roll the outside of your thigh after each run, add clamshells and side planks twice a week, and check the mileage on your long-run shoes. If it still aches after two easy weeks, see a physio before your 18-miler.",
    timestamp: "2026-08-19T18:40:00.000Z",
    subjects: ["it-band", "long-runs", "running-shoes"],
  },
  {
    id: "5f0c8b3d-2e7a-4d19-a5c4-6b1e9f0d7a32",
    title: "Race-day fueling",
    prompt: "How should I fuel during the marathon?",
    response:
      "Take a gel every 40 minutes, starting at minute 40, with a few sips of water each time. Practice it on your next three long runs so race day has no surprises.",
    timestamp: "2026-09-03T07:15:00.000Z",
    subjects: ["race-fueling", "chicago-marathon"],
  },
  {
    id: "e2a6b9f4-7c3d-4b8e-9a01-3d5f7c2b8e66",
    title: "New role at Fernway",
    prompt:
      "I'm starting as a senior product designer at Fernway on Monday. Help me plan my first 30 days.",
    response:
      "Spend week one listening: meet every engineer and PM, and read the last quarter of user research. Week two, audit the design system. By day 30, share one small onboarding win and a plan for the redesign.",
    timestamp: "2026-01-10T16:30:00.000Z",
    subjects: ["fernway", "product-design", "design-system", "user-research"],
  },
  {
    id: "71d3f8a2-9b4e-4c6a-8f27-5e0a1c9d3b45",
    title: "Weekend with Sam and Biscuit",
    prompt:
      "Sam and I want a weekend routine that works for Biscuit too. He can't do long walks in the heat.",
    response:
      "Do the farmers market early on Saturday after your long run, with Biscuit along for a short shaded loop. Save Sunday mornings for Sam's sourdough bake and an easy walk before it warms up.",
    timestamp: "2026-05-16T10:00:00.000Z",
    subjects: ["sam", "biscuit", "weekend-plans", "sourdough"],
  },
  {
    id: "c9b2e5d7-1f8a-4e3c-b740-2a6d8f1e5c09",
    title: "High-protein vegetarian meals",
    prompt:
      "I've been vegetarian for six years. Give me high-protein meal prep ideas for marathon training.",
    response:
      "Try lentil soup, tofu grain bowls with edamame, and overnight oats with Greek yogurt and chia. Together they give you about 110 grams of protein a day, and all of them keep for four days.",
    timestamp: "2026-06-21T17:25:00.000Z",
    subjects: ["vegetarian", "meal-prep", "chicago-marathon"],
  },
  {
    id: "0a4f7e3b-8d2c-4a95-9c61-7b3e5d9f2a18",
    title: "Kyoto in spring",
    prompt:
      "Sam and I are planning a spring trip to Kyoto for the cherry blossoms. Where should we stay?",
    response:
      "Two nights at a ryokan near Arashiyama, then a small hotel near Gion for the rest. Aim for the first week of April, and pack running gear: the path along the Kamo River is perfect for an easy morning run.",
    timestamp: "2026-11-02T20:10:00.000Z",
    subjects: ["kyoto-trip", "ryokan", "packing-list", "sam"],
  },
  {
    id: "d6e1a9c4-3b7f-4f2d-a8e5-9c0b4e7a1d73",
    title: "Spanish practice",
    prompt:
      "I want to talk with Sam's family in Oaxaca. How should I practice Spanish?",
    response:
      "Fifteen minutes a day on everyday phrases, plus a weekly tutor call on Thursday evenings. Before the next visit, practice talking about food, family and travel.",
    timestamp: "2026-03-28T19:45:00.000Z",
    subjects: ["spanish", "conversation-practice", "sam"],
  },
  {
    id: "4b8c0f6e-2a5d-4e71-b39a-8f1d6c3e0b27",
    title: "Mom's birthday",
    prompt: "Remind me my mom's birthday is March 14. She loves orchids.",
    response:
      "Saved: your mom's birthday is March 14, and she loves orchids. I'll nudge you the week before so a card and flowers arrive on time.",
    timestamp: "2026-02-20T09:30:00.000Z",
    subjects: ["moms-birthday"],
  },
]

const subjectByID = new Map(SUBJECTS.map((subject) => [subject.id, subject]))

const subjectRecord = (subject: DemoSubject) => ({
  id: subject.id,
  subjectText: subject.title,
  description: subject.description,
  pairCount: subject.pairCount,
  isKeySubject: subject.id === "demo-subject-chicago-marathon",
})

/** Whether a pair was deleted (memoryFixtures' isSimulatorPairDeleted). */
type IsDeleted = (pairID: string) => boolean

/**
 * The subjects as they stand: each loses one memory per deleted pair about
 * it, and one with none left is gone, as the backend's counts follow deletes.
 */
function liveSubjects(isDeleted: IsDeleted): DemoSubject[] {
  const lost = new Map<string, number>()
  for (const pair of PAIRS)
    if (isDeleted(pair.id))
      for (const slug of pair.subjects) {
        const id = `demo-subject-${slug}`
        lost.set(id, (lost.get(id) ?? 0) + 1)
      }
  return SUBJECTS.map((subject) => ({
    ...subject,
    pairCount: subject.pairCount - (lost.get(subject.id) ?? 0),
  })).filter((subject) => subject.pairCount > 0)
}

/** Subjects for `/kg/subjects/top` and the subject catalog, largest first. */
export const demoPersonaSubjects = (isDeleted: IsDeleted) =>
  liveSubjects(isDeleted)
    .sort((a, b) => b.pairCount - a.pairCount)
    .map(subjectRecord)

export const isDemoPersonaPair = (pairID: string): boolean =>
  demoMemoryPersonaActive() && PAIRS.some((pair) => pair.id === pairID)

export const demoPersonaMemories = (): Memory[] =>
  PAIRS.map((pair) =>
    makeSimulatorMemory(pair.id, pair.prompt, pair.response, pair.timestamp)
  )

/** `/pairs/details` rows, keyed by pair id. */
export const demoPersonaPairDetails = () =>
  Object.fromEntries(
    PAIRS.map((pair) => [
      pair.id,
      {
        id: pair.id,
        firestorePairId: pair.id,
        title: pair.title,
        description: pair.response,
        timestamp: pair.timestamp,
        subjects: pair.subjects.map((slug) =>
          subjectRecord(subjectByID.get(`demo-subject-${slug}`)!)
        ),
      },
    ])
  )

/** The chat's recalled-memory pills (`seed.memories`) for these pairs. */
export const demoPersonaSeedMemories = (pairIDs: string[]) =>
  pairIDs.flatMap((id) => {
    const pair = PAIRS.find((candidate) => candidate.id === id)
    return pair
      ? [
          {
            pairID: pair.id,
            preview: `User: ${pair.prompt}`,
            timestamp: pair.timestamp,
          },
        ]
      : []
  })

/** `GET /kg/graph` in its overview, cluster and full modes. */
export function demoPersonaGraph(
  params: URLSearchParams,
  isDeleted: IsDeleted
) {
  const live = liveSubjects(isDeleted)
  const liveIDs = new Set(live.map((subject) => subject.id))
  const edges = EDGES.filter(
    (edge) => liveIDs.has(edge.src) && liveIDs.has(edge.dst)
  )
  const nodes = live.map((subject) => ({
    id: subject.id,
    title: subject.title,
    description: subject.description,
    pairCount: subject.pairCount,
    isKey: subject.id === "demo-subject-chicago-marathon",
    clusterId: subject.cluster,
    sourceMix: { Ditto: subject.pairCount },
  }))
  const clusters = CLUSTERS.map((cluster) => ({
    ...cluster,
    size: live.filter((subject) => subject.cluster === cluster.id).length,
  }))
  const mode = params.get("mode")
  if (mode === "overview") {
    return {
      nodes: [],
      edges: [],
      clusters: clusters.map((cluster) => ({
        ...cluster,
        fingerprint: `demo-${cluster.id}`,
      })),
      clusterEdges: CLUSTER_EDGES,
      hasMoreClusters: false,
    }
  }
  if (mode === "cluster") {
    const clusterId = Number(params.get("clusterId"))
    const inCluster = nodes.filter((node) => node.clusterId === clusterId)
    const ids = new Set(inCluster.map((node) => node.id))
    return {
      nodes: inCluster,
      edges: edges.filter((edge) => ids.has(edge.src) && ids.has(edge.dst)),
      clusters: clusters.filter((cluster) => cluster.id === clusterId),
      clusterEdges: [],
      hasMoreSubjects: false,
    }
  }
  return { nodes, edges, clusters, clusterEdges: CLUSTER_EDGES }
}

/**
 * The reply to "what do you know about me?", written from the persona's
 * memories that still exist, as the backend's answer is grounded in what it
 * recalls. Deleting the Austin memory drops Austin from the answer; telling
 * Ditto the new city in the same message is the docs' way to fix it.
 */
export function demoPersonaAboutMeReply(
  inputText: string,
  isDeleted: (pairID: string) => boolean,
  options: { chatGPTImported?: boolean } = {}
): { text: string; recalled: string[] } | null {
  if (
    !/\bwhat (do|else do) you (actually |really )?know about me\b/i.test(
      inputText
    )
  )
    return null
  // "moved to New York in May": the whole place name, in any case, up to a
  // date or the next clause.
  const movedTo = inputText
    .match(
      /\bmoved to ([a-z][a-z'-]*(?: [a-z][a-z'-]*)*?)(?=\s*(?:in|on|last|this|back|and|but|because|when|where|what|so)\b|\s*[.!?,;]|\s*$)/i
    )?.[1]
    ?.replace(/\b[a-z]/g, (c) => c.toUpperCase())
  if (options.chatGPTImported && !movedTo) return importedAboutMe(isDeleted)
  const austin = !isDeleted(DEMO_AUSTIN_PAIR)
  const home = movedTo
    ? `living in ${movedTo} with Sam and your corgi, Biscuit`
    : austin
      ? "living in Austin with Sam and your corgi, Biscuit"
      : "living with Sam and your corgi, Biscuit"
  const lead = movedTo
    ? `Got it, I'll remember you're in ${movedTo} now. Here's what I know: you're`
    : "Quite a bit! You're"
  const text =
    `${lead} a senior product designer at Fernway, ${home}. ` +
    "You're training for the Chicago Marathon and aiming to finish under four hours, so I keep an eye on that left IT band. " +
    "You've been vegetarian for six years, and you and Sam are planning a spring trip to Kyoto."
  const recalled = [
    ...(austin ? [DEMO_AUSTIN_PAIR] : []),
    "e2a6b9f4-7c3d-4b8e-9a01-3d5f7c2b8e66",
    "3e9a7c51-0d4b-4a8e-b6f2-71c5e8d2a043",
    "b47d2e90-5a1c-4c3f-8e6d-0f9a3b7c2e18",
    "c9b2e5d7-1f8a-4e3c-b740-2a6d8f1e5c09",
    "0a4f7e3b-8d2c-4a95-9c61-7b3e5d9f2a18",
  ].filter((id) => !isDeleted(id))
  return { text, recalled }
}

/**
 * After a `?demo` ChatGPT import (demoChatGPTImport.ts), the answer leads with
 * the work history that came over and recalls those memories first.
 */
function importedAboutMe(isDeleted: (pairID: string) => boolean): {
  text: string
  recalled: string[]
} {
  const text =
    "Quite a bit, now that your ChatGPT history is here. You're a senior product designer at Fernway, leading the onboarding redesign: you want to cut the care-team step, and you name color tokens by meaning, not by hue. " +
    "Your patient interviews showed people check dosage reminders from the lock screen. " +
    "Outside work, you're training for the Chicago Marathon, aiming for under four hours, and you and Sam are planning a spring trip to Kyoto."
  const recalled = [
    ...DEMO_CHATGPT_IMPORTED_PAIRS.map((pair) => pair.id),
    "3e9a7c51-0d4b-4a8e-b6f2-71c5e8d2a043",
    "0a4f7e3b-8d2c-4a95-9c61-7b3e5d9f2a18",
  ].filter((id) => !isDeleted(id))
  return { text, recalled }
}

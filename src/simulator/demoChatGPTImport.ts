/**
 * `?demo` ChatGPT import: Settings → Data controls → Import with a ChatGPT
 * export, for the "bring your history" demo video. The demo persona (Maya,
 * a senior product designer at Fernway; see demoMemoryPersona.ts) used
 * ChatGPT for two years of design work, so the preview samples, the counts,
 * the memory insight after the import and the "what do you know about me?"
 * answer all describe that work. Every other simulator run keeps the default
 * passport fixtures in routes/connectionsPassport.ts.
 *
 * The import is page state, like the rest of the simulator: committing a
 * ChatGPT import in `?demo` marks it imported until the page reloads.
 */

export type DemoImportSample = {
  session_id: string
  title: string
  memories: number
  snippet: string
  timestamp: string
}

let imported = false

/** Whether a `?demo` ChatGPT import has been committed in this page. */
export const demoChatGPTImported = (): boolean => imported

export function markDemoChatGPTImported(): void {
  imported = true
}

/** Test hook. */
export function resetDemoChatGPTImport(): void {
  imported = false
}

/** Two years of chats: what the preview counts and the commit imports. */
export const DEMO_CHATGPT_IMPORT_COUNTS = {
  memories: 842,
  subjects: 37,
  subject_links: 118,
  sessions: 196,
  flagged: 0,
}

export const DEMO_CHATGPT_IMPORT_SAMPLE: DemoImportSample[] = [
  {
    session_id: "demo-chatgpt-onboarding",
    title: "Fernway onboarding critique",
    memories: 14,
    snippet:
      "Step three asks for a care-team name before people know what a care team is.",
    timestamp: "2026-05-12T15:20:00.000Z",
  },
  {
    session_id: "demo-chatgpt-tokens",
    title: "Naming the color tokens",
    memories: 9,
    snippet:
      "Semantic names first (surface, accent, danger), raw palette names only in the base layer.",
    timestamp: "2025-11-04T10:05:00.000Z",
  },
  {
    session_id: "demo-chatgpt-research",
    title: "Patient interview synthesis",
    memories: 21,
    snippet:
      "Six of eight patients check their dosage reminders from the lock screen.",
    timestamp: "2025-06-18T18:42:00.000Z",
  },
  {
    session_id: "demo-chatgpt-empty-states",
    title: "Empty state copy",
    memories: 6,
    snippet:
      "Say what will appear here and give one action, no illustrations of sad robots.",
    timestamp: "2025-02-26T13:30:00.000Z",
  },
  {
    session_id: "demo-chatgpt-portfolio",
    title: "Portfolio case study",
    memories: 11,
    snippet:
      "Lead with the problem and the outcome, then two screens, not twelve.",
    timestamp: "2024-09-09T09:12:00.000Z",
  },
]

/**
 * Memories the import adds, as question-and-answer pairs. They answer the
 * chat's recall pills after the import; ids never collide with the persona's.
 */
export const DEMO_CHATGPT_IMPORTED_PAIRS = [
  {
    id: "c0a1e7d2-4f3b-4e8a-9b15-6d2c8f0e1a01",
    prompt:
      "Critique Fernway's new onboarding flow. Step three asks people to name their care team.",
    timestamp: "2026-05-12T15:20:00.000Z",
  },
  {
    id: "c0a1e7d2-4f3b-4e8a-9b15-6d2c8f0e1a02",
    prompt:
      "Help me name the color tokens for the Fernway design system: semantic or by hue?",
    timestamp: "2025-11-04T10:05:00.000Z",
  },
  {
    id: "c0a1e7d2-4f3b-4e8a-9b15-6d2c8f0e1a03",
    prompt:
      "Synthesize these eight patient interviews about dosage reminders into themes.",
    timestamp: "2025-06-18T18:42:00.000Z",
  },
] as const

export const isDemoChatGPTImportedPair = (pairID: string): boolean =>
  DEMO_CHATGPT_IMPORTED_PAIRS.some((pair) => pair.id === pairID)

/** The import's recall pills (`seed.memories`) for these pairs. */
export const demoChatGPTSeedMemories = (pairIDs: string[]) =>
  pairIDs.flatMap((id) => {
    const pair = DEMO_CHATGPT_IMPORTED_PAIRS.find((p) => p.id === id)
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

/** The memory insight the Import tab shows once the ChatGPT import is in. */
export const demoChatGPTImportInsight = (createdAt: string) => ({
  id: "demo-insight-chatgpt-import",
  kind: "periodic",
  title: "Your memory map is taking shape",
  summary:
    "Two years of ChatGPT chats filled in your work: the Fernway onboarding redesign, the design system and patient research now sit beside everything you've told Ditto.",
  highlights: {
    stats: {
      memories: DEMO_CHATGPT_IMPORT_COUNTS.memories + 64,
      subjects: DEMO_CHATGPT_IMPORT_COUNTS.subjects + 25,
      sources: 2,
      mergedSubjects: 6,
      mergedConcepts: 11,
    },
    themes: [
      {
        label: "Onboarding redesign",
        blurb: "Flow critiques and the care-team step.",
        subjectIds: ["demo-subject-fernway", "demo-subject-user-research"],
        subjectTexts: ["Fernway", "User research"],
        pairCount: 96,
      },
      {
        label: "Design system",
        blurb: "Tokens, components and empty states.",
        subjectIds: ["demo-subject-design-system"],
        subjectTexts: ["Design system"],
        pairCount: 71,
      },
    ],
    bridges: [
      {
        subjectId: "demo-subject-fernway",
        subject: "Fernway",
        sources: ["Ditto", "ChatGPT"],
        pairCount: 112,
        blurb: "Your work at Fernway shows up in both places.",
      },
    ],
    sourceMix: [
      { source: "ChatGPT", pairs: DEMO_CHATGPT_IMPORT_COUNTS.memories },
      { source: "Ditto", pairs: 64 },
    ],
    timeline: [
      { month: "2024-09", pairs: 88 },
      { month: "2025-06", pairs: 341 },
      { month: "2026-05", pairs: 413 },
    ],
  },
  citations: [],
  createdAt,
})

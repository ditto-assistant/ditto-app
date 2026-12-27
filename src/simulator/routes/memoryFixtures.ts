/**
 * Memory and subject lookups for routes/memory.ts. Every list the legacy
 * simulator handlers already serve (conversation feeds, the Memories map and
 * top-subjects feed, unified search) is resolved here, so a pair id or subject
 * id the UI got from one of those lists opens in the matching detail route.
 *
 * Fixtures from mockFetchDittoAPI are read lazily (inside functions), never at
 * module evaluation: mockFetchDittoAPI -> mockFetch -> routes -> here is an
 * import cycle, and a top-level read would hit an uninitialised binding.
 */
import type { ContentV2, Memory } from "@/types/memory"
import {
  makeSimulatorMemory,
  renameSimulatorContextSubject,
  simulatorTopSubjects as simulatorContextSubjects,
  simulatorConversationsBySession,
  simulatorSeedMemories,
} from "../mockChatState"
import {
  simulatorTopSubjects as simulatorGraphSubjects,
  simulatorSearchMemories,
  simulatorSearchSubjects,
  simulatorTopSubjectDetails,
  simulatorTopSubjectMemories,
} from "../mockFetchDittoAPI"

import {
  LARGE_SPACE_20K_SCENARIO,
  LARGE_SPACE_50K_SCENARIO,
  largeSpaceMemoryById,
  largeSpaceMemoryPage,
  largeSpaceSubject,
  largeSpaceSubjectForMemory,
} from "../scenarios/largeSpace"
import { simulatorScenario } from "../simulatorScenario"
import { chatGPTImportMemories } from "../scenarios/chatgptImport"
import { oaxacaTripMemories } from "../scenarios/oaxacaTripFixtures"
import {
  demoMemoryPersonaActive,
  demoPersonaMemories,
  demoPersonaPairDetails,
  demoPersonaSubjects,
} from "../demoMemoryPersona"

export type SimulatorMemoryRecord = Omit<Memory, "timestamp"> & {
  timestamp: Date | string
}

export type SimulatorSubjectRecord = {
  id: string
  subjectText: string
  description: string
  pairCount: number
  isKeySubject: boolean
}

const benchmarkScenario = () => {
  const scenario = simulatorScenario()
  return scenario === LARGE_SPACE_20K_SCENARIO ||
    scenario === LARGE_SPACE_50K_SCENARIO
    ? scenario
    : undefined
}
export function applySimulatorSubjectEdits<
  T extends { id: string; title: string; description: string },
>(node: T): T {
  const edit = subjectEdits.get(node.id)
  return edit
    ? {
        ...node,
        title: edit.subjectText ?? node.title,
        description: edit.description ?? node.description,
      }
    : node
}
const subjectRecord = (
  node: NonNullable<ReturnType<typeof largeSpaceSubject>>
) => {
  const edited = applySimulatorSubjectEdits(node)
  return {
    id: edited.id,
    subjectText: edited.title,
    description: edited.description,
    pairCount: edited.pairCount,
    isKeySubject: false,
  }
}

// Subjects the context picker offers (Hiring, Market research, Customer
// support) have no memory in the other fixtures, so they get their own.
const subjectOnlyMemories: Memory[] = [
  makeSimulatorMemory(
    "sim-memory-hiring-1",
    "Draft the interview loop for the senior product designer role.",
    "Four stages: a portfolio walkthrough, a 90-minute critique of the onboarding flow, a working session with engineering, and a values conversation with the founders. Keep the take-home optional so strong candidates with full-time jobs can still apply.",
    "2026-04-27T15:30:00.000Z"
  ),
  makeSimulatorMemory(
    "sim-memory-research-1",
    "Summarize what the last five customer interviews said about memory recall.",
    "Three of the five trust recall more when Ditto cites the conversation it came from. Two asked for a way to pin memories they never want forgotten, and one wanted recall off entirely inside client workspaces.",
    "2026-04-25T10:15:00.000Z"
  ),
  makeSimulatorMemory(
    "sim-memory-support-1",
    "Turn this week's support tickets into themes for the product review.",
    "The top themes are Drive permission prompts (7 tickets), confusion about shared graphs (4) and export timing (3). The Drive prompts overlap with the staged rollout work, so fold them into that review instead of opening a new track.",
    "2026-04-26T09:40:00.000Z"
  ),
]

// Subject to pair links beyond the ones simulatorTopSubjectDetails declares.
const extraSubjectLinks: Record<string, string[]> = {
  "sim-subject-top": [
    "sim-memory-graph-1",
    "sim-memory-graph-2",
    "sim-memory-graph-3",
    "sim-memory-graph-4",
  ],
  "sim-subject-artifacts": ["sim-main-1", "sim-main-3", "sim-main-4"],
  "sim-subject-mobile": ["sim-main-2"],
  "sim-subject-launch": [
    "sim-main-telegram-connector",
    "sim-main-slack-connector",
  ],
  "sim-subject-ops": ["sim-main-mcp-memory"],
  "sim-subject-pricing": ["memory-telegram-pricing-0", "memory-slack-pricing"],
  "sim-subject-hiring": ["sim-memory-hiring-1"],
  "sim-subject-research": ["sim-memory-research-1"],
  "sim-subject-support": ["sim-memory-support-1"],
  "subject-ditto-roadmap": ["memory-search-1"],
  "subject-ditto-memory": ["memory-search-2"],
}

const deletedPairIDs = new Set<string>()
const synthesizedMemories = new Map<string, SimulatorMemoryRecord>()
const subjectEdits = new Map<
  string,
  { subjectText?: string; description?: string }
>()

export const markSimulatorPairDeleted = (pairID: string) => {
  deletedPairIDs.add(pairID)
}

export const isSimulatorPairDeleted = (pairID: string) =>
  deletedPairIDs.has(pairID)

const pairDetailsByID = () =>
  (demoMemoryPersonaActive()
    ? { ...simulatorTopSubjectDetails, ...demoPersonaPairDetails() }
    : simulatorTopSubjectDetails) as Record<
    string,
    {
      id: string
      title: string
      description: string
      timestamp: string
      subjects: Array<{
        id: string
        subjectText: string
        description: string
        pairCount: number
        isKeySubject: boolean
      }>
    }
  >

// The memories a simulated reply recalls (`seed.memories`), so tapping one
// of its pills opens that conversation rather than a synthesized stand-in.
const recalledMemoryResponses: Record<string, string> = {
  "sim-memory-garden":
    "Two 4×8 cedar beds along the south fence get the most sun. Start peas and lettuce in early April, then move peppers and squash in after the last frost in mid-May.",
  "sim-memory-allergy":
    "Noted. I'll flag tomato plants in garden plans and suggest gloves for anything in the nightshade family.",
  "sim-memory-recipes":
    "Saved your three favorite sauces: the slow-roasted marinara, the brown-butter sage and the vodka sauce, each with your notes on what to change next time.",
}
const recalledMemories = (): Memory[] =>
  simulatorSeedMemories.map((memory) =>
    makeSimulatorMemory(
      memory.pairID,
      memory.preview.replace(/^User:\s*/, ""),
      recalledMemoryResponses[memory.pairID] ?? "",
      memory.timestamp
    )
  )

function knownMemories(): SimulatorMemoryRecord[] {
  const conversations = [...simulatorConversationsBySession.values()].flat()
  return [
    ...conversations,
    ...simulatorTopSubjectMemories,
    ...simulatorSearchMemories,
    ...subjectOnlyMemories,
    ...recalledMemories(),
    ...(demoMemoryPersonaActive() ? demoPersonaMemories() : []),
    ...oaxacaTripMemories(),
    ...chatGPTImportMemories(),
  ]
}

const titleFromID = (id: string) => {
  const words = id
    .replace(/^(sim-)?(subject|memory|pair)-/, "")
    .split(/[-_]+/)
    .filter(Boolean)
  const text = words.join(" ") || "Untitled"
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A realistic memory for an id no fixture declares (bookmarks, deep links). */
function synthesizeMemory(pairID: string): SimulatorMemoryRecord {
  const cached = synthesizedMemories.get(pairID)
  if (cached) return cached
  const memory: SimulatorMemoryRecord = {
    ...makeSimulatorMemory(
      pairID,
      "Draft the Drive access rollout memo from the launch notes.",
      "I created the rollout memo and attached it to the Founder Ops thread so the team can reuse it in the investor update."
    ),
  }
  synthesizedMemories.set(pairID, memory)
  return memory
}

/** The memory behind a pair id, or null once it has been deleted. */
export function findSimulatorMemory(
  pairID: string
): SimulatorMemoryRecord | null {
  if (deletedPairIDs.has(pairID)) return null
  return (
    largeSpaceMemoryById(pairID) ??
    knownMemories().find((memory) => memory.id === pairID) ??
    synthesizeMemory(pairID)
  )
}

const textOf = (parts: ContentV2[] | undefined) =>
  (parts ?? [])
    .filter((part) => part.type === "text" && part.content)
    .map((part) => part.content)
    .join("\n")
    .trim()

export const simulatorMemoryText = (
  memory: SimulatorMemoryRecord,
  side: "prompt" | "response"
) => textOf(side === "prompt" ? memory.input : memory.output)

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max)
  const lastSpace = cut.lastIndexOf(" ")
  return `${cut.slice(0, lastSpace > max / 2 ? lastSpace : max).trimEnd()}...`
}

export const isoTimestamp = (value: Date | string) =>
  value instanceof Date ? value.toISOString() : value

// --- Subjects ---------------------------------------------------------------

function subjectCatalog(): Map<string, SimulatorSubjectRecord> {
  const catalog = new Map<string, SimulatorSubjectRecord>()
  const add = (subject: SimulatorSubjectRecord) => {
    const existing = catalog.get(subject.id)
    if (existing) {
      existing.isKeySubject ||= subject.isKeySubject
      return
    }
    catalog.set(subject.id, { ...subject })
  }
  if (demoMemoryPersonaActive())
    for (const subject of demoPersonaSubjects(isSimulatorPairDeleted))
      add(subject)
  for (const node of simulatorGraphSubjects) {
    add({
      id: node.id,
      subjectText: node.title,
      description: node.description,
      pairCount: node.pairCount,
      isKeySubject: false,
    })
  }
  for (const detail of Object.values(pairDetailsByID())) {
    for (const subject of detail.subjects) add(subject)
  }
  for (const subject of simulatorContextSubjects()) {
    add({ ...subject, description: "" })
  }
  for (const subject of simulatorSearchSubjects) {
    add({
      id: subject.id,
      subjectText: subject.subjectText,
      description: subject.description,
      pairCount: subject.pairCount,
      isKeySubject: subject.isKeySubject ?? false,
    })
  }
  for (const [id, edit] of subjectEdits) {
    const subject = catalog.get(id)
    if (!subject) continue
    if (edit.subjectText !== undefined) subject.subjectText = edit.subjectText
    if (edit.description !== undefined) subject.description = edit.description
  }
  return catalog
}

export function findSimulatorSubject(
  subjectID: string
): SimulatorSubjectRecord {
  const scenario = benchmarkScenario()
  if (scenario && /^sim-ls-subject-\d+$/.test(subjectID)) {
    const node = largeSpaceSubject(
      scenario,
      Number(subjectID.slice("sim-ls-subject-".length))
    )
    if (node) return subjectRecord(node)
  }
  const known = subjectCatalog().get(subjectID)
  if (known) return known
  const edit = subjectEdits.get(subjectID)
  return {
    id: subjectID,
    subjectText: edit?.subjectText ?? titleFromID(subjectID),
    description: edit?.description ?? "",
    pairCount: 0,
    isKeySubject: false,
  }
}

/** Rename or re-describe a subject everywhere the simulator shows it. */
export function editSimulatorSubject(
  subjectID: string,
  edit: { subjectText?: string; description?: string }
): SimulatorSubjectRecord {
  subjectEdits.set(subjectID, { ...subjectEdits.get(subjectID), ...edit })
  // Keep the Memories map, the top-subjects feed and the subject chips search
  // shows (unified search and the New agent sheet) in step with the edit.
  for (const subject of simulatorSearchSubjects) {
    if (subject.id !== subjectID) continue
    if (edit.subjectText !== undefined) subject.subjectText = edit.subjectText
    if (edit.description !== undefined) subject.description = edit.description
  }
  if (edit.subjectText !== undefined)
    renameSimulatorContextSubject(subjectID, edit.subjectText)
  for (const node of simulatorGraphSubjects) {
    if (node.id !== subjectID) continue
    if (edit.subjectText !== undefined) node.title = edit.subjectText
    if (edit.description !== undefined) node.description = edit.description
  }
  for (const detail of Object.values(pairDetailsByID())) {
    for (const subject of detail.subjects) {
      if (subject.id !== subjectID) continue
      if (edit.subjectText !== undefined) subject.subjectText = edit.subjectText
      if (edit.description !== undefined) subject.description = edit.description
    }
  }
  return findSimulatorSubject(subjectID)
}

export function simulatorPairIDsForSubject(subjectID: string): string[] {
  const scenario = benchmarkScenario()
  if (scenario && /^sim-ls-subject-\d+$/.test(subjectID)) {
    const index = Number(subjectID.slice("sim-ls-subject-".length))
    const subject = largeSpaceSubject(scenario, index)
    if (subject)
      return largeSpaceMemoryPage(scenario, index * 10, subject.pairCount)
        .items.map((memory) => memory.id)
        .filter((id) => !deletedPairIDs.has(id))
  }
  const ids: string[] = []
  for (const [pairID, detail] of Object.entries(pairDetailsByID())) {
    if (detail.subjects.some((subject) => subject.id === subjectID))
      ids.push(pairID)
  }
  ids.push(...(extraSubjectLinks[subjectID] ?? []))
  return [...new Set(ids)].filter((id) => !deletedPairIDs.has(id))
}

function subjectsForPair(pairID: string): SimulatorSubjectRecord[] {
  const scenario = benchmarkScenario()
  const largeSubject = scenario
    ? largeSpaceSubjectForMemory(scenario, pairID)
    : undefined
  if (largeSubject) return [subjectRecord(largeSubject)]
  const catalog = subjectCatalog()
  const ids = new Set<string>()
  for (const subject of pairDetailsByID()[pairID]?.subjects ?? [])
    ids.add(subject.id)
  for (const [subjectID, pairIDs] of Object.entries(extraSubjectLinks)) {
    if (pairIDs.includes(pairID)) ids.add(subjectID)
  }
  return [...ids].map((id) => catalog.get(id) ?? findSimulatorSubject(id))
}

/** One row of GET /pairs/details (ComprehensivePairDetailsItemSchema). */
export function simulatorPairDetails(pairID: string) {
  const memory = findSimulatorMemory(pairID)
  if (!memory) return null
  const declared = pairDetailsByID()[pairID]
  const prompt = simulatorMemoryText(memory, "prompt")
  const response = simulatorMemoryText(memory, "response")
  return {
    id: pairID,
    firestorePairId: pairID,
    title: declared?.title ?? clip(prompt || response || "Memory", 60),
    description: declared?.description ?? clip(response || prompt, 140),
    timestamp: isoTimestamp(memory.timestamp),
    subjects: subjectsForPair(pairID),
  }
}

/** One memory preview of GET /api/v5/.../kg/subjects/:id. */
export function simulatorSubjectMemoryPreview(pairID: string) {
  const details = simulatorPairDetails(pairID)
  const memory = findSimulatorMemory(pairID)
  if (!details || !memory) return null
  return {
    pairId: pairID,
    title: details.title,
    description: details.description,
    preview: clip(
      simulatorMemoryText(memory, "response") ||
        simulatorMemoryText(memory, "prompt"),
      220
    ),
    timestamp: details.timestamp,
  }
}

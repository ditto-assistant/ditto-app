/**
 * About you: the facts Ditto keeps about the person (memory_facts). The
 * simulator holds them in memory with the backend's rules: a one-value topic
 * keeps its newest value, a several-values topic keeps them side by side, and
 * a removal hides the fact without touching any memory.
 */
import type {
  MemoryFact,
  MemoryFactPast,
  MemoryFactTopic,
} from "@/api/memoryFacts"
import { simulatorFlagOn } from "../simulatorFlags"
import { failure, noContent, reply, route, type SimulatorRoute } from "./router"

const TOPICS: MemoryFactTopic[] = [
  { key: "name", label: "Names", multiple: false },
  { key: "home", label: "Home", multiple: false },
  { key: "employer", label: "Work", multiple: false },
  { key: "occupation", label: "Role", multiple: false },
  { key: "birthday", label: "Birthdays", multiple: false },
  { key: "pronouns", label: "Pronouns", multiple: false },
  { key: "language", label: "Language", multiple: false },
  { key: "diet", label: "Diet", multiple: false },
  { key: "relationship_status", label: "Relationship", multiple: false },
  { key: "preference", label: "Preferences", multiple: false },
  { key: "health", label: "Health", multiple: true },
  { key: "hobby", label: "Hobbies", multiple: true },
]

/** What the seeded facts held before: a move and a hobby given up. */
const PAST: MemoryFactPast[] = [
  {
    topic: "home",
    entity: "self",
    value: "Boulder",
    from: "2025-11-04T10:00:00Z",
    until: "2026-09-21T18:05:00Z",
    how: "changed",
  },
  {
    topic: "hobby",
    entity: "self",
    value: "bouldering",
    from: "2026-02-10T08:00:00Z",
    until: "2026-07-30T19:00:00Z",
    how: "ended",
  },
]

const seed = (): MemoryFact[] => [
  {
    id: "sim-fact-name",
    topic: "name",
    entity: "self",
    value: "Maya",
    statement: "The user's name is Maya.",
    since: "2026-06-02T15:10:00Z",
    origin: "extracted",
    sourceMemoryId: "sim-pair-launch-plan",
  },
  {
    id: "sim-fact-dog",
    topic: "name",
    entity: "dog",
    value: "Biscuit",
    statement: "The user's dog is named Biscuit.",
    since: "2026-08-14T09:30:00Z",
    origin: "extracted",
    sourceMemoryId: "sim-pair-launch-plan",
  },
  {
    id: "sim-fact-home",
    topic: "home",
    entity: "self",
    value: "Denver",
    statement: "The user lives in Denver.",
    since: "2026-10-02T09:12:00Z",
    firstSaid: "2026-09-21T18:05:00Z",
    origin: "extracted",
    sourceMemoryId: "sim-pair-launch-plan",
  },
  {
    id: "sim-fact-units",
    topic: "preference",
    entity: "units",
    value: "metric",
    since: "2026-09-30T12:00:00Z",
    origin: "user",
  },
  {
    id: "sim-fact-asthma",
    topic: "health",
    entity: "self",
    value: "asthma",
    statement: "The user has asthma.",
    since: "2026-07-11T08:45:00Z",
    origin: "extracted",
    sourceMemoryId: "sim-pair-launch-plan",
  },
  {
    id: "sim-fact-hobby",
    topic: "hobby",
    entity: "self",
    value: "trail running",
    statement: "The user goes trail running most weekends.",
    since: "2026-10-01T07:20:00Z",
    origin: "extracted",
    sourceMemoryId: "sim-pair-launch-plan",
  },
]

let facts = seed()
let nextId = 1
/** Removed facts by removal id, with where they sat, so undo is exact. */
let removals = new Map<string, { fact: MemoryFact; index: number }>()

/** Test-only: back to the seeded facts. */
export function resetSimulatorMemoryFacts(): void {
  facts = seed()
  nextId = 1
  removals = new Map()
}

const USER = "/api/v2/users/:userId/memory-facts"
const fold = (value: string) => value.trim().toLowerCase()
const entityOf = (value: unknown): string => {
  const entity =
    typeof value === "string" ? fold(value).replace(/^my /, "") : ""
  return ["", "me", "i", "myself", "self", "user", "the user"].includes(entity)
    ? "self"
    : entity
}

const unavailable = () =>
  simulatorFlagOn("memory_facts")
    ? undefined
    : reply(
        {
          code: "memory_facts_unavailable",
          error: "This isn't available on your account yet.",
          message: "This isn't available on your account yet.",
          status: 404,
        },
        404
      )

export const memoryFactRoutes: SimulatorRoute[] = [
  route(
    "GET",
    USER,
    () => unavailable() ?? { topics: TOPICS, facts, past: PAST }
  ),

  route("POST", USER, ({ body }) => {
    const off = unavailable()
    if (off) return off
    const topic = TOPICS.find((candidate) => candidate.key === body.topic)
    const value = typeof body.value === "string" ? body.value.trim() : ""
    if (!topic || !value)
      return failure(400, "Choose a topic and enter what Ditto should know.")
    const entity = entityOf(body.entity)
    const saved: MemoryFact = {
      id: `sim-fact-new-${nextId++}`,
      topic: topic.key,
      entity,
      value,
      since: new Date().toISOString(),
      origin: "user",
    }
    facts = [
      ...facts.filter(
        (fact) =>
          fact.topic !== topic.key ||
          fact.entity !== entity ||
          (topic.multiple && fold(fact.value) !== fold(value))
      ),
      saved,
    ]
    return saved
  }),

  route("DELETE", `${USER}/:id`, ({ params }) => {
    const off = unavailable()
    if (off) return off
    const index = facts.findIndex((fact) => fact.id === params.id)
    if (index < 0) return failure(404, "We couldn't find that.")
    const removalId = `sim-removal-${nextId++}`
    removals.set(removalId, { fact: facts[index], index })
    facts = facts.filter((fact) => fact.id !== params.id)
    return { removalId }
  }),

  route("POST", `${USER}/removals/:id/undo`, ({ params }) => {
    const off = unavailable()
    if (off) return off
    const removal = removals.get(params.id)
    if (!removal) return failure(404, "That can no longer be undone.")
    removals.delete(params.id)
    facts = [
      ...facts.slice(0, removal.index),
      removal.fact,
      ...facts.slice(removal.index),
    ]
    return noContent()
  }),
]

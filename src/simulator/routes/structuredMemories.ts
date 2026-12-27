/** A space's decisions and other labeled memories, for /files/decisions. */
import type { MemoryLabelsPatch } from "@/api/structuredMemories"
import { failure, route, type SimulatorRoute } from "./router"

const APP = "acme/mobile-app"
const API = "acme/api"
const SITE = "acme/website"

const ADA = { uid: "sim-ada", name: "Ada Marsh" }
const BEN = { uid: "sim-ben", name: "Ben Ortiz" }

const at = (day: number) =>
  new Date(Date.UTC(2026, 3, day, 15, 20)).toISOString()

const memories = [
  {
    id: "sim-decision-report",
    title: "Keep the Report message button in the message menu",
    preview:
      "Google Play requires a way to report messages in any app with chat. We removed the button once and got a removal warning.",
    timestamp: at(21),
    importance: 10,
    kind: "decision",
    repos: [APP],
    agent: "Claude Code",
    author: ADA,
    canEdit: true,
  },
  {
    id: "sim-constraint-retention",
    title: "Never log message text",
    preview:
      "Our privacy terms promise that message text stays out of logs. Log ids and lengths instead.",
    timestamp: at(18),
    importance: 9,
    kind: "constraint",
    repos: [API, APP],
    agent: "Codex",
    author: BEN,
    canEdit: false,
  },
  {
    id: "sim-rule-migrations",
    title: "Migrations ship in their own pull request",
    preview: "A rollback must not have to undo application code as well.",
    timestamp: at(12),
    importance: 7,
    kind: "standing_rule",
    repos: [API],
    agent: "",
    author: BEN,
    canEdit: false,
  },
  {
    id: "sim-plan-search",
    title: "Move search to the new index in May",
    preview: "Backfill first, then switch reads behind a flag.",
    timestamp: at(9),
    importance: 0,
    kind: "plan",
    repos: [API],
    agent: "Claude Code",
    author: ADA,
    canEdit: true,
  },
  {
    id: "sim-outcome-landing",
    title: "The shorter landing page raised sign-ups",
    preview: "Sign-ups rose from 3.1% to 4.0% over two weeks.",
    timestamp: at(4),
    importance: 5,
    kind: "outcome",
    repos: [SITE],
    agent: "",
    author: ADA,
    canEdit: true,
  },
]

/** Links made in this session, and one memory the secret scan stops. */
const links = new Map<string, string>()
const SECRET = "sim-outcome-landing"

const shareOutcome = (id: string) =>
  links.has(id)
    ? { status: "shared", url: links.get(id) }
    : id === SECRET
      ? { status: "blocked", reasons: ["content contains possible api key"] }
      : { status: "ready" }

const aboutOnly = (repos: string[]) =>
  memories.filter(
    (memory) =>
      memory.repos.length > 0 &&
      memory.repos.every((repo) => repos.includes(repo))
  )

const countBy = (values: string[]) => {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export const structuredMemoryRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/structured-memories/share", ({ query }) => {
    const found = aboutOnly(query.getAll("repo"))
    return {
      memories: found.map((memory) => ({
        ...memory,
        ...shareOutcome(memory.id),
        files: memory.id === "sim-plan-search" ? 2 : 0,
      })),
      total: found.length,
      partial: false,
    }
  }),
  route("POST", "/api/v5/structured-memories/share", ({ body }) => {
    const { repos = [], memoryIds = [] } = (body ?? {}) as {
      repos?: string[]
      memoryIds?: string[]
    }
    if (!repos.length || !memoryIds.length)
      return failure(
        400,
        "Choose at least one repository and up to 50 memories."
      )
    const found = aboutOnly(repos)
    return {
      results: memoryIds.map((id) => {
        if (!found.some((memory) => memory.id === id))
          return { id, status: "unavailable" }
        if (shareOutcome(id).status === "ready")
          links.set(id, `https://example.com/share/${id}`)
        return { id, ...shareOutcome(id) }
      }),
    }
  }),
  route("GET", "/api/v5/structured-memories", ({ query }) => {
    const kinds = query.getAll("kind")
    const repo = query.get("repo")
    const author = query.get("author")
    const least = Number(query.get("minImportance") ?? 0)
    const base = memories.filter(
      (memory) =>
        (!kinds.length || kinds.includes(memory.kind)) &&
        memory.importance >= least
    )
    const byRepo = base.filter((m) => !repo || m.repos.includes(repo))
    const byAuthor = base.filter((m) => !author || m.author.uid === author)
    const shown = byRepo
      .filter((memory) => byAuthor.includes(memory))
      .sort((a, b) => b.importance - a.importance)
    return {
      memories: shown,
      repos: countBy(byAuthor.flatMap((memory) => memory.repos)).map(
        ([name, count]) => ({ name, count })
      ),
      authors: countBy(byRepo.map((memory) => memory.author.uid)).map(
        ([uid, count]) => ({ ...(uid === ADA.uid ? ADA : BEN), count })
      ),
      total: shown.length,
      partial: false,
    }
  }),
  route("PATCH", "/api/v5/structured-memories/:pairId", ({ params, body }) => {
    const memory = memories.find((entry) => entry.id === params.pairId)
    const patch = body as MemoryLabelsPatch
    if (!memory) return failure(404, "That memory isn't available.")
    memory.importance = patch.importance ?? memory.importance
    memory.kind = patch.kind ?? memory.kind
    memory.repos = patch.repos ?? memory.repos
    return {
      importance: memory.importance,
      kind: memory.kind,
      repos: memory.repos,
    }
  }),
]

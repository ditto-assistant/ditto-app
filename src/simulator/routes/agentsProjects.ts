/**
 * Projects (`/api/v5/projects`) for Code mode. With `?simCodeTasks=1` the
 * space has a project per fixture repository plus one two-repository project
 * with no tasks yet; otherwise it has none. Resolve and the edit endpoints
 * mutate this state so the panel and the workspace chip reflect them.
 */
import type { Project, ProjectResource } from "@/api/projects"
import { codeFixturesEnabled } from "../simulatorAgentData"
import { failure, route, type SimulatorRoute } from "./router"

const BOOT = Date.now()
const ago = (minutes: number) => new Date(BOOT - minutes * 60_000).toISOString()

function repo(fullName: string) {
  return {
    url: `https://github.com/${fullName.toLowerCase()}`,
    fullName,
    name: fullName.split("/")[1] ?? fullName,
  }
}

function project(
  id: string,
  name: string,
  repos: string[],
  minutesAgo: number,
  taskCount: number
): Project {
  return {
    id,
    kgId: "",
    name,
    description: "",
    repos: repos.map(repo),
    resources: [],
    agents: [],
    taskCount,
    createdAt: ago(minutesAgo + 60),
    updatedAt: ago(minutesAgo),
    lastActivityAt: ago(minutesAgo),
    archivedAt: null,
  }
}

let state: Project[] | null = null
let created = 0

function projects(): Project[] {
  if (state) return state
  state = codeFixturesEnabled()
    ? [
        project("sim-project-app", "ditto-app", ["omniaura/ditto-app"], 2, 3),
        project("sim-project-backend", "backend", ["omniaura/backend"], 12, 2),
        project("sim-project-infra", "infra", ["omniaura/infra"], 40, 1),
        project(
          "sim-project-stack",
          "backend + ditto-app",
          ["omniaura/backend", "omniaura/ditto-app"],
          60 * 3,
          0
        ),
      ]
    : []
  return state
}

const repoKey = (url: string) =>
  url
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "")

const setKey = (urls: readonly string[]) =>
  [...new Set(urls.map(repoKey).filter(Boolean))].sort().join("\n")

/** The simulator's twin of the backend's exact-set resolve. */
export function resolveSimulatorProject(repoUrls: readonly string[]): Project {
  const key = setKey(repoUrls)
  const existing = projects().find(
    (entry) => setKey(entry.repos.map((r) => r.url)) === key
  )
  if (existing) return existing
  created += 1
  const names = key.split("\n").map((entry) => entry.split("/")[1] ?? entry)
  const next = project(
    `sim-project-created-${created}`,
    names.length > 2
      ? `${names[0]} + ${names.length - 1} more`
      : names.join(" + "),
    key.split("\n"),
    0,
    0
  )
  state = [next, ...projects()]
  return next
}

function update(id: string, patch: (p: Project) => Project) {
  const current = projects().find((entry) => entry.id === id)
  if (!current) return failure(404, "This project no longer exists.")
  const next = { ...patch(current), updatedAt: new Date().toISOString() }
  state = projects().map((entry) => (entry.id === id ? next : entry))
  return next
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : []

// Which projects each chat agent works with (agent id → project ids).
const agentLinks = new Map<string, string[]>()

const agentProjects = (agentId: string) => ({
  agentId,
  kgId: "",
  projects: projects().filter((entry) =>
    (agentLinks.get(agentId) ?? []).includes(entry.id)
  ),
})

export const agentProjectRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/chat-agents/:agentId/projects", ({ params }) =>
    agentProjects(params.agentId)
  ),
  route("PUT", "/api/v5/chat-agents/:agentId/projects", ({ params, body }) => {
    const known = new Set(projects().map((entry) => entry.id))
    agentLinks.set(
      params.agentId,
      strings(body.projectIds).filter((id) => known.has(id))
    )
    return agentProjects(params.agentId)
  }),
  route("GET", "/api/v5/projects", () => ({ kgId: "", projects: projects() })),
  route("POST", "/api/v5/projects/resolve", ({ body }) => ({
    project: resolveSimulatorProject(strings(body.repoUrls)),
    created: false,
  })),
  route("PATCH", "/api/v5/projects/:projectId", ({ params, body }) =>
    update(params.projectId, (current) => ({
      ...current,
      name: typeof body.name === "string" ? body.name : current.name,
      description:
        typeof body.description === "string"
          ? body.description
          : current.description,
    }))
  ),
  route("PUT", "/api/v5/projects/:projectId/repos", ({ params, body }) =>
    update(params.projectId, (current) => ({
      ...current,
      repos: strings(body.repoUrls).map((url) => repo(repoKey(url))),
    }))
  ),
  route("PUT", "/api/v5/projects/:projectId/resources", ({ params, body }) =>
    update(params.projectId, (current) => ({
      ...current,
      resources: (Array.isArray(body.resources)
        ? body.resources
        : []) as ProjectResource[],
    }))
  ),
]

import { z } from "zod"
import {
  type FetchDittoAPIOptions,
  fetchDittoAPIOrThrow,
} from "@/lib/fetchDittoAPI"

/** The account a request belongs to, and its query's abort signal. */
type RequestScope = Pick<FetchDittoAPIOptions, "user" | "signal">

/**
 * Projects (`/api/v5/projects`): what a piece of work is about — one or more
 * GitHub repositories plus Ditto files, folders and apps. A project belongs to
 * a space (graph) and can be attached to many agents. Every code task with
 * repositories joins the project whose repository set is exactly its own
 * (created on demand); a task with no repository has no project.
 */
export const ProjectRepoSchema = z.object({
  url: z.string(),
  fullName: z.string(),
  name: z.string(),
})
export type ProjectRepo = z.infer<typeof ProjectRepoSchema>

export const ProjectResourceKindSchema = z.enum(["artifact", "app", "folder"])
export type ProjectResourceKind = z.infer<typeof ProjectResourceKindSchema>

export const ProjectResourceSchema = z.object({
  kind: ProjectResourceKindSchema,
  ref: z.string(),
  label: z.string().default(""),
})
export type ProjectResource = z.infer<typeof ProjectResourceSchema>

export const ProjectSchema = z.object({
  id: z.string(),
  kgId: z.string().default(""),
  name: z.string(),
  description: z.string().default(""),
  repos: z
    .array(ProjectRepoSchema)
    .nullish()
    .transform((v) => v ?? []),
  resources: z
    .array(ProjectResourceSchema)
    .nullish()
    .transform((v) => v ?? []),
  agents: z
    .array(
      z.object({
        agentId: z.string(),
        name: z.string().default(""),
        kind: z.string().default(""),
      })
    )
    .nullish()
    .transform((v) => v ?? []),
  taskCount: z.number().int().default(0),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  lastActivityAt: z.string().nullish(),
  archivedAt: z.string().nullish(),
})
export type Project = z.infer<typeof ProjectSchema>

export const ProjectListSchema = z.object({
  kgId: z.string().default(""),
  projects: z
    .array(ProjectSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type ProjectList = z.infer<typeof ProjectListSchema>

const ResolveProjectSchema = z.object({
  project: ProjectSchema,
  created: z.boolean().default(false),
})

const base = "/api/v5/projects"
const seg = (value: string) => encodeURIComponent(value)

/** The graph scope query (`kg`); omitted for the main graph. */
export function projectsPath(path: string, kg?: string): string {
  return kg && kg !== "main" ? `${path}?kg=${encodeURIComponent(kg)}` : path
}

export function listProjects(
  kg?: string,
  scope?: RequestScope
): Promise<ProjectList> {
  return fetchDittoAPIOrThrow(projectsPath(base, kg), ProjectListSchema, scope)
}

/** The project whose repositories are exactly these, created when missing. */
export async function resolveProject(
  repoUrls: readonly string[],
  kg?: string
): Promise<Project> {
  const result = await fetchDittoAPIOrThrow(
    `${base}/resolve`,
    ResolveProjectSchema,
    { method: "POST", body: { kg: kg ?? "", repoUrls } }
  )
  return result.project
}

export function updateProject(
  projectId: string,
  patch: { name?: string; description?: string; archived?: boolean }
): Promise<Project> {
  return fetchDittoAPIOrThrow(`${base}/${seg(projectId)}`, ProjectSchema, {
    method: "PATCH",
    body: patch,
  })
}

export function setProjectRepos(
  projectId: string,
  repoUrls: readonly string[]
): Promise<Project> {
  return fetchDittoAPIOrThrow(
    `${base}/${seg(projectId)}/repos`,
    ProjectSchema,
    { method: "PUT", body: { repoUrls } }
  )
}

export function setProjectResources(
  projectId: string,
  resources: readonly ProjectResource[]
): Promise<Project> {
  return fetchDittoAPIOrThrow(
    `${base}/${seg(projectId)}/resources`,
    ProjectSchema,
    { method: "PUT", body: { resources } }
  )
}

const AgentProjectsSchema = z.object({
  agentId: z.string(),
  kgId: z.string().default(""),
  projects: z
    .array(ProjectSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type AgentProjects = z.infer<typeof AgentProjectsSchema>

/** The projects attached to a chat agent. */
export function listAgentProjects(
  agentId: string,
  kg?: string,
  scope?: RequestScope
): Promise<AgentProjects> {
  return fetchDittoAPIOrThrow(
    projectsPath(`/api/v5/chat-agents/${seg(agentId)}/projects`, kg),
    AgentProjectsSchema,
    scope
  )
}

/** Replace the projects attached to a chat agent. */
export function setAgentProjects(
  agentId: string,
  projectIds: readonly string[],
  kg?: string,
  scope?: RequestScope
): Promise<AgentProjects> {
  return fetchDittoAPIOrThrow(
    projectsPath(`/api/v5/chat-agents/${seg(agentId)}/projects`, kg),
    AgentProjectsSchema,
    { ...scope, method: "PUT", body: { projectIds } }
  )
}

import {
  type AgentArtifact,
  type AgentProject,
  listAgentArtifactsPage,
} from "@/api/agentArtifacts"
import type { AgentArtifactListFilters } from "@/hooks/useAgentArtifacts"
import {
  isAudioArtifact,
  isBookmarkArtifact,
  isImageArtifact,
} from "@/lib/artifactTypes"

export type V2FilesView = "list" | "create" | "editor"
export type V2FileCategory =
  | "recents"
  | "docs"
  | "projects"
  | "images"
  | "audio"
export type V2FileSort = "name" | "date" | "size"
export type V2FileSourceFilter =
  | "all"
  | "generated"
  | "shared-with-ditto"
  | "shared-with-me"
export type V2ProjectSummary = AgentProject & { agentId: string }

export const V2_FILE_CATEGORIES: ReadonlyArray<{
  id: V2FileCategory
  label: string
}> = [
  { id: "recents", label: "Recents" },
  { id: "docs", label: "Docs" },
  { id: "projects", label: "Projects" },
  { id: "images", label: "Images" },
  { id: "audio", label: "Audio" },
]

export const V2_FILE_SOURCE_FILTERS: ReadonlyArray<{
  id: V2FileSourceFilter
  label: string
}> = [
  { id: "all", label: "All files" },
  { id: "generated", label: "Generated" },
  { id: "shared-with-ditto", label: "Shared with Ditto" },
  { id: "shared-with-me", label: "Shared with me" },
]

export const V2_FILE_SORT_OPTIONS: ReadonlyArray<{
  id: V2FileSort
  label: string
}> = [
  { id: "name", label: "A–Z" },
  { id: "date", label: "Date" },
  { id: "size", label: "Size" },
]

export function v2ArtifactFiltersForCategory(
  category: V2FileCategory
): AgentArtifactListFilters {
  switch (category) {
    case "images":
      return { kind: "image" }
    case "audio":
      return { kind: "audio" }
    case "recents":
    case "docs":
    case "projects":
      return { compact: true }
  }
}

function projectDirForArtifact(artifact: AgentArtifact): string {
  const projectDir = artifact.metadata?.projectDir
  return typeof projectDir === "string" ? projectDir.trim() : ""
}

export function v2ArtifactMatchesCategory(
  artifact: AgentArtifact,
  category: V2FileCategory
): boolean {
  if (category === "projects") return false
  if (category === "recents") return !isBookmarkArtifact(artifact)
  if (projectDirForArtifact(artifact)) return false
  if (category === "images") return isImageArtifact(artifact)
  if (category === "audio") return isAudioArtifact(artifact)
  return (
    !isBookmarkArtifact(artifact) &&
    !isImageArtifact(artifact) &&
    !isAudioArtifact(artifact)
  )
}

export function v2ArtifactMatchesSource(
  artifact: AgentArtifact,
  source: V2FileSourceFilter,
  currentUserId: string
): boolean {
  if (source === "all") return true

  const belongsToAnotherUser =
    !!currentUserId && !!artifact.userId && artifact.userId !== currentUserId
  if (source === "shared-with-me") return belongsToAnotherUser
  if (belongsToAnotherUser) return false

  const sharedWithDitto =
    artifact.artifactType === "attachment" ||
    !!artifact.originalFilename ||
    typeof artifact.sourceUserContentID === "number"
  if (source === "shared-with-ditto") return sharedWithDitto
  return !sharedWithDitto
}

function compareFileNames(left: string, right: string): number {
  return left.localeCompare(right, undefined, {
    numeric: true,
    sensitivity: "base",
  })
}

function artifactName(artifact: AgentArtifact): string {
  return artifact.title || artifact.originalFilename || artifact.path
}

function artifactTimestamp(artifact: AgentArtifact): number {
  return Date.parse(artifact.updatedAt || artifact.createdAt || "") || 0
}

function projectTimestamp(project: V2ProjectSummary): number {
  return Date.parse(project.updatedAt || project.createdAt || "") || 0
}

export function v2SortArtifacts(
  artifacts: AgentArtifact[],
  sort: V2FileSort
): AgentArtifact[] {
  return [...artifacts].sort((left, right) => {
    if (sort === "name")
      return compareFileNames(artifactName(left), artifactName(right))
    if (sort === "size") return right.sizeBytes - left.sizeBytes
    return artifactTimestamp(right) - artifactTimestamp(left)
  })
}

export function v2SortProjects(
  projects: V2ProjectSummary[],
  sort: V2FileSort
): V2ProjectSummary[] {
  return [...projects].sort((left, right) => {
    if (sort === "name") return compareFileNames(left.name, right.name)
    if (sort === "size") return right.fileCount - left.fileCount
    return projectTimestamp(right) - projectTimestamp(left)
  })
}

function basename(value: string): string {
  const normalized = value.replaceAll("\\", "/")
  return normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase()
}

function entrypointCandidates(project: V2ProjectSummary): string[] {
  const root = project.projectDir.replace(/\/+$/, "")
  const requested = (project.entrypoint || "index.html").replace(/^\/+/, "")
  const candidates = [
    `${root}/${requested}`,
    `${root}/${requested}.md`,
    `${root}/index.html`,
    `${root}/index.html.md`,
    `${root}/README.md`,
  ]
  return [...new Set(candidates)]
}

export async function loadV2ProjectEntrypoint(
  project: V2ProjectSummary,
  kg: string
): Promise<AgentArtifact | null> {
  const candidates = entrypointCandidates(project)

  for (const path of candidates.slice(0, 2)) {
    try {
      const result = await listAgentArtifactsPage(project.agentId, {
        path,
        projectDir: project.projectDir,
        page: 1,
        pageSize: 1,
        compact: true,
        kg,
      })
      if (result.items[0]) return result.items[0]
    } catch {
      // A project can outlive a renamed entrypoint. Fall through to its files.
    }
  }

  const artifacts: AgentArtifact[] = []
  let page = 1
  for (let safety = 0; safety < 100; safety++) {
    const result = await listAgentArtifactsPage(project.agentId, {
      projectDir: project.projectDir,
      page,
      pageSize: 1000,
      compact: true,
      kg,
    })
    artifacts.push(...result.items)
    if (!result.nextPage || result.nextPage <= page) break
    page = result.nextPage
  }

  const requestedName = basename(project.entrypoint || "index.html")
  const requestedWithoutMarkdown = requestedName.replace(/\.md$/, "")
  return (
    artifacts.find(
      (artifact) =>
        basename(artifact.path).replace(/\.md$/, "") ===
        requestedWithoutMarkdown
    ) ??
    artifacts.find(
      (artifact) =>
        basename(artifact.path) === "index.html" ||
        basename(artifact.path) === "index.html.md"
    ) ??
    artifacts.find((artifact) => basename(artifact.path) === "readme.md") ??
    artifacts[0] ??
    null
  )
}

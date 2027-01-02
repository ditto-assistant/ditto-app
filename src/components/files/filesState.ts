import {
  type AgentArtifact,
  type AgentProject,
  listAgentArtifactsPage,
} from "@/api/agentArtifacts"
import type { ChatAgent } from "@/api/chatAgents"
import type { AgentArtifactListFilters } from "@/hooks/useAgentArtifacts"
import {
  isAudioArtifact,
  isBookmarkArtifact,
  isImageArtifact,
  isVideoArtifact,
} from "@/lib/artifactTypes"
import { fileFolder } from "@/lib/filePreferences"

// Reuse the locale comparator: constructing it for every sort comparison is
// expensive when the account has many agent and artifact owners.
const agentLabelCollator = new Intl.Collator(undefined, { sensitivity: "base" })

export type FilesView = "list" | "create" | "editor"
/**
 * What the Files surface lists. The first six are the Library's tabs —
 * `recents` is Suggested, kept under its historical id so `/files/recents`
 * links still land there — and docs/projects/audio are folders reached from
 * the Folders tab.
 */
export type FileCategory =
  | "recents"
  | "favorites"
  | "bookmarks"
  | "folders"
  | "all"
  | "docs"
  | "projects"
  | "images"
  | "audio"
export type FileSort = "name" | "date" | "size"
export type FileSourceFilter =
  | "all"
  | "generated"
  | "shared-with-ditto"
  | "shared-with-me"
  | "google-drive"
export type ProjectSummary = AgentProject & { agentId: string }

export const FILE_CATEGORIES: ReadonlyArray<{
  id: FileCategory
  label: string
}> = [
  { id: "recents", label: "Suggested" },
  { id: "favorites", label: "Favorites" },
  { id: "bookmarks", label: "Bookmarks" },
  { id: "folders", label: "Folders" },
  { id: "all", label: "All" },
  { id: "docs", label: "Docs" },
  { id: "projects", label: "Projects" },
  { id: "images", label: "Images" },
  { id: "audio", label: "Audio" },
]

export const FILE_SOURCE_FILTERS: ReadonlyArray<{
  id: FileSourceFilter
  label: string
}> = [
  { id: "all", label: "All files" },
  // "Shared with Ditto" is what the person uploaded or attached.
  { id: "shared-with-ditto", label: "Uploaded" },
  { id: "generated", label: "Generated" },
  { id: "google-drive", label: "Google Drive" },
  { id: "shared-with-me", label: "Shared with me" },
]

/** Folder drill-ins, which the Library shows under its Folders tab. */
export const FOLDER_CATEGORIES: ReadonlySet<FileCategory> = new Set([
  "docs",
  "projects",
  "audio",
])

/** The Library tab a category belongs to. */
export function libraryTabForCategory(
  category: FileCategory
): "recents" | "favorites" | "bookmarks" | "folders" | "images" | "all" {
  if (FOLDER_CATEGORIES.has(category) || category === "folders")
    return "folders"
  return category as "recents" | "favorites" | "bookmarks" | "images" | "all"
}

export const FILE_SORT_OPTIONS: ReadonlyArray<{
  id: FileSort
  label: string
}> = [
  { id: "name", label: "A–Z" },
  { id: "date", label: "Date" },
  { id: "size", label: "Size" },
]

export const MAIN_AGENT_ID = "main"

/**
 * One row of the Files → Agent filter. `id` is the option's identity, NOT an
 * agent id: a chat app owns one agent per thread, so "Telegram" is a single
 * option covering every Telegram agent. Matching therefore goes through
 * `agentIds`, never through `id`.
 */
export interface FileAgentOption {
  id: string
  label: string
  agentIds: readonly string[]
  /** Chat apps are connector-owned identities; all other rows are agents. */
  kind: "agent" | "chat-app"
}

export function normalizeAgentId(agentId: string): string {
  return agentId.trim() || MAIN_AGENT_ID
}

const INACTIVE_AGENT_STATUSES = new Set(["archived", "deleted"])

/**
 * Connector agents are per-thread — twelve Telegram chats are twelve agents,
 * all named "Telegram" — so they fold into one option the way the Chats
 * sidebar folds them into one contact. Everything else (the main agent, chat
 * agents, Routers) keeps its own row.
 *
 * Folding is keyed on the NAME, not on `metadata.provider`: every client that
 * is not one of the handful of recognised chat apps reports the provider
 * "ditto", so a provider key merged claude.ai, cursor, ditto-code and mcp into
 * a single row labelled whichever arrived first. Two agents that really do
 * render the same name are indistinguishable in a filter anyway, so folding
 * them is the honest outcome.
 */
function agentGroupKey(agent: ChatAgent): string {
  // Anything that is not folded keeps its AGENT ID as its option id, so a
  // caller that already has an agent id (a deep link, a stored filter) can
  // still select it directly.
  if (agent.kind !== "connector") return normalizeAgentId(agent.id)
  const name = agent.name.trim().toLowerCase()
  const provider = String(agent.metadata?.provider ?? "")
    .trim()
    .toLowerCase()
  return `connector:${name || provider || agent.id}`
}

/**
 * A Router endpoint's agent and threads are titled "inference:<slug>" until
 * someone names them. That is how they are stored, not a name to show. The
 * built-in endpoint is Ditto Code ("ditto-code-<hash>" in a Space).
 */
export function agentTitleLabel(title: string): string {
  const match = /^inference:\s*(.+)$/i.exec(title.trim())
  if (!match?.[1]) return title.trim()
  return /^ditto-code(-[0-9a-f]{8})?$/.test(match[1]) ? "Ditto Code" : match[1]
}

/** The filter's one row for every agent that has files but no known name. */
const UNKNOWN_AGENTS_KEY = "unknown-agents"

/**
 * The Agent filter's rows, built from the SERVER's agent roster.
 *
 * They used to be derived from the artifacts already downloaded, which made
 * the filter a description of page one rather than of the account: the feed is
 * keyset-paginated at 100 rows, so an agent whose newest file sat behind the
 * cursor had no row at all and could not be asked for. Chat apps suffered
 * worst — a connector's files are usually older than the main agent's — which
 * is exactly the "the filter doesn't show all my agents / chat apps" report.
 *
 * `artifactAgentIds` is still unioned in, so an agent that owns files but has
 * left the roster (deleted connector, revoked MCP key) keeps a row rather than
 * stranding its files behind a filter nobody can select.
 */
export function buildAgentFilterOptions(input: {
  agents: readonly ChatAgent[]
  /** The main agent's name as the sidebar shows it. */
  mainLabel: string
  artifactAgentIds?: readonly string[]
  /** Thread titles, used only to name an agent the roster no longer has. */
  sessionTitles?: ReadonlyMap<string, string>
  /** Kept selectable even if nothing else lists it, so a stale pick still reads back. */
  selectedId?: string | null
  /** What to call an agent whose name isn't known. Never show its id. */
  unknownLabel: string
  /** Names are still being looked up: leave out agents that have none yet. */
  namesPending?: boolean
}): FileAgentOption[] {
  const byKey = new Map<
    string,
    { label: string; agentIds: string[]; kind: "agent" | "chat-app" }
  >([
    [
      MAIN_AGENT_ID,
      {
        label: input.mainLabel,
        agentIds: [MAIN_AGENT_ID],
        kind: "agent",
      },
    ],
  ])
  const keyForAgentId = new Map<string, string>([
    [MAIN_AGENT_ID, MAIN_AGENT_ID],
  ])

  const add = (
    key: string,
    label: string,
    agentId: string,
    kind: "agent" | "chat-app" = "agent"
  ): void => {
    const existing = byKey.get(key)
    if (existing) {
      if (!existing.agentIds.includes(agentId)) existing.agentIds.push(agentId)
    } else {
      byKey.set(key, { label, agentIds: [agentId], kind })
    }
    keyForAgentId.set(agentId, key)
  }

  for (const agent of input.agents) {
    const agentId = normalizeAgentId(agent.id)
    if (INACTIVE_AGENT_STATUSES.has(agent.status)) continue
    add(
      agentGroupKey(agent),
      agentTitleLabel(agent.name) || input.unknownLabel,
      agentId,
      agent.kind === "connector" ? "chat-app" : "agent"
    )
  }

  const selected = input.selectedId
  for (const rawId of input.artifactAgentIds ?? []) {
    const agentId = normalizeAgentId(rawId)
    if (keyForAgentId.has(agentId)) continue
    const title = agentTitleLabel(input.sessionTitles?.get(agentId) ?? "")
    if (title) add(agentId, title, agentId)
    else if (agentId === selected) add(agentId, input.unknownLabel, agentId)
    // Rows with the same name can't be told apart, so they share one.
    else if (!input.namesPending)
      add(UNKNOWN_AGENTS_KEY, input.unknownLabel, agentId)
  }

  if (selected && !byKey.has(selected)) {
    const title = agentTitleLabel(input.sessionTitles?.get(selected) ?? "")
    add(selected, title || input.unknownLabel, selected)
  }

  // Main first — it is where a Ditto account's files actually are — then
  // alphabetical, because a roster ordered by chat activity is unscannable.
  return [...byKey]
    .map(([id, group]) => ({
      id,
      label: group.label,
      agentIds: group.agentIds,
      kind: group.kind,
    }))
    .sort((left, right) => {
      if (left.id === MAIN_AGENT_ID) return -1
      if (right.id === MAIN_AGENT_ID) return 1
      return agentLabelCollator.compare(left.label, right.label)
    })
}

export function artifactFiltersForCategory(
  category: FileCategory
): AgentArtifactListFilters {
  switch (category) {
    case "images":
      return { kind: "image" }
    case "audio":
      return { kind: "audio" }
    case "bookmarks":
      return { artifactType: "bookmark" }
    case "recents":
    case "favorites":
    case "folders":
    case "all":
    case "docs":
    case "projects":
      return { compact: true }
  }
}

function projectDirForArtifact(artifact: AgentArtifact): string {
  const projectDir = artifact.metadata?.projectDir
  return typeof projectDir === "string" ? projectDir.trim() : ""
}

export function artifactMatchesCategory(
  artifact: AgentArtifact,
  category: FileCategory
): boolean {
  if (category === "projects") return false
  if (category === "bookmarks") return isBookmarkArtifact(artifact)
  if (
    category === "recents" ||
    category === "favorites" ||
    category === "folders" ||
    category === "all"
  )
    return !isBookmarkArtifact(artifact)
  if (projectDirForArtifact(artifact)) return false
  if (category === "images") return isImageArtifact(artifact)
  if (category === "audio") return isAudioArtifact(artifact)
  return (
    !isBookmarkArtifact(artifact) &&
    !isImageArtifact(artifact) &&
    !isAudioArtifact(artifact) &&
    !isVideoArtifact(artifact)
  )
}

/** Older single-file apps live at `apps/*.html` without project metadata. */
export function isLegacyAppArtifact(artifact: AgentArtifact): boolean {
  const path = artifact.path.toLowerCase().replaceAll("\\", "/")
  if (!path.startsWith("apps/")) return false
  if (artifact.metadata?.projectDir) return false
  return (
    path.endsWith(".html") ||
    path.endsWith(".htm") ||
    artifact.fileType.toLowerCase() === "html" ||
    artifact.contentType.toLowerCase().startsWith("text/html")
  )
}

/** A file outside a project's code. Bookmarks aren't files. */
function isLooseFile(artifact: AgentArtifact): boolean {
  return (
    !projectDirForArtifact(artifact) && artifactMatchesCategory(artifact, "all")
  )
}

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"

/**
 * Where Ditto files things by itself: chat images and screenshots, chat app
 * attachments, call recordings, and new spreadsheets. Each pattern matches the
 * names the server or this app generates, so a person's own folder that happens
 * to be called "meetings" still counts as theirs.
 */
const DITTO_FILED_PATHS = [
  /^messages\/[^/]+\/(?:input|output)-\d+\/[^/]+$/,
  /^(?:chat-attachments|instagram-media)\/[^/]+\/[0-9a-f]{16}-[^/]+$/,
  /^canva-carousels\/[^/]+\/(?:url-)?[0-9a-f]{16,}\/[^/]+$/,
  new RegExp(`^meetings/meeting-${UUID}\\.\\w+$`),
  /^browser\/[^/]+-\d{19}-\d+\.png$/,
  new RegExp(`^workbooks/(?:${UUID}|[0-9a-f]{32})\\.md$`),
]

/** A loose file in a folder that people would recognize, or in none. */
export function isInNamedFolder(artifact: AgentArtifact): boolean {
  const path = artifact.path.replaceAll("\\", "/")
  return (
    isLooseFile(artifact) &&
    !DITTO_FILED_PATHS.some((pattern) => pattern.test(path))
  )
}

/** One of the person's own folders, on the Folders tab. */
export type OwnFolder = { path: string; count: number }

/** A file that puts its folder in "Your folders". Old apps are in Projects. */
export function isOwnFolderFile(artifact: AgentArtifact): boolean {
  return (
    isInNamedFolder(artifact) &&
    !isLegacyAppArtifact(artifact) &&
    fileFolder(artifact) !== ""
  )
}

/** Folders are only a part of each file's path, so the files name them. */
export function countOwnFolders(artifacts: AgentArtifact[]): OwnFolder[] {
  const counts = new Map<string, number>()
  for (const artifact of artifacts) {
    if (!isOwnFolderFile(artifact)) continue
    const path = fileFolder(artifact)
    counts.set(path, (counts.get(path) ?? 0) + 1)
  }
  return [...counts]
    .map(([path, count]) => ({ path, count }))
    .sort((left, right) => left.path.localeCompare(right.path))
}

export function artifactMatchesSource(
  artifact: AgentArtifact,
  source: FileSourceFilter,
  currentUserId: string
): boolean {
  if (source === "all") return true
  // Ditto's own files never come from a connected Drive.
  if (source === "google-drive") return false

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

function projectTimestamp(project: ProjectSummary): number {
  return Date.parse(project.updatedAt || project.createdAt || "") || 0
}

export function sortArtifacts(
  artifacts: AgentArtifact[],
  sort: FileSort
): AgentArtifact[] {
  return [...artifacts].sort((left, right) => {
    if (sort === "name")
      return compareFileNames(artifactName(left), artifactName(right))
    if (sort === "size") return right.sizeBytes - left.sizeBytes
    return artifactTimestamp(right) - artifactTimestamp(left)
  })
}

export function sortProjects(
  projects: ProjectSummary[],
  sort: FileSort
): ProjectSummary[] {
  return [...projects].sort((left, right) => {
    if (sort === "name") return compareFileNames(left.name, right.name)
    if (sort === "size") return right.fileCount - left.fileCount
    return projectTimestamp(right) - projectTimestamp(left)
  })
}

/**
 * One row of the Projects folder: a project, or every run Ditto Code made on
 * the same repositories.
 */
export type ProjectRow =
  | { kind: "project"; key: string; project: ProjectSummary }
  | {
      kind: "runs"
      key: string
      name: string
      /** The folder name the runs' own folders start with. */
      folder: string
      /** Two or more, in the order of the list they came from. */
      runs: ProjectSummary[]
    }

/**
 * The folder a code run was based on ("ditto-app"), or null for a project that
 * is not a run. The backend gives each run a folder of its own so that runs
 * never overwrite each other: `<base>-job-<id>`, `<base>-workflow-<id>`, or
 * `<base>-<first 8 digits of the task id>`. The last one could also be a name
 * somebody chose, so it only counts where the backend makes one: in a
 * repository, or in the plain "workspace" folder.
 */
export function codeRunBase(project: ProjectSummary): string | null {
  if (project.projectType !== "code") return null
  const long = /^(.+)-(?:job|workflow)-[0-9a-f]{32}$/.exec(project.projectDir)
  if (long) return long[1]
  const short = /^(.+)-[0-9a-f]{8}$/.exec(project.projectDir)
  if (!short) return null
  return project.repos.length > 0 || short[1] === "workspace" ? short[1] : null
}

/**
 * Folds the runs of each base folder into one row, which stands where its
 * first run stood. A single run stays a plain project. Runs are not split by
 * agent or repository owner: their own rows say both.
 */
export function groupCodeRuns(
  projects: readonly ProjectSummary[]
): ProjectRow[] {
  const runsByBase = new Map<string, ProjectSummary[]>()
  for (const project of projects) {
    const base = codeRunBase(project)
    if (base === null) continue
    const runs = runsByBase.get(base)
    if (runs) runs.push(project)
    else runsByBase.set(base, [project])
  }
  const rows: ProjectRow[] = []
  for (const project of projects) {
    const base = codeRunBase(project)
    const runs = base === null ? undefined : runsByBase.get(base)
    if (base === null || !runs || runs.length < 2) {
      rows.push({
        kind: "project",
        key: `project:${project.agentId}:${project.projectDir}`,
        project,
      })
    } else if (runs[0] === project) {
      rows.push({
        kind: "runs",
        key: `runs:${base}`,
        name: project.name,
        folder: base,
        runs,
      })
    }
  }
  return rows
}

function basename(value: string): string {
  const normalized = value.replaceAll("\\", "/")
  return normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase()
}

function entrypointCandidates(project: ProjectSummary): string[] {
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

export async function loadProjectEntrypoint(
  project: ProjectSummary,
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

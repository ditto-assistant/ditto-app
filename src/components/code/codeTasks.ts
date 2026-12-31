import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"

/** Preserve custom titles; make legacy prompt/worker-label fallbacks plain. */
export function codeTaskTitle(
  job: AgentJob,
  fallback = "Untitled task"
): string {
  if (job.title?.trim()) return job.title.trim()
  const first =
    (job.subjobLabel?.trim() || job.prompt)
      .split(/\r?\n/)
      .find((line) => line.trim()) ?? ""
  return (
    first
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .slice(0, 80) || fallback
  )
}

export type CodeTaskEntry =
  | { kind: "task"; job: AgentJob }
  | {
      kind: "workflow"
      key: string
      name: string
      recipeId?: string
      tasks: AgentJob[]
    }

/** Only persisted provenance joins different runs of a recurring workflow. */
export function groupWorkflowTasks(jobs: readonly AgentJob[]): CodeTaskEntry[] {
  const out: CodeTaskEntry[] = []
  const workflows = new Map<
    string,
    Extract<CodeTaskEntry, { kind: "workflow" }>
  >()
  for (const job of sortCodeTasks(jobs)) {
    if (!job.workflowId && !job.workflowSource) {
      out.push({ kind: "task", job })
      continue
    }
    const source = job.workflowSource
    const key = source?.recipeId
      ? `recipe:${source.recipeId}`
      : `run:${job.workflowId}`
    let group = workflows.get(key)
    if (!group) {
      group = {
        kind: "workflow",
        key,
        name: source?.recipeName || "",
        recipeId: source?.recipeId,
        tasks: [],
      }
      workflows.set(key, group)
      out.push(group)
    }
    group.tasks.push(job)
  }
  return out
}

/**
 * Pure model for Code mode's task list: which jobs are code tasks, how they
 * group by repository, and how groups and rows sort. Kept free of Solid and
 * of queries so the organize menu's every branch is table-testable.
 */

/** Group key for tasks that were started without a repository. */
export const NO_REPO_KEY = "__no-repo__"

/** How the one work list is ordered. */
export type CodeListSort = "needs" | "recent" | "project" | "manual"
export type CodeTaskSort = "recent" | "manual"

export interface CodeTaskPrefs {
  listSort: CodeListSort
  /** Work item ids pinned to the top of the list, in the user's order. */
  pinnedItems: string[]
  /** The user's own order of work item ids, used when listSort is "manual". */
  itemOrder: string[]
  /** Project order, used when the list is sorted by project. */
  sort: CodeTaskSort
  /** Group keys the user folded. */
  collapsed: string[]
  /** Repository keys pinned to the top, in the user's order. */
  pinned: string[]
  /** The user's manual repository order (keys), used when sort is "manual". */
  order: string[]
}

const CODE_TASK_PREF_DEFAULTS: CodeTaskPrefs = {
  listSort: "needs",
  pinnedItems: [],
  itemOrder: [],
  sort: "recent",
  collapsed: [],
  pinned: [],
  order: [],
}

export interface CodeRepoRef {
  /** Stable, case-folded `owner/repo` (or the raw URL for non-GitHub hosts). */
  key: string
  /** Display name as the user typed or GitHub reported it. */
  fullName: string
  /** Short name (`repo`). */
  name: string
  /** Owner / org (`owner`), empty when unknown. */
  owner: string
  /** URL to hand back to `createAgentJob`. Empty for the no-repo group. */
  url: string
  /** Set when the group is a project rather than a single repository. */
  projectId?: string
  /** A project's repositories (a repository group has just `url`). */
  repoUrls?: string[]
}

/** The subset of a project the task list needs to group by it. */
export interface CodeProjectRef {
  id: string
  name: string
  repos: readonly { url: string; fullName?: string }[]
  /** The project's own last activity, so a project without tasks sorts. */
  lastActivityAt?: string | null
  updatedAt?: string
}

/** Group key for a project; repository keys never start with it. */
export const PROJECT_KEY_PREFIX = "project:"

export function projectGroupRef(project: CodeProjectRef): CodeRepoRef {
  const repoUrls = project.repos.map((repo) => repo.url)
  return {
    key: `${PROJECT_KEY_PREFIX}${project.id}`,
    fullName: project.name,
    name: project.name,
    owner: "",
    url: repoUrls[0] ?? "",
    projectId: project.id,
    repoUrls,
  }
}

export interface CodeGroup<T> {
  repo: CodeRepoRef
  tasks: T[]
  /** Most recent activity of any task in the group, epoch ms (0 when empty). */
  lastActivityAt: number
  /** Tasks that are pending, running or waiting for approval. */
  activeCount: number
  pinned: boolean
}

export type CodeTaskGroup = CodeGroup<AgentJob>

/** One thing to file under a project or repository. */
export interface CodeGroupEntry<T> {
  item: T
  repo: CodeRepoRef
  at: number
  active: boolean
}

const ACTIVE_STATUSES: ReadonlySet<AgentJobStatus> = new Set([
  "pending",
  "running",
  "awaiting_approval",
])

export function isActiveCodeTask(job: Pick<AgentJob, "status">): boolean {
  return ACTIVE_STATUSES.has(job.status)
}

export function codeTaskNeedsAttention(
  job: Pick<AgentJob, "status" | "canResume">
): boolean {
  return (
    job.status === "awaiting_approval" ||
    (job.status === "failed" && Boolean(job.canResume))
  )
}

/**
 * Code mode lists coding runs only. DOCX Studio jobs share the agent-job table
 * (and the old Tasks folder) but are document edits, not code.
 */
export function isCodeTask(job: Pick<AgentJob, "executionKind">): boolean {
  return (job.executionKind ?? "agent") === "agent"
}

const GITHUB_REPO =
  /^(?:https?:\/\/|git@|ssh:\/\/git@)?(?:www\.)?github\.com[/:]([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?(?:[?#].*)?$/i
const BARE_OWNER_REPO = /^([A-Za-z0-9-_.]+)\/([A-Za-z0-9-_.]+)$/

/** Parse any repo spelling the composer or the backend produces. */
export function repoRefFromUrl(raw: string | null | undefined): CodeRepoRef {
  const value = (raw ?? "").trim()
  if (!value) return noRepoRef()
  const match = value.match(GITHUB_REPO) ?? value.match(BARE_OWNER_REPO)
  if (match) {
    const owner = match[1]
    const name = match[2].replace(/\.git$/i, "")
    return {
      key: `${owner}/${name}`.toLowerCase(),
      fullName: `${owner}/${name}`,
      name,
      owner,
      url: /^https?:|^git@|^ssh:/i.test(value)
        ? value
        : `https://github.com/${owner}/${name}`,
    }
  }
  // A non-GitHub remote still groups with itself.
  const trimmed = value.replace(/\/+$/, "").replace(/\.git$/i, "")
  const tail = trimmed.split(/[/:]/).filter(Boolean)
  return {
    key: trimmed.toLowerCase(),
    fullName: tail.slice(-2).join("/") || trimmed,
    name: tail.at(-1) ?? trimmed,
    owner: tail.length > 1 ? (tail.at(-2) ?? "") : "",
    url: value,
  }
}

function noRepoRef(): CodeRepoRef {
  return { key: NO_REPO_KEY, fullName: "", name: "", owner: "", url: "" }
}

/**
 * One row per task. A Router code task is a thread, and every follow-up adds a
 * run (a job) to it; the task list shows the thread once, as its newest run.
 * Jobs without a thread are tasks of their own.
 */
export function latestRunPerTask(jobs: readonly AgentJob[]): AgentJob[] {
  const latest = new Map<string, AgentJob>()
  const out: AgentJob[] = []
  for (const job of jobs) {
    if (!job.threadId) {
      out.push(job)
      continue
    }
    const current = latest.get(job.threadId)
    if (
      !current ||
      (Date.parse(job.createdAt) || 0) > (Date.parse(current.createdAt) || 0)
    ) {
      latest.set(job.threadId, job)
    }
  }
  return [...out, ...latest.values()]
}

/** A task's activity time: last update, falling back to creation. */
export function codeTaskActivityAt(job: AgentJob): number {
  return (
    Date.parse(job.updatedAt) ||
    Date.parse(job.completedAt ?? "") ||
    Date.parse(job.createdAt) ||
    0
  )
}

/** Newest activity first; the id breaks ties so the order never flickers. */
export function sortCodeTasks(jobs: readonly AgentJob[]): AgentJob[] {
  return [...jobs].sort(
    (left, right) =>
      codeTaskActivityAt(right) - codeTaskActivityAt(left) ||
      left.id.localeCompare(right.id)
  )
}

export interface GroupCodeTasksOptions {
  sort: CodeTaskSort
  pinned?: readonly string[]
  order?: readonly string[]
  /**
   * Repositories to show even when they have no tasks yet — pinned repos the
   * user wants a one-click start in. Keys must match `repoRefFromUrl`.
   */
  extraRepos?: readonly CodeRepoRef[]
  /**
   * The space's projects. A task that belongs to a known project groups under
   * it; one without (an older backend, or a project not listed yet) groups
   * under its repository as before. Every listed project shows, even without
   * tasks, so a project is a one-click start.
   */
  projects?: ReadonlyMap<string, CodeProjectRef>
}

/**
 * Group code tasks by repository.
 *
 * Order: pinned repositories first (in pin order), then the rest by the
 * chosen sort — "recent" by newest task activity, "manual" by the user's saved
 * order with never-ordered repositories after it by recency. "No repository"
 * always sinks to the bottom of the unpinned groups: it is a bucket, not a
 * project anyone is contributing to.
 */
export function groupCodeTasksByRepo(
  jobs: readonly AgentJob[],
  options: GroupCodeTasksOptions
): CodeTaskGroup[] {
  return groupByRepo(
    sortCodeTasks(jobs)
      .filter(isCodeTask)
      .map((job) => ({
        item: job,
        repo: codeTaskRepoRef(job, options.projects),
        at: codeTaskActivityAt(job),
        active: isActiveCodeTask(job),
      })),
    options
  )
}

/** The project a task belongs to, or its repository when it has none. */
export function codeTaskRepoRef(
  job: AgentJob,
  projects?: ReadonlyMap<string, CodeProjectRef>
): CodeRepoRef {
  const project = job.projectId ? projects?.get(job.projectId) : undefined
  return project ? projectGroupRef(project) : repoRefFromUrl(job.repoUrl)
}

/** Group anything that belongs to a project; entries keep their given order. */
export function groupByRepo<T>(
  entries: readonly CodeGroupEntry<T>[],
  options: GroupCodeTasksOptions
): CodeGroup<T>[] {
  const pinned = options.pinned ?? []
  const pinnedSet = new Set(pinned)
  const groups = new Map<string, CodeGroup<T>>()
  const ensure = (repo: CodeRepoRef): CodeGroup<T> => {
    const existing = groups.get(repo.key)
    if (existing) return existing
    const group: CodeGroup<T> = {
      repo,
      tasks: [],
      lastActivityAt: 0,
      activeCount: 0,
      pinned: pinnedSet.has(repo.key),
    }
    groups.set(repo.key, group)
    return group
  }
  for (const entry of entries) {
    const group = ensure(entry.repo)
    group.tasks.push(entry.item)
    group.lastActivityAt = Math.max(group.lastActivityAt, entry.at)
    if (entry.active) group.activeCount += 1
  }
  for (const repo of options.extraRepos ?? []) {
    if (repo.key !== NO_REPO_KEY) ensure(repo)
  }
  for (const project of options.projects?.values() ?? []) {
    const group = ensure(projectGroupRef(project))
    group.lastActivityAt = Math.max(
      group.lastActivityAt,
      Date.parse(project.lastActivityAt ?? "") ||
        Date.parse(project.updatedAt ?? "") ||
        0
    )
  }

  const byRecent = (left: CodeGroup<T>, right: CodeGroup<T>) =>
    right.lastActivityAt - left.lastActivityAt ||
    left.repo.fullName.localeCompare(right.repo.fullName)
  const manualIndex = new Map(
    (options.order ?? []).map((key, index) => [key, index])
  )
  const byManual = (left: CodeGroup<T>, right: CodeGroup<T>) => {
    const l = manualIndex.get(left.repo.key)
    const r = manualIndex.get(right.repo.key)
    if (l !== undefined && r !== undefined) return l - r
    if (l !== undefined) return -1
    if (r !== undefined) return 1
    return byRecent(left, right)
  }
  const pinIndex = new Map(pinned.map((key, index) => [key, index]))
  return [...groups.values()].sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
    if (left.pinned && right.pinned) {
      return (
        (pinIndex.get(left.repo.key) ?? 0) - (pinIndex.get(right.repo.key) ?? 0)
      )
    }
    const leftNone = left.repo.key === NO_REPO_KEY
    const rightNone = right.repo.key === NO_REPO_KEY
    if (leftNone !== rightNone) return leftNone ? 1 : -1
    return options.sort === "manual"
      ? byManual(left, right)
      : byRecent(left, right)
  })
}

/**
 * Move a repository one step in the manual order. The saved order is seeded
 * from the order currently on screen so "move up" means what the user sees,
 * even before they have ever reordered anything.
 */
export function moveRepoInOrder(
  visible: readonly string[],
  key: string,
  direction: -1 | 1,
  rendered: readonly string[] = visible
): string[] {
  const next = visible.filter((entry) => entry !== NO_REPO_KEY)
  const index = next.indexOf(key)
  const from = rendered.indexOf(key)
  const target = next.indexOf(rendered[from + direction] ?? NO_REPO_KEY)
  if (from < 0 || index < 0 || target < 0) return next
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

export function togglePinnedRepo(
  pinned: readonly string[],
  key: string
): string[] {
  if (key === NO_REPO_KEY) return [...pinned]
  return pinned.includes(key)
    ? pinned.filter((entry) => entry !== key)
    : [...pinned, key]
}

const LIST_SORTS: readonly CodeListSort[] = [
  "needs",
  "recent",
  "project",
  "manual",
]

const PREFS_KEY_PREFIX = "ditto:code-task-prefs"

const prefsKey = (uid: string) =>
  `${PREFS_KEY_PREFIX}:${encodeURIComponent(uid || "anonymous")}`

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : []

export function parseCodeTaskPrefs(raw: unknown): CodeTaskPrefs {
  if (!raw || typeof raw !== "object") return { ...CODE_TASK_PREF_DEFAULTS }
  const value = raw as Record<string, unknown>
  return {
    listSort: LIST_SORTS.find((sort) => sort === value.listSort) ?? "needs",
    pinnedItems: stringList(value.pinnedItems),
    itemOrder: stringList(value.itemOrder),
    sort: value.sort === "manual" ? "manual" : "recent",
    collapsed: stringList(value.collapsed),
    pinned: stringList(value.pinned),
    order: stringList(value.order),
  }
}

export function loadCodeTaskPrefs(uid: string): CodeTaskPrefs {
  try {
    const raw = localStorage.getItem(prefsKey(uid))
    return parseCodeTaskPrefs(raw ? JSON.parse(raw) : null)
  } catch {
    return { ...CODE_TASK_PREF_DEFAULTS }
  }
}

export function persistCodeTaskPrefs(uid: string, prefs: CodeTaskPrefs): void {
  try {
    localStorage.setItem(prefsKey(uid), JSON.stringify(prefs))
  } catch {
    /* private mode / quota — the choice just won't survive a reload */
  }
}

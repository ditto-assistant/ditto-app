import type { AgentJob } from "@/api/agentJobs"
import type { PersonalPullRequest } from "@/api/github"
import type { RemoteSessionRow } from "@/hooks/useRemoteSessionsDirectory"
import {
  type CodeListSort,
  type CodeProjectRef,
  type CodeRepoRef,
  codeTaskActivityAt,
  codeTaskNeedsAttention,
  codeTaskRepoRef,
  codeTaskTitle,
  groupWorkflowTasks,
  isActiveCodeTask,
  latestRunPerTask,
  projectGroupRef,
  repoRefFromUrl,
} from "./codeTasks"

/**
 * Pure model for Code mode's one list. Tasks, workflows, pull requests, remote
 * sessions and unread router chats all become the same kind of row, so they
 * can be grouped by what they need, filtered, sorted, pinned and reordered
 * together. Free of Solid and of queries so every branch is table-testable.
 */

export type WorkKind = "pr" | "task" | "workflow" | "session" | "router"
export type WorkState = "needs" | "working" | "finished"
export type WorkWhere = "cloud" | "computer"
export type WorkStatus =
  | "awaiting_approval"
  | "resumable"
  | "review"
  | "unread"
  | "pending"
  | "running"
  | "live"
  | "open"
  | "draft"
  | "completed"
  | "failed"
  | "cancelled"
  | "merged"
  | "closed"
  | "offline"

export interface WorkRouter {
  id: string
  name: string
  threadId: string
  lastActivityAt?: string | Date | null
}

export type WorkSource =
  | { kind: "task"; job: AgentJob }
  | { kind: "workflow"; name: string; recipeId?: string; tasks: AgentJob[] }
  | { kind: "pr"; pr: PersonalPullRequest }
  | { kind: "session"; row: RemoteSessionRow }
  | { kind: "router"; router: WorkRouter }

export interface WorkItem {
  /** Stable across refetches and follow-up runs: pins and order use it. */
  id: string
  state: WorkState
  status: WorkStatus
  title: string
  where: WorkWhere
  repo: CodeRepoRef
  /** Last activity, epoch ms (0 when unknown). */
  at: number
  source: WorkSource
}

const ACTIVE_STATUSES: ReadonlySet<WorkStatus> = new Set([
  "pending",
  "running",
  "live",
  "open",
  "draft",
])
const NEEDS_STATUSES: ReadonlySet<WorkStatus> = new Set([
  "awaiting_approval",
  "resumable",
  "review",
  "unread",
])

export function workStateFor(status: WorkStatus): WorkState {
  if (NEEDS_STATUSES.has(status)) return "needs"
  return ACTIVE_STATUSES.has(status) ? "working" : "finished"
}

export function taskWorkStatus(job: AgentJob): WorkStatus {
  if (job.status === "failed" && codeTaskNeedsAttention(job)) return "resumable"
  return job.status
}

/** A workflow's old failures are history; only its newest run can fail it. */
function workflowStatus(tasks: readonly AgentJob[]): WorkStatus {
  const waiting = tasks.find((job) => job.status === "awaiting_approval")
  const active = tasks.find(isActiveCodeTask)
  return taskWorkStatus(waiting ?? active ?? tasks[0])
}

const prKey = (pr: Pick<PersonalPullRequest, "repository" | "number">) =>
  `pr:${pr.repository}#${pr.number}`.toLowerCase()

const time = (value: string | Date | null | undefined): number =>
  (value instanceof Date ? value.getTime() : Date.parse(value ?? "")) || 0

export interface WorkInput {
  jobs?: readonly AgentJob[]
  /** Open pull requests waiting on this person's review. */
  reviewRequested?: readonly PersonalPullRequest[]
  /** This person's own open pull requests. */
  authored?: readonly PersonalPullRequest[]
  /** Pull requests they have a Ditto conversation about, in any state. */
  conversations?: readonly PersonalPullRequest[]
  sessions?: readonly RemoteSessionRow[]
  /** Routers with unread messages. */
  routers?: readonly WorkRouter[]
  projects?: ReadonlyMap<string, CodeProjectRef>
}

export function buildWorkItems(input: WorkInput): WorkItem[] {
  // A pull request belongs to the project that is exactly its repository.
  const soleProject = new Map<string, CodeProjectRef>()
  for (const project of input.projects?.values() ?? []) {
    if (project.repos.length !== 1) continue
    const key = repoRefFromUrl(project.repos[0].url).key
    if (!soleProject.has(key)) soleProject.set(key, project)
  }
  const repoFor = (name: string): CodeRepoRef => {
    const ref = repoRefFromUrl(name)
    const project = soleProject.get(ref.key)
    return project ? projectGroupRef(project) : ref
  }
  const item = (fields: Omit<WorkItem, "state">): WorkItem => ({
    ...fields,
    state: workStateFor(fields.status),
  })
  const out: WorkItem[] = []

  for (const entry of groupWorkflowTasks(latestRunPerTask(input.jobs ?? []))) {
    if (entry.kind === "task") {
      const { job } = entry
      out.push(
        item({
          id: `task:${job.threadId || job.id}`,
          status: taskWorkStatus(job),
          title: codeTaskTitle(job, ""),
          where: "cloud",
          repo: codeTaskRepoRef(job, input.projects),
          at: codeTaskActivityAt(job),
          source: { kind: "task", job },
        })
      )
      continue
    }
    const newest = entry.tasks[0]
    out.push(
      item({
        id: `workflow:${entry.key}`,
        status: workflowStatus(entry.tasks),
        title: entry.name || codeTaskTitle(newest, ""),
        where: "cloud",
        repo: codeTaskRepoRef(newest, input.projects),
        at: codeTaskActivityAt(newest),
        source: {
          kind: "workflow",
          name: entry.name,
          recipeId: entry.recipeId,
          tasks: entry.tasks,
        },
      })
    )
  }

  // One row per pull request, however many of the lists name it. The
  // conversation knows its thread, and a review request decides the state.
  const review = new Set((input.reviewRequested ?? []).map(prKey))
  const prs = [
    ...(input.conversations ?? []),
    ...(input.reviewRequested ?? []),
    ...(input.authored ?? []),
  ]
  // A conversation may not know when its pull request last changed.
  const newest = new Map<string, number>()
  for (const pr of prs) {
    const id = prKey(pr)
    newest.set(id, Math.max(newest.get(id) ?? 0, time(pr.updatedAt)))
  }
  const seen = new Set<string>()
  for (const pr of prs) {
    const id = prKey(pr)
    if (seen.has(id)) continue
    seen.add(id)
    const done = pr.state === "merged" || pr.state === "closed"
    out.push(
      item({
        id,
        status: done
          ? pr.state === "merged"
            ? "merged"
            : "closed"
          : review.has(id)
            ? "review"
            : pr.draft
              ? "draft"
              : "open",
        title: pr.title,
        where: "cloud",
        repo: repoFor(pr.repository),
        at: newest.get(id) ?? 0,
        source: { kind: "pr", pr },
      })
    )
  }

  for (const row of input.sessions ?? []) {
    out.push(
      item({
        id: `session:${row.threadId}`,
        status: row.online ? "live" : "offline",
        title: row.title,
        where: "computer",
        repo: repoRefFromUrl(""),
        at: time(row.updatedAt ?? row.createdAt),
        source: { kind: "session", row },
      })
    )
  }

  for (const router of input.routers ?? []) {
    out.push(
      item({
        id: `router:${router.id}`,
        status: "unread",
        title: router.name,
        where: "cloud",
        repo: repoRefFromUrl(""),
        at: time(router.lastActivityAt),
        source: { kind: "router", router },
      })
    )
  }
  return out
}

export interface WorkFilter {
  query: string
  where: WorkWhere | "all"
  /** A project or repository key, or "" for all of them. */
  project: string
  kind: WorkKind | "all"
}

export const EMPTY_WORK_FILTER: WorkFilter = {
  query: "",
  where: "all",
  project: "",
  kind: "all",
}

export const isWorkFiltered = (filter: WorkFilter): boolean =>
  filter.query.trim() !== "" ||
  filter.where !== "all" ||
  filter.project !== "" ||
  filter.kind !== "all"

function searchText(item: WorkItem): string {
  const { source } = item
  const extra =
    source.kind === "task"
      ? [
          source.job.prompt,
          source.job.harness,
          ...(source.job.repoUrls ?? []),
          source.job.repoUrl,
        ]
      : source.kind === "workflow"
        ? source.tasks.flatMap((job) => [codeTaskTitle(job, ""), job.prompt])
        : source.kind === "pr"
          ? [
              source.pr.repository,
              `#${source.pr.number}`,
              source.pr.author?.login,
              ...(source.pr.labels ?? []).map((label) => label.name),
            ]
          : source.kind === "session"
            ? [source.row.host, source.row.harness]
            : [source.router.id]
  return [item.title, item.repo.fullName, ...extra]
    .filter(Boolean)
    .join("\n")
    .toLowerCase()
}

/** `statusText` lets a search such as "failed" match what the row says. */
export function filterWork(
  items: readonly WorkItem[],
  filter: WorkFilter,
  statusText: (status: WorkStatus) => string = (status) => status
): WorkItem[] {
  const query = filter.query.trim().toLowerCase()
  return items.filter(
    (item) =>
      (filter.where === "all" || item.where === filter.where) &&
      (filter.kind === "all" || item.source.kind === filter.kind) &&
      (!filter.project || item.repo.key === filter.project) &&
      (!query ||
        searchText(item).includes(query) ||
        statusText(item.status).toLowerCase().includes(query))
  )
}

/** Newest activity first; the id breaks ties so the order never flickers. */
const byRecent = (left: WorkItem, right: WorkItem) =>
  right.at - left.at || left.id.localeCompare(right.id)

/** Rows the person never placed come first, newest on top. */
export function sortWork(
  items: readonly WorkItem[],
  sort: CodeListSort,
  order: readonly string[] = []
): WorkItem[] {
  if (sort !== "manual") return [...items].sort(byRecent)
  const index = new Map(order.map((id, position) => [id, position]))
  return [...items].sort(
    (left, right) =>
      (index.get(left.id) ?? -1) - (index.get(right.id) ?? -1) ||
      byRecent(left, right)
  )
}

/** Pinned rows in pin order, then everything else in the order given. */
export function splitPinned(
  items: readonly WorkItem[],
  pinned: readonly string[]
): { pinned: WorkItem[]; rest: WorkItem[] } {
  const byId = new Map(items.map((item) => [item.id, item]))
  const set = new Set(pinned)
  return {
    pinned: pinned.flatMap((id) => byId.get(id) ?? []),
    rest: items.filter((item) => !set.has(item.id)),
  }
}

/** Move `id` to where `target` sits; the rows in between shift over. */
export function moveWorkItem(
  ids: readonly string[],
  id: string,
  target: string
): string[] {
  const from = ids.indexOf(id)
  const to = ids.indexOf(target)
  if (from < 0 || to < 0 || from === to) return [...ids]
  const next = ids.filter((entry) => entry !== id)
  next.splice(to, 0, id)
  return next
}

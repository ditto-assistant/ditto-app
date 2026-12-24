import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"

/**
 * Subagents of one chat (FB-143): the agent jobs the chat started, and the
 * jobs those jobs started in turn, as a tree the Chat details panel draws.
 *
 * A chat starts a job with its own thread id as the job's `agentId` (chat's
 * execute_agent_job tool), Ditto Code tasks record the chat agent's id, and
 * personal Main (no thread) records "main". A job started by another job
 * carries `parentJobId`. When the chat is itself a job's thread, its
 * subagents are that job's children.
 */

export interface SubagentNode {
  job: AgentJob
  children: SubagentNode[]
}

const ACTIVE_STATUSES: ReadonlySet<AgentJobStatus> = new Set([
  "awaiting_approval",
  "pending",
  "running",
])

/** Nesting deeper than this is drawn flat; also bounds a parent cycle. */
const MAX_DEPTH = 4

export function isActiveSubagent(job: Pick<AgentJob, "status">): boolean {
  return ACTIVE_STATUSES.has(job.status)
}

/** Running and pending jobs can be stopped; an approval card is answered instead. */
export function canStopSubagent(job: Pick<AgentJob, "status">): boolean {
  return job.status === "running" || job.status === "pending"
}

const createdMs = (job: AgentJob) => {
  const ms = Date.parse(job.createdAt)
  return Number.isFinite(ms) ? ms : 0
}

/** Active first, then newest first. */
export function compareSubagents(a: AgentJob, b: AgentJob): number {
  const active = Number(isActiveSubagent(b)) - Number(isActiveSubagent(a))
  return active || createdMs(b) - createdMs(a) || a.id.localeCompare(b.id)
}

export interface ThreadSubagentScope {
  /** The open chat's id; null or "main" is personal Main. */
  threadId: string | null | undefined
  /** The chat's agent, when the sessions list knows it. */
  agentId?: string | null
}

function startedByThread(job: AgentJob, scope: ThreadSubagentScope): boolean {
  const owner = (job.agentId ?? "").trim() || "main"
  const threadId = scope.threadId?.trim() || "main"
  if (owner === threadId) return true
  return !!scope.agentId && scope.agentId !== "main" && owner === scope.agentId
}

/**
 * The chat's subagents as a tree. `limitFinished` caps how many finished
 * top-level subagents are kept (active ones are always kept).
 */
export function threadSubagentTree(
  jobs: readonly AgentJob[],
  scope: ThreadSubagentScope,
  options: { limitFinished?: number } = {}
): SubagentNode[] {
  const threadId = scope.threadId?.trim() || "main"
  const byId = new Map(jobs.map((job) => [job.id, job]))
  const childrenOf = new Map<string, AgentJob[]>()
  for (const job of jobs) {
    const parent = job.parentJobId?.trim()
    if (!parent || parent === job.id || !byId.has(parent)) continue
    const list = childrenOf.get(parent)
    if (list) list.push(job)
    else childrenOf.set(parent, [job])
  }

  // The chat is a job's own thread: its subagents are that job's children.
  const selfJob =
    threadId !== "main"
      ? jobs.find((job) => (job.threadId ?? "") === threadId)
      : undefined

  let roots: AgentJob[]
  if (selfJob) {
    roots = childrenOf.get(selfJob.id) ?? []
  } else {
    const started = new Set(
      jobs
        .filter((job) => startedByThread(job, scope))
        .filter((job) => (job.threadId ?? "") !== threadId)
        .map((job) => job.id)
    )
    // A job whose parent is also listed is drawn under that parent.
    roots = jobs.filter((job) => {
      if (!started.has(job.id)) return false
      const parent = job.parentJobId?.trim()
      return !parent || !started.has(parent)
    })
  }

  const seen = new Set<string>(selfJob ? [selfJob.id] : [])
  const build = (job: AgentJob, depth: number): SubagentNode => {
    seen.add(job.id)
    const children =
      depth >= MAX_DEPTH
        ? []
        : (childrenOf.get(job.id) ?? [])
            .filter((child) => !seen.has(child.id))
            .sort(compareSubagents)
            .map((child) => build(child, depth + 1))
    return { job, children }
  }

  const sorted = [...roots].sort(compareSubagents)
  const limit = options.limitFinished ?? Number.POSITIVE_INFINITY
  let finished = 0
  const kept = sorted.filter((job) => {
    if (isActiveSubagent(job)) return true
    finished += 1
    return finished <= limit
  })
  return kept.filter((job) => !seen.has(job.id)).map((job) => build(job, 1))
}

/** Count of active jobs anywhere in the tree. */
export function activeSubagentCount(nodes: readonly SubagentNode[]): number {
  let count = 0
  for (const node of nodes) {
    if (isActiveSubagent(node.job)) count += 1
    count += activeSubagentCount(node.children)
  }
  return count
}

/** One line naming the job: its generated title, else its prompt's first line. */
export function subagentLabel(job: Pick<AgentJob, "title" | "prompt">): string {
  const title = job.title?.trim()
  if (title) return title
  const line = job.prompt.trim().split("\n", 1)[0]?.trim() ?? ""
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

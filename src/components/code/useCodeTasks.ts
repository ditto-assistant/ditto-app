import { type Accessor, createMemo } from "solid-js"
import type { AgentJob } from "@/api/agentJobs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAgentJobDetail, useAgentJobsList } from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { isCodeTask } from "./codeTasks"

const EMPTY: readonly AgentJob[] = []

export interface CodeTaskList {
  /** Code tasks in the active graph. Never suspends; `[]` until known. */
  jobs: Accessor<readonly AgentJob[]>
  /** No answer yet for this scope. */
  isLoading: Accessor<boolean>
  /** The list failed and there is nothing to show. */
  isError: Accessor<boolean>
  refetch: () => void
}

/**
 * The code tasks list, safe to read from the rail's context panel and from
 * the page. The panel lives under the sidebar's boundary and the page under
 * its surface boundary; neither may be registered with the jobs resource, so
 * `.data` is read untracked and the last answer for the same scope is kept
 * through a reset or re-key rather than blanking the list.
 */
export function useCodeTaskList(): CodeTaskList {
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const query = useAgentJobsList()
  const scopeKey = () => `${user()?.uid ?? ""}\u0000${graph().kgID}`
  let latched: { key: string; jobs: readonly AgentJob[] } | null = null
  const jobs = createMemo<readonly AgentJob[]>(() => {
    const key = scopeKey()
    if (query.status !== "success") {
      return latched?.key === key ? latched.jobs : EMPTY
    }
    const data = untrackedQueryData(query)
    const next = (data?.jobs ?? EMPTY).filter(isCodeTask)
    latched = { key, jobs: next }
    return next
  })
  return {
    jobs,
    isLoading: () =>
      query.status === "pending" &&
      !(latched && latched.key === scopeKey()) &&
      jobs().length === 0,
    isError: () => query.status === "error" && jobs().length === 0,
    refetch: () => void query.refetch(),
  }
}

/**
 * One task, fresher than the list (the detail query polls while it runs).
 * Falls back to the list row so opening a task never waits on a request.
 */
export function useCodeTask(
  jobId: Accessor<string | undefined>,
  listed: Accessor<readonly AgentJob[]>
): Accessor<AgentJob | undefined> {
  const detail = useAgentJobDetail(jobId)
  return createMemo(() => {
    const id = jobId()
    if (!id) return undefined
    if (detail.status === "success") {
      const fresh = untrackedQueryData(detail)
      if (fresh?.id === id) return fresh
    }
    return listed().find((job) => job.id === id)
  })
}

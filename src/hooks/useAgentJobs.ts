import { useInfiniteQuery } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal, on } from "solid-js"
import {
  type AgentJobArtifactsResponse,
  AgentJobArtifactsResponseSchema,
  type AgentJobEvent,
  AgentJobEventsResponseSchema,
  AgentJobListResponseSchema,
  AgentJobSchema,
  AgentJobScopeSchema,
  type AgentJobStatus,
  approveAgentJob,
  cancelAgentJob,
  deleteAgentJob,
  getAgentJobArtifacts,
} from "@/api/agentJobs"
import { chatSocketConnected } from "@/api/chatSocket"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { queryClient } from "@/lib/queryClient"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** List agent jobs for the authenticated user, with optional status filter. */
export function useAgentJobsList(status?: () => AgentJobStatus | undefined) {
  // The active graph ("" = main). Scopes the list to the active workspace and,
  // for a subscribed/shared graph, surfaces the OWNER's runs (read-only).
  //
  // Approval-gate invariant (#1705/#1706/#1707): the backend surfaces the
  // caller's own `awaiting_approval` jobs REGARDLESS of this ?kg scope, so a
  // pending approval created under a different graph than the active one still
  // renders in the Agent Tasks panel. Keep `activeKgID()` in the query key so a
  // graph switch re-fetches (and re-picks the owner's runs on a shared graph),
  // but never rely on it to gate whether approval cards appear.
  const activeKgID = useActiveGraphKgID()
  const query = useDittoQuery({
    queryKey: () => ["agent-jobs", status?.() ?? "all", activeKgID()],
    url: (userId) => {
      const params = new URLSearchParams()
      const s = status?.()
      if (s) params.set("status", s)
      params.set("limit", "50")
      if (activeKgID()) params.set("kg", activeKgID())
      const qs = params.toString()
      return `/api/v2/users/${userId}/agent/jobs${qs ? `?${qs}` : ""}`
    },
    schema: AgentJobListResponseSchema,
    // Poll as a FALLBACK. The realtime chat socket keeps the app live while it's
    // healthy, so back the cadence WAY off when connected (30s safety net) and
    // keep the tighter 15s poll only when the socket is degraded/unavailable.
    // `chatSocketConnected` defaults to false, so a disconnected session (or an
    // isolated test render) keeps the original 15s cadence — no regression.
    refetchInterval: () => (chatSocketConnected() ? 30_000 : 15_000),
    // Was 0: every mount refetched. The app shell can remount several consumers
    // of this list (sidebar badge in ChatFeed / DesktopLayout / MenuPanel) in a
    // burst, and staleTime:0 made each remount fire its own network refetch —
    // the amplified agent/jobs flood. A short staleTime lets those remounts
    // serve cache instead, while the poll above still keeps the list fresh.
    staleTime: 10_000,
  })
  return query
}

/** Get a single agent job by ID, polling until it reaches a terminal state. */
export function useAgentJobDetail(jobId: () => string | undefined) {
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    // Reactive key: jobId() flips from "" to the real id when an approval card
    // transitions decided → actionable, so the key must track it or two cards
    // would share the stale ["agent-job", ""] entry and bleed data.
    queryKey: () => ["agent-job", jobId() ?? "", activeKgID()],
    url: (userId) =>
      `/api/v2/users/${userId}/agent/jobs/${jobId()}${activeKgID() ? `?kg=${encodeURIComponent(activeKgID())}` : ""}`,
    schema: AgentJobSchema,
    enabled: () => !!jobId(),
    // Poll while the job can still change, then stop — a
    // completed/failed/cancelled job is immutable, so polling it forever (e.g.
    // one poller per stale approval card in an open chat) is wasted refetches.
    refetchInterval: (q) => {
      const status = q.state.data?.status
      const terminal =
        status === "completed" || status === "failed" || status === "cancelled"
      return terminal ? false : 5_000
    },
    staleTime: 0,
  })
}

/** Server-authoritative KG resolver for legacy proposal envelopes without kgID. */
export function useAgentJobScope(jobId: () => string | undefined) {
  return useDittoQuery({
    queryKey: () => ["agent-job-scope", jobId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/agent/jobs/${jobId()}/scope`,
    schema: AgentJobScopeSchema,
    enabled: () => !!jobId(),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/**
 * Fetch the artifacts + file manifest a run produced. Enabled by default; pass
 * an `enabled` accessor (e.g. only once the job has reached a terminal state) to
 * defer the fetch. Not polled — a run's output is settled once it's recorded.
 */
export function useAgentJobArtifacts(
  jobId: () => string | undefined,
  enabled?: () => boolean
) {
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    queryKey: () => ["agent-job-artifacts", jobId() ?? "", activeKgID()],
    url: (userId) =>
      `/api/v2/users/${userId}/agent/jobs/${jobId()}/artifacts${activeKgID() ? `?kg=${encodeURIComponent(activeKgID())}` : ""}`,
    schema: AgentJobArtifactsResponseSchema,
    enabled: () => !!jobId() && (enabled ? enabled() : true),
    staleTime: 30_000,
  })
}

/** Page params advancing the artifacts offset and the manifest offset together. */
interface JobArtifactsPageParam {
  offset: number
  manifestOffset: number
}
const JOB_ARTIFACTS_PAGE = 100
const JOB_MANIFEST_PAGE = 500

/**
 * Paginated variant of {@link useAgentJobArtifacts}: fetches the run's artifacts
 * and manifest in pages and accumulates them, so a run with 1000s of files loads
 * incrementally (via fetchNextPage) instead of one giant response. A page
 * advances whichever of artifacts/manifest still has rows; it stops when both
 * are exhausted.
 */
export function useAgentJobArtifactsInfinite(
  jobId: () => string | undefined,
  enabled?: () => boolean
) {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  return useInfiniteQuery<
    AgentJobArtifactsResponse,
    Error,
    { pages: AgentJobArtifactsResponse[]; pageParams: JobArtifactsPageParam[] },
    (string | undefined)[],
    JobArtifactsPageParam
  >(() => {
    const userId = user()?.uid
    const id = jobId()
    const kg = activeKgID()
    return {
      queryKey: ["agent-job-artifacts-infinite", id, userId, kg],
      queryFn: ({ pageParam }) =>
        getAgentJobArtifacts(
          userId as string,
          id as string,
          {
            limit: JOB_ARTIFACTS_PAGE,
            offset: pageParam.offset,
            manifestLimit: JOB_MANIFEST_PAGE,
            manifestOffset: pageParam.manifestOffset,
          },
          kg
        ),
      initialPageParam: { offset: 0, manifestOffset: 0 },
      getNextPageParam: (lastPage, allPages) => {
        const loadedArtifacts = allPages.reduce(
          (n, pg) => n + pg.artifacts.length,
          0
        )
        const loadedManifest = allPages.reduce(
          (n, pg) => n + pg.manifest.length,
          0
        )
        const moreArtifacts = loadedArtifacts < lastPage.total
        const moreManifest = loadedManifest < lastPage.manifestTotal
        // Stop if nothing left, or if the last page made no progress (guards
        // against an infinite loop on inconsistent totals).
        if (
          (!moreArtifacts && !moreManifest) ||
          (lastPage.artifacts.length === 0 && lastPage.manifest.length === 0)
        ) {
          return undefined
        }
        return { offset: loadedArtifacts, manifestOffset: loadedManifest }
      },
      enabled: !!userId && !!id && (enabled ? enabled() : true),
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    }
  })
}

/** Lightweight hook returning the count of running agent jobs (for sidebar badge). */
export function useRunningJobCount() {
  // Count running AND pending jobs: with background dispatch a freshly
  // approved/created job sits briefly in `pending` before flipping to
  // `running`, and the sidebar badge should reflect it immediately.
  const running = useAgentJobsList(() => "running" as AgentJobStatus)
  const pending = useAgentJobsList(() => "pending" as AgentJobStatus)
  const count = createMemo(() => {
    const r = running.isPending ? 0 : (running.data?.total ?? 0)
    const p = pending.isPending ? 0 : (pending.data?.total ?? 0)
    return r + p
  })
  const hasAnyJobs = createMemo(() => count() > 0)
  return {
    count,
    hasAnyJobs,
    isLoading: () => running.isPending || pending.isPending,
  }
}

/**
 * Fetch events for an agent job, polling while it runs. Incremental: each poll
 * sends the highest event id seen as `?since=`, so we fetch only NEW events and
 * append them. This keeps the payload small as the log grows and — crucially —
 * gets past the backend's per-request `LIMIT 100`: a fixed full-list fetch
 * (since=0) can never see events beyond the first 100, so a long job's later
 * events (including the final completion) would otherwise never appear.
 *
 * Returns an `events()` accessor (the accumulated, de-duplicated list) rather
 * than the raw query.
 */
export function useAgentJobEvents(
  jobId: () => string | undefined,
  isRunning: () => boolean
) {
  const [events, setEvents] = createSignal<AgentJobEvent[]>([])
  const [sinceId, setSinceId] = createSignal(0)

  // Reset the accumulator + cursor when the job actually changes, so one task's
  // events never bleed into another. jobId() reads props.job, which is a fresh
  // object on every 5s status poll — and Solid's `on` re-runs when its tracked
  // source changes, not when the value does. A plain `on(jobId, …)` therefore
  // fired on every poll and wiped the accumulator (resetting `since` to 0),
  // flashing the log back to the empty "startup" state every few seconds.
  // Memoizing the id (createMemo only notifies on a real value change) makes
  // this fire only on an actual job switch.
  const currentJobId = createMemo(() => jobId())
  createEffect(
    on(
      currentJobId,
      () => {
        setEvents([])
        setSinceId(0)
      },
      { defer: true }
    )
  )

  const query = useDittoQuery({
    queryKey: () => ["agent-job-events", jobId() ?? ""],
    url: (userId) => {
      const base = `/api/v2/users/${userId}/agent/jobs/${jobId()}/events`
      const s = sinceId()
      return s > 0 ? `${base}?since=${s}` : base
    },
    schema: AgentJobEventsResponseSchema,
    enabled: () => !!jobId(),
    refetchInterval: () => (isRunning() ? 3_000 : false),
    staleTime: 1_000,
  })

  // Append each new batch and advance the cursor. The backend caps a response
  // at 100 events, so a full page means more remain — pull the next page
  // immediately, which drains the backlog for long or already-finished jobs.
  createEffect(() => {
    const batch = query.data?.events
    if (!batch || batch.length === 0) return
    setEvents((prev) => {
      const seen = new Set(prev.map((e) => e.id))
      const fresh = batch.filter((e) => !seen.has(e.id))
      return fresh.length ? [...prev, ...fresh] : prev
    })
    const batchMax = batch.reduce((m, e) => (e.id > m ? e.id : m), 0)
    setSinceId((prev) => (batchMax > prev ? batchMax : prev))
    if (batch.length >= 100) {
      queryClient.invalidateQueries({
        queryKey: ["agent-job-events", jobId() ?? ""],
      })
    }
  })

  // When the job stops running, fetch once more: polling is gated on isRunning,
  // so it would otherwise stop one tick short of the terminal completion event.
  createEffect(
    on(isRunning, (running, prev) => {
      if (prev && !running && jobId()) {
        queryClient.invalidateQueries({
          queryKey: ["agent-job-events", jobId() ?? ""],
        })
      }
    })
  )

  return {
    events,
    isLoading: () => query.isLoading && events().length === 0,
  }
}

export function agentJobQueryMatchesScope(
  queryKey: readonly unknown[],
  userId: string,
  kgID: string
) {
  return (
    queryKey[0] === "agent-jobs" &&
    queryKey[2] === kgID &&
    queryKey[queryKey.length - 1] === userId
  )
}

export function invalidateAgentJobScope(
  userId: string,
  kgID: string,
  jobId?: string
) {
  queryClient.invalidateQueries({
    predicate: (query) => {
      const key = query.queryKey
      return agentJobQueryMatchesScope(key, userId, kgID)
    },
  })
  if (jobId) {
    queryClient.invalidateQueries({
      queryKey: ["agent-job", jobId, kgID, userId],
      exact: true,
    })
  }
}

/** Hook providing approve, delete and cancel actions for agent jobs. */
export function useAgentJobActions() {
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()

  const writableScope = () => {
    const graph = activeGraph()
    if (!graph.ready) throw new Error("Wait for the active workspace to load")
    return graph.kgID
  }

  const doApprove = async (jobId: string) => {
    const uid = user()?.uid
    if (!uid) return
    const kgID = writableScope()
    // Invalidate even on failure so the caller re-resolves to the real status
    // (e.g. the job is already running because another device approved it)
    // instead of leaving a stale Approve button.
    try {
      await approveAgentJob(uid, jobId)
    } finally {
      invalidateAgentJobScope(uid, kgID, jobId)
    }
  }

  const doDelete = async (jobId: string) => {
    const uid = user()?.uid
    if (!uid) return
    const kgID = writableScope()
    await deleteAgentJob(uid, jobId)
    invalidateAgentJobScope(uid, kgID, jobId)
  }

  const doCancel = async (jobId: string) => {
    const uid = user()?.uid
    if (!uid) return
    const kgID = writableScope()
    await cancelAgentJob(uid, jobId)
    invalidateAgentJobScope(uid, kgID, jobId)
  }

  return { approveJob: doApprove, deleteJob: doDelete, cancelJob: doCancel }
}

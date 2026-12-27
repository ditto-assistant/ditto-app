import { queryData } from "@/lib/queryData"
import { useInfiniteQuery } from "@tanstack/solid-query"
import { createEffect, createMemo } from "solid-js"
import {
  type AgentJobArtifactsResponse,
  AgentJobArtifactsResponseSchema,
  type AgentJobEvent,
  type AgentJobEventsResponse,
  type AgentJobListResponse,
  AgentJobListResponseSchema,
  AgentJobSchema,
  AgentJobScopeSchema,
  type AgentJobStatus,
  approveAgentJob,
  cancelAgentJob,
  deleteAgentJob,
  getAgentJobArtifacts,
  listAgentJobEvents,
} from "@/api/agentJobs"
import { chatSocketConnected } from "@/api/chatSocket"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { queryClient } from "@/lib/queryClient"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { isTerminalPollError } from "@/types/errors"

/**
 * List agent jobs for the authenticated user, with optional status filter.
 *
 * `enabled` holds the request back while nothing shows the result. `poll: false`
 * is for a caller that shows nothing until it is asked: it loads once, shares
 * the cache with the visible lists, and refetches when it needs a fresh answer.
 */
export function useAgentJobsList(
  status?: () => AgentJobStatus | undefined,
  options: { enabled?: () => boolean; poll?: boolean } = {}
) {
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
      const kg = activeKgID()
      if (kg) params.set("kg", kg)
      const qs = params.toString()
      return `/api/v2/users/${userId}/agent/jobs${qs ? `?${qs}` : ""}`
    },
    schema: AgentJobListResponseSchema,
    enabled: () => (options.enabled?.() ?? true) && activeKgID() !== undefined,
    // Poll as a FALLBACK. The realtime chat socket keeps the app live while it's
    // healthy, so back the cadence WAY off when connected (30s safety net) and
    // keep the tighter 15s poll only when the socket is degraded/unavailable.
    // `chatSocketConnected` defaults to false, so a disconnected session (or an
    // isolated test render) keeps the original 15s cadence — no regression.
    refetchInterval:
      options.poll === false
        ? false
        : () => (chatSocketConnected() ? 30_000 : 15_000),
    // Was 0: every mount refetched. The app shell can remount several consumers
    // of this list (sidebar badge in ChatFeed / DesktopLayout / MenuPanel) in a
    // burst, and staleTime:0 made each remount fire its own network refetch —
    // the amplified agent/jobs flood. A short staleTime lets those remounts
    // serve cache instead, while the poll above still keeps the list fresh.
    staleTime: 10_000,
  })
  return query
}

/** Get a single agent job by ID, polling until terminal unless disabled. */
export function useAgentJobDetail(
  jobId: () => string | undefined,
  options: { poll?: boolean } = {}
) {
  const poll = options.poll ?? true
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    // Reactive key: jobId() flips from "" to the real id when an approval card
    // transitions decided → actionable, so the key must track it or two cards
    // would share the stale ["agent-job", ""] entry and bleed data.
    queryKey: () => ["agent-job", jobId() ?? "", activeKgID()],
    url: (userId) =>
      `/api/v2/users/${userId}/agent/jobs/${jobId()}${activeKgID() ? `?kg=${encodeURIComponent(activeKgID()!)}` : ""}`,
    schema: AgentJobSchema,
    enabled: () => !!jobId() && activeKgID() !== undefined,
    // Poll while the job can still change, then stop — a
    // completed/failed/cancelled job is immutable. Chat approval cards pass
    // `poll: false` and receive live updates over WebSocket.
    refetchInterval: poll
      ? (q) => {
          if (isTerminalPollError(q.state.error)) return false
          const status = q.state.data?.status
          const terminal =
            status === "completed" ||
            status === "failed" ||
            status === "cancelled"
          return terminal ? false : 5_000
        }
      : false,
    staleTime: 0,
    refetchOnWindowFocus: (q) => {
      if (isTerminalPollError(q.state.error)) return false
      const status = q.state.data?.status
      return (
        status !== "completed" && status !== "failed" && status !== "cancelled"
      )
    },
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
  enabled?: () => boolean,
  kgIDOverride?: () => string | undefined
) {
  const activeKgID = useActiveGraphKgID()
  const resolvedKgID = () => kgIDOverride?.() ?? activeKgID()
  return useDittoQuery({
    queryKey: () => ["agent-job-artifacts", jobId() ?? "", resolvedKgID()],
    url: (userId) =>
      `/api/v2/users/${userId}/agent/jobs/${jobId()}/artifacts${resolvedKgID() ? `?kg=${encodeURIComponent(resolvedKgID()!)}` : ""}`,
    schema: AgentJobArtifactsResponseSchema,
    enabled: () =>
      resolvedKgID() !== undefined && !!jobId() && (enabled ? enabled() : true),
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

/**
 * Lightweight hook returning the count of running agent jobs (for a badge).
 * `enabled` is whether that badge can be on screen at all: the header mounts it
 * everywhere, but only some devices draw the count.
 */
export function useRunningJobCount(enabled: () => boolean = () => true) {
  // Count running AND pending jobs: with background dispatch a freshly
  // approved/created job sits briefly in `pending` before flipping to
  // `running`, and the sidebar badge should reflect it immediately.
  const running = useAgentJobsList(() => "running" as AgentJobStatus, {
    enabled,
  })
  const pending = useAgentJobsList(() => "pending" as AgentJobStatus, {
    enabled,
  })
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const cachedTotal = (status: AgentJobStatus, query: typeof running) => {
    // Query cache reads are deliberately used here instead of `query.data`.
    // These shell-level badges live above the route's local Suspense boundaries;
    // registering their resources with the app-root boundary would let a later
    // cache reset replace the entire layout. dataUpdatedAt keeps this cache
    // snapshot reactive through ordinary success-to-success refreshes.
    void query.dataUpdatedAt
    return queryClient.getQueryData<AgentJobListResponse>([
      "agent-jobs",
      status,
      activeKgID(),
      user()?.uid,
    ])?.total
  }
  const countSnapshot = createMemo<{ scope: string; count: number }>(
    (previous = { scope: "", count: 0 }) => {
      const scope = `${user()?.uid ?? ""}\0${activeKgID() ?? ""}`
      const r = cachedTotal("running", running)
      const p = cachedTotal("pending", pending)
      if (running.isPending || pending.isPending) {
        return previous.scope === scope ? previous : { scope, count: 0 }
      }
      return { scope, count: (r ?? 0) + (p ?? 0) }
    }
  )
  const count = () => countSnapshot().count
  const hasAnyJobs = createMemo(() => count() > 0)
  return {
    count,
    hasAnyJobs,
    isLoading: () => running.isPending || pending.isPending,
  }
}

/**
 * Fetch events for an agent job, polling while it runs. The first page is
 * reconciled authoritatively and full 100-row pages advance through `?since=`.
 * This gets past the backend's per-request `LIMIT 100` while keeping every page
 * in one persisted Solid Query value, so a reload cannot strand earlier pages.
 *
 * Returns an `events()` accessor (the accumulated, de-duplicated list) rather
 * than the raw query.
 */
export function useAgentJobEvents(
  jobId: () => string | undefined,
  jobKgID: () => string | undefined,
  isRunning: () => boolean
) {
  const { user } = useAuth()
  const query = useInfiniteQuery<
    AgentJobEventsResponse,
    Error,
    {
      pages: AgentJobEventsResponse[]
      pageParams: number[]
    },
    readonly (string | undefined)[],
    number
  >(() => {
    const userID = user()?.uid
    const id = jobId()
    const kgID = jobKgID()
    return {
      // One durable query owns the complete page history. Persisting separate
      // ordinary queries per cursor left the merge only in a component signal;
      // a full reload could rehydrate page-local slices and lose early DOCX
      // activity. InfiniteData persists the ordered pages as one atomic value.
      queryKey: agentJobEventsQueryKey(id, kgID ?? "", userID),
      queryFn: async ({ client, queryKey, pageParam }) =>
        (isRunning()
          ? settledEventsPage(client.getQueryData(queryKey), pageParam)
          : undefined) ??
        (await listAgentJobEvents(
          userID as string,
          id as string,
          pageParam,
          kgID
        )),
      initialPageParam: 0,
      getNextPageParam: (lastPage, _allPages, lastPageParam) => {
        if (lastPage.events.length < AGENT_JOB_EVENTS_PAGE_SIZE)
          return undefined
        const next = lastPage.events.reduce(
          (maxID, event) => Math.max(maxID, event.id),
          lastPageParam
        )
        return next > lastPageParam ? next : undefined
      },
      enabled: !!userID && !!id && kgID !== undefined,
      refetchInterval: (q) =>
        isRunning() && !isTerminalPollError(q.state.error) ? 3_000 : false,
      // A completed history is cheap and authoritative. Always reconcile it on
      // remount after persisted-cache restoration instead of trusting a partial
      // page set left by an interrupted live poll.
      refetchOnMount: "always",
      staleTime: 1_000,
    }
  })

  // Drain every full 100-row page, including for already-completed jobs. The
  // final short page remains part of the same persisted InfiniteData value and
  // grows on polling while the job is live.
  createEffect(
    () =>
      !!query.hasNextPage &&
      !query.isFetchingNextPage &&
      !query.isFetchNextPageError &&
      !isTerminalPollError(query.error),
    (hasNext) => {
      if (hasNext) {
        void query.fetchNextPage()
      }
    }
  )

  const events = createMemo(() => {
    if (query.isPending) return []
    const byID = new Map<number, AgentJobEvent>()
    for (const page of queryData(query)?.pages ?? []) {
      for (const event of page.events) byID.set(event.id, event)
    }
    return Array.from(byID.values()).sort((a, b) => a.id - b.id)
  })

  // When the job stops running, fetch once more: polling is gated on isRunning,
  // so it would otherwise stop one tick short of the terminal completion event.
  createEffect(isRunning, (running, prev) => {
    if (prev && !running && jobId()) {
      void query.refetch()
    }
  })

  return {
    events,
    isLoading: () => query.isLoading && events().length === 0,
  }
}

export function agentJobEventsQueryKey(
  jobId: string | undefined,
  kgID: string,
  userID?: string
) {
  return ["agent-job-events-infinite", jobId ?? "", kgID, userID] as const
}

const AGENT_JOB_EVENTS_PAGE_SIZE = 100

/**
 * The cached page at `since`, when a poll need not download it again. Refetching
 * an infinite query replays every page, but events are only ever appended, so
 * full pages stop changing. The last two pages are always refetched: the newest
 * may still grow, and an event can commit just after one with a higher id. The
 * refetch when the job stops replays the whole history.
 */
function settledEventsPage(
  data: { pages: AgentJobEventsResponse[]; pageParams: number[] } | undefined,
  since: number
): AgentJobEventsResponse | undefined {
  const index = data?.pageParams.indexOf(since) ?? -1
  if (!data || index < 0 || index >= data.pages.length - 2) return undefined
  const page = data.pages[index]
  return page.events.length === AGENT_JOB_EVENTS_PAGE_SIZE ? page : undefined
}

export function agentJobEventsURL(
  userId: string,
  jobId: string | undefined,
  sinceId: number,
  kgID: string
) {
  if (!jobId) throw new Error("jobId is required for agent job events")

  const params = new URLSearchParams()
  if (sinceId > 0) params.set("since", String(sinceId))
  if (kgID) params.set("kg", kgID)
  const query = params.toString()
  const base = `/api/v2/users/${userId}/agent/jobs/${jobId}/events`
  return query ? `${base}?${query}` : base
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

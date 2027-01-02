import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { type z } from "zod"
import { toast } from "@/lib/toast"
import {
  applyAutomationAction,
  type Automation,
  type AutomationEventTrigger,
  AutomationEventTriggersResponseSchema,
  type AutomationListResponseSchema,
  type AutomationRun,
  AutomationRunDetailSchema,
  AutomationRunsResponseSchema,
  AutomationSchema,
  AutomationToolsResponseSchema,
  type AutomationWriteSpec,
  createAutomation,
  createAutomationEventTrigger,
  type CreateAutomationEventTriggerRequest,
  deleteAutomation,
  deleteAutomationEventTrigger,
  EventTriggerDeliveriesResponseSchema,
  getAutomationByKey,
  listAutomations,
  pauseAutomation,
  type ProposedAction,
  rejectAutomationAction,
  resumeAutomation,
  runAutomationNow,
  testAutomationEventTrigger,
  type TestEventTriggerResponse,
  updateAutomation,
} from "@/api/automations"
import { formatCron } from "@/components/automations/cronFormat"
import {
  formatPasskeyError,
  isPasskeyGuidanceError,
  resolveApprovalWithPasskeyRetry,
} from "@/api/passkeys"
import { track } from "@/lib/analytics"
import { notifyError } from "@/lib/errors"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { onceShown } from "@/lib/onceShown"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { retryUnlessGone } from "@/lib/retryUnlessGone"
import { hasErrorStatus, isTerminalPollError } from "@/types/errors"

const RUNNING_RUN_STATUSES = new Set([
  "pending",
  "running",
  "awaiting_approval",
])

/** unwrap throws the Result error so mutations surface it via onError. */
function unwrap<T>(r: { ok?: T; err?: Error }): T {
  if (r.err) throw r.err
  return r.ok as T
}

/**
 * List automations for the active workspace. Main uses the historical endpoint
 * without a `?kg=` parameter; a non-main workspace is scoped to its resolved
 * kg_id across all creators (read-gated server-side). An unresolved non-main
 * alias must never fall back to the main endpoint, so the query stays disabled
 * behind a distinct pending key until resolution completes. Mutations
 * invalidate the ["automations"] prefix, covering every workspace variant.
 * `enabled` holds the request back for a caller that only needs the list some
 * of the time (⌘K search, while a term is typed); the cache entry is the same.
 * `poll` says whether the list as last fetched can still change what the caller
 * shows; a caller that says no revalidates on mount, focus and mutation only.
 * A caller that knows when the list will change returns the ms until then.
 */
export function useAutomationsList(
  opts: {
    enabled?: () => boolean
    poll?: (
      list: z.infer<typeof AutomationListResponseSchema> | undefined
    ) => boolean | number
  } = {}
) {
  const activeGraph = useActiveGraphState()
  const { user } = useAuth()
  return useQuery(() => {
    // Capture one reactive snapshot for both the cache key and request. Reading
    // activeGraph again inside queryFn would let an alias switch during auth
    // token resolution cache workspace B's rows under workspace A's key.
    const graph = activeGraph()
    const userId = user()?.uid
    const kgID = graph.kgID
    const scopeKey = graph.ready ? kgID : `pending:${graph.alias}`
    return {
      queryKey: ["automations", scopeKey, userId],
      queryFn: async () =>
        unwrap(await listAutomations(userId as string, kgID)),
      enabled: graph.ready && !!userId && (opts.enabled?.() ?? true),
      // Serve cached data instantly on (re)navigation; refresh in the background.
      staleTime: 15_000,
      refetchInterval: (q) => {
        if (isTerminalPollError(q.state.error)) return false
        const poll = opts.poll?.(q.state.data) ?? true
        return poll === true ? 30_000 : poll
      },
      refetchOnWindowFocus: !!opts.poll,
    }
  })
}

/**
 * The personal main scope's automations, whatever workspace is active. Recipes
 * are actor-global, so a recipe's linked schedule lives here; the workspace
 * list above would miss it inside a company graph. In the main workspace this
 * is the same request as that list, so it shares the list's cache entry and
 * leaves polling to it.
 */
export function useMainAutomationsList() {
  const activeGraph = useActiveGraphState()
  const { user } = useAuth()
  return useQuery(() => {
    const graph = activeGraph()
    const userId = user()?.uid
    const inMain = graph.ready && graph.kgID === ""
    return {
      queryKey: ["automations", inMain ? "" : "main", userId],
      queryFn: async () => unwrap(await listAutomations(userId as string)),
      enabled: !!userId,
      staleTime: 15_000,
      refetchInterval: inMain
        ? false
        : (q) => (isTerminalPollError(q.state.error) ? false : 30_000),
      refetchOnWindowFocus: false,
    }
  })
}

/**
 * The full catalog of tools this user's automations can use — built-ins plus
 * their connected settings / Google / MCP tools — so the form can present every
 * tool as a checkbox instead of free-text. Cached aggressively (the catalog
 * changes only when the user connects/disconnects an integration).
 */
export function useAutomationTools(enabled: () => boolean = () => true) {
  return useDittoQuery({
    queryKey: ["automation-tools"],
    enabled,
    url: (userId) => `/api/v2/users/${userId}/automation-tools`,
    schema: AutomationToolsResponseSchema,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
}

/**
 * One automation by id, for a link to one the active list doesn't hold. Its key
 * sits under ["automations"], so every mutation that refreshes the lists
 * refreshes it too.
 */
export function useAutomation(automationId: () => string | undefined) {
  return useDittoQuery({
    queryKey: () => ["automations", "one", automationId() ?? ""],
    url: (userId) =>
      `/api/v2/users/${userId}/automations/${encodeURIComponent(automationId() ?? "")}`,
    schema: AutomationSchema,
    enabled: () => !!automationId(),
    retry: retryUnlessGone,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
}

/**
 * Run history for one automation, for the pages that list it. Polls while a run
 * is in flight, and slowly otherwise: its schedule starts runs by itself.
 */
export function useAutomationRuns(automationId: () => string | undefined) {
  return useDittoQuery({
    queryKey: () => ["automation-runs", automationId() ?? ""],
    url: (userId) =>
      `/api/v2/users/${userId}/automations/${automationId()}/runs`,
    schema: AutomationRunsResponseSchema,
    enabled: () => !!automationId(),
    refetchInterval: (q) => {
      const runs = q.state.data?.runs ?? []
      const active = runs.filter((r) => RUNNING_RUN_STATUSES.has(r.status))
      if (active.length === 0) return 30_000
      // A parked run (awaiting_approval) won't change on its own, so poll it
      // slowly; only truly active runs warrant the fast 4s cadence.
      return active.every((r) => r.status === "awaiting_approval")
        ? 15_000
        : 4_000
    },
  })
}

/** A single run with its events and parked actions. */
export function useAutomationRunDetail(runId: () => string | undefined) {
  return useDittoQuery({
    queryKey: () => ["automation-run", runId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/automation-runs/${runId()}`,
    schema: AutomationRunDetailSchema,
    enabled: () => !!runId(),
    retry: retryUnlessGone,
    refetchInterval: (q) => {
      const status = q.state.data?.run.status
      if (!status || !RUNNING_RUN_STATUSES.has(status)) return false
      // Parked runs await human action — poll slowly; active runs fast.
      return status === "awaiting_approval" ? 15_000 : 4_000
    },
  })
}

/**
 * Self-heal lookup for an in-chat automation approval card: resolve the
 * automation already created under `key` (the tool-call id stamped on Apply), or
 * null when it hasn't been applied yet. Enabled only when a key is present and
 * the card isn't already terminal, so an unapplied card fires exactly one lookup
 * on mount. Treat cached misses as immediately stale so returning to the chat
 * always verifies whether Apply succeeded since the previous lookup.
 */
export function useAutomationByKey(
  key: () => string | undefined,
  enabled?: () => boolean
) {
  const { user } = useAuth()
  return useQuery<Automation | null>(() => {
    const uid = user()?.uid
    const k = key()
    return {
      queryKey: ["automation-by-key", k ?? "", uid],
      queryFn: () => getAutomationByKey(uid as string, k as string),
      enabled: !!uid && !!k && (enabled ? enabled() : true),
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: false,
    }
  })
}

/**
 * `quietSuccess`: the caller shows the outcome itself (the workflow editor
 * opens the new workflow's page, which shows its schedule), so no toast.
 * `quietError`: likewise for a failure the caller reports in place.
 */
export function useCreateAutomation(
  opts: {
    quietSuccess?: boolean
    // The caller says the failure itself, in place ("The workflow was
    // created, but its schedule wasn't saved."), so no toast.
    quietError?: boolean
  } = {}
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<Automation, Error, AutomationWriteSpec>(() => ({
    mutationFn: async (spec) =>
      unwrap(await createAutomation(user()!.uid, spec)),
    onSuccess: (a, spec) => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      if (spec.idempotencyKey) {
        // Replace a cached pre-create null immediately. Without this, returning
        // to chat can resurrect Apply until the by-key query refetches.
        queryClient.setQueryData(
          ["automation-by-key", spec.idempotencyKey, user()!.uid],
          a
        )
      }
      track("automations", { action: "create" })
      if (opts.quietSuccess) return
      // Say WHICH schedule: a template can carry one ("every Monday") the
      // person never set themselves.
      const when =
        a.triggerType === "event"
          ? t(msg("Runs when an event arrives"))
          : a.triggerType === "once"
            ? a.runAt
              ? t(msg("Runs once at {{time}}"), {
                  time: new Date(a.runAt).toLocaleString(),
                })
              : ""
            : formatCron(a.cronExpr, a.timezone)
      toast.success(t(msg("Workflow scheduled")), {
        description: when || undefined,
      })
    },
    onError: (e) => {
      if (opts.quietError) return
      notifyError(e, t, {
        operation: t(msg("Couldn't schedule the workflow")),
        where: "Workflows › schedule",
      })
    },
  }))
}

/**
 * Shows a just-saved schedule in the lists while their refetch is on its way.
 * Only what a save writes: health and run counts come with the refetch.
 */
function showSavedAutomation(queryClient: QueryClient, saved: Automation) {
  const withSaved = (row: Automation): Automation =>
    row.id === saved.id
      ? {
          ...row,
          name: saved.name,
          description: saved.description,
          enabled: saved.enabled,
          status: saved.status,
          triggerType: saved.triggerType,
          cronExpr: saved.cronExpr,
          timezone: saved.timezone,
          runAt: saved.runAt,
          nextRunAt: saved.nextRunAt,
          maxRuns: saved.maxRuns,
          expiresAt: saved.expiresAt,
          updatedAt: saved.updatedAt,
        }
      : row
  // The lists and the single schedules share the ["automations"] prefix.
  queryClient.setQueriesData<{ automations: Automation[] } | Automation>(
    { queryKey: ["automations"] },
    (prev) => {
      if (!prev) return prev
      if (!("automations" in prev)) return withSaved(prev)
      return prev.automations.some((row) => row.id === saved.id)
        ? { ...prev, automations: prev.automations.map(withSaved) }
        : prev
    }
  )
}

export function useUpdateAutomation(
  opts: {
    // The caller says it saved.
    quietSuccess?: boolean
    // The caller shows the failure itself, with its reference and a retry.
    quietError?: boolean
  } = {}
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    Automation,
    Error,
    { id: string; spec: AutomationWriteSpec }
  >(() => ({
    mutationFn: async ({ id, spec }) =>
      unwrap(await updateAutomation(user()!.uid, id, spec)),
    onSuccess: (saved) => {
      showSavedAutomation(queryClient, saved)
      onceShown(() => {
        queryClient.invalidateQueries({ queryKey: ["automations"] })
        queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
        queryClient.invalidateQueries({ queryKey: ["automation-by-key"] })
      })
      track("automations", { action: "update" })
      if (!opts.quietSuccess) toast.success(t(msg("Schedule updated")))
    },
    onError: (e) => {
      if (opts.quietError) return
      notifyError(e, t, {
        operation: t(msg("Couldn't update the schedule")),
        where: "Workflows › schedule",
      })
    },
  }))
}

export function useDeleteAutomation(
  // The caller shows the failure itself, with its reference and a retry.
  opts: { quietError?: boolean } = {}
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<{ deleted: boolean }, Error, string>(() => ({
    mutationFn: async (id) => {
      const res = await deleteAutomation(user()!.uid, id)
      // Already removed somewhere else, which is what was asked for.
      return hasErrorStatus(res.err, 404) ? { deleted: true } : unwrap(res)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      queryClient.invalidateQueries({ queryKey: ["automation-by-key"] })
      track("automations", { action: "delete" })
      toast.success(t(msg("Schedule removed")))
    },
    onError: (e) => {
      if (opts.quietError) return
      notifyError(e, t, {
        operation: t(msg("Couldn't remove the schedule")),
        where: "Workflows › schedule",
      })
    },
  }))
}

export function useSetAutomationEnabled() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    Automation,
    Error,
    { id: string; enabled: boolean; idempotencyKey?: string }
  >(() => ({
    mutationFn: async ({ id, enabled }) =>
      unwrap(
        await (enabled
          ? resumeAutomation(user()!.uid, id)
          : pauseAutomation(user()!.uid, id))
      ),
    onSuccess: (a, vars) => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      queryClient.invalidateQueries({ queryKey: ["automation-by-key"] })
      if (vars.idempotencyKey) {
        queryClient.setQueryData(
          ["automation-by-key", vars.idempotencyKey, user()!.uid],
          a
        )
      }
      track("automations", { action: vars.enabled ? "resume" : "pause" })
      toast.success(
        vars.enabled
          ? t(msg("Workflow resumed"))
          : vars.idempotencyKey
            ? t(msg("Workflow cancelled"))
            : t(msg("Workflow paused"))
      )
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't update the schedule")),
        where: "Workflows › schedule",
      }),
  }))
}

/** Start a workflow now. Resolves to the new run so callers can open it. */
export function useRunAutomationNow() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<AutomationRun, Error, string>(() => ({
    mutationFn: async (id) => unwrap(await runAutomationNow(user()!.uid, id)),
    onSuccess: (_r, id) => {
      queryClient.invalidateQueries({ queryKey: ["automation-runs", id] })
      // Also refresh the list so lastRunStatus/nextRunAt/runCount/spent update.
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      track("automations", { action: "run_now" })
      toast.success(t(msg("Run started")))
    },
    onError: (e) => {
      // Deleted elsewhere: the list that still offers it is out of date.
      if (hasErrorStatus(e, 404))
        onceShown(() => {
          void queryClient.invalidateQueries({ queryKey: ["automations"] })
          void queryClient.invalidateQueries({ queryKey: ["recipes"] })
        })
      notifyError(e, t, {
        operation: t(msg("Couldn't start the run")),
        where: "Workflows › run now",
      })
    },
  }))
}

export function useResolveAutomationAction() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    ProposedAction,
    Error,
    { actionId: string; apply: boolean; runId?: string }
  >(() => ({
    mutationFn: async ({ actionId, apply }) => {
      if (!apply) {
        return unwrap(await rejectAutomationAction(user()!.uid, actionId))
      }
      return unwrap(
        await resolveApprovalWithPasskeyRetry(actionId, (passkeyProof) =>
          passkeyProof
            ? applyAutomationAction(user()!.uid, actionId, { passkeyProof })
            : applyAutomationAction(user()!.uid, actionId)
        )
      )
    },
    onSuccess: (action, vars) => {
      track("automations", {
        action: vars.apply ? "apply_action" : "reject_action",
      })
      // The tool ran and refused the call; the backend closed the action as
      // failed. Not a failed request, but not "applied" either.
      if (action.status === "failed") {
        toast.warning(
          t(msg("{{tool}} didn't go through"), { tool: action.toolName }),
          {
            description: t(
              msg("The app reported an error, so nothing was changed.")
            ),
          }
        )
        return
      }
      toast.success(
        vars.apply ? t(msg("Action applied")) : t(msg("Action rejected"))
      )
    },
    onError: (e, vars) => {
      if (vars.apply && isPasskeyGuidanceError(e)) {
        toast.error(formatPasskeyError(e, t).message)
        return
      }
      notifyError(e, t, {
        operation: vars.apply
          ? t(msg("Couldn't apply this action"))
          : t(msg("Couldn't reject this action")),
        where: "Automations › approval",
      })
    },
    // Refetch after an error too: a failed Apply can still have changed the
    // action, and a stale list kept the card inviting the same click.
    onSettled: (_r, _e, vars) => {
      if (vars.runId)
        queryClient.invalidateQueries({
          queryKey: ["automation-run", vars.runId],
        })
      // Refresh the list so pendingActionsCount reflects the resolution.
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
    },
  }))
}

/** List event/webhook triggers bound to an event-triggered automation. */
export function useAutomationEventTriggers(
  automationId: () => string | undefined,
  enabled?: () => boolean
) {
  return useDittoQuery({
    queryKey: () => ["automation-event-triggers", automationId() ?? ""],
    url: (userId) =>
      `/api/v2/users/${encodeURIComponent(userId)}/automations/${encodeURIComponent(automationId() ?? "")}/event-triggers`,
    schema: AutomationEventTriggersResponseSchema,
    enabled: () => !!automationId() && (enabled ? enabled() : true),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
}

/** Recent delivery receipts for one event trigger. */
export function useAutomationEventDeliveries(
  automationId: () => string | undefined,
  triggerId: () => string | undefined,
  enabled?: () => boolean
) {
  return useDittoQuery({
    queryKey: () => [
      "automation-event-deliveries",
      automationId() ?? "",
      triggerId() ?? "",
    ],
    url: (userId) =>
      `/api/v2/users/${encodeURIComponent(userId)}/automations/${encodeURIComponent(automationId() ?? "")}/event-triggers/${encodeURIComponent(triggerId() ?? "")}/deliveries?limit=20`,
    schema: EventTriggerDeliveriesResponseSchema,
    enabled: () =>
      !!automationId() && !!triggerId() && (enabled ? enabled() : true),
    staleTime: 5_000,
    refetchOnWindowFocus: false,
  })
}

export function useCreateAutomationEventTrigger(automationId: () => string) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    AutomationEventTrigger,
    Error,
    CreateAutomationEventTriggerRequest
  >(() => ({
    mutationFn: async (body) =>
      unwrap(
        await createAutomationEventTrigger(user()!.uid, automationId(), body)
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["automation-event-triggers", automationId()],
      })
      toast.success(t(msg("Event trigger created")))
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't create event trigger")),
        where: "Workflows › event triggers",
      }),
  }))
}

export function useDeleteAutomationEventTrigger(automationId: () => string) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<unknown, Error, string>(() => ({
    mutationFn: async (triggerId) =>
      unwrap(
        await deleteAutomationEventTrigger(
          user()!.uid,
          automationId(),
          triggerId
        )
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["automation-event-triggers", automationId()],
      })
      toast.success(t(msg("Event trigger revoked")))
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't revoke event trigger")),
        where: "Workflows › event triggers",
      }),
  }))
}

export function useTestAutomationEventTrigger(automationId: () => string) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    TestEventTriggerResponse,
    Error,
    { triggerId: string; payload?: Record<string, unknown> }
  >(() => ({
    mutationFn: async ({ triggerId, payload }) =>
      unwrap(
        await testAutomationEventTrigger(
          user()!.uid,
          automationId(),
          triggerId,
          payload
        )
      ),
    onSuccess: (res, vars) => {
      queryClient.invalidateQueries({
        queryKey: [
          "automation-event-deliveries",
          automationId(),
          vars.triggerId,
        ],
      })
      queryClient.invalidateQueries({
        queryKey: ["automation-runs", automationId()],
      })
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      toast.success(
        res.outcome === "skipped_overlap"
          ? t(msg("Test delivery recorded (skipped while a run is active)"))
          : t(msg("Test event admitted"))
      )
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't send test event")),
        where: "Workflows › event triggers",
      }),
  }))
}

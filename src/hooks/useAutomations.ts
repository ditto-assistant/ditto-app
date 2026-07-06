import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  applyAutomationAction,
  type Automation,
  AutomationListResponseSchema,
  AutomationRunDetailSchema,
  AutomationRunsResponseSchema,
  AutomationToolsResponseSchema,
  type AutomationWriteSpec,
  createAutomation,
  deleteAutomation,
  getAutomationByKey,
  pauseAutomation,
  rejectAutomationAction,
  resumeAutomation,
  runAutomationNow,
  updateAutomation,
} from "@/api/automations"
import { track } from "@/lib/analytics"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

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
 * List automations for the active workspace. On the main workspace ("") this is
 * all of the caller's own automations (every workspace), unchanged. On a
 * non-main workspace `?kg=` scopes the list to THAT workspace across all
 * creators — a company workspace shows every member's automations (read-gated
 * server-side). Mirrors the useAgentJobsList kg pattern; mutations invalidate
 * the ["automations"] prefix, which covers every workspace variant of this key.
 */
export function useAutomationsList() {
  // The active workspace ("" = main). Resolved kg_id, not the alias — a read
  // key re-keys when the alias resolves (see useActiveGraph.ts).
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    queryKey: () => ["automations", activeKgID()],
    url: (userId) => {
      const kg = activeKgID()
      const suffix = kg && kg !== "main" ? `?kg=${encodeURIComponent(kg)}` : ""
      return `/api/v2/users/${userId}/automations${suffix}`
    },
    schema: AutomationListResponseSchema,
    // Serve cached data instantly on (re)navigation; refresh in the background.
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: false,
  })
}

/**
 * The full catalog of tools this user's automations can use — built-ins plus
 * their connected settings / Google / MCP tools — so the form can present every
 * tool as a checkbox instead of free-text. Cached aggressively (the catalog
 * changes only when the user connects/disconnects an integration).
 */
export function useAutomationTools() {
  return useDittoQuery({
    queryKey: ["automation-tools"],
    url: (userId) => `/api/v2/users/${userId}/automation-tools`,
    schema: AutomationToolsResponseSchema,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
}

/** Run history for one automation, polling while a run is in flight. */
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
      if (active.length === 0) return false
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
 * on mount. Cached generously — this only needs to resolve once; no polling.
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
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    }
  })
}

export function useCreateAutomation() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<Automation, Error, AutomationWriteSpec>(() => ({
    mutationFn: async (spec) =>
      unwrap(await createAutomation(user()!.uid, spec)),
    onSuccess: (a) => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      track("automations", { action: "create", context: a.id })
      toast.success("Automation created")
    },
    onError: (e) => toast.error(e.message || "Failed to create automation"),
  }))
}

export function useUpdateAutomation() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<
    Automation,
    Error,
    { id: string; spec: AutomationWriteSpec }
  >(() => ({
    mutationFn: async ({ id, spec }) =>
      unwrap(await updateAutomation(user()!.uid, id, spec)),
    onSuccess: (_a, vars) => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      track("automations", { action: "update", context: vars.id })
      toast.success("Automation updated")
    },
    onError: (e) => toast.error(e.message || "Failed to update automation"),
  }))
}

export function useDeleteAutomation() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<{ deleted: boolean }, Error, string>(() => ({
    mutationFn: async (id) => unwrap(await deleteAutomation(user()!.uid, id)),
    onSuccess: (_r, id) => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      track("automations", { action: "delete", context: id })
      toast.success("Automation deleted")
    },
    onError: (e) => toast.error(e.message || "Failed to delete automation"),
  }))
}

export function useSetAutomationEnabled() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<Automation, Error, { id: string; enabled: boolean }>(
    () => ({
      mutationFn: async ({ id, enabled }) =>
        unwrap(
          await (enabled
            ? resumeAutomation(user()!.uid, id)
            : pauseAutomation(user()!.uid, id))
        ),
      onSuccess: (_a, vars) => {
        queryClient.invalidateQueries({ queryKey: ["automations"] })
        track("automations", {
          action: vars.enabled ? "resume" : "pause",
          context: vars.id,
        })
        toast.success(vars.enabled ? "Automation resumed" : "Automation paused")
      },
      onError: (e) => toast.error(e.message || "Failed to update automation"),
    })
  )
}

export function useRunAutomationNow() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, string>(() => ({
    mutationFn: async (id) => unwrap(await runAutomationNow(user()!.uid, id)),
    onSuccess: (_r, id) => {
      queryClient.invalidateQueries({ queryKey: ["automation-runs", id] })
      // Also refresh the list so lastRunStatus/nextRunAt/runCount/spent update.
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      track("automations", { action: "run_now", context: id })
      toast.success("Run started")
    },
    onError: (e) => toast.error(e.message || "Failed to start run"),
  }))
}

export function useResolveAutomationAction() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<
    unknown,
    Error,
    { actionId: string; apply: boolean; runId?: string }
  >(() => ({
    mutationFn: async ({ actionId, apply }) =>
      unwrap(
        await (apply
          ? applyAutomationAction(user()!.uid, actionId)
          : rejectAutomationAction(user()!.uid, actionId))
      ),
    onSuccess: (_r, vars) => {
      if (vars.runId)
        queryClient.invalidateQueries({
          queryKey: ["automation-run", vars.runId],
        })
      // Refresh the list so pendingActionsCount reflects the resolution.
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      track("automations", {
        action: vars.apply ? "apply_action" : "reject_action",
        context: vars.runId ?? "",
      })
      toast.success(vars.apply ? "Action applied" : "Action rejected")
    },
    onError: (e) => toast.error(e.message || "Failed to resolve action"),
  }))
}

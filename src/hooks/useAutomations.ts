import { useMutation, useQueryClient } from "@tanstack/solid-query"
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
  pauseAutomation,
  rejectAutomationAction,
  resumeAutomation,
  runAutomationNow,
  updateAutomation,
} from "@/api/automations"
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

/** List the authenticated user's automations. */
export function useAutomationsList() {
  return useDittoQuery({
    queryKey: ["automations"],
    url: (userId) => `/api/v2/users/${userId}/automations`,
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
      return runs.some((r) => RUNNING_RUN_STATUSES.has(r.status))
        ? 4_000
        : false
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
    refetchInterval: (q) =>
      q.state.data && RUNNING_RUN_STATUSES.has(q.state.data.run.status)
        ? 4_000
        : false,
  })
}

export function useCreateAutomation() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<Automation, Error, AutomationWriteSpec>(() => ({
    mutationFn: async (spec) =>
      unwrap(await createAutomation(user()!.uid, spec)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["automations"] })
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
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: ["automations"] }),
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
      toast.success(vars.apply ? "Action applied" : "Action rejected")
    },
    onError: (e) => toast.error(e.message || "Failed to resolve action"),
  }))
}

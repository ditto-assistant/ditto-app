import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import { createEffect, createMemo } from "solid-js"
import { type z } from "zod"
import { toast } from "@/lib/toast"
import {
  answerRecipeRun,
  applyRecipeAction,
  type ChatCardStatus,
  createRecipe,
  decideWorkflowAuthoring,
  deleteRecipe,
  getRecipeByKey,
  listPendingRecipeActions,
  listRecipes,
  pendingQuestion,
  type PendingRecipeAction,
  preauthorizeRecipeStep,
  type Recipe,
  type RecipeListResponseSchema,
  type RecipeProposedAction,
  type RecipeRun,
  RecipeRunSchema,
  RecipeRunsResponseSchema,
  RecipeSchema,
  type RecipeWriteSpec,
  rejectRecipeAction,
  runRecipeNow,
  setChatCardStatus,
  setRecipeArchived,
  updateRecipe,
  type WorkflowAuthoringDecisionRequest,
  WorkflowRunsResponseSchema,
  workflowRunsUrl,
  WorkflowStatusSchema,
  workflowStatusUrl,
} from "@/api/recipes"
import {
  AutomationToolsResponseSchema,
  deleteAutomation,
} from "@/api/automations"
import {
  formatPasskeyError,
  isPasskeyGuidanceError,
  resolveApprovalWithPasskeyRetry,
} from "@/api/passkeys"
import { track } from "@/lib/analytics"
import {
  isWorkflowAlreadyCreated,
  notifyError,
  workflowInvalidReason,
} from "@/lib/errors"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey } from "@/hooks/useUser"
import { clearRecipeDeleted, markRecipeDeleted } from "@/lib/deletedRecipes"
import {
  forgetDeletedWorkflow,
  isWorkflowGone,
  WORKFLOW_GONE,
} from "@/lib/goneWorkflow"
import {
  DittoHTTPError,
  hasErrorStatus,
  isTerminalPollError,
} from "@/types/errors"
import { msg, useT } from "@/i18n"
import { retryUnlessGone } from "@/lib/retryUnlessGone"
import { onceShown } from "@/lib/onceShown"
import { useDittoQuery } from "@/lib/useDittoQuery"

const RUNNING_RUN_STATUSES = new Set([
  "pending",
  "running",
  "awaiting_approval",
  "awaiting_child",
  "awaiting_input",
])

// A run waiting on the person won't change on its own: poll it slowly.
const WAITING_ON_PERSON = new Set(["awaiting_approval", "awaiting_input"])

/** unwrap throws the Result error so mutations surface it via onError. */
function unwrap<T>(r: { ok?: T; err?: Error }): T {
  if (r.err) throw r.err
  return r.ok as T
}

/**
 * List the authenticated user's recipes for the active space. Main uses the
 * endpoint without `?kg=`; a non-main space scopes to its resolved `kg_id`
 * (read-gated server-side). An unresolved non-main alias stays disabled behind
 * a pending key so it never falls back to personal main. `enabled` holds the
 * request back for a caller that only needs the list some of the time (the
 * composer's picker, while it is open); the cache entry is the same either way.
 * `poll` says whether the list as last fetched can still change what the caller
 * shows; a caller that says no revalidates on mount, focus and mutation only.
 */
export function useRecipesList(
  opts: {
    enabled?: () => boolean
    includeArchived?: () => boolean
    poll?: (
      list: z.infer<typeof RecipeListResponseSchema> | undefined
    ) => boolean
  } = {}
) {
  const activeGraph = useActiveGraphState()
  const { user } = useAuth()
  return useQuery(() => {
    const graph = activeGraph()
    const userId = user()?.uid
    const kgID = graph.kgID
    const scopeKey = graph.ready ? kgID : `pending:${graph.alias}`
    const includeArchived = opts.includeArchived?.() ?? false
    return {
      queryKey: includeArchived
        ? ["recipes", scopeKey, userId, "archived"]
        : ["recipes", scopeKey, userId],
      queryFn: async () =>
        unwrap(
          await (includeArchived
            ? listRecipes(userId as string, kgID, { includeArchived: true })
            : listRecipes(userId as string, kgID))
        ),
      enabled: graph.ready && !!userId && (opts.enabled?.() ?? true),
      staleTime: 15_000,
      refetchInterval: (q) =>
        isTerminalPollError(q.state.error) ||
        opts.poll?.(q.state.data) === false
          ? false
          : 30_000,
      refetchOnWindowFocus: !!opts.poll,
    }
  })
}

/**
 * The per-user tool catalog for recipe steps. Recipes reuse the automation
 * catalog + Code Mode endpoints, so this hits the same automation-tools route.
 */
export function useRecipeTools() {
  return useDittoQuery({
    queryKey: ["automation-tools"],
    url: (userId) => `/api/v2/users/${userId}/automation-tools`,
    schema: AutomationToolsResponseSchema,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
}

/**
 * Run history for one recipe, polling while a run is in flight. `watch` keeps a
 * slow poll going when none is, for a page that lists the runs: a schedule, a
 * chat or another device can start one that nothing here hears about.
 */
export function useRecipeRuns(
  recipeId: () => string | undefined,
  opts: { watch?: boolean } = {}
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: () => ["recipe-runs", recipeId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/recipes/${recipeId()}/runs`,
    schema: RecipeRunsResponseSchema,
    enabled: () => !!recipeId(),
    refetchInterval: (q) => {
      const runs = q.state.data?.runs ?? []
      const active = runs.filter((r) => RUNNING_RUN_STATUSES.has(r.status))
      if (active.length === 0) return opts.watch ? 30_000 : false
      return active.every((r) => WAITING_ON_PERSON.has(r.status))
        ? 15_000
        : 4_000
    },
  })
  // A run seen going and then ended has been charged: refresh the balance the
  // sidebar shows, which otherwise keeps the old number until it goes stale.
  let watchedRecipeId: string | undefined
  let going: string[] = []
  createEffect(
    () => ({
      current: recipeId(),
      success: query.isSuccess,
      updatedAt: query.dataUpdatedAt,
      running: (queryData(query)?.runs ?? [])
        .filter((r) => RUNNING_RUN_STATUSES.has(r.status))
        .map((r) => r.id),
    }),
    ({ current, success, running }) => {
      if (!success) return
      const ended =
        watchedRecipeId === current && going.some((id) => !running.includes(id))
      watchedRecipeId = current
      going = running
      if (ended)
        void queryClient.invalidateQueries({
          queryKey: userQueryKey(user()?.uid),
        })
    }
  )
  return query
}

/** A single recipe with its steps + edges + input schema (the detail view). */
export function useRecipe(recipeId: () => string | undefined) {
  return useDittoQuery({
    queryKey: () => ["recipe", recipeId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/recipes/${recipeId()}`,
    schema: RecipeSchema,
    enabled: () => !!recipeId(),
    retry: retryUnlessGone,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
}

/**
 * Every workflow run parked waiting on this user in the active space — the
 * approvals inbox.
 *
 * Scoped to the active space (matching useRecipesList and useAutomationsList),
 * so switching spaces shows only that space's parked approvals and stays
 * disabled behind a pending key until a non-main space alias resolves.
 */
export function usePendingRecipeActions() {
  const activeGraph = useActiveGraphState()
  const { user } = useAuth()
  const q = useQuery(() => {
    const graph = activeGraph()
    const userId = user()?.uid
    const kgID = graph.kgID
    const scopeKey = graph.ready ? kgID : `pending:${graph.alias}`
    return {
      queryKey: ["recipe-pending-actions", scopeKey, userId],
      queryFn: async () =>
        unwrap(await listPendingRecipeActions(userId as string, kgID)),
      enabled: graph.ready && !!userId,
      staleTime: 15_000,
      // Polled rather than pushed: an action can be parked by a scheduled run the
      // user is not watching, so the badge has to appear on its own.
      refetchInterval: (q) =>
        isTerminalPollError(q.state.error) ? false : 30_000,
      refetchOnWindowFocus: true,
      // No `fallback`: it would mask isError, making a failed fetch indistinguish-
      // able from "nothing to approve" — the worst possible lie for this surface.
    }
  })
  // Guarded HERE, not at the call site: a bare `() => queryData(q).actions` accessor
  // suspends wherever a consumer reads it, and this feeds an always-mounted
  // badge — precisely the shape that blanked the app in #1845.
  const actions = (): PendingRecipeAction[] =>
    q.isPending ? [] : (queryData(q)?.actions ?? [])
  const count = createMemo(() => actions().length)
  return { query: q, actions, count }
}

/** A single run with its step runs and parked actions. */
export function useRecipeRunDetail(runId: () => string | undefined) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: () => ["recipe-run", runId() ?? ""],
    url: (userId) => `/api/v2/users/${userId}/recipe-runs/${runId()}`,
    schema: RecipeRunSchema,
    enabled: () => !!runId(),
    retry: retryUnlessGone,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      if (!status || !RUNNING_RUN_STATUSES.has(status)) return false
      if (WAITING_ON_PERSON.has(status)) return 15_000
      // Many runs take a few seconds: show those ending as they end.
      const age = Date.now() - Date.parse(q.state.data?.createdAt ?? "")
      return age < 30_000 ? 1_000 : 4_000
    },
  })
  // A run watched to its end changes what the workflows list says about its
  // last run (Running → Completed, or "found nothing"): refresh the list
  // then, rather than leaving the row on "Running" until it goes stale.
  // Kept per run: switching to another run that has already ended is not
  // this run ending.
  let watchedRunId: string | undefined
  let wasRunning = false
  let previousWait: string | undefined
  createEffect(
    () => ({
      current: runId(),
      success: query.isSuccess,
      updatedAt: query.dataUpdatedAt,
      status: queryData(query)?.status,
      recipeId: queryData(query)?.recipeId,
      waiting: pendingQuestion(queryData(query))?.stepRun.id,
    }),
    ({ current, success, status, recipeId, waiting }) => {
      if (!success) return
      if (watchedRunId === current && previousWait !== waiting)
        void queryClient.invalidateQueries({
          queryKey: ["notifications", "inbox"],
        })
      previousWait = waiting
      const running = !!status && RUNNING_RUN_STATUSES.has(status)
      if (watchedRunId !== current) {
        watchedRunId = current
        wasRunning = running
        return
      }
      if (wasRunning && !running) {
        void queryClient.invalidateQueries({ queryKey: ["recipes"] })
        // The workflow's page is usually next, and isn't up to ask for these.
        if (recipeId)
          for (const key of ["recipe-runs", "workflow-status"])
            void queryClient.invalidateQueries({
              queryKey: [key, recipeId],
              refetchType: "all",
            })
        // The run was charged by the time it ended: refresh the balance too.
        void queryClient.invalidateQueries({
          queryKey: userQueryKey(user()?.uid),
        })
      }
      wasRunning = running
    }
  )
  return query
}

/**
 * Self-heal lookup for an in-chat recipe approval card: resolve the recipe
 * already created under `key` (the tool-call id stamped on Apply), or null when
 * it hasn't been applied yet. Enabled only when a key is present and the card
 * isn't already terminal, so an unapplied card fires exactly one lookup on
 * mount. Cached generously — this only needs to resolve once; no polling.
 */
export function useRecipeByKey(
  key: () => string | undefined,
  enabled?: () => boolean,
  options?: { refreshOnOpen?: boolean }
) {
  const { user } = useAuth()
  return useQuery<Recipe | null>(() => {
    const uid = user()?.uid
    const k = key()
    return {
      queryKey: ["recipe-by-key", k ?? "", uid],
      queryFn: () => getRecipeByKey(uid as string, k as string),
      // An email can reopen in another tab before the original tab persists
      // the saved workflow. Revalidate even a recently cached 404 on open.
      refetchOnMount: options?.refreshOnOpen ? "always" : true,
      enabled: !!uid && !!k && (enabled ? enabled() : true),
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    }
  })
}

/**
 * Record the user's decision on an in-chat workflow card so it is written into
 * the stored chat history. Best-effort: the workflow itself is already saved,
 * so a failure here is logged, never surfaced as a failed Apply.
 */
export function useRecordChatCardDecision() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (
    toolCallId: string | undefined,
    body: ChatCardStatus,
    appendOnly = false
  ) => {
    const uid = user()?.uid
    if (!uid || !toolCallId) {
      if (appendOnly) throw new Error("Workflow decision unavailable")
      return
    }
    const res = await setChatCardStatus(
      uid,
      toolCallId,
      appendOnly ? { ...body, appendOnly: true } : body
    )
    if (res.err) {
      if (appendOnly) throw res.err
      console.warn("could not record workflow card decision", res.err)
    } else if (res.ok) {
      await queryClient.cancelQueries({
        queryKey: ["chat-card-status", uid, toolCallId],
        exact: true,
      })
      queryClient.setQueryData(["chat-card-status", uid, toolCallId], res.ok)
      if (appendOnly && res.ok.status !== body.status)
        throw new Error("Workflow decision changed")
    }
  }
}

/** Authoring Apply/Dismiss is one server transaction. Never infer completion
 * from a recipe-by-key cache or follow it with a separate status write. */
export function useDecideWorkflowAuthoring() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (
    operationId: string,
    body: WorkflowAuthoringDecisionRequest
  ) => {
    const uid = user()?.uid
    if (!uid) throw new Error("Workflow decision unavailable")
    const queryKey = [
      "chat-card-status",
      uid,
      `workflow-authoring:${operationId}`,
    ]
    const res = await decideWorkflowAuthoring(uid, operationId, body)
    // A GET started before this decision must not later replace its receipt.
    await queryClient.cancelQueries({ queryKey, exact: true })
    const decision = res.ok
    if (res.err || !decision) {
      // The response can be lost after the claim/commit. Read the ledger before
      // choosing another action; a retry resumes the same durable approval.
      await queryClient.invalidateQueries({ queryKey, exact: true })
      throw (
        res.err ??
        new DittoHTTPError(
          503,
          t(
            msg(
              "Could not confirm this workflow's status. Check it and try again."
            )
          ),
          { payload: { action: "retry", retryable: true } }
        )
      )
    }
    queryClient.setQueryData(queryKey, decision)
    if (decision.status === "applied") {
      if (decision.recipeId) clearRecipeDeleted(uid, decision.recipeId)
      void queryClient.invalidateQueries({ queryKey: ["recipes"] })
      void queryClient.invalidateQueries({ queryKey: ["automations"] })
      if (decision.recipeId)
        void queryClient.invalidateQueries({
          queryKey: ["recipe", decision.recipeId],
        })
    }
    return decision
  }
}

/**
 * For a caller that shows the outcome itself (the workflow editor):
 * `invalidInline` shows a `workflow_invalid` rejection next to its save
 * button, so it is not also raised as a toast; `quietSuccess` skips the
 * success toast, e.g. because a new workflow's page opens (a toast there would
 * sit over its title).
 */
export interface RecipeSaveOptions {
  invalidInline?: boolean
  quietSuccess?: boolean
  /** The caller shows every failure itself (with its reference and a retry). */
  quietError?: boolean
  /** The space to create in, when it isn't the one that is open. */
  kgId?: () => string | undefined
}

export function useCreateRecipe(opts: RecipeSaveOptions = {}) {
  const t = useT()
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  const queryClient = useQueryClient()
  return useMutation<Recipe, Error, RecipeWriteSpec>(() => ({
    mutationFn: async (spec) => {
      const graph = activeGraph()
      const chosen = opts.kgId?.()
      if (chosen === undefined && !spec.source?.sessionId && !graph.ready) {
        throw new Error(t(msg("This space is still loading. Try again.")))
      }
      const uid = user()!.uid
      const kgId = chosen ?? graph.kgID
      const created = unwrap(
        await createRecipe(uid, spec, kgId ? { kgId } : undefined)
      )
      clearRecipeDeleted(uid, created.id)
      return created
    },
    onSuccess: (r, spec) => {
      const uid = user()?.uid
      if (uid && (!r.userId || r.userId === uid)) {
        // Seed the single-recipe cache with the authoritative saved record so
        // mounted cards never wait on or misread a stale list refetch.
        queryClient.setQueryData(["recipe", r.id, uid], r)
      } else {
        queryClient.invalidateQueries({ queryKey: ["recipe", r.id] })
      }
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      if (spec.idempotencyKey && uid) {
        // Replace a cached pre-create null for this proposal. Without this, the
        // same card open on another surface keeps its Apply button until the
        // by-key query happens to refetch.
        queryClient.setQueryData(["recipe-by-key", spec.idempotencyKey, uid], r)
      }
      track("recipes", { action: "create" })
      if (!opts.quietSuccess) toast.success(t(msg("Workflow created")))
    },
    onError: (e) => {
      if (opts.quietError) return
      if (opts.invalidInline && workflowInvalidReason(e)) return
      notifyError(e, t, {
        operation: t(msg("Couldn't create the workflow")),
        where: "Workflows › create",
      })
    },
  }))
}

/**
 * Puts a just-saved workflow where its page and the list read it, so neither
 * shows the old name while the refetch that follows is on its way. A list row
 * takes only what a save writes: the list leaves out steps and edges, and its
 * run state is newer than the save's.
 */
function showSavedRecipe(queryClient: QueryClient, saved: Recipe) {
  queryClient.setQueriesData<Recipe>(
    { queryKey: ["recipe", saved.id] },
    (prev) => prev && saved
  )
  queryClient.setQueriesData<{ recipes: Recipe[] }>(
    { queryKey: ["recipes"] },
    (prev) =>
      prev?.recipes.some((row) => row.id === saved.id)
        ? {
            ...prev,
            recipes: prev.recipes.map((row) =>
              row.id === saved.id
                ? {
                    ...row,
                    name: saved.name,
                    description: saved.description,
                    status: saved.status,
                    enabled: saved.enabled,
                    inputSchema: saved.inputSchema,
                    updatedAt: saved.updatedAt,
                  }
                : row
            ),
          }
        : prev
  )
}

export function useUpdateRecipe(opts: RecipeSaveOptions = {}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<Recipe, Error, { id: string; spec: RecipeWriteSpec }>(
    () => ({
      mutationFn: async ({ id, spec }) =>
        unwrap(await updateRecipe(user()!.uid, id, spec)),
      onSuccess: (r, vars) => {
        showSavedRecipe(queryClient, r)
        onceShown(() => {
          queryClient.invalidateQueries({ queryKey: ["recipes"] })
          // The detail query is keyed ["recipe", id, userId], not a prefix of
          // ["recipes"], so invalidate it explicitly or the edit view stays stale.
          queryClient.invalidateQueries({ queryKey: ["recipe", vars.id] })
          queryClient.invalidateQueries({
            queryKey: ["workflow-status", vars.id],
          })
          queryClient.invalidateQueries({ queryKey: ["workflow-runs"] })
        })
        track("recipes", { action: "update" })
        if (!opts.quietSuccess) toast.success(t(msg("Workflow updated")))
      },
      onError: (e) => {
        if (opts.quietError) return
        if (opts.invalidInline && workflowInvalidReason(e)) return
        // The editor turns into the way to that workflow.
        if (opts.invalidInline && isWorkflowAlreadyCreated(e)) return
        notifyError(e, t, {
          operation: t(msg("Couldn't update the workflow")),
          where: "Workflows › update",
        })
      },
    })
  )
}

/** Let a step run approval-gated tools unattended (the workflow fix-it). */
export function usePreauthorizeRecipeStep() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<
    Recipe,
    Error,
    { recipeId: string; stepId: string; tools: string[] }
  >(() => ({
    mutationFn: async ({ recipeId, stepId, tools }) =>
      unwrap(
        await preauthorizeRecipeStep(user()!.uid, recipeId, stepId, tools)
      ),
    onSuccess: (_r, vars) => {
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      queryClient.invalidateQueries({ queryKey: ["recipe", vars.recipeId] })
      track("recipes", { action: "preauthorize_step" })
      toast.success(t(msg("Step can now run on its own")))
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't update the workflow")),
        where: "Workflows › preauthorize",
      }),
  }))
}

export function useDeleteRecipe() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<{ deleted: boolean }, Error, string>(() => ({
    mutationFn: async (id) => {
      const uid = user()!.uid
      const answer = await deleteRecipe(uid, id)
      // Already deleted somewhere else, which is what was asked for.
      const res = hasErrorStatus(answer.err, 404)
        ? { deleted: true }
        : unwrap(answer)
      // Record the authoritative deletion outside useMutation's post-yield
      // transition so mounted WorkflowCards flip to deleted immediately even
      // while the invalidated ["recipes"] refetch is still in flight.
      markRecipeDeleted(uid, id)
      return res
    },
    onSuccess: (_res, id) => {
      queryClient.removeQueries({ queryKey: ["recipe", id] })
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      // The server deletes the workflow's schedules with it.
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["automation-by-key"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-runs"] })
      track("recipes", { action: "delete" })
      toast.success(t(msg("Workflow deleted")))
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't delete the workflow")),
        where: "Workflows › delete",
      }),
  }))
}

/**
 * Delete a workflow that runs on a schedule. One backed by a recipe is deleted
 * through the recipe: the server removes its schedules in the same step.
 * Deleting only the schedule would leave the workflow in the list.
 */
export function useDeleteScheduledWorkflow() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<
    { deleted: boolean },
    Error,
    { automationId: string; recipeId?: string }
  >(() => ({
    mutationFn: async ({ automationId, recipeId }) => {
      const uid = user()!.uid
      if (recipeId) {
        const res = await deleteRecipe(uid, recipeId)
        if (!hasErrorStatus(res.err, 404)) {
          const deleted = unwrap(res)
          markRecipeDeleted(uid, recipeId)
          return deleted
        }
        // Its recipe is already gone: what may be left is the schedule.
        markRecipeDeleted(uid, recipeId)
      }
      const schedule = await deleteAutomation(uid, automationId)
      // Already deleted somewhere else, which is what was asked for.
      return hasErrorStatus(schedule.err, 404)
        ? { deleted: true }
        : unwrap(schedule)
    },
    onSuccess: (_res, { recipeId }) => {
      if (recipeId)
        queryClient.removeQueries({ queryKey: ["recipe", recipeId] })
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      queryClient.invalidateQueries({ queryKey: ["automation-by-key"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-runs"] })
      track("automations", { action: "delete" })
      toast.success(t(msg("Workflow deleted")))
    },
    onError: (e) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't delete the workflow")),
        where: "Workflows › delete",
      }),
  }))
}

/**
 * Handles a failed action on a workflow that was deleted elsewhere: everything
 * that shows the workflow is read again, and it says so. True when it did.
 * `quietGone` is for the workflow's own page, which says it in place.
 */
function useWorkflowGone(opts: { quietGone?: boolean }) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (error: Error, recipeId: string): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid || !(await isWorkflowGone(uid, recipeId, error))) return false
    forgetDeletedWorkflow(queryClient, uid, recipeId)
    if (!opts.quietGone) toast.error(t(WORKFLOW_GONE))
    return true
  }
}

export function useSetRecipeArchived(opts: { quietGone?: boolean } = {}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const workflowGone = useWorkflowGone(opts)
  return useMutation<Recipe, Error, { id: string; archived: boolean }>(() => ({
    mutationFn: async ({ id, archived }) =>
      unwrap(await setRecipeArchived(user()!.uid, id, archived)),
    onSuccess: (updated, vars) => {
      const uid = user()?.uid
      const archivedAt = updated.archivedAt ?? null
      if (uid && (!updated.userId || updated.userId === uid)) {
        queryClient.setQueryData<Recipe>(["recipe", vars.id, uid], (prev) =>
          prev
            ? {
                ...prev,
                ...updated,
                archivedAt,
                steps: updated.steps.length > 0 ? updated.steps : prev.steps,
                edges: updated.edges.length > 0 ? updated.edges : prev.edges,
              }
            : updated
        )
      }
      // A list with archived workflows that was read before this one was made
      // doesn't have it. The list beside it, for the same space, does.
      if (archivedAt)
        for (const [key, list] of queryClient.getQueriesData<{
          recipes: Recipe[]
        }>({ queryKey: ["recipes"] })) {
          const row = list?.recipes.find((item) => item.id === vars.id)
          if (!row || key[3] === "archived") continue
          queryClient.setQueryData<{ recipes: Recipe[] }>(
            [...key, "archived"],
            (prev) =>
              prev && !prev.recipes.some((item) => item.id === vars.id)
                ? { ...prev, recipes: [...prev.recipes, row] }
                : prev
          )
        }
      // `updatedAt` is left for the re-read: it would move the row.
      queryClient.setQueriesData<{ recipes: Recipe[] }>(
        { queryKey: ["recipes"] },
        (prev) =>
          prev?.recipes.some((row) => row.id === vars.id)
            ? {
                ...prev,
                recipes: prev.recipes.map((row) =>
                  row.id === vars.id
                    ? { ...row, archivedAt, enabled: updated.enabled }
                    : row
                ),
              }
            : prev
      )
      onceShown(() => {
        for (const queryKey of [
          ["recipe", vars.id],
          ["recipes"],
          ["automations"],
          ["workflow-status", vars.id],
          ["workflow-runs"],
          ["recipe-runs", vars.id],
          ["recipe-pending-actions"],
        ])
          void queryClient.invalidateQueries({ queryKey })
      })
      track("recipes", { action: vars.archived ? "archive" : "restore" })
      toast.success(
        vars.archived
          ? t(msg("Workflow archived"))
          : t(msg("Workflow restored"))
      )
    },
    onError: async (e, vars) => {
      if (await workflowGone(e, vars.id)) return
      notifyError(e, t, {
        operation: vars.archived
          ? t(msg("Couldn't archive the workflow"))
          : t(msg("Couldn't restore the workflow")),
        where: vars.archived ? "Workflows › archive" : "Workflows › restore",
      })
    },
  }))
}

/**
 * Start a workflow run. Resolves to the new run, so callers can open its live
 * view. `quiet` skips the success toast for surfaces that confirm the start
 * themselves (the in-chat run card shows its own "Open run" line).
 */
export function useRunRecipeNow(
  opts: { quiet?: boolean; quietGone?: boolean } = {}
) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const workflowGone = useWorkflowGone(opts)
  return useMutation<
    RecipeRun,
    Error,
    {
      id: string
      kgId: string
      inputs?: unknown
      toolCallId?: string
      savedCardToolCallId?: string
    }
  >(() => ({
    mutationFn: async ({ id, kgId, inputs, toolCallId, savedCardToolCallId }) =>
      unwrap(
        await runRecipeNow(user()!.uid, id, kgId, inputs, {
          toolCallId,
          savedCardToolCallId,
        })
      ),
    onSuccess: (run, vars) => {
      if (
        run.userId &&
        vars.savedCardToolCallId?.startsWith("workflow-authoring:")
      )
        void queryClient.invalidateQueries({
          queryKey: ["chat-card-status", run.userId, vars.savedCardToolCallId],
          exact: true,
        })
      queryClient.invalidateQueries({ queryKey: ["recipe-runs", vars.id] })
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status", vars.id] })
      queryClient.invalidateQueries({ queryKey: ["workflow-runs"] })
      track("recipes", { action: "run_now" })
      if (!opts.quiet) toast.success(t(msg("Run started")))
    },
    onError: async (e, vars) => {
      if (await workflowGone(e, vars.id)) return
      notifyError(e, t, {
        operation: t(msg("Couldn't start the run")),
        where: "Workflows › run now",
      })
    },
  }))
}

/** Answer the question a run is stopped on. */
export function useAnswerRecipeRun() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation<
    RecipeRun,
    Error,
    {
      runId: string
      recipeId: string
      stepRunId: string
      answers: Record<string, unknown>
    }
  >(() => ({
    mutationFn: async ({ runId, stepRunId, answers }) =>
      unwrap(await answerRecipeRun(user()!.uid, runId, stepRunId, answers)),
    onSuccess: () => {
      track("recipes", { action: "answer_question" })
    },
    onError: (e) => {
      notifyError(e, t, {
        operation: t(msg("Couldn't send your answer")),
        where: "Workflows › question",
      })
    },
    // Refetch after an error too: a refused answer usually means the run
    // moved on (answered in another tab, or cancelled).
    onSettled: (_r, _e, vars) => {
      queryClient.invalidateQueries({ queryKey: ["notifications", "inbox"] })
      queryClient.invalidateQueries({ queryKey: ["recipe-run", vars.runId] })
      queryClient.invalidateQueries({
        queryKey: ["recipe-runs", vars.recipeId],
      })
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
    },
  }))
}

export function useResolveRecipeAction() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const downgradedAlwaysActions = new WeakSet<RecipeProposedAction>()
  return useMutation<
    RecipeProposedAction,
    Error,
    { actionId: string; apply: boolean; runId?: string; always?: boolean }
  >(() => ({
    mutationFn: async ({ actionId, apply, always }) => {
      if (!apply) {
        return unwrap(await rejectRecipeAction(user()!.uid, actionId))
      }
      let downgradedAlways = false
      const resolved = unwrap(
        await resolveApprovalWithPasskeyRetry(
          actionId,
          (passkeyProof) =>
            passkeyProof
              ? applyRecipeAction(user()!.uid, actionId, {
                  always: false,
                  passkeyProof,
                })
              : applyRecipeAction(user()!.uid, actionId, { always }),
          () => {
            if (always) downgradedAlways = true
          }
        )
      )
      if (downgradedAlways) downgradedAlwaysActions.add(resolved)
      return resolved
    },
    onSuccess: (action, vars) => {
      const downgradedFromAlways = downgradedAlwaysActions.has(action)
      const wasAlways = Boolean(vars.always && !downgradedFromAlways)
      // Immediately reflect the resolved action(s) in the cached run and
      // approvals inbox so the UI transitions right away instead of showing
      // stale "Needs approval" cards while the background refetch runs.
      const resolvedRunId = vars.runId || action.recipeRunId
      if (resolvedRunId) {
        queryClient.setQueryData<RecipeRun>(
          ["recipe-run", resolvedRunId],
          (prev) => {
            if (!prev?.actions) return prev
            const matchesSibling = (a: RecipeProposedAction) =>
              wasAlways &&
              (action.status === "applied" || action.status === "failed") &&
              a.status === "pending" &&
              a.toolName === action.toolName &&
              a.stepRunId === action.stepRunId
            const nextActions = prev.actions.map((a) => {
              if (a.id === action.id) return { ...a, status: action.status }
              if (matchesSibling(a)) return { ...a, status: "applied" as const }
              return a
            })
            const stillPending = nextActions.some((a) => a.status === "pending")
            const nextStepRuns =
              !stillPending && prev.stepRuns
                ? prev.stepRuns.map((sr) =>
                    sr.id === action.stepRunId &&
                    sr.status === "awaiting_approval"
                      ? { ...sr, status: "running" as const }
                      : sr
                  )
                : prev.stepRuns
            return {
              ...prev,
              status:
                !stillPending && prev.status === "awaiting_approval"
                  ? ("running" as const)
                  : prev.status,
              actions: nextActions,
              stepRuns: nextStepRuns,
            }
          }
        )
      }
      queryClient.setQueriesData<RecipeProposedAction[]>(
        { queryKey: ["recipe-pending-actions"] },
        (prev) => {
          if (!Array.isArray(prev)) return prev
          return prev.filter((a) => {
            if (a.id === action.id) return false
            if (
              wasAlways &&
              (action.status === "applied" || action.status === "failed") &&
              a.toolName === action.toolName &&
              a.stepRunId === action.stepRunId
            ) {
              return false
            }
            return true
          })
        }
      )
      track("recipes", {
        action: vars.apply ? "apply_action" : "reject_action",
      })
      // The tool ran and refused the call (a file that no longer exists). The
      // backend closed the action and resumed the run with that error, so it
      // is not a failed request — but it is not "applied" either.
      if (action.status === "failed") {
        toast.warning(
          t(msg("{{tool}} didn't go through"), { tool: action.toolName }),
          {
            description: wasAlways
              ? t(
                  msg(
                    "The app reported an error, so nothing was changed. The workflow continued without it, and this step won't ask again."
                  )
                )
              : t(
                  msg(
                    "The app reported an error, so nothing was changed. The workflow continued without it."
                  )
                ),
          }
        )
        return
      }
      toast.success(
        !vars.apply
          ? t(msg("Action rejected"))
          : downgradedFromAlways
            ? t(
                msg(
                  "Approved once with passkey — purchases always require verification."
                )
              )
            : wasAlways
              ? t(msg("Approved. This step won't ask again"))
              : t(msg("Action applied"))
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
        where: "Workflows › approval",
      })
    },
    // Refetch after an error too. A failed Apply can still have changed the
    // action (closed it, or another tab resolved it), and keeping the cached
    // list meant the card stayed on screen inviting the same click.
    onSettled: (_r, _e, vars) => {
      if (vars.runId) {
        queryClient.invalidateQueries({ queryKey: ["recipe-run", vars.runId] })
        queryClient.invalidateQueries({ queryKey: ["recipe-runs", vars.runId] })
      }
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
      queryClient.invalidateQueries({ queryKey: ["workflow-runs"] })
      queryClient.invalidateQueries({ queryKey: ["notifications", "inbox"] })
      // Drop it from the approvals inbox badge as well as the run view.
      queryClient.invalidateQueries({ queryKey: ["recipe-pending-actions"] })
    },
  }))
}

/** Single aggregated status view for one workflow (GET /api/v5/workflows/{id}/status). */
export function useWorkflowStatus(recipeId: () => string | undefined) {
  return useDittoQuery({
    queryKey: () => ["workflow-status", recipeId() ?? ""],
    url: () => workflowStatusUrl(recipeId() ?? ""),
    schema: WorkflowStatusSchema,
    enabled: () => !!recipeId(),
    retry: retryUnlessGone,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
}

/** Cross-workflow run feed (GET /api/v5/workflow-runs). */
export function useWorkflowRuns(
  params: () => {
    ownerAgent?: string
    status?: string
    kgId?: string
    limit?: number
    enabled?: boolean
  }
) {
  return useDittoQuery({
    queryKey: () => {
      const p = params()
      return [
        "workflow-runs",
        p.ownerAgent ?? "",
        p.status ?? "",
        p.kgId ?? "",
        p.limit ?? 25,
      ]
    },
    url: () => workflowRunsUrl(params()),
    schema: WorkflowRunsResponseSchema,
    enabled: () => params().enabled ?? true,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
}

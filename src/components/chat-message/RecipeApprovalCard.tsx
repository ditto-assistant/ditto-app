import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Loader2,
  Pencil,
  Play,
  Repeat,
  Workflow,
  X,
} from "@/components/v2/V2AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { z } from "zod"
import {
  EDGE_KINDS,
  InputParamSchema,
  NODE_KINDS,
  NodeControlSchema,
  PERSONAL_MAIN_RECIPE_KG_ID,
  type RecipeWriteSpec,
  StepConditionSchema,
} from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { RecipeCanvas } from "@/components/recipes/RecipeCanvas"
import {
  humanizeStepSummary,
  stepKindLabel,
} from "@/components/recipes/recipeLabels"
import { RecipeForm } from "@/components/recipes/RecipeForm"
import {
  isGraphSpec,
  nodeSummary,
  specToCanvas,
} from "@/components/recipes/specCanvas"
import {
  useCreateRecipe,
  useRecipeByKey,
  useRecordChatCardDecision,
  useRunRecipeNow,
  useUpdateRecipe,
} from "@/hooks/useRecipes"
import { formatCron } from "@/components/automations/cronFormat"
import {
  useAutomationByKey,
  useCreateAutomation,
  useDeleteAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import { planWorkflowSave } from "@/components/workflows/workflowSavePlan"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import type { AutomationWriteSpec } from "@/api/automations"
import { useAuth } from "@/hooks/useAuth"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { msg, Plural, T, useT } from "@/i18n"

/**
 * RecipeApprovalProposalSchema mirrors the backend recipeProposal emitted by the
 * in-chat create_recipe tool (pkg/api/v2/chatv2-recipe-tool.go). The tool only
 * PROPOSES; this card creates the recipe when the user clicks Apply
 * (POST .../recipes).
 */
const RecipeStepSpecSchema = z.object({
  name: z.string(),
  // Every node kind the graph engine executes, not just the two linear ones —
  // a proposal may be a graph with router/fanout/subrecipe control nodes.
  kind: z.enum(NODE_KINDS),
  // key correlates edges to steps before persisted ids exist.
  key: z.string().optional(),
  goal: z.string().optional(),
  script: z.string().optional(),
  model: z.string().optional(),
  allowedTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  inputMapping: z.unknown().optional(),
  outputKey: z.string().optional(),
  outputSchema: z.unknown().optional(),
  // control is kind-specific config for control nodes (fanout/subrecipe).
  control: NodeControlSchema.nullish().transform((v) => v ?? null),
  condition: StepConditionSchema.nullish().transform((v) => v ?? null),
  onError: z.enum(["stop", "continue"]).optional(),
})

// One typed control-flow edge. from/to reference step keys.
const RecipeEdgeSpecSchema = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.enum(EDGE_KINDS).default("seq"),
  guard: StepConditionSchema.nullish().transform((v) => v ?? null),
  ordinal: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  maxIterations: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
})

export const RecipeWriteSpecSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  enabled: z.boolean().nullable().optional(),
  steps: z
    .array(RecipeStepSpecSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  // Edges make the proposal graph-shaped; absent/empty = a linear chain. These
  // MUST survive parsing — dropping them would silently flatten a branchy
  // workflow into a straight line on Apply.
  edges: z
    .array(RecipeEdgeSpecSchema)
    .nullish()
    .transform((v) => v ?? []),
  inputSchema: z
    .array(InputParamSchema)
    .nullish()
    .transform((v) => v ?? []),
})

/**
 * A workflow runs manually or on a schedule, and the model proposes both halves
 * on one card. When this is present, Apply creates the workflow AND the schedule
 * row that triggers it — the same reconciliation the Workflows editor performs,
 * so an in-chat scheduled workflow is indistinguishable from a hand-built one.
 */
const ProposalScheduleSchema = z.object({
  runMode: z.enum(["cron", "once"]),
  cronExpr: z.string().optional(),
  runAt: z.string().optional(),
  timezone: z.string().optional(),
  summary: z.string().optional(),
  // True for a cron schedule. The card leads with "Repeats" or "One time" so
  // the difference never hides inside the summary sentence.
  recurring: z.boolean().optional(),
})

export const RecipeApprovalProposalSchema = z.object({
  // "recipe_update_proposal" is the same card editing a workflow that already
  // exists: identical spec, but Apply PATCHes the recipeId instead of creating.
  kind: z.enum(["recipe_proposal", "recipe_update_proposal"]),
  status: z.string(),
  spec: RecipeWriteSpecSchema,
  schedule: ProposalScheduleSchema.nullable().optional(),
  // Present only on an update proposal: the saved workflow being replaced.
  recipeId: z.string().nullable().optional(),
  // What the edit does to the workflow's schedule: "" leaves it exactly as it
  // is, "set" applies `schedule`, "clear" makes it run on demand. Only an update
  // carries this — on create, `schedule` alone says whether it is scheduled.
  scheduleAction: z.enum(["", "set", "clear"]).nullish(),
  // The row currently backing the schedule, so Apply knows whether to create,
  // update, or delete it rather than guessing.
  automationId: z.string().nullable().optional(),
  // The tool-call id of an earlier proposal this one revises. Set when the user
  // asked for a change before applying, so the thread keeps ONE live Apply
  // button instead of stacking cards that each create a separate workflow.
  supersedes: z.string().nullable().optional(),
  stepSummary: z.array(z.string()).nullable().optional(),
  implications: z.array(z.string()).nullable().optional(),
  // Stamped into the stored card when it is applied, so chat history (and the
  // assistant) know which workflow and schedule it created.
  appliedRecipeId: z.string().nullable().optional(),
  appliedAutomationId: z.string().nullable().optional(),
})

export type RecipeApprovalProposal = z.infer<
  typeof RecipeApprovalProposalSchema
>

export function parseRecipeApprovalProposal(
  value: unknown
): RecipeApprovalProposal | null {
  const result = RecipeApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

// Superseded proposals: when the user asks for a change before applying, the
// model re-proposes and names the earlier card via `supersedes`. That card must
// stop offering Apply, or the thread ends up with two buttons that each create a
// separate workflow.
//
// The two cards live in different messages, so this is a module-level registry
// rather than component state. Tool-call ids are globally unique, so an entry
// can never collide with another thread's card and nothing needs clearing on
// thread switch — an id that was superseded stays superseded.
const [supersededIds, setSupersededIds] = createSignal<ReadonlySet<string>>(
  new Set()
)

function markSuperseded(id: string) {
  if (supersededIds().has(id)) return
  setSupersededIds((prev) => new Set<string>(prev).add(id))
}

// Save progress by account and tool-call id: transcript and attention-deck
// copies share pending/errors and retire Apply only after both writes succeed.
// After a reload, persisted decisions and entity lookups recover completion.
type CardDecision = "applying" | "applied" | "dismissed" | "error"
// stalled marks an "applying" that outlived APPLY_STALL_MS; the card renders
// its own (translated) message for it.
type CardProgress = {
  decision: CardDecision
  error: string
  stalled?: boolean
  // What an applied card created, so every copy of it can open or run it.
  saved?: SavedWorkflow
}
type SavedWorkflow = { recipeId: string; automationId?: string }
const [cardDecisions, setCardDecisions] = createSignal<
  ReadonlyMap<string, CardProgress>
>(new Map())

// Progress outlives the card that started it, so a request that never settles
// would leave every copy on a disabled "Creating..." until a reload. Past this
// bound the card offers Apply again; the retry reuses the same idempotency
// keys (and an update is a PATCH), so it cannot create a second workflow. A
// late success or failure still lands and replaces the stalled state.
export const APPLY_STALL_MS = 60_000

function recordCardDecision(
  id: string | undefined,
  decision: CardDecision,
  error = "",
  saved?: SavedWorkflow
) {
  if (!id) return
  // Applied is terminal: a stale surface dismissing the card cannot undo it.
  if (cardDecisions().get(id)?.decision === "applied") return
  const progress: CardProgress = { decision, error, saved }
  setCardDecisions((prev) => new Map(prev).set(id, progress))
  if (decision !== "applying") return
  setTimeout(() => {
    // Only this attempt: a newer decision (or a retry) has its own entry.
    if (cardDecisions().get(id) !== progress) return
    setCardDecisions((prev) =>
      new Map(prev).set(id, { decision: "error", error: "", stalled: true })
    )
  }, APPLY_STALL_MS)
}

/** Exposed for tests: forget every recorded supersede and decision. */
export function __resetSupersededProposals() {
  setSupersededIds(new Set<string>())
  setCardDecisions(new Map<string, CardProgress>())
}

// Backend proposals are emitted with status "awaiting_confirmation". A persisted
// applied/committed status means the user already created this recipe, so on a
// chat reload the card should render terminal instead of a fresh Apply button.
const APPLIED_PROPOSAL_STATUSES = new Set([
  "applied",
  "committed",
  "created",
  "confirmed",
])

export const RecipeApprovalCard: Component<{
  proposal: RecipeApprovalProposal
  // Stable tool-call id; stamped on Apply so a repeat create is a server-side
  // no-op, and used to self-heal the card to its terminal state on reload.
  idempotencyKey?: string
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const progressKey = () =>
    props.idempotencyKey && user()?.uid
      ? `${user()!.uid}:${props.idempotencyKey}`
      : undefined
  const mutation = useCreateRecipe()
  const updateMutation = useUpdateRecipe()
  const createAutomation = useCreateAutomation()
  const updateAutomation = useUpdateAutomation()
  const deleteAutomation = useDeleteAutomation()
  // An update proposal replaces a workflow that already exists; a create
  // proposal makes a new one. Everything else about the card is identical.
  const targetRecipeId = () => props.proposal.recipeId?.trim() || ""
  const isUpdate = () => targetRecipeId() !== ""
  // Register this card's supersede claim as soon as it renders, so the earlier
  // card it replaces drops its Apply button.
  createEffect(() => {
    const prior = props.proposal.supersedes?.trim()
    if (prior) markSuperseded(prior)
  })
  const isSuperseded = () => {
    const own = props.idempotencyKey
    return !!own && supersededIds().has(own)
  }
  // Persisted decisions take precedence over recovery from entity lookups.
  const seededApplied = () =>
    APPLIED_PROPOSAL_STATUSES.has(props.proposal.status) ||
    !!props.proposal.appliedRecipeId
  const seededDismissed = () => props.proposal.status === "dismissed"
  const sessionDecision = () =>
    progressKey() ? cardDecisions().get(progressKey()!) : undefined
  const recordDecision = useRecordChatCardDecision()
  // Optimistic override for the in-flight click / dismiss; null = derive from
  // seed + self-heal query.
  const [override, setOverride] = createSignal<
    "applying" | "applied" | "cancelled" | "error" | null
  >(null)
  const [editing, setEditing] = createSignal(false)
  const [localError, setLocalError] = createSignal("")
  const errorMsg = () => {
    const decision = sessionDecision()
    if (decision?.stalled)
      return t(
        msg(
          "This is taking longer than expected. Try again; it will not create a second workflow."
        )
      )
    return decision?.error ?? localError()
  }
  const setErrorMsg = (error: string) => {
    setLocalError(error)
    recordCardDecision(progressKey(), "error", error)
  }

  // Recover completed Apply after a reload. Recipe existence suffices for a
  // manual proposal; scheduled proposals also require the matching automation.
  // A partial save keeps Apply available to finish the idempotent writes.
  const healEnabled = () =>
    !!props.idempotencyKey &&
    !isUpdate() &&
    !seededApplied() &&
    !seededDismissed() &&
    !sessionDecision() &&
    override() === null
  const healed = useRecipeByKey(() => props.idempotencyKey, healEnabled)
  // A scheduled proposal is complete only when BOTH writes exist. A recipe
  // cache hit alone is also the expected state after a failed schedule request.
  const healedSchedule = useAutomationByKey(
    () =>
      props.idempotencyKey ? `${props.idempotencyKey}:schedule` : undefined,
    () => healEnabled() && !!props.proposal.schedule
  )
  const savedRecipe = () => untrackedQueryData(healed)
  const savedSchedule = () => untrackedQueryData(healedSchedule)

  const state = createMemo<
    "pending" | "applying" | "applied" | "cancelled" | "error" | "superseded"
  >(() => {
    const decided = sessionDecision()?.decision
    if (decided === "applied" || seededApplied()) return "applied"
    if (decided === "dismissed" || seededDismissed()) return "cancelled"
    if (decided === "applying" || decided === "error") return decided
    const o = override()
    if (o) return o
    const recipe = savedRecipe()
    if (
      recipe &&
      (!props.proposal.schedule || savedSchedule()?.recipeId === recipe.id)
    )
      return "applied"
    // Only a still-pending card can be superseded: one the user already applied
    // stays "applied", because the workflow it created really does exist.
    if (isSuperseded()) return "superseded"
    return "pending"
  })
  const setState = (
    next: "applying" | "applied" | "cancelled" | "error",
    saved?: SavedWorkflow
  ) => {
    if (progressKey()) {
      recordCardDecision(
        progressKey(),
        next === "cancelled" ? "dismissed" : next,
        "",
        saved
      )
    } else {
      setOverride(next)
    }
  }

  // The workflow this card created (or updated), so an applied card can offer
  // the next step instead of a dead-end "Workflow created". Prefer what this
  // session saved, then what chat history stamped, then the reload lookups.
  const [localSaved, setLocalSaved] = createSignal<SavedWorkflow | null>(null)
  const savedWorkflow = (): SavedWorkflow | null => {
    const fromSession = sessionDecision()?.saved ?? localSaved()
    if (fromSession) return fromSession
    const stamped = props.proposal.appliedRecipeId?.trim()
    if (stamped)
      return {
        recipeId: stamped,
        automationId: props.proposal.appliedAutomationId?.trim() || undefined,
      }
    const healedRecipe = savedRecipe()
    if (healedRecipe)
      return {
        recipeId: healedRecipe.id,
        automationId: savedSchedule()?.id || undefined,
      }
    if (isUpdate())
      return {
        recipeId: targetRecipeId(),
        automationId:
          (props.proposal.scheduleAction ?? "") === "clear"
            ? undefined
            : props.proposal.automationId?.trim() || undefined,
      }
    return null
  }
  // Quiet: opening the live run is the confirmation.
  const runNow = useRunRecipeNow({ quiet: true })
  const openSaved = () => {
    const saved = savedWorkflow()
    if (saved) openWorkflowTarget(saved)
  }
  const runSaved = () => {
    const saved = savedWorkflow()
    if (!saved) return
    // A workflow with declared inputs asks for them on its own page first.
    if (inputs().length > 0) {
      openWorkflowTarget({ recipeId: saved.recipeId })
      return
    }
    runNow.mutate(
      { id: saved.recipeId, kgId: PERSONAL_MAIN_RECIPE_KG_ID },
      {
        onSuccess: (run) =>
          openWorkflowTarget({ recipeId: saved.recipeId, runId: run.id }),
      }
    )
  }

  const spec = () => props.proposal.spec
  const steps = createMemo(() => spec().steps ?? [])
  const summary = createMemo(() => props.proposal.stepSummary ?? [])
  const implications = createMemo(() => props.proposal.implications ?? [])
  const inputs = createMemo(() => spec().inputSchema ?? [])
  // A branchy/parallel/looping proposal is shown as a read-only canvas — the
  // shape IS the information, and a numbered list cannot express it. A linear
  // proposal stays a numbered list, which reads better and costs less.
  const isGraph = createMemo(() => isGraphSpec(spec() as RecipeWriteSpec))
  const canvas = createMemo(() => specToCanvas(spec() as RecipeWriteSpec))
  const schedule = () => props.proposal.schedule

  // Tools the synthesizer proposes running WITHOUT asking each time. Gated tools
  // (fetching a page, dispatching a coding job, sending) otherwise park the run
  // mid-flight and wait for a human — which for a scheduled workflow means it
  // quietly does nothing until someone notices. The user decides here, before
  // anything is created, with the exact tool names in front of them.
  const proposedAutoApprove = createMemo(() => {
    const names = new Set<string>()
    for (const st of steps())
      for (const n of st.autoApproveTools ?? []) names.add(n)
    return [...names].sort()
  })
  const [preauthorize, setPreauthorize] = createSignal(true)
  // Declining is a real choice for an agentic step, which pauses and waits. A
  // SCRIPT step cannot pause mid-execution, so a gated tool it calls without the
  // permission fails on every run. This warning is advisory and deliberately
  // over-matches: the client cannot classify tool tiers, so it cannot tell a
  // gated name (read_links) from one that never needs approval (save_artifact).
  // Create stays enabled; if a gated tool truly needs consent, the backend
  // refuses the save and says which one, and that error surfaces on this card.
  const scriptStepsNeedingIt = createMemo(() =>
    steps()
      .filter(
        (st) => st.kind === "script" && (st.autoApproveTools ?? []).length > 0
      )
      .map((st) => st.name)
  )
  const declinedWhatScriptsNeed = () =>
    !preauthorize() && scriptStepsNeedingIt().length > 0
  // A scheduled workflow that pre-authorizes nothing will pause on its first
  // gated call and stay paused between runs. Say so rather than let them find
  // out from a run that reports "completed" having done nothing.
  // A proposal only carries a schedule when it is actually scheduled; a manual
  // workflow has none, and pausing for approval is expected when you are there.
  const willPauseUnattended = () =>
    !!schedule() && (proposedAutoApprove().length === 0 || !preauthorize())

  // The spec actually sent on Apply: the proposal as-is, or with every step's
  // pre-authorization stripped when the user declined it.
  const specToApply = (edited?: RecipeWriteSpec): RecipeWriteSpec => {
    const base = edited ?? (spec() as RecipeWriteSpec)
    if (preauthorize() || proposedAutoApprove().length === 0) return base
    return {
      ...base,
      steps: (base.steps ?? []).map((st) => ({ ...st, autoApproveTools: [] })),
    }
  }

  // Mirrors WorkflowEditor.scheduleSpec: the schedule row is an automation in
  // "recipe" execution mode pointing at the workflow it triggers.
  const scheduleSpec = (
    recipeId: string,
    s: NonNullable<ReturnType<typeof schedule>>
  ): AutomationWriteSpec => ({
    name: spec().name,
    // A repeat Apply (a double click, a retry after the schedule step failed)
    // must not stack a second schedule on the same workflow.
    ...(props.idempotencyKey
      ? { idempotencyKey: `${props.idempotencyKey}:schedule` }
      : {}),
    executionMode: "recipe",
    recipeId,
    goal: "",
    script: "",
    triggerType: s.runMode,
    cronExpr: s.runMode === "cron" ? (s.cronExpr ?? "") : "",
    runAt: s.runMode === "once" && s.runAt ? s.runAt : null,
    timezone: s.timezone || "UTC",
  })

  // onApply saves the workflow and its schedule, then records the decision so
  // it is written into the chat history. `edited` is the spec from the card's
  // Edit form, which applies through this same path. Resolves false on failure
  // so the edit form can stay open.
  const onApply = async (edited?: RecipeWriteSpec): Promise<boolean> => {
    if (state() === "applying") return false
    if (state() === "applied") return true
    setState("applying")
    try {
      const key = props.idempotencyKey
      const body = specToApply(edited)
      // An edit replaces a workflow that already exists, so there is nothing to
      // make idempotent by key — the PATCH is idempotent by target. A repeat
      // Apply just writes the same spec again.
      const created = isUpdate()
        ? await updateMutation.mutateAsync({ id: targetRecipeId(), spec: body })
        : await mutation.mutateAsync(
            key ? { ...body, idempotencyKey: key } : body
          )
      // The schedule is one property of the workflow, but it is stored as a
      // separate row, so Apply reconciles it here. The steps are already saved,
      // so a failure now would leave the workflow running on the wrong
      // cadence — report that precisely rather than as a blanket failure, since
      // otherwise it reads as if nothing was saved at all.
      let automationId = ""
      try {
        automationId = await reconcileSchedule(created.id)
      } catch (e) {
        setState("error")
        const detail = e instanceof Error ? e.message : t(msg("unknown error"))
        setErrorMsg(
          isUpdate()
            ? t(
                msg(
                  "Steps updated, but the schedule could not be changed: {{detail}}. Adjust it in Customize → Workflows."
                ),
                { detail }
              )
            : t(
                msg(
                  "Workflow created, but the schedule could not be set: {{detail}}. Add it in Customize → Workflows."
                ),
                { detail }
              )
        )
        return false
      }
      const saved = {
        recipeId: created.id,
        automationId: automationId || undefined,
      }
      setLocalSaved(saved)
      setState("applied", saved)
      void recordDecision(key, {
        status: "applied",
        recipeId: created.id,
        ...(automationId ? { automationId } : {}),
      })
      return true
    } catch (e) {
      setState("error")
      setErrorMsg(
        e instanceof Error
          ? e.message
          : isUpdate()
            ? t(msg("Failed to update workflow"))
            : t(msg("Failed to create workflow"))
      )
      return false
    }
  }

  const onDismiss = () => {
    if (state() === "applying" || state() === "applied") return
    setState("cancelled")
    void recordDecision(props.idempotencyKey, { status: "dismissed" })
  }

  // cronSummary prefers formatCron, because cards already in chat history carry
  // the older, rawer backend summary. formatCron only reads numeric weekday
  // lists and a few @ descriptors, so for "0 8 * * 1-5", "0 9 * * MON" or
  // "@yearly" it hands back the raw expression; the backend's summary reads
  // those, so it wins there. Undefined when there is no cron to format.
  const cronSummary = (s: NonNullable<ReturnType<typeof schedule>>) => {
    const cron = s.runMode === "cron" ? s.cronExpr?.trim() : undefined
    if (!cron) return undefined
    const formatted = formatCron(cron, s.timezone || "UTC")
    return formatted.startsWith(cron) ? (s.summary ?? formatted) : formatted
  }

  // scheduleLine states when the workflow will run AFTER this card is applied —
  // including when an edit leaves the schedule untouched, which the user should
  // still see rather than having to remember.
  const scheduleLine = () => {
    const s = schedule()
    if (isUpdate() && (props.proposal.scheduleAction ?? "") === "clear") {
      return t(msg("Will run only when you start it"))
    }
    if (!s) return t(msg("Runs when you start it"))
    const summary = cronSummary(s) ?? s.summary ?? t(msg("Runs on a schedule"))
    return isUpdate() && (props.proposal.scheduleAction ?? "") === ""
      ? t(msg("{{summary}} (unchanged)"), { summary })
      : summary
  }
  // Whether the workflow repeats is the one fact about a schedule that must not
  // be misread, so it gets its own label ahead of the summary. Older cards in
  // chat history predate `recurring`; runMode says the same thing.
  const scheduleKind = (): "recurring" | "once" | null => {
    const s = schedule()
    if (!s) return null
    if (isUpdate() && (props.proposal.scheduleAction ?? "") === "clear")
      return null
    return (s.recurring ?? s.runMode === "cron") ? "recurring" : "once"
  }

  // reconcileSchedule brings the workflow's trigger row in line with what the
  // proposal asked for. On a CREATE the proposed schedule is the whole story. On
  // an UPDATE the action decides: "" leaves the existing schedule alone (so an
  // unrelated edit can never silently unschedule a daily workflow), "set"
  // points it at the new cadence, "clear" removes it. planWorkflowSave is the
  // same helper the Workflows editor uses, so both paths agree on whether that
  // means create, update, or delete.
  // Resolves to the id of the schedule row the workflow now has ("" for none).
  const reconcileSchedule = async (recipeId: string): Promise<string> => {
    const action = props.proposal.scheduleAction ?? ""
    const automationId = props.proposal.automationId?.trim() || ""
    if (isUpdate() && action === "") return automationId
    const s = schedule()
    const wantsSchedule = isUpdate() ? action === "set" && !!s : !!s
    const plan = planWorkflowSave({ recipeId, automationId }, wantsSchedule)
    switch (plan.automation) {
      case "create":
        if (s) {
          const created = await createAutomation.mutateAsync(
            scheduleSpec(recipeId, s)
          )
          return created.id
        }
        return ""
      case "update":
        if (s) {
          await updateAutomation.mutateAsync({
            id: automationId,
            spec: scheduleSpec(recipeId, s),
          })
        }
        return automationId
      case "delete":
        await deleteAutomation.mutateAsync(automationId)
        return ""
    }
    return automationId
  }

  return (
    <Show
      when={!editing()}
      fallback={
        <div class="my-2 rounded-lg border border-border bg-card p-4">
          <RecipeForm
            initialSpec={spec() as RecipeWriteSpec}
            autosave={false}
            onSubmit={async (edited) => {
              if (!(await onApply(edited))) throw new Error(errorMsg())
            }}
            onDone={() => setEditing(false)}
          />
        </div>
      }
    >
      <div class="my-2 rounded-lg border border-border bg-card p-4">
        <div class="flex items-start gap-3">
          <Workflow size={18} class="mt-0.5 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <h3 class="font-medium">{spec().name}</h3>
            <Show when={spec().description}>
              <p class="text-sm text-muted-foreground">{spec().description}</p>
            </Show>
            <p class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <Plural n={steps().length} one="1 step" other="{n} steps" />
              <span aria-hidden="true">·</span>
              <Show when={scheduleKind()}>
                {(kind) => (
                  <span class="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-px font-medium text-foreground">
                    <Show
                      when={kind() === "recurring"}
                      fallback={
                        <>
                          <CalendarClock size={12} />
                          <T>One time</T>
                        </>
                      }
                    >
                      <Repeat size={12} />
                      <T>Repeats</T>
                    </Show>
                  </span>
                )}
              </Show>
              <span>{scheduleLine()}</span>
            </p>

            {/* Declared inputs are the workflow's callable signature — show them
                so it's clear what the user will be asked for on each run. */}
            <Show when={inputs().length > 0}>
              <div class="mt-2 flex flex-wrap items-center gap-1.5">
                <span class="text-xs text-muted-foreground">
                  <T>Inputs:</T>
                </span>
                <For each={inputs()}>
                  {(p) => (
                    <span
                      class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                      title={p.description || undefined}
                    >
                      {p.name}
                      <span class="opacity-60"> {p.type}</span>
                      <Show when={p.required}>
                        <span
                          class="text-destructive"
                          aria-label={t(msg("required"))}
                        >
                          {" "}
                          *
                        </span>
                      </Show>
                    </span>
                  )}
                </For>
              </div>
            </Show>

            {/* Graph proposals render the flow itself, read-only: the user can
                see the branches/loops before committing, and clicking Edit
                below opens the same graph in the full editor. */}
            <Show when={isGraph()}>
              <div
                class="mt-3 overflow-x-auto rounded-md border border-border bg-muted/30 p-2"
                role="img"
                aria-label={t(
                  msg(
                    "Workflow diagram: {{steps}} steps, {{edges}} connections"
                  ),
                  {
                    steps: canvas().nodes.length,
                    edges: canvas().edges.length,
                  }
                )}
              >
                <RecipeCanvas
                  nodes={canvas().nodes}
                  edges={canvas().edges}
                  density="compact"
                  readOnly
                />
              </div>
              <p class="mt-1.5 text-xs text-muted-foreground">
                <T>Click Edit to open this flow in the editor.</T>
              </p>
            </Show>

            {/* Ordered step outline. Prefer the backend's summary lines; fall
                back to the spec steps if absent. For a graph the summary lines
                describe each step's routes, so they complement the canvas. */}
            <ol class="mt-2 flex flex-col gap-1.5">
              <Show
                when={summary().length > 0}
                fallback={
                  <For each={steps()}>
                    {(s, i) => (
                      <li class="flex items-start gap-2 text-sm">
                        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                          {i() + 1}
                        </span>
                        <div class="min-w-0">
                          <span class="font-medium">{s.name}</span>{" "}
                          <span class="text-xs text-primary">
                            {t(stepKindLabel(s.kind))}
                          </span>
                          <p class="line-clamp-2 text-xs text-muted-foreground">
                            {nodeSummary(s)}
                          </p>
                        </div>
                      </li>
                    )}
                  </For>
                }
              >
                <For each={summary()}>
                  {(line) => (
                    <li class="text-sm text-muted-foreground">
                      {humanizeStepSummary(line, t)}
                    </li>
                  )}
                </For>
              </Show>
            </ol>

            {/* Informed consent, before anything is created. The tools are named
                explicitly: "runs destructive actions automatically" tells a user
                nothing actionable, while "read_links, execute_agent_job" lets
                them judge it. */}
            <Show when={proposedAutoApprove().length > 0}>
              <div class="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
                <label class="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    class="mt-0.5 size-4 shrink-0 accent-amber-600"
                    checked={preauthorize()}
                    disabled={state() !== "pending"}
                    onChange={(e) => setPreauthorize(e.currentTarget.checked)}
                  />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium text-amber-700 dark:text-amber-300">
                      <T>Let it run these without asking each time</T>
                    </span>
                    <span class="mt-0.5 block font-mono text-xs text-amber-700/90 dark:text-amber-300/90">
                      {proposedAutoApprove().join(", ")}
                    </span>
                    <span class="mt-1 block text-xs text-muted-foreground">
                      <T>
                        Uncheck to approve each one by hand. A scheduled
                        workflow will then pause and wait for you every run.
                      </T>
                    </span>
                  </span>
                </label>
              </div>
            </Show>

            <Show when={declinedWhatScriptsNeed()}>
              <p
                class="mt-2 flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300"
                role="status"
              >
                <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                <span>
                  <span class="font-medium">
                    {scriptStepsNeedingIt().join(", ")}
                  </span>{" "}
                  <Plural
                    n={scriptStepsNeedingIt().length}
                    one="is a script step."
                    other="are script steps."
                  />{" "}
                  <T>
                    A script can't pause to ask for approval, so a tool it calls
                    that needs approval will fail without this permission. Keep
                    the box checked, or ask Ditto to make it an AI step instead.
                  </T>
                </span>
              </p>
            </Show>

            <Show when={willPauseUnattended() && !declinedWhatScriptsNeed()}>
              <div class="mt-3 flex items-start gap-1.5 rounded-md border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                <span>
                  <T>
                    This runs on a schedule, and its steps need your approval,
                    so each run will pause until you review it in Customize →
                    Workflows.
                  </T>
                </span>
              </div>
            </Show>

            <Show when={implications().length > 0}>
              <div class="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
                <div class="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                  <AlertTriangle size={14} />
                  <T>Runs destructive actions automatically</T>
                </div>
                <ul class="mt-1 space-y-0.5 text-xs text-amber-700 dark:text-amber-300">
                  <For each={implications()}>{(line) => <li>{line}</li>}</For>
                </ul>
              </div>
            </Show>

            <Show when={state() === "error"}>
              <p class="mt-2 text-xs text-destructive" role="alert">
                {errorMsg()}
              </p>
            </Show>

            <div class="mt-3 flex flex-wrap gap-2" aria-live="polite">
              <Show
                when={
                  state() !== "applied" &&
                  state() !== "cancelled" &&
                  state() !== "superseded"
                }
                fallback={
                  <>
                    <span class="flex items-center gap-1 text-sm text-muted-foreground">
                      <Check size={14} />
                      {state() === "applied" ? (
                        isUpdate() ? (
                          <T>Workflow updated</T>
                        ) : (
                          <T>Workflow created</T>
                        )
                      ) : state() === "superseded" ? (
                        <T>Replaced by a newer version below</T>
                      ) : (
                        <T>Dismissed</T>
                      )}
                    </span>
                    {/* The next step: run it now and watch, or open its page. */}
                    <Show when={state() === "applied" && savedWorkflow()}>
                      <Button
                        size="sm"
                        onClick={runSaved}
                        disabled={runNow.isPending}
                      >
                        <Show
                          when={runNow.isPending}
                          fallback={
                            <>
                              <Play size={14} /> <T>Run now</T>
                            </>
                          }
                        >
                          <Loader2 size={14} class="animate-spin" />{" "}
                          <T>Starting…</T>
                        </Show>
                      </Button>
                      <Button size="sm" variant="outline" onClick={openSaved}>
                        <T>Open</T> <ArrowRight size={14} />
                      </Button>
                    </Show>
                  </>
                }
              >
                <Button
                  size="sm"
                  onClick={() => void onApply()}
                  disabled={state() === "applying"}
                >
                  <Show
                    when={state() === "applying"}
                    fallback={
                      <>
                        {isUpdate() ? (
                          <T>Update workflow</T>
                        ) : scheduleKind() === "once" ? (
                          <T>Create and schedule once</T>
                        ) : schedule() ? (
                          <T>Create and schedule</T>
                        ) : (
                          <T>Create workflow</T>
                        )}
                      </>
                    }
                  >
                    <Loader2 size={14} class="animate-spin" />{" "}
                    {isUpdate() ? <T>Updating…</T> : <T>Creating…</T>}
                  </Show>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(true)}
                  disabled={state() === "applying"}
                >
                  <Pencil size={14} /> <T>Edit</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onDismiss}
                  disabled={state() === "applying"}
                >
                  <X size={14} /> <T>Dismiss</T>
                </Button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}

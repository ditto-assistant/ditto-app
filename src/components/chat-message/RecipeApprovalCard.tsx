import {
  AlertTriangle,
  CalendarClock,
  Check,
  Loader2,
  Repeat,
  Workflow,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  Errored,
  For,
  lazy,
  Loading,
  onSettled,
  Show,
} from "solid-js"
import { z } from "zod"

// DITTO-2802: the editor (CodeMirror included) loads only when the reader
// chooses to edit the proposal; every chat message renders this card's module.
const RecipeForm = lazy(() =>
  import("@/components/recipes/RecipeForm").then((module) => ({
    default: module.RecipeForm,
  }))
)
import { getErrorCode, getErrorStatus } from "@/types/errors"
import {
  OutlineBlockSchema,
  PERSONAL_MAIN_RECIPE_KG_ID,
  type RecipeWriteSpec,
  type WorkflowAuthoringDecision,
  type WorkflowAuthoringDecisionRequest,
  type WorkflowOutputRouting,
  type WorkflowOwner,
  type WorkflowPlan,
  WorkflowPlanSchema,
  writeSpecOwner,
  writeSpecOwnerAgentId,
} from "@/api/recipes"
import { RecipeWriteSpecSchema } from "@/api/recipeSpecSchema"
import {
  TemplateEnhancementSchema,
  TemplateRequirementSchema,
} from "@/api/workflowTemplates"
import type { InputParam } from "@/api/recipes"
import { inputLabel } from "@/components/workflows/workflowInputs"
import { ConnectAppButton } from "@/components/workflows/ConnectAppButton"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import { WorkflowOutline } from "@/components/workflows/WorkflowOutline"
import {
  isWorkflowRoutingValid,
  normalizeWorkflowRouting,
  WorkflowOwnershipFields,
} from "@/components/workflows/WorkflowOwnershipFields"
import {
  ActionRow,
  cardBox,
  cardTitle,
  fieldLabel,
  fieldStack,
  helperText,
  insetBox,
  PrimaryAction,
  SecondaryAction,
  sectionHeading,
  TextAction,
} from "@/components/workflows/WorkflowActions"
import { WorkflowCard, type WorkflowCardData } from "./WorkflowCard"
import { inputToText, parseInput } from "./workflowInputs"
import { GenUIField } from "./GenUIFields"
import {
  isTypedInput,
  liveTypedDraft,
  toGenUIInput,
  typedAnswer,
  type TypedDraft,
  typedDraftFrom,
  typedProblem,
} from "@/components/workflows/typedInputs"

export { parseInput }
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import { Input } from "@/components/ui/input"
import { RecipeCanvas } from "@/components/recipes/RecipeCanvas"
import {
  stepDescription,
  toolAction,
} from "@/components/recipes/stepDescription"
import { stepKindLabel } from "@/components/recipes/recipeLabels"
import { showTechnicalDetails } from "@/components/workflows/technicalDetails"
import {
  isGraphSpec,
  nodeSummary,
  specToCanvas,
} from "@/components/recipes/specCanvas"
import {
  useCreateRecipe,
  useDecideWorkflowAuthoring,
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
import { revealElement } from "@/lib/chat/scrollController"
import { queryClient } from "@/lib/queryClient"
import { queryData } from "@/lib/queryData"
import { msg, Plural, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { useCardOutcome } from "./cardOutcome"
import { useChatCardDecision } from "@/hooks/useChatCardDecision"
import { notifyError, toUserFacingError } from "@/lib/errors"

export { RecipeWriteSpecSchema } from "@/api/recipeSpecSchema"

/**
 * A workflow runs manually or on a schedule, and the model proposes both halves
 * on one card. When this is present, Apply creates the workflow AND the schedule
 * row that triggers it — the same reconciliation the Workflows editor performs,
 * so an in-chat scheduled workflow is indistinguishable from a hand-built one.
 */
const OutlineSchema = z.array(OutlineBlockSchema)

const ProposalScheduleSchema = z.object({
  runMode: z.enum(["cron", "once", "event"]),
  cronExpr: z.string().optional(),
  runAt: z.string().optional(),
  timezone: z.string().optional(),
  maxRuns: z
    .number()
    .finite()
    .transform((n) => Math.max(0, Math.floor(n)))
    .optional(),
  expiresAt: z.string().optional(),
  clearLimit: z.boolean().optional(),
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
  // Server-issued operation id makes a resumed result stable across retries.
  authoringOperationId: z.string().uuid().optional(),
  kgId: z.string().optional(),
  spec: RecipeWriteSpecSchema,
  schedule: ProposalScheduleSchema.nullable().optional(),
  // Present only on an update proposal: the saved workflow being replaced.
  recipeId: z.string().nullable().optional(),
  // Captured by the server with this proposal, never refreshed at Apply time.
  recipeUpdatedAt: z.string().nullable().optional(),
  // What the edit does to the workflow's schedule: "" leaves it exactly as it
  // is, "set" applies `schedule`, "clear" makes it run on demand. Only an update
  // carries this — on create, `schedule` alone says whether it is scheduled.
  scheduleAction: z.enum(["", "set", "clear"]).nullish(),
  // The row currently backing the schedule, so Apply knows whether to create,
  // update, or delete it rather than guessing.
  automationId: z.string().nullable().optional(),
  automationUpdatedAt: z.string().nullable().optional(),
  // The tool-call id of an earlier proposal this one revises. Set when the user
  // asked for a change before applying, so the thread keeps ONE live Apply
  // button instead of stacking cards that each create a separate workflow.
  supersedes: z.string().nullable().optional(),
  stepSummary: z.array(z.string()).nullable().optional(),
  // Older cards (and automation cards) carry plain-language warnings here; a
  // workflow proposal now names its auto-run tools in `autoApprove` instead,
  // so this renders only when a card actually sends it.
  implications: z.array(z.string()).nullable().optional(),
  // Each tool the workflow would run without asking, once, in the app's own
  // words ("reads web pages") with what kind of thing it does.
  autoApprove: z
    .array(
      z.object({
        tool: z.string(),
        label: z.string().default(""),
        effect: z.string().default(""),
      })
    )
    .nullish()
    .catch(undefined),
  // The tools the steps may call that a run parks for approval, classified by
  // the backend. Absent on proposals from an older backend.
  approvalTools: z.array(z.string()).nullable().optional(),
  // Stamped into the stored card when it is applied, so chat history (and the
  // assistant) know which workflow and schedule it created.
  appliedRecipeId: z.string().nullable().optional(),
  appliedAutomationId: z.string().nullable().optional(),
  // The run the applied card's Run now started last, written into the stored
  // card, so a reloaded card still follows and opens it.
  lastRunId: z.string().nullable().optional(),
  overlappingRunIds: z.string().nullish().catch(undefined),
  // Set when the card came from a template (use_workflow_template): the card
  // re-resolves it once the person connects an app it needs.
  templateId: z.string().nullable().optional(),
  // Connections the template needs that the person lacks; Create waits for
  // them, and each has a Connect button right on the card.
  missing: z.array(TemplateRequirementSchema).nullish(),
  // Optional connections the template uses when present (Slack delivery…).
  enhancements: z.array(TemplateEnhancementSchema).nullish(),
  // The built workflow as the sentences a person reads, the same ones the
  // Workflows page shows. Shown in place of the step list when present.
  outline: OutlineSchema.nullish().catch(undefined),
  // The plan the steps were assembled from, sent back with the save so the
  // workflow opens on its outline afterwards.
  plan: WorkflowPlanSchema.nullish().catch(undefined),
  // One sentence on what an edit changed.
  changeSummary: z.string().nullish(),
  // An edit asked for in chat is saved by the backend before the card is
  // drawn. `previous` is the workflow as it was, for Undo, and `appliedAt` the
  // workflow's updatedAt right after the edit: Undo is offered only while the
  // workflow still carries it, so it never rolls back a later change.
  previous: z
    .object({
      spec: RecipeWriteSpecSchema.nullish(),
      plan: WorkflowPlanSchema.nullish().catch(undefined),
      schedule: ProposalScheduleSchema.nullish(),
      scheduleChanged: z.boolean().optional(),
    })
    .nullish()
    .catch(undefined),
  appliedAt: z.string().nullish(),
})

export type RecipeApprovalProposal = z.infer<
  typeof RecipeApprovalProposalSchema
>

// Separate kind keeps older clients from treating an async result as a legacy
// recipe card whose Apply makes independent workflow and schedule requests.
export const WorkflowAuthoringProposalSchema = z.object({
  kind: z.literal("workflow_authoring_proposal"),
  proposal: RecipeApprovalProposalSchema.extend({
    authoringOperationId: z.string().uuid(),
    kgId: z.string(),
  }),
})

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
type CardDecision =
  | "applying"
  | "dismissing"
  | "applied"
  | "dismissed"
  | "error"
// A stalled decision outlived APPLY_STALL_MS; the card renders its own
// translated message for the attempted action.
type CardProgress = {
  decision: CardDecision
  error: string
  stalled?: "apply" | "dismiss"
  // What an applied card created, so every copy of it can open or run it.
  saved?: SavedWorkflow
  authoringAttemptId?: number
}
type SavedWorkflow = { recipeId: string; automationId?: string }
let nextAuthoringAttemptId = 0
type AuthoringAttempt = {
  id: number
  actorUID: string | undefined
  operationId: string
  action: "applying" | "dismissing"
  progressKey: string | undefined
  stalled?: boolean
  requestSettled?: boolean
  definitiveResponse?: boolean
  requestJSON: string
}
const [cardDecisions, setCardDecisions] = createSignal<
  ReadonlyMap<string, CardProgress>
>(new Map())
// A timed-out POST or uncertain transport response can still reach the server.
// Keep its fence independently of rendered progress: a resumed request may
// replace that progress while the old request is live. A fresh GET may retire
// only definitive application-response fences already settled when it started,
// never a pending read that raced ahead of the original POST.
type AuthoringRequestFence = "unsettled" | "uncertain" | "settled"
const [authoringRequestFences, setAuthoringRequestFences] = createSignal<
  ReadonlyMap<string, ReadonlyMap<number, AuthoringRequestFence>>
>(new Map())
type AuthoringIntent = { operationId: string; requestJSON: string }
const [authoringIntents, setAuthoringIntents] = createSignal<
  ReadonlyMap<string, AuthoringIntent>
>(new Map())
// The small terminal marker outlives captured workflow bodies so an old callback
// cannot restore an unknown-request fence after the operation has finished.
const retiredAuthoringScopes = new Set<string>()
function clearAuthoringIntent(key: string) {
  setAuthoringIntents((previous) => {
    if (!previous.has(key)) return previous
    const next = new Map(previous)
    next.delete(key)
    return next
  })
}
function retireAuthoringScope(key: string) {
  if (retiredAuthoringScopes.has(key)) return
  retiredAuthoringScopes.add(key)
  clearAuthoringIntent(key)
  setAuthoringRequestFences((previous) => {
    if (!previous.has(key)) return previous
    const next = new Map(previous)
    next.delete(key)
    return next
  })
}

// Only application-level validation/version refusals establish that no remote
// save remains possible. Transport, malformed/empty receipts and 5xx do not.
function isDefinitiveAuthoringRejection(error: unknown): boolean {
  const status = getErrorStatus(error)
  const code = getErrorCode(error)
  return (
    (status === 400 &&
      (code === "workflow_decision_invalid" || code === "workflow_invalid")) ||
    (status === 409 && code === "workflow_decision_changed")
  )
}

// Progress outlives the card that started it, so a request that never settles
// would leave every copy on a disabled "Creating..." until a reload. Past this
// bound the card offers Apply again; the retry reuses the same idempotency
// keys (and an update is a PATCH), so it cannot create a second workflow. A
// late success or failure still lands and replaces the stalled state.
export const APPLY_STALL_MS = 60_000
export const AUTHORING_DECISION_TIMEOUT_MS = 60_000

class AuthoringDecisionTimedOut extends Error {}

// The transport has no default deadline. Stop waiting in this card without
// claiming the server stopped: its durable ledger owns the eventual outcome.
async function waitForAuthoringDecision<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new AuthoringDecisionTimedOut()),
      AUTHORING_DECISION_TIMEOUT_MS
    )
  })
  try {
    return await Promise.race([request, deadline])
  } finally {
    clearTimeout(timer)
  }
}

function recordCardDecision(
  id: string | undefined,
  decision: CardDecision,
  error = "",
  saved?: SavedWorkflow,
  recoverAfterStall = true,
  authoringAttemptId?: number
) {
  if (!id) return
  // Applied is terminal: a stale surface dismissing the card cannot undo it.
  if (cardDecisions().get(id)?.decision === "applied") return
  const progress: CardProgress = { decision, error, saved, authoringAttemptId }
  setCardDecisions((prev) => new Map(prev).set(id, progress))
  if (decision !== "applying" && decision !== "dismissing") return
  // Authoring recovery is governed by the server ledger. A wall-clock timer
  // must not reopen Edit/Dismiss while its transactional request is in flight.
  if (!recoverAfterStall) return
  setTimeout(() => {
    // Only this attempt: a newer decision (or a retry) has its own entry.
    if (cardDecisions().get(id) !== progress) return
    setCardDecisions((prev) =>
      new Map(prev).set(id, {
        decision: "error",
        error: "",
        stalled: decision === "dismissing" ? "dismiss" : "apply",
      })
    )
  }, APPLY_STALL_MS)
}

/** Exposed for tests: forget every recorded supersede and decision. */
export function __resetSupersededProposals() {
  const recovery = {
    intents: authoringIntents().size,
    fences: [...authoringRequestFences().values()].reduce(
      (count, entries) => count + entries.size,
      0
    ),
  }
  setSupersededIds(new Set<string>())
  setCardDecisions(new Map<string, CardProgress>())
  setAuthoringRequestFences(new Map())
  setAuthoringIntents(new Map())
  retiredAuthoringScopes.clear()
  return recovery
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
  // Non-authoring replayed cards may supply a shared save key. Authoring
  // proposals always use their server-issued operation ID instead.
  operationKey?: string
  // False when the card is not itself a chat tool result (a template opened
  // from the template picker card): there is no chat card row to record the
  // decision on. The idempotency key still makes Apply safe to repeat.
  recordToChat?: boolean
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const saveKey = () =>
    props.proposal.authoringOperationId
      ? `workflow-authoring:${props.proposal.authoringOperationId}`
      : (props.operationKey ?? props.idempotencyKey)
  // Replayed tool results have different tool-call IDs but represent one
  // authoring operation. Persist their shared decision under that operation,
  // while the outcome hook continues to identify the actual displayed card.
  const decisionKey = () =>
    props.proposal.authoringOperationId ? saveKey() : props.idempotencyKey
  const progressKey = () =>
    saveKey() && user()?.uid ? `${user()!.uid}:${saveKey()}` : undefined
  // Quiet: the card itself turns into the live workflow card, so a toast
  // would only repeat it (and cover the chat's header).
  const mutation = useCreateRecipe({ quietSuccess: true })
  const updateMutation = useUpdateRecipe({ quietSuccess: true })
  const createAutomation = useCreateAutomation({ quietSuccess: true })
  const updateAutomation = useUpdateAutomation()
  const deleteAutomation = useDeleteAutomation()
  // An update proposal replaces a workflow that already exists; a create
  // proposal makes a new one. Everything else about the card is identical.
  const targetRecipeId = () => props.proposal.recipeId?.trim() || ""
  const isUpdate = () => targetRecipeId() !== ""
  const workflowKgId = () =>
    props.proposal.authoringOperationId
      ? (props.proposal.kgId ?? PERSONAL_MAIN_RECIPE_KG_ID)
      : PERSONAL_MAIN_RECIPE_KG_ID
  // Register this card's supersede claim as soon as it renders, so the earlier
  // card it replaces drops its Apply button.
  createEffect(
    () => props.proposal.supersedes?.trim(),
    (prior) => {
      if (prior) markSuperseded(prior)
    }
  )
  const isSuperseded = () => {
    const own = props.idempotencyKey
    return !!own && supersededIds().has(own)
  }
  // Async authoring cards read their decision from the separate ledger; the
  // earlier tool result stays unchanged for prompt caching.
  const statusQuery = useChatCardDecision(
    decisionKey,
    () => !!props.proposal.authoringOperationId && props.recordToChat !== false
  )
  const persistedDecision = () => queryData(statusQuery)
  // Do not let an old or offline client act before it has checked whether this
  // operation was already dismissed or applied elsewhere.
  const statusBlocked = () =>
    !!props.proposal.authoringOperationId &&
    props.recordToChat !== false &&
    (!persistedDecision() ||
      (!["applied", "dismissed", "superseded"].includes(
        persistedDecision()?.status ?? ""
      ) &&
        (statusQuery.isError ||
          statusQuery.isRefetchError ||
          authoringNeedsReconcile())))
  const seededApplied = () =>
    APPLIED_PROPOSAL_STATUSES.has(props.proposal.status) ||
    !!props.proposal.appliedRecipeId ||
    persistedDecision()?.status === "applied"
  const seededDismissed = () =>
    props.proposal.status === "dismissed" ||
    persistedDecision()?.status === "dismissed"
  const sessionDecision = () =>
    progressKey() ? cardDecisions().get(progressKey()!) : undefined
  const authoringNeedsReconcile = () =>
    !!props.proposal.authoringOperationId &&
    (!!sessionDecision()?.stalled ||
      !!authoringRequestFences().get(progressKey() ?? "")?.size) &&
    !["applying", "applied", "dismissed", "superseded"].includes(
      persistedDecision()?.status ?? ""
    )
  createEffect(
    () => ({
      key: props.proposal.authoringOperationId ? progressKey() : undefined,
      status: persistedDecision()?.status,
    }),
    ({ key, status }) => {
      if (
        key &&
        status &&
        ["applied", "dismissed", "superseded"].includes(status)
      )
        retireAuthoringScope(key)
    }
  )
  const recordChatDecision = useRecordChatCardDecision()
  const decideAuthoring = useDecideWorkflowAuthoring()
  const [activeAuthoringAttempt, setActiveAuthoringAttempt] =
    createSignal<AuthoringAttempt | null>(null)
  const authoringRequestPending = () => {
    const attempt = activeAuthoringAttempt()
    return (
      !!attempt &&
      attempt.actorUID === user()?.uid &&
      attempt.operationId === props.proposal.authoringOperationId &&
      (!attempt.progressKey ||
        cardDecisions().get(attempt.progressKey)?.authoringAttemptId ===
          attempt.id)
    )
  }
  const recordDecision = (
    id: Parameters<typeof recordChatDecision>[0],
    body: Parameters<typeof recordChatDecision>[1]
  ) =>
    props.recordToChat === false
      ? Promise.resolve(undefined as never)
      : recordChatDecision(id, body)
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  // Only a card that is itself a chat tool result reports (not template-list
  // children), after its own decision record has settled.
  const cardOutcome = useCardOutcome()
  const reportOutcome: typeof cardOutcome = (...args) => {
    if (props.recordToChat !== false) cardOutcome(...args)
  }
  // Optimistic override for the in-flight click / dismiss; null = derive from
  // seed + self-heal query.
  const [override, setOverride] = createSignal<
    "applying" | "dismissing" | "applied" | "cancelled" | "error" | null
  >(null)
  const [editing, setEditing] = createSignal(false)
  const [localError, setLocalError] = createSignal("")
  const errorMsg = () => {
    const decision = sessionDecision()
    if (decision?.error) return decision.error
    if (decision?.stalled === "dismiss")
      return t(msg("Could not save your choice. Try again."))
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
    !props.proposal.authoringOperationId &&
    !!saveKey() &&
    !isUpdate() &&
    !seededApplied() &&
    !seededDismissed() &&
    !sessionDecision() &&
    override() === null
  const healed = useRecipeByKey(saveKey, healEnabled)
  // A scheduled proposal is complete only when BOTH writes exist. A recipe
  // cache hit alone is also the expected state after a failed schedule request.
  const healedSchedule = useAutomationByKey(
    () => (saveKey() ? `${saveKey()}:schedule` : undefined),
    () => healEnabled() && !!props.proposal.schedule
  )
  const savedRecipe = () =>
    props.proposal.authoringOperationId ? undefined : queryData(healed)
  const savedSchedule = () =>
    props.proposal.authoringOperationId ? undefined : queryData(healedSchedule)

  const state = createMemo<
    | "pending"
    | "applying"
    | "dismissing"
    | "applied"
    | "cancelled"
    | "error"
    | "superseded"
  >(() => {
    // The durable decision wins over any stale local save or recovery cache.
    if (persistedDecision()?.status === "superseded") return "superseded"
    if (persistedDecision()?.status === "applying") return "applying"
    const decided = sessionDecision()?.decision
    if (decided === "applied" || seededApplied()) return "applied"
    if (decided === "dismissed" || seededDismissed()) return "cancelled"
    if (
      decided === "applying" ||
      decided === "dismissing" ||
      decided === "error"
    )
      return decided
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
  const decisionPending = () =>
    state() === "applying" || state() === "dismissing"
  // Resume uses the stored approval, so original inputs/connections must not
  // gate it. Only a new approval is checked against the proposal's setup.
  const canResumeAuthoring = () =>
    !!user()?.uid &&
    !!props.proposal.authoringOperationId &&
    persistedDecision()?.status === "applying" &&
    !authoringRequestPending() &&
    !statusBlocked()
  const canRetryAuthoringIntent = () =>
    !!user()?.uid &&
    !!props.proposal.authoringOperationId &&
    !!authoringIntents().get(progressKey() ?? "") &&
    authoringNeedsReconcile() &&
    !authoringRequestPending() &&
    !decisionPending() &&
    !["applying", "applied", "dismissed", "superseded"].includes(
      persistedDecision()?.status ?? ""
    )
  const setState = (
    next: "applying" | "dismissing" | "applied" | "cancelled" | "error",
    saved?: SavedWorkflow
  ) => {
    if (progressKey()) {
      recordCardDecision(
        progressKey(),
        next === "cancelled" ? "dismissed" : next,
        "",
        saved,
        !props.proposal.authoringOperationId
      )
    } else {
      setOverride(next)
    }
  }

  const beginAuthoringAttempt = (
    operationId: string,
    request: WorkflowAuthoringDecisionRequest,
    preserveIntent = false
  ): AuthoringAttempt => {
    // Capture exactly the JSON sent on the wire, before any asynchronous work.
    // A safe retry never reconstructs this approval from current form inputs.
    const requestJSON = JSON.stringify(request)
    const action = request.choice === "apply" ? "applying" : "dismissing"
    const attempt: AuthoringAttempt = {
      id: ++nextAuthoringAttemptId,
      actorUID: user()?.uid,
      operationId,
      action,
      requestJSON,
      progressKey: progressKey(),
    }
    if (attempt.progressKey) {
      setAuthoringIntents((previous) => {
        if (preserveIntent && previous.has(attempt.progressKey!))
          return previous
        return new Map(previous).set(attempt.progressKey!, {
          operationId,
          requestJSON,
        })
      })
      recordCardDecision(
        attempt.progressKey,
        action,
        "",
        undefined,
        false,
        attempt.id
      )
    } else setOverride(action)
    // Signal writes settle on flush; track the attempt independently of map reads.
    setActiveAuthoringAttempt(attempt)
    return attempt
  }
  const currentAuthoringAttempt = (attempt: AuthoringAttempt) =>
    activeAuthoringAttempt()?.id === attempt.id &&
    user()?.uid === attempt.actorUID &&
    props.proposal.authoringOperationId === attempt.operationId &&
    (!attempt.progressKey ||
      cardDecisions().get(attempt.progressKey)?.authoringAttemptId ===
        attempt.id)
  const clearAuthoringProgress = (attempt: AuthoringAttempt) => {
    if (attempt.progressKey) {
      setCardDecisions((previous) => {
        if (
          previous.get(attempt.progressKey!)?.authoringAttemptId !== attempt.id
        )
          return previous
        const next = new Map(previous)
        next.delete(attempt.progressKey!)
        return next
      })
    } else if (
      activeAuthoringAttempt()?.id === attempt.id &&
      override() === attempt.action
    )
      setOverride(null)
  }
  const finishAuthoringAttempt = (attempt: AuthoringAttempt) => {
    // An attempt awaiting ledger reconciliation retains its marker.
    // Other receipt/progress writes have another token and cannot be cleared here.
    if (!attempt.stalled) clearAuthoringProgress(attempt)
    if (activeAuthoringAttempt()?.id === attempt.id)
      setActiveAuthoringAttempt(null)
  }
  const authoringScopeMatches = (attempt: AuthoringAttempt) =>
    user()?.uid === attempt.actorUID &&
    props.proposal.authoringOperationId === attempt.operationId
  const writeAuthoringFence = (
    attempt: AuthoringAttempt,
    status: AuthoringRequestFence
  ) => {
    if (!attempt.progressKey || retiredAuthoringScopes.has(attempt.progressKey))
      return
    setAuthoringRequestFences((previous) => {
      const fences = new Map(previous.get(attempt.progressKey!) ?? [])
      fences.set(attempt.id, status)
      return new Map(previous).set(attempt.progressKey!, fences)
    })
  }
  const refreshAuthoringStatus = async () => {
    const actorUID = user()?.uid
    const operationId = props.proposal.authoringOperationId
    const key = progressKey()
    const progress = sessionDecision()
    const startedAfterSettlement = new Set(
      [...(authoringRequestFences().get(key ?? "") ?? [])]
        .filter(([, status]) => status === "settled")
        .map(([id]) => id)
    )
    try {
      const result = await statusQuery.refetch()
      if (
        result?.isError &&
        user()?.uid === actorUID &&
        props.proposal.authoringOperationId === operationId
      )
        notifyError(result.error, t, {
          operation: t(msg("Couldn't check this workflow's status")),
        })
      if (
        result?.isSuccess &&
        key &&
        user()?.uid === actorUID &&
        props.proposal.authoringOperationId === operationId
      ) {
        let stillFenced = false
        setAuthoringRequestFences((previous) => {
          const fences = new Map(previous.get(key) ?? [])
          for (const id of startedAfterSettlement) fences.delete(id)
          stillFenced = fences.size > 0
          const next = new Map(previous)
          if (fences.size) next.set(key, fences)
          else next.delete(key)
          return next
        })
        if (
          !stillFenced &&
          startedAfterSettlement.size > 0 &&
          persistedDecision()?.status === "pending" &&
          !["applying", "dismissing"].includes(
            cardDecisions().get(key)?.decision ?? ""
          )
        )
          clearAuthoringIntent(key)
        if (progress?.stalled && !stillFenced) {
          setCardDecisions((previous) => {
            if (previous.get(key) !== progress) return previous
            const next = new Map(previous)
            next.delete(key)
            return next
          })
        }
      }
    } catch (error) {
      // The fence still blocks competing choices; an unknown outcome is not a
      // failed decision merely because a status read could not confirm it.
      if (
        user()?.uid === actorUID &&
        props.proposal.authoringOperationId === operationId
      )
        notifyError(error, t, {
          operation: t(msg("Couldn't check this workflow's status")),
        })
    }
  }
  const stallAuthoringAttempt = (
    attempt: AuthoringAttempt,
    errorMessage = ""
  ) => {
    if (retiredAuthoringScopes.has(attempt.progressKey ?? "")) return
    attempt.stalled = true
    writeAuthoringFence(
      attempt,
      !attempt.requestSettled
        ? "unsettled"
        : attempt.definitiveResponse
          ? "settled"
          : "uncertain"
    )
    const progress: CardProgress = {
      decision: "error",
      error: errorMessage,
      stalled: attempt.action === "applying" ? "apply" : "dismiss",
      authoringAttemptId: attempt.id,
    }
    if (attempt.progressKey) {
      setCardDecisions((previous) => {
        if (
          previous.get(attempt.progressKey!)?.authoringAttemptId !== attempt.id
        )
          return previous
        return new Map(previous).set(attempt.progressKey!, progress)
      })
    }
    flush()
    if (authoringScopeMatches(attempt)) {
      if (!attempt.definitiveResponse) setEditing(false)
      void refreshAuthoringStatus()
    }
  }
  const settleAuthoringRequest = (
    attempt: AuthoringAttempt,
    decision?: WorkflowAuthoringDecision,
    error?: unknown
  ) => {
    attempt.requestSettled = true
    attempt.definitiveResponse =
      !!decision || isDefinitiveAuthoringRejection(error)
    const terminal =
      !!decision &&
      ["applied", "dismissed", "superseded"].includes(decision.status)
    if (terminal && attempt.progressKey)
      retireAuthoringScope(attempt.progressKey)
    if (!attempt.stalled) return
    if (terminal) {
      if (
        authoringScopeMatches(attempt) &&
        (!attempt.progressKey ||
          cardDecisions().get(attempt.progressKey)?.authoringAttemptId ===
            attempt.id)
      ) {
        adoptAuthoringDecision(decision!)
        flush()
      }
      return
    }
    if (retiredAuthoringScopes.has(attempt.progressKey ?? "")) return
    writeAuthoringFence(
      attempt,
      attempt.definitiveResponse ? "settled" : "uncertain"
    )
    flush()
    if (!authoringScopeMatches(attempt)) return
    // A late callback may settle its own fence, but must not replace progress
    // belonging to a newer request or to another surface's resumed request.
    if (
      decision &&
      (!attempt.progressKey ||
        cardDecisions().get(attempt.progressKey)?.authoringAttemptId ===
          attempt.id)
    ) {
      adoptAuthoringDecision(decision)
      flush()
    }
    void refreshAuthoringStatus()
  }
  const waitForAuthoringAttempt = (
    attempt: AuthoringAttempt,
    request: Promise<WorkflowAuthoringDecision>
  ) =>
    waitForAuthoringDecision(
      request.then(
        (decision) => {
          settleAuthoringRequest(attempt, decision)
          return decision
        },
        (error) => {
          settleAuthoringRequest(attempt, undefined, error)
          throw error
        }
      )
    )

  // The workflow this card created (or updated), so an applied card can offer
  // the next step instead of a dead-end "Workflow created". Prefer what this
  // session saved, then what chat history stamped, then the reload lookups.
  const [localSaved, setLocalSaved] = createSignal<SavedWorkflow | null>(null)
  const savedWorkflow = (): SavedWorkflow | null => {
    const fromSession = sessionDecision()?.saved ?? localSaved()
    if (fromSession) return fromSession
    const fromLedger = persistedDecision()
    if (fromLedger?.status === "applied" && fromLedger.recipeId) {
      return {
        recipeId: fromLedger.recipeId,
        automationId: fromLedger.automationId,
      }
    }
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
  // Quiet: the run's progress appears on this card.
  const runNow = useRunRecipeNow({ quiet: true })
  // Only ordinary cards carry run stamps in history. For an asynchronous
  // save the account-scoped ledger owns the receipt, never a replayed pair.
  const runReceipt = () => {
    if (!props.proposal.authoringOperationId) return props.proposal
    if (!user()?.uid || props.recordToChat === false) return
    const saved = persistedDecision()
    if (
      saved?.status === "applied" &&
      saved.recipeId &&
      saved.recipeId === savedWorkflow()?.recipeId
    )
      return saved
  }
  const storedRunId = () => runReceipt()?.lastRunId ?? ""
  const [localRun, setLocalRun] = createSignal<{
    id: string
    previous: string
    scope: string | undefined
    recipeId: string
  }>()
  const startedRunId = () => {
    const stored = storedRunId()
    const local = localRun()
    return local?.previous === stored &&
      local.scope === progressKey() &&
      local.recipeId === savedWorkflow()?.recipeId
      ? local.id
      : stored
  }
  const openSaved = () => {
    const saved = savedWorkflow()
    if (saved) openWorkflowTarget(saved)
  }
  // Runs where the person already is: progress and the result show on this
  // card, with the full run page one click away. Inputs come from the fields
  // above, so there is nothing to fill in elsewhere first.
  const runSaved = (recipeId = savedWorkflow()?.recipeId) => {
    if (!recipeId) return
    const scope = progressKey()
    const previous = storedRunId()
    runNow
      .mutate({
        id: recipeId,
        kgId: workflowKgId(),
        ...(inputs().length > 0 ? { inputs: inputValues() } : {}),
        savedCardToolCallId: decisionKey(),
      })
      .then((run) => {
        setLocalRun({ id: run.id, previous, scope, recipeId })
      })
      .catch(() => {})
  }

  // A template card re-resolves its template once the person connects what
  // it needs: the fresh spec is pruned to the tools they now have.
  const templateId = () => props.proposal.templateId?.trim() || ""
  // Only a template card asks for the catalog; a card the model wrote from
  // scratch has nothing to re-resolve. (A component body runs once, so this is
  // a fixed choice per card, not a conditional hook.)
  const templatesQ = props.proposal.templateId ? useWorkflowTemplates() : null
  const liveOffer = () =>
    templateId() && templatesQ
      ? queryData(templatesQ)?.templates.find((o) => o.id === templateId())
      : undefined
  const missing = () => liveOffer()?.missing ?? props.proposal.missing ?? []
  const enhancements = () =>
    (liveOffer()?.enhancements ?? props.proposal.enhancements ?? []).filter(
      (e) => !e.connected && e.connect
    )
  const baseSpec = createMemo(() => {
    const live = liveOffer()
    if (!live?.ready) return props.proposal.spec
    // Keep the input values the proposal already carries.
    const given = new Map(
      (props.proposal.spec.inputSchema ?? []).map((p) => [p.name, p.default])
    )
    return {
      ...live.spec,
      ...(props.proposal.spec.ownerAgentId
        ? { ownerAgentId: props.proposal.spec.ownerAgentId }
        : {}),
      ...(props.proposal.spec.owner
        ? { owner: props.proposal.spec.owner }
        : {}),
      ...(props.proposal.spec.outputRouting
        ? { outputRouting: props.proposal.spec.outputRouting }
        : {}),
      inputSchema: (live.spec.inputSchema ?? []).map((p) =>
        given.get(p.name) !== undefined
          ? { ...p, default: given.get(p.name) }
          : p
      ),
    }
  })

  // Input fields: prefilled from each input's default, edited on the card.
  const [inputText, setInputText] = createSignal<Record<string, string>>({})
  const textFor = (p: InputParam) =>
    inputText()[p.name] ?? inputToText(p.default)
  // An input that says how it is answered (a choice, a date, long text) is
  // asked with the form field a card asks with: a plain box cannot show the
  // choices, and text that is not one of them would be dropped unseen. Only
  // an answer the person changed is held; the rest follow the input's default.
  const [drafts, setDrafts] = createSignal<Record<string, TypedDraft>>({})
  const draftFor = (p: InputParam): TypedDraft =>
    liveTypedDraft(p, drafts()[p.name] ?? typedDraftFrom(p, p.default))
  const setDraft = (p: InputParam, patch: Partial<TypedDraft>) =>
    setDrafts((d) => ({
      ...d,
      [p.name]: {
        ...liveTypedDraft(p, d[p.name] ?? typedDraftFrom(p, p.default)),
        ...patch,
      },
    }))
  const typedError = (p: InputParam): string | undefined => {
    switch (typedProblem(p, draftFor(p), p.required)) {
      case "otherEmpty":
        return t(msg("Say what the other answer is, or pick a listed one."))
      case "tooLow":
        return t(msg("Use {{min}} or more."), { min: p.min ?? 0 })
      case "tooHigh":
        return t(msg("Use {{max}} or less."), { max: p.max ?? 0 })
      default:
        // Nothing given yet: the field already shows it is required.
        return undefined
    }
  }
  const inputValues = createMemo<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {}
    for (const p of baseSpec().inputSchema ?? []) {
      const v = isTypedInput(p)
        ? typedProblem(p, draftFor(p), p.required)
          ? undefined
          : typedAnswer(p, draftFor(p))
        : parseInput(p, textFor(p))
      if (v !== undefined) out[p.name] = v
    }
    return out
  })
  // An answer that cannot be used (a number out of range, "Other" left blank)
  // stops the save even when the input is optional: saving would quietly keep
  // the old default instead of what the field shows.
  const invalidInputs = () =>
    (baseSpec().inputSchema ?? []).some(
      (p) => isTypedInput(p) && typedError(p) !== undefined
    )
  const missingInputs = () =>
    (baseSpec().inputSchema ?? []).filter(
      (p) => p.required && inputValues()[p.name] === undefined
    )
  const routingInvalid = () =>
    !spec().runsInChat &&
    !isWorkflowRoutingValid(routingOverride() ?? spec().outputRouting)
  const blocked = () =>
    missing().length > 0 ||
    missingInputs().length > 0 ||
    invalidInputs() ||
    routingInvalid()

  // Why Save is unavailable, said beside it (DITTO-1470): a greyed button
  // alone left people asking the assistant what was wrong. Each thing still
  // needed is named and is a button that takes the person to it.
  const saveHelpId = createUniqueId()
  const inputFields = new Map<string, HTMLElement>()
  let connectBox: HTMLDivElement | undefined
  const isMissingInput = (p: InputParam) =>
    missingInputs().some((m) => m.name === p.name)
  type SetupNeed = { key: string; label: string; go: () => void }
  const focusWithin = (el: HTMLElement | undefined) => {
    if (!el) return
    const target = el.querySelector<HTMLElement>(
      "input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])"
    )
    // Cards render inside the feed: its controller is the only scroll writer.
    revealElement(el, { block: "center", smooth: true })
    target?.focus({ preventScroll: true })
  }
  const setupNeeds = createMemo<SetupNeed[]>(() => {
    const needs: SetupNeed[] = missing().map((r) => ({
      key: `app:${r.app}`,
      label: t(msg("Connect {{app}}"), { app: r.app }),
      go: () => focusWithin(connectBox),
    }))
    const missingNames = new Set<string>()
    for (const p of missingInputs()) {
      missingNames.add(p.name)
      needs.push({
        key: `input:${p.name}`,
        label: isTypedInput(p)
          ? t(msg("Choose {{field}}"), { field: inputLabel(p) })
          : t(msg("Add {{field}}"), { field: inputLabel(p) }),
        go: () => focusWithin(inputFields.get(p.name)),
      })
    }
    for (const p of baseSpec().inputSchema ?? []) {
      if (missingNames.has(p.name)) continue
      if (!isTypedInput(p) || typedError(p) === undefined) continue
      needs.push({
        key: `fix:${p.name}`,
        label: t(msg("Fix {{field}}"), { field: inputLabel(p) }),
        go: () => focusWithin(inputFields.get(p.name)),
      })
    }
    return needs
  })
  // Shown while the person can still act on it; Save points at it only then,
  // so its aria-describedby never names a node that is not there.
  const showSetupGuidance = () =>
    setupNeeds().length > 0 && (state() === "pending" || state() === "error")
  // Once something was missing, say plainly when it no longer is, so the
  // now-enabled Save does not have to be noticed by its colour alone.
  const [wasBlocked, setWasBlocked] = createSignal(false)
  createEffect(
    () => setupNeeds().length > 0,
    (needsSetup) => {
      if (needsSetup) setWasBlocked(true)
    }
  )

  const spec = () => {
    const base = baseSpec()
    const values = inputValues()
    if ((base.inputSchema ?? []).length === 0) return base
    // The values become the saved defaults, so scheduled runs use them too.
    return {
      ...base,
      inputSchema: (base.inputSchema ?? []).map((p) =>
        values[p.name] !== undefined ? { ...p, default: values[p.name] } : p
      ),
    }
  }
  const steps = createMemo(() => spec().steps ?? [])
  const implications = createMemo(() => props.proposal.implications ?? [])
  // The fields iterate the base spec, which only changes when the template
  // does — not on every keystroke, which would re-create (and blur) them.
  const inputs = createMemo(() => baseSpec().inputSchema ?? [])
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
  const [ownerOverride, setOwnerOverride] = createSignal<
    WorkflowOwner | undefined
  >(undefined)
  const [routingOverride, setRoutingOverride] = createSignal<
    WorkflowOutputRouting | undefined
  >(undefined)
  const displayedOwner = (): WorkflowOwner | undefined =>
    ownerOverride() ?? writeSpecOwner(spec())
  const displayedRouting = (): WorkflowOutputRouting | undefined => {
    const raw = routingOverride() ?? spec().outputRouting
    return raw ? normalizeWorkflowRouting(raw) : undefined
  }
  // The line under the checkbox: the backend's own words for each tool when it
  // sends them, the app's otherwise. Reads and saves are routine; only a tool
  // that reaches outward (sends, changes, deletes, configures) gets the
  // warning color.
  const autoApproveLabels = createMemo(() => {
    const described = new Map(
      (props.proposal.autoApprove ?? []).map((a) => [a.tool, a] as const)
    )
    return [
      ...new Set(
        proposedAutoApprove().map(
          (n) => described.get(n)?.label.trim() || toolAction(n, t)
        )
      ),
    ]
  })
  // Anything the backend describes as more than a read or a save reaches out,
  // and so does a proposed tool it did not describe at all: one described read
  // must not take the warning off an undescribed send.
  const autoApproveReachesOut = createMemo(() => {
    const listed = props.proposal.autoApprove ?? []
    const safe = (effect: string) => ["read", "save"].includes(effect)
    if (listed.some((a) => !safe(a.effect))) return true
    const described = new Set(listed.map((a) => a.tool))
    return proposedAutoApprove().some((n) => !described.has(n))
  })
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
  // A scheduled workflow will pause on its first gated call that is not
  // pre-authorized, and stay paused between runs. Say so rather than let them
  // find out from a run that reports "completed" having done nothing.
  // A proposal only carries a schedule when it is actually scheduled; a manual
  // workflow has none, and pausing for approval is expected when you are there.
  // The backend names the tools that pause (approvalTools); a proposal from an
  // older backend lacks the list, so it keeps the old, over-matching warning.
  const willPauseUnattended = () => {
    if (!schedule()) return false
    const gated = props.proposal.approvalTools
    if (gated == null)
      return proposedAutoApprove().length === 0 || !preauthorize()
    const approved = preauthorize() ? new Set(proposedAutoApprove()) : new Set()
    return gated.some((tool) => !approved.has(tool))
  }

  // What a scheduled run still stops for although "run these without asking"
  // is ticked: a tool that pauses and is not one the tick covers. Named, so
  // the note does not contradict the ticked box above it.
  const stillPauses = createMemo(() => {
    const gated = props.proposal.approvalTools
    if (!schedule() || gated == null || !preauthorize()) return []
    const approved = new Set(proposedAutoApprove())
    if (approved.size === 0) return []
    return [
      ...new Set(
        gated.filter((tool) => !approved.has(tool)).map((n) => toolAction(n, t))
      ),
    ]
  })

  // The spec actually sent on Apply: the proposal as-is, or with every step's
  // pre-authorization stripped when the user declined it.
  const specToApply = (edited?: RecipeWriteSpec): RecipeWriteSpec => {
    // The plan goes with the save, as it does from the Workflows editor. The
    // backend keeps it only while it still assembles into these steps.
    const plan = props.proposal.plan as WorkflowPlan | null | undefined
    const drafted = edited ?? (spec() as RecipeWriteSpec)
    const allowCardOverrides = !drafted.runsInChat
    const explicitOwner = allowCardOverrides
      ? (writeSpecOwner(edited) ?? displayedOwner())
      : undefined
    // On create proposals, always send the exact owner and output destination
    // displayed on the card so the saved workflow matches what the user sees.
    // On legacy update proposals lacking an owner/routing in the spec and with
    // no override, omit them so an unrelated edit preserves existing settings.
    const chosenOwner = allowCardOverrides
      ? (explicitOwner ??
        (isUpdate() ? undefined : { agentId: "main", agentUserId: "" }))
      : undefined
    const chosenOwnerAgentId = allowCardOverrides
      ? chosenOwner?.agentId?.trim() || ""
      : writeSpecOwnerAgentId(drafted)
    const chosenRouting = allowCardOverrides
      ? (edited?.outputRouting ??
        displayedRouting() ??
        (isUpdate() ? undefined : normalizeWorkflowRouting(undefined)))
      : undefined
    const {
      owner: _legacyOwner,
      ownerAgentId: _draftOwnerAgentId,
      ...restDrafted
    } = drafted
    const withRouting: RecipeWriteSpec = {
      ...restDrafted,
      ...(chosenOwnerAgentId ? { ownerAgentId: chosenOwnerAgentId } : {}),
      ...(chosenRouting ? { outputRouting: chosenRouting } : {}),
    }
    const base = plan ? { ...withRouting, plan } : withRouting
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
    ...(saveKey() ? { idempotencyKey: `${saveKey()}:schedule` } : {}),
    executionMode: "recipe",
    recipeId,
    goal: "",
    script: "",
    triggerType: s.runMode,
    cronExpr: s.runMode === "cron" ? (s.cronExpr ?? "") : "",
    runAt: s.runMode === "once" && s.runAt ? s.runAt : null,
    timezone: s.timezone || "UTC",
    ...(s.clearLimit
      ? { maxRuns: 0, expiresAt: null, clearRunBudget: true as const }
      : {
          ...(typeof s.maxRuns === "number" && Number.isFinite(s.maxRuns)
            ? { maxRuns: Math.max(0, Math.floor(s.maxRuns)) }
            : {}),
          ...(s.expiresAt != null ? { expiresAt: s.expiresAt } : {}),
        }),
  })

  // The server decision outbox durably resumes the original chat. Authoring
  // intentionally does not call reportOutcome again; that generic client wake
  // remains for ordinary cards whose save path does not own this outbox.
  const adoptAuthoringDecision = (decision: WorkflowAuthoringDecision) => {
    const key = progressKey()
    if (key && ["applied", "dismissed", "superseded"].includes(decision.status))
      retireAuthoringScope(key)
    if (decision.status === "applied" && decision.recipeId) {
      const saved = {
        recipeId: decision.recipeId,
        automationId: decision.automationId,
      }
      // The actor/operation-scoped shared entry owns this receipt. Keeping a
      // second unscoped local copy would leak it across reused card scopes.
      setState("applied", saved)
      return true
    }
    if (decision.status === "dismissed") {
      setState("cancelled")
      return false
    }
    if (decision.status === "applying") {
      // This is the ledger's state, not a local in-flight request. Do not
      // retain it as session progress: a rollback may restore pending later.
      // The approval is durable. Close a submitted editor while the card
      // follows the server decision; a retry uses these same stored edits.
      return true
    }
    return false
  }

  const dispatchAuthoringDecision = async (
    request: WorkflowAuthoringDecisionRequest,
    preserveIntent = false
  ): Promise<boolean> => {
    const operationId = props.proposal.authoringOperationId
    if (
      !operationId ||
      authoringRequestPending() ||
      retiredAuthoringScopes.has(progressKey() ?? "")
    )
      return false
    const attempt = beginAuthoringAttempt(operationId, request, preserveIntent)
    setLocalError("")
    flush()
    try {
      const sending = decideAuthoring(
        operationId,
        JSON.parse(attempt.requestJSON)
      )
      // Late callbacks need only attempt identity; the scoped intent owns the
      // replay snapshot and is released as soon as the operation is terminal.
      attempt.requestJSON = ""
      const decision = await waitForAuthoringAttempt(attempt, sending)
      if (!currentAuthoringAttempt(attempt)) return false
      return adoptAuthoringDecision(decision)
    } catch (error) {
      // Even a settled transport failure can leave the server processing this
      // exact intent. Keep it fenced; only its captured request can be retried.
      const operation =
        request.choice === "apply"
          ? t(msg("Couldn't save this workflow"))
          : t(msg("Couldn't save your choice"))
      stallAuthoringAttempt(
        attempt,
        error instanceof AuthoringDecisionTimedOut
          ? ""
          : toUserFacingError(error, t, { operation }).message
      )
      if (error instanceof AuthoringDecisionTimedOut) return false
      if (
        retiredAuthoringScopes.has(attempt.progressKey ?? "") ||
        !currentAuthoringAttempt(attempt)
      )
        return false
      notifyError(error, t, { operation })
      return false
    } finally {
      attempt.requestJSON = ""
      finishAuthoringAttempt(attempt)
    }
  }
  const retryAuthoringIntent = () => {
    if (!canRetryAuthoringIntent()) return
    const intent = authoringIntents().get(progressKey()!)
    if (!intent || intent.operationId !== props.proposal.authoringOperationId)
      return
    return dispatchAuthoringDecision(JSON.parse(intent.requestJSON), true)
  }
  const submitAuthoringApply = (
    edited?: RecipeWriteSpec,
    resume = false
  ): Promise<boolean> => {
    const action = isUpdate()
      ? (props.proposal.scheduleAction ?? "")
      : schedule()
        ? "set"
        : ""
    return dispatchAuthoringDecision(
      {
        choice: "apply",
        ...(resume
          ? {}
          : {
              approval: {
                workflow: specToApply(edited),
                schedule:
                  action === "set" && schedule()
                    ? scheduleSpec(targetRecipeId(), schedule()!)
                    : null,
                scheduleAction: action,
                recipeId: targetRecipeId(),
                recipeUpdatedAt: props.proposal.recipeUpdatedAt ?? undefined,
                automationId: props.proposal.automationId?.trim() ?? "",
                automationUpdatedAt:
                  props.proposal.automationUpdatedAt ?? undefined,
              },
            }),
      },
      resume
    )
  }

  // Ordinary cards save the workflow and schedule, then record the decision.
  // Authoring cards instead commit every write through one server endpoint.
  // onApply saves the workflow and its schedule, then records the decision so
  // it is written into the chat history. `edited` is the spec from the card's
  // Edit form, which applies through this same path. Resolves false on failure
  // so the edit form can stay open.
  const onApply = async (edited?: RecipeWriteSpec): Promise<boolean> => {
    if (statusBlocked() || decisionPending()) return false
    if (state() === "cancelled") return false
    if (state() === "superseded") return false
    if (state() === "applied") return true
    if (props.proposal.authoringOperationId) return submitAuthoringApply(edited)
    // The card changes shape twice (Creating…, then the live workflow card)
    // and the chat refetches; the feed's scroll anchoring keeps it in place.
    setState("applying")
    flush()
    try {
      const key = saveKey()
      const body = specToApply(edited)
      // An edit replaces a workflow that already exists, so there is nothing to
      // make idempotent by key — the PATCH is idempotent by target. A repeat
      // Apply just writes the same spec again.
      const created = isUpdate()
        ? await updateMutation.mutate({ id: targetRecipeId(), spec: body })
        : await mutation.mutate(key ? { ...body, idempotencyKey: key } : body)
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
                  "Steps updated, but the schedule could not be changed: {{detail}}. Adjust it in Settings → Workflows."
                ),
                { detail }
              )
            : t(
                msg(
                  "Workflow created, but the schedule could not be set: {{detail}}. Add it in Settings → Workflows."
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
      const decision = {
        status: "applied" as const,
        recipeId: created.id,
        ...(automationId ? { automationId } : {}),
      }
      const title = spec().name
      setState("applied", saved)
      void Promise.resolve(recordDecision(props.idempotencyKey, decision)).then(
        () => reportOutcome("applied", title)
      )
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

  const onDismiss = async () => {
    if (
      statusBlocked() ||
      decisionPending() ||
      state() === "applied" ||
      state() === "superseded"
    )
      return
    const title = spec().name
    if (props.proposal.authoringOperationId) {
      await dispatchAuthoringDecision({ choice: "dismiss" })
    } else {
      setState("cancelled")
      void Promise.resolve(
        recordDecision(props.idempotencyKey, { status: "dismissed" })
      ).then(() => reportOutcome("dismissed", title))
    }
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
    const summary =
      cronSummary(s) ??
      s.summary ??
      (s.runMode === "event"
        ? t(msg("Runs when an event arrives"))
        : t(msg("Runs on a schedule")))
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
    return (s.recurring ?? (s.runMode === "cron" || s.runMode === "event"))
      ? "recurring"
      : "once"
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
          const created = await createAutomation.mutate(
            scheduleSpec(recipeId, s)
          )
          return created.id
        }
        return ""
      case "update":
        if (s) {
          await updateAutomation.mutate({
            id: automationId,
            spec: scheduleSpec(recipeId, s),
          })
        }
        return automationId
      case "delete":
        await deleteAutomation.mutate(automationId)
        return ""
    }
    return automationId
  }

  // Once applied, the workflow exists: the card stops showing the proposal
  // and shows the saved workflow instead, read live, so a card scrolled back
  // to (or reloaded from history) says whether it is active, paused or
  // deleted, and leads with Open. The proposal's steps are on its page.
  // The workflow as sentences, when the backend sent them. They say what the
  // proposal's own steps do, so once those are edited on the card the step
  // list is the true reading again.
  const outline = createMemo(() =>
    liveOffer()?.ready ? [] : (props.proposal.outline ?? [])
  )
  const outlineHeadingId = createUniqueId()

  // An edit the backend already saved (see `previous`). The lists this card
  // reads were fetched before it, so they are read again.
  const previous = () => props.proposal.previous ?? null
  onSettled(() => {
    if (!previous()) return
    void queryClient.invalidateQueries({ queryKey: ["recipes"] })
    void queryClient.invalidateQueries({
      queryKey: ["recipe", targetRecipeId()],
    })
    void queryClient.invalidateQueries({ queryKey: ["automations"] })
  })
  // Undo puts back the schedule (when the edit changed it) and the steps,
  // through the same writes an edit makes. `current` is the schedule row the
  // workflow has now, from the live card.
  //
  // The schedule goes first. Writing the steps is what moves the workflow's
  // updatedAt, and with it takes Undo off the card, so it is the last thing
  // done: if either write fails, Undo is still there to finish the job, and
  // the schedule, once back, is not written a second time.
  let scheduleRestored = false
  const onUndo = async (currentAutomationId?: string): Promise<boolean> => {
    const prev = previous()
    const recipeId = targetRecipeId()
    if (!prev || !recipeId) return false
    try {
      // `previous` leaves the steps out when the edit changed only the
      // schedule: the steps to keep are then the card's own. (With nothing
      // at all to put back there is no Undo: see canUndoEdit.)
      const earlier = (prev.spec ?? props.proposal.spec) as RecipeWriteSpec
      if (prev.scheduleChanged && !scheduleRestored) {
        const was = prev.schedule
        const row = currentAutomationId?.trim() || ""
        if (was) {
          const restored: AutomationWriteSpec = {
            ...scheduleSpec(recipeId, was),
            name: earlier.name,
          }
          // Its own key, not Apply's: a retry of this Undo whose first
          // attempt did land must not make a second schedule. A card with no
          // key of its own is named by the edit it undoes.
          const undoOf =
            saveKey() ??
            `${recipeId}:${props.proposal.appliedAt ?? outlineHeadingId}`
          restored.idempotencyKey = `${undoOf}:undo`
          if (row) await updateAutomation.mutate({ id: row, spec: restored })
          else await createAutomation.mutate(restored)
        } else if (row) {
          await deleteAutomation.mutate(row)
        }
        scheduleRestored = true
      }
      await updateMutation.mutate({
        id: recipeId,
        spec: prev.plan
          ? { ...earlier, plan: prev.plan as WorkflowPlan }
          : earlier,
      })
      return true
    } catch {
      // The mutation hooks have already said what went wrong.
      return false
    }
  }

  // Undo needs something to put back: the earlier steps, plan or schedule.
  const canUndoEdit = () => {
    const prev = previous()
    return !!prev && (!!prev.spec || !!prev.plan || !!prev.scheduleChanged)
  }

  const appliedCard = createMemo((): WorkflowCardData | null => {
    if (state() !== "applied") return null
    const saved = savedWorkflow()
    if (!saved) return null
    const s = schedule()
    return {
      kind: "workflow_card",
      recipeId: saved.recipeId,
      overlappingRunIds: runReceipt()?.overlappingRunIds,
      automationId: saved.automationId,
      name: spec().name,
      kgId: workflowKgId(),
      description: spec().description || undefined,
      schedule: s
        ? (cronSummary(s) ??
          s.summary ??
          (s.runMode === "event" ? t(msg("When an event arrives")) : undefined))
        : undefined,
      state: saved.automationId || s ? "active" : "manual",
    }
  })

  const proposalView = (
    <Show
      when={!editing()}
      fallback={
        <div class={cn("my-2", cardBox)}>
          <Errored
            fallback={
              <p role="alert" class="text-sm text-muted-foreground">
                <T>Couldn't load the editor. Reload to try again.</T>
              </p>
            }
          >
            <Loading
              fallback={
                <p role="status" class="text-sm text-muted-foreground">
                  <T>Opening the editor…</T>
                </p>
              }
            >
              <RecipeForm
                initialSpec={spec() as RecipeWriteSpec}
                autosave={false}
                onSubmit={async (edited) => {
                  if (!(await onApply(edited))) {
                    throw new Error(
                      state() === "cancelled"
                        ? t(
                            msg(
                              "This workflow was dismissed. Close the editor to see its status."
                            )
                          )
                        : errorMsg() ||
                            t(msg("Could not save your choice. Try again."))
                    )
                  }
                }}
                onDone={() => setEditing(false)}
              />
            </Loading>
          </Errored>
        </div>
      }
    >
      <div class={cn("my-2", cardBox)}>
        <div class="flex items-start gap-3">
          <Workflow size={18} class="mt-0.5 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <h3 class={cardTitle}>{spec().name}</h3>
            <Show when={spec().description}>
              <p class="text-sm text-muted-foreground">{spec().description}</p>
            </Show>
            <p class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <Show when={outline().length === 0}>
                <Plural n={steps().length} one="1 step" other="{n} steps" />
                <span aria-hidden="true">·</span>
              </Show>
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

            <Show when={isUpdate() && props.proposal.changeSummary}>
              <p class="mt-2 text-sm" data-workflow-change>
                {props.proposal.changeSummary}
              </p>
            </Show>

            {/* What the template still needs, connected right here — no trip
                to Settings. Create waits until it's in. */}
            <Show
              when={
                missing().length > 0 &&
                (state() === "pending" || state() === "error")
              }
            >
              <div
                ref={(el) => (connectBox = el)}
                class="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
              >
                <p class="text-sm font-medium text-amber-700 dark:text-amber-300">
                  <T>Connect to use this workflow</T>
                </p>
                <div class="mt-2 flex flex-wrap gap-2">
                  <For each={missing()}>
                    {(req) => <ConnectAppButton requirement={req} size="sm" />}
                  </For>
                </div>
              </div>
            </Show>
            <Show when={enhancements().length > 0 && state() === "pending"}>
              <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
                <For each={enhancements()}>
                  {(e) => (
                    <span class="flex items-center gap-1.5">
                      <span>
                        {t(msg("Optional: {{app}} {{why}}"), {
                          app: e.app,
                          why: e.why ?? "",
                        })}
                      </span>
                      <ConnectAppButton requirement={e} size="xs" />
                    </span>
                  )}
                </For>
              </div>
            </Show>

            {/* Declared inputs are the workflow's callable signature: filled in
                right here, saved as its defaults, and used by Run now. */}
            <Show when={inputs().length > 0}>
              <div class="mt-3 grid gap-3 sm:grid-cols-2">
                <For each={inputs()}>
                  {(p) => (
                    <Show
                      when={!isTypedInput(p)}
                      fallback={
                        <div
                          class="sm:col-span-2"
                          ref={(el) => inputFields.set(p.name, el)}
                        >
                          <GenUIField
                            input={toGenUIInput(p)}
                            values={draftFor(p).values}
                            otherText={draftFor(p).otherText}
                            error={typedError(p)}
                            invalid={isMissingInput(p)}
                            disabled={decisionPending()}
                            onChange={(values) => setDraft(p, { values })}
                            onOtherChange={(otherText) =>
                              setDraft(p, { otherText })
                            }
                          />
                        </div>
                      }
                    >
                      <label
                        class={fieldStack}
                        ref={(el) => inputFields.set(p.name, el)}
                      >
                        <span class={cn(fieldLabel, "text-foreground")}>
                          {inputLabel(p)}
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
                        <Input
                          class="min-h-11 md:min-h-9"
                          value={textFor(p)}
                          placeholder={p.description || undefined}
                          disabled={decisionPending()}
                          aria-required={p.required ? "true" : undefined}
                          aria-invalid={isMissingInput(p) ? "true" : undefined}
                          onInput={(e) =>
                            setInputText((prev) => ({
                              ...prev,
                              [p.name]: e.currentTarget.value,
                            }))
                          }
                        />
                        <Show when={p.description}>
                          <span class={helperText}>
                            {p.description}
                            <Show when={p.type === "array"}>
                              {" "}
                              <T>(separate with commas)</T>
                            </Show>
                          </span>
                        </Show>
                      </label>
                    </Show>
                  )}
                </For>
              </div>
            </Show>

            {/* Graph proposals render the flow itself, read-only: the user can
                see the branches/loops before committing, and clicking Edit
                below opens the same graph in the full editor. */}
            {/* The built workflow, read the way the Workflows page shows it:
                one sentence per thing it does. Repeats and conditions nest,
                so it stands in for the diagram and the step list alike. */}
            <Show when={outline().length > 0}>
              <section class="mt-3" aria-labelledby={outlineHeadingId}>
                <h4 id={outlineHeadingId} class={sectionHeading}>
                  <T>What it does</T>
                </h4>
                <WorkflowOutline
                  class="mt-2"
                  blocks={outline()}
                  aria-labelledby={outlineHeadingId}
                />
              </section>
            </Show>

            <Show when={isGraph() && outline().length === 0}>
              <div
                class={cn("mt-3 overflow-x-auto", insetBox)}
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
            </Show>

            {/* A straight line reads best as a numbered list; a branching flow
                is already fully drawn above, so it gets no second outline. */}
            <Show when={!isGraph() && outline().length === 0}>
              <ol class="mt-3 flex flex-col gap-2">
                <For each={steps()}>
                  {(s, i) => (
                    <li class="flex items-start gap-2 text-sm">
                      <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                        {i() + 1}
                      </span>
                      <div class="min-w-0">
                        <span class="font-medium">{s.name}</span>{" "}
                        <Show when={showTechnicalDetails()}>
                          <span class="text-xs text-primary">
                            {t(stepKindLabel(s.kind))}
                          </span>
                        </Show>
                        {/* An AI step's goal is written for the model; its
                            name says what it does, and Edit shows the rest. */}
                        <Show when={s.kind !== "agentic"}>
                          <p class="line-clamp-2 text-xs text-muted-foreground">
                            {stepDescription(s, t) || nodeSummary(s)}
                          </p>
                        </Show>
                      </div>
                    </li>
                  )}
                </For>
              </ol>
            </Show>

            {/* Informed consent, before anything is created. The tools are named
                explicitly: "runs destructive actions automatically" tells a user
                nothing actionable, while "reads web pages, starts a Ditto Code
                task" lets them judge it (the raw ids are in the tooltip). */}
            <Show when={proposedAutoApprove().length > 0}>
              <div
                data-auto-approve
                class={
                  autoApproveReachesOut()
                    ? "mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
                    : cn("mt-3", insetBox)
                }
              >
                <label class="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    class={[
                      "mt-0.5 size-4 shrink-0",
                      {
                        "accent-amber-600": autoApproveReachesOut(),
                        "accent-primary": !autoApproveReachesOut(),
                      },
                    ]}
                    checked={preauthorize()}
                    disabled={state() !== "pending"}
                    onChange={(e) => setPreauthorize(e.currentTarget.checked)}
                  />
                  <span class="min-w-0">
                    <span
                      class={
                        autoApproveReachesOut()
                          ? "block text-sm font-medium text-amber-700 dark:text-amber-300"
                          : "block text-sm font-medium text-foreground"
                      }
                    >
                      <T>Let it run these without asking each time</T>
                    </span>
                    <span
                      class={
                        autoApproveReachesOut()
                          ? "mt-0.5 block text-xs text-amber-700/90 dark:text-amber-300/90"
                          : "mt-0.5 block text-xs text-muted-foreground"
                      }
                      title={proposedAutoApprove().join(", ")}
                    >
                      {autoApproveLabels().join(", ")}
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
                class="mt-3 flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300"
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
              <div
                class={cn(
                  "mt-3 flex items-start gap-1.5 text-xs text-muted-foreground",
                  insetBox
                )}
              >
                <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                <Show
                  when={stillPauses().length > 0}
                  fallback={
                    <span>
                      <T>
                        This runs on a schedule, and its steps need your
                        approval, so each run will pause until you review it in
                        Settings → Workflows.
                      </T>
                    </span>
                  }
                >
                  <span data-testid="still-pauses">
                    {t(
                      msg(
                        "This runs on a schedule. The box above does not cover everything: each run will pause for your OK before it {{actions}}. You review it in Settings → Workflows."
                      ),
                      { actions: stillPauses().join(", ") }
                    )}
                  </span>
                </Show>
              </div>
            </Show>

            <Show when={implications().length > 0}>
              <div
                data-implications
                class="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
              >
                <div class="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                  <AlertTriangle size={14} />
                  <T>Runs destructive actions automatically</T>
                </div>
                <ul class="mt-1 space-y-0.5 text-xs text-amber-700 dark:text-amber-300">
                  <For each={implications()}>{(line) => <li>{line}</li>}</For>
                </ul>
              </div>
            </Show>

            <Show
              when={
                state() !== "applied" &&
                state() !== "cancelled" &&
                state() !== "superseded" &&
                !spec().runsInChat
              }
            >
              <WorkflowOwnershipFields
                compact
                owner={displayedOwner()}
                outputRouting={displayedRouting()}
                onChangeOwner={setOwnerOverride}
                onChangeRouting={setRoutingOverride}
                disabled={
                  authoringRequestPending() ||
                  decisionPending() ||
                  statusBlocked()
                }
              />
            </Show>

            <Show
              when={state() === "error" || (canResumeAuthoring() && errorMsg())}
            >
              <p class="mt-2 text-xs text-destructive" role="alert">
                {errorMsg()}
              </p>
            </Show>

            {/* Why Save is unavailable, beside it, and the way to each thing
                still needed. Kept in one live region so a field becoming
                needed or filled is announced. */}
            <div aria-live="polite" data-save-guidance>
              <Show
                when={showSetupGuidance()}
                fallback={
                  <Show when={wasBlocked() && state() === "pending"}>
                    <p
                      class="mt-3 flex items-center gap-1 text-sm text-muted-foreground"
                      data-save-ready
                    >
                      <Check size={14} aria-hidden="true" />
                      <T>Setup complete. You can save this workflow.</T>
                    </p>
                  </Show>
                }
              >
                <div
                  id={saveHelpId}
                  data-save-blocked
                  class={cn(insetBox, "mt-3")}
                >
                  <p class="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <T>Setup incomplete. To save this workflow:</T>
                  </p>
                  <ul class="mt-2 flex flex-wrap gap-2">
                    <For each={setupNeeds()} keyed={(n) => n.key}>
                      {(need) => (
                        <li>
                          <TextAction onClick={() => need().go()}>
                            {need().label}
                          </TextAction>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>
            </div>

            <Show when={statusBlocked()}>
              <p class="mt-2 text-sm text-muted-foreground" role="status">
                <Show
                  when={!!user()?.uid}
                  fallback={<T>Sign in to check this workflow's status.</T>}
                >
                  <Show
                    when={
                      statusQuery.isError ||
                      statusQuery.isRefetchError ||
                      authoringNeedsReconcile()
                    }
                    fallback={<T>Checking workflow status…</T>}
                  >
                    <T>Could not check this workflow's status.</T>{" "}
                    <TextAction onClick={() => void refreshAuthoringStatus()}>
                      <T>Try again</T>
                    </TextAction>
                    <Show when={canRetryAuthoringIntent()}>
                      {" "}
                      <TextAction onClick={() => void retryAuthoringIntent()}>
                        {JSON.parse(
                          authoringIntents().get(progressKey()!)!.requestJSON
                        ).choice === "dismiss" ? (
                          <T>Retry dismissal</T>
                        ) : (
                          <T>Retry saving</T>
                        )}
                      </TextAction>
                    </Show>
                  </Show>
                </Show>
              </p>
            </Show>
            <ActionRow class="mt-3" aria-live="polite">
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
                          <T>Workflow saved</T>
                        )
                      ) : state() === "superseded" ? (
                        <T>Replaced by a newer version below</T>
                      ) : isUpdate() ? (
                        <T>Dismissed</T>
                      ) : (
                        <T>Not saved</T>
                      )}
                    </span>
                    {/* The next step: open its page, or run it now and watch. */}
                    <Show when={state() === "applied" && savedWorkflow()}>
                      <PrimaryAction onClick={openSaved}>
                        <T>Open</T>
                      </PrimaryAction>
                      <SecondaryAction
                        onClick={() => runSaved()}
                        disabled={
                          runNow.isPending || missingInputs().length > 0
                        }
                      >
                        <Show when={runNow.isPending} fallback={<T>Run now</T>}>
                          <Loader2
                            size={14}
                            class="animate-spin motion-reduce:animate-none"
                          />{" "}
                          <T>Starting…</T>
                        </Show>
                      </SecondaryAction>
                    </Show>
                  </>
                }
              >
                <PrimaryAction
                  onClick={() =>
                    void (canResumeAuthoring()
                      ? submitAuthoringApply(undefined, true)
                      : onApply())
                  }
                  disabled={
                    authoringRequestPending() ||
                    (decisionPending() && !canResumeAuthoring()) ||
                    (!canResumeAuthoring() && blocked()) ||
                    statusBlocked()
                  }
                  aria-describedby={
                    showSetupGuidance() ? saveHelpId : undefined
                  }
                >
                  <Show
                    when={state() === "applying" && !canResumeAuthoring()}
                    fallback={
                      <>
                        {/* One label whatever the schedule: the card
                            states when it runs, and the assistant's reply
                            names this button. */}
                        {canResumeAuthoring() ? (
                          <T>Finish saving</T>
                        ) : isUpdate() ? (
                          <T>Update workflow</T>
                        ) : (
                          <T>Save workflow</T>
                        )}
                      </>
                    }
                  >
                    <Loader2
                      size={14}
                      class="animate-spin motion-reduce:animate-none"
                    />{" "}
                    {isUpdate() ? <T>Updating…</T> : <T>Saving…</T>}
                  </Show>
                </PrimaryAction>
                <SecondaryAction
                  onClick={() => setEditing(true)}
                  disabled={
                    authoringRequestPending() ||
                    decisionPending() ||
                    statusBlocked()
                  }
                >
                  <T>Edit</T>
                </SecondaryAction>
                <SecondaryAction
                  onClick={() => void onDismiss()}
                  disabled={
                    authoringRequestPending() ||
                    decisionPending() ||
                    statusBlocked()
                  }
                >
                  <Show
                    when={state() === "dismissing"}
                    fallback={isUpdate() ? <T>Not now</T> : <T>Don't save</T>}
                  >
                    <Loader2
                      size={14}
                      class="animate-spin motion-reduce:animate-none"
                    />{" "}
                    <T>Dismissing…</T>
                  </Show>
                </SecondaryAction>
              </Show>
            </ActionRow>
            <Show when={startedRunId() && savedWorkflow()}>
              <InlineRunStatus
                recipeId={savedWorkflow()!.recipeId}
                runId={startedRunId()}
              />
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )

  return (
    <div
      data-recipe-proposal-card
      data-workflow-authoring-key={
        props.proposal.authoringOperationId && props.recordToChat !== false
          ? decisionKey()
          : undefined
      }
    >
      <Show when={appliedCard()} fallback={proposalView}>
        {(card) => (
          <WorkflowCard
            card={card()}
            applied={isUpdate() ? "updated" : "created"}
            runInputs={inputs().length > 0 ? inputValues() : undefined}
            change={
              isUpdate()
                ? (props.proposal.changeSummary ?? undefined)
                : undefined
            }
            appliedAt={props.proposal.appliedAt ?? undefined}
            onUndo={canUndoEdit() ? onUndo : undefined}
            toolCallId={decisionKey()}
            lastRunId={runReceipt()?.lastRunId ?? undefined}
          />
        )}
      </Show>
    </div>
  )
}

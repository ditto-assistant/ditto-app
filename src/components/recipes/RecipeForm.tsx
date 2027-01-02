import { removesListItem } from "@/lib/doubleClick"
import { useEstimatedCost } from "@/hooks/usePlanCost"
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Braces,
  ChevronDown,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { useQueryClient } from "@tanstack/solid-query"
import {
  CONDITION_OPS,
  type ConditionOp,
  type ConditionOtherwise,
  createRecipe,
  type EdgeKind,
  INPUT_TYPES,
  type InputParam,
  type InputType,
  type NodeControl,
  type NodeKind,
  type Recipe,
  type RecipeEdgeSpec,
  type RecipeStepDraft,
  type RecipeStepSpec,
  type RecipeSynthesis,
  type RecipeWriteSpec,
  type StepCondition,
  synthesizeRecipe,
  updateRecipe,
  VALUELESS_CONDITION_OPS,
} from "@/api/recipes"
import { msg, T, useT } from "@/i18n"
import { useFormDraft } from "@/hooks/useFormDraft"
import {
  type AutomationTool,
  autoRunWithin,
  completeCodeModeScript,
  NO_TOOLS,
} from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import {
  useCreateRecipe,
  useRecipeTools,
  useUpdateRecipe,
} from "@/hooks/useRecipes"
import { CodeModeDocsPanel } from "@/components/automations/CodeModeDocsPanel"
import { CodeModeEditor } from "@/components/automations/CodeModeEditor"
import { CodeModeValidator } from "@/components/automations/CodeModeValidator"
import { ToolAccessMatrix } from "@/components/automations/ToolAccessMatrix"
import {
  ModelPicker,
  priceLabel,
} from "@/components/model-preferences/ModelPicker"
import type { LLMModel } from "@/api/services"
import { AutoModelControl } from "@/components/model-preferences/AutoModelControl"
import { autoModelId, autoModelLabel, stepAutoLevelOf } from "@/lib/autoModel"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { flexiblePlanRestricts } from "@/api/billingResources"
import { isAutoModel } from "@/lib/autoModel"
import { isTEEModel, isTEEModelId } from "@/lib/tee"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useModelsSync } from "@/hooks/useModelsSync"
import { preserveScrollAcross } from "@/lib/preserveScroll"
import { hasErrorStatus } from "@/types/errors"
import { estimateCostPerPrompt } from "@/lib/model-families"
import {
  holdFocusWhileDropped,
  ignoreHeldEnter,
  moveFocusFromPressed,
} from "@/lib/restoreFocusIfDropped"
import { TextAction } from "@/components/workflows/WorkflowActions"
import { suggestNextStepsToSend } from "@/components/workflows/simpleStepSpec"
import { RECIPE_TIPS } from "./recipeTemplates"
import {
  type WorkflowTemplate,
  workflowTemplateCategories,
} from "@/components/workflows/workflowTemplates"
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import {
  type CanvasContext,
  type CanvasEdgeVM,
  type CanvasNodeVM,
  type NodeContext,
  RecipeCanvas,
} from "./RecipeCanvas"
import { computeParallelRewire } from "./recipeParallel"
import {
  type ConditionRead,
  parallelNote,
  planParallel,
} from "./recipeParallelPlan"
import { ContextKeyPicker } from "./ContextKeyPicker"
import {
  CONDITION_OP_LABELS,
  conditionText,
  conditionValueProblem,
} from "./conditionText"
import { planBranch, routesExclusively } from "./recipeBranch"
import { UnknownKeyNote } from "./UnknownKeyNote"
import {
  type DecisionAnswer,
  neverTaken,
  nextDecisionGuard,
} from "./branchReach"
import { DecisionAnswerFields, type FieldRename } from "./DecisionAnswerFields"
import { calledWorkflowText } from "./recipeLabels"
import { renameAnswer } from "./renameAnswer"
import { inputLabel } from "@/components/workflows/workflowInputs"
import { SubWorkflowFields } from "./SubWorkflowFields"
import { missingSubWorkflowInputs, trimmedSources } from "./subWorkflowInputs"
import {
  createWorkflowDirectory,
  knownWorkflow,
  type WorkflowDirectory,
} from "./workflowDirectory"
import { canReach } from "./recipeCanvasLayout"
import {
  decisionFieldsOf,
  decisionGuardKeys,
  decisionGuardProblem,
  decisionGuardValues,
  decisionSchemaProblem,
  isStarterDecisionSchema,
  starterDecisionSchema,
} from "./decisionSchema"
import type { JSX } from "@solidjs/web"

// Rough per-run footprint of one agentic step — enough system/context/tool
// tokens in, a focused result out — used only to PROJECT cost. Actual usage
// varies with the tools a step calls, so the UI labels these as estimates.
const AGENTIC_EST_INPUT_TOKENS = 6000
const AGENTIC_EST_OUTPUT_TOKENS = 900

// stepModel resolves the LLMModel a step is pinned to. Returns undefined for a
// step on Auto (set to Auto, or no model chosen) and until the catalog loads.
function stepModel(step: StepForm, models: LLMModel[]): LLMModel | undefined {
  if (stepAutoLevelOf(step.model)) return undefined
  return models.find((m) => m.name === step.model)
}

// callsAModel: an AI step, or a decision (one model call, no tools). Both run
// on the step's model and cost a model call per run.
const callsAModel = (kind: NodeKind): boolean =>
  kind === "agentic" || kind === "decision"

// runsTools: only an AI step and a script call tools themselves. A router only
// picks a path, a fan-out and a sub-workflow start runs that bring their own,
// and a decision makes one model call with none.
const runsTools = (kind: NodeKind): boolean =>
  kind === "agentic" || kind === "script"

// readsMapping: the steps whose work reads the input mapping. The others read
// what they need from their own fields.
const readsMapping = (kind: NodeKind): boolean =>
  runsTools(kind) || kind === "decision"

const AUTO_COST_LABEL = "Cost depends on the model Auto picks"

// stepCostLabel projects a step's per-run cost. Script steps are deterministic
// (no model), so they're free; agentic steps are estimated from the step's model.
function stepCostLabel(
  step: StepForm,
  models: LLMModel[],
  costText: (dollars: number) => string
): string {
  if (step.kind === "script") return "No model cost"
  // Auto picks the model when the step runs, so there is no price to project.
  // That covers a step with no model chosen, which runs on Auto.
  if (stepAutoLevelOf(step.model)) return AUTO_COST_LABEL
  const m = stepModel(step, models)
  if (!m) return "Cost set by model"
  const cost = estimateCostPerPrompt(
    m,
    AGENTIC_EST_INPUT_TOKENS,
    AGENTIC_EST_OUTPUT_TOKENS
  )
  return cost === 0 ? "Free" : `${costText(cost)} / run (est.)`
}

// runsOtherWork: a step that starts AI work of its own, which has no price to
// project: jobs for a fan-out's items, or another workflow's steps.
const runsOtherWork = (kind: NodeKind): boolean =>
  kind === "fanout" || kind === "subrecipe"

// stepCostNote says what a step without a model picker costs. A fan-out runs AI
// jobs for its items, and a sub-workflow costs what its own steps cost.
function stepCostNote(step: StepForm, t: TranslateFn): string {
  switch (step.kind) {
    case "fanout": {
      const max = step.control?.maxItems
      if (!max || max <= 0) return t(msg("Uses credits for each item."))
      return max === 1
        ? t(msg("Uses credits for each item, up to 1 item."))
        : t(msg("Uses credits for each item, up to {{max}} items."), { max })
    }
    case "subrecipe":
      return t(msg("Cost depends on the workflow this step runs."))
    case "script":
      return t(msg("Script step — deterministic, runs with no model cost."))
    default:
      return t(msg("This step has no model cost."))
  }
}

const csv = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)

// The per-step "Run only if" gate as edited in the form. `enabled` stands in
// for the spec's nullability so the Solid store never branches on null.
interface ConditionForm {
  enabled: boolean
  key: string
  op: ConditionOp
  value: string
  otherwise: ConditionOtherwise
}

const blankCondition = (): ConditionForm => ({
  enabled: false,
  key: "",
  op: "equals",
  value: "",
  otherwise: "skip",
})

const conditionToForm = (c: StepCondition | null | undefined): ConditionForm =>
  c
    ? {
        enabled: true,
        key: c.key ?? "",
        op: (c.op as ConditionOp) ?? "equals",
        value: c.value ?? "",
        otherwise:
          c.otherwise === "stop" || c.otherwise === "skip_run"
            ? c.otherwise
            : "skip",
      }
    : blankCondition()

const conditionToSpec = (c: ConditionForm): StepCondition | undefined =>
  c.enabled && c.key.trim()
    ? {
        key: c.key.trim(),
        op: c.op,
        value: VALUELESS_CONDITION_OPS.has(c.op) ? "" : c.value,
        otherwise: c.otherwise,
      }
    : undefined

// nodeKey generates a stable client-side node key so edges can reference a step
// before it has a persisted id. Editing an existing recipe reuses the step id as
// the key, so its edges round-trip unchanged.
let keyCounter = 0
const nodeKey = () => `n${Date.now().toString(36)}_${keyCounter++}`

interface StepForm {
  key: string
  id?: string
  timeoutSeconds?: number
  maxToolCalls?: number
  maxTurns?: number
  budgetMillicents?: number
  name: string
  kind: NodeKind
  goal: string
  script: string
  model: string
  allowedTools: string
  autoApproveTools: string
  inputMapping: string
  outputKey: string
  // control config for control nodes (fanout/subrecipe), preserved verbatim.
  control: NodeControl | null
  // The fields an AI step promises in its answer (a JSON Schema the backend
  // enforces), preserved verbatim: authored in chat or by synthesis, not here.
  outputSchema: unknown
  // Whether an AI step finishes with suggested next steps, as loaded: true,
  // false, or not said. No control here either; it rides through a save.
  suggestNextSteps?: boolean
  condition: ConditionForm
  onError: "stop" | "continue"
  open: boolean
}

// The name later steps read this step's result by. A router only picks a path,
// so it has none, even when it still carries one from its earlier type.
const resultKey = (s: Pick<StepForm, "kind" | "outputKey">): string =>
  s.kind === "router" ? "" : s.outputKey.trim()

// A step a connection could go to, and whether it runs before the step the
// connection leaves from.
interface StepChoice {
  key: string
  label: string
  runsBefore: boolean
  listedAfter: boolean
}

// EdgeForm is one typed edge as edited in the form; from/to are step keys.
interface EdgeForm {
  from: string
  to: string
  kind: EdgeKind
  guard: ConditionForm
  maxIterations: number
}

// InputParamForm mirrors a declared recipe input; defaultText is the raw editor
// value, coerced to the declared type on save.
interface InputParamForm {
  name: string
  // The label people see. This editor edits the machine name; it carries the
  // label through untouched so a save here never drops it.
  label: string
  type: InputType
  required: boolean
  defaultText: string
  description: string
  // The input as loaded, for what this editor has no field for.
  original?: InputParam
}

// How an input is answered (a choice and its options, a date, a number's
// bounds). It belongs to the type, so it goes when the type is changed.
const keptAnswer = (p: InputParamForm): Partial<InputParam> => {
  const o = p.original
  if (!o || o.type !== p.type) return {}
  return {
    ...(o.kind ? { kind: o.kind } : {}),
    ...(o.options ? { options: o.options } : {}),
    ...(o.allowOther === undefined ? {} : { allowOther: o.allowOther }),
    ...(o.min === undefined ? {} : { min: o.min }),
    ...(o.max === undefined ? {} : { max: o.max }),
  }
}

interface FormState {
  name: string
  description: string
  steps: StepForm[]
  edges: EdgeForm[]
  inputSchema: InputParamForm[]
}

function blankStep(index: number): StepForm {
  return {
    key: nodeKey(),
    name: `Step ${index + 1}`,
    kind: "agentic",
    goal: "",
    script: "",
    model: "",
    allowedTools: "",
    autoApproveTools: "",
    inputMapping: "",
    outputKey: "",
    outputSchema: null,
    control: null,
    condition: blankCondition(),
    onError: "stop",
    open: true,
  }
}

// A stringified JSON object, or "" — used to seed inputMapping/outputSchema.
const jsonToText = (v: unknown): string => {
  if (v == null) return ""
  try {
    return JSON.stringify(v)
  } catch {
    return ""
  }
}

function specToForm(spec: RecipeWriteSpec): FormState {
  const keyOf = new Map<number, string>()
  const steps = (spec.steps ?? []).map((s, i) => {
    const key = s.key || nodeKey()
    keyOf.set(i, key)
    return {
      key,
      id: s.id,
      timeoutSeconds: s.timeoutSeconds,
      maxToolCalls: s.maxToolCalls,
      maxTurns: s.maxTurns,
      budgetMillicents: s.budgetMillicents,
      name: s.name || `Step ${i + 1}`,
      kind: s.kind ?? "agentic",
      goal: s.goal ?? "",
      script: s.script ?? "",
      model: s.model ?? "",
      allowedTools: (s.allowedTools ?? []).join(", "),
      autoApproveTools: (s.autoApproveTools ?? []).join(", "),
      inputMapping: jsonToText(s.inputMapping),
      outputKey: s.outputKey ?? "",
      outputSchema: s.outputSchema ?? null,
      suggestNextSteps: s.suggestNextSteps,
      control: s.control ?? null,
      condition: conditionToForm(s.condition),
      onError: s.onError ?? "stop",
      open: true,
    }
  })
  return {
    name: spec.name ?? "",
    description: spec.description ?? "",
    steps,
    edges: (spec.edges ?? []).map(edgeSpecToForm),
    inputSchema: (spec.inputSchema ?? []).map(inputParamToForm),
  }
}

// draftToForm turns a synthesized recipe draft (agentic generation) into form
// state so the user can review/edit before saving. A graph draft carries step
// keys, typed edges (from/to reference those keys), control nodes, and declared
// inputs — all preserved so the synthesized workflow renders on the canvas
// exactly as designed. A linear draft (no edges) has no keys, so each step gets a
// fresh one.
function draftToForm(d: RecipeSynthesis): FormState {
  const rawSteps = d.steps.length > 0 ? d.steps : [blankStepSpec()]
  // Preserve a draft's own key (graph drafts set one so edges resolve); fall back
  // to a fresh key for keyless (linear) drafts.
  const keyOf = rawSteps.map((s) => s.key || nodeKey())
  return {
    name: d.name,
    description: d.description,
    steps: rawSteps.map((s, i) => ({
      key: keyOf[i],
      name: s.name || `Step ${i + 1}`,
      kind: s.kind,
      goal: s.goal,
      script: s.script,
      model: "",
      allowedTools: (s.allowedTools ?? []).join(", "),
      autoApproveTools: "",
      inputMapping: s.inputMapping ? JSON.stringify(s.inputMapping) : "",
      outputKey: s.outputKey,
      outputSchema: s.outputSchema ?? null,
      suggestNextSteps: s.suggestNextSteps,
      control: s.control ?? null,
      condition: conditionToForm(s.condition),
      onError: s.onError,
      open: i === 0,
    })),
    edges: d.edges.map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      guard: conditionToForm(e.guard),
      maxIterations: e.maxIterations || 0,
    })),
    inputSchema: d.inputSchema.map(inputParamToForm),
  }
}

function blankStepSpec(): RecipeStepDraft {
  return {
    name: "",
    key: "",
    kind: "agentic",
    goal: "",
    script: "",
    outputKey: "",
    control: null,
    allowedTools: [],
    // Nothing is pre-authorized by default; the user opts in explicitly.
    autoApproveTools: [],
    onError: "stop",
    condition: null,
  }
}

function recipeToForm(r: Recipe): FormState {
  // Use the persisted step id as the client key so the recipe's edges (which
  // reference step ids) round-trip through an edit unchanged.
  return {
    name: r.name,
    description: r.description,
    steps: r.steps.map((s, i) => ({
      key: s.id,
      id: s.id,
      timeoutSeconds: s.timeoutSeconds,
      maxToolCalls: s.maxToolCalls,
      maxTurns: s.maxTurns,
      budgetMillicents: s.budgetMillicents,
      name: s.name || `Step ${i + 1}`,
      kind: s.kind,
      goal: s.goal,
      script: s.script,
      model: s.model,
      allowedTools: s.allowedTools.join(", "),
      autoApproveTools: s.autoApproveTools.join(", "),
      inputMapping: jsonToText(s.inputMapping),
      outputKey: s.outputKey,
      outputSchema: s.outputSchema ?? null,
      suggestNextSteps: s.suggestNextSteps,
      control: s.control ?? null,
      condition: conditionToForm(s.condition),
      onError: s.onError,
      open: i === 0,
    })),
    edges: r.edges.map((e) => ({
      from: e.fromStepId,
      to: e.toStepId,
      kind: e.kind,
      guard: conditionToForm(e.guard),
      maxIterations: e.maxIterations || 0,
    })),
    inputSchema: r.inputSchema.map(inputParamToForm),
  }
}

// --- edge + input-param <-> form converters ---

function edgeSpecToForm(e: RecipeEdgeSpec): EdgeForm {
  return {
    from: e.from,
    to: e.to,
    kind: e.kind ?? "seq",
    guard: conditionToForm(e.guard),
    maxIterations: e.maxIterations || 0,
  }
}

function inputParamToForm(p: InputParam): InputParamForm {
  return {
    name: p.name,
    label: p.label ?? "",
    type: p.type,
    required: p.required,
    // A string default shows raw (no JSON quotes) so it round-trips through
    // coerceDefault, which reads a string field verbatim.
    defaultText:
      p.default === undefined
        ? ""
        : typeof p.default === "string"
          ? p.default
          : JSON.stringify(p.default),
    description: p.description ?? "",
    original: p,
  }
}

function coerceDefault(type: InputType, text: string): unknown {
  const t = text.trim()
  if (!t) return undefined
  switch (type) {
    case "number":
      return Number(t)
    case "boolean":
      return t === "true"
    case "object":
    case "array":
      try {
        return JSON.parse(t)
      } catch {
        return t
      }
    default:
      return t
  }
}

function stepToSpec(s: StepForm): RecipeStepSpec {
  const spec: RecipeStepSpec = {
    name: s.name.trim(),
    key: s.key,
    id: s.id,
    timeoutSeconds: s.timeoutSeconds,
    maxToolCalls: s.maxToolCalls,
    maxTurns: s.maxTurns,
    budgetMillicents: s.budgetMillicents,
    kind: s.kind,
    goal: callsAModel(s.kind) ? s.goal : "",
    script: s.kind === "script" ? s.script : "",
    model: s.model.trim(),
    allowedTools: runsTools(s.kind) ? csv(s.allowedTools) : [],
    autoApproveTools: runsTools(s.kind)
      ? autoRunWithin(csv(s.autoApproveTools), csv(s.allowedTools))
      : [],
    outputKey: resultKey(s),
    outputSchema:
      callsAModel(s.kind) && s.outputSchema ? s.outputSchema : undefined,
    suggestNextSteps: suggestNextStepsToSend(s.kind, s.suggestNextSteps),
    // A question has no fields here either; it goes back as it was loaded.
    control:
      isControlKind(s.kind) || s.kind === "ask"
        ? trimmedSources(s.control)
        : null,
    condition: conditionToSpec(s.condition),
    onError: s.onError,
  }
  const mapping = s.inputMapping.trim()
  if (mapping) {
    try {
      spec.inputMapping = JSON.parse(mapping)
    } catch {
      // Left unset; validation surfaces the error before save.
    }
  }
  return spec
}

function isControlKind(k: NodeKind): boolean {
  return k === "fanout" || k === "subrecipe"
}

function toSpec(f: FormState): RecipeWriteSpec {
  const keys = new Set(f.steps.map((s) => s.key))
  // Only keep edges whose endpoints still exist (a step may have been removed).
  const edges: RecipeEdgeSpec[] = f.edges
    .filter((e) => keys.has(e.from) && keys.has(e.to))
    .map((e, i) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      // Only branch/loop_back edges carry a guard; a retyped seq/parallel edge
      // must not ship a stale guard from when it was a branch.
      guard:
        e.kind === "branch" || e.kind === "loop_back"
          ? (conditionToSpec(e.guard) ?? null)
          : null,
      ordinal: i,
      maxIterations: e.kind === "loop_back" ? e.maxIterations : 0,
    }))
  const inputSchema: InputParam[] = f.inputSchema
    .filter((p) => p.name.trim())
    .map((p) => ({
      name: p.name.trim(),
      ...(p.label.trim() ? { label: p.label.trim() } : {}),
      type: p.type,
      required: p.required,
      default: coerceDefault(p.type, p.defaultText),
      description: p.description.trim(),
      ...keptAnswer(p),
    }))
  return {
    name: f.name.trim(),
    description: f.description.trim(),
    steps: f.steps.map(stepToSpec),
    edges,
    inputSchema,
  }
}

// blankEdge builds a default EdgeForm between two step keys.
function blankEdge(from: string, to: string, kind: EdgeKind): EdgeForm {
  return {
    from,
    to,
    kind,
    guard: blankCondition(),
    maxIterations: kind === "loop_back" ? 1 : 0,
  }
}

// restitchEdgesAfterRemoval drops every edge touching a removed step and re-links
// its forward predecessors to its forward successors with seq edges, so deleting
// a middle node keeps the graph connected instead of orphaning the tail. A no-op
// on a linear recipe (no edges).
export function restitchEdgesAfterRemoval(
  edges: EdgeForm[],
  removedKey: string
): EdgeForm[] {
  const preds = edges
    .filter((e) => e.to === removedKey && e.kind !== "loop_back")
    .map((e) => e.from)
  const succs = edges
    .filter((e) => e.from === removedKey && e.kind !== "loop_back")
    .map((e) => e.to)
  const kept = edges.filter((e) => e.from !== removedKey && e.to !== removedKey)
  const has = (from: string, to: string) =>
    kept.some((e) => e.from === from && e.to === to)
  for (const p of preds)
    for (const s of succs)
      if (p !== s && !has(p, s)) kept.push(blankEdge(p, s, "seq"))
  return kept
}

type EdgeEnds = { from: string; to: string }
const edgeId = (e: EdgeEnds) => `${e.from}>${e.to}`

// chainEdges spells out the order a workflow without edges runs in.
const chainEdges = (keys: string[]): EdgeForm[] =>
  keys.slice(1).map((key, i) => blankEdge(keys[i], key, "seq"))

// listSetsOrder: moving a step in the list changes when it runs. True without
// edges, and when the edges only repeat the list order as one plain chain.
export function listSetsOrder(edges: EdgeForm[], keys: string[]): boolean {
  if (edges.length === 0) return true
  if (edges.length !== keys.length - 1) return false
  const seq = new Set(edges.filter((e) => e.kind === "seq").map(edgeId))
  return keys.slice(1).every((key, i) => seq.has(`${keys[i]}>${key}`))
}

// restoreEdgesAfterUndo puts a removed step's connections back. `before` is the
// graph when the step was removed. Connections changed since then stay as they
// are now; only the untouched ones that bridged the gap go.
export function restoreEdgesAfterUndo(
  current: EdgeForm[],
  before: EdgeForm[],
  removedKey: string,
  stepKeys: string[]
): EdgeForm[] {
  const keys = new Set(stepKeys)
  const now = new Map(current.map((e) => [edgeId(e), e]))
  const known = new Set(before.map(edgeId))
  const bridges = new Set(
    restitchEdgesAfterRemoval(before, removedKey)
      .map(edgeId)
      .filter((id) => !known.has(id))
  )
  // In the old order, because a router tries its branches in edge order.
  const restored = before.flatMap((e) => {
    if (e.from === removedKey || e.to === removedKey)
      return keys.has(e.from) && keys.has(e.to) ? [e] : []
    const kept = now.get(edgeId(e))
    return kept ? [kept] : []
  })
  const added = current.filter(
    (e) =>
      !known.has(edgeId(e)) && !(bridges.has(edgeId(e)) && e.kind === "seq")
  )
  return [...restored, ...added]
}

// --- client-side graph validation ---
// Mirrors the backend author-time invariants (pkg/services/recipes/graph.go:
// ValidateGraph + validateNode + concurrentWriteConflict) so a valid-looking
// graph is caught inline, named to the offending node, instead of 400-ing with
// an opaque toast on save.

const MAX_RECIPE_STEPS = 20
const MAX_FANOUT_ITEMS = 50

// Identity translate fallback so validateRecipeGraph keeps returning English
// when called without a live translator (unit tests, non-component callers).
type TranslateFn = ReturnType<typeof useT>
const identityT: TranslateFn = (key, params) =>
  params
    ? key.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match
      )
    : key

const isValidConditionOp = (op: string): boolean =>
  (CONDITION_OPS as readonly string[]).includes(op)

// The minimal node/edge shapes the invariants read — satisfied by both the
// form's write spec (RecipeStepSpec/RecipeEdgeSpec) and static template specs.
interface GraphNodeLike {
  key?: string
  name?: string
  kind: NodeKind
  outputKey?: string
  // A decision's answer shape, which its branch guards must read.
  outputSchema?: unknown
  control?: NodeControl | null
}

interface GraphEdgeLike {
  from: string
  to: string
  kind?: EdgeKind
  guard?: StepCondition | null
  maxIterations?: number
}

export interface GraphValidationError {
  message: string
  // The offending node key, so the canvas can highlight it.
  nodeKey?: string
}

const edgeKind = (e: GraphEdgeLike): EdgeKind => e.kind ?? "seq"

// validateRecipeGraph returns the first violated graph invariant, or null when
// the graph is valid. Empty edges = an implicit linear chain (trivially valid
// topology), but per-node control checks still run.
export function validateRecipeGraph(
  steps: GraphNodeLike[],
  edges: GraphEdgeLike[] | undefined,
  ownRecipeId?: string,
  t: TranslateFn = identityT
): GraphValidationError | null {
  if (steps.length === 0)
    return { message: t(msg("A workflow needs at least one step.")) }
  if (steps.length > MAX_RECIPE_STEPS)
    return {
      message: t(msg("Too many steps (max {{max}})."), {
        max: MAX_RECIPE_STEPS,
      }),
    }

  // Stable internal id per node: the step key, else a positional id for keyless
  // linear steps (whose edges are always empty, so the id stays internal).
  const ids = steps.map((n, i) =>
    n.key && n.key.trim() ? n.key : `__node${i}`
  )
  const nameOf = new Map<string, string>()
  steps.forEach((n, i) => nameOf.set(ids[i], n.name?.trim() || `Step ${i + 1}`))
  const nodeSet = new Set(ids)
  const label = (id: string) => nameOf.get(id) ?? id
  const rawEdges = edges ?? []

  // Dangling endpoints + loop_back bounds.
  for (const e of rawEdges) {
    if (!nodeSet.has(e.from))
      return { message: t(msg("A connection starts from an unknown step.")) }
    if (!nodeSet.has(e.to))
      return { message: t(msg("A connection points to an unknown step.")) }
    if (
      edgeKind(e) === "loop_back" &&
      !(e.maxIterations && e.maxIterations > 0)
    )
      return {
        nodeKey: e.to,
        message: t(
          msg("{{name}}: a loop needs a limit of at least 1 repeat."),
          { name: label(e.to) }
        ),
      }
  }

  // Adjacency: explicit edges, or the implicit linear chain when none are given.
  const out = new Map<string, GraphEdgeLike[]>()
  for (const id of ids) out.set(id, [])
  if (rawEdges.length === 0) {
    for (let i = 0; i + 1 < ids.length; i++)
      out.get(ids[i])!.push({ from: ids[i], to: ids[i + 1], kind: "seq" })
  } else {
    for (const e of rawEdges) out.get(e.from)!.push(e)
  }
  const forwardOut = (id: string) =>
    (out.get(id) ?? []).filter((e) => edgeKind(e) !== "loop_back")

  // Entry: the first node (position order) with no forward in-edge.
  const hasForwardIn = new Set<string>()
  for (const es of out.values())
    for (const e of es) if (edgeKind(e) !== "loop_back") hasForwardIn.add(e.to)
  const entry = ids.find((id) => !hasForwardIn.has(id)) ?? ids[0]

  // Bounded cycles: the seq/branch/parallel sub-graph must be a DAG (loops must
  // use a bounded loop_back edge). Checked first for a clearer message. Named
  // on the step the connection leaves from, since that is where it's changed.
  const back = findForwardCycle(ids, forwardOut)
  if (back) {
    const kind = steps[ids.indexOf(back.from)].kind
    return {
      nodeKey: back.from,
      message: t(
        // A step that picks a path can't loop back.
        routesExclusively(kind)
          ? msg(
              "{{from}} leads back to {{to}}, which runs before it. Choose a later step for that connection, or remove it."
            )
          : msg(
              "{{from}} leads back to {{to}}, which runs before it. Choose a later step for that connection, or change it to loop back."
            ),
        { from: label(back.from), to: label(back.to) }
      ),
    }
  }

  // Reachability from the entry over ALL out-edges (loop_back included).
  const reached = new Set<string>([entry])
  const queue = [entry]
  while (queue.length) {
    const id = queue.shift()!
    for (const e of out.get(id) ?? [])
      if (!reached.has(e.to)) {
        reached.add(e.to)
        queue.push(e.to)
      }
  }
  if (reached.size !== nodeSet.size) {
    const unreached = ids.find((id) => !reached.has(id))
    if (unreached)
      return {
        nodeKey: unreached,
        message: t(
          msg(
            "{{name}} is unreachable from the start (a disconnected step or a second start point)."
          ),
          { name: label(unreached) }
        ),
      }
  }

  // At least one reachable terminal (a run must be able to end). The forward
  // edges have no cycle, so without a terminal some step only loops back: name
  // it, since a step after it is what's missing.
  if (![...reached].some((id) => (out.get(id) ?? []).length === 0)) {
    const looping = ids.find((id) => forwardOut(id).length === 0) ?? entry
    return {
      nodeKey: looping,
      message: t(
        msg(
          "This workflow has no step to end on. Add a step after “{{name}}” to run when the loop is over."
        ),
        { name: label(looping) }
      ),
    }
  }

  // Per-node control checks.
  for (let i = 0; i < steps.length; i++) {
    const err = validateGraphNode(
      steps[i],
      ids[i],
      out.get(ids[i]) ?? [],
      label,
      ownRecipeId,
      t
    )
    if (err) return err
  }

  // Concurrent-writer safety: two nodes that can run in parallel (neither reaches
  // the other over forward edges) must not write the same output key.
  return findConcurrentWriteConflict(steps, ids, forwardOut, label, t)
}

// findForwardCycle detects a cycle over the non-loop_back edges (white/gray/black
// DFS). Returns the edge that closes it, or null when the sub-graph is a DAG.
function findForwardCycle(
  ids: string[],
  forwardOut: (id: string) => GraphEdgeLike[]
): GraphEdgeLike | null {
  const color = new Map<string, number>() // 0 white, 1 gray, 2 black
  let found: GraphEdgeLike | null = null
  const dfs = (id: string): boolean => {
    color.set(id, 1)
    for (const e of forwardOut(id)) {
      const c = color.get(e.to) ?? 0
      if (c === 1) {
        found = e
        return true
      }
      if (c === 0 && dfs(e.to)) return true
    }
    color.set(id, 2)
    return false
  }
  for (const id of ids) if ((color.get(id) ?? 0) === 0 && dfs(id)) return found
  return null
}

// findConcurrentWriteConflict returns the first pair of potentially-concurrent
// nodes writing the same output key, or null. Mirrors the backend
// concurrentPairs (graph.go): two nodes are concurrent only when a FORK ancestor
// (a non-router node with ≥2 forward out-edges) can make both live in the same
// run. Nodes separated ONLY by a ROUTER are mutually exclusive (the router picks
// one branch) and are NOT a conflict — so two router branches computing the same
// output key are allowed, matching the executor.
function findConcurrentWriteConflict(
  steps: GraphNodeLike[],
  ids: string[],
  forwardOut: (id: string) => GraphEdgeLike[],
  label: (id: string) => string,
  t: TranslateFn = identityT
): GraphValidationError | null {
  // Forward closure INCLUDING the root, for each node.
  const closureIncl = (root: string): Set<string> => {
    const seen = new Set<string>([root])
    const stack = [root]
    while (stack.length) {
      const n = stack.pop()!
      for (const e of forwardOut(n))
        if (!seen.has(e.to)) {
          seen.add(e.to)
          stack.push(e.to)
        }
    }
    return seen
  }
  const kindOf = new Map<string, string>()
  steps.forEach((n, i) => kindOf.set(ids[i], n.kind))

  // Mark pairs that can be simultaneously live: for every non-router fork node,
  // the forward closures of any two of its branches are pairwise concurrent.
  const concurrent = new Map<string, Set<string>>()
  const mark = (x: string, y: string) => {
    if (x === y) return
    if (!concurrent.has(x)) concurrent.set(x, new Set())
    concurrent.get(x)!.add(y)
    if (!concurrent.has(y)) concurrent.set(y, new Set())
    concurrent.get(y)!.add(x)
  }
  for (const id of ids) {
    if (routesExclusively(kindOf.get(id) ?? "")) continue // exclusive branches
    const outs = forwardOut(id)
    for (let i = 0; i < outs.length; i++)
      for (let j = i + 1; j < outs.length; j++) {
        const si = closureIncl(outs[i].to)
        const sj = closureIncl(outs[j].to)
        for (const x of si) for (const y of sj) mark(x, y)
      }
  }

  const writers: { id: string; key: string }[] = []
  steps.forEach((n, i) => {
    const k = n.outputKey?.trim()
    if (k) writers.push({ id: ids[i], key: k })
  })
  for (let i = 0; i < writers.length; i++)
    for (let j = i + 1; j < writers.length; j++) {
      const a = writers[i]
      const b = writers[j]
      if (a.key !== b.key) continue
      if (!concurrent.get(a.id)?.has(b.id)) continue
      return {
        nodeKey: b.id,
        message: t(
          msg(
            '{{a}} and {{b}} can run in parallel but both write "{{key}}" — give each a distinct output key.'
          ),
          { a: label(a.id), b: label(b.id), key: a.key }
        ),
      }
    }
  return null
}

// guardValueProblem says which connection's condition has nothing usable to
// compare with, so it could never do what it says.
function guardValueProblem(
  e: GraphEdgeLike,
  label: (id: string) => string,
  t: TranslateFn
): string | null {
  const problem = e.guard ? conditionValueProblem(e.guard, t) : null
  return problem
    ? t(msg("Connection from {{from}} to {{to}}: {{problem}}"), {
        from: label(e.from),
        to: label(e.to),
        problem,
      })
    : null
}

// validateGraphNode enforces per-kind constraints given a node's out-edges. A
// null/undefined guard is an unguarded edge; only routers may branch on guards.
function validateGraphNode(
  node: GraphNodeLike,
  id: string,
  outEdges: GraphEdgeLike[],
  label: (id: string) => string,
  ownRecipeId?: string,
  t: TranslateFn = identityT
): GraphValidationError | null {
  const name = label(id)
  // loop_back guard checks apply to every kind; a loop_back out of a router is
  // meaningless (routers branch, they don't loop).
  for (const e of outEdges) {
    if (edgeKind(e) !== "loop_back") continue
    if (node.kind === "router")
      return {
        nodeKey: id,
        message: t(
          msg(
            "{{name}}: a router can't have a loop-back edge — route with branch edges instead."
          ),
          { name }
        ),
      }
    if (node.kind === "decision")
      return {
        nodeKey: id,
        message: t(
          msg(
            "{{name}}: a decision can't have a loop-back edge — branch on its answer instead."
          ),
          { name }
        ),
      }
    if (e.guard) {
      if (!e.guard.key?.trim())
        return {
          nodeKey: id,
          message: t(msg("{{name}}: a loop-back guard needs a context key."), {
            name,
          }),
        }
      if (!isValidConditionOp(e.guard.op))
        return {
          nodeKey: id,
          message: t(msg("{{name}}: unknown loop-back guard operator."), {
            name,
          }),
        }
      const problem = guardValueProblem(e, label, t)
      if (problem) return { nodeKey: id, message: problem }
    }
  }

  switch (node.kind) {
    case "router": {
      let defaults = 0
      for (const e of outEdges) {
        if (!e.guard) {
          defaults++
          continue
        }
        if (!e.guard.key?.trim())
          return {
            nodeKey: id,
            message: t(msg("{{name}}: a branch guard needs a context key."), {
              name,
            }),
          }
        if (!isValidConditionOp(e.guard.op))
          return {
            nodeKey: id,
            message: t(msg("{{name}}: unknown branch guard operator."), {
              name,
            }),
          }
        const problem = guardValueProblem(e, label, t)
        if (problem) return { nodeKey: id, message: problem }
      }
      if (defaults > 1)
        return {
          nodeKey: id,
          message: t(
            msg(
              "{{name}}: only one way on can go without a condition (now {{defaults}}). Add a condition to the others."
            ),
            { name, defaults }
          ),
        }
      if (outEdges.length === 0)
        return {
          nodeKey: id,
          message: t(
            msg("{{name}}: a router needs at least one branch to route to."),
            { name }
          ),
        }
      return null
    }
    case "decision": {
      // Routes like a router, on its own answer, and may have no branches at
      // all (it only records its answer). Mirrors validateDecisionEdges.
      const key = node.outputKey?.trim() ?? ""
      if (!key)
        return {
          nodeKey: id,
          message: t(
            msg(
              "{{name}}: a decision needs an output key so its branches can read its answer."
            ),
            { name }
          ),
        }
      // Its branches read "<outputKey>.<field>", split on dots, so a dot in
      // the key itself would make every branch read the wrong thing.
      if (key.includes("."))
        return {
          nodeKey: id,
          message: t(
            msg(
              "{{name}}: a decision's output key can't contain a dot (its branches read {{key}}.<field>)."
            ),
            { name, key }
          ),
        }
      const schemaProblem = decisionSchemaProblem(node.outputSchema)
      if (schemaProblem)
        return {
          nodeKey: id,
          message: t(msg("{{name}}: {{problem}}."), {
            name,
            problem: schemaProblem,
          }),
        }
      let defaults = 0
      for (const e of outEdges) {
        if (!e.guard) {
          defaults++
          continue
        }
        const problem = decisionGuardProblem(key, node.outputSchema, e.guard)
        if (problem)
          return {
            nodeKey: id,
            message: t(msg("{{name}}: {{problem}}."), { name, problem }),
          }
        const unusable = guardValueProblem(e, label, t)
        if (unusable) return { nodeKey: id, message: unusable }
      }
      if (defaults > 1)
        return {
          nodeKey: id,
          message: t(
            msg(
              "{{name}}: a decision allows at most one branch without a condition (got {{defaults}})."
            ),
            { name, defaults }
          ),
        }
      return null
    }
    case "fanout": {
      const c = node.control
      if (!c || !c.sourceKey?.trim())
        return {
          nodeKey: id,
          message: t(
            msg(
              "{{name}}: fan-out needs a source list (context key) to map over."
            ),
            { name }
          ),
        }
      if (!c.subGoal?.trim())
        return {
          nodeKey: id,
          message: t(msg("{{name}}: fan-out needs a per-item sub-goal."), {
            name,
          }),
        }
      if (!c.maxItems || c.maxItems <= 0 || c.maxItems > MAX_FANOUT_ITEMS)
        return {
          nodeKey: id,
          message: t(
            msg("{{name}}: fan-out max items must be between 1 and {{max}}."),
            { name, max: MAX_FANOUT_ITEMS }
          ),
        }
      return null
    }
    case "subrecipe": {
      const c = node.control
      if (!c || !c.recipeId?.trim())
        return {
          nodeKey: id,
          message: t(
            msg("{{name}}: a sub-workflow needs a workflow to call."),
            {
              name,
            }
          ),
        }
      if (ownRecipeId && c.recipeId.trim() === ownRecipeId)
        return {
          nodeKey: id,
          message: t(msg("{{name}}: a workflow can't run itself."), {
            name,
          }),
        }
      return null
    }
    default: {
      // agentic / script: a guarded forward edge does nothing (only routers
      // and decisions branch on guards) — reject it so a dead "conditional"
      // edge can't ship.
      for (const e of outEdges)
        if (edgeKind(e) !== "loop_back" && e.guard)
          return {
            nodeKey: id,
            message: t(
              msg(
                "{{name}} can't choose between paths by itself. Draw its connection again and choose “Branch if…” to add a step that can."
              ),
              { name }
            ),
          }
      return null
    }
  }
}

// nodeSummary is the one-line description shown on a canvas node card.
function nodeSummary(
  s: StepForm,
  t: TranslateFn,
  workflowName: (id: string) => string | undefined
): string {
  switch (s.kind) {
    case "agentic":
      return s.goal
    case "script":
      return s.script.split("\n").find((l) => l.trim()) ?? s.script
    case "router":
      return "Routes to the branches wired below"
    case "decision":
      return s.goal
    case "fanout":
      return s.control?.subGoal || "Runs a sub-goal over each item"
    case "subrecipe":
      return calledWorkflowText(s.control?.recipeId, t, workflowName)
    default:
      return ""
  }
}

// conditionLabel summarizes a condition/guard for a chip.
const conditionLabel = (c: ConditionForm, t: TranslateFn): string =>
  c.enabled ? conditionText(c, t) : ""

// stepReads: which of `keys` a step structurally references — its condition,
// input mapping, fan-out source, sub-recipe input map, and explicit
// context.<k>/inputs.<n> uses in a script. Heuristic but precise (no fuzzy prose
// matching), so a highlighted key is one the step genuinely consumes.
function stepReads(s: StepForm, keys: string[]): string[] {
  const refs = new Set<string>()
  const headOf = (k: string) => k.split(".")[0]
  const addByRef = (ref: string) => {
    const h = headOf(ref.trim())
    if (!h) return
    for (const k of keys) if (k === ref.trim() || headOf(k) === h) refs.add(k)
  }
  if (s.condition.enabled && s.condition.key.trim()) addByRef(s.condition.key)
  if (s.inputMapping.trim()) {
    try {
      const m = JSON.parse(s.inputMapping)
      if (m && typeof m === "object")
        for (const v of Object.values(m)) if (typeof v === "string") addByRef(v)
    } catch {
      // invalid JSON — surfaced by validation elsewhere
    }
  }
  if (s.control?.sourceKey) addByRef(s.control.sourceKey)
  if (s.control?.inputMap)
    for (const v of Object.values(s.control.inputMap))
      if (typeof v === "string") addByRef(v)
  const text = `${s.goal}\n${s.script}`
  if (text.trim())
    for (const k of keys) {
      const h = headOf(k)
      if (
        text.includes(`context.${h}`) ||
        text.includes(`context["${h}"]`) ||
        text.includes(`context['${h}']`) ||
        (k.startsWith("inputs.") && text.includes(k))
      )
        refs.add(k)
    }
  return [...refs]
}

// availableContext: keys visible ENTERING each node — declared inputs plus the
// output keys of its ancestors (forward-edge reachability; position order when
// the recipe is linear).
function availableContext(
  steps: StepForm[],
  edges: EdgeForm[],
  inputKeys: string[]
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  if (edges.length === 0) {
    const acc = [...inputKeys]
    for (const s of steps) {
      out[s.key] = [...acc]
      const ok = resultKey(s)
      if (ok) acc.push(ok)
    }
    return out
  }
  const outputOf = new Map(steps.map((s) => [s.key, resultKey(s)]))
  const preds = new Map<string, string[]>()
  for (const e of edges) {
    if (e.kind === "loop_back") continue
    if (!preds.has(e.to)) preds.set(e.to, [])
    preds.get(e.to)!.push(e.from)
  }
  const cache = new Map<string, Set<string>>()
  const ancestors = (key: string): Set<string> => {
    const hit = cache.get(key)
    if (hit) return hit
    const res = new Set<string>()
    cache.set(key, res) // seed early to guard against unexpected cycles
    for (const p of preds.get(key) ?? []) {
      res.add(p)
      for (const a of ancestors(p)) res.add(a)
    }
    return res
  }
  for (const s of steps) {
    const avail = [...inputKeys]
    for (const a of ancestors(s.key)) {
      const ok = outputOf.get(a)
      if (ok) avail.push(ok)
    }
    out[s.key] = avail
  }
  return out
}

const selectClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const optionClass = "bg-background text-foreground"

// RecipeFormHandle is the imperative surface an embedding editor (WorkflowEditor)
// reads instead of RecipeForm persisting on its own: the live write spec and the
// graph's validity. When embedded, RecipeForm owns no name field, no save button,
// no autosave — it is purely the graph editor, and the parent orchestrates save.
export interface RecipeFormHandle {
  // The current write spec (the parent overrides `name`, which it owns).
  spec: () => RecipeWriteSpec
  // The graph as the person has it. `spec` also takes out models their plan or
  // privacy settings rule out, once those have loaded, which is no edit.
  content: () => RecipeWriteSpec
  // The graph validation error, or null. Excludes the name check — the parent
  // owns the name.
  validationError: () => string | null
  // Whether any step has content yet (parent uses this to gate its autosave).
  hasContent: () => boolean
  // Replace the whole graph (steps + edges + inputs) in place — used when the
  // parent regenerates the workflow from a description while the editor is open.
  load: (spec: RecipeWriteSpec) => void
}

/**
 * RecipeForm creates or edits a recipe — an ordered list of steps, each agentic
 * (a natural-language goal) or script (Code Mode). Each step's output threads
 * into later steps via output keys, so users combine flexible reasoning with
 * cheap deterministic steps. Create mode POSTs; edit mode PATCHes.
 *
 * When `embedded`, it renders only the graph body (inputs + flow canvas) — no
 * header, name field, autosave, or save/cancel bar — and reports its live spec
 * and validity to the parent through `onReady`. WorkflowEditor uses this to make
 * the graph editor an in-place expansion of its single page.
 */
export const RecipeForm: Component<{
  recipe?: Recipe
  // Seed create mode from a proposal spec (in-chat create_recipe card).
  initialSpec?: RecipeWriteSpec
  onDone: () => void
  onCreated?: () => void
  // Hand the finished spec to the caller instead of saving it here. The in-chat
  // proposal card uses this so an edited proposal goes through the card's own
  // Apply: the same idempotency key, the proposal's schedule, and a PATCH when
  // the card edits a workflow that already exists. Throw to keep the form open.
  onSubmit?: (spec: RecipeWriteSpec) => Promise<void>
  // Fired when autosave first creates the draft row, so the surface can reflect
  // the new id into the URL and a refresh resumes this in-progress form.
  onDraftId?: (id: string) => void
  // Draft autosave defaults on. Card-embedded editing (an in-chat proposal with
  // no existing entity) sets this false so a Cancel/Dismiss doesn't strand a
  // status:'draft' row created on first edit.
  autosave?: boolean
  // Embedded mode: render only the graph body and hand persistence to the parent
  // (WorkflowEditor). Hides the chrome (header, name, generate/templates, save
  // bar) and disables internal autosave; the parent reads `onReady`.
  embedded?: boolean
  // The workflow being edited, when the parent saves it: it can't call itself.
  ownRecipeId?: string
  // Called once with the imperative handle when embedded.
  onReady?: (handle: RecipeFormHandle) => void
}> = (props) => {
  const t = useT()
  const costText = useEstimatedCost("personal")
  // An existing live recipe is an "edit" (no autosave — don't mutate a live
  // recipe mid-edit). A draft passed in is being "resumed": autosave stays on
  // and submit promotes it. A blank/proposal form is a brand-new draft. isEdit
  // (= editingActive) gates the create-time helpers and the no-autosave rule.
  const editingActive = () => !!props.recipe && props.recipe.status === "active"
  const resuming = () => !!props.recipe && props.recipe.status === "draft"
  const isEdit = editingActive
  // Below Tailwind's `sm` breakpoint the step/edge inspectors render as modal
  // bottom sheets over a scrim; from `sm` up they are static side panels. Only
  // the sheet form is really a dialog, so the roles and the Escape handler are
  // applied conditionally — calling a static side panel aria-modal would lie to
  // a screen reader.
  const isSheet = useMediaQuery("(max-width: 639px)")
  const [f, set] = createStore<FormState>(
    props.recipe
      ? recipeToForm(props.recipe)
      : props.initialSpec
        ? specToForm(props.initialSpec)
        : {
            name: "",
            description: "",
            steps: [blankStep(0)],
            edges: [],
            inputSchema: [],
          }
  )
  const create = useCreateRecipe()
  const update = useUpdateRecipe()
  const pending = () => create.isPending || update.isPending
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  // Recipe authoring is actor-global/Personal Main (RecipeWriteSpec has no workspace binding).
  // Match allowRecipeManualModels, which resolves the personal payer via WithoutPayer.
  const modelBilling = useResourceBilling()
  const modelPrefs = useModelPreferences()
  const teeOnly = () => modelPrefs.preferences?.teeOnly === true
  const models = useModelsSync()
  const isAllowedStepModelInTee = (model: string | undefined) => {
    const trimmed = (model ?? "").trim()
    if (!trimmed || isAutoModel(trimmed)) return true
    const matched = models.allModels().find((m) => m.name === trimmed)
    return matched ? isTEEModel(matched) : isTEEModelId(trimmed)
  }
  const currentSpec = () => {
    const spec = toSpec(f)
    // Pending billing must not erase manual step choices during autosave.
    const snapshot = modelBilling.snapshot()
    const planRestricts =
      !!snapshot && flexiblePlanRestricts(snapshot, "manualModels")
    const enforceTee = teeOnly()
    if (!planRestricts && !enforceTee) return spec
    return {
      ...spec,
      steps: spec.steps.map((step) => {
        if (!step.model || isAutoModel(step.model)) return step
        if (
          planRestricts ||
          (enforceTee && !isAllowedStepModelInTee(step.model))
        ) {
          return { ...step, model: "" }
        }
        return step
      }),
    }
  }
  const queryClient = useQueryClient()

  // Predictive ghost-text completion for script-step editors. stepContext
  // carries the step's own name so the model knows what this step is for;
  // errors and aborts resolve to null (no ghost shown).
  const requestStepCompletion = async (
    prefix: string,
    suffix: string,
    signal: AbortSignal,
    stepContext: string
  ): Promise<string | null> => {
    const uid = user()?.uid
    if (!uid) return null
    const context = [f.name, f.description, stepContext]
      .map((v) => v.trim())
      .filter(Boolean)
      .join(" — ")
    const res = await completeCodeModeScript(
      uid,
      { prefix, suffix, context: context || undefined },
      signal
    )
    return res.err ? null : res.ok.completion || null
  }
  // Autosave is on unless a card embedding this form opts out.
  const autosaveEnabled = () => props.autosave !== false

  // Draft autosave: persist in-progress work as a status:'draft' recipe so it's
  // never lost and shows up in the list to resume later.
  const draft = useFormDraft({
    create: (uid, spec, opts?: Parameters<typeof createRecipe>[2]) => {
      const graph = activeGraph()
      if (!spec.source?.sessionId && !graph.ready) {
        return Promise.resolve({
          err: new Error(t(msg("This space is still loading. Try again."))),
        })
      }
      return createRecipe(
        uid,
        spec,
        graph.kgID ? { ...opts, kgId: graph.kgID } : opts
      )
    },
    update: updateRecipe,
    onDraftCreated: (id) => {
      // The raw create bypasses the mutation hook's cache invalidation, so
      // refresh the list to surface the new draft immediately (not on next poll).
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      props.onDraftId?.(id)
    },
    onDraftLeft: () => queryClient.invalidateQueries({ queryKey: ["recipes"] }),
  })
  // When resuming a draft from the list, autosaves PATCH that same row and submit
  // promotes it (draft → active).
  onSettled(() => {
    if (resuming()) draft.setDraftId(props.recipe!.id)
  })

  // Autosave whenever the form changes — for a new recipe OR a resumed draft
  // (anything that isn't editing an already-live recipe). defer skips the initial
  // run so an untouched blank form never creates an empty draft.
  if (!editingActive() && autosaveEnabled() && !props.embedded) {
    createEffect(
      () => toSpec(f),
      (_, previous) => {
        if (previous !== undefined) draft.autosave(currentSpec())
      }
    )
  }

  const toolsQuery = useRecipeTools()
  // Read the resource only from an effect. A `createMemo` that reads `.data`
  // can register the enclosing editor's Suspense boundary during a query reset,
  // replacing an open inspector and losing its focus/scroll position. Keep the
  // resolved catalog through ordinary same-user refetches; a successful empty
  // response is still authoritative, while an account/auth reset clears it.
  const [retainedToolCatalog, setRetainedToolCatalog] = createStore<
    AutomationTool[]
  >([])
  const toolCatalog = () => retainedToolCatalog
  let toolsUID = user()?.uid
  let lastToolsData: string | undefined
  let toolsDataUID = toolsUID
  createEffect(
    () => ({
      nextUID: user()?.uid,
      error: toolsQuery.error,
      data: toolsQuery.isSuccess ? snapshot(toolsQuery.data) : undefined,
    }),
    ({ nextUID, error, data }) => {
      if (!nextUID || nextUID !== toolsUID) {
        toolsUID = nextUID
        setRetainedToolCatalog(reconcile([], (tool) => tool.name))
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetainedToolCatalog(reconcile([], (tool) => tool.name))
        return
      }
      // Compare content: query data is a stable, reconciled store proxy.
      const version = data && JSON.stringify(data)
      if (
        data === undefined ||
        (version === lastToolsData && nextUID !== toolsDataUID)
      )
        return
      lastToolsData = version
      toolsDataUID = nextUID
      setRetainedToolCatalog(reconcile(data.tools, (tool) => tool.name))
    }
  )
  // Projected per-run cost across all agentic steps (scripts are free). unknown
  // is true when a step has no price to project: it is on Auto (the default for
  // a step with no model chosen), the model catalog is still loading, or it is a
  // fan-out or sub-workflow (otherWork).
  const projectedRunCost = createMemo(() => {
    const catalog = models.allModels()
    let total = 0
    let agentic = 0
    let otherWork = 0
    let unknown = false
    let auto = 0
    for (const s of f.steps) {
      if (runsOtherWork(s.kind)) {
        otherWork++
        unknown = true
        continue
      }
      if (!callsAModel(s.kind)) continue
      agentic++
      if (stepAutoLevelOf(s.model)) auto++
      const m = stepModel(s, catalog)
      if (!m) {
        unknown = true
        continue
      }
      total += estimateCostPerPrompt(
        m,
        AGENTIC_EST_INPUT_TOKENS,
        AGENTIC_EST_OUTPUT_TOKENS
      )
    }
    // Nothing worth adding up: every AI step is on Auto, or the steps that have
    // a price are free next to a step that has none ("≥ Free" says nothing).
    const noTotal = auto === agentic || (otherWork > 0 && total < 0.001)
    return { total, agentic, otherWork, unknown, noTotal }
  })

  // Agentic generation: describe the recipe once and let the model design the
  // full ordered flow (steps synthesized, script steps validated). The draft
  // replaces the current step list for review/edit before saving.
  const [nlDescription, setNlDescription] = createSignal("")
  const [generating, setGenerating] = createSignal(false)
  const [genNote, setGenNote] = createSignal<string | null>(null)
  const generate = async () => {
    const uid = user()?.uid
    const desc = nlDescription().trim()
    if (!uid || !desc) return
    setGenerating(true)
    setGenNote(null)
    const res = await synthesizeRecipe(uid, desc)
    setGenerating(false)
    const data = res.ok
    if (res.err || !data) {
      setGenNote(
        res.err
          ? `Couldn't generate: ${res.err}`
          : "Couldn't generate a workflow."
      )
      return
    }
    const draft = draftToForm(data)
    set((state) => {
      state.name = draft.name
    })
    set((state) => {
      state.description = draft.description
    })
    set((state) => {
      state.steps = draft.steps
    })
    // A synthesized workflow can be a graph — carry its edges + declared inputs
    // so branches/loops/parallel/fan-out render on the canvas as designed.
    set((state) => {
      state.edges = draft.edges
    })
    set((state) => {
      state.inputSchema = draft.inputSchema
    })
    setRemovedSteps([])
    heldAnswerKeys.clear()
    const errs = data.issues.filter((i) => i.severity === "error").length
    setGenNote(
      data.ok
        ? `Drafted ${draft.steps.length} step${draft.steps.length === 1 ? "" : "s"} with ${data.model} — review and edit below, then create.`
        : `Drafted with ${errs} issue${errs === 1 ? "" : "s"} to resolve in the steps below.`
    )
  }

  // Steps taken out, newest last, each with the graph as it was for Undo.
  interface RemovedStep {
    step: StepForm
    title: string
    above: string[]
    below: string[]
    edges: EdgeForm[]
  }
  const [removedSteps, setRemovedSteps] = createSignal<RemovedStep[]>([])
  const lastRemoved = createMemo(() => removedSteps().at(-1))
  const removedNoteId = createUniqueId()
  let undoRemoveEl: HTMLButtonElement | undefined
  let flowEl: HTMLDivElement | undefined
  let cancelFocusHold: (() => void) | undefined
  onCleanup(() => cancelFocusHold?.())

  const removeStep = (i: number, event: MouseEvent) => {
    // Capture the key before the store mutation so we can prune the deleted
    // step's edges. Without this the edges would reference a step that no longer
    // exists (dangling endpoints → save fails), and the tail would orphan.
    const removed = f.steps[i] && snapshot(f.steps[i])
    if (!removed || f.steps.length < 2) return
    const keys = f.steps.map((s) => s.key)
    const entry: RemovedStep = {
      step: removed,
      title: removed.name.trim() || `Step ${i + 1}`,
      above: keys.slice(0, i),
      below: keys.slice(i + 1),
      edges: snapshot(f.edges).map((e) => ({ ...e })),
    }
    setRemovedSteps((all) => [...all, entry])
    set((state) => {
      state.steps = state.steps.filter((_, idx) => idx !== i)
    })
    if (f.edges.length > 0)
      set((state) => {
        state.edges = restitchEdgesAfterRemoval(state.edges, removed.key)
      })
    // The pressed button goes with its step. On a phone its drawer closes too,
    // and lets go of focus only after that.
    flush()
    moveFocusFromPressed(event, { control: undoRemoveEl })
    cancelFocusHold?.()
    cancelFocusHold = holdFocusWhileDropped(() => undoRemoveEl)
  }

  const undoRemoveStep = (event: MouseEvent) => {
    const removed = untrack(lastRemoved)
    if (!removed) return
    const { step, above, below } = removed
    const keys = untrack(() => f.steps.map((s) => s.key))
    const at = keys.findLastIndex((key) => above.includes(key)) + 1
    // A list has no edges of its own. If only one of the two moments had any,
    // spell out the order the other ran in, so that nothing ends up unconnected.
    const current = untrack(() => snapshot(f.edges))
    const isList = current.length === 0 && removed.edges.length === 0
    const before =
      removed.edges.length > 0
        ? removed.edges
        : chainEdges([...above, step.key, ...below])
    const now = current.length > 0 ? current : chainEdges(keys)
    set((state) => {
      state.steps.splice(at, 0, { ...step })
      if (!isList)
        state.edges = restoreEdgesAfterUndo(
          now.map((e) => ({ ...e })),
          before.map((e) => ({ ...e })),
          step.key,
          [...keys, step.key]
        )
    })
    setRemovedSteps((all) => all.slice(0, -1))
    // On a phone, selecting would open the settings drawer over the graph.
    if (!untrack(isSheet)) selectNode(step.key)
    flush()
    cancelFocusHold?.()
    moveFocusFromPressed(event, {
      control: flowEl?.querySelector<HTMLElement>(
        `[data-node-key="${CSS.escape(step.key)}"]`
      ),
    })
  }

  // Edit one field of the selected step. When a step's kind first becomes
  // "fanout", seed its control with real defaults ({maxItems:20, concurrency:4})
  // so the caps actually persist — the display fallback `?? 20` alone left
  // control undefined, which serialized maxItems to 0 and failed validation.
  function setStepField<K extends keyof StepForm>(k: K, v: StepForm[K]) {
    const idx = selectedIndex()
    if (idx < 0) return
    const prevKind = f.steps[idx]?.kind
    set((state) => {
      state.steps[idx][k] = v
      // A new decision starts with an answer to fill in and a name for it,
      // so its branches have something to read; leaving decision drops that
      // answer shape, which would otherwise ride along as an AI step's.
      if (k === "kind" && v === "decision" && prevKind !== "decision") {
        const step = state.steps[idx]
        if (decisionFieldsOf(step.outputSchema).length === 0)
          step.outputSchema = starterDecisionSchema()
        if (!step.outputKey.trim()) {
          // Each decision's answer gets its own name, so branches and later
          // steps can tell two decisions apart.
          const taken = new Set(
            state.steps.map((s) => s.outputKey.trim()).filter(Boolean)
          )
          let key = "decision"
          for (let n = 2; taken.has(key); n++) key = `decision${n}`
          step.outputKey = key
        }
      }
      if (k === "kind" && v !== "decision" && prevKind === "decision") {
        // An AI step keeps an answer shape it was given; the starter one this
        // editor seeded, left as it was, would only make it answer in fields
        // nobody asked for.
        const step = state.steps[idx]
        if (v !== "agentic" || isStarterDecisionSchema(step.outputSchema))
          step.outputSchema = null
      }
      if (k === "kind" && v === "router" && prevKind !== "router") {
        // A router produces no result, so a branch that read this step's
        // would never match again. Its condition is cleared; the router's own
        // checks then ask for the branches to be set again.
        const step = state.steps[idx]
        const answer = step.outputKey.trim()
        if (answer)
          for (const e of state.edges)
            if (
              e.from === step.key &&
              (e.guard.key.trim() === answer ||
                e.guard.key.trim().startsWith(`${answer}.`))
            )
              e.guard = blankCondition()
      }
      if (k === "kind" && v === "fanout") {
        const cur = state.steps[idx].control ?? {}
        state.steps[idx].control = {
          ...cur,
          maxItems: cur.maxItems ?? 20,
          concurrency: cur.concurrency ?? 4,
        }
      }
    })
  }

  // The name a decision's branches still read while its output key is empty or
  // the same as another step's, by step key.
  const heldAnswerKeys = new Map<string, string>()

  // Everything that reads a decision's answer follows a rename, in the steps
  // Undo can bring back too. `key` is the name that answer goes by.
  const renameAnswerOf = (
    stepKey: string,
    key: string,
    renames: FieldRename[]
  ) => {
    if (!key || renames.length === 0) return
    const others = untrack(() =>
      f.steps
        .filter((s) => s.key !== stepKey)
        .map((s) => ({ key: s.key, outputKey: resultKey(s) }))
    )
    const shared = others.some((s) => s.outputKey === key)
    set((state) => {
      for (const { from, to } of renames)
        renameAnswer(state, from, to, shared ? stepKey : undefined)
    })
    setRemovedSteps((all) =>
      all.map((entry) => {
        const { condition, control } = entry.step
        const step = {
          ...entry.step,
          condition: { ...condition },
          control: control && {
            ...control,
            ...(control.inputMap ? { inputMap: { ...control.inputMap } } : {}),
          },
        }
        const edges = entry.edges.map((e) => ({ ...e, guard: { ...e.guard } }))
        const own = shared || resultKey(step) === key ? stepKey : undefined
        for (const { from, to } of renames)
          renameAnswer({ steps: [step], edges }, from, to, own)
        return { ...entry, step, edges }
      })
    )
  }

  const setAnswerFields = (
    schema: Record<string, unknown>,
    renames: FieldRename[]
  ) => {
    const step = f.steps[selectedIndex()]
    if (!step) return
    const key = heldAnswerKeys.get(step.key) ?? step.outputKey.trim()
    setStepField("outputSchema", schema)
    renameAnswerOf(
      step.key,
      key,
      renames.map((r) => ({ from: `${key}.${r.from}`, to: `${key}.${r.to}` }))
    )
  }

  const setOutputKey = (value: string) => {
    const step = f.steps[selectedIndex()]
    if (!step) return
    const from = heldAnswerKeys.get(step.key) ?? step.outputKey.trim()
    setStepField("outputKey", value)
    if (step.kind !== "decision" || !from) return
    const to = value.trim()
    if (!to || f.steps.some((s) => s.key !== step.key && resultKey(s) === to)) {
      heldAnswerKeys.set(step.key, from)
      return
    }
    heldAnswerKeys.delete(step.key)
    renameAnswerOf(step.key, from, [{ from, to }])
  }

  const canMoveSteps = createMemo(() =>
    listSetsOrder(
      f.edges,
      f.steps.map((s) => s.key)
    )
  )
  const moveStep = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= f.steps.length || !canMoveSteps()) return
    set((state) => {
      const steps = state.steps

      const [s] = steps.splice(i, 1)
      steps.splice(j, 0, s)
      if (state.edges.length > 0)
        state.edges = chainEdges(steps.map((step) => step.key))
    })
  }

  // The workflows that Sub-workflow steps call or could call.
  const callsWorkflows = createMemo(() =>
    f.steps.some((s) => s.kind === "subrecipe")
  )
  const directory = createWorkflowDirectory(() =>
    f.steps.flatMap((s) =>
      s.kind === "subrecipe" ? [s.control?.recipeId?.trim() ?? ""] : []
    )
  )
  const ownRecipeId = () => props.recipe?.id ?? props.ownRecipeId

  const validationError = createMemo<string | null>(() => {
    // The parent owns the name when embedded, so don't block on it here.
    if (!props.embedded && !f.name.trim()) return "Recipe name is required."
    if (f.steps.length === 0) return "Add at least one step."
    for (let i = 0; i < f.steps.length; i++) {
      const s = f.steps[i]
      const label = s.name.trim() || `Step ${i + 1}`
      if (s.kind === "agentic" && !s.goal.trim())
        return `${label}: a goal is required.`
      if (s.kind === "decision" && !s.goal.trim())
        return `${label}: a decision needs the question it answers.`
      if (s.kind === "script" && !s.script.trim())
        return `${label}: a script is required.`
      if (readsMapping(s.kind) && s.inputMapping.trim()) {
        try {
          JSON.parse(s.inputMapping)
        } catch {
          return `${label}: input mapping must be valid JSON.`
        }
      }
      if (s.kind === "subrecipe") {
        const called = knownWorkflow(
          directory.find(s.control?.recipeId?.trim())
        )
        const missing = called
          ? missingSubWorkflowInputs(
              s.control,
              called,
              f.steps.flatMap((o) => (o.key === s.key ? [] : [resultKey(o)]))
            )
          : []
        if (missing.length > 0)
          return t(
            msg(
              "{{name}}: the workflow it calls needs a value for “{{input}}”."
            ),
            { name: label, input: inputLabel(missing[0]) }
          )
      }
      if (s.condition.enabled) {
        if (!s.condition.key.trim())
          return `${label}: the run-only-if condition needs a context key.`
        if (
          !VALUELESS_CONDITION_OPS.has(s.condition.op) &&
          !s.condition.value.trim()
        )
          return `${label}: the run-only-if condition needs a value to compare against.`
      }
    }
    // Graph invariants (reachability, bounded cycles, router/fanout/subrecipe
    // shape, concurrent-write safety) — validate the normalized write spec so a
    // seq/parallel edge never carries a stale guard. Surfaced before save so the
    // graph never 400s server-side with an opaque toast.
    const spec = currentSpec()
    const graphErr = validateRecipeGraph(
      spec.steps,
      spec.edges,
      ownRecipeId(),
      t
    )
    if (graphErr) return graphErr.message
    return null
  })

  const save = async (e: Event) => {
    e.preventDefault()
    if (validationError()) return
    try {
      if (props.onSubmit) {
        await props.onSubmit(currentSpec())
      } else if (editingActive()) {
        await update.mutate({ id: props.recipe!.id, spec: currentSpec() })
      } else {
        // New or resuming a draft: freeze autosave and get the draft row's id,
        // then promote that exact row draft→active so the draft becomes the
        // recipe (no duplicate row). Falls back to create if no draft exists yet.
        const id = await draft.stop()
        const spec: RecipeWriteSpec = { ...currentSpec(), status: "active" }
        if (id) {
          await update.mutate({ id, spec })
        } else {
          await create.mutate(spec)
        }
        props.onCreated?.()
      }
      props.onDone()
    } catch {
      // toast handled in the hook; keep the form open to fix input
      draft.resume()
    }
  }

  const applyTemplate = (t: WorkflowTemplate) => {
    const form = specToForm(t.spec as RecipeWriteSpec)
    set((state) => {
      state.name = form.name
    })
    set((state) => {
      state.description = form.description
    })
    set((state) => {
      state.steps = form.steps
    })
    // Carry the template's graph shape — edges (branch/loop/parallel) and
    // declared inputs — onto the canvas; without these a workflow template would
    // load as a flat linear list.
    set((state) => {
      state.edges = form.edges
    })
    set((state) => {
      state.inputSchema = form.inputSchema
    })
    setShowTemplates(false)
    setGenNote(`Loaded the "${t.label}" template — customize the steps below.`)
  }

  const [showTips, setShowTips] = createSignal(false)
  const [showTemplates, setShowTemplates] = createSignal(false)
  // The backend template catalog (the same one the gallery and chat use),
  // resolved against this person's connections.
  const templatesQ = useWorkflowTemplates()
  const allTemplates = createMemo<WorkflowTemplate[]>(() =>
    templatesQ.isSuccess ? templatesQ.data.templates : []
  )
  const categories = createMemo<string[]>(() =>
    workflowTemplateCategories(
      allTemplates(),
      templatesQ.isSuccess ? templatesQ.data.categories : []
    )
  )
  const [pickedCategory, setActiveCategory] = createSignal("")
  const activeCategory = () => pickedCategory() || categories()[0] || ""
  const categoryTemplates = createMemo<WorkflowTemplate[]>(() =>
    allTemplates().filter((t) => t.category === activeCategory())
  )

  // Output keys defined by earlier steps, offered as reference hints downstream
  // (with an earlier decision's answer fields, which a "Run only if" can read).
  const priorOutputKeys = (index: number): string[] =>
    f.steps.slice(0, index).flatMap((s) => {
      const key = resultKey(s)
      if (!key) return []
      return s.kind === "decision"
        ? [key, ...decisionGuardKeys(key, s.outputSchema)]
        : [key]
    })

  // Declared inputs, exposed as `inputs.<name>` context keys.
  const inputKeys = createMemo(() =>
    f.inputSchema
      .map((p) => p.name.trim())
      .filter(Boolean)
      .map((n) => `inputs.${n}`)
  )
  // Context keys visible to the step at `index`: declared inputs + the output
  // keys of earlier steps. Feeds the context-key dropdowns.
  const availableContextKeys = (index: number): string[] => [
    ...inputKeys(),
    ...priorOutputKeys(index),
  ]
  // The full context surface (inputs + every step's output key), for edge guards
  // where position order doesn't bound what a branch/loop can read. A
  // decision's answer fields are offered too ("triage.worth_acting").
  const allContextKeys = createMemo(() => [
    ...inputKeys(),
    ...f.steps.flatMap((s) => {
      const key = resultKey(s)
      if (!key) return []
      return s.kind === "decision"
        ? [key, ...decisionGuardKeys(key, s.outputSchema)]
        : [key]
    }),
  ])
  // "3. Rank importance" label for a step key (for the edge inspector).
  const stepLabelByKey = (key: string): string => {
    const idx = f.steps.findIndex((s) => s.key === key)
    const s = f.steps[idx]
    return s ? `${idx + 1}. ${s.name.trim() || "Step"}` : key
  }

  // A decision's answer, for reading the conditions on its branches.
  const answerOf = (key: string): DecisionAnswer | undefined => {
    const s = f.steps.find((step) => step.key === key)
    return s?.kind === "decision"
      ? { outputKey: s.outputKey, schema: s.outputSchema }
      : undefined
  }
  // Where a step's connections can go. One that already leads to this step runs
  // before it, so only a loop can go back there.
  const branchChoices = (from: string): StepChoice[] => {
    const keys = f.steps.map((s) => s.key)
    const edges = f.edges.length > 0 ? f.edges : chainEdges(keys)
    return keys
      .map((key, i) => ({
        key,
        label: stepLabelByKey(key),
        runsBefore: canReach(edges, key, from),
        listedAfter: i > keys.indexOf(from),
      }))
      .filter((c) => c.key !== from)
  }

  // --- unified canvas state ---
  // The canvas is the single edit surface: click a node to open its inspector,
  // "+" adds a step, dragging a port draws an edge. Selection auto-lands on the
  // first step so opening a recipe shows an editor immediately.
  const [selectedKey, setSelectedKey] = createSignal<string | null>(
    f.steps[0]?.key ?? null
  )
  const [density, setDensity] = createSignal<"canvas" | "compact">("canvas")
  // Context lens on by default so the data flow (inputs → reads → produces) is
  // visible immediately; the toolbar toggle can hide it.
  const [showContext, setShowContext] = createSignal(true)
  const selectedIndex = createMemo(() =>
    f.steps.findIndex((s) => s.key === selectedKey())
  )
  const selectedStep = createMemo(() =>
    f.steps.find((s) => s.key === selectedKey())
  )
  // Edge selection is mutually exclusive with node selection; the key is
  // "from>to". Clicking a node clears it and vice versa.
  const [selectedEdgeKey, setSelectedEdgeKey] = createSignal<string | null>(
    null
  )
  const selectedEdge = createMemo(() => {
    const k = selectedEdgeKey()
    if (!k) return undefined
    const [from, to] = k.split(">")
    return f.edges.find((e) => e.from === from && e.to === to)
  })
  const selectNode = (key: string | null) => {
    setSelectedKey(key)
    setSelectedEdgeKey(null)
  }
  const selectEdge = (from: string, to: string) => {
    setSelectedEdgeKey(`${from}>${to}`)
    setSelectedKey(null)
  }
  // Patch the currently selected edge in place.
  // Whether the inspector can offer Parallel, and what it would disconnect.
  const selectedEdgeParallel = (edge: EdgeForm) => {
    const plan = parallelPlan(edge.from, edge.to)
    return {
      enabled: plan.ok,
      note:
        plan.ok && plan.freedFrom.length > 0
          ? parallelNote(plan, edge.from, edge.to, stepLabelByKey, t)
          : "",
    }
  }

  const patchSelectedEdge = (patch: Partial<EdgeForm>) => {
    const cur = selectedEdge()
    if (!cur) return
    const source = f.steps.find((s) => s.key === cur.from)
    if (patch.kind === "branch" && source && !routesExclusively(source.kind)) {
      const { to, guard } = cur
      const router = branchFrom(cur.from, to, { ...guard })
      // Keep the branch open, so its condition can be filled in.
      selectEdge(router, to)
      return
    }
    if (patch.kind === "parallel") {
      runInParallel(cur.from, cur.to)
      return
    }
    set((state) => {
      state.edges = state.edges.map((e) =>
        e.from === cur.from && e.to === cur.to ? { ...e, ...patch } : e
      ) as EdgeForm[]
    })
  }
  const removeSelectedEdge = () => {
    const cur = selectedEdge()
    if (!cur) return
    removeEdge(cur.from, cur.to)
    setSelectedEdgeKey(null)
  }

  // Auto-open the first step's inspector exactly once (on first mount, so
  // opening a recipe shows an editor immediately). After that, an explicit close
  // (X / scrim tap) MUST stick — re-selecting keys[0] whenever selection is null
  // made the mobile bottom sheet + scrim undismissable. Track an explicit flag
  // so we never auto-reselect after the user has interacted.
  let hasAutoSelected = selectedKey() != null
  createEffect(
    () => ({ keys: f.steps.map((s) => s.key), cur: selectedKey() }),
    ({ keys, cur }) => {
      if (cur && !keys.includes(cur)) {
        // The selected step was deleted/replaced — clear the selection (don't jump
        // to keys[0], which would reopen the inspector the user just dismissed).
        setSelectedKey(null)
      } else if (cur) {
        hasAutoSelected = true
      } else if (!hasAutoSelected && keys.length) {
        hasAutoSelected = true
        setSelectedKey(keys[0])
      }
    }
  )

  // Node/edge display models the canvas renders (presentation-only).
  const nodeVMs = createMemo<CanvasNodeVM[]>(() =>
    f.steps.map((s) => {
      const cost = callsAModel(s.kind)
        ? stepCostLabel(s, models.allModels(), costText).replace(
            " / run (est.)",
            ""
          )
        : undefined
      return {
        key: s.key,
        kind: s.kind,
        name: s.name.trim() || "Untitled step",
        summary: nodeSummary(
          s,
          t,
          (id) => knownWorkflow(directory.find(id))?.name
        ),
        outputKey: resultKey(s) || undefined,
        ifLabel: conditionLabel(s.condition, t) || undefined,
        // The card has room for one short line; the full sentence is its tooltip.
        costLabel:
          runsOtherWork(s.kind) || cost === AUTO_COST_LABEL
            ? t(msg("Cost varies"))
            : cost && cost !== "No model cost"
              ? cost
              : undefined,
        costTitle: runsOtherWork(s.kind)
          ? stepCostNote(s, t)
          : cost === AUTO_COST_LABEL
            ? AUTO_COST_LABEL
            : undefined,
        perItem: s.kind === "fanout",
      }
    })
  )
  const edgeVMs = createMemo<CanvasEdgeVM[]>(() =>
    f.edges
      .filter((e) => e.from && e.to)
      .map((e) => ({
        from: e.from,
        to: e.to,
        kind: e.kind,
        guardLabel: conditionLabel(e.guard, t) || undefined,
        // Full guard so the canvas connect-popover can pre-fill it when the user
        // re-drags an existing connection (avoids silently wiping a branch guard).
        guard: conditionToSpec(e.guard) ?? null,
        maxIterations: e.maxIterations || undefined,
      }))
  )

  // Data-flow model for the Context lens: declared inputs seed context, each
  // node's available/read keys, and who produces each key.
  const contextModel = createMemo<CanvasContext>(() => {
    const inputs = f.inputSchema
      .filter((p) => p.name.trim())
      .map((p) => ({ name: p.name.trim(), type: p.type }))
    const iKeys = inputs.map((i) => `inputs.${i.name}`)
    const available = availableContext(f.steps, f.edges, iKeys)
    const producerOf: Record<string, string> = {}
    for (const s of f.steps) {
      const ok = resultKey(s)
      if (ok) producerOf[ok] = s.key
    }
    const nodes: Record<string, NodeContext> = {}
    for (const s of f.steps) {
      const avail = available[s.key] ?? iKeys
      nodes[s.key] = {
        available: avail,
        reads: stepReads(s, avail),
        produces: resultKey(s) || undefined,
      }
    }
    return { inputs, nodes, producerOf }
  })

  // Insert a step after `afterKey` (or append when null), then select it.
  const addStepAfter = (afterKey: string | null) => {
    const created = blankStep(f.steps.length)
    const graph = f.edges.length > 0
    const lastKey = f.steps[f.steps.length - 1]?.key
    set((state) => {
      const steps = state.steps

      const at = afterKey
        ? steps.findIndex((s) => s.key === afterKey)
        : steps.length - 1
      steps.splice((at < 0 ? steps.length - 1 : at) + 1, 0, created)
    })
    // In an explicit graph a fresh node would be unreachable — chain it from the
    // node it followed (or the last node) with a seq edge.
    if (graph) {
      const src = afterKey ?? lastKey
      if (src)
        set((state) => {
          state.edges = [...state.edges, blankEdge(src, created.key, "seq")]
        })
    }
    selectNode(created.key)
  }

  // The connections as a graph: a linear workflow's chain written out.
  const explicitEdges = (): EdgeForm[] =>
    f.edges.length > 0
      ? f.edges
      : f.steps.slice(1).map((s, i) => blankEdge(f.steps[i].key, s.key, "seq"))

  const conditionReads = createMemo<ConditionRead[]>(() => {
    const read = (step: string, condition: ConditionForm) => {
      const key = condition.enabled ? condition.key.trim() : ""
      if (!key) return []
      return f.steps
        .filter((s) => {
          const result = resultKey(s)
          return result && (key === result || key.startsWith(`${result}.`))
        })
        .map((s) => ({ step, producer: s.key }))
    }
    return [
      ...f.steps.flatMap((s) => read(s.key, s.condition)),
      ...f.edges.flatMap((e) => read(e.from, e.guard)),
    ]
  })

  const parallelPlan = (from: string, to: string) =>
    planParallel(
      explicitEdges(),
      from,
      to,
      (key) => f.steps.find((s) => s.key === key)?.kind,
      blankEdge,
      conditionReads()
    )

  // Start `to` right after `from`, beside the other steps that follow `from`.
  const runInParallel = (from: string, to: string) => {
    const plan = parallelPlan(from, to)
    if (!plan.ok) return
    set((state) => {
      state.edges = plan.edges.map((e) => ({ ...e, guard: { ...e.guard } }))
    })
  }

  // Branch from a step that can't pick a path itself, by way of a router right
  // after it. Returns the key of the router the branch leaves from.
  const branchFrom = (
    from: string,
    to: string,
    guard: ConditionForm
  ): string => {
    const plan = planBranch(
      explicitEdges(),
      from,
      to,
      (key) => f.steps.find((s) => s.key === key)?.kind === "router",
      nodeKey()
    )
    set((state) => {
      if (plan.isNew) {
        const at = state.steps.findIndex((s) => s.key === from)
        state.steps.splice(at + 1, 0, {
          ...blankStep(state.steps.length),
          key: plan.routerKey,
          name: t(msg("Choose a path")),
          kind: "router",
          outputKey: "",
        })
      }
      state.edges = [
        ...plan.edges.map((e) => ({ ...e, guard: { ...e.guard } })),
        ...(plan.isNew ? [blankEdge(from, plan.routerKey, "seq")] : []),
        { ...blankEdge(plan.routerKey, to, "branch"), guard: { ...guard } },
      ]
    })
    return plan.routerKey
  }

  // Draw an edge. A linear recipe is promoted to explicit edges first — the
  // implicit seq chain is materialized so the graph stays fully connected —
  // then the new typed edge is added (or an existing from→to edge is retyped).
  const connectEdge = (
    from: string,
    to: string,
    kind: EdgeKind,
    guard: StepCondition | null,
    maxIterations: number
  ) => {
    const source = f.steps.find((s) => s.key === from)
    if (kind === "branch" && source && !routesExclusively(source.kind)) {
      branchFrom(from, to, conditionToForm(guard))
      return
    }
    if (kind === "parallel") {
      runInParallel(from, to)
      return
    }
    set((state) => {
      const edges = state.edges

      if (edges.length === 0) {
        for (let i = 0; i < f.steps.length - 1; i++) {
          edges.push(blankEdge(f.steps[i].key, f.steps[i + 1].key, "seq"))
        }
      }
      const next: EdgeForm = {
        from,
        to,
        kind,
        guard: conditionToForm(guard),
        maxIterations: kind === "loop_back" ? maxIterations || 1 : 0,
      }
      const idx = edges.findIndex((e) => e.from === from && e.to === to)
      if (idx >= 0) edges[idx] = next
      else edges.push(next)
    })
  }

  const removeEdge = (from: string, to: string) =>
    set((state) => {
      state.edges = state.edges.filter((e) => !(e.from === from && e.to === to))
    })

  // Make the dragged node a PARALLEL step of the target's row: it forks from the
  // target's forward predecessor(s) and rejoins at its forward successor(s), so
  // both run concurrently and reconverge downstream (the layout then renders them
  // side by side on one row). The dragged node's old forward edges are removed
  // and its previous neighbors re-stitched so nothing is orphaned. Same-key
  // output conflicts are caught by the existing graph validation on save.
  const makeParallel = (draggedKey: string, targetKey: string) => {
    set((state) => {
      state.edges = ((prev) => {
        const rewired = computeParallelRewire(
          prev.map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
          f.steps.map((s) => s.key),
          draggedKey,
          targetKey
        )
        if (!rewired) return prev // no-op (self, or target is the entry node)
        // Rebuild EdgeForm[], preserving guard/maxIterations on surviving edges and
        // materializing the rest as blank seq/parallel edges.
        const byPair = new Map(prev.map((e) => [`${e.from}>${e.to}`, e]))
        return rewired.map((r) => {
          const existing = byPair.get(`${r.from}>${r.to}`)
          return existing
            ? { ...existing, kind: r.kind }
            : blankEdge(r.from, r.to, r.kind)
        })
      })(state.edges)
    })
  }

  // Patch one edge in place (identified by its from→to pair). Used by the router
  // panel to retype a branch or edit its guard/loop cap without leaving the step.
  const updateEdge = (from: string, to: string, patch: Partial<EdgeForm>) =>
    set((state) => {
      const edges = state.edges

      const idx = edges.findIndex((e) => e.from === from && e.to === to)
      if (idx >= 0) edges[idx] = { ...edges[idx], ...patch }
    })

  // Re-point an edge to a new target, deduping if an edge to newTo already
  // exists (so retargeting a branch onto an existing one collapses, not clones).
  const retargetEdge = (from: string, oldTo: string, newTo: string) => {
    if (oldTo === newTo) return
    set((state) => {
      const edges = state.edges

      const idx = edges.findIndex((e) => e.from === from && e.to === oldTo)
      if (idx < 0) return
      const dup = edges.some(
        (e, i) => i !== idx && e.from === from && e.to === newTo
      )
      if (dup) edges.splice(idx, 1)
      else edges[idx] = { ...edges[idx], to: newTo }
    })
  }

  // Drag-reorder a step to a new position index (linear recipes).
  const reorderStep = (key: string, toIndex: number) =>
    set((state) => {
      const steps = state.steps

      const from = steps.findIndex((s) => s.key === key)
      if (from < 0) return
      const [moved] = steps.splice(from, 1)
      steps.splice(toIndex, 0, moved)
    })

  // Embedded: hand the parent (WorkflowEditor) the live spec + validity + an
  // in-place loader so it can own name, schedule, save, autosave, and regenerate
  // the graph from a description for the single-page editor.
  onSettled(() => {
    if (!props.embedded) return
    props.onReady?.({
      spec: () => currentSpec(),
      content: () => toSpec(f),
      validationError: () => validationError(),
      hasContent: () =>
        f.steps.some((s) => s.goal.trim() !== "" || s.script.trim() !== ""),
      load: (spec) => {
        const form = specToForm(spec)
        set((state) => {
          state.name = form.name
        })
        set((state) => {
          state.description = form.description
        })
        set((state) => {
          state.steps = form.steps
        })
        set((state) => {
          state.edges = form.edges
        })
        set((state) => {
          state.inputSchema = form.inputSchema
        })
        setRemovedSteps([])
        heldAnswerKeys.clear()
        setSelectedKey(form.steps[0]?.key ?? null)
        setSelectedEdgeKey(null)
      },
    })
  })

  return (
    <Dynamic
      component={props.embedded ? "div" : "form"}
      class="flex flex-col gap-6"
      onKeyDown={ignoreHeldEnter}
      onSubmit={props.embedded ? undefined : save}
      // Leaving any field flushes the pending draft immediately, so autosave
      // doesn't hinge on the trailing debounce (no-op when nothing changed).
      onFocusOut={
        props.embedded
          ? undefined
          : () => {
              if (!editingActive() && autosaveEnabled()) void draft.flush()
            }
      }
    >
      <Show when={!props.embedded}>
        <button
          type="button"
          class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={props.onDone}
        >
          <ArrowLeft size={14} /> Cancel
        </button>

        <h3 class="text-lg font-semibold">
          {editingActive()
            ? "Edit workflow"
            : resuming()
              ? "Resume draft"
              : "New workflow"}
        </h3>
      </Show>

      {/* Autosave notice: this is a draft that persists in the list to resume. */}
      <Show when={!editingActive() && !props.embedded}>
        <p class="text-xs text-muted-foreground">
          {resuming()
            ? "Resuming your saved draft."
            : "Your progress autosaves as a draft."}{" "}
          You can leave anytime and pick it back up from the list.
        </p>
      </Show>

      {/* Persistent warning when a draft autosave failed — never let progress
          silently stop being saved. */}
      <Show
        when={
          !editingActive() &&
          autosaveEnabled() &&
          !props.embedded &&
          draft.lastError()
        }
      >
        <div
          role="alert"
          class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          Couldn't save your draft. Your recent changes aren't stored yet. Check
          your connection; they'll save on the next successful change.
        </div>
      </Show>

      {/* Agentic authoring: describe the whole flow once and let the model
          design the steps. Create mode only; hidden when embedded (the parent
          editor owns the prompt-to-draft bar). */}
      <Show when={!isEdit() && !props.embedded}>
        <div class="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div class="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Sparkles size={14} class="text-primary" />
            Generate a workflow from a description
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Describe what you want to happen. Ditto designs the ordered steps,
            using cheap deterministic scripts where it can and agentic steps
            where it needs to reason. Review and edit everything below before
            creating.
          </p>
          <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <Textarea
              rows={2}
              class="flex-1"
              placeholder="e.g. Every run: fetch my unread emails, summarize the important ones, then save a short digest to my memories."
              value={nlDescription()}
              onInput={(e) => setNlDescription(e.currentTarget.value)}
            />
            <Button
              type="button"
              class="shrink-0 sm:self-end"
              onClick={generate}
              disabled={generating() || !nlDescription().trim()}
            >
              <Show
                when={generating()}
                fallback={
                  <>
                    <Sparkles size={14} />{" "}
                    {f.steps.some((s) => s.goal || s.script)
                      ? "Regenerate"
                      : "Generate"}
                  </>
                }
              >
                <Loader2 size={14} class="animate-spin" /> Designing…
              </Show>
            </Button>
          </div>
          <Show when={genNote()}>
            <p class="mt-1.5 text-[11px] text-muted-foreground">{genNote()}</p>
          </Show>
        </div>
      </Show>

      {/* Quick-start templates + tips (create mode only). Hidden when the form
          was seeded from a template/promotion — the unified Workflows gallery
          already made that choice, so a second picker here would only confuse —
          and when embedded (the parent editor owns starters). */}
      <Show when={!isEdit() && !props.initialSpec && !props.embedded}>
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-3">
            <button
              type="button"
              class="text-xs font-medium text-primary underline hover:decoration-2"
              onClick={() => setShowTemplates((v) => !v)}
            >
              {showTemplates()
                ? "Hide templates"
                : "Or start from a template library"}
            </button>
            <button
              type="button"
              class="text-xs font-medium text-primary underline hover:decoration-2"
              onClick={() => setShowTips((v) => !v)}
            >
              {showTips() ? "Hide tips" : "Tips for strong workflows"}
            </button>
          </div>

          <Show when={showTemplates()}>
            <div class="flex flex-col gap-2 rounded-lg border border-input bg-muted/10 p-3">
              {/* Category tabs (horizontal). */}
              <div class="flex flex-wrap gap-1.5">
                <For each={categories()}>
                  {(c) => (
                    <button
                      type="button"
                      class={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        activeCategory() === c
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:bg-muted/70"
                      }`}
                      onClick={() => setActiveCategory(c)}
                    >
                      {c}
                    </button>
                  )}
                </For>
              </div>
              {/* Template cards for the active category. */}
              <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <For each={categoryTemplates()}>
                  {(t) => (
                    <button
                      type="button"
                      class="flex flex-col gap-0.5 rounded-md border border-border bg-background p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                      onClick={() => applyTemplate(t)}
                    >
                      <span class="text-sm font-medium">{t.label}</span>
                      <span class="text-xs text-muted-foreground">
                        {t.description}
                      </span>
                      <span class="mt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                        {t.spec.steps?.length ?? 0} steps
                        <Show when={!t.ready}>
                          {" · "}
                          <span class="text-amber-700 dark:text-amber-300">
                            {t.missing.map((m) => m.app).join(", ")}
                          </span>
                        </Show>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={showTips()}>
            <ul class="grid grid-cols-1 gap-1 rounded-md border border-input bg-muted/20 p-3 text-xs text-muted-foreground sm:grid-cols-2">
              <For each={RECIPE_TIPS}>
                {(tip) => (
                  <li class="flex gap-1.5">
                    <span class="text-primary">•</span>
                    <span>{tip}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </Show>

      <Section title="Basics">
        <Grid>
          <Show when={!props.embedded}>
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  value={f.name}
                  onInput={(e) =>
                    set((state) => {
                      state.name = e.currentTarget.value
                    })
                  }
                  placeholder="e.g. Morning weather digest"
                />
              )}
            </Field>
          </Show>
          <Field label="Description">
            {(id) => (
              <Input
                id={id}
                value={f.description}
                onInput={(e) =>
                  set((state) => {
                    state.description = e.currentTarget.value
                  })
                }
                placeholder="What this workflow does, in one line"
              />
            )}
          </Field>
        </Grid>
      </Section>

      <Section title={`Inputs (${f.inputSchema.length})`}>
        <p class="text-xs text-muted-foreground">
          Declared parameters make this workflow callable with a signature.
          They're filled on Run now (and by scheduled/chat triggers) and
          readable in steps as <code>inputs.&lt;name&gt;</code>.
        </p>
        <For each={f.inputSchema}>
          {(p, i) => (
            <div class="flex flex-wrap items-end gap-2 rounded-md border border-border p-2">
              <label class="flex flex-col gap-0.5 text-xs">
                <span class="text-muted-foreground">Name</span>
                <input
                  class={selectClass + " w-32"}
                  value={p.name}
                  onInput={(e) =>
                    set((state) => {
                      state.inputSchema[i()].name = e.currentTarget.value
                    })
                  }
                />
              </label>
              <label class="flex flex-col gap-0.5 text-xs">
                <span class="text-muted-foreground">Type</span>
                <select
                  class={selectClass}
                  value={p.type}
                  onChange={(e) =>
                    set((state) => {
                      state.inputSchema[i()].type = e.currentTarget
                        .value as InputType
                    })
                  }
                >
                  <For each={INPUT_TYPES}>
                    {(t) => (
                      <option class={optionClass} value={t}>
                        {t}
                      </option>
                    )}
                  </For>
                </select>
              </label>
              <label class="flex flex-col gap-0.5 text-xs">
                <span class="text-muted-foreground">Default</span>
                <input
                  class={selectClass + " w-28"}
                  value={p.defaultText}
                  placeholder="optional"
                  onInput={(e) =>
                    set((state) => {
                      state.inputSchema[i()].defaultText = e.currentTarget.value
                    })
                  }
                />
              </label>
              <label class="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={p.required}
                  onChange={(e) =>
                    set((state) => {
                      state.inputSchema[i()].required = e.currentTarget.checked
                    })
                  }
                />
                required
              </label>
              <Button
                ref={removesListItem}
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Remove input"
                onClick={() =>
                  set((state) => {
                    state.inputSchema = state.inputSchema.filter(
                      (_, j) => j !== i()
                    )
                  })
                }
              >
                <Trash2 size={14} class="text-destructive" />
              </Button>
            </div>
          )}
        </For>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="w-fit"
          onClick={() =>
            set((state) => {
              state.inputSchema = [
                ...state.inputSchema,
                {
                  name: "",
                  label: "",
                  type: "string" as InputType,
                  required: false,
                  defaultText: "",
                  description: "",
                },
              ]
            })
          }
        >
          <Plus size={15} /> Add input
        </Button>
      </Section>

      <Section
        title={`Flow (${f.steps.length} step${f.steps.length === 1 ? "" : "s"})`}
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-muted-foreground">
            {t(
              msg(
                "Select a step to edit it. Use the + between two steps to add one there."
              )
            )}
          </p>
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <Show
              when={
                projectedRunCost().agentic > 0 ||
                projectedRunCost().otherWork > 0
              }
            >
              <span
                class="rounded-full border border-input bg-muted/30 px-2.5 py-1 text-xs text-muted-foreground"
                title={t(
                  msg(
                    "Estimated model spend per run. Script steps are free. AI steps with a chosen model are projected from it. Steps on Auto are not included, because Ditto picks their model each run. Fan out and sub-workflow steps are not included, because their cost depends on what they run."
                  )
                )}
              >
                <Show
                  when={!projectedRunCost().noTotal}
                  fallback={
                    projectedRunCost().otherWork > 0
                      ? t(msg("Cost varies"))
                      : "Cost depends on the models Auto picks"
                  }
                >
                  {projectedRunCost().unknown ? "≥ " : ""}
                  <span class="font-medium text-foreground">
                    {projectedRunCost().unknown
                      ? costText(projectedRunCost().total).replace("~", "")
                      : costText(projectedRunCost().total)}
                  </span>{" "}
                  / run
                </Show>
              </span>
            </Show>
            {/* Context lens: show each step's incoming context + the key it
                adds, and provenance links for the selected step. */}
            <button
              type="button"
              aria-label="Toggle context flow"
              aria-pressed={showContext() ? "true" : "false"}
              title="Show how context flows through the workflow"
              class={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${
                showContext()
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-input text-muted-foreground"
              }`}
              onClick={() => setShowContext((v) => !v)}
            >
              <Braces size={13} /> Context
            </button>
            <div class="inline-flex rounded-md border border-input p-0.5">
              <button
                type="button"
                aria-label="Canvas view"
                aria-pressed={density() === "canvas" ? "true" : "false"}
                class={`inline-flex items-center justify-center rounded p-1 ${density() === "canvas" ? "bg-muted text-foreground" : "text-muted-foreground"}`}
                onClick={() => setDensity("canvas")}
              >
                <LayoutGrid size={14} />
              </button>
              <button
                type="button"
                aria-label="Compact list view"
                aria-pressed={density() === "compact" ? "true" : "false"}
                class={`inline-flex items-center justify-center rounded p-1 ${density() === "compact" ? "bg-muted text-foreground" : "text-muted-foreground"}`}
                onClick={() => setDensity("compact")}
              >
                <List size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* Inputs banner — the declared inputs that seed the recipe's context
            (shown with the Context lens). */}
        <Show when={showContext() && contextModel().inputs.length > 0}>
          <div class="flex flex-wrap items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
            <span class="font-medium text-primary">Inputs</span>
            <span class="text-muted-foreground">seed the context →</span>
            <For each={contextModel().inputs}>
              {(inp) => (
                <span class="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-primary">
                  inputs.{inp.name}
                  <span class="text-primary/60"> :{inp.type}</span>
                </span>
              )}
            </For>
          </div>
        </Show>

        <Show when={callsWorkflows()}>
          <directory.Source />
        </Show>

        <div
          ref={(el: HTMLDivElement) => {
            flowEl = el
          }}
        >
          <RecipeCanvas
            nodes={nodeVMs()}
            edges={edgeVMs()}
            selectedKey={selectedKey()}
            selectedEdge={selectedEdgeKey()}
            density={density()}
            contextKeys={allContextKeys()}
            context={contextModel()}
            showContext={showContext()}
            onSelect={selectNode}
            onSelectEdge={selectEdge}
            onAddAfter={addStepAfter}
            onConnect={connectEdge}
            onRemoveEdge={removeEdge}
            onReorder={reorderStep}
            onMakeParallel={makeParallel}
            conditionReads={conditionReads()}
          />
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => addStepAfter(null)}
          >
            <Plus size={15} /> Add step
          </Button>
          <span class="text-xs text-muted-foreground">
            {f.edges.length > 0
              ? "Click a connection to edit it, or drag a step's port to add one."
              : "Steps run top to bottom. Drag a step's bottom dot onto another step to branch, loop, or run in parallel."}
          </span>
        </div>

        <Show when={lastRemoved()}>
          {(removed) => (
            <div
              class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
              data-testid="graph-step-removed"
            >
              <span id={removedNoteId} class="min-w-0 break-words">
                {t(msg("Removed {{name}}"), { name: removed().title })}
              </span>
              <TextAction
                ref={(el: HTMLButtonElement) => {
                  undoRemoveEl = el
                }}
                aria-describedby={removedNoteId}
                onClick={undoRemoveStep}
              >
                <T>Undo</T>
              </TextAction>
            </div>
          )}
        </Show>

        {/* Mobile inspectors share the header drawer; desktop inspectors stay
            alongside the workflow canvas. */}
        <Show when={selectedStep()} keyed>
          {(sel) => (
            <ResponsiveInspector
              mobile={isSheet()}
              title={`Step settings: ${sel.name || "Untitled step"}`}
              onClose={() => setSelectedKey(null)}
            >
              <StepInspector
                step={sel}
                index={selectedIndex()}
                total={f.steps.length}
                catalog={toolCatalog()}
                toolsLoading={toolsQuery.isPending}
                toolsError={toolsQuery.isError}
                priorKeys={availableContextKeys(Math.max(0, selectedIndex()))}
                models={models.allModels()}
                outgoing={f.edges.filter((e) => e.from === sel.key)}
                stepChoices={branchChoices(sel.key)}
                contextKeys={allContextKeys()}
                directory={directory}
                ownRecipeId={ownRecipeId()}
                onAddBranch={(to) =>
                  connectEdge(
                    sel.key,
                    to,
                    "branch",
                    sel.kind === "decision"
                      ? nextDecisionGuard(
                          {
                            outputKey: sel.outputKey,
                            schema: sel.outputSchema,
                          },
                          f.edges
                            .filter(
                              (e) => e.from === sel.key && e.kind === "branch"
                            )
                            .map((e) => e.guard)
                        )
                      : null,
                    0
                  )
                }
                onUpdateBranch={(to, patch) => updateEdge(sel.key, to, patch)}
                onRetargetBranch={(oldTo, newTo) =>
                  retargetEdge(sel.key, oldTo, newTo)
                }
                onRemoveBranch={(to) => removeEdge(sel.key, to)}
                onField={setStepField}
                onAnswerFields={setAnswerFields}
                onOutputKey={setOutputKey}
                canMove={canMoveSteps()}
                onRemove={(event) => removeStep(selectedIndex(), event)}
                onMove={(dir) => moveStep(selectedIndex(), dir)}
                onClose={() => setSelectedKey(null)}
                onCompleteScript={requestStepCompletion}
              />
            </ResponsiveInspector>
          )}
        </Show>

        {/* Edge inspector: edit a selected connection's type, guard, loop cap. */}
        <Show when={selectedEdge()} keyed>
          {(edge) => (
            <ResponsiveInspector
              mobile={isSheet()}
              title={`Connection settings: ${stepLabelByKey(edge.from)} to ${stepLabelByKey(edge.to)}`}
              onClose={() => setSelectedEdgeKey(null)}
            >
              <EdgeInspector
                edge={edge}
                fromLabel={stepLabelByKey(edge.from)}
                toLabel={stepLabelByKey(edge.to)}
                contextKeys={allContextKeys()}
                parallel={selectedEdgeParallel(edge)}
                branches={f.edges.filter((e) => e.from === edge.from)}
                decision={answerOf(edge.from)}
                labelOf={stepLabelByKey}
                onChange={patchSelectedEdge}
                onRemove={removeSelectedEdge}
                onClose={() => setSelectedEdgeKey(null)}
              />
            </ResponsiveInspector>
          )}
        </Show>
      </Section>

      <Show when={validationError()}>
        <p class="text-sm text-destructive">{validationError()}</p>
      </Show>

      <Show when={!props.embedded}>
        <div class="flex gap-2">
          <Button type="submit" disabled={pending() || !!validationError()}>
            {pending()
              ? t(msg("Saving…"))
              : isEdit()
                ? t(msg("Save changes"))
                : t(msg("Create workflow"))}
          </Button>
          <Button type="button" variant="outline" onClick={props.onDone}>
            {t(msg("Cancel"))}
          </Button>
        </div>
      </Show>
    </Dynamic>
  )
}

const ResponsiveInspector: Component<{
  mobile: boolean
  title: string
  onClose: () => void
  children: JSX.Element
}> = (props) => (
  <Show when={props.mobile} fallback={<div>{props.children}</div>}>
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent hideCloseButton>
        <DialogTitle class="sr-only">{props.title}</DialogTitle>
        {props.children}
      </DialogContent>
    </Dialog>
  </Show>
)

// StepInspector is the full editor for the selected canvas node: a header
// (kind, reorder, remove, close) plus the step's fields (goal/script, model,
// tools, output key, run-only-if condition, control config). It is the old
// StepCard body, now opened on selection instead of inline in a list.
const StepInspector: Component<{
  step: StepForm
  index: number
  total: number
  catalog: AutomationTool[]
  toolsLoading: boolean
  toolsError: boolean
  priorKeys: string[]
  models: LLMModel[]
  // Router routing controls: this node's outgoing edges + the candidate targets
  // and mutators to edit them without leaving the step (router kind only).
  outgoing: EdgeForm[]
  stepChoices: StepChoice[]
  contextKeys: string[]
  // What a Sub-workflow step can call, and the workflow being edited.
  directory: WorkflowDirectory
  ownRecipeId?: string
  onAddBranch: (to: string) => void
  onUpdateBranch: (to: string, patch: Partial<EdgeForm>) => void
  onRetargetBranch: (oldTo: string, newTo: string) => void
  onRemoveBranch: (to: string) => void
  onField<K extends keyof StepForm>(key: K, value: StepForm[K]): void
  // A decision's answer fields, with the renames its branches follow.
  onAnswerFields: (
    schema: Record<string, unknown>,
    renames: FieldRename[]
  ) => void
  onOutputKey: (value: string) => void
  // False when connections, not the list, decide when each step runs.
  canMove: boolean
  onRemove: (event: MouseEvent) => void
  onMove: (dir: -1 | 1) => void
  onClose: () => void
  onCompleteScript: (
    prefix: string,
    suffix: string,
    signal: AbortSignal,
    stepContext: string
  ) => Promise<string | null>
}> = (props) => {
  const s = () => props.step
  const t = useT()
  const costText = useEstimatedCost("personal")
  const orderNoteId = createUniqueId()
  const [docsOpen, setDocsOpen] = createSignal(false)
  return (
    <div class="rounded-lg border border-primary/40 bg-card shadow-sm">
      <div class="flex items-center gap-2 border-b border-border px-3 py-2">
        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
          {props.index + 1}
        </span>
        <span class="min-w-0 truncate text-sm font-semibold">
          {s().name.trim() || `Step ${props.index + 1}`}
        </span>
        <span class="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] uppercase text-primary">
          {s().kind}
        </span>
        <div class="ml-auto flex shrink-0 gap-0.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Move up"
            aria-label="Move step up"
            aria-describedby={props.canMove ? undefined : orderNoteId}
            disabled={!props.canMove || props.index <= 0}
            onClick={() => props.onMove(-1)}
          >
            <ArrowUp size={14} />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Move down"
            aria-label="Move step down"
            aria-describedby={props.canMove ? undefined : orderNoteId}
            disabled={!props.canMove || props.index === props.total - 1}
            onClick={() => props.onMove(1)}
          >
            <ArrowDown size={14} />
          </Button>
          <Button
            ref={removesListItem}
            type="button"
            size="sm"
            variant="ghost"
            title="Remove step"
            aria-label="Remove step"
            disabled={props.total === 1}
            onClick={props.onRemove}
          >
            <Trash2 size={14} class="text-destructive" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Close editor"
            aria-label="Close editor"
            onClick={props.onClose}
          >
            <X size={14} />
          </Button>
        </div>
      </div>

      <div class="flex flex-col gap-3 p-3">
        <Show when={!props.canMove}>
          <p id={orderNoteId} class="text-xs text-muted-foreground">
            {t(
              msg(
                "Connections set the order of these steps. To run this step earlier or later, change its connections."
              )
            )}
          </p>
        </Show>
        <Grid>
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                value={s().name}
                onInput={(e) => props.onField("name", e.currentTarget.value)}
              />
            )}
          </Field>
          <Field label="Type">
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={s().kind}
                onChange={(e) =>
                  props.onField("kind", e.currentTarget.value as NodeKind)
                }
              >
                <option class={optionClass} value="agentic">
                  Agentic (natural-language goal)
                </option>
                <option class={optionClass} value="script">
                  Script (Code Mode)
                </option>
                <option class={optionClass} value="router">
                  Router (branch on a condition)
                </option>
                <option class={optionClass} value="decision">
                  Decision (ask a model, branch on its answer)
                </option>
                <option class={optionClass} value="fanout">
                  Fan out (run a sub-goal over a list, in parallel)
                </option>
                <option class={optionClass} value="subrecipe">
                  Sub-workflow (call another workflow)
                </option>
              </select>
            )}
          </Field>
        </Grid>

        <Show when={s().kind === "decision"}>
          <Field
            label="Question"
            hint="One question the model answers from what earlier steps found. It has no tools; gather what it needs in an earlier step."
          >
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                placeholder="e.g. Is this report worth acting on? Say whether, why, and which kind it is."
                value={s().goal}
                onInput={(e) => props.onField("goal", e.currentTarget.value)}
              />
            )}
          </Field>
          <DecisionAnswerFields
            outputKey={s().outputKey}
            schema={s().outputSchema}
            onChange={props.onAnswerFields}
            selectClass={selectClass}
            optionClass={optionClass}
          />
        </Show>

        <Show when={s().kind === "router" || s().kind === "decision"}>
          <RouterBranchesEditor
            branches={props.outgoing}
            stepChoices={props.stepChoices}
            contextKeys={props.contextKeys}
            decision={
              s().kind === "decision"
                ? { outputKey: s().outputKey, schema: s().outputSchema }
                : undefined
            }
            onAdd={props.onAddBranch}
            onUpdate={props.onUpdateBranch}
            onRetarget={props.onRetargetBranch}
            onRemove={props.onRemoveBranch}
          />
        </Show>

        <Show when={s().kind === "fanout"}>
          <FanoutControlFields
            control={s().control}
            priorKeys={props.priorKeys}
            contextKeys={props.contextKeys}
            onChange={(c) => props.onField("control", c)}
          />
        </Show>

        <Show when={s().kind === "subrecipe"}>
          <SubWorkflowFields
            control={s().control}
            directory={props.directory}
            ownRecipeId={props.ownRecipeId}
            priorKeys={props.priorKeys}
            contextKeys={props.contextKeys}
            selectClass={selectClass}
            optionClass={optionClass}
            onChange={(c) => props.onField("control", c)}
          />
        </Show>

        <Show when={s().kind === "agentic"}>
          <Field
            label="Goal"
            hint="Prior steps' outputs are appended to the goal as JSON."
          >
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                placeholder="e.g. Summarize the weather data into a friendly 2-sentence note."
                value={s().goal}
                onInput={(e) => props.onField("goal", e.currentTarget.value)}
              />
            )}
          </Field>
        </Show>
        <Show when={s().kind === "script"}>
          <Field
            label="Script (Code Mode)"
            hint="Prior outputs are available on context under each step's output key (e.g. context.weather). Call tools as tools.toolName(args); end with return."
          >
            <div class="flex flex-col gap-2">
              {/* Recipes reuse the same Code Mode runtime + tool catalog as
                    automations, so the reference/docs panel is shared. */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="self-start"
                aria-expanded={docsOpen() ? "true" : "false"}
                onClick={() => setDocsOpen((o) => !o)}
              >
                <BookOpen size={13} />{" "}
                {docsOpen() ? "Hide docs" : "Docs & tool reference"}
              </Button>
              <CodeModeDocsPanel
                open={docsOpen()}
                onClose={() => setDocsOpen(false)}
                catalog={props.catalog}
                loading={props.toolsLoading}
                error={props.toolsError}
              />
              <CodeModeEditor
                value={s().script}
                onChange={(v) => props.onField("script", v)}
                catalog={props.catalog}
                onRequestCompletion={(prefix, suffix, signal) =>
                  props.onCompleteScript(prefix, suffix, signal, s().name)
                }
                placeholder={`const w = context.weather\nreturn "It is " + w.temp + "°"`}
              />
              <CodeModeValidator script={s().script} catalog={props.catalog} />
            </div>
          </Field>
        </Show>

        <Grid>
          <Show when={s().kind !== "router"}>
            {" "}
            <Field
              label="Output key"
              hint={
                s().kind === "decision"
                  ? "Required: names the answer for its branches and later steps."
                  : "Name this step's result for later steps."
              }
            >
              {(id) => (
                <Input
                  id={id}
                  value={s().outputKey}
                  onInput={(e) => props.onOutputKey(e.currentTarget.value)}
                  placeholder="e.g. weather"
                />
              )}
            </Field>
          </Show>
          <Field label="On error">
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={s().onError}
                onChange={(e) =>
                  props.onField(
                    "onError",
                    e.currentTarget.value as "stop" | "continue"
                  )
                }
              >
                <option class={optionClass} value="stop">
                  Stop the run
                </option>
                <option class={optionClass} value="continue">
                  Continue to next step
                </option>
              </select>
            )}
          </Field>
        </Grid>

        <StepConditionEditor
          condition={s().condition}
          priorKeys={props.priorKeys}
          onChange={(c) => props.onField("condition", c)}
        />

        <Show when={readsMapping(s().kind) && props.priorKeys.length > 0}>
          <Field
            label="Input mapping (optional)"
            hint={`JSON {localName: priorOutputKey}. Available keys: ${props.priorKeys.join(", ")}. Omit to pass all prior outputs.`}
          >
            {(id) => (
              <Input
                id={id}
                value={s().inputMapping}
                onInput={(e) =>
                  props.onField("inputMapping", e.currentTarget.value)
                }
                placeholder={`{"weather":"${props.priorKeys[0]}"}`}
              />
            )}
          </Field>
        </Show>

        <Show
          when={callsAModel(s().kind)}
          fallback={
            <p class="text-xs text-muted-foreground">{stepCostNote(s(), t)}</p>
          }
        >
          <StepModelField
            value={s().model}
            models={props.models}
            onSelect={(m) => props.onField("model", m)}
          />
          <p class="text-xs text-muted-foreground">
            Projected cost:{" "}
            <span class="text-foreground">
              {stepCostLabel(s(), props.models, costText)}
            </span>
          </p>
        </Show>

        <Show when={runsTools(s().kind)}>
          <StepTools
            allowed={s().allowedTools}
            autoApprove={s().autoApproveTools}
            catalog={props.catalog}
            loading={props.toolsLoading}
            error={props.toolsError}
            onAllowedChange={(v) => props.onField("allowedTools", v)}
            onAutoApproveChange={(v) => props.onField("autoApproveTools", v)}
          />
        </Show>
      </div>
    </div>
  )
}

// StepModelField is the same model selector the Automations panel uses: a
// price-labeled summary of the model this step will run on, with a searchable
// ModelPicker on demand. `value` is the pinned model name ("" = the backend
// default); onSelect("") clears back to default.
// StepConditionEditor is the per-step "Run only if" builder: a prior step's
// output key (dotted paths reach into objects), an operator, a value (hidden
// for presence/truthiness checks), and what to do otherwise — skip the step or
// stop the whole run gracefully.
const StepConditionEditor: Component<{
  condition: ConditionForm
  priorKeys: string[]
  onChange: (c: ConditionForm) => void
}> = (props) => {
  const t = useT()
  const c = () => props.condition
  const set = (patch: Partial<ConditionForm>) =>
    props.onChange({ ...c(), ...patch })
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
      <label class="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={c().enabled}
          onChange={(e) => set({ enabled: e.currentTarget.checked })}
        />
        <span class="font-medium">Run only if…</span>
        <span class="text-xs text-muted-foreground">
          gate this step on a prior step's output
        </span>
      </label>
      <Show when={c().enabled}>
        <Grid>
          <Field
            label="Context key"
            hint="Pick a prior step's output or an input; dotted paths reach into objects (e.g. gathered.count)."
          >
            {(id) => (
              <ContextKeyPicker
                id={id}
                value={c().key}
                keys={props.priorKeys}
                onChange={(v) => set({ key: v })}
                placeholder={props.priorKeys[0] ?? "e.g. spec"}
              />
            )}
          </Field>
          <Field label="Operator">
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={c().op}
                onChange={(e) =>
                  set({ op: e.currentTarget.value as ConditionOp })
                }
              >
                <For each={CONDITION_OPS}>
                  {(op) => (
                    <option class={optionClass} value={op}>
                      {t(CONDITION_OP_LABELS[op])}
                    </option>
                  )}
                </For>
              </select>
            )}
          </Field>
        </Grid>
        <Grid>
          <Show when={!VALUELESS_CONDITION_OPS.has(c().op)}>
            <Field
              label="Value"
              hint="Text comparisons ignore case; greater/less than compare numbers."
            >
              {(id) => (
                <Input
                  id={id}
                  value={c().value}
                  onInput={(e) => set({ value: e.currentTarget.value })}
                  placeholder="e.g. SKIP"
                />
              )}
            </Field>
          </Show>
          <Field label="Otherwise" hint="When the condition is not met.">
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={c().otherwise}
                onChange={(e) =>
                  set({
                    otherwise: e.currentTarget.value as ConditionOtherwise,
                  })
                }
              >
                <option class={optionClass} value="skip">
                  Skip just this step
                </option>
                <option class={optionClass} value="stop">
                  Stop the workflow (run completes)
                </option>
                <option class={optionClass} value="skip_run">
                  Skip the whole run quietly (pre-check)
                </option>
              </select>
            )}
          </Field>
        </Grid>
      </Show>
    </div>
  )
}

const StepModelField: Component<{
  value: string
  models: LLMModel[]
  onSelect: (name: string) => void
}> = (props) => {
  const t = useT()
  const modelBilling = useResourceBilling()
  const modelPrefs = useModelPreferences()
  const teeOnly = () => modelPrefs.preferences?.teeOnly === true
  const isAllowedInTee = (name: string) => {
    const trimmed = name.trim()
    if (!trimmed || isAutoModel(trimmed)) return true
    const matched = props.models.find((m) => m.name === trimmed)
    return matched ? isTEEModel(matched) : isTEEModelId(trimmed)
  }
  const autoOnly = () =>
    flexiblePlanRestricts(modelBilling.snapshot(), "manualModels")
  const blockedByTeeOnly = () =>
    teeOnly() && !!props.value.trim() && !isAllowedInTee(props.value)
  const value = () => {
    if (blockedByTeeOnly()) return ""
    return modelBilling.snapshot() && autoOnly() && !isAutoModel(props.value)
      ? ""
      : props.value
  }
  const [show, setShow] = createSignal(false)
  let ref: HTMLDivElement | undefined
  // A step runs on Auto unless a model is picked for it: its goal is judged
  // when it runs and it gets the fastest model that can handle it. A step with
  // no model chosen is on Auto too, at the default level.
  const autoLevel = createMemo(() => stepAutoLevelOf(value()))
  const effective = createMemo(() =>
    autoLevel() ? undefined : props.models.find((m) => m.name === value())
  )
  return (
    <Field
      label="Model"
      hint={t(
        msg(
          "Steps run on Auto unless you pick a model: Ditto chooses one each time the step runs."
        )
      )}
    >
      <div ref={(el) => (ref = el)} class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
          <div class="min-w-0">
            <div class="truncate font-mono text-sm text-foreground">
              {autoModelLabel(value(), t) ||
                value() ||
                t(msg("Auto (default)"))}
            </div>
            <Show when={blockedByTeeOnly()}>
              <p role="status" class="text-xs text-muted-foreground">
                <T>
                  Non-TEE model will switch to Auto on save because TEE-only
                  mode is enabled.
                </T>
              </p>
            </Show>
            <Show
              when={!autoLevel()}
              fallback={
                <div class="text-xs text-muted-foreground">
                  {t(msg("Ditto picks the model when this step runs"))}
                </div>
              }
            >
              <Show when={effective()}>
                {(m) => (
                  <div class="text-xs text-muted-foreground">
                    {priceLabel(m())}
                  </div>
                )}
              </Show>
            </Show>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => preserveScrollAcross(ref, () => setShow((v) => !v))}
          >
            {show() ? "Done" : "Change"}
          </Button>
        </div>
        <Show when={show()}>
          <AutoModelControl
            level={autoLevel()}
            teeOnly={teeOnly()}
            lockedToAuto={!!modelBilling.snapshot() && autoOnly()}
            disabled={!modelBilling.snapshot() && !modelBilling.query.isError}
            onChange={(level) => {
              props.onSelect(autoModelId(level))
            }}
            description={t(
              msg("Ditto picks the model each time this step runs")
            )}
          />
          <Show
            when={!autoOnly()}
            fallback={
              <p class="text-xs text-muted-foreground">
                <Show
                  when={modelBilling.snapshot()}
                  fallback={
                    <Show
                      when={modelBilling.query.isError}
                      fallback={<T>Checking model access…</T>}
                    >
                      <T>Could not check model access. Please try again.</T>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void modelBilling.query.refetch()}
                      >
                        <T>Retry</T>
                      </Button>
                    </Show>
                  }
                >
                  <T>Manual model selection requires Pro.</T>
                </Show>
              </p>
            }
          >
            <ModelPicker
              dittoKeyOnly
              value={autoLevel() ? "" : value()}
              teeOnly={teeOnly()}
              onSelect={(m) => {
                if (teeOnly() && !isAllowedInTee(m)) return
                props.onSelect(m)
                setShow(false)
              }}
              toolsOnly
              hideSelectedSummary
              defaultLabel={t(msg("Auto: Ditto picks the model"))}
            />
          </Show>
        </Show>
      </div>
    </Field>
  )
}

// StepTools mirrors the automations Tools section: an "All tools / Only specific
// tools" choice, and — when all are allowed — a collapsible to pre-authorize
// specific gated tools to run without asking. Keeps recipe and automation tool
// UX consistent.
const StepTools: Component<{
  allowed: string
  autoApprove: string
  catalog: AutomationTool[]
  loading: boolean
  error: boolean
  onAllowedChange: (v: string) => void
  onAutoApproveChange: (v: string) => void
}> = (props) => {
  const [showAutoRun, setShowAutoRun] = createSignal(false)
  // An empty list means every tool, so "Only specific tools" starts from none.
  const allowMode = () => (props.allowed ? "specific" : "all")
  const chooseAllowMode = (mode: "all" | "specific") =>
    changeAllowed(mode === "all" ? "" : props.allowed || NO_TOOLS)
  // A tool that is no longer allowed loses its Auto-run, so allowing it again
  // later doesn't quietly let it run without asking.
  const changeAllowed = (allowed: string) => {
    const autoRun = autoRunWithin(csv(props.autoApprove), csv(allowed))
    props.onAllowedChange(allowed)
    props.onAutoApproveChange(autoRun.join(", "))
  }
  const autoRunCount = () => csv(props.autoApprove).length
  return (
    <div class="flex flex-col gap-2">
      <Label>Tools</Label>
      <p class="text-xs text-muted-foreground">
        Same tools you have in chat: memory, web, Google Workspace, MCP, and
        tasks.
      </p>
      <div class="flex flex-wrap gap-3">
        <label class="flex cursor-pointer items-center gap-1.5 text-sm">
          <input
            type="radio"
            class="accent-primary"
            checked={allowMode() === "all"}
            onChange={() => chooseAllowMode("all")}
          />
          All tools <span class="text-muted-foreground">(default)</span>
        </label>
        <label class="flex cursor-pointer items-center gap-1.5 text-sm">
          <input
            type="radio"
            class="accent-primary"
            checked={allowMode() === "specific"}
            onChange={() => chooseAllowMode("specific")}
          />
          Only specific tools
        </label>
      </div>

      <Show when={allowMode() === "specific"}>
        <ToolAccessMatrix
          catalog={props.catalog}
          loading={props.loading}
          error={props.error}
          allowed={props.allowed}
          autoApprove={props.autoApprove}
          onAllowedChange={changeAllowed}
          onAutoApproveChange={props.onAutoApproveChange}
        />
      </Show>

      <Show when={allowMode() === "all"}>
        <Collapsible
          title={`Run some tools without asking${autoRunCount() ? ` (${autoRunCount()})` : ""}`}
          open={showAutoRun()}
          onToggle={() => setShowAutoRun((v) => !v)}
        >
          <p class="text-xs text-muted-foreground">
            By default, destructive/outbound tools (delete, send, deploy) pause
            the whole workflow for your approval. Pick any to let them run
            automatically in this step.
          </p>
          <ToolAccessMatrix
            catalog={props.catalog}
            loading={props.loading}
            error={props.error}
            allowed={props.allowed}
            autoApprove={props.autoApprove}
            showAllow={false}
            onAllowedChange={changeAllowed}
            onAutoApproveChange={props.onAutoApproveChange}
          />
        </Collapsible>
      </Show>
    </div>
  )
}

// Collapsible disclosure, matching the automation form's advanced sections.
const Collapsible: Component<{
  title: string
  open: boolean
  onToggle: () => void
  children: JSX.Element
}> = (props) => (
  <div class="rounded-md border border-input">
    <button
      type="button"
      class="flex w-full items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground"
      onClick={props.onToggle}
      aria-expanded={props.open ? "true" : "false"}
    >
      {props.title}
      <ChevronDown
        size={16}
        class={`shrink-0 text-muted-foreground transition-transform ${props.open ? "rotate-180" : ""}`}
      />
    </button>
    <Show when={props.open}>
      <div class="flex flex-col gap-3 border-t border-input p-3">
        {props.children}
      </div>
    </Show>
  </div>
)

const Section: Component<{ title: string; children: JSX.Element }> = (
  props
) => (
  <section class="flex flex-col gap-2.5">
    <h4 class="text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
      {props.title}
    </h4>
    {props.children}
  </section>
)

const Grid: Component<{ children: JSX.Element }> = (props) => (
  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">{props.children}</div>
)

// Field labels its control. Pass children as a function to receive a generated
// id and wire it onto the control (id={id}) so the <label for> associates with
// it; a plain-element child (composite controls) renders without association.
const Field: Component<{
  label: string
  hint?: string
  children: JSX.Element | ((id: string) => JSX.Element)
}> = (props) => {
  const id = createUniqueId()
  return (() => {
    const c = props.children
    const fn = typeof c === "function"
    return (
      <div class="flex flex-col gap-1">
        <Label for={fn ? id : undefined}>{props.label}</Label>
        {fn ? (c as (id: string) => JSX.Element)(id) : c}
        <Show when={props.hint}>
          <span class="text-xs text-muted-foreground">{props.hint}</span>
        </Show>
      </div>
    )
  })()
}

// mergeControl updates one field of a step's NodeControl, preserving the rest.
function mergeControl(
  cur: NodeControl | null,
  patch: Partial<NodeControl>
): NodeControl {
  return { ...(cur ?? {}), ...patch }
}

// FanoutControlFields edits a fanout node's config: which context array to map
// over, the per-item sub-goal, and caps.
const FanoutControlFields: Component<{
  control: NodeControl | null
  priorKeys: string[]
  // Every key in the workflow, for telling a list that doesn't exist.
  contextKeys: string[]
  onChange: (c: NodeControl) => void
}> = (props) => {
  const c = () => props.control ?? {}
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-2">
      <Field
        label="Source list (context key)"
        hint="A prior step's output that is an array — the fan-out maps over it."
      >
        {(id) => (
          <ContextKeyPicker
            id={id}
            value={c().sourceKey ?? ""}
            keys={props.priorKeys}
            onChange={(v) =>
              props.onChange(mergeControl(props.control, { sourceKey: v }))
            }
            placeholder="e.g. projects"
          />
        )}
      </Field>
      <UnknownKeyNote
        list
        value={c().sourceKey ?? ""}
        keys={props.contextKeys}
      />
      <Field label="Sub-goal (run for each item)">
        {(id) => (
          <Textarea
            id={id}
            rows={2}
            value={c().subGoal ?? ""}
            onInput={(e) =>
              props.onChange(
                mergeControl(props.control, { subGoal: e.currentTarget.value })
              )
            }
          />
        )}
      </Field>
      <div class="flex gap-2">
        <Field label="Max items">
          {(id) => (
            <input
              id={id}
              type="number"
              class={selectClass + " w-24"}
              value={c().maxItems ?? 20}
              onInput={(e) =>
                props.onChange(
                  mergeControl(props.control, {
                    maxItems: Number(e.currentTarget.value),
                  })
                )
              }
            />
          )}
        </Field>
        <Field label="Concurrency">
          {(id) => (
            <input
              id={id}
              type="number"
              class={selectClass + " w-24"}
              value={c().concurrency ?? 4}
              onInput={(e) =>
                props.onChange(
                  mergeControl(props.control, {
                    concurrency: Number(e.currentTarget.value),
                  })
                )
              }
            />
          )}
        </Field>
      </div>
    </div>
  )
}

// NeverTakenNote says that a branch of a router or a decision can't run,
// because the ones checked before it match first. A note, not an error: the
// workflow still runs, and an order may be changed later.
const NeverTakenNote: Component<{
  branch: EdgeForm
  // Every connection leaving the same step, in the order they are checked.
  branches: EdgeForm[]
  decision?: DecisionAnswer
  labelOf: (key: string) => string
}> = (props) => {
  const t = useT()
  const note = () => {
    if (props.branch.kind !== "branch") return ""
    const at = props.branches.findIndex((e) => e.to === props.branch.to)
    const earlier = props.branches
      .slice(0, Math.max(at, 0))
      .filter((e) => e.kind === "branch")
    const why = neverTaken(
      props.branch.guard,
      earlier.map((e) => e.guard),
      props.decision
    )
    if (!why) return ""
    return why === "covered"
      ? t(
          msg(
            "The earlier branches already cover every case, so this one is never taken."
          )
        )
      : t(
          msg(
            "The branch to “{{step}}” has the same condition and is checked first, so this one is never taken."
          ),
          { step: props.labelOf(earlier[why.sameAs].to) }
        )
  }
  return (
    <div role="status">
      <Show when={note()}>
        <p class="break-words text-xs leading-snug text-amber-700 dark:text-amber-400">
          {note()}
        </p>
      </Show>
    </div>
  )
}

// RouterBranchesEditor edits a router's outgoing connections inline in the step
// panel, so its routing logic is editable without hunting for each edge on the
// canvas. Each row is one out-edge: its type (next/branch/loop-back/parallel), a
// guard (branch = take-if, loop = repeat-while), a loop cap, and the target step.
const RouterBranchesEditor: Component<{
  branches: EdgeForm[]
  stepChoices: StepChoice[]
  contextKeys: string[]
  // Set for a decision: its branches read its own answer, so the keys offered
  // are its fields and a field with fixed values offers those values.
  decision?: DecisionAnswer
  onAdd: (to: string) => void
  onUpdate: (to: string, patch: Partial<EdgeForm>) => void
  onRetarget: (oldTo: string, newTo: string) => void
  onRemove: (to: string) => void
}> = (props) => {
  const t = useT()
  const guardKeys = () =>
    props.decision
      ? decisionGuardKeys(props.decision.outputKey, props.decision.schema)
      : props.contextKeys
  const guardValues = (key: string): string[] =>
    props.decision
      ? decisionGuardValues(
          props.decision.outputKey,
          props.decision.schema,
          key
        )
      : []
  // The lists below can change while a branch is open. A select applies its
  // value once, so each option also says whether it is the chosen one; without
  // that, a redrawn list falls back to its first option.
  //
  // A decision picks a branch; it never loops back.
  const edgeKindOpts = () =>
    props.decision
      ? EDGE_KIND_OPTS.filter((o) => o.value !== "loop_back")
      : EDGE_KIND_OPTS
  // The step a new branch goes to: one that can come next and isn't already
  // wired from here, so "Add branch" never makes a cycle or collapses onto an
  // existing edge. The nearest one further down the list, if there is any.
  const nextTarget = () => {
    const used = new Set(props.branches.map((b) => b.to))
    const free = props.stepChoices.filter(
      (c) => !c.runsBefore && !used.has(c.key)
    )
    return (free.find((c) => c.listedAfter) ?? free[0])?.key
  }
  // A step that runs before this one is offered only to a loop, or when the
  // connection already goes there, so it can be seen and changed.
  const targetsFor = (b: EdgeForm) =>
    props.stepChoices.filter(
      (c) => !c.runsBefore || b.kind === "loop_back" || c.key === b.to
    )
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
      <div class="flex items-baseline justify-between gap-2">
        <span class="text-sm font-medium">Branches</span>
        <span class="text-xs text-muted-foreground">
          <Show
            when={props.decision}
            fallback={
              <>
                Branches are checked in order. Add a “Next step” for when none
                of them match.
              </>
            }
          >
            Each branch checks the answer, in order; a “Next step” is taken when
            none match. With no usable answer, no branch is taken.
          </Show>
        </span>
      </div>
      <Show
        when={props.branches.length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            No outgoing connections yet. Add a branch to route to a step when a
            condition holds.
          </p>
        }
      >
        <For each={props.branches}>
          {(b) => {
            const needsGuard = () =>
              b.kind === "branch" || b.kind === "loop_back"
            const setGuard = (patch: Partial<ConditionForm>) =>
              props.onUpdate(b.to, {
                guard: { ...b.guard, enabled: true, ...patch },
              })
            return (
              <div class="flex flex-col gap-2 rounded-md border border-border/50 bg-card px-2.5 py-2">
                <div class="flex items-center gap-2">
                  <select
                    class={selectClass + " h-8 flex-1"}
                    value={b.kind}
                    onChange={(e) => {
                      const kind = e.currentTarget.value as EdgeKind
                      props.onUpdate(b.to, {
                        kind,
                        maxIterations:
                          kind === "loop_back" ? b.maxIterations || 3 : 0,
                      })
                    }}
                  >
                    <For each={edgeKindOpts()}>
                      {(o) => (
                        <option
                          class={optionClass}
                          value={o.value}
                          selected={o.value === b.kind}
                        >
                          {o.label}
                        </option>
                      )}
                    </For>
                  </select>
                  <Button
                    ref={removesListItem}
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Remove connection"
                    aria-label="Remove connection"
                    onClick={() => props.onRemove(b.to)}
                  >
                    <Trash2 size={13} class="text-destructive" />
                  </Button>
                </div>

                <Show when={needsGuard()}>
                  <div class="flex flex-col gap-2 rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
                    <span class="text-xs font-medium">
                      {b.kind === "loop_back"
                        ? "Repeat while…"
                        : "Take this branch if…"}
                    </span>
                    <Grid>
                      <Field label="Context key">
                        {(id) => (
                          <ContextKeyPicker
                            id={id}
                            value={b.guard.key}
                            keys={guardKeys()}
                            onChange={(v) => setGuard({ key: v })}
                            placeholder={
                              props.decision
                                ? `e.g. ${guardKeys()[0] ?? "decision.field"}`
                                : "e.g. inputs.depth"
                            }
                          />
                        )}
                      </Field>
                      <Field label="Operator">
                        {(id) => (
                          <select
                            id={id}
                            class={selectClass}
                            value={b.guard.op}
                            onChange={(e) =>
                              setGuard({
                                op: e.currentTarget.value as ConditionOp,
                              })
                            }
                          >
                            <For each={CONDITION_OPS}>
                              {(op) => (
                                <option class={optionClass} value={op}>
                                  {t(CONDITION_OP_LABELS[op])}
                                </option>
                              )}
                            </For>
                          </select>
                        )}
                      </Field>
                    </Grid>
                    <Show when={!VALUELESS_CONDITION_OPS.has(b.guard.op)}>
                      <Field label="Value">
                        {(id) => (
                          <Show
                            when={guardValues(b.guard.key).length > 0}
                            fallback={
                              <Input
                                id={id}
                                value={b.guard.value}
                                onInput={(e) =>
                                  setGuard({ value: e.currentTarget.value })
                                }
                                placeholder="e.g. deep"
                              />
                            }
                          >
                            {/* The answer can only be one of these. */}
                            <select
                              id={id}
                              class={selectClass}
                              value={b.guard.value}
                              onChange={(e) =>
                                setGuard({ value: e.currentTarget.value })
                              }
                            >
                              <option class={optionClass} value="">
                                Choose a value
                              </option>
                              <For each={guardValues(b.guard.key)}>
                                {(v) => (
                                  <option
                                    class={optionClass}
                                    value={v}
                                    selected={v === b.guard.value}
                                  >
                                    {v}
                                  </option>
                                )}
                              </For>
                            </select>
                          </Show>
                        )}
                      </Field>
                    </Show>
                    <Show when={!props.decision}>
                      <UnknownKeyNote
                        value={b.guard.key}
                        keys={props.contextKeys}
                      />
                    </Show>
                  </div>
                </Show>

                <Show when={b.kind === "loop_back"}>
                  <Field
                    label={t(msg("Repeat at most this many times"))}
                    hint="A hard cap so the loop can't run away."
                  >
                    {(id) => (
                      <input
                        id={id}
                        type="number"
                        min="1"
                        class={selectClass + " w-24"}
                        value={b.maxIterations || 3}
                        onInput={(e) =>
                          props.onUpdate(b.to, {
                            maxIterations: Number(e.currentTarget.value) || 1,
                          })
                        }
                      />
                    )}
                  </Field>
                </Show>

                <Field label="Go to step">
                  {(id) => (
                    <select
                      id={id}
                      class={selectClass}
                      value={b.to}
                      onChange={(e) =>
                        props.onRetarget(b.to, e.currentTarget.value)
                      }
                    >
                      <For each={targetsFor(b)}>
                        {(c) => (
                          <option
                            class={optionClass}
                            value={c.key}
                            selected={c.key === b.to}
                          >
                            {c.label}
                          </option>
                        )}
                      </For>
                    </select>
                  )}
                </Field>
                <NeverTakenNote
                  branch={b}
                  branches={props.branches}
                  decision={props.decision}
                  labelOf={(key) =>
                    props.stepChoices.find((c) => c.key === key)?.label ?? key
                  }
                />
              </div>
            )
          }}
        </For>
      </Show>
      <Show
        when={nextTarget()}
        fallback={
          <p class="text-[11px] text-muted-foreground">
            Add more steps to route to.
          </p>
        }
      >
        {(target) => (
          <Button
            type="button"
            size="sm"
            variant="outline"
            class="w-fit"
            onClick={() => props.onAdd(target())}
          >
            <Plus size={14} /> Add branch
          </Button>
        )}
      </Show>
    </div>
  )
}

const EDGE_KIND_OPTS: { value: EdgeKind; label: string; hint: string }[] = [
  {
    value: "seq",
    label: "Next step",
    hint: "Runs right after — the default chain.",
  },
  {
    value: "branch",
    label: "Branch if…",
    hint: "Taken only when its condition is met; the other paths handle the rest.",
  },
  {
    value: "loop_back",
    label: "Loop back",
    hint: "Repeats from that step while its condition is met, up to the limit.",
  },
  {
    value: "parallel",
    label: "Parallel",
    hint: "Starts alongside the other steps that come next. If something else also leads to it, it waits for that too.",
  },
]

// EdgeInspector edits one selected connection: its type (seq/branch/loop_back/
// parallel), a guard (branch = take-if, loop = repeat-while — a stop condition
// when negated), and a loop iteration cap. This makes the full DAG — branching,
// parallelism, bounded loops — editable directly on the canvas.
const EdgeInspector: Component<{
  edge: EdgeForm
  fromLabel: string
  toLabel: string
  contextKeys: string[]
  parallel: { enabled: boolean; note: string }
  // For the note on a branch that is never taken (see NeverTakenNote).
  branches: EdgeForm[]
  decision?: DecisionAnswer
  labelOf: (key: string) => string
  onChange: (patch: Partial<EdgeForm>) => void
  onRemove: () => void
  onClose: () => void
}> = (props) => {
  const t = useT()
  const e = () => props.edge
  const needsGuard = () => e().kind === "branch" || e().kind === "loop_back"
  const setGuard = (patch: Partial<ConditionForm>) =>
    props.onChange({ guard: { ...e().guard, enabled: true, ...patch } })
  return (
    <div class="rounded-lg border border-primary/40 bg-card shadow-sm">
      <div class="flex items-center gap-2 border-b border-border px-3 py-2">
        <span class="shrink-0 text-sm font-semibold">Connection</span>
        <span class="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {props.fromLabel} → {props.toLabel}
        </span>
        <div class="ml-auto flex shrink-0 gap-0.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Remove connection"
            aria-label="Remove connection"
            onClick={props.onRemove}
          >
            <Trash2 size={14} class="text-destructive" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Close editor"
            aria-label="Close editor"
            onClick={props.onClose}
          >
            <X size={14} />
          </Button>
        </div>
      </div>
      <div class="flex flex-col gap-3 p-3">
        <Field label="Connection type">
          {(id) => (
            <select
              id={id}
              class={selectClass}
              value={e().kind}
              onChange={(ev) => {
                const kind = ev.currentTarget.value as EdgeKind
                props.onChange({
                  kind,
                  maxIterations:
                    kind === "loop_back" ? e().maxIterations || 3 : 0,
                })
              }}
            >
              <For each={EDGE_KIND_OPTS}>
                {(o) => (
                  <option
                    class={optionClass}
                    value={o.value}
                    disabled={
                      o.value === "parallel" &&
                      e().kind !== "parallel" &&
                      !props.parallel.enabled
                    }
                  >
                    {o.label}
                  </option>
                )}
              </For>
            </select>
          )}
        </Field>
        <p class="text-xs text-muted-foreground">
          {EDGE_KIND_OPTS.find((o) => o.value === e().kind)?.hint}
        </p>
        {/* Parallel cuts what makes the step wait, so say so beforehand. */}
        <Show when={e().kind !== "parallel" && props.parallel.note}>
          <p class="text-xs text-muted-foreground">
            {t(msg("Parallel"))}: {props.parallel.note}
          </p>
        </Show>

        <Show when={needsGuard()}>
          <div class="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
            <span class="text-sm font-medium">
              {e().kind === "loop_back"
                ? "Repeat while…"
                : "Take this branch if…"}
            </span>
            <Grid>
              <Field label="Context key">
                {(id) => (
                  <ContextKeyPicker
                    id={id}
                    value={e().guard.key}
                    keys={props.contextKeys}
                    onChange={(v) => setGuard({ key: v })}
                    placeholder="e.g. review.score"
                  />
                )}
              </Field>
              <Field label="Operator">
                {(id) => (
                  <select
                    id={id}
                    class={selectClass}
                    value={e().guard.op}
                    onChange={(ev) =>
                      setGuard({ op: ev.currentTarget.value as ConditionOp })
                    }
                  >
                    <For each={CONDITION_OPS}>
                      {(op) => (
                        <option class={optionClass} value={op}>
                          {t(CONDITION_OP_LABELS[op])}
                        </option>
                      )}
                    </For>
                  </select>
                )}
              </Field>
            </Grid>
            <Show when={!VALUELESS_CONDITION_OPS.has(e().guard.op)}>
              <Field label="Value">
                {(id) => (
                  <Input
                    id={id}
                    value={e().guard.value}
                    onInput={(ev) =>
                      setGuard({ value: ev.currentTarget.value })
                    }
                    placeholder="e.g. 7"
                  />
                )}
              </Field>
            </Show>
            <UnknownKeyNote value={e().guard.key} keys={props.contextKeys} />
            <NeverTakenNote
              branch={e()}
              branches={props.branches}
              decision={props.decision}
              labelOf={props.labelOf}
            />
          </div>
        </Show>

        <Show when={e().kind === "loop_back"}>
          <Field
            label={t(msg("Repeat at most this many times"))}
            hint="A hard cap so the loop can't run away."
          >
            {(id) => (
              <input
                id={id}
                type="number"
                min="1"
                class={selectClass + " w-24"}
                value={e().maxIterations || 3}
                onInput={(ev) =>
                  props.onChange({
                    maxIterations: Number(ev.currentTarget.value) || 1,
                  })
                }
              />
            )}
          </Field>
        </Show>
      </div>
    </div>
  )
}

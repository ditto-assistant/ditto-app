import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Code2,
  Loader2,
  Network,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  TextCursorInput,
  Trash2,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { GoalText } from "./GoalText"
import { readWorkflowRefusal } from "./workflowRefusal"
import {
  type SimpleSeedStep,
  type SimpleStep,
  simpleStepsToSpec,
} from "./simpleStepSpec"
import { synthesisToWorkflowDraft } from "./workflowDraft"
import {
  blankEditorInput,
  type EditorInput,
  editorInputsToSchema,
  exposeInputs,
  goalPieces,
  humanizeInputName,
  inputKind,
  inputProblems,
  insertToken,
  parseDefault,
  relabelInput,
  stepUsesInput,
  toEditorInput,
  unknownInputRefs,
} from "./workflowInputs"
import { WorkflowInputsSection } from "./WorkflowInputsSection"
import { RehearsalStatus, type RehearsalView } from "./RehearsalStatus"
import {
  changedStepIndexes,
  defaultInputs,
  fellShort,
  missingUsualValues,
  rehearsalKey,
  repairedDraft,
} from "./workflowRehearsal"
import { useWorkflowRehearsal } from "@/hooks/useWorkflowRehearsal"
import type { AutomationWriteSpec } from "@/api/automations"
import {
  createRecipe as apiCreateRecipe,
  updateRecipe as apiUpdateRecipe,
  type InputParam,
  type InputType,
  type RecipeSource,
  type RecipeSynthesis,
  type RecipeWriteSpec,
  type SuggestedSchedule,
  synthesizeRecipe,
  synthesizeRecipeFromThread,
} from "@/api/recipes"
import {
  abilityList,
  scriptDescription,
  scriptToolCalls,
  toolAbility,
  toolAction,
  toolActionTitle,
  toolActsOutward,
} from "@/components/recipes/stepDescription"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useFormDraft } from "@/hooks/useFormDraft"
import {
  formatErrorDetails,
  toUserFacingError,
  workflowInvalidReason,
} from "@/lib/errors"
import { copyTextToClipboard } from "@/lib/clipboard"
import type { Result } from "@/types/common"
import {
  registerSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  useCreateAutomation,
  useDeleteAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import { useCreateRecipe, useUpdateRecipe } from "@/hooks/useRecipes"
import { CronBuilder } from "@/components/automations/CronBuilder"
import {
  RecipeForm,
  type RecipeFormHandle,
} from "@/components/recipes/RecipeForm"
import { planWorkflowSave, type WorkflowBacking } from "./workflowSavePlan"

// One editable step: an AI goal or a bit of code. This is the whole vocabulary
// of a workflow — no "recipe", no "automation", no modes to choose between.
// Everything else on SimpleStep is carried straight through from the loaded
// workflow or draft so a save preserves what this editor does not expose (see
// simpleStepsToSpec for what each field protects).
interface WFStep extends SimpleStep {
  // Editor-local key for <For>; NOT the persisted step id.
  id: number
  // Tools the person took off this step's "runs on its own" list here, so the
  // step says it will now stop and ask, and the list as it was, for Undo.
  // Editor-only; simpleStepsToSpec never saves them.
  askFirst?: string[]
  autoRunBefore?: string[]
  // The goal or code is open for editing. A review of a draft from a chat
  // starts with every step closed to a plain summary; the editor starts with
  // goals that name an input shown as text with labels, not `inputs.x`.
  open?: boolean
}

type RunMode = "manual" | "once" | "cron"

interface WFState {
  name: string
  // "Things that change each time": the workflow's declared inputs.
  inputs: EditorInput[]
  steps: WFStep[]
  runMode: RunMode
  cronExpr: string
  runAt: string // <input type=datetime-local> local wall-clock
  timezone: string
}

/** A seeded "When it runs". `suggestedNote` marks one prefilled from a chat. */
export interface WorkflowEditorSchedule {
  runMode: RunMode
  cronExpr?: string
  runAt?: string
  timezone?: string
  // How the chat said it ("Mondays at 9:00"); "" when it said no more.
  suggestedNote?: string
}

const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

let nextStepId = 1
const blankStep = (): WFStep => ({
  id: nextStepId++,
  type: "agentic",
  goal: "",
  script: "",
})

let nextInputId = 1
const toEditorInputs = (params: InputParam[] = []): EditorInput[] =>
  params.map((p) => toEditorInput(p, nextInputId++))

/**
 * WorkflowEditor is the single page for building a workflow: a name, one or more
 * steps (each an AI goal or a bit of code), an optional schedule, and — for
 * branches/loops/parallel — an in-place expansion into the full graph editor.
 * Everything lives on this one page, no navigation. WorkflowEditor owns the name,
 * schedule, save, and draft autosave for BOTH the simple step list and the
 * embedded graph editor; the embedded RecipeForm is purely the graph body and
 * reports its live spec through a handle. On save it persists as a step flow
 * (and, when scheduled, wires the trigger) behind the scenes.
 */
export const WorkflowEditor: Component<{
  // Seed the steps + name (from a template, or an existing workflow being
  // edited). Steps derived from a linear step flow; branches live in the
  // advanced editor.
  seedName?: string
  seedSteps?: SimpleSeedStep[]
  // The workflow's declared inputs, for the simple editor. Saved back exactly
  // as given unless the person edits them.
  seedInputs?: InputParam[]
  seedSchedule?: WorkflowEditorSchedule
  // Open straight into the graph editor, seeded with this spec (a graph template,
  // a branchy synthesis, or an existing multi-step workflow being edited).
  seedAdvancedSpec?: RecipeWriteSpec
  // When set, this is an EDIT: the backend rows already backing the workflow, so
  // save updates/reconciles them instead of creating fresh ones. keepAutomation
  // carries the existing schedule row's full spec so a save preserves its
  // advanced settings (budget, tools, limits) the simple editor doesn't expose.
  existing?: WorkflowBacking & { keepAutomation?: AutomationWriteSpec }
  // The chat this new workflow was drafted from ("Save as workflow"). Sent on
  // create so the workflow links back to it.
  source?: RecipeSource
  // Tools the drafted workflow calls that the chat never used.
  toolsNotInTrace?: string[]
  // Opened on a draft from a chat ("Save as workflow"): the page is about
  // reviewing that draft, so it leads with its name and keeps "describe it"
  // folded away as "Change something…".
  fromChat?: boolean
  // Open the run history for the workflow being edited.
  onViewRuns?: () => void
  // Open with "Change something…" already asking for this ("Fix it" on a run
  // that found nothing).
  revisePrompt?: string
  onDone: () => void
  // The rows the save wrote, so the caller can open the workflow it just made.
  onSaved?: (saved: { recipeId: string; automationId?: string }) => void
}> = (props) => {
  const t = useT()
  const toWFSteps = (steps: SimpleSeedStep[]): WFStep[] =>
    steps.map((s) => ({
      ...s,
      id: nextStepId++,
      goal: s.goal ?? "",
      script: s.script ?? "",
    }))
  const seeded = (): WFStep[] =>
    props.seedSteps && props.seedSteps.length
      ? toWFSteps(props.seedSteps)
      : [blankStep()]
  // A draft from a chat is reviewed, not built: its inputs start as one line
  // each and its steps closed to a plain summary (see WFStep.open). Read
  // once, as the seed is.
  const reviewing = !!props.fromChat && !props.existing
  const [f, set] = createStore<WFState>({
    name: props.seedName ?? "",
    inputs: toEditorInputs(props.seedInputs),
    steps: seeded(),
    runMode: props.seedSchedule?.runMode ?? "manual",
    cronExpr: props.seedSchedule?.cronExpr || "0 9 * * *",
    runAt: props.seedSchedule?.runAt ?? "",
    timezone: props.seedSchedule?.timezone || browserTimezone(),
  })

  const isEdit = () => !!props.existing
  const fromChat = () => !!props.fromChat && !isEdit()

  // "When it runs", prefilled from what the chat said. It is labelled as a
  // suggestion until the person changes it.
  const seededSuggestion = (): { cron: string; note: string } | null =>
    props.seedSchedule?.suggestedNote !== undefined &&
    props.seedSchedule.runMode === "cron" &&
    props.seedSchedule.cronExpr
      ? {
          cron: props.seedSchedule.cronExpr,
          note: props.seedSchedule.suggestedNote,
        }
      : null
  const [suggested, setSuggested] = createSignal(seededSuggestion())
  // A suggested schedule reads as one line; Change opens the picker.
  const [cronOpen, setCronOpen] = createSignal(!suggested())
  const scheduleSuggested = () => {
    const s = suggested()
    return !!s && f.runMode === "cron" && f.cronExpr === s.cron ? s : null
  }
  const applySuggestedSchedule = (s: SuggestedSchedule | undefined) => {
    if (!s || s.runMode !== "recurring" || !s.cron) return
    // Only over a schedule the person hasn't set themselves.
    if (f.runMode !== "manual" && !scheduleSuggested()) return
    set({
      runMode: "cron",
      cronExpr: s.cron,
      timezone: s.timezone || browserTimezone(),
    })
    setSuggested({ cron: s.cron, note: s.note })
    setCronOpen(false)
  }

  // The name, as the page title: click it to rename (a draft from a chat
  // shows no separate Name field, so the name is not shown twice).
  const [renaming, setRenaming] = createSignal(false)
  let nameBeforeRename = ""
  const startRename = () => {
    nameBeforeRename = f.name
    setRenaming(true)
  }
  const finishRename = (keep: boolean) => {
    if (!keep || !f.name.trim()) set("name", nameBeforeRename)
    setRenaming(false)
    queueMicrotask(() => document.getElementById("wf-title-button")?.focus())
  }

  // Review shows each input as one line; Edit opens the full form.
  const [inputsOpen, setInputsOpen] = createSignal(!reviewing)
  const { user } = useAuth()
  const editorUserID = user()?.uid
  const [leaving, setLeaving] = createSignal(false)
  const [submitting, setSubmitting] = createSignal(false)
  let disposed = false
  let submitted = false
  onCleanup(() => {
    disposed = true
  })
  const queryClient = useQueryClient()
  // A workflow the backend won't save as written comes back as a sentence
  // shown next to Create (serverError), not as a toast. Creating opens the new
  // workflow's page, which is the confirmation; a toast would cover its title.
  // (Create may promote the autosaved draft, so that is an update too.)
  const saveOptions = { invalidInline: true, quietSuccess: !isEdit() }
  const createRecipe = useCreateRecipe(saveOptions)
  const updateRecipe = useUpdateRecipe(saveOptions)
  const [serverError, setServerError] = createSignal("")
  const createAutomation = useCreateAutomation({ quietSuccess: !isEdit() })
  const updateAutomation = useUpdateAutomation()
  const deleteAutomation = useDeleteAutomation()

  // Advanced (graph) mode renders the full editor (branches/loops/parallel)
  // INLINE on this same page — no navigation. The embedded RecipeForm reports its
  // live spec + validity through this handle; WorkflowEditor owns everything else.
  const [advanced, setAdvanced] = createSignal(!!props.seedAdvancedSpec)
  // Once the graph editor has been opened it stays mounted (hidden) so toggling
  // back to the simple list never discards graph work.
  const [advEntered, setAdvEntered] = createSignal(!!props.seedAdvancedSpec)
  const [advSpec, setAdvSpec] = createSignal<RecipeWriteSpec | null>(
    props.seedAdvancedSpec ?? null
  )
  const [advHandle, setAdvHandle] = createSignal<RecipeFormHandle | null>(null)
  const goAdvanced = (spec?: RecipeWriteSpec) => {
    // Seed the graph from an explicit spec, or (first time) from the simple steps.
    // Re-entering keeps the graph the user already built.
    if (spec) setAdvSpec(spec)
    else if (!advSpec()) setAdvSpec(toRecipeSpec())
    setAdvEntered(true)
    setAdvanced(true)
  }

  // Draft autosave (new workflows only — never mutate a live recipe mid-edit):
  // persist the step flow as a status:'draft' recipe so progress is never lost,
  // in the simple list AND the graph editor. On save the same row is promoted.
  const draft = useFormDraft({
    create: apiCreateRecipe,
    update: apiUpdateRecipe,
    onDraftCreated: () =>
      queryClient.invalidateQueries({ queryKey: ["recipes"] }),
  })

  const saving = () =>
    leaving() ||
    submitting() ||
    createRecipe.isPending ||
    updateRecipe.isPending ||
    createAutomation.isPending ||
    updateAutomation.isPending ||
    deleteAutomation.isPending ||
    draft.saving()

  // Create-from-a-prompt (available at ALL times — create + edit, simple + graph).
  // The model drafts the whole flow, preferring a single step but expressing rich
  // control flow (branches, bounded loops, parallel, fan-out) when the goal needs
  // it. A branchy result opens the graph editor; a linear one fills the step list.
  // Regenerating while the graph editor is open reloads it in place.
  const [prompt, setPrompt] = createSignal(props.revisePrompt ?? "")
  const [generating, setGenerating] = createSignal(false)
  const [genError, setGenError] = createSignal("")
  // A draft from a chat keeps "describe it" folded into "Change something…".
  const [reviseOpen, setReviseOpen] = createSignal(!!props.revisePrompt)
  const [toolsNotInTrace, setToolsNotInTrace] = createSignal(
    props.toolsNotInTrace ?? []
  )
  const generate = async () => {
    const desc = prompt().trim()
    const uid = user()?.uid
    if (!desc || !uid) return
    setGenerating(true)
    setGenError("")
    // A chat draft is revised against the chat it came from ("…and email me
    // the result"), so the change is applied to what was done there rather
    // than a fresh workflow drafted from the change alone.
    const chat = fromChat() ? props.source : undefined
    try {
      const res: Result<
        RecipeSynthesis & {
          toolsNotInTrace?: string[]
          suggestedSchedule?: SuggestedSchedule
        }
      > = chat
        ? await synthesizeRecipeFromThread(uid, {
            sessionId: chat.sessionId,
            pairIds: chat.pairIds,
            request: desc,
          })
        : await synthesizeRecipe(
            uid,
            isEdit() ? withCurrentWorkflow(desc) : desc
          )
      if (disposed || leaving() || submitting() || user()?.uid !== editorUserID)
        return
      if (res.err || !res.ok) {
        setGenError(t(msg("Couldn't draft a workflow — try rephrasing.")))
        return
      }
      if (!res.ok.steps.length) {
        setGenError(
          t(msg("The draft came back empty — try describing it differently."))
        )
        return
      }
      const d = synthesisToWorkflowDraft(
        res.ok,
        f.name.trim() || t(msg("New workflow"))
      )
      // Keep the user's name if they've already set one; otherwise adopt the
      // drafted name.
      if (res.ok.name.trim() && !f.name.trim()) set("name", d.name)
      if (chat) {
        setToolsNotInTrace(res.ok.toolsNotInTrace ?? [])
        applySuggestedSchedule(res.ok.suggestedSchedule)
        setPrompt("")
        setReviseOpen(false)
      }
      // Route into whichever surface is active.
      if (advanced()) {
        const h = advHandle()
        if (h) h.load(d.spec)
        else goAdvanced(d.spec)
        return
      }
      if (d.needsGraph) {
        goAdvanced(d.spec)
        return
      }
      // Linear draft in simple mode → fill the step list (and the things that
      // change each time) right here.
      set("inputs", toEditorInputs(d.spec.inputSchema))
      set("steps", toWFSteps(d.steps))
    } catch {
      setGenError(t(msg("Couldn't draft a workflow — try again.")))
    } finally {
      setGenerating(false)
    }
  }

  // Redrafting a saved workflow describes the change; the drafter needs the
  // workflow it applies to, or "make it find results" drafts something new.
  const withCurrentWorkflow = (change: string) => {
    const steps = f.steps
      .map((s, i) => {
        const body =
          s.type === "script" ? scriptDescription(s.script, t) : s.goal
        return `${i + 1}. ${s.name?.trim() || `Step ${i + 1}`}: ${body.trim()}`
      })
      .join("\n")
    return `${change}\n\nThe workflow to change, "${f.name.trim()}":\n${steps}`
  }

  const addStep = () =>
    set(
      "steps",
      produce((s) => s.push(blankStep()))
    )
  const removeStep = (id: number) =>
    set("steps", (s) => (s.length > 1 ? s.filter((x) => x.id !== id) : s))
  const setStep = (id: number, patch: Partial<WFStep>) =>
    set(
      "steps",
      produce((s) => {
        const i = s.findIndex((x) => x.id === id)
        if (i >= 0) Object.assign(s[i], patch)
      })
    )

  // ---- Tools a step runs on its own ---------------------------------------
  // A step's autoApproveTools run without stopping to ask. Taking one back
  // means the step stops at that call and waits for the person.
  const askBefore = (step: WFStep, tool: string) => {
    const current = step.autoApproveTools ?? []
    setStep(step.id, {
      autoApproveTools: current.filter((x) => x !== tool),
      askFirst: [...(step.askFirst ?? []), tool],
      autoRunBefore: step.autoRunBefore ?? [...current],
    })
  }
  const undoAskBefore = (step: WFStep) =>
    setStep(step.id, {
      autoApproveTools: step.autoRunBefore ?? step.autoApproveTools,
      askFirst: undefined,
      autoRunBefore: undefined,
    })
  const toolPhrases = (tools: string[]) =>
    tools.map((name) => toolAction(name, t)).join(", ")
  const abilities = (tools: string[]) =>
    abilityList(
      tools.map((name) => toolAbility(name, t)),
      t
    )
  // A code step can't stop to ask, so a tool taken back from it that it
  // still calls is one it can no longer use: that blocks Create.
  const cantAsk = (step: WFStep): string[] => {
    if (step.type !== "script" || !step.askFirst?.length) return []
    const calls = scriptToolCalls(step.script)
    return step.askFirst.filter((tool) => calls.includes(tool))
  }
  const cantAskSentence = (step: WFStep, n: number, own: boolean) =>
    own
      ? t(
          msg(
            "This step can't stop to ask. Without this, it can't {{abilities}}."
          ),
          {
            abilities: abilities(cantAsk(step)),
          }
        )
      : t(
          msg(
            "Step {{n}} can't stop to ask. Without this, it can't {{abilities}}."
          ),
          {
            n,
            abilities: abilities(cantAsk(step)),
          }
        )

  // A refusal about approvals, on the step it is about (see
  // workflowRefusal.ts): the tools to allow there, and the backend's own
  // words for "Copy details".
  const [needsOk, setNeedsOk] = createSignal<{
    stepId: number
    tools: string[]
    error: unknown
    raw: string
  } | null>(null)
  const needsOkSentence = (n: number, tools: string[]) =>
    t(msg("Step {{n}} needs your OK to {{abilities}}."), {
      n,
      abilities: abilities(tools),
    })
  const allow = (step: WFStep, tools: string[]) => {
    const current = step.autoApproveTools ?? []
    setStep(step.id, {
      autoApproveTools: [
        ...current,
        ...tools.filter((x) => !current.includes(x)),
      ],
      askFirst: step.askFirst?.filter((x) => !tools.includes(x)),
    })
    setNeedsOk(null)
    setServerError("")
  }
  const copyRefusalDetails = async (error: unknown, raw: string) => {
    const details = `${formatErrorDetails(
      toUserFacingError(error, t, {
        operation: t(msg("Couldn't create the workflow")),
      }),
      { where: t(msg("Workflows › Review")) }
    )}\nDetail: ${raw}`
    if (await copyTextToClipboard(details))
      toast.success(t(msg("Error details copied")))
  }
  // Every tool the workflow will run without asking, in either editor.
  const autoRunTools = createMemo((): string[] => {
    const steps: { autoApproveTools?: string[] }[] = advanced()
      ? (advHandle()?.spec().steps ?? [])
      : f.steps
    return [...new Set(steps.flatMap((s) => s.autoApproveTools ?? []))]
  })

  // ---- Things that change each time --------------------------------------
  const setInput = (id: number, patch: Partial<EditorInput>) =>
    set(
      "inputs",
      produce((list) => {
        const i = list.findIndex((x) => x.id === id)
        if (i >= 0) Object.assign(list[i], patch)
      })
    )
  const addInput = () =>
    set(
      "inputs",
      produce((list) => list.push(blankEditorInput(nextInputId++)))
    )
  const removeInput = (id: number) =>
    set("inputs", (list) => list.filter((x) => x.id !== id))
  // The Name field edits the label. A new input's machine name follows its
  // label until the person leaves the field (or a step starts reading it, or
  // the workflow is saved); from then on it is fixed, so renaming an input
  // never touches the steps or anything that calls the workflow.
  const renameInput = (id: number, label: string) => {
    const input = f.inputs.find((x) => x.id === id)
    if (!input) return
    const others = f.inputs.filter((x) => x.id !== id).map((o) => o.name)
    const referenced =
      !!input.name && f.steps.some((s) => stepUsesInput(s, input.name))
    setInput(id, relabelInput(input, label, others, referenced))
  }
  const fixInputName = (id: number) => {
    const input = f.inputs.find((x) => x.id === id)
    if (input && input.name && !input.nameFixed)
      setInput(id, { nameFixed: true })
  }
  const setInputType = (id: number, type: InputType) => {
    const input = f.inputs.find((x) => x.id === id)
    if (!input) return
    // A different kind reads the usual value afresh. Yes/no has no text to
    // fix, so a value that is not yes or no starts over rather than hiding
    // behind the picker.
    const fits = parseDefault(type, input.defaultText).ok
    setInput(id, {
      type,
      defaultEdited: true,
      ...(type === "boolean" && !fits ? { defaultText: "" } : {}),
    })
  }
  const setInputDefault = (id: number, defaultText: string) =>
    setInput(id, { defaultText, defaultEdited: true })
  const inputIssues = createMemo(() => inputProblems(f.inputs))
  // The step numbers (1-based) reading an input.
  const stepsUsing = (input: EditorInput): number[] =>
    f.steps.flatMap((s, i) => (stepUsesInput(s, input.name) ? [i + 1] : []))
  const namedInputs = () => f.inputs.filter((i) => i.name && i.label.trim())
  const inputLabelsFor = (s: WFStep) =>
    f.inputs
      .filter((i) => stepUsesInput(s, i.name))
      .map((i) => i.label.trim() || humanizeInputName(i.name))
  const missingInputsFor = (s: WFStep) =>
    unknownInputRefs(
      s,
      f.inputs.map((i) => i.name)
    )

  // "Insert an input": the reference the runner actually resolves, at the
  // caret. An AI goal names it (`inputs.topic`, read off the inputs the runner
  // appends to the goal); code reads it (`context.inputs.topic`). A step that
  // picks what it reads (inputMapping) also gets `inputs` added to that list.
  const goalFields = new Map<number, HTMLTextAreaElement>()
  const [insertOpen, setInsertOpen] = createSignal<number | null>(null)
  const insertInput = (step: WFStep, input: EditorInput) => {
    const field = goalFields.get(step.id)
    const isCode = step.type === "script"
    const text = isCode ? step.script : step.goal
    const start = field?.selectionStart ?? text.length
    const end = field?.selectionEnd ?? text.length
    // A step reads it now, so its name is fixed from here on.
    fixInputName(input.id)
    const token = `${isCode ? "context." : ""}inputs.${input.name}`
    const next = insertToken(text, start, end, token)
    setStep(step.id, {
      ...(isCode ? { script: next.text } : { goal: next.text }),
      inputMapping: exposeInputs(step.inputMapping),
      open: true,
    })
    setInsertOpen(null)
    queueMicrotask(() => {
      if (!field) return
      field.focus()
      field.setSelectionRange(next.caret, next.caret)
    })
  }

  const stepFilled = (s: WFStep) =>
    s.type === "agentic" ? s.goal.trim() !== "" : s.script.trim() !== ""

  // Build the persisted step flow from the editor's simple steps. outputKey lets
  // later steps read earlier results; the runner threads them automatically.
  const toRecipeSpec = (): RecipeWriteSpec => ({
    name: f.name.trim(),
    status: "active",
    // Identity and the settings this editor does not expose are carried
    // through by simpleStepsToSpec, so a simple edit cannot recreate a step,
    // strip its pre-authorized tools, reset its pinned model, or rename its
    // outputKey or drop its inputMapping.
    steps: simpleStepsToSpec(f.steps),
    edges: [],
    // Untouched inputs go back exactly as loaded (see editorInputsToSchema).
    inputSchema: editorInputsToSchema(f.inputs),
  })

  // The recipe spec to persist: the graph editor's live spec when advanced (with
  // the name WorkflowEditor owns), else the simple step flow. Null while the
  // embedded editor is mounting and hasn't reported its handle yet.
  const recipeSpec = (): RecipeWriteSpec | null => {
    let spec: RecipeWriteSpec
    if (advanced()) {
      const h = advHandle()
      if (!h) return null
      spec = { ...h.spec(), name: f.name.trim() }
    } else spec = toRecipeSpec()
    // The source is written on create only, and the first write may be the
    // draft autosave (Create then promotes that row), so every spec carries it.
    return props.source && !isEdit() ? { ...spec, source: props.source } : spec
  }

  // Where the draft went beyond the chat it came from, in plain words, on
  // the step that does it. A tool no step can be pinned to (the graph
  // editor, or an AI step free to pick) is named under the title instead.
  const stepCalls = (s: WFStep, tool: string) =>
    !!s.allowedTools?.includes(tool) ||
    !!s.autoApproveTools?.includes(tool) ||
    (s.type === "script" && scriptToolCalls(s.script).includes(tool))
  const extraToolsFor = (s: WFStep) =>
    advanced() ? [] : toolsNotInTrace().filter((tool) => stepCalls(s, tool))
  const toolsNotInTraceLine = () => {
    const tools = toolsNotInTrace().filter(
      (tool) => advanced() || !f.steps.some((s) => stepCalls(s, tool))
    )
    if (!tools.length) return ""
    return t(msg("Also uses: {{tools}}"), { tools: toolPhrases(tools) })
  }

  const scheduleSpec = (recipeId: string): AutomationWriteSpec => ({
    // Preserve the existing schedule row's advanced settings, then override the
    // fields this editor owns.
    ...props.existing?.keepAutomation,
    name: f.name.trim(),
    executionMode: "recipe",
    recipeId,
    goal: "",
    script: "",
    triggerType: f.runMode === "once" ? "once" : "cron",
    cronExpr: f.runMode === "cron" ? f.cronExpr : "",
    runAt:
      f.runMode === "once" && f.runAt ? new Date(f.runAt).toISOString() : null,
    timezone: f.timezone,
  })

  const validationError = (): string | null => {
    if (!f.name.trim()) return t(msg("Give your workflow a name."))
    if (f.runMode === "once" && !f.runAt) return t(msg("Pick a time to run."))
    if (advanced()) return advHandle()?.validationError() ?? null
    const problem = inputIssues()[0]
    if (problem?.kind === "unnamed") return t(msg("Give each input a name."))
    if (problem?.kind === "duplicate")
      return t(
        msg(
          "Two inputs are both called “{{name}}”. Give each one its own name."
        ),
        { name: problem.label }
      )
    if (problem?.kind === "badDefault")
      return problem.type === "number"
        ? t(msg("The usual value for “{{name}}” needs to be a number."), {
            name: problem.label,
          })
        : problem.type === "array"
          ? t(
              msg(
                "The usual value for “{{name}}” needs to be a list, separated by commas."
              ),
              { name: problem.label }
            )
          : t(msg("The usual value for “{{name}}” doesn't fit its kind."), {
              name: problem.label,
            })
    if (!f.steps.every(stepFilled))
      return t(msg("Every step needs a goal or some code."))
    const stuck = f.steps.findIndex((s) => cantAsk(s).length > 0)
    if (stuck >= 0) return cantAskSentence(f.steps[stuck], stuck + 1, false)
    return null
  }

  // ---- Trying it once -------------------------------------------------------
  // A draft from a chat (or a suggestion) is tried once as it opens, with its
  // usual values; any other workflow only when asked ("Try it once"). Edits
  // never start a try: "Try again" does. Create never waits for one.
  const rehearsal = useWorkflowRehearsal()
  // Ditto's repair of a draft that fell short, applied to the draft with a
  // way back. `changed` marks the steps it touched.
  interface AppliedRepair {
    note: string
    changed: number[]
    originalKey: string
    before: {
      inputs: EditorInput[]
      steps: WFStep[]
      advanced: boolean
      advSpec: RecipeWriteSpec | null
    }
  }
  const [repair, setRepair] = createSignal<AppliedRepair | null>(null)
  // After Undo fix, the draft is the one the first try ran.
  const [undone, setUndone] = createSignal<{
    key: string
    summary: string
    status: string
  } | null>(null)
  const currentKey = createMemo(() => {
    const spec = recipeSpec()
    return spec ? rehearsalKey(spec) : ""
  })
  const canTry = () => !!recipeSpec() && !validationError() && !saving()
  const tryNow = () => {
    const spec = recipeSpec()
    if (!spec || validationError()) return
    const { source: _source, idempotencyKey: _key, ...body } = spec
    setRepair(null)
    setUndone(null)
    rehearsal.start(
      {
        spec: { ...body, status: "active" },
        inputs: defaultInputs(spec.inputSchema),
        source: props.source,
      },
      rehearsalKey(spec)
    )
  }
  let autoTried = false
  createEffect(() => {
    if (autoTried || !fromChat()) return
    const spec = recipeSpec()
    if (!spec || validationError()) return
    autoTried = true
    // A try would stop on a required value nobody has given yet.
    if (missingUsualValues(spec.inputSchema).length) return
    untrack(tryNow)
  })

  const copySteps = (steps: WFStep[]): WFStep[] =>
    steps.map((s) => ({ ...s, askFirst: undefined, autoRunBefore: undefined }))
  createEffect(
    on(
      () => rehearsal.result(),
      (r) => {
        if (!r?.repairedSpec) return
        // Only onto the draft that was tried: never over the person's edits.
        if (rehearsal.triedKey() !== untrack(currentKey)) return
        const d = repairedDraft(
          r.repairedSpec,
          f.name.trim() || t(msg("New workflow"))
        )
        if (!d) return
        const originalKey = untrack(currentKey)
        const graph = untrack(advanced)
        const before = {
          inputs: f.inputs.map((x) => ({ ...x })),
          steps: copySteps(f.steps),
          advanced: graph,
          advSpec: graph ? (advHandle()?.spec() ?? null) : null,
        }
        const changed = changedStepIndexes(
          graph
            ? (before.advSpec?.steps ?? [])
            : before.steps.map((s) => ({ ...s, kind: s.type })),
          d.needsGraph || graph
            ? d.spec.steps
            : d.steps.map((s) => ({ ...s, kind: s.type }))
        )
        if (d.needsGraph || graph) {
          const h = advHandle()
          if (h && graph) h.load(d.spec)
          else goAdvanced(d.spec)
        } else {
          set("inputs", toEditorInputs(d.spec.inputSchema))
          set("steps", toWFSteps(d.steps))
        }
        setRepair({ note: r.repairNote, changed, originalKey, before })
        // The draft on screen is now the one the second try ran.
        queueMicrotask(() => rehearsal.adopt(currentKey()))
      },
      { defer: true }
    )
  )
  const undoRepair = () => {
    const applied = repair()
    if (!applied) return
    const { before } = applied
    set("inputs", before.inputs)
    set("steps", before.steps)
    if (before.advanced && before.advSpec) advHandle()?.load(before.advSpec)
    else setAdvanced(false)
    const first = rehearsal.result()?.firstTry
    setRepair(null)
    setUndone(
      first
        ? {
            key: applied.originalKey,
            summary: first.summary,
            status: first.status,
          }
        : null
    )
    queueMicrotask(() => rehearsal.adopt(applied.originalKey))
  }
  const stepChanged = (i: number) => !!repair()?.changed.includes(i)

  // What the status line reports: the try, or after Undo fix its first try.
  const tryView = createMemo((): RehearsalView | undefined => {
    const r = rehearsal.result()
    if (!r) return undefined
    const back = undone()
    if (back)
      return {
        status:
          back.status === "passed" ||
          back.status === "partial" ||
          back.status === "failed"
            ? back.status
            : "partial",
        summary: back.summary,
        steps: [],
      }
    return { status: r.status, summary: r.summary, steps: r.steps }
  })
  const tryStale = () =>
    !!rehearsal.triedKey() && rehearsal.triedKey() !== currentKey()
  // A try of this very draft that fell short: said once, above Create.
  const triedShort = () => {
    const view = tryView()
    return (
      rehearsal.phase() === "done" && !!view && !tryStale() && fellShort(view)
    )
  }

  // Autosave the draft recipe on change — new workflows only. Mirrors RecipeForm's
  // draft pattern; `defer` skips the initial run so an untouched form never
  // creates an empty draft.
  if (!isEdit()) {
    createEffect(
      on(
        () => recipeSpec(),
        (spec) => {
          if (spec && user()?.uid === editorUserID) draft.autosave(spec)
        },
        { defer: true }
      )
    )
  }

  // The backend's reason goes stale once the workflow changes.
  createEffect(
    on(
      () => recipeSpec(),
      () => {
        setServerError("")
        setNeedsOk(null)
      },
      { defer: true }
    )
  )

  const saveDraftBeforeLeave = async (): Promise<boolean> => {
    if (submitting()) return false
    if (disposed || user()?.uid !== editorUserID) return false
    if (isEdit() || !draft.pending()) return true
    setLeaving(true)
    try {
      // A failed write has no pending debounce left. Retry the current form,
      // while retaining the same draft id from any successful earlier create.
      if (draft.lastError()) {
        const spec = recipeSpec()
        if (spec) draft.autosave(spec)
      }
      await draft.flush()
      return (
        !disposed &&
        user()?.uid === editorUserID &&
        !draft.lastError() &&
        !draft.pending()
      )
    } finally {
      if (!disposed) setLeaving(false)
    }
  }
  const unregisterLeaveGuard = registerSurfaceLeaveGuard({
    shouldBlock: () =>
      !submitted && (submitting() || (!isEdit() && draft.pending())),
    beforeLeave: saveDraftBeforeLeave,
  })
  onCleanup(unregisterLeaveGuard)
  createEffect(
    on(
      () => user()?.uid,
      (uid) => {
        if (uid !== editorUserID) unregisterLeaveGuard()
      }
    )
  )
  const requestClose = () => runAfterSurfaceLeave(() => props.onDone())

  const showRefusal = (err: unknown) => {
    const raw = workflowInvalidReason(err)
    if (!raw) {
      setServerError("")
      return
    }
    const graph = advanced() ? advHandle()?.spec().steps : undefined
    const refusal = readWorkflowRefusal(raw, graph ?? f.steps)
    if (refusal.kind === "other") {
      setServerError(refusal.text)
      return
    }
    setServerError(needsOkSentence(refusal.step, refusal.tools))
    // The graph editor has no step card to ask on; the sentence says it.
    if (!graph) {
      const step = f.steps[refusal.step - 1]
      setNeedsOk({ stepId: step.id, tools: refusal.tools, error: err, raw })
    }
  }

  const save = async (e: Event) => {
    e.preventDefault()
    if (
      submitting() ||
      leaving() ||
      validationError() ||
      user()?.uid !== editorUserID
    )
      return
    const base = recipeSpec()
    if (!base) return
    // Saved inputs keep the names they were saved with.
    for (const i of f.inputs) fixInputName(i.id)
    setServerError("")
    setSubmitting(true)
    try {
      // 1. The steps always live in a recipe. Reuse the autosaved draft row (or
      // the existing recipe) and promote/update it; otherwise create fresh.
      const existingId = props.existing?.recipeId ?? (await draft.stop())
      if (disposed || user()?.uid !== editorUserID) return
      const spec: RecipeWriteSpec = {
        ...base,
        name: f.name.trim(),
        status: "active",
      }
      let recipeId = existingId ?? ""
      if (recipeId) {
        await updateRecipe.mutateAsync({ id: recipeId, spec })
      } else {
        recipeId = (await createRecipe.mutateAsync(spec)).id
      }
      // 2. Reconcile the schedule (an automation that triggers the recipe).
      if (disposed || user()?.uid !== editorUserID) return
      const plan = planWorkflowSave(
        props.existing ?? {},
        f.runMode !== "manual"
      )
      let automationId = props.existing?.automationId
      switch (plan.automation) {
        case "create":
          automationId = (
            await createAutomation.mutateAsync(scheduleSpec(recipeId))
          ).id
          break
        case "update":
          await updateAutomation.mutateAsync({
            id: props.existing!.automationId!,
            spec: scheduleSpec(recipeId),
          })
          break
        case "delete":
          await deleteAutomation.mutateAsync(props.existing!.automationId!)
          automationId = undefined
          break
      }
      if (disposed || user()?.uid !== editorUserID) return
      submitted = true
      props.onSaved?.({ recipeId, automationId })
      props.onDone()
    } catch (err) {
      // A workflow the backend won't save as written: say why, in the
      // person's words, where it can be fixed. Anything else was raised as a
      // toast by the mutation. Either way keep the editor open and re-enable
      // autosave so the draft is kept.
      if (!disposed) showRefusal(err)
      draft.resume()
    } finally {
      if (!disposed) setSubmitting(false)
    }
    // A step that needs an OK: take the person to its Allow.
    const ask = needsOk()
    if (ask && !disposed)
      requestAnimationFrame(() => {
        const allowButton = document.getElementById(`wf-allow-${ask.stepId}`)
        allowButton?.scrollIntoView?.({ block: "center", behavior: "smooth" })
        allowButton?.focus({ preventScroll: true })
      })
  }

  const runSummary = createMemo(() => {
    if (f.runMode === "manual") return t(msg("Runs only when you start it."))
    if (f.runMode === "once") return t(msg("Runs once at the time you pick."))
    return t(msg("Runs on a repeating schedule."))
  })

  // The "When it runs" controls, shared by the simple and advanced views.
  const scheduleFieldset = () => (
    <fieldset class="flex flex-col gap-2">
      <legend class="text-sm font-medium">
        <T>When it runs</T>
      </legend>
      <div class="flex flex-wrap gap-3 text-sm">
        <For
          each={
            [
              ["manual", msg("Only when I start it")],
              ["once", msg("Once, at a time")],
              ["cron", msg("On a schedule")],
            ] as [RunMode, string][]
          }
        >
          {([mode, label]) => (
            <label class="flex items-center gap-1.5">
              <input
                type="radio"
                name="runmode"
                checked={f.runMode === mode}
                onChange={() => set("runMode", mode)}
              />
              {t(label)}
            </label>
          )}
        </For>
      </div>
      <Show
        when={scheduleSuggested()}
        fallback={<p class="text-xs text-muted-foreground">{runSummary()}</p>}
      >
        {(s) => (
          <p class="text-sm" data-suggested-schedule>
            <Show when={s().note}>
              <span class="font-medium text-foreground">{s().note}</span>
              <span class="text-muted-foreground" aria-hidden="true">
                {" · "}
              </span>
            </Show>
            <span class="text-xs text-muted-foreground">
              <T>Suggested from your chat</T>
            </span>
            <Show when={!cronOpen()}>
              {" "}
              <button
                type="button"
                class={inlineActionClass}
                aria-expanded="false"
                aria-label={t(msg("Change when it runs"))}
                onClick={() => setCronOpen(true)}
              >
                <T>Change</T>
              </button>
            </Show>
          </p>
        )}
      </Show>
      <Show when={f.runMode === "once"}>
        <Input
          type="datetime-local"
          value={f.runAt}
          onInput={(e) => set("runAt", e.currentTarget.value)}
          class="max-w-xs"
        />
      </Show>
      <Show when={f.runMode === "cron" && (cronOpen() || !scheduleSuggested())}>
        <CronBuilder value={f.cronExpr} onChange={(c) => set("cronExpr", c)} />
      </Show>
    </fieldset>
  )

  // ---- Review: things that change each time, one line each ---------------
  const inputValueText = (input: EditorInput): string => {
    const value = input.defaultText.trim()
    switch (inputKind(input.type)) {
      case "yesno":
        return value === "true"
          ? t(msg("Yes"))
          : value === "false"
            ? t(msg("No"))
            : t(msg("asked each run"))
      case "structured":
        return t(msg("set in the graph editor"))
      default:
        return value || t(msg("asked each run"))
    }
  }
  const inputsSummary = () => (
    <section
      aria-labelledby="wf-inputs-summary"
      class="flex flex-col gap-1"
      data-inputs-summary
    >
      <div class="flex items-center justify-between gap-2">
        <h4 id="wf-inputs-summary" class="text-sm font-medium">
          <T>Things that change each time</T>
        </h4>
        <Show when={f.inputs.length}>
          <button
            type="button"
            class="flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
            aria-expanded="false"
            aria-label={t(msg("Edit the things that change each time"))}
            onClick={() => setInputsOpen(true)}
          >
            <T>Edit</T>
          </button>
        </Show>
      </div>
      <Show
        when={f.inputs.length}
        fallback={
          <button
            type="button"
            class="flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
            onClick={() => {
              setInputsOpen(true)
              addInput()
            }}
          >
            <Plus size={14} aria-hidden="true" /> <T>Add an input</T>
          </button>
        }
      >
        <ul class="flex flex-col gap-1 text-sm" role="list">
          <For each={f.inputs}>
            {(input) => (
              <li class="min-w-0 break-words">
                <span class="font-medium">
                  {input.label.trim() || humanizeInputName(input.name)}
                </span>
                <span class="text-muted-foreground">
                  {" · "}
                  {inputValueText(input)}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )

  // ---- One step ------------------------------------------------------------
  const linkClass =
    "inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
  // An inline text button with a 44px hit area that doesn't grow the line.
  const inlineActionClass =
    "relative min-h-0! min-w-0! font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-sm after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-['']"
  const goalNamesInput = (s: WFStep) =>
    goalPieces(s.goal, f.inputs).some((p) => "input" in p)
  // What a step's body shows: its goal or code to edit, or (reviewing a
  // draft, or a goal that names an input) a plain version with Edit.
  const stepEditing = (s: WFStep) => {
    if (s.open) return true
    if (s.type === "script") return !fromChat() || !s.script.trim()
    if (!s.goal.trim()) return true
    return !fromChat() && !goalNamesInput(s)
  }
  // Whether an open step can be closed again to its plain version.
  const stepClosable = (s: WFStep) =>
    !!s.open &&
    (s.type === "script"
      ? fromChat() && !!s.script.trim()
      : !!s.goal.trim() && (fromChat() || goalNamesInput(s)))
  const openStep = (s: WFStep) => {
    setStep(s.id, { open: true })
    queueMicrotask(() => goalFields.get(s.id)?.focus())
  }
  const closeStep = (s: WFStep) => {
    setStep(s.id, { open: undefined })
    setInsertOpen((open) => (open === s.id ? null : open))
    queueMicrotask(() =>
      document.getElementById(`wf-step-toggle-${s.id}`)?.focus()
    )
  }

  const stepCard = (step: WFStep, i: () => number) => {
    const n = () => i() + 1
    const named = () => !!step.name?.trim()
    const title = () => step.name?.trim() || t(msg("Step {{n}}"), { n: n() })
    const titleId = `wf-step-title-${step.id}`
    const bodyId = `wf-step-body-${step.id}`
    const quietTools = () =>
      (step.autoApproveTools ?? []).filter((tool) => !toolActsOutward(tool))
    const loudTools = () =>
      (step.autoApproveTools ?? []).filter((tool) => toolActsOutward(tool))
    const extraOutward = () =>
      extraToolsFor(step).filter(
        (tool) => toolActsOutward(tool) && !loudTools().includes(tool)
      )
    const extraOther = () =>
      extraToolsFor(step).filter((tool) => !toolActsOutward(tool))
    const ask = () => {
      const current = needsOk()
      return current && current.stepId === step.id ? current : null
    }
    return (
      <section
        aria-labelledby={titleId}
        data-step-card={n()}
        class="rounded-lg border border-border p-3"
      >
        <div class="mb-2 flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <h5
            id={titleId}
            class="flex min-h-8 min-w-0 flex-1 items-baseline gap-2 pt-1.5 text-sm font-medium"
          >
            <Show when={named()}>
              <span
                class="shrink-0 tabular-nums text-muted-foreground"
                aria-hidden="true"
              >
                {n()}
              </span>
            </Show>
            <span class="min-w-0 break-words">{title()}</span>
            <Show when={stepChanged(i())}>
              <span
                data-step-changed
                class="shrink-0 rounded-full border border-border px-1.5 text-xs font-normal text-muted-foreground"
              >
                <T>Changed</T>
              </span>
            </Show>
          </h5>
          <div class="flex shrink-0 items-center gap-2">
            <Show
              when={stepEditing(step)}
              fallback={
                <button
                  id={`wf-step-toggle-${step.id}`}
                  type="button"
                  class={linkClass}
                  aria-expanded="false"
                  aria-controls={bodyId}
                  aria-label={
                    step.type === "script"
                      ? t(msg("Show the code for step {{n}}"), { n: n() })
                      : t(msg("Edit step {{n}}"), { n: n() })
                  }
                  onClick={() => openStep(step)}
                >
                  <Show
                    when={step.type === "script"}
                    fallback={
                      <>
                        <Pencil size={13} aria-hidden="true" /> <T>Edit</T>
                      </>
                    }
                  >
                    <ChevronRight size={14} aria-hidden="true" />{" "}
                    <T>Show code</T>
                  </Show>
                </button>
              }
            >
              <Show when={stepClosable(step)}>
                <button
                  id={`wf-step-toggle-${step.id}`}
                  type="button"
                  class={linkClass}
                  aria-expanded="true"
                  aria-controls={bodyId}
                  onClick={() => closeStep(step)}
                >
                  <Show when={step.type === "script"} fallback={<T>Done</T>}>
                    <ChevronDown size={14} aria-hidden="true" />{" "}
                    <T>Hide code</T>
                  </Show>
                </button>
              </Show>
              {/* AI goal vs code — a two-way toggle, the only choice a step
                offers. */}
              <div class="inline-flex overflow-hidden rounded-md border border-border text-xs">
                <button
                  type="button"
                  class="flex items-center gap-1 px-2 py-1 transition-colors"
                  classList={{
                    "bg-primary text-primary-foreground":
                      step.type === "agentic",
                    "text-muted-foreground hover:bg-muted/50":
                      step.type !== "agentic",
                  }}
                  onClick={() => setStep(step.id, { type: "agentic" })}
                >
                  <Sparkles size={12} /> <T>AI goal</T>
                </button>
                <button
                  type="button"
                  class="flex items-center gap-1 px-2 py-1 transition-colors"
                  classList={{
                    "bg-primary text-primary-foreground":
                      step.type === "script",
                    "text-muted-foreground hover:bg-muted/50":
                      step.type !== "script",
                  }}
                  onClick={() => setStep(step.id, { type: "script" })}
                >
                  <Code2 size={12} /> <T>Code</T>
                </button>
              </div>
              <Show when={f.steps.length > 1}>
                <button
                  type="button"
                  class="text-muted-foreground hover:text-destructive"
                  aria-label={t(msg("Remove step {{n}}"), {
                    n: n(),
                  })}
                  onClick={() => removeStep(step.id)}
                >
                  <Trash2 size={15} />
                </button>
              </Show>
            </Show>
          </div>
        </div>
        <div id={bodyId}>
          <Show
            when={stepEditing(step)}
            fallback={
              <p class="whitespace-pre-wrap break-words text-sm">
                <Show
                  when={step.type === "script"}
                  fallback={
                    <GoalText
                      text={step.goal}
                      inputs={f.inputs}
                      earlier={f.steps.slice(0, i()).map((e, k) => ({
                        outputKey: e.outputKey,
                        name:
                          e.name?.trim() || t(msg("Step {{n}}"), { n: k + 1 }),
                      }))}
                    />
                  }
                >
                  {scriptDescription(step.script, t)}
                </Show>
              </p>
            }
          >
            <Show
              when={step.type === "agentic"}
              fallback={
                <Textarea
                  ref={(el: HTMLTextAreaElement) => goalFields.set(step.id, el)}
                  aria-label={t(msg("Code for step {{n}}"), {
                    n: n(),
                  })}
                  value={step.script}
                  onInput={(e) =>
                    setStep(step.id, { script: e.currentTarget.value })
                  }
                  rows={4}
                  class="font-mono text-xs"
                  placeholder={t(
                    msg(
                      'Code that calls tools, e.g.\nconst r = tools.search_web({ queries: ["..."] })\nreturn r'
                    )
                  )}
                />
              }
            >
              <Textarea
                ref={(el: HTMLTextAreaElement) => goalFields.set(step.id, el)}
                aria-label={t(msg("Goal for step {{n}}"), { n: n() })}
                value={step.goal}
                onInput={(e) =>
                  setStep(step.id, { goal: e.currentTarget.value })
                }
                rows={2}
                placeholder={t(
                  msg(
                    "What should this step do? e.g. Search my memories from the past week and summarize the themes."
                  )
                )}
              />
            </Show>
            {/* Which things that change each time this step reads, in
              their own names; and a way to add one where the caret is. */}
            <Show
              when={
                inputLabelsFor(step).length ||
                missingInputsFor(step).length ||
                namedInputs().length
              }
            >
              <div class="mt-2 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div class="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
                  <Show when={inputLabelsFor(step).length}>
                    <p class="text-muted-foreground">
                      {t(msg("Uses: {{inputs}}"), {
                        inputs: inputLabelsFor(step).join(", "),
                      })}
                    </p>
                  </Show>
                  <Show when={missingInputsFor(step).length}>
                    <p class="text-[var(--v2-warning,var(--foreground))]">
                      {t(
                        msg(
                          "Mentions an input that no longer exists: {{names}}"
                        ),
                        { names: missingInputsFor(step).join(", ") }
                      )}
                    </p>
                  </Show>
                </div>
                <Show when={namedInputs().length}>
                  <button
                    type="button"
                    class="flex min-h-11 items-center gap-1.5 rounded-md px-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                    aria-expanded={insertOpen() === step.id}
                    aria-controls={`wf-insert-${step.id}`}
                    onClick={() =>
                      setInsertOpen((open) =>
                        open === step.id ? null : step.id
                      )
                    }
                  >
                    <TextCursorInput size={13} aria-hidden="true" />
                    <T>Insert an input</T>
                  </button>
                </Show>
              </div>
            </Show>
            <Show when={insertOpen() === step.id && namedInputs().length}>
              <div
                id={`wf-insert-${step.id}`}
                role="group"
                aria-label={t(msg("Insert an input into step {{n}}"), {
                  n: n(),
                })}
                class="mt-1 flex flex-wrap gap-2"
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return
                  e.preventDefault()
                  setInsertOpen(null)
                  goalFields.get(step.id)?.focus()
                }}
              >
                <For each={namedInputs()}>
                  {(input, k) => (
                    <button
                      type="button"
                      ref={(el) => {
                        if (k() === 0) queueMicrotask(() => el.focus())
                      }}
                      class="min-h-11 rounded-full border border-border px-3 text-xs hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                      onClick={() => insertInput(step, input)}
                    >
                      {input.label.trim()}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
        <Show when={!stepEditing(step) && missingInputsFor(step).length}>
          <p class="mt-2 text-xs text-[var(--v2-warning,var(--foreground))]">
            {t(msg("Mentions an input that no longer exists: {{names}}"), {
              names: missingInputsFor(step).join(", "),
            })}
          </p>
        </Show>
        {/* What this step does without stopping to ask, each with a way to
          take it back. Sending or posting is said as a sentence of its own,
          since it reaches other people on every run. */}
        <Show when={quietTools().length}>
          <div class="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span>
              <T>Runs on its own:</T>
            </span>
            <For each={quietTools()}>
              {(tool) => (
                <span class="inline-flex items-center rounded-full border border-border pl-2 text-foreground">
                  {toolAction(tool, t)}
                  <button
                    type="button"
                    class="-my-3 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:my-0 md:size-6"
                    aria-label={t(msg("Ask before step {{n}} {{action}}"), {
                      n: n(),
                      action: toolAction(tool, t),
                    })}
                    onClick={() => askBefore(step, tool)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>
        <For each={loudTools()}>
          {(tool) => (
            <p class="mt-2 text-xs font-medium text-foreground">
              {t(msg("{{action}} every time it runs, without asking."), {
                action: toolActionTitle(tool, t),
              })}{" "}
              <button
                type="button"
                class={inlineActionClass}
                aria-label={t(msg("Ask before step {{n}} {{action}}"), {
                  n: n(),
                  action: toolAction(tool, t),
                })}
                onClick={() => askBefore(step, tool)}
              >
                <T>Ask first</T>
              </button>
            </p>
          )}
        </For>
        {/* Beyond the chat: what this step also does. */}
        <For each={extraOutward()}>
          {(tool) => (
            <p class="mt-2 text-xs font-medium text-foreground">
              {t(msg("{{action}} every time it runs."), {
                action: toolActionTitle(tool, t),
              })}
            </p>
          )}
        </For>
        <Show when={extraOther().length}>
          <p class="mt-2 text-xs text-muted-foreground">
            {t(msg("Also uses: {{tools}}"), {
              tools: toolPhrases(extraOther()),
            })}
          </p>
        </Show>
        {/* A tool taken back. An AI step stops and asks; a code step can't,
          so it says what it can no longer do (and Create waits). */}
        <Show
          when={
            step.type === "script"
              ? cantAsk(step).length
              : step.askFirst?.length
          }
        >
          <p
            role="status"
            class="mt-2 text-xs text-[var(--v2-warning,var(--foreground))]"
          >
            {step.type === "script"
              ? cantAskSentence(step, n(), true)
              : t(
                  msg(
                    "This step will stop and wait for you each time it {{actions}}."
                  ),
                  { actions: toolPhrases(step.askFirst ?? []) }
                )}{" "}
            <button
              type="button"
              class={inlineActionClass}
              onClick={() => undoAskBefore(step)}
            >
              <T>Undo</T>
            </button>
          </p>
        </Show>
        {/* The backend's refusal, as a question on this step. */}
        <Show when={ask()}>
          {(current) => (
            <div
              data-needs-ok
              class="mt-3 flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p
                id={`wf-needs-ok-${step.id}`}
                class="text-sm font-medium text-foreground"
              >
                {needsOkSentence(n(), current().tools)}
              </p>
              <div class="flex shrink-0 items-center gap-3">
                <Button
                  id={`wf-allow-${step.id}`}
                  type="button"
                  size="sm"
                  class="min-h-11 md:min-h-8"
                  aria-describedby={`wf-needs-ok-${step.id}`}
                  onClick={() => allow(step, current().tools)}
                >
                  <T>Allow</T>
                </Button>
                <button
                  type="button"
                  class="min-h-11 rounded-md px-1 text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                  onClick={() =>
                    void copyRefusalDetails(current().error, current().raw)
                  }
                >
                  <T>Copy details</T>
                </button>
              </div>
            </div>
          )}
        </Show>
      </section>
    )
  }

  return (
    <form onSubmit={save} class="flex flex-col gap-5">
      <fieldset disabled={leaving() || submitting()} class="contents">
        <button
          type="button"
          class="flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground"
          onClick={requestClose}
        >
          <ArrowLeft size={14} /> <T>Cancel</T>
        </button>

        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <Show
              when={fromChat()}
              fallback={
                <h3 class="text-lg font-semibold text-pretty">
                  {isEdit() ? <T>Edit workflow</T> : <T>New workflow</T>}
                </h3>
              }
            >
              {/* The draft's name is the title; click it to rename. */}
              <span id="wf-title-hint" class="sr-only">
                <T>Rename</T>
              </span>
              <Show
                when={renaming()}
                fallback={
                  <h3 class="text-lg font-semibold text-pretty">
                    <button
                      id="wf-title-button"
                      type="button"
                      class="group -mx-1 inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-9"
                      aria-describedby="wf-title-hint"
                      onClick={startRename}
                    >
                      <span>{f.name.trim() || <T>New workflow</T>}</span>
                      <Pencil
                        size={14}
                        aria-hidden="true"
                        class="shrink-0 text-muted-foreground group-hover:text-foreground"
                      />
                    </button>
                  </h3>
                }
              >
                <Input
                  ref={(el: HTMLInputElement) =>
                    queueMicrotask(() => {
                      el.focus()
                      el.select()
                    })
                  }
                  aria-label={t(msg("Workflow name"))}
                  value={f.name}
                  class="text-lg font-semibold"
                  onInput={(e) => set("name", e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      finishRename(true)
                    } else if (e.key === "Escape") {
                      e.preventDefault()
                      finishRename(false)
                    }
                  }}
                  onBlur={() => renaming() && finishRename(true)}
                />
              </Show>
            </Show>
            <p class="mt-0.5 text-sm text-muted-foreground">
              {fromChat() ? (
                <T>From your chat · review and create</T>
              ) : (
                <T>
                  One or more steps Ditto runs for you. Each step is an AI goal
                  or a bit of code; results flow from one step to the next.
                </T>
              )}
            </p>
            <Show when={toolsNotInTraceLine()}>
              <p class="mt-0.5 text-sm text-muted-foreground">
                {toolsNotInTraceLine()}
              </p>
            </Show>
          </div>
          <Show when={isEdit() && props.onViewRuns}>
            <button
              type="button"
              class="shrink-0 text-sm text-primary hover:underline"
              onClick={() => props.onViewRuns?.()}
            >
              <T>View runs</T>
            </button>
          </Show>
        </div>

        {/* Trying it once: automatic for a draft from a chat, on request
          otherwise. One line; Create never waits for it. */}
        <RehearsalStatus
          phase={rehearsal.phase()}
          view={tryView()}
          held={undone() ? [] : rehearsal.result()?.held}
          stale={tryStale()}
          fixNote={repair()?.note || undefined}
          firstTry={
            repair() && rehearsal.result()?.firstTry?.summary
              ? { summary: rehearsal.result()!.firstTry!.summary }
              : undefined
          }
          onUndoFix={undoRepair}
          canTry={canTry()}
          // Nothing to try on a blank or unfinished workflow.
          offerTry={!fromChat() && !validationError()}
          onTry={tryNow}
        />

        {/* Draft autosave notice (create only; a chat draft skips the
          reassurance to keep the page to the draft itself) + failure warning. */}
        <Show when={!isEdit() && !fromChat()}>
          <p
            class="text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {draft.pending() && !draft.lastError() ? (
              <T>Saving draft…</T>
            ) : draft.draftId() && !draft.lastError() ? (
              <T>Name and steps saved as a draft.</T>
            ) : (
              <T>Your name and steps autosave as a draft.</T>
            )}{" "}
            <T>Use Create workflow to save the schedule.</T>
          </p>
        </Show>
        <Show when={!isEdit() && draft.lastError()}>
          <div
            role="alert"
            class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-[var(--v2-danger,var(--destructive))]"
          >
            <p>
              <T>
                Couldn't save your draft. Your recent changes aren't stored yet.
                Stay here and retry before leaving.
              </T>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void saveDraftBeforeLeave()}
            >
              <T>Retry saving draft</T>
            </Button>
          </div>
        </Show>

        {/* Describe it, Ditto drafts the steps. Always available — for a new or
          existing workflow, in the simple list or the graph editor. Rich goals
          ("until X", "at the same time", "if Y then Z") become branches, bounded
          loops, and parallel steps in the graph editor. A draft from a chat
          already has its steps, so there it waits behind "Change something…"
          and redrafts from the same chat. */}
        <Show
          when={!fromChat() || reviseOpen()}
          fallback={
            <button
              type="button"
              class="flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
              aria-expanded="false"
              onClick={() => setReviseOpen(true)}
            >
              <Sparkles size={14} aria-hidden="true" />
              <T>Change something…</T>
            </button>
          }
        >
          <div class="rounded-lg border border-primary/30 bg-primary/5 p-3">
            <label
              for="wf-describe"
              class="flex items-center gap-1.5 text-sm font-medium"
            >
              <Sparkles size={14} class="text-primary" aria-hidden="true" />
              {fromChat() || props.revisePrompt ? (
                <T>What should change?</T>
              ) : isEdit() ? (
                <T>Describe changes, and Ditto redrafts the steps</T>
              ) : (
                <T>Describe it, and Ditto drafts the steps</T>
              )}
            </label>
            <div class="mt-2 flex flex-col gap-2 sm:flex-row">
              <Textarea
                id="wf-describe"
                ref={(el: HTMLTextAreaElement) => {
                  if (fromChat() || props.revisePrompt)
                    queueMicrotask(() => el.focus())
                }}
                value={prompt()}
                onInput={(e) => setPrompt(e.currentTarget.value)}
                rows={2}
                placeholder={
                  fromChat()
                    ? t(msg("e.g. also email me the result"))
                    : isEdit()
                      ? t(
                          msg(
                            "e.g. also post the summary to Slack, and keep revising the draft until it's approved"
                          )
                        )
                      : t(
                          msg(
                            "e.g. Every Monday, gather my open PRs and email me a summary"
                          )
                        )
                }
                class="flex-1"
              />
              <div class="flex shrink-0 items-start gap-2">
                <Button
                  type="button"
                  onClick={generate}
                  disabled={generating() || !prompt().trim()}
                >
                  <Show
                    when={generating()}
                    fallback={
                      <>
                        <Sparkles size={14} />{" "}
                        {isEdit() || fromChat() ? (
                          <T>Redraft</T>
                        ) : (
                          <T>Generate</T>
                        )}
                      </>
                    }
                  >
                    <Loader2 size={14} class="animate-spin" /> <T>Drafting…</T>
                  </Show>
                </Button>
                <Show when={fromChat()}>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={generating()}
                    onClick={() => {
                      setReviseOpen(false)
                      setGenError("")
                    }}
                  >
                    <T>Never mind</T>
                  </Button>
                </Show>
              </div>
            </div>
            <Show when={genError()}>
              <p class="mt-1 text-xs text-destructive">{genError()}</p>
            </Show>
          </div>
        </Show>

        <Show when={!fromChat()}>
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium">
              <T>Name</T>
            </span>
            <Input
              value={f.name}
              onInput={(e) => set("name", e.currentTarget.value)}
              placeholder={t(msg("e.g. Weekly research digest"))}
            />
          </label>
        </Show>

        {/* Simple step list. Stays mounted (hidden) under the graph editor so
          switching back never loses the linear steps. */}
        <div class="flex flex-col gap-5" classList={{ hidden: advanced() }}>
          <Show
            when={inputsOpen() || inputIssues().length > 0}
            fallback={inputsSummary()}
          >
            <WorkflowInputsSection
              inputs={f.inputs}
              problems={inputIssues()}
              usedBy={stepsUsing}
              scheduled={f.runMode !== "manual"}
              onAdd={addInput}
              onLabel={renameInput}
              onLabelDone={fixInputName}
              onType={setInputType}
              onDefault={setInputDefault}
              onRequired={(id, required) => setInput(id, { required })}
              onRemove={removeInput}
            />
          </Show>
          <div class="flex flex-col gap-3">
            <span class="text-sm font-medium">
              <T>Steps</T>
            </span>
            <For each={f.steps}>{(step, i) => stepCard(step, i)}</For>
            <div class="flex flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <button
                type="button"
                class="flex min-h-11 items-center gap-1.5 rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                onClick={addStep}
              >
                <Plus size={15} aria-hidden="true" /> <T>Add step</T>
              </button>
              {/* Branches/loops/parallel — the same page, inline, no navigation. */}
              <button
                type="button"
                class="flex min-h-11 items-center gap-1.5 rounded-md text-left text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                onClick={() => goAdvanced()}
              >
                <Network size={13} class="shrink-0" aria-hidden="true" />
                <span>
                  <T>Need branches or loops? Open the graph editor</T>
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Graph editor: an in-place expansion of this same page. Mounted once
          opened and toggled with the simple list via `hidden` so no work is lost. */}
        <Show when={advEntered()}>
          <div class="flex flex-col gap-3" classList={{ hidden: !advanced() }}>
            <div class="flex items-center justify-between gap-2">
              <button
                type="button"
                class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setAdvanced(false)}
              >
                <ArrowLeft size={14} /> <T>Back to simple steps</T>
              </button>
              <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Network size={13} /> <T>Graph editor</T>
              </span>
            </div>
            <div class="rounded-lg border border-border bg-muted/10 p-3">
              <RecipeForm
                embedded
                initialSpec={advSpec() ?? undefined}
                onReady={setAdvHandle}
                onDone={requestClose}
              />
            </div>
          </div>
        </Show>

        {scheduleFieldset()}

        {/* The consent for what runs without asking: pressing Create (or
          Save) is the agreement, so it sits right above that button. */}
        <Show when={autoRunTools().length}>
          <p
            id="wf-auto-run"
            class="flex items-start gap-2 text-sm text-foreground"
          >
            <ShieldCheck
              size={16}
              class="mt-0.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span>
              {t(msg("Runs on its own without asking: {{tools}}."), {
                tools: toolPhrases(autoRunTools()),
              })}{" "}
              {isEdit() ? (
                <T>Saving the workflow allows this.</T>
              ) : (
                <T>Creating the workflow allows this.</T>
              )}
            </span>
          </p>
        </Show>

        <Show when={validationError()}>
          <p class="text-sm text-destructive">{validationError()}</p>
        </Show>
        <Show when={!validationError() && serverError()}>
          <p id="wf-save-error" role="alert" class="text-sm text-destructive">
            {serverError()}
          </p>
        </Show>

        <Show when={triedShort()}>
          <p id="wf-tried-short" class="text-sm text-muted-foreground">
            <T>
              It didn't work fully when tried. You can still create it, or
              change something first.
            </T>
          </p>
        </Show>

        <div class="flex items-center gap-2">
          <Button
            type="submit"
            disabled={saving() || !!validationError()}
            aria-describedby={
              [
                autoRunTools().length ? "wf-auto-run" : "",
                serverError() ? "wf-save-error" : "",
                triedShort() ? "wf-tried-short" : "",
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
          >
            {saving() ? (
              <T>Saving…</T>
            ) : isEdit() ? (
              <T>Save workflow</T>
            ) : (
              <T>Create workflow</T>
            )}
          </Button>
          <Button type="button" variant="outline" onClick={requestClose}>
            <T>Cancel</T>
          </Button>
        </div>
      </fieldset>
    </form>
  )
}

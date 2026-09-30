import {
  ArrowLeft,
  Code2,
  Loader2,
  Network,
  Plus,
  Sparkles,
  TextCursorInput,
  Trash2,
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
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useQueryClient } from "@tanstack/solid-query"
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
  inputNameFromLabel,
  inputProblems,
  insertToken,
  parseDefault,
  renameInputRefs,
  stepUsesInput,
  toEditorInput,
  unknownInputRefs,
} from "./workflowInputs"
import { WorkflowInputsSection } from "./WorkflowInputsSection"
import type { AutomationWriteSpec } from "@/api/automations"
import {
  createRecipe as apiCreateRecipe,
  updateRecipe as apiUpdateRecipe,
  type InputParam,
  type InputType,
  type RecipeSource,
  type RecipeWriteSpec,
  synthesizeRecipe,
} from "@/api/recipes"
import { toolAction } from "@/components/recipes/stepDescription"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useFormDraft } from "@/hooks/useFormDraft"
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
  seedSchedule?: {
    runMode: RunMode
    cronExpr?: string
    runAt?: string
    timezone?: string
  }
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
  // Open the run history for the workflow being edited.
  onViewRuns?: () => void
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
  const createRecipe = useCreateRecipe()
  const updateRecipe = useUpdateRecipe()
  const createAutomation = useCreateAutomation()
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
  const [prompt, setPrompt] = createSignal("")
  const [generating, setGenerating] = createSignal(false)
  const [genError, setGenError] = createSignal("")
  const generate = async () => {
    const desc = prompt().trim()
    const uid = user()?.uid
    if (!desc || !uid) return
    setGenerating(true)
    setGenError("")
    try {
      const res = await synthesizeRecipe(uid, desc)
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
  // Renaming derives the machine name from the new label and moves every
  // step's reference along with it, so a rename never cuts a step off. While
  // the new name clashes with another input (mid-typing), the references stay
  // where they are; the clash blocks saving until it is resolved.
  const renameInput = (id: number, label: string) => {
    const input = f.inputs.find((x) => x.id === id)
    if (!input) return
    const others = f.inputs.filter((x) => x.id !== id)
    const name = inputNameFromLabel(
      label,
      others.map((o) => o.name)
    )
    const clash =
      !name || others.some((o) => o.name === name || o.refName === name)
    let refName = input.refName
    if (!clash && name !== refName) {
      const shared = others.some((o) => o.refName === refName)
      if (refName && !shared)
        for (const step of f.steps) {
          const patch = renameInputRefs(step, refName, name)
          if (patch) setStep(step.id, patch)
        }
      refName = name
    }
    setInput(id, { label, name, refName })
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
  // The step numbers (1-based) reading an input, by the name its references use.
  const stepsUsing = (input: EditorInput): number[] =>
    f.steps.flatMap((s, i) => (stepUsesInput(s, input.refName) ? [i + 1] : []))
  const namedInputs = () => f.inputs.filter((i) => i.name && i.label.trim())
  const inputLabelsFor = (s: WFStep) =>
    f.inputs
      .filter((i) => stepUsesInput(s, i.refName))
      .map((i) => i.label.trim() || i.name)
  const missingInputsFor = (s: WFStep) =>
    unknownInputRefs(
      s,
      f.inputs.flatMap((i) => [i.name, i.refName])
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
    const token = `${isCode ? "context." : ""}inputs.${input.refName}`
    const next = insertToken(text, start, end, token)
    setStep(step.id, {
      ...(isCode ? { script: next.text } : { goal: next.text }),
      inputMapping: exposeInputs(step.inputMapping),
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

  // Where the draft went beyond the chat it came from, in plain words.
  const toolsNotInTraceLine = () => {
    const tools = props.toolsNotInTrace ?? []
    if (!tools.length) return ""
    return t(msg("This adds tools you didn't use in chat: {{tools}}"), {
      tools: tools.map((name) => toolAction(name, t)).join(", "),
    })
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
    return null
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
    } catch {
      // Mutation onError surfaces a toast; keep the editor open and re-enable
      // autosave so the user can retry.
      draft.resume()
    } finally {
      if (!disposed) setSubmitting(false)
    }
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
      <p class="text-xs text-muted-foreground">{runSummary()}</p>
      <Show when={f.runMode === "once"}>
        <Input
          type="datetime-local"
          value={f.runAt}
          onInput={(e) => set("runAt", e.currentTarget.value)}
          class="max-w-xs"
        />
      </Show>
      <Show when={f.runMode === "cron"}>
        <CronBuilder value={f.cronExpr} onChange={(c) => set("cronExpr", c)} />
      </Show>
    </fieldset>
  )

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
          <div>
            <h3 class="text-lg font-semibold">
              {isEdit() ? <T>Edit workflow</T> : <T>New workflow</T>}
            </h3>
            <p class="mt-0.5 text-sm text-muted-foreground">
              <T>
                One or more steps Ditto runs for you. Each step is an AI goal or
                a bit of code; results flow from one step to the next.
              </T>
            </p>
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

        {/* Draft autosave notice + failure warning (create only). */}
        <Show when={!isEdit()}>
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
          loops, and parallel steps in the graph editor. */}
        <div class="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div class="flex items-center gap-1.5 text-sm font-medium">
            <Sparkles size={14} class="text-primary" />
            {isEdit() ? (
              <T>Describe changes, and Ditto redrafts the steps</T>
            ) : (
              <T>Describe it, and Ditto drafts the steps</T>
            )}
          </div>
          <div class="mt-2 flex flex-col gap-2 sm:flex-row">
            <Textarea
              value={prompt()}
              onInput={(e) => setPrompt(e.currentTarget.value)}
              rows={2}
              placeholder={
                isEdit()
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
            <Button
              type="button"
              class="shrink-0 self-start"
              onClick={generate}
              disabled={generating() || !prompt().trim()}
            >
              <Show
                when={generating()}
                fallback={
                  <>
                    <Sparkles size={14} />{" "}
                    {isEdit() ? <T>Redraft</T> : <T>Generate</T>}
                  </>
                }
              >
                <Loader2 size={14} class="animate-spin" /> <T>Drafting…</T>
              </Show>
            </Button>
          </div>
          <Show when={genError()}>
            <p class="mt-1 text-xs text-destructive">{genError()}</p>
          </Show>
        </div>

        <Show when={toolsNotInTraceLine()}>
          <p class="text-sm text-muted-foreground">{toolsNotInTraceLine()}</p>
        </Show>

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

        {/* Simple step list. Stays mounted (hidden) under the graph editor so
          switching back never loses the linear steps. */}
        <div class="flex flex-col gap-5" classList={{ hidden: advanced() }}>
          <WorkflowInputsSection
            inputs={f.inputs}
            problems={inputIssues()}
            usedBy={stepsUsing}
            scheduled={f.runMode !== "manual"}
            onAdd={addInput}
            onLabel={renameInput}
            onType={setInputType}
            onDefault={setInputDefault}
            onRequired={(id, required) => setInput(id, { required })}
            onRemove={removeInput}
          />
          <div class="flex flex-col gap-3">
            <span class="text-sm font-medium">
              <T>Steps</T>
            </span>
            <For each={f.steps}>
              {(step, i) => (
                <div class="rounded-lg border border-border p-3">
                  <div class="mb-2 flex items-center justify-between gap-2">
                    <span class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <T>
                        Step <Var>{i() + 1}</Var>
                      </T>
                    </span>
                    <div class="flex items-center gap-2">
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
                            n: i() + 1,
                          })}
                          onClick={() => removeStep(step.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </Show>
                    </div>
                  </div>
                  <Show
                    when={step.type === "agentic"}
                    fallback={
                      <Textarea
                        ref={(el: HTMLTextAreaElement) =>
                          goalFields.set(step.id, el)
                        }
                        aria-label={t(msg("Code for step {{n}}"), {
                          n: i() + 1,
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
                      ref={(el: HTMLTextAreaElement) =>
                        goalFields.set(step.id, el)
                      }
                      aria-label={t(msg("Goal for step {{n}}"), { n: i() + 1 })}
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
                        n: i() + 1,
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
                </div>
              )}
            </For>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                class="flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                onClick={addStep}
              >
                <Plus size={15} /> <T>Add step</T>
              </button>
              {/* Branches/loops/parallel — the same page, inline, no navigation. */}
              <button
                type="button"
                class="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
                onClick={() => goAdvanced()}
              >
                <Network size={13} />{" "}
                <T>Need branches or loops? Open the graph editor</T>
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

        <Show when={validationError()}>
          <p class="text-sm text-destructive">{validationError()}</p>
        </Show>

        <div class="flex items-center gap-2">
          <Button type="submit" disabled={saving() || !!validationError()}>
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

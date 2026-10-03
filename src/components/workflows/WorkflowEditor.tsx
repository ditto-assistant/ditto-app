import {
  ArrowLeft,
  Code2,
  Loader2,
  Network,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useQueryClient } from "@tanstack/solid-query"
import {
  briefOutcome,
  currentForChange,
  identityFor,
  outcomeOf,
  type PendingQuestion,
  planSteps,
  specHasContent,
} from "./describeFollowUp"
import { ConnectAppButton } from "./ConnectAppButton"
import { type BuildStage, WorkflowBuildProgress } from "./WorkflowBuildProgress"
import { simpleStepsToSpec } from "./simpleStepSpec"
import type { AutomationWriteSpec } from "@/api/automations"
import {
  createRecipe as apiCreateRecipe,
  updateRecipe as apiUpdateRecipe,
  briefRecipe,
  checkRecipe,
  type RecipeWriteSpec,
  synthesizeRecipe,
  type UnmetNeed,
  type WorkflowBrief,
} from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useFormDraft } from "@/hooks/useFormDraft"
import { requestAI } from "@/hooks/useHomeScreen"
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
interface WFStep {
  // Editor-local key for <For>; NOT the persisted step id.
  id: number
  type: "agentic" | "script"
  goal: string
  script: string
  // Carried straight through from the loaded workflow so a save preserves what
  // this editor does not expose. Without backendId a save replaces the step,
  // which mints a new id and breaks any run suspended on it; without
  // autoApproveTools a save silently disarms the pre-authorization that keeps a
  // scheduled workflow from parking on its first gated tool call; without model
  // a save quietly moves a step the author pinned to a model back onto the
  // default one; without outputKey a save renames the variable later steps read
  // this step's result by; without inputMapping the step forgets which earlier
  // results it reads.
  backendId?: string
  name?: string
  autoApproveTools?: string[]
  allowedTools?: string[]
  model?: string
  outputKey?: string
  inputMapping?: unknown
}

type RunMode = "manual" | "once" | "cron"

interface WFState {
  name: string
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
  seedSteps?: {
    type: "agentic" | "script"
    goal?: string
    script?: string
    backendId?: string
    name?: string
    autoApproveTools?: string[]
    allowedTools?: string[]
    model?: string
    outputKey?: string
    inputMapping?: unknown
  }[]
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
  // Open the run history for the workflow being edited.
  onViewRuns?: () => void
  onDone: () => void
  // The rows the save wrote, so the caller can open the workflow it just made.
  onSaved?: (saved: { recipeId: string; automationId?: string }) => void
}> = (props) => {
  const t = useT()
  const seeded = (): WFStep[] => {
    if (props.seedSteps && props.seedSteps.length)
      return props.seedSteps.map((s) => ({
        id: nextStepId++,
        type: s.type,
        goal: s.goal ?? "",
        script: s.script ?? "",
        backendId: s.backendId,
        name: s.name,
        autoApproveTools: s.autoApproveTools,
        allowedTools: s.allowedTools,
        model: s.model,
        outputKey: s.outputKey,
        inputMapping: s.inputMapping,
      }))
    return [blankStep()]
  }
  const [f, set] = createStore<WFState>({
    name: props.seedName ?? "",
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
  // Ditto asked a question instead of drafting: the next thing typed is the
  // answer to it, sent with the request it was about.
  const [pendingQuestion, setPendingQuestion] =
    createSignal<PendingQuestion | null>(null)
  // What the last request asked for that a workflow cannot do. `declined`
  // means nothing was drafted because of it.
  const [unmet, setUnmet] = createSignal<UnmetNeed[]>([])
  const [declined, setDeclined] = createSignal(false)
  // Ditto returned its best attempt but could not fix every problem in it.
  const [unfinished, setUnfinished] = createSignal(false)
  // The plan for the request, shown as soon as it is known and while the steps
  // are still being written.
  const [plan, setPlan] = createSignal<WorkflowBrief | null>(null)
  // Which pass is running while Ditto builds the workflow, and whether this
  // run is a change to an existing one (a single pass).
  const [stage, setStage] = createSignal<BuildStage | null>(null)
  const [changing, setChanging] = createSignal(false)
  // What the check fixed before the draft was shown, in Ditto's words.
  const [fixedNotes, setFixedNotes] = createSignal<string[]>([])
  // Once the editor holds a workflow, what is typed is a change to it.
  const describingChange = () =>
    isEdit() || (!pendingQuestion() && specHasContent(recipeSpec()))
  const askSomethingElse = () => {
    const q = pendingQuestion()
    if (!q) return
    setPendingQuestion(null)
    setPrompt(q.request)
  }
  const generate = async () => {
    const typed = prompt().trim()
    const uid = user()?.uid
    if (!typed || !uid) return
    // An answer goes back with the request it answers; anything else is the
    // request itself.
    const asked = pendingQuestion()
    const desc = asked ? asked.request : typed
    const clarifications = asked
      ? [...asked.answered, { question: asked.question, answer: typed }]
      : []
    // With a workflow already in the editor, send it: Ditto applies the change
    // to it instead of drafting a new workflow from the change text alone.
    const spec = recipeSpec()
    const change = spec && specHasContent(spec) ? currentForChange(spec) : null
    setGenerating(true)
    setGenError("")
    setDeclined(false)
    setUnfinished(false)
    setPlan(null)
    setFixedNotes([])
    setChanging(!!change)
    setStage(change ? "write" : "understand")
    const stale = () =>
      disposed || leaving() || submitting() || user()?.uid !== editorUserID
    try {
      // A new request gets its plan first: in a couple of seconds the person
      // sees what Ditto will do, or its question, or what is missing, instead
      // of a spinner until every step is written. A change to an existing
      // workflow has no plan of its own. A backend without the plan endpoint
      // just goes on to write the steps.
      if (!change) {
        const planned = await briefRecipe(uid, desc, { clarifications })
        if (stale()) return
        const brief = planned.ok
        if (brief) {
          setUnmet(brief.unmet)
          switch (briefOutcome(brief)) {
            case "question":
              setPendingQuestion({
                question: brief.question,
                request: desc,
                answered: clarifications,
              })
              setPrompt("")
              return
            case "declined":
              setPendingQuestion(null)
              if (asked) setPrompt(desc)
              setDeclined(true)
              return
          }
          setPlan(brief)
          // The request said when to run: fill it in, unless the person has
          // already chosen a schedule themselves.
          if (brief.cron && f.runMode === "manual") {
            set("cronExpr", brief.cron)
            set("runMode", "cron")
          }
          if (brief.name && !f.name.trim()) set("name", brief.name)
        }
      }
      setStage("write")
      const res = await synthesizeRecipe(uid, desc, {
        current: change?.current,
        clarifications,
        // A new workflow is checked as its own pass, so the person sees it
        // happen. A change is a single pass.
        skipCheck: !change,
      })
      if (stale()) return
      if (res.err || !res.ok) {
        setGenError(t(msg("Couldn't draft a workflow — try rephrasing.")))
        return
      }
      let d = res.ok
      // The last pass: check the draft against the request. Ditto may hand
      // back a repaired draft; that is the one to show. A backend without the
      // check simply keeps the draft it built.
      if (!change && d.steps.length > 0) {
        setStage("check")
        const checked = await checkRecipe(uid, desc, d, { clarifications })
        if (stale()) return
        if (checked.ok && checked.ok.steps.length > 0) {
          d = checked.ok
          if (d.repaired && d.review) {
            setFixedNotes([
              ...d.review.limits,
              ...d.review.missing,
              ...d.review.overclaims,
            ])
          }
        }
      }
      setUnmet(d.unmet)
      switch (outcomeOf(d)) {
        case "question":
          setPendingQuestion({
            question: d.question,
            request: desc,
            answered: clarifications,
          })
          setPrompt("")
          return
        case "declined":
          // Leave the request in the box so it can be reworded.
          setPendingQuestion(null)
          if (asked) setPrompt(desc)
          setDeclined(true)
          return
        case "empty":
          setGenError(
            t(msg("The draft came back empty. Try describing it differently."))
          )
          return
      }
      setPendingQuestion(null)
      setPrompt("")
      setUnfinished(!d.ok)
      // Keep the user's name if they've already set one; otherwise adopt the
      // drafted name.
      if (d.name && !f.name.trim()) set("name", d.name)
      const branchy =
        (d.edges?.length ?? 0) > 0 ||
        d.steps.some((s) => s.kind !== "agentic" && s.kind !== "script")
      // Full write spec preserving control nodes, guards, conditions, and inputs
      // (not just name/goal/script) so a rich draft survives into the graph editor.
      const spec: RecipeWriteSpec = {
        name: d.name || f.name.trim() || "New workflow",
        description: d.description,
        status: "draft",
        steps: d.steps.map((s) => ({
          name: s.name,
          key: s.key,
          kind: s.kind,
          goal: s.goal,
          script: s.script,
          outputKey: s.outputKey,
          onError: s.onError,
          control: s.control,
          condition: s.condition,
          allowedTools: s.allowedTools,
          outputSchema: s.outputSchema,
          suggestNextSteps: s.suggestNextSteps,
          inputMapping: s.inputMapping ?? undefined,
          // A step Ditto kept is still the same step.
          ...identityFor(s, change?.identity),
        })),
        edges: (d.edges ?? []).map((e) => ({
          from: e.from,
          to: e.to,
          kind: e.kind,
          guard: e.guard,
          maxIterations: e.maxIterations,
        })),
        inputSchema: d.inputSchema,
      }
      // Route into whichever surface is active.
      if (advanced()) {
        const h = advHandle()
        if (h) h.load(spec)
        else goAdvanced(spec)
        return
      }
      if (branchy) {
        goAdvanced(spec)
        return
      }
      // Linear draft in simple mode → fill the step list right here.
      set(
        "steps",
        d.steps.map((s) => {
          const kept = identityFor(s, change?.identity)
          return {
            id: nextStepId++,
            type: s.kind === "script" ? "script" : "agentic",
            goal: s.goal ?? "",
            script: s.script ?? "",
            // A drafted linear flow threads data through these, so keep them.
            name: s.name,
            allowedTools: s.allowedTools,
            outputKey: s.outputKey,
            inputMapping: s.inputMapping ?? undefined,
            // A step Ditto kept is still the same step.
            backendId: kept.id,
            model: kept.model,
            autoApproveTools: kept.autoApproveTools,
          }
        })
      )
    } catch {
      setGenError(t(msg("Couldn't draft a workflow — try again.")))
    } finally {
      setGenerating(false)
      setStage(null)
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
    inputSchema: [],
  })

  // The recipe spec to persist: the graph editor's live spec when advanced (with
  // the name WorkflowEditor owns), else the simple step flow. Null while the
  // embedded editor is mounting and hasn't reported its handle yet.
  const recipeSpec = (): RecipeWriteSpec | null => {
    if (advanced()) {
      const h = advHandle()
      if (!h) return null
      return { ...h.spec(), name: f.name.trim() }
    }
    return toRecipeSpec()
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
            <Switch>
              <Match when={pendingQuestion()}>
                <T>Ditto needs one thing first</T>
              </Match>
              <Match when={describingChange()}>
                <T>Describe a change, and Ditto updates the steps</T>
              </Match>
              <Match when={true}>
                <T>Describe it, and Ditto drafts the steps</T>
              </Match>
            </Switch>
          </div>
          <Show when={pendingQuestion()}>
            {(q) => (
              <div class="mt-2" role="status" aria-live="polite">
                <p class="text-sm" data-testid="workflow-question">
                  {q().question}
                </p>
                <button
                  type="button"
                  class="mt-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  onClick={askSomethingElse}
                >
                  <T>Change my request instead</T>
                </button>
              </div>
            )}
          </Show>
          <div class="mt-2 flex flex-col gap-2 sm:flex-row">
            <Textarea
              value={prompt()}
              onInput={(e) => setPrompt(e.currentTarget.value)}
              rows={2}
              aria-label={
                pendingQuestion()
                  ? t(msg("Your answer"))
                  : t(msg("Describe the workflow"))
              }
              placeholder={
                pendingQuestion()
                  ? t(msg("Type your answer"))
                  : describingChange()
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
                    <Switch>
                      <Match when={pendingQuestion()}>
                        <T>Answer</T>
                      </Match>
                      <Match when={describingChange()}>
                        <T>Update</T>
                      </Match>
                      <Match when={true}>
                        <T>Generate</T>
                      </Match>
                    </Switch>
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
          <Show when={generating() && stage()}>
            {(at) => <WorkflowBuildProgress stage={at()} change={changing()} />}
          </Show>
          <Show when={plan()}>
            {(p) => (
              <div
                class="mt-2 rounded-md border border-border bg-background p-2.5 text-sm"
                role="status"
                aria-live="polite"
                data-testid="workflow-plan"
              >
                <p class="font-medium">
                  {generating() ? <T>The plan</T> : <T>Here's what it does</T>}
                </p>
                <Show when={p().task}>
                  <p class="mt-1">{p().task}</p>
                </Show>
                <Show when={planSteps(p()).length > 0}>
                  <ol class="mt-1 flex list-decimal flex-col gap-0.5 pl-5">
                    <For each={planSteps(p())}>{(s) => <li>{s}</li>}</For>
                  </ol>
                </Show>
              </div>
            )}
          </Show>
          <Show when={fixedNotes().length > 0}>
            <div
              class="mt-2 rounded-md border border-border bg-background p-2.5 text-sm"
              role="status"
              data-testid="workflow-fixed"
            >
              <p class="font-medium">
                <T>Ditto checked this and fixed it before showing you</T>
              </p>
              <ul class="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-muted-foreground">
                <For each={fixedNotes()}>{(n) => <li>{n}</li>}</For>
              </ul>
            </div>
          </Show>
          <Show when={unfinished()}>
            <p
              class="mt-1 text-xs text-destructive"
              role="status"
              data-testid="workflow-unfinished"
            >
              <T>
                Ditto couldn't finish this draft. Check each step before you
                save, or describe it differently.
              </T>
            </p>
          </Show>
          <Show when={unmet().length > 0}>
            <div
              class="mt-2 rounded-md border border-border bg-background p-2.5 text-sm"
              role="status"
              aria-live="polite"
              data-testid="workflow-unmet"
            >
              <p class="font-medium">
                {declined() ? (
                  <T>Ditto can't build this yet</T>
                ) : (
                  <T>Good to know</T>
                )}
              </p>
              <ul class="mt-1 flex list-disc flex-col gap-1 pl-5">
                <For each={unmet()}>
                  {(u) => (
                    <li>
                      <Switch>
                        <Match when={u.instead}>
                          {t(msg("It can't {{need}}, so it {{instead}}."), {
                            need: u.need,
                            instead: u.instead,
                          })}
                        </Match>
                        <Match when={u.kind === "connect_app" && u.app}>
                          <span>
                            {t(msg("To {{need}}, connect {{app}} first."), {
                              need: u.need,
                              app: u.app,
                            })}
                          </span>
                          {/* An app from Ditto's catalog connects right here. */}
                          <Show
                            when={u.appSlug && u.appProvider === "composio"}
                          >
                            <span class="ml-2 inline-block align-middle">
                              <ConnectAppButton
                                size="xs"
                                requirement={{
                                  app: u.app,
                                  tools: [],
                                  connect: {
                                    kind: "composio",
                                    toolkit: u.appSlug,
                                  },
                                }}
                              />
                            </span>
                          </Show>
                        </Match>
                        <Match when={u.kind === "connect_app"}>
                          {t(
                            msg(
                              "To {{need}}, connect an app that can do it first."
                            ),
                            { need: u.need }
                          )}
                        </Match>
                        <Match when={true}>
                          {t(msg("A workflow can't {{need}}."), {
                            need: u.need,
                          })}
                        </Match>
                      </Switch>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={declined()}>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <Show when={unmet().some((u) => u.kind === "connect_app")}>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        runAfterSurfaceLeave(() => requestAI("apps"))
                      }
                    >
                      <T>Open Apps & services</T>
                    </Button>
                  </Show>
                  <span class="text-xs text-muted-foreground">
                    <T>
                      Once it is connected, press Generate again. You can also
                      change the request above.
                    </T>
                  </span>
                </div>
              </Show>
            </div>
          </Show>
        </div>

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
        <div class="flex flex-col gap-3" classList={{ hidden: advanced() }}>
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
                        aria-label={t(msg("Remove step {{n}}"), { n: i() + 1 })}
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

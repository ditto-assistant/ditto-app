import { ArrowLeft, Code2, Plus, Sparkles, Trash2 } from "lucide-solid"
import { Component, createMemo, For, Show } from "solid-js"
import { createStore, produce } from "solid-js/store"
import type { AutomationWriteSpec } from "@/api/automations"
import type { RecipeWriteSpec } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  useCreateAutomation,
  useDeleteAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import { useCreateRecipe, useUpdateRecipe } from "@/hooks/useRecipes"
import { CronBuilder } from "@/components/automations/CronBuilder"
import { planWorkflowSave, type WorkflowBacking } from "./workflowSavePlan"

// One editable step: an AI goal or a bit of code. This is the whole vocabulary
// of a workflow — no "recipe", no "automation", no modes to choose between.
interface WFStep {
  id: number
  type: "agentic" | "script"
  goal: string
  script: string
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
 * steps (each an AI goal or a bit of code), and an optional schedule. Everything
 * lives on this one page, no navigation. On save it persists as a step flow (and,
 * when scheduled, wires the trigger) behind the scenes; the user never sees those
 * mechanics.
 */
export const WorkflowEditor: Component<{
  // Seed the steps + name (from a template, or an existing workflow being
  // edited). Steps derived from a linear step flow; branches live in the
  // advanced editor.
  seedName?: string
  seedSteps?: { type: "agentic" | "script"; goal?: string; script?: string }[]
  seedSchedule?: {
    runMode: RunMode
    cronExpr?: string
    runAt?: string
    timezone?: string
  }
  // When set, this is an EDIT: the backend rows already backing the workflow, so
  // save updates/reconciles them instead of creating fresh ones. keepAutomation
  // carries the existing schedule row's full spec so a save preserves its
  // advanced settings (budget, tools, limits) the simple editor doesn't expose.
  existing?: WorkflowBacking & { keepAutomation?: AutomationWriteSpec }
  // Open the run history for the workflow being edited.
  onViewRuns?: () => void
  onDone: () => void
  onSaved?: () => void
  // Escape hatch for branches/loops/parallel: hand the current steps to the
  // advanced graph editor.
  onAdvanced?: (spec: RecipeWriteSpec) => void
}> = (props) => {
  const seeded = (): WFStep[] => {
    if (props.seedSteps && props.seedSteps.length)
      return props.seedSteps.map((s) => ({
        id: nextStepId++,
        type: s.type,
        goal: s.goal ?? "",
        script: s.script ?? "",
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
  const createRecipe = useCreateRecipe()
  const updateRecipe = useUpdateRecipe()
  const createAutomation = useCreateAutomation()
  const updateAutomation = useUpdateAutomation()
  const deleteAutomation = useDeleteAutomation()
  const saving = () =>
    createRecipe.isPending ||
    updateRecipe.isPending ||
    createAutomation.isPending ||
    updateAutomation.isPending ||
    deleteAutomation.isPending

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

  const validationError = (): string | null => {
    if (!f.name.trim()) return "Give your workflow a name."
    if (!f.steps.every(stepFilled))
      return "Every step needs a goal or some code."
    if (f.runMode === "once" && !f.runAt) return "Pick a time to run."
    return null
  }

  // Build the persisted step flow from the editor's steps. outputKey lets later
  // steps read earlier results; the runner threads them automatically.
  const toRecipeSpec = (): RecipeWriteSpec => ({
    name: f.name.trim(),
    status: "active",
    steps: f.steps.map((s, i) => ({
      name: `Step ${i + 1}`,
      kind: s.type,
      goal: s.type === "agentic" ? s.goal.trim() : undefined,
      script: s.type === "script" ? s.script : undefined,
      outputKey: `step${i + 1}`,
      onError: "stop" as const,
    })),
    edges: [],
    inputSchema: [],
  })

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

  const save = async (e: Event) => {
    e.preventDefault()
    if (validationError()) return
    const plan = planWorkflowSave(props.existing ?? {}, f.runMode !== "manual")
    try {
      // 1. The steps always live in a recipe: create or update it.
      let recipeId = props.existing?.recipeId ?? ""
      if (plan.recipe === "create") {
        recipeId = (await createRecipe.mutateAsync(toRecipeSpec())).id
      } else {
        await updateRecipe.mutateAsync({ id: recipeId, spec: toRecipeSpec() })
      }
      // 2. Reconcile the schedule (an automation that triggers the recipe).
      switch (plan.automation) {
        case "create":
          await createAutomation.mutateAsync(scheduleSpec(recipeId))
          break
        case "update":
          await updateAutomation.mutateAsync({
            id: props.existing!.automationId!,
            spec: scheduleSpec(recipeId),
          })
          break
        case "delete":
          await deleteAutomation.mutateAsync(props.existing!.automationId!)
          break
      }
      props.onSaved?.()
      props.onDone()
    } catch {
      // Mutation onError surfaces a toast; keep the editor open to retry.
    }
  }

  const runSummary = createMemo(() => {
    if (f.runMode === "manual") return "Runs only when you start it."
    if (f.runMode === "once") return "Runs once at the time you pick."
    return "Runs on a repeating schedule."
  })

  return (
    <form onSubmit={save} class="flex flex-col gap-5">
      <button
        type="button"
        class="flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onDone}
      >
        <ArrowLeft size={14} /> Cancel
      </button>

      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-semibold">
            {isEdit() ? "Edit workflow" : "New workflow"}
          </h3>
          <p class="mt-0.5 text-sm text-muted-foreground">
            One or more steps Ditto runs for you. Each step is an AI goal or a
            bit of code; results flow from one step to the next.
          </p>
        </div>
        <Show when={isEdit() && props.onViewRuns}>
          <button
            type="button"
            class="shrink-0 text-sm text-primary hover:underline"
            onClick={() => props.onViewRuns?.()}
          >
            View runs
          </button>
        </Show>
      </div>

      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-medium">Name</span>
        <Input
          value={f.name}
          onInput={(e) => set("name", e.currentTarget.value)}
          placeholder="e.g. Weekly research digest"
        />
      </label>

      <div class="flex flex-col gap-3">
        <span class="text-sm font-medium">Steps</span>
        <For each={f.steps}>
          {(step, i) => (
            <div class="rounded-lg border border-border p-3">
              <div class="mb-2 flex items-center justify-between gap-2">
                <span class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Step {i() + 1}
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
                      <Sparkles size={12} /> AI goal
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
                      <Code2 size={12} /> Code
                    </button>
                  </div>
                  <Show when={f.steps.length > 1}>
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-destructive"
                      aria-label={`Remove step ${i() + 1}`}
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
                    placeholder={
                      'Code that calls tools, e.g.\nconst r = tools.search_web({ queries: ["..."] })\nreturn r'
                    }
                  />
                }
              >
                <Textarea
                  value={step.goal}
                  onInput={(e) =>
                    setStep(step.id, { goal: e.currentTarget.value })
                  }
                  rows={2}
                  placeholder="What should this step do? e.g. Search my memories from the past week and summarize the themes."
                />
              </Show>
            </div>
          )}
        </For>
        <button
          type="button"
          class="flex items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline"
          onClick={addStep}
        >
          <Plus size={15} /> Add step
        </button>
      </div>

      <fieldset class="flex flex-col gap-2">
        <legend class="text-sm font-medium">When it runs</legend>
        <div class="flex flex-wrap gap-3 text-sm">
          <For
            each={
              [
                ["manual", "Only when I start it"],
                ["once", "Once, at a time"],
                ["cron", "On a schedule"],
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
                {label}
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
          <CronBuilder
            value={f.cronExpr}
            onChange={(c) => set("cronExpr", c)}
          />
        </Show>
      </fieldset>

      <div class="flex items-center gap-2">
        <Button type="submit" disabled={saving() || !!validationError()}>
          {saving()
            ? "Saving…"
            : isEdit()
              ? "Save workflow"
              : "Create workflow"}
        </Button>
        <Button type="button" variant="outline" onClick={props.onDone}>
          Cancel
        </Button>
        <Show when={props.onAdvanced && f.steps.length > 1}>
          <button
            type="button"
            class="ml-auto text-xs text-muted-foreground hover:text-foreground hover:underline"
            onClick={() => props.onAdvanced?.(toRecipeSpec())}
          >
            Need branches or loops? Advanced editor
          </button>
        </Show>
      </div>
      <Show when={validationError()}>
        <p class="text-sm text-destructive">{validationError()}</p>
      </Show>
    </form>
  )
}

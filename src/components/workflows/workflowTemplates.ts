import { snapshot } from "solid-js"
import type { InputParam, RecipeWriteSpec, WorkflowPlan } from "@/api/recipes"
import type { WorkflowTemplateOffer } from "@/api/workflowTemplates"
import { formatCron } from "@/components/automations/cronFormat"
import type { SimpleSeedStep } from "./simpleStepSpec"

/**
 * A starter workflow, as served by the backend catalog
 * (GET /workflow-templates, pkg/services/workflowtemplates) and resolved
 * against this person's connections: `ready`, the apps it still needs
 * (`missing`), and optional apps that would add to it (`enhancements`).
 */
export type WorkflowTemplate = WorkflowTemplateOffer

/** The category that holds everything needing a repository or a coding agent. */
export const DEVELOPER_CATEGORY = "For developers"

/**
 * A one-step template with no inputs seeds the simple step editor; anything
 * else (several steps, a graph, declared inputs) opens the full editor with
 * the spec as-is, so nothing about it is lost.
 */
export function isSimpleTemplate(t: WorkflowTemplate): boolean {
  const steps = t.spec.steps ?? []
  return (
    steps.length === 1 &&
    (t.spec.edges ?? []).length === 0 &&
    (t.spec.inputSchema ?? []).length === 0 &&
    (steps[0].kind === "agentic" || steps[0].kind === "script")
  )
}

/** Categories present in a template list, in the catalog's display order. */
export function workflowTemplateCategories(
  templates: WorkflowTemplate[],
  order: string[] = []
): string[] {
  const present = new Set(templates.map((t) => t.category))
  return [
    ...order.filter((c) => present.has(c)),
    ...[...present].filter((c) => !order.includes(c)),
  ]
}

/**
 * The few starters shown before anything is chosen: the catalog's featured
 * ones. A catalog that marks none (an older backend) leads with its first
 * everyday ones instead, so the first screen is never empty.
 */
export function featuredTemplates(
  templates: WorkflowTemplate[],
  limit = 6
): WorkflowTemplate[] {
  // A developer template is never one of them, whatever the catalog marks.
  const featured = templates.filter(
    (t) => t.featured && t.category !== DEVELOPER_CATEGORY
  )
  if (featured.length > 0) return featured.slice(0, limit)
  return templates
    .filter((t) => t.category !== DEVELOPER_CATEGORY)
    .slice(0, limit)
}

/**
 * Templates matching what was typed: every word must appear somewhere in the
 * name, what it gives you, its description, its category or its apps.
 */
export function searchTemplates(
  templates: WorkflowTemplate[],
  query: string
): WorkflowTemplate[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return templates
  return templates.filter((t) => {
    const hay = [t.label, t.outcome ?? "", t.description, t.category, ...t.apps]
      .join(" ")
      .toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/**
 * When a template runs, in words ("Weekdays at 4:00 PM"), or undefined for
 * one that runs when the person starts it.
 */
export function templateWhen(t: WorkflowTemplate): string | undefined {
  // Blank is no schedule, here and in the editor seed below.
  const cron = t.schedule?.cronExpr.trim()
  return cron ? formatCron(cron) : undefined
}

/** What the WorkflowEditor is seeded with when a template is picked. */
export interface TemplateEditorSeed {
  name: string
  steps?: SimpleSeedStep[]
  inputs?: InputParam[]
  description?: string
  // The plan the steps were assembled from. With it the editor opens on an
  // outline whose parts can be changed, and saves the plan with the workflow.
  plan?: WorkflowPlan
  advancedSpec?: RecipeWriteSpec
  schedule?: { runMode: "cron"; cronExpr: string }
}

/**
 * The editor seed for a template. A straight list of steps opens in the simple
 * editor, behind its outline; one that branches or loops opens in the graph
 * editor, as a saved workflow of that shape does (see workflowEditSeed).
 * Either way the plan comes with it.
 */
export function templateEditorSeed(
  template: WorkflowTemplate
): TemplateEditorSeed {
  const t = snapshot(template)
  const spec = t.spec as RecipeWriteSpec
  const steps = spec.steps ?? []
  const base = {
    name: spec.name || t.label,
    plan: t.plan,
    // The template promises "every morning" / "every Monday"; keep it. One
    // with no expression promises nothing, and seeding it would let the
    // editor's default stand in as a schedule nobody chose.
    schedule: t.schedule?.cronExpr.trim()
      ? { runMode: "cron" as const, cronExpr: t.schedule.cronExpr }
      : undefined,
  }
  const linear =
    (spec.edges ?? []).length === 0 &&
    steps.every(
      (s) => s.kind === "agentic" || s.kind === "script" || s.kind === "ask"
    )
  if (!linear) return { ...base, advancedSpec: spec }
  return {
    ...base,
    description: spec.description,
    inputs: spec.inputSchema,
    steps: steps.map((s) => ({
      type:
        s.kind === "script" || s.kind === "ask" ? s.kind : ("agentic" as const),
      control: s.kind === "ask" ? s.control : undefined,
      goal: s.goal ?? "",
      script: s.script ?? "",
      name: s.name,
      // A template's tool list keeps an AI step fast (it is sent only these
      // schemas) and lets a script call what it pre-approved.
      allowedTools: s.allowedTools ?? [],
      autoApproveTools: s.autoApproveTools ?? [],
      model: s.model,
      outputKey: s.outputKey,
      inputMapping: s.inputMapping,
      // What the template's step answers with.
      outputSchema: s.outputSchema,
      suggestNextSteps: s.suggestNextSteps,
      onError: s.onError,
      condition: s.condition,
      limits: {
        timeoutSeconds: s.timeoutSeconds,
        maxToolCalls: s.maxToolCalls,
        maxTurns: s.maxTurns,
        budgetMillicents: s.budgetMillicents,
      },
    })),
  }
}

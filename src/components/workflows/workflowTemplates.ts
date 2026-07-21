import type { AutomationWriteSpec } from "@/api/automations"
import type { RecipeWriteSpec } from "@/api/recipes"
import { SIMPLE_WORKFLOW_TEMPLATES } from "@/components/automations/AutomationForm"
import { RECIPE_TEMPLATES } from "@/components/recipes/recipeTemplates"

/**
 * The single home for every workflow starter template — one-step "quick jobs"
 * (a goal or a Code Mode script on a schedule) and multi-step graph workflows —
 * so the create flow presents them all in one gallery. A `simple` template seeds
 * the one-step editor; a `graph` template opens the step canvas pre-built.
 */
export type WorkflowTemplate = {
  id: string
  label: string
  description: string
  category: string
  steps: number
} & (
  | { kind: "simple"; spec: AutomationWriteSpec }
  | { kind: "graph"; spec: RecipeWriteSpec }
)

// A one-step template's fields → a minimal automation write spec the form seeds
// from (schedule defaults to a cron when the template carries one).
function simpleSpec(
  apply: (typeof SIMPLE_WORKFLOW_TEMPLATES)[number]["apply"]
): AutomationWriteSpec {
  return {
    name: apply.name,
    description: apply.description ?? "",
    triggerType: apply.cronExpr ? "cron" : "once",
    cronExpr: apply.cronExpr ?? "",
    executionMode: apply.executionMode ?? "agentic",
    goal: apply.goal ?? "",
    script: apply.script ?? "",
  }
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  ...SIMPLE_WORKFLOW_TEMPLATES.map(
    (t): WorkflowTemplate => ({
      id: `simple-${t.label}`,
      label: t.label,
      description: t.apply.description ?? "",
      category: "Quick jobs",
      steps: 1,
      kind: "simple",
      spec: simpleSpec(t.apply),
    })
  ),
  ...RECIPE_TEMPLATES.map(
    (t): WorkflowTemplate => ({
      id: `graph-${t.label}`,
      label: t.label,
      description: t.description,
      category: t.category,
      steps: t.spec.steps.length,
      kind: "graph",
      spec: t.spec,
    })
  ),
]

// Categories in display order: quick jobs first (the simple default), then the
// richer multi-step sets.
export const WORKFLOW_TEMPLATE_CATEGORIES = (): string[] => {
  const seen = new Set<string>()
  const order: string[] = []
  for (const t of WORKFLOW_TEMPLATES)
    if (!seen.has(t.category)) {
      seen.add(t.category)
      order.push(t.category)
    }
  return order
}

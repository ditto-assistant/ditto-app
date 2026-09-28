import type { WorkflowTemplateOffer } from "@/api/workflowTemplates"

/**
 * A starter workflow, as served by the backend catalog
 * (GET /workflow-templates, pkg/services/workflowtemplates) and resolved
 * against this person's connections: `ready`, the apps it still needs
 * (`missing`), and optional apps that would add to it (`enhancements`).
 */
export type WorkflowTemplate = WorkflowTemplateOffer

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

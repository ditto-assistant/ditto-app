import type { AutomationWriteSpec } from "@/api/automations"
import type { Recipe, RecipeWriteSpec } from "@/api/recipes"
import { recipeToWriteSpec } from "./workflowEditSeed"

/**
 * Saving a workflow writes all of it, so a page opened before someone else's
 * save would put its old values back over theirs (DITTO-5237). Before a save,
 * the workflow is read again and compared with how this page opened: what was
 * not changed here is taken as it is now, and what was changed in both places
 * is for the person to decide.
 */

/** A part of a workflow that is changed, kept or replaced as a whole. */
export type WorkflowPart =
  | "name"
  | "description"
  | "steps"
  | "owner"
  | "report"
  | "schedule"

// Written in the same order by the same code, so the text can be compared.
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const text = (value: string | null | undefined) => (value ?? "").trim()

// Inputs belong to the steps that read them, and only a workflow of one AI
// step can run in a chat: taken apart, they could fit neither version.
const stepsOf = (recipe: Recipe) => {
  const { steps, edges, inputSchema } = recipeToWriteSpec(recipe)
  return { steps, edges, inputSchema, runsInChat: recipe.runsInChat === true }
}

// The page and the server leave out different empty fields.
const withoutEmpty = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutEmpty)
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value)
      // A step's key only links it to its edges; the server uses its id.
      .filter(([key]) => key !== "key")
      .map(([key, child]) => [key, withoutEmpty(child)] as const)
      .filter(
        ([, child]) =>
          child !== undefined &&
          child !== null &&
          child !== "" &&
          !(typeof child === "object" && Object.keys(child).length === 0)
      )
      .sort(([a], [b]) => (a < b ? -1 : 1))
  )
}
const sameSteps = (mine: RecipeWriteSpec, latest: Recipe) =>
  same(
    withoutEmpty({
      steps: mine.steps,
      edges: mine.edges,
      inputSchema: mine.inputSchema,
      runsInChat: mine.runsInChat === true,
    }),
    withoutEmpty(stepsOf(latest))
  )

/**
 * The spec to save, and the parts changed both here and elsewhere. For those
 * the spec holds this page's version: ask before saving it.
 */
export function mergeWorkflowSave(input: {
  // What this page would save.
  mine: RecipeWriteSpec
  // The parts changed on this page.
  changed: ReadonlySet<WorkflowPart>
  // The description went because the steps it was about were changed, not
  // because someone cleared it.
  descriptionDropped?: boolean
  opened: Recipe
  latest: Recipe
}): { spec: RecipeWriteSpec; conflicts: WorkflowPart[] } {
  const { mine, changed, opened, latest } = input
  const spec: RecipeWriteSpec = { ...mine }
  const conflicts: WorkflowPart[] = []

  if (!changed.has("name")) spec.name = latest.name
  else if (
    text(latest.name) !== text(opened.name) &&
    text(latest.name) !== text(mine.name)
  )
    conflicts.push("name")

  const newDescription = text(latest.description) !== text(opened.description)
  if (
    !changed.has("description") ||
    (newDescription && input.descriptionDropped)
  )
    spec.description = latest.description
  else if (
    newDescription &&
    text(latest.description) !== text(mine.description)
  )
    conflicts.push("description")

  if (!changed.has("steps")) {
    Object.assign(spec, stepsOf(latest))
    spec.plan = latest.plan ?? undefined
  } else if (
    !same(stepsOf(opened), stepsOf(latest)) &&
    !sameSteps(mine, latest)
  )
    conflicts.push("steps")

  // Left out of an update, both stay as they are.
  if (!changed.has("owner")) {
    delete spec.owner
    delete spec.ownerAgentId
  } else if (
    opened.owner?.agentId !== latest.owner?.agentId &&
    latest.owner?.agentId !== mine.ownerAgentId
  )
    conflicts.push("owner")
  if (!changed.has("report")) delete spec.outputRouting
  else if (
    !same(opened.outputRouting, latest.outputRouting) &&
    !same(withoutEmpty(mine.outputRouting), withoutEmpty(latest.outputRouting))
  )
    conflicts.push("report")

  return { spec, conflicts }
}

// The settings "When it runs" shows. Everything else on a schedule row is not
// on this page, so it is always kept as it is now.
const timing = (s: AutomationWriteSpec) => ({
  triggerType: s.triggerType,
  cronExpr: s.cronExpr,
  timezone: s.timezone,
  runAt: s.runAt,
  maxRuns: s.maxRuns,
  expiresAt: s.expiresAt,
})

/**
 * Whether the schedule was changed elsewhere, and the row to write this page's
 * timing into. `latest` is undefined when the schedule was removed.
 */
export function mergeScheduleSave(
  opened: AutomationWriteSpec,
  latest: AutomationWriteSpec | undefined
): { changedElsewhere: boolean; keep: AutomationWriteSpec } {
  return {
    changedElsewhere: !latest || !same(timing(opened), timing(latest)),
    keep: { ...(latest ?? opened), ...timing(opened) },
  }
}

import type {
  InputParam,
  RecipeWriteSpec,
  SkillImport,
  WorkflowPlan,
} from "@/api/recipes"
import type { SimpleSeedStep } from "./simpleStepSpec"
import { synthesisToWorkflowDraft } from "./workflowDraft"

/** What the editor is opened on after an import. */
export interface SkillImportSeed {
  name: string
  steps?: SimpleSeedStep[]
  // A workflow that branches or loops opens in the graph editor on this spec:
  // a plain list of steps cannot hold its edges and control steps.
  advancedSpec?: RecipeWriteSpec
  inputs?: InputParam[]
  description?: string
  plan?: WorkflowPlan
  runsInChat?: boolean
}

/**
 * The editor seed for an imported skill, as the workflow it became or as a
 * guide. A guide is one AI step holding the skill's instructions, set to run
 * as a conversation in a chat. Asking for the workflow when the skill did not
 * become one gives the guide.
 */
export function skillImportSeed(
  result: SkillImport,
  as: "workflow" | "guide"
): SkillImportSeed {
  const draft = as === "workflow" ? result.draft : undefined
  if (draft && draft.steps.length > 0) {
    const d = synthesisToWorkflowDraft(draft, result.skill.name)
    if (d.needsGraph) return { name: d.name, advancedSpec: d.spec }
    return {
      name: d.name,
      steps: d.steps,
      inputs: d.spec.inputSchema,
      description: d.spec.description,
      plan: draft.brief ?? undefined,
    }
  }
  return {
    name: result.guide.name || result.skill.name,
    description: result.guide.description || undefined,
    runsInChat: true,
    steps: [
      {
        type: "agentic",
        name: "Follow the guide",
        goal: result.guide.instructions,
      },
    ],
  }
}

/** One thing that changed by making the skill a workflow, with its counts. */
export interface GainLine {
  key: "fixed" | "model" | "asks" | "schedule"
  n: number
  of?: number
  perItem?: boolean
}

/**
 * The gains worth saying, from the counts the backend made. A line is left
 * out when it would say nothing (no fixed steps, no questions).
 */
export function gainLines(
  gains: NonNullable<SkillImport["gains"]>
): GainLine[] {
  const lines: GainLine[] = []
  if (gains.fixedSteps > 0)
    lines.push({ key: "fixed", n: gains.fixedSteps, of: gains.steps })
  lines.push({ key: "model", n: gains.modelCalls, perItem: gains.perItem })
  if (gains.questions > 0) lines.push({ key: "asks", n: gains.questions })
  if (gains.canSchedule) lines.push({ key: "schedule", n: 1 })
  return lines
}

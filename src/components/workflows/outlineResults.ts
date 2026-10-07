import type { RecipeRehearsal } from "@/api/recipeRehearsals"
import type { OutlineBlock, Recipe, RecipeStepRun } from "@/api/recipes"

/**
 * What a block of the outline came back with when the workflow was tried.
 *
 * - `found`: the step ran and has something to show for this block;
 * - `empty`: it ran and found nothing;
 * - `held`: it would have sent or changed something, so the try held it back;
 * - `done`: a real run sent or saved it;
 * - `waiting`: a real run is waiting for the person's OK before it does;
 * - `failed` / `skipped`: the step did not finish, or was not reached.
 */
export type BlockResult = {
  tone: "found" | "empty" | "held" | "done" | "waiting" | "failed" | "skipped"
  /** The backend's own words, when it has some; the caller words the rest. */
  text: string
}

/**
 * The result of `block` in a try. `stepNames` are the workflow's step names in
 * order, as they were tried. Undefined when the try says nothing about this
 * block: it is not a step of its own, its step never ran, or the step returned
 * nothing short and certain enough to state.
 */
export function blockResult(
  block: OutlineBlock,
  // `real`: these are the steps of a real run, not a try.
  tried: Pick<RecipeRehearsal, "steps" | "held"> & {
    real?: boolean
    waiting?: string[]
  },
  stepNames: string[]
): BlockResult | undefined {
  if (!block.stepNo || block.stepNo < 1) return undefined
  const name = stepNames[block.stepNo - 1]
  if (name === undefined) return undefined
  const shared = stepNames.filter((n) => n === name).length
  // Waiting and held are reported by step name only: with two steps of one
  // name there is no telling which is meant, and nothing is said.
  if (block.kind === "do" && shared === 1 && tried.waiting?.includes(name))
    return { tone: "waiting", text: "" }
  // Two steps can share a name: the block's is the one at its own place
  // among them, since steps are reported in the order they ran.
  // When not all of them are reported there is no telling which is which,
  // and nothing is said.
  const nth = stepNames
    .slice(0, block.stepNo - 1)
    .filter((n) => n === name).length
  const sameName = tried.steps.filter((s) => s.name === name)
  if (shared > 1 && sameName.length !== shared) return undefined
  const step = sameName[nth]
  if (!step) return undefined
  if (step.status === "failed")
    return { tone: "failed", text: step.failureReason }
  if (step.status === "skipped") return { tone: "skipped", text: "" }
  // A block that sends or saves: a try never does, and says so; a real run
  // did.
  if (block.kind === "do") {
    if (tried.held.some((h) => h.step === name))
      return shared === 1 ? { tone: "held", text: "" } : undefined
    return tried.real ? { tone: "done", text: "" } : undefined
  }
  const fact = step.facts.find((f) => f.key === (block.field ?? ""))
  if (!fact) return undefined
  return {
    tone: fact.text === "Nothing found" ? "empty" : "found",
    text: fact.text,
  }
}

/**
 * A real run's steps in the shape `blockResult` reads. A step still running or
 * not yet started says nothing; one waiting for an OK says so on the block
 * that sends or saves.
 */
export function runAsTried(
  steps: readonly Pick<
    RecipeStepRun,
    "name" | "status" | "facts" | "failureReason"
  >[]
): Pick<RecipeRehearsal, "steps" | "held"> & { real: true; waiting: string[] } {
  return {
    real: true,
    held: [],
    waiting: steps
      .filter((s) => s.status === "awaiting_approval")
      .map((s) => s.name),
    steps: steps.flatMap((s) =>
      s.status === "completed" ||
      s.status === "failed" ||
      s.status === "skipped"
        ? [
            {
              name: s.name,
              status: s.status,
              outputPreview: "",
              error: "",
              failureReason: s.failureReason ?? "",
              facts: s.facts ?? [],
            },
          ]
        : []
    ),
  }
}

/**
 * The workflow's outline, when it can stand for what a run did. A run keeps no
 * copy of the outline it ran, so the workflow's current one is used only while
 * it is still about that run: the workflow has not been saved since the run
 * began, and every step the run ran is still a step of the workflow. Otherwise
 * results would be put beside sentences that never ran.
 */
export function outlineForRun(
  recipe: Pick<Recipe, "plan" | "steps" | "updatedAt"> | undefined,
  run: { startedAt?: string | null; createdAt: string } | undefined,
  stepRuns: readonly Pick<RecipeStepRun, "name">[]
): OutlineBlock[] | undefined {
  const blocks = recipe?.plan?.outline
  if (!recipe || !run || !blocks || blocks.length === 0) return undefined
  const began = Date.parse(run.startedAt ?? run.createdAt)
  const saved = Date.parse(recipe.updatedAt)
  // Either date unreadable: not known to be the same workflow.
  if (!(saved <= began)) return undefined
  const names = new Set(recipe.steps.map((s) => s.name))
  if (!stepRuns.every((s) => names.has(s.name))) return undefined
  return blocks
}

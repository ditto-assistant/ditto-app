import type { RecipeRehearsal } from "@/api/recipeRehearsals"
import type { OutlineBlock } from "@/api/recipes"

/**
 * What a block of the outline came back with when the workflow was tried.
 *
 * - `found`: the step ran and has something to show for this block;
 * - `empty`: it ran and found nothing;
 * - `held`: it would have sent or changed something, so the try held it back;
 * - `failed` / `skipped`: the step did not finish, or was not reached.
 */
export type BlockResult = {
  tone: "found" | "empty" | "held" | "failed" | "skipped"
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
  tried: Pick<RecipeRehearsal, "steps" | "held">,
  stepNames: string[]
): BlockResult | undefined {
  if (!block.stepNo || block.stepNo < 1) return undefined
  const name = stepNames[block.stepNo - 1]
  if (name === undefined) return undefined
  const step = tried.steps.find((s) => s.name === name)
  if (!step) return undefined
  if (step.status === "failed")
    return { tone: "failed", text: step.failureReason }
  if (step.status === "skipped") return { tone: "skipped", text: "" }
  // A block that sends or saves: the try never does, and says so.
  if (block.kind === "do") {
    return tried.held.some((h) => h.step === name)
      ? { tone: "held", text: "" }
      : undefined
  }
  const fact = step.facts.find((f) => f.key === (block.field ?? ""))
  if (!fact) return undefined
  return {
    tone: fact.text === "Nothing found" ? "empty" : "found",
    text: fact.text,
  }
}

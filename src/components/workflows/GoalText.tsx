import { type Component, For } from "solid-js"
import type { InputParam } from "@/api/recipes"
import { msg, useT } from "@/i18n"
import { type EarlierStep, goalPieces } from "./workflowInputs"

const tokenClass = "rounded bg-muted px-1 py-px font-medium text-foreground"
// Outlined inside its own box: a border makes it taller than a line of small
// text, and a clamped paragraph cuts that off.
const missingClass =
  "rounded px-1 font-medium text-amber-700 outline-1 -outline-offset-1 outline-dashed outline-current dark:text-amber-400"

/**
 * An AI step's goal for reading: each input it refers to (`inputs.repository`
 * in the saved text) shows as a small token with the input's name
 * ("Repository"), and each earlier step's result it reads (`gathered.pages`)
 * as a token with that step's name ("Find and read pricing pages"), instead
 * of code. An input the workflow no longer has is marked as missing.
 */
export const GoalText: Component<{
  text: string
  inputs?: readonly Pick<InputParam, "name" | "label">[]
  /** The steps before this one, to name the results it reads. */
  earlier?: readonly EarlierStep[]
}> = (props) => {
  const t = useT()
  return (
    <For each={goalPieces(props.text, props.inputs, props.earlier)}>
      {(piece) =>
        "input" in piece ? (
          <span
            data-input-token={piece.missing ? "missing" : ""}
            class={piece.missing ? missingClass : tokenClass}
          >
            {piece.missing
              ? t(msg("{{name}} (missing)"), { name: piece.input })
              : piece.input}
          </span>
        ) : "step" in piece ? (
          <span data-step-token class={tokenClass}>
            {piece.step}
          </span>
        ) : (
          piece.text
        )
      }
    </For>
  )
}

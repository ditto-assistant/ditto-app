import { type Component, For } from "solid-js"
import type { InputParam } from "@/api/recipes"
import { goalPieces } from "./workflowInputs"

/**
 * An AI step's goal for reading: each input it refers to (`inputs.repository`
 * in the saved text) shows as a small token with the input's name
 * ("Repository") instead of code.
 */
export const GoalText: Component<{
  text: string
  inputs?: readonly Pick<InputParam, "name" | "label">[]
}> = (props) => (
  <For each={goalPieces(props.text, props.inputs)}>
    {(piece) =>
      "input" in piece ? (
        <span
          data-input-token
          class="rounded bg-muted px-1 py-px font-medium text-foreground"
        >
          {piece.input}
        </span>
      ) : (
        piece.text
      )
    }
  </For>
)

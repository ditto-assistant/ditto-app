import { type Accessor, createSignal } from "solid-js"

/** Requests to Ditto without an answer, kept until the person repeats or discards them. */
export function useFailedInstructions(): {
  failedInstructions: Accessor<string[]>
  limitReached: Accessor<boolean>
  keep: (instruction: string) => void
  discard: (instruction: string) => void
  clear: () => void
} {
  const [failedInstructions, setFailedInstructions] = createSignal<string[]>([])
  return {
    failedInstructions,
    // Bound retained request text without silently evicting an unhandled failure.
    limitReached: () => failedInstructions().length >= 8,
    keep: (instruction) =>
      setFailedInstructions((current) =>
        current.includes(instruction) ? current : [...current, instruction]
      ),
    discard: (instruction) =>
      setFailedInstructions((current) =>
        current.filter((value) => value !== instruction)
      ),
    clear: () => setFailedInstructions([]),
  }
}

/**
 * Escape in Settings leaves Settings. A view opened inside a Settings page,
 * such as Workflows' "New workflow", registers a step here so that Escape
 * backs out of that view first (DITTO-4216).
 *
 * Settings' own hotkey runs the step, so it stays behind the same checks as
 * leaving does: open dialogs, the notifications drawer and a filled text field
 * all take Escape before it.
 */
const steps: (() => void)[] = []

/** Registers the step for as long as the view is open. Returns its cleanup. */
export function registerSettingsEscapeStep(step: () => void): () => void {
  const entry = () => step()
  steps.push(entry)
  return () => {
    const index = steps.indexOf(entry)
    if (index !== -1) steps.splice(index, 1)
  }
}

/** Runs the innermost step. Returns false when there is none to run. */
export function runSettingsEscapeStep(): boolean {
  const step = steps.at(-1)
  if (!step) return false
  step()
  return true
}

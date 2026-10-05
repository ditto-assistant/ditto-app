/**
 * Feature flags the simulator answers on `GET /api/v5/features`.
 *
 * Every seeded flag is on. `window.__dittoSimulator.setFlags({ key: false })`
 * turns one off (or back on) for this tab, so the off-states can be seen and
 * tested: with `workflow_from_chat` off there is no "Save as workflow"; with
 * `workflow_try` off trying a workflow answers 404; with `workflow_inline_suggestions` off there
 * is no chip and its status endpoint answers 404; with
 * `workflow_recommendations` off there are no suggested workflows.
 *
 * Kept in sessionStorage so a reload boots with the same flags, which is how
 * a cold start with a flag off is tested (nothing may flash and vanish).
 */
const KEY = "ditto-simulator-flags"

/** The conversation → workflow flags (backend §6); on unless turned off. */
export const WORKFLOW_FLAGS = [
  "workflow_from_chat",
  "workflow_try",
  "workflow_inline_suggestions",
  "workflow_recommendations",
] as const

let overrides: Record<string, boolean> | undefined

function load(): Record<string, boolean> {
  if (overrides) return overrides
  overrides = {}
  try {
    const stored: unknown = JSON.parse(
      globalThis.sessionStorage?.getItem(KEY) ?? "{}"
    )
    if (stored && typeof stored === "object" && !Array.isArray(stored))
      for (const [key, value] of Object.entries(stored))
        if (typeof value === "boolean") overrides[key] = value
  } catch {
    // No storage, or nothing readable in it: no overrides.
  }
  return overrides
}

/** Turn flags off or back on. Merges into what was set before. */
export function setSimulatorFlags(flags: Record<string, boolean>): void {
  overrides = { ...load(), ...flags }
  try {
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify(overrides))
  } catch {
    // Kept in memory for this page.
  }
}

/** Test-only: every flag back on. */
export function resetSimulatorFlags(): void {
  overrides = {}
  try {
    globalThis.sessionStorage?.removeItem(KEY)
  } catch {
    // Nothing stored.
  }
}

/** The flags as set by hand, over the seeded ones. */
export const simulatorFlagOverrides = (): Readonly<Record<string, boolean>> =>
  load()

/** A flag as the simulated backend sees it: on unless turned off. */
export const simulatorFlagOn = (key: string): boolean => load()[key] !== false

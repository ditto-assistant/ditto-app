/**
 * Feature flags the simulator answers on `GET /api/v5/features`, backed by
 * the shared `@heyditto/sim-runtime` flag store.
 *
 * Every seeded flag is on. `window.__dittoSimulator.setFlags({ key: false })`
 * turns one off (or back on) for this tab, so the off-states can be seen and
 * tested: with `workflow_from_chat` off there is no "Save as workflow"; with
 * `workflow_inline_suggestions` off there
 * is no chip and its status endpoint answers 404; with
 * `workflow_recommendations` off there are no suggested workflows.
 *
 * Kept in sessionStorage so a reload boots with the same flags, which is how
 * a cold start with a flag off is tested (nothing may flash and vanish).
 */
import { createFlagStore } from "@heyditto/sim-runtime/flags"

/** The conversation → workflow flags (backend §6); on unless turned off. */
export const WORKFLOW_FLAGS = [
  "workflow_from_chat",
  "workflow_inline_suggestions",
  "workflow_recommendations",
] as const

export const simulatorFlagStore = createFlagStore({
  storageKey: "ditto-simulator-flags",
})

/** Turn flags off or back on. Merges into what was set before. */
export function setSimulatorFlags(flags: Record<string, boolean>): void {
  simulatorFlagStore.set(flags)
}

/** Test-only: every flag back on. */
export function resetSimulatorFlags(): void {
  simulatorFlagStore.reset()
}

/** The flags as set by hand, over the seeded ones. */
export const simulatorFlagOverrides = (): Readonly<Record<string, boolean>> =>
  simulatorFlagStore.overrides()

/** A flag as the simulated backend sees it: on unless turned off. */
export const simulatorFlagOn = (key: string): boolean =>
  simulatorFlagStore.isOn(key)

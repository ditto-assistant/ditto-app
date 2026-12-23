/**
 * useSimulatorGate — hook for gating features in simulator mode.
 *
 * Returns:
 *   gate()       — opens the SimulatorGateDialog
 *   isSimulator  — compile-time constant; true in simulator builds
 *
 * In production builds (VITE_SIMULATOR is unset), `isSimulator` is `false`
 * and `gate` is a no-op, allowing the bundler to tree-shake the dialog
 * import when call-sites are guarded by `if (isSimulator)`.
 */

import { showSimulatorGate } from "./SimulatorGateDialog"
import { simulatorDictationScript } from "./simulatorDictation"

export const isSimulator: boolean = !!import.meta.env.VITE_SIMULATOR

/**
 * Gated features a scenario has scripted (see simulatorDictation.ts). They run
 * through the real UI instead of opening the gate.
 */
export type SimulatorScriptedFeature = "dictation"

const scriptedFeature = (feature: SimulatorScriptedFeature) =>
  isSimulator && feature === "dictation" && !!simulatorDictationScript()

export function useSimulatorGate(): {
  gate: () => void
  isSimulator: boolean
  scripted: (feature: SimulatorScriptedFeature) => boolean
} {
  return {
    gate: isSimulator ? showSimulatorGate : () => {},
    isSimulator,
    scripted: scriptedFeature,
  }
}

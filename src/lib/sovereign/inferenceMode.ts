/**
 * Where answers are generated for a Sovereign Memory account, per device.
 *
 * - `local_only`: retrieval and the reader model run on this device. Cloud
 *   inference is refused in the client transport.
 * - `hybrid_zdr`: retrieval runs here; only the pruned snippets a question
 *   needs go to a zero-data-retention provider. A model without a ZDR badge
 *   is refused (fail closed), never downgraded.
 *
 * A per-device preference: it lives in localStorage and falls back to the
 * stricter `local_only` whenever storage is unavailable.
 */
export type InferenceMode = "local_only" | "hybrid_zdr"

const storageKey = (uid: string) => `ditto:sovereign-inference:${uid}`

export function readInferenceMode(uid: string): InferenceMode {
  try {
    return localStorage.getItem(storageKey(uid)) === "hybrid_zdr"
      ? "hybrid_zdr"
      : "local_only"
  } catch {
    return "local_only"
  }
}

export function writeInferenceMode(uid: string, mode: InferenceMode): void {
  try {
    localStorage.setItem(storageKey(uid), mode)
  } catch {
    // Private windows and blocked storage keep the stricter default.
  }
}

/** Fail-closed gate for a cloud request under a mode. */
export function cloudInferenceAllowed(
  mode: InferenceMode,
  model: { zdr: boolean; known: boolean }
): boolean {
  return mode === "hybrid_zdr" && model.known && model.zdr
}

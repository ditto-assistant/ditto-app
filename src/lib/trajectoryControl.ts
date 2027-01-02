import { accountKeyPart } from "@/lib/accountStorage"

export interface TrajectoryControl {
  version: 1
  mode: "mercury" | "mercury_jev" | "main_only"
  maxCostNanoUsd: string
  deadlineMs: number
  maxRounds: number
  maxMainCheckpoints: number
}

export const DEFAULT_TRAJECTORY_CONTROL: TrajectoryControl = {
  version: 1,
  mode: "mercury_jev",
  maxCostNanoUsd: "1000000000",
  deadlineMs: 60000,
  maxRounds: 6,
  maxMainCheckpoints: 1,
}

const key = (uid: string, kgID = "") =>
  `ditto:trajectory:v1:${accountKeyPart(uid)}:${kgID || "main"}`

export function readTrajectoryControl(
  uid: string,
  kgID = ""
): TrajectoryControl | undefined {
  try {
    const raw = localStorage.getItem(key(uid, kgID))
    if (!raw) return undefined
    return parseTrajectoryControl(JSON.parse(raw))
  } catch {
    return undefined
  }
}

export function parseTrajectoryControl(
  value: unknown
): TrajectoryControl | undefined {
  try {
    const control = value as TrajectoryControl
    if (
      control.version !== 1 ||
      !["mercury", "mercury_jev", "main_only"].includes(control.mode) ||
      !["250000000", "1000000000", "5000000000"].includes(
        control.maxCostNanoUsd
      ) ||
      control.deadlineMs !== 60000 ||
      control.maxRounds !== 6 ||
      ![0, 1].includes(control.maxMainCheckpoints)
    )
      return undefined
    return {
      version: control.version,
      mode: control.mode,
      maxCostNanoUsd: control.maxCostNanoUsd,
      deadlineMs: control.deadlineMs,
      maxRounds: control.maxRounds,
      maxMainCheckpoints: control.maxMainCheckpoints,
    }
  } catch {
    return undefined
  }
}

export function readSavedTrajectoryControl(uid: string, kgID = "") {
  try {
    return parseTrajectoryControl(
      JSON.parse(localStorage.getItem(`${key(uid, kgID)}:settings`) ?? "null")
    )
  } catch {
    return undefined
  }
}

/** A queued opt-in may run only in the workspace captured when it was submitted. */
export function queuedTrajectoryControl(
  value: unknown,
  capturedKgID: unknown,
  targetKgID: string
): TrajectoryControl | null {
  if (value == null) return null
  const control = parseTrajectoryControl(value)
  if (!control || capturedKgID !== targetKgID) {
    throw new Error(
      "Queued Fast tools settings no longer match this workspace. Cancel this queued message and send it again."
    )
  }
  return control
}

export function writeTrajectoryControl(
  uid: string,
  kgID: string,
  control: TrajectoryControl | undefined
) {
  const saved = control ?? readTrajectoryControl(uid, kgID)
  if (saved)
    localStorage.setItem(`${key(uid, kgID)}:settings`, JSON.stringify(saved))
  if (control) localStorage.setItem(key(uid, kgID), JSON.stringify(control))
  else localStorage.removeItem(key(uid, kgID))
}

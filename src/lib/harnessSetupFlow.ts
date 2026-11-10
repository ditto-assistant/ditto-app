import { createSignal } from "solid-js"
import type { HarnessId } from "@/lib/harness"

export interface HarnessSetupRequest {
  userId: string
  kgID: string
  jobId: string
  harness: HarnessId
  provider: string
}

const [setupRequest, setSetupRequest] =
  createSignal<HarnessSetupRequest | null>(null)
const selections = new Map<string, HarnessId>()
const selectionKey = (userId: string, kgID: string, jobId: string) =>
  JSON.stringify([userId, kgID, jobId])

export const harnessSetupRequest = setupRequest

/** The pending setup for this account and graph, if any. */
export function harnessSetupFor(
  userId: string | undefined,
  kgID: string | undefined
): HarnessSetupRequest | null {
  const request = setupRequest()
  return request && request.userId === userId && request.kgID === kgID
    ? request
    : null
}

export function selectedHarnessForJob(
  userId: string,
  kgID: string,
  jobId: string,
  fallback: HarnessId
): HarnessId {
  return selections.get(selectionKey(userId, kgID, jobId)) ?? fallback
}

export function rememberHarnessForJob(
  userId: string,
  kgID: string,
  jobId: string,
  harness: HarnessId
) {
  if (!userId || !jobId) return
  selections.set(selectionKey(userId, kgID, jobId), harness)
}

export function beginHarnessSetup(request: HarnessSetupRequest) {
  rememberHarnessForJob(
    request.userId,
    request.kgID,
    request.jobId,
    request.harness
  )
  setSetupRequest(request)
}

export function clearHarnessSetup() {
  setSetupRequest(null)
}

export function completeHarnessSetup(
  userId: string,
  kgID: string,
  provider: string
): boolean {
  const request = setupRequest()
  if (
    !request ||
    request.userId !== userId ||
    request.kgID !== kgID ||
    request.provider !== provider
  )
    return false
  clearHarnessSetup()
  return true
}

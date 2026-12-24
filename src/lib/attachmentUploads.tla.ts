/**
 * Formal TLA-ts spec for `src/lib/attachmentUploads.ts` (`AttachmentUploadQueue`).
 *
 * Models single-item upload lifecycle across pinning sends, `remove()`,
 * `retain()`, offline/online transitions (`FormalNetwork`), and stale READY
 * invalidation.
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)

let present = false
let scope = 0
let status = "none" // "none" | "uploading" | "waiting-online" | "ready" | "failed"
let pins = 0
let discardWhenUnpinned = false
let gen = 0
let inFlightGen = 0
let stale = false

export function toggleOnline(): void {
  net.toggleOnline()
}

export function start0(): void {
  if (present || gen >= 3) return
  gen = gen + 1
  present = true
  scope = 0
  status = "uploading"
  pins = 0
  discardWhenUnpinned = false
  inFlightGen = gen
  stale = false
}

export function retry(): void {
  if (!present || status !== "failed" || gen >= 3) return
  gen = gen + 1
  status = "uploading"
  pins = 0
  discardWhenUnpinned = false
  inFlightGen = gen
  stale = false
}

export function remove(): void {
  if (!present) return
  if (pins > 0) {
    discardWhenUnpinned = true
    return
  }
  present = false
  status = "none"
  discardWhenUnpinned = false
  inFlightGen = 0
}

export function retainKeep(): void {
  if (!present) return
  discardWhenUnpinned = false
}

export function retainDrop(): void {
  if (!present) return
  if (pins > 0) {
    discardWhenUnpinned = true
    return
  }
  present = false
  status = "none"
  discardWhenUnpinned = false
  inFlightGen = 0
}

export function resultForBegin0(): void {
  if (pins >= 2) return
  if (
    !present ||
    scope !== 0 ||
    status === "failed" ||
    (status === "ready" && stale)
  ) {
    if (gen >= 3) return
    gen = gen + 1
    present = true
    scope = 0
    status = "uploading"
    pins = 1
    discardWhenUnpinned = false
    inFlightGen = gen
    stale = false
    return
  }
  pins = pins + 1
}

export function resultForFinish(): void {
  if (pins === 0) return
  pins = pins - 1
  if (pins === 0 && discardWhenUnpinned && present) {
    present = false
    status = "none"
    discardWhenUnpinned = false
    inFlightGen = 0
  }
}

export function runSucceed(): void {
  if (!present || inFlightGen !== gen || status !== "uploading") return
  status = "ready"
  inFlightGen = 0
}

export function runFailPermanent(): void {
  if (!present || inFlightGen !== gen || status !== "uploading") return
  status = "failed"
  inFlightGen = 0
}

export function runGoOffline(): void {
  if (!present || inFlightGen !== gen || status !== "uploading" || net.online)
    return
  status = "waiting-online"
}

export function runBackOnline(): void {
  if (
    !present ||
    inFlightGen !== gen ||
    status !== "waiting-online" ||
    !net.online
  )
    return
  status = "uploading"
}

export function becomeStale(): void {
  if (!present || status !== "ready" || stale) return
  stale = true
}

export function invPinsNonNegative(): boolean {
  return pins >= 0
}

export function invNoDiscardWhenUnpinnedAndZeroPins(): boolean {
  return !(present && discardWhenUnpinned && pins === 0)
}

export function invNoInFlightWhenAbsent(): boolean {
  return !(!present && inFlightGen !== 0)
}

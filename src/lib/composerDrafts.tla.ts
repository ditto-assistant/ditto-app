/**
 * Formal TLA-ts spec for `src/lib/composerDrafts.ts`.
 *
 * Models the debounced write chain, `discardGenerations` fencing, `writeGuard`
 * account switching, server-timestamp adoption on PATCH ack, and
 * `resolveDraftHydration` precedence between local dirty/clean mirror,
 * tombstones, and stale server GET responses under clock skew.
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const net = new FormalNetwork(4)
const timers = new FormalTimers(3, 3)

const OWNER_A = "u1"
const OWNER_B = "u2"

let activeUid = OWNER_A
let localExists = false
let localPrompt = ""
let localUpdatedAt = 0
let localDirty = false

let serverExists = false
let serverPrompt = ""
let serverUpdatedAt = 0
let serverClock = 10

let pendingExists = false
let pendingPrompt = ""

let discardGen = 0
let queuedWriteKind = "" // "" | "patch" | "delete"
let queuedWritePrompt = ""
let queuedWriteGen = 0
let queuedWriteUid = ""

let inFlightId = 0
let inFlightKind = "" // "" | "patch" | "delete"
let inFlightPrompt = ""
let inFlightUid = ""

let wrongAccountServerWrite = false
let lastDeleteSucceeded = false
let hydratedStaleOverDirty = false
let hydratedResurrectedTombstone = false

let ops = 0
const MAX_OPS = 4

function resolveHydration(): { prompt: string; source: string } {
  if (!localExists && !serverExists) return { prompt: "", source: "none" }
  if (!localExists && serverExists) {
    return { prompt: serverPrompt, source: "server" }
  }
  if (localExists && !serverExists) {
    return { prompt: localPrompt, source: "local" }
  }
  if (localDirty) {
    return { prompt: localPrompt, source: "local" }
  }
  if (localPrompt === serverPrompt) {
    return { prompt: serverPrompt, source: "server" }
  }
  if (serverUpdatedAt > localUpdatedAt) {
    return { prompt: serverPrompt, source: "server" }
  }
  return { prompt: localPrompt, source: "local" }
}

function startNextQueuedWrite(): void {
  if (inFlightId !== 0 || queuedWriteKind === "") return
  const kind = queuedWriteKind
  const prompt = queuedWritePrompt
  const gen = queuedWriteGen
  const uid = queuedWriteUid
  queuedWriteKind = ""
  queuedWritePrompt = ""
  queuedWriteGen = 0
  queuedWriteUid = ""

  // `runWrite` checks `discardGenerations.get(key) !== generation` before sending.
  if (kind === "patch" && gen !== discardGen) return
  // `sendWrite` / `discardDraft` checks `writeGuard(scope)` before sending.
  if (uid !== activeUid) return

  const reqId = net.send(kind, gen, prompt)
  if (reqId === 0) return
  inFlightId = reqId
  inFlightKind = kind
  inFlightPrompt = prompt
  inFlightUid = uid
}

export function typeDraftV1(): void {
  if (ops >= MAX_OPS || activeUid !== OWNER_A) return
  ops = ops + 1
  localExists = true
  localPrompt = "hello"
  localUpdatedAt = timers.clock + 1
  localDirty = true
  lastDeleteSucceeded = false
  pendingExists = true
  pendingPrompt = "hello"
  timers.cancelTag("debounce")
  timers.schedule("debounce", 1)
}

export function typeDraftV2(): void {
  if (ops >= MAX_OPS || activeUid !== OWNER_A) return
  ops = ops + 1
  localExists = true
  localPrompt = "hello world"
  localUpdatedAt = timers.clock + 1
  localDirty = true
  lastDeleteSucceeded = false
  pendingExists = true
  pendingPrompt = "hello world"
  timers.cancelTag("debounce")
  timers.schedule("debounce", 1)
}

export function tickClock(): void {
  if (ops >= MAX_OPS) return
  if (!timers.tick()) return
  ops = ops + 1
}

export function fireDebounce(): void {
  if (!pendingExists) return
  const fired = timers.fireDue("debounce")
  if (fired === 0) return
  const prompt = pendingPrompt
  pendingExists = false
  pendingPrompt = ""
  if (inFlightId === 0 && queuedWriteKind === "") {
    if (activeUid !== OWNER_A) return
    const reqId = net.send("patch", discardGen, prompt)
    if (reqId === 0) return
    inFlightId = reqId
    inFlightKind = "patch"
    inFlightPrompt = prompt
    inFlightUid = OWNER_A
  } else {
    queuedWriteKind = "patch"
    queuedWritePrompt = prompt
    queuedWriteGen = discardGen
    queuedWriteUid = OWNER_A
  }
}

export function discardCurrentDraft(): void {
  if (ops >= MAX_OPS || activeUid !== OWNER_A) return
  ops = ops + 1
  timers.cancelTag("debounce")
  pendingExists = false
  pendingPrompt = ""
  discardGen = discardGen + 1
  localExists = true
  localPrompt = ""
  localUpdatedAt = timers.clock + 1
  localDirty = true
  lastDeleteSucceeded = false

  if (inFlightId === 0 && queuedWriteKind === "") {
    const reqId = net.send("delete", discardGen, "")
    if (reqId === 0) return
    inFlightId = reqId
    inFlightKind = "delete"
    inFlightPrompt = ""
    inFlightUid = OWNER_A
  } else {
    queuedWriteKind = "delete"
    queuedWritePrompt = ""
    queuedWriteGen = discardGen
    queuedWriteUid = OWNER_A
  }
}

export function switchAccountToB(): void {
  if (ops >= MAX_OPS || activeUid === OWNER_B) return
  ops = ops + 1
  activeUid = OWNER_B
  timers.cancelTag("debounce")
  pendingExists = false
  pendingPrompt = ""
}

export function settleInFlightOk(): void {
  if (inFlightId === 0) return
  const req = net.settle(inFlightId)
  if (!req) return
  const kind = inFlightKind
  const prompt = inFlightPrompt
  const uid = inFlightUid
  inFlightId = 0
  inFlightKind = ""
  inFlightPrompt = ""
  inFlightUid = ""

  if (uid !== OWNER_A) {
    wrongAccountServerWrite = true
  }

  serverClock = serverClock + 1
  if (kind === "patch") {
    serverExists = true
    serverPrompt = prompt
    serverUpdatedAt = serverClock
    // `sendWrite` adopts server timestamp and drops `dirty` only if mirror
    // still holds the exact prompt that was sent and `canSync` holds.
    if (activeUid === OWNER_A && localExists && localPrompt === prompt) {
      localUpdatedAt = serverClock
      localDirty = false
    }
  } else if (kind === "delete") {
    serverExists = false
    serverPrompt = ""
    serverUpdatedAt = 0
    lastDeleteSucceeded = true
  }

  startNextQueuedWrite()
}

export function settleInFlightErr(): void {
  if (inFlightId === 0) return
  const req = net.settle(inFlightId)
  if (!req) return
  inFlightId = 0
  inFlightKind = ""
  inFlightPrompt = ""
  inFlightUid = ""
  // On error, local mirror stays dirty so a stale server GET cannot overwrite it.
  startNextQueuedWrite()
}

export function checkHydration(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const hydrated = resolveHydration()
  if (localExists && localDirty && hydrated.prompt !== localPrompt) {
    hydratedStaleOverDirty = true
  }
  if (
    localExists &&
    localDirty &&
    localPrompt === "" &&
    hydrated.prompt !== ""
  ) {
    hydratedResurrectedTombstone = true
  }
}

export function invNoWrongAccountWrite(): boolean {
  return !wrongAccountServerWrite
}

export function invNoStalePatchAfterDiscard(): boolean {
  if (
    discardGen === 0 ||
    !lastDeleteSucceeded ||
    inFlightId !== 0 ||
    queuedWriteKind !== "" ||
    pendingExists
  ) {
    return true
  }
  if (!localExists || localPrompt !== "") return true
  return !serverExists
}

export function invDirtyLocalBeatsServer(): boolean {
  return !hydratedStaleOverDirty
}

export function invTombstoneNeverResurrected(): boolean {
  return !hydratedResurrectedTombstone
}

export function invSingleFlightNetworkChain(): boolean {
  return net.pendingCount() <= 1
}

export function invServerSyncMatchesLocalWhenClean(): boolean {
  if (!localExists || localDirty) return true
  if (inFlightId !== 0 || queuedWriteKind !== "" || pendingExists) return true
  if (localPrompt === "") return true
  return serverExists && serverPrompt === localPrompt
}

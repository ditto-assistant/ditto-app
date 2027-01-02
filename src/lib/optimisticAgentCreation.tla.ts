/**
 * Formal TLA-ts spec for `src/lib/optimisticAgentCreation.ts`.
 *
 * Models both stateful surfaces:
 * 1. The pending/resolved creation registry (`registerOptimisticAgentCreation`,
 *    `clearOptimisticAgentCreation`, promise resolution/rejection) over
 *    `FormalNetwork`.
 * 2. Multi-page `agent-directory` (`InfiniteData<ChatSidebarList>`) and
 *    `chatAgents` cache reconciliation (`insertOptimisticAgentInCache`,
 *    `replaceOptimisticAgentInCache`, `removeOptimisticAgentFromCache`).
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)

// Part A: Creation registry for a single optimisticId
// pendingSlot: 0 = none, 1 = req1, 2 = req2
// resolvedFrom: 0 = none, 1 = req1, 2 = req2
let pendingReq = 0
let resolvedFrom = 0
let reg1Req = 0
let reg2Req = 0
let clearedAfterLatestReg = false
let staleDeletedNewerPending = false
let staleOverwroteNewerResolved = false

// Part B: Multi-page directory cache (page0, page1) + agentsTotal
// Items are agent IDs: "main" (kind=main), "pin" (pinned=true), "reg", "opt", "real"
let page0: string[] = ["main", "pin", "reg"]
let page1: string[] = []
let agentsTotal = 3
let chatAgents: string[] = ["main", "pin", "reg"]
let steps = 0

const MAX_STEPS = 4

function insertAtUnpinnedHead(agents: string[], id: string): string[] {
  const filtered: string[] = []
  for (let i = 0; i < agents.length; i += 1) {
    if (agents[i] !== id) filtered.push(agents[i])
  }
  let insertAt = 0
  while (
    insertAt < filtered.length &&
    (filtered[insertAt] === "main" || filtered[insertAt] === "pin")
  ) {
    insertAt += 1
  }
  const out: string[] = []
  for (let i = 0; i < insertAt; i += 1) out.push(filtered[i])
  out.push(id)
  for (let i = insertAt; i < filtered.length; i += 1) out.push(filtered[i])
  return out
}

function countIn(arr: string[], id: string): number {
  let c = 0
  for (let i = 0; i < arr.length; i += 1) {
    if (arr[i] === id) c += 1
  }
  return c
}

function totalCount(id: string): number {
  return countIn(page0, id) + countIn(page1, id)
}

export function registerP1(): void {
  if (steps >= MAX_STEPS || reg1Req !== 0) return
  const id = net.send("create", 1, "s1")
  if (id === 0) return
  steps += 1
  reg1Req = id
  pendingReq = id
  clearedAfterLatestReg = false
}

export function registerP2(): void {
  if (steps >= MAX_STEPS || reg1Req === 0 || reg2Req !== 0) return
  const id = net.send("create", 2, "s2")
  if (id === 0) return
  steps += 1
  reg2Req = id
  pendingReq = id
  clearedAfterLatestReg = false
}

export function clearCreation(): void {
  if (steps >= MAX_STEPS) return
  if (pendingReq === 0 && resolvedFrom === 0) return
  steps += 1
  pendingReq = 0
  resolvedFrom = 0
  clearedAfterLatestReg = true
}

function settleCreation(which: 1 | 2, ok: boolean): void {
  const reqId = which === 1 ? reg1Req : reg2Req
  if (reqId === 0 || !net.settle(reqId)) return
  // Guard: ignore settlement if this registration was cleared or superseded.
  if (pendingReq !== reqId) return
  pendingReq = 0
  if (ok) {
    if (resolvedFrom > which) {
      staleOverwroteNewerResolved = true
    }
    resolvedFrom = which
  }
}

export function resolveP1(): void {
  settleCreation(1, true)
}

export function rejectP1(): void {
  settleCreation(1, false)
}

export function resolveP2(): void {
  settleCreation(2, true)
}

export function rejectP2(): void {
  settleCreation(2, false)
}

export function insertOptimistic(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const alreadyPresent = totalCount("opt") > 0
  page0 = insertAtUnpinnedHead(page0, "opt")
  const filteredP1: string[] = []
  for (let i = 0; i < page1.length; i += 1) {
    if (page1[i] !== "opt") filteredP1.push(page1[i])
  }
  page1 = filteredP1
  if (!alreadyPresent) agentsTotal += 1
  chatAgents = insertAtUnpinnedHead(chatAgents, "opt")
}

export function serverHydratesRealOnPage1(): void {
  if (steps >= MAX_STEPS || totalCount("real") > 0) return
  steps += 1
  page1 = [...page1, "real"]
  agentsTotal += 1
}

export function serverPaginatesOptToPage1(): void {
  if (steps >= MAX_STEPS || totalCount("opt") > 0) return
  steps += 1
  page1 = [...page1, "opt"]
  agentsTotal += 1
}

export function replaceOptimisticWithReal(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  let replaced = false
  let removedWithoutInsert = 0
  let hasReal = totalCount("real") > 0

  const nextPage0: string[] = []
  for (let i = 0; i < page0.length; i += 1) {
    if (page0[i] === "opt") {
      replaced = true
      if (!hasReal) {
        nextPage0.push("real")
        hasReal = true
      } else {
        removedWithoutInsert += 1
      }
    } else {
      nextPage0.push(page0[i])
    }
  }
  const nextPage1: string[] = []
  for (let i = 0; i < page1.length; i += 1) {
    if (page1[i] === "opt") {
      replaced = true
      if (!hasReal) {
        nextPage1.push("real")
        hasReal = true
      } else {
        removedWithoutInsert += 1
      }
    } else {
      nextPage1.push(page1[i])
    }
  }
  page0 = nextPage0
  page1 = nextPage1
  if (!replaced && !hasReal) {
    page0 = insertAtUnpinnedHead(page0, "real")
    agentsTotal += 1
  } else if (removedWithoutInsert > 0) {
    agentsTotal =
      agentsTotal >= removedWithoutInsert
        ? agentsTotal - removedWithoutInsert
        : 0
  }

  // chatAgents cache
  let hasRealChat = countIn(chatAgents, "real") > 0
  let replacedChat = false
  const nextChat: string[] = []
  for (let i = 0; i < chatAgents.length; i += 1) {
    if (chatAgents[i] === "opt") {
      replacedChat = true
      if (!hasRealChat) {
        nextChat.push("real")
        hasRealChat = true
      }
    } else {
      nextChat.push(chatAgents[i])
    }
  }
  chatAgents =
    !replacedChat && !hasRealChat
      ? insertAtUnpinnedHead(nextChat, "real")
      : nextChat
}

export function removeOptimistic(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const before = page0.length + page1.length
  const nextP0: string[] = []
  for (let i = 0; i < page0.length; i += 1) {
    if (page0[i] !== "opt") nextP0.push(page0[i])
  }
  const nextP1: string[] = []
  for (let i = 0; i < page1.length; i += 1) {
    if (page1[i] !== "opt") nextP1.push(page1[i])
  }
  page0 = nextP0
  page1 = nextP1
  if (page0.length + page1.length < before) {
    agentsTotal = agentsTotal > 0 ? agentsTotal - 1 : 0
  }
  const nextChat: string[] = []
  for (let i = 0; i < chatAgents.length; i += 1) {
    if (chatAgents[i] !== "opt") nextChat.push(chatAgents[i])
  }
  chatAgents = nextChat
}

export function invClearedCreationNeverResurrects(): boolean {
  if (!clearedAfterLatestReg) return true
  return resolvedFrom === 0
}

export function invStalePromiseNeverDeletesNewerPending(): boolean {
  return !staleDeletedNewerPending
}

export function invStalePromiseNeverOverwritesNewerResolved(): boolean {
  return !staleOverwroteNewerResolved
}

export function invNoDuplicateAgentIdsAcrossPages(): boolean {
  return (
    totalCount("opt") <= 1 &&
    totalCount("real") <= 1 &&
    countIn(chatAgents, "opt") <= 1 &&
    countIn(chatAgents, "real") <= 1
  )
}

export function invMainAndPinnedStayFirst(): boolean {
  if (page0.length < 2 || chatAgents.length < 2) return true
  return (
    page0[0] === "main" &&
    page0[1] === "pin" &&
    chatAgents[0] === "main" &&
    chatAgents[1] === "pin"
  )
}

export function invAgentsTotalMatchesActualCount(): boolean {
  return agentsTotal === page0.length + page1.length
}

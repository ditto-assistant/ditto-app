/**
 * Chat-agent reshuffles (merge, move to another space, transfer to another
 * account). Merge and move
 * rewrite the same rows the sidebar and agent directory render
 * (mockChatState.ts), so the V2 Chats rail reflects them on the next refetch.
 * Agent-account lifecycle lives in agentsAccounts.ts.
 */
import type { AgentTransfer } from "@/api/chatAgents"
import { hydrateSimulatorChatEdits } from "../mockChatAgents"
import {
  simulatorChatAgentRows,
  simulatorConversationsBySession,
  simulatorSessionAgentId,
} from "../mockChatState"
import {
  simulatorChatAgentsForGraph,
  simulatorSessionsForGraph,
} from "../mockChatSidebar"
import { updateSimulatorArtifacts } from "../mockFetchDittoAPI"
import { failure, route, type SimulatorRoute } from "./router"

const text = (value: unknown) => (typeof value === "string" ? value : "")
const scopeOf = (kg: string) => (kg === "main" ? "" : kg)
const isMainAgent = (id: string) => id === "main" || id.startsWith("main:")

const emptySummary = {
  threads: 0,
  pairs: 0,
  artifacts: 0,
  jobs: 0,
  subjectsMoved: 0,
  subjectsCloned: 0,
  endpoints: 0,
  keys: 0,
  agents: 0,
}

const agentIn = (kg: string, id: string) =>
  simulatorChatAgentsForGraph(kg).find((agent) => agent.id === id)

const threadsOf = (kg: string, id: string) =>
  simulatorSessionsForGraph(kg).filter(
    (session) => simulatorSessionAgentId(session) === id
  )

const pairCount = (sessionIds: string[]) =>
  sessionIds.reduce(
    (sum, id) => sum + (simulatorConversationsBySession.get(id)?.length ?? 0),
    0
  )

function reassignArtifacts(fromAgentIds: string[], toAgentId: string) {
  let moved = 0
  updateSimulatorArtifacts((artifacts) =>
    artifacts.map((artifact) => {
      if (!fromAgentIds.includes(artifact.agentId)) return artifact
      moved += 1
      return { ...artifact, agentId: toAgentId }
    })
  )
  return moved
}

// --- Outgoing transfers ------------------------------------------------------

let transferCounter = 0
const outgoingTransfers = new Map<string, AgentTransfer>()
const transferKey = (kg: string, agentId: string) =>
  `${scopeOf(kg)}\u0000${agentId}`

export const agentChatAgentRoutes: SimulatorRoute[] = [
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/merge",
    ({ params, query, body }) => {
      hydrateSimulatorChatEdits()
      const kg = query.get("kg") ?? ""
      const target = agentIn(kg, params.agentId)
      if (!target) return failure(404, "This agent no longer exists.")
      const sourceKg = text(body.sourceKg) || kg
      const sourceIds = Array.isArray(body.sourceAgentIds)
        ? body.sourceAgentIds.filter(
            (id): id is string => typeof id === "string" && id !== target.id
          )
        : []
      if (sourceIds.length === 0)
        return failure(400, "Pick at least one agent to merge.")
      if (sourceIds.some(isMainAgent))
        return failure(400, "Main Ditto can't be merged into another agent.")
      const missing = sourceIds.find((id) => !agentIn(sourceKg, id))
      if (missing) return failure(404, "One of those agents no longer exists.")
      const moved = { ...emptySummary, agents: sourceIds.length }
      const targetScope = scopeOf(kg)
      const movedThreadIds: string[] = []
      for (const sourceId of sourceIds) {
        for (const session of threadsOf(sourceKg, sourceId)) {
          session.agentId = target.id
          if (session.threadKind === "main") session.threadKind = "normal"
          session.kgID = targetScope
          movedThreadIds.push(session.id)
        }
        const rowIndex = simulatorChatAgentRows.findIndex(
          (row) => row.id === sourceId
        )
        if (rowIndex >= 0) simulatorChatAgentRows.splice(rowIndex, 1)
      }
      moved.threads = movedThreadIds.length
      moved.pairs = pairCount(movedThreadIds)
      moved.artifacts = reassignArtifacts(sourceIds, target.id)
      return { agent: agentIn(kg, target.id) ?? target, moved }
    }
  ),

  route(
    "POST",
    "/api/v5/chat-agents/:agentId/move",
    ({ params, query, body }) => {
      hydrateSimulatorChatEdits()
      const kg = query.get("kg") ?? ""
      const agent = agentIn(kg, params.agentId)
      if (!agent) return failure(404, "This agent no longer exists.")
      if (isMainAgent(agent.id) || agent.kind === "main")
        return failure(400, "Main Ditto stays in its own space.")
      if (agent.id.startsWith("template-"))
        return failure(400, "Template agents cannot be moved yet.")
      if (agent.id === "other-apps")
        return failure(400, "The Other-apps container cannot be moved.")
      const targetScope = scopeOf(text(body.targetKg))
      if (targetScope === scopeOf(kg) || (targetScope === "" && kg === ""))
        return failure(400, "This agent is already in that space.")
      const threads = threadsOf(kg, agent.id)
      for (const session of threads) {
        session.kgID = targetScope
        if (session.metadata && "kgId" in session.metadata)
          session.metadata = { ...session.metadata, kgId: targetScope }
      }
      const row = simulatorChatAgentRows.find(
        (candidate) => candidate.id === agent.id
      )
      if (row) row.kgId = targetScope
      const moved = {
        ...emptySummary,
        agents: 1,
        threads: threads.length,
        pairs: pairCount(threads.map((session) => session.id)),
      }
      return { agent: agentIn(targetScope, agent.id) ?? agent, moved }
    }
  ),

  route(
    "POST",
    "/api/v5/chat-agents/:agentId/transfer",
    ({ params, query, body }) => {
      hydrateSimulatorChatEdits()
      const kg = query.get("kg") ?? ""
      const agent = agentIn(kg, params.agentId)
      if (!agent) return failure(404, "This agent no longer exists.")
      if (isMainAgent(agent.id))
        return failure(400, "Main Ditto can't be transferred.")
      const target = text(body.target).trim()
      if (!target) return failure(400, "Enter a @username or an email address.")
      const isEmail = target.includes("@") && !target.startsWith("@")
      if (!isEmail && !/^@?[a-zA-Z0-9_]{3,20}$/.test(target))
        return failure(400, "Enter a @username or an email address.")
      const key = transferKey(kg, agent.id)
      if (outgoingTransfers.has(key))
        return failure(409, "This agent already has a pending transfer.")
      transferCounter += 1
      const createdAt = new Date()
      const transfer: AgentTransfer = {
        transferId: transferCounter,
        agentId: agent.id,
        agentName: agent.name,
        targetUsername: isEmail ? target : target.replace(/^@/, ""),
        createdAt,
        expiresAt: new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000),
      }
      outgoingTransfers.set(key, transfer)
      return transfer
    }
  ),

  route("GET", "/api/v5/chat-agents/:agentId/transfer", ({ params, query }) => {
    const transfer = outgoingTransfers.get(
      transferKey(query.get("kg") ?? "", params.agentId)
    )
    return transfer ?? failure(404, "No pending transfer for this agent.")
  }),

  route(
    "POST",
    "/api/v5/chat-agents/:agentId/transfer/cancel",
    ({ params, query }) => {
      const key = transferKey(query.get("kg") ?? "", params.agentId)
      if (!outgoingTransfers.delete(key))
        return failure(404, "No pending transfer for this agent.")
      return { status: "cancelled" }
    }
  ),

  // Nobody sends the demo account an agent, so the incoming list is always
  // empty (legacy handler) and these answer as for an expired offer.
  route("POST", "/api/v5/agent-transfers/:transferId/accept", () =>
    failure(404, "This transfer is no longer available.")
  ),
  route("POST", "/api/v5/agent-transfers/:transferId/decline", () =>
    failure(404, "This transfer is no longer available.")
  ),
]

import { type Accessor, createMemo } from "solid-js"
import type { ChatSocketEvent } from "@/api/chatSocket"
import type { ChatQueueState } from "@/lib/chatSocketBridge"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { createQueryProjection } from "@/lib/createQueryProjection"

type Query<T> = {
  isLoading: boolean
  isPending: boolean
  status: string
  data: T | undefined
}

export function createChatFeedFailedPrompts(
  chatQueueQuery: Query<ChatQueueState>,
  activeAgentID: Accessor<string>,
  userID: Accessor<string>
) {
  // This reads the same persisted queue as the composer. Reading its resource
  // in a memo subscribes the whole feed to Suspense before the startup refetch
  // settles, detaching the already-focused composer when that response lands.
  const queueState = createQueryProjection(() => {
    if (chatQueueQuery.isPending || chatQueueQuery.status !== "success")
      return undefined
    const state = chatQueueQuery.data
    return (
      state && {
        agentID: state.agentID,
        items: state.items.map((item) => ({ ...item })),
      }
    )
  })
  // Scope guards must not join the query's async graph: a pending key change
  // holds its old projection until the response arrives.
  return createMemo<ChatSocketEvent[]>(() => {
    const agentID = activeAgentID()
    const uid = userID()
    const state = queueState()
    if (!state || (state.agentID && state.agentID !== agentID)) return []
    return state.items
      .filter(
        (row) =>
          row.status === "failed" && (!row.authorUID || row.authorUID === uid)
      )
      .slice()
      .sort((a, b) => {
        const bySequence = a.sequence - b.sequence
        if (bySequence !== 0) return bySequence
        return (a.createdAt || a.updatedAt).localeCompare(
          b.createdAt || b.updatedAt
        )
      })
  })
}

export function createChatFeedModeration(
  accessibleGraphs: Query<{
    knowledgeGraphs: readonly AccessibleKnowledgeGraph[]
  }>,
  companies: Query<{ companies: ReadonlyArray<{ id: string; role: string }> }>,
  activeKgID: Accessor<string | undefined>
) {
  // Moderation is an explicit company capability, not a synonym for canWrite.
  // The accessible graph identifies its owning company; the company list gives
  // the caller's role in that company. Cached query keys make these shared with
  // the existing sender-attribution reads rather than additional requests.
  return createQueryProjection(() => {
    if (
      accessibleGraphs.isPending ||
      accessibleGraphs.status !== "success" ||
      companies.isPending ||
      companies.status !== "success"
    ) {
      return false
    }
    const graph = (accessibleGraphs.data?.knowledgeGraphs ?? []).find(
      (candidate) => candidate.kgID === activeKgID()
    )
    if (!graph?.companyID) return false
    const company = (companies.data?.companies ?? []).find(
      (candidate) => candidate.id === graph.companyID
    )
    return company?.role === "owner" || company?.role === "admin"
  })
}

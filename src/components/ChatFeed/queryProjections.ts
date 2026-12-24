import { type Accessor, createMemo } from "solid-js"
import type { ChatSocketEvent } from "@/api/chatSocket"
import type { ChatQueueState } from "@/lib/chatSocketBridge"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { createQueryProjection } from "@/lib/createQueryProjection"
import { queryData } from "@/lib/queryData"

type Query<T> = {
  isLoading: boolean
  isPending: boolean
  isSuccess: boolean
  isError?: boolean
  isRefetchError: boolean
  status: string
  data: T | undefined
}

export function createChatFeedFailedPrompts(
  queueState: Accessor<ChatQueueState | undefined>,
  activeAgentID: Accessor<string>,
  userID: Accessor<string>
) {
  // `queueState` is a cache snapshot (useChatQueueSnapshot), not the query's
  // `.data`: reading the resource here joined the whole feed to the queue
  // fetch, so opening a thread whose queue was not cached held the switch
  // until that request answered (DITTO-2553), and before that detached the
  // focused composer when a startup refetch landed.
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
      (accessibleGraphs.status !== "success" &&
        !accessibleGraphs.isRefetchError) ||
      companies.isPending ||
      (companies.status !== "success" && !companies.isRefetchError)
    ) {
      return false
    }
    const graphList = queryData(accessibleGraphs)?.knowledgeGraphs ?? []
    const graph = graphList.find((candidate) => candidate.kgID === activeKgID())
    if (!graph?.companyID) return false
    const companyList = queryData(companies)?.companies ?? []
    const company = companyList.find(
      (candidate) => candidate.id === graph.companyID
    )
    return company?.role === "owner" || company?.role === "admin"
  })
}

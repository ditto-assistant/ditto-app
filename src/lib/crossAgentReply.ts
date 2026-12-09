import type { MentionChain, RespondingAgent } from "@/api/LLM"
import type { ContentV2, Memory } from "@/api/getMemories"
import {
  agentActivityPreview,
  turnWaitsOnPerson,
} from "@/lib/agentActivityNote"

/**
 * Cross-agent mention handoff replies inside another agent's chat (for example,
 * Main Agent stepping into the Travel chat via an agent-to-agent @mention).
 * When the `collapse_cross_agent_messages` flag is on, these replies collapse
 * into a single preview row with an inline expand control so the full message
 * remains available on demand without taking over the host agent's transcript.
 */

export interface CrossAgentReplyLiveState {
  pending: boolean
  respondingAgent?: RespondingAgent | null
  mentionChain?: MentionChain | null
  output?: readonly ContentV2[]
}

export interface CrossAgentCollapseOptions {
  enabled: boolean
  /** Owning agent ID of the currently viewed chat thread; empty fails closed. */
  hostAgentId?: string | null
}

/**
 * Whether `responderId` names the same agent that owns the current chat.
 * Matches ChatFeed's `foldedAgentID` rule: personal Main ("main") and a
 * Space's Main ("main:<kgID>") are distinct agents and are never equated.
 */
export const isSameAgentIdentity = (
  responderId: string | null | undefined,
  hostAgentId: string | null | undefined
): boolean => {
  const responder = responderId?.trim() ?? ""
  const host = hostAgentId?.trim() ?? ""
  if (!responder || !host) return false
  return responder === host
}

/**
 * Whether this turn's reply is an agent-to-agent mention handoff from a
 * different agent than the host chat. Reads only server-owned top-level
 * `respondingAgent` and `mentionChain` (live stream or durable feed turn),
 * never caller metadata, text prefixes, or `source`.
 *
 * Direct human `@Agent` prompts (no `mentionChain.triggeredByAgentName`) stay
 * inline so an answer the person explicitly asked for is never hidden.
 * Fails closed when responder ID or host agent ID is unresolved.
 */
export const isCrossAgentReply = (
  message: Pick<Memory, "respondingAgent" | "mentionChain">,
  live: Pick<
    CrossAgentReplyLiveState,
    "pending" | "respondingAgent" | "mentionChain"
  >,
  context: Pick<CrossAgentCollapseOptions, "hostAgentId">
): boolean => {
  const responder = live.pending
    ? (live.respondingAgent ?? message.respondingAgent)
    : message.respondingAgent
  if (!responder?.name?.trim() || !responder.id?.trim()) return false

  const chain = live.pending
    ? (live.mentionChain ?? message.mentionChain)
    : message.mentionChain
  if (!chain?.triggeredByAgentName?.trim()) return false

  const host = context.hostAgentId?.trim() ?? ""
  if (!host) return false

  return !isSameAgentIdentity(responder.id, host)
}

/**
 * Whether a cross-agent mention handoff reply should default to a collapsed
 * preview row. Stays inline when the flag is off, when the host agent itself
 * answered, when ownership is unresolved, when the turn was interrupted, or
 * when the reply waits on the person (unanswered tool call or unsettled
 * approval/proposal card).
 */
export const shouldCollapseCrossAgentReply = (
  message: Pick<
    Memory,
    "respondingAgent" | "mentionChain" | "interrupted" | "output" | "feed"
  >,
  live: CrossAgentReplyLiveState,
  options: CrossAgentCollapseOptions
): boolean => {
  if (!options.enabled) return false
  if (!isCrossAgentReply(message, live, options)) return false
  if (message.interrupted && !live.pending) return false
  return !turnWaitsOnPerson(message, live)
}

export interface CrossAgentCollapseState {
  collapsed: boolean
  /**
   * True when this row rendered inline while live-streaming (with the feature
   * flag and host agent already resolved), so it does not snap shut into a
   * preview while the person is reading it.
   */
  streamedInline: boolean
}

/**
 * Resolve the owning agent ID for the active chat thread, matching
 * `foldedAgentID` rules:
 * - Personal Main (`kgID === ""`) resolves to `"main"` (or the loaded `"main"` row).
 * - Space Main (`kgID` non-empty) accepts ONLY the canonical `"main:<kgID>"` row
 *   and stays unresolved (`""`) while only a legacy `"main"` row or no row is
 *   present, so Space Main replies never flip between collapsed and inline.
 * - Non-main threads resolve from `sidebarAgents` first, then `sessions` only
 *   when explicit ownership metadata is present; otherwise fail closed (`""`).
 */
export const resolveActiveHostAgentId = <
  TSession extends {
    id: string
    agentId?: string | null
    threadKind?: string | null
    metadata?: {
      inference?: { parentThreadId?: string | null } | null
    } | null
  },
>(input: {
  activeThreadId: string | null
  mainSessionId: string
  activeKgID: string | undefined
  sidebarAgents: readonly {
    id: string
    kind?: string
    mainThreadId?: string | null
  }[]
  sessions: readonly TSession[]
  getSessionAgentId: (session: TSession) => string
}): string => {
  const active = input.activeThreadId
  if (active === null || active === input.mainSessionId) {
    const kgID = input.activeKgID
    if (kgID === undefined) return ""
    const expectedMainId = kgID
      ? `${input.mainSessionId}:${kgID}`
      : input.mainSessionId
    const main = input.sidebarAgents.find(
      (candidate) =>
        candidate.kind === "main" && candidate.id === expectedMainId
    )
    if (main) return main.id
    return kgID ? "" : input.mainSessionId
  }
  const agent = input.sidebarAgents.find(
    (item) => item.id === active || item.mainThreadId === active
  )
  if (agent) return agent.id
  const session = input.sessions.find((item) => item.id === active)
  if (
    session &&
    (session.agentId || session.metadata?.inference?.parentThreadId)
  ) {
    return input.getSessionAgentId(session)
  }
  return ""
}

/**
 * Stabilize collapsible presentation for a mounted row:
 * - While the feature flag or host agent ID is not yet resolved (`ready: false`),
 *   render inline. Settled history (`pending: false`) stays unlatched so it
 *   collapses once readiness resolves; pending turns latch `streamedInline` so
 *   a live inline reply never snaps shut mid-stream when readiness resolves.
 * - Fresh A2A handoffs carry `respondingAgent` and `mentionChain` from Frame 0
 *   and start collapsed immediately.
 * - If a turn renders inline while live-streaming (for example, an approval
 *   arrives mid-stream or identity arrives late), keep it inline on completion
 *   rather than snapping shut under the reader.
 * - Any turn that starts waiting on the user opens inline immediately.
 */
export const settleCrossAgentCollapse = (
  prev: CrossAgentCollapseState | undefined,
  next: boolean,
  state: { pending: boolean; ready: boolean; userExpanded: boolean | null }
): CrossAgentCollapseState => {
  if (!state.ready) {
    return {
      collapsed: false,
      streamedInline: (prev?.streamedInline ?? false) || state.pending,
    }
  }
  if (!next) {
    return {
      collapsed: false,
      streamedInline: (prev?.streamedInline ?? false) || state.pending,
    }
  }
  if (state.userExpanded !== null) {
    return { collapsed: true, streamedInline: false }
  }
  if (prev?.streamedInline) {
    return { collapsed: false, streamedInline: true }
  }
  return { collapsed: true, streamedInline: false }
}

/**
 * Strip lightweight markdown syntax for a clean single-line preview without
 * altering the underlying message text or mangling snake_case identifiers.
 */
const stripPreviewMarkdown = (raw: string): string =>
  raw
    .replace(/^```[^\n]*$/gm, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[^\w])__([^_]+)__(?=[^\w]|$)/g, "$1$2")
    .replace(/(^|[^\w])\*([^*]+)\*(?=[^\w]|$)/g, "$1$2")
    .replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, "$1$2")

/**
 * Build a single-line clipped preview from a cross-agent reply's output parts.
 */
export const crossAgentReplyPreviewText = (
  output: readonly ContentV2[] | undefined
): string => {
  if (!output?.length) return ""
  const text = output
    .filter((part) => part.type === "text" && part.content.trim().length > 0)
    .map((part) => part.content)
    .join(" ")
  if (!text.trim()) return ""
  return agentActivityPreview(stripPreviewMarkdown(text))
}

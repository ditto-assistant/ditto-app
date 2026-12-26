import type { ComprehensivePairDetails } from "@/api/kg"
import type { ContentV2, Memory } from "@/api/getMemories"
import { mcpConnectionName, mcpHarnessIdentity } from "@/lib/mcpHarness"

/**
 * Extract text content from a Memory object.
 * In V4 API, prompt/response are deprecated - actual content is in input/output arrays.
 * This function extracts text from the ContentV2 arrays.
 */
export function getMemoryText(memory: Memory): {
  prompt: string
  response: string
} {
  let prompt = ""
  let response = ""

  // Extract from input array (user messages)
  if (memory.input) {
    prompt = memory.input
      .filter((c: ContentV2) => c.type === "text")
      .map((c: ContentV2) => c.content)
      .join("\n")
  }

  // Extract from output array (assistant messages)
  if (memory.output) {
    response = memory.output
      .filter((c: ContentV2) => c.type === "text")
      .map((c: ContentV2) => c.content)
      .join("\n")
  }

  return { prompt, response }
}

/**
 * Whether this pair is an agent-saved memory (MCP save_memory, automation,
 * passport import) rather than a typed chat turn. The backend computes this
 * for the v2 conversations feed (`agentSaved`, always emitted — a present
 * false is authoritative); the local heuristic — a finalized one-sided pair
 * stamped with a source — only covers pairs the flag never reaches: pre-flag
 * backends and optimistic sends. The fallback mirrors the backend's one-sided
 * shape and excludes interactive artifact/realtime sources.
 */
export function isAgentSavedMemoryPair(
  memory: Pick<
    Memory,
    "agentSaved" | "source" | "input" | "output" | "seedMemories"
  >
): boolean {
  if (memory.agentSaved !== undefined) return memory.agentSaved

  const source = memory.source?.trim().toLowerCase() ?? ""
  return (
    !!source &&
    !source.startsWith("artifact_") &&
    !source.startsWith("realtime") &&
    !!memory.input?.length &&
    !(memory.output && memory.output.length > 0) &&
    !(memory.seedMemories && memory.seedMemories.length > 0)
  )
}

/**
 * Whether a one-sided pair is a notice Ditto posted in the chat (a workflow's
 * report or alert, a shared file). The backend keeps it as a pair so it
 * survives a reload, but never extracts memories from it, so it must not be
 * presented as something saved to memory (DITTO-4461).
 */
export const isDittoNotice = (memory: { source?: string }): boolean =>
  memory.source === "notification"

/**
 * Who saved an agent-saved memory, for its provenance line. Only a
 * server-attributed MCP harness gets a branded name; older records keep their
 * reported source, and an unattributed save reads as `fallback`.
 */
export function agentSaveSourceLabel(
  memory: { metadata?: Record<string, unknown>; source?: string },
  fallback: string
): string {
  // The named connection the save came through (DITTO-2489) outranks the
  // client the transport reported: a Grok bot on Cursor's SDK is "Grok Bot".
  const connection = mcpConnectionName(memory.metadata)
  if (connection) return connection
  const harness = mcpHarnessIdentity({
    mcpHarness: memory.metadata?._dittoMCPHarness,
  })
  if (harness) return harness.name
  return memory.source && memory.source !== "mcp" ? memory.source : fallback
}

/**
 * Client-only placeholder id prefixes for message rows that have NOT been
 * persisted as a durable pair yet. Optimistic local sends use `pending-<ts>`
 * (see `addOptimisticMessage`) and remote WS-stream slots use `remote-<ts>`
 * (see `startRemoteStream`) in `useConversationHistory`. A durable pair id is a
 * bare UUID with no such prefix.
 */
const CLIENT_PLACEHOLDER_ID_PREFIXES = ["pending-", "remote-"] as const

/**
 * Whether `id` is a client-only placeholder for a not-yet-finalized message
 * rather than a persisted pair id. Sending one of these to the delete endpoint
 * yields a 404 and leaves the UI in a half-deleted state, so callers must guard
 * against it and wait for finalization instead. See incident: a `remote-*` id
 * was sent to `DELETE /conversations/:id`, 404'd, and blanked the thread view.
 */
export function isClientPlaceholderPairId(
  id: string | null | undefined
): boolean {
  if (!id) return false
  return CLIENT_PLACEHOLDER_ID_PREFIXES.some((prefix) => id.startsWith(prefix))
}

function fallbackTextContent(text?: string | null): ContentV2[] | undefined {
  if (!text) return undefined
  return [{ type: "text", content: text }]
}

export function memoryFromPairDetails(
  pairId: string,
  detail: ComprehensivePairDetails
): Memory {
  return {
    id: pairId,
    timestamp: detail.timestamp ? new Date(detail.timestamp) : new Date(),
    input:
      (detail.input as ContentV2[] | undefined) ??
      fallbackTextContent(
        detail.title && detail.title !== "Memory Pair" ? detail.title : ""
      ),
    output:
      (detail.output as ContentV2[] | undefined) ??
      fallbackTextContent(detail.description),
  }
}

import type { ComprehensivePairDetails } from "@/api/kg"
import type { ContentV2, Memory } from "@/api/getMemories"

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

import type { ComprehensivePairDetails } from "@/api/kg"
import {
  connectorMemoryDisplay,
  memorySearchDisplay,
} from "@/lib/memory-display"
import type { Memory } from "@/types/memory"

// What the API client fills in for a memory that has no title yet.
const PLACEHOLDER_TITLES = ["Memory", "Memory Pair"]

export const memoryTitle = (
  detail: Pick<ComprehensivePairDetails, "title"> | undefined
): string => {
  const title = detail?.title?.trim() ?? ""
  return PLACEHOLDER_TITLES.includes(title) ? "" : title
}

/** Some of the memory's own words, or "" when it has none fit to show. */
export const memoryWords = (
  memory: Pick<Memory, "source" | "sourceContext" | "input" | "output">,
  query = ""
): string => {
  // Never fall back to a raw connector envelope when parsing fails.
  if (memory.source?.startsWith("chat:") && !connectorMemoryDisplay(memory))
    return ""
  return memorySearchDisplay(memory, query).excerpt
}

/**
 * A name that tells one attached memory from another: its title, or else some
 * of its own text. Its subjects can't do that, because related memories share
 * them. "" when nothing of its own is known.
 */
export const attachedMemoryName = (
  detail: ComprehensivePairDetails | undefined,
  memory?: Memory,
  query = ""
): string =>
  memoryTitle(detail) ||
  (memory && memoryWords(memory, query)) ||
  (detail && memoryWords(detail)) ||
  detail?.description?.trim() ||
  ""

import { usefulTitle } from "@/components/chat-message/memory-result-preview"
import type { ComprehensivePairDetails } from "@/api/kg"
import {
  connectorMemoryDisplay,
  memorySearchDisplay,
} from "@/lib/memory-display"
import { formatTimestamp } from "@/lib/time"
import type { Memory } from "@/types/memory"

export const memoryTitle = (
  detail: Pick<ComprehensivePairDetails, "title"> | undefined
): string => usefulTitle(detail?.title)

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

/** When a memory was saved, also when the search sent no details for it. */
export const memoryWhen = (
  detail: Pick<ComprehensivePairDetails, "timestampFormatted"> | undefined,
  memory?: Pick<Memory, "timestamp">
): string => {
  if (detail?.timestampFormatted) return detail.timestampFormatted
  const time = memory?.timestamp && new Date(memory.timestamp).getTime()
  return time ? formatTimestamp(new Date(time).toISOString()) : ""
}

// About what a phone shows of a name before cutting it off.
const VISIBLE_START = 24

/** Whether two names read the same on a narrow screen. */
export const namesLookAlike = (a: string, b: string): boolean => {
  const start = (name: string) =>
    name.trim().slice(0, VISIBLE_START).toLowerCase()
  return start(a) === start(b)
}

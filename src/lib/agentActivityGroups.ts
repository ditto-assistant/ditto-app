import type { ChatTimelineEntry } from "@/lib/chatTimeline"
import type { Memory } from "@/types/memory"

/**
 * Agent traffic resting in a human transcript, grouped (DITTO-2489). A run of
 * consecutive agent/MCP notes (saved memories, MCP exchanges, peer messages)
 * and "Earlier conversation compacted" markers, with no real message between
 * them, collapses into one row: "Claude, Gmail Desk +3 · 12 messages ·
 * 3 compactions". Expanding it shows every member, in order.
 *
 * This is a pure overlay on the timeline: members keep their own keys and
 * rows, so grouping never renames or remounts a turn. Two rows never join a
 * group, because the feed's scroll controller needs them on screen:
 * - the latest turn (it holds the reserved send slot, `data-latest-turn`);
 * - a turn still streaming (its presentation may still change).
 */

export interface AgentActivityGroup {
  /** The first member's key. Stable while the group grows downward. */
  id: string
  /** Every member's timeline key, oldest first. */
  memberKeys: readonly string[]
  /** Distinct sender names, in first-seen order. */
  senders: readonly string[]
  /** Agent/MCP notes in the group. */
  messages: number
  /** Compaction markers in the group. */
  compactions: number
}

export interface AgentActivityGroupPosition {
  group: AgentActivityGroup
  /** Position in the group; the header renders above member 0. */
  index: number
}

export interface AgentActivityGroupOptions {
  /** Whether a settled pair rests as an agent activity note. */
  isNote: (message: Memory) => boolean
  /** Who a note came from ("Claude", "Gmail Desk"); "" when unknown. */
  senderOf: (message: Memory) => string
  /** Rows that must stay on screen: the latest turn and any live one. */
  isPinned: (message: Memory) => boolean
}

/** The fewest members worth a group row; a lone note stays a note. */
export const MIN_GROUP_MEMBERS = 2

export function agentActivityGroups(
  timeline: readonly ChatTimelineEntry[],
  options: AgentActivityGroupOptions
): Map<string, AgentActivityGroupPosition> {
  const positions = new Map<string, AgentActivityGroupPosition>()
  let run: ChatTimelineEntry[] = []

  const close = () => {
    const messages = run.filter((entry) => entry.kind === "memory")
    if (run.length >= MIN_GROUP_MEMBERS && messages.length > 0) {
      const senders: string[] = []
      for (const entry of messages) {
        const name = options.senderOf(entry.message).trim()
        if (name && !senders.includes(name)) senders.push(name)
      }
      const group: AgentActivityGroup = {
        id: run[0]!.key,
        memberKeys: run.map((entry) => entry.key),
        senders,
        messages: messages.length,
        compactions: run.length - messages.length,
      }
      run.forEach((entry, index) => positions.set(entry.key, { group, index }))
    }
    run = []
  }

  for (const entry of timeline) {
    const groupable =
      entry.kind === "compaction" ||
      (entry.kind === "memory" &&
        !options.isPinned(entry.message) &&
        options.isNote(entry.message))
    if (groupable) run.push(entry)
    else close()
  }
  close()
  return positions
}

/**
 * The collapsed row's summary: up to two senders then "+N", and the counts.
 * Returned in parts so the caller can translate each one.
 */
export function agentActivityGroupSummary(group: AgentActivityGroup): {
  names: string
  more: number
} {
  const shown = group.senders.slice(0, 2)
  return {
    names: shown.join(", "),
    more: Math.max(0, group.senders.length - shown.length),
  }
}

/**
 * Whether a timeline entry is folded away inside a closed group. The entry
 * whose audit dialog is open never is (only that one: its run stays closed
 * around it): a background regroup (its neighbour stops being the latest
 * turn) must not take the row, and the dialog it owns, off the page
 * (DITTO-2489).
 */
export function agentActivityMemberHidden(
  position: AgentActivityGroupPosition | undefined,
  groupOpen: boolean,
  entryKey: string,
  auditOpenKey: string | null
): boolean {
  if (!position || groupOpen) return false
  return entryKey !== auditOpenKey
}

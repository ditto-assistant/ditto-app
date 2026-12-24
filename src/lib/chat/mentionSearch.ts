import type { ChatAgent } from "@/api/chatAgents"
import { LEGACY_INSTRUCTION_KEEPER_ID } from "@/api/instructionExtensions"
import {
  isCodingClient,
  isMCPContainer,
  MESSAGING_APPS,
} from "@/components/shell/agentPane"
import {
  isDittoCodeAgent,
  isRouterEndpointAgent,
} from "@/components/shell/dittoCodeFilter"
import type { MentionOption } from "@/components/RepoMentionPopover"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import type { ComposerContextMention } from "@/lib/contextMentions"

const EMPTY_CODE_AGENT_IDS: ReadonlySet<string> = new Set()
const MAX_MENTION_QUERY_LENGTH = 80
const INFERENCE_ENDPOINT_AGENT_ID_RE = /^external:inference-[0-9a-f]{12}$/
const RAW_STRUCTURED_MENTION_WITH_SPACE_RE = /^[a-z_]+:[^\s]+\s/i

export interface ComposerMentionTrigger {
  startPos: number
  query: string
}

/**
 * True only for real, active Ditto agents that belong under `@` → Agents.
 * Excludes synced chat-app threads (`connector` / messaging providers), MCP
 * auto-created containers, coding clients, Router inference endpoints, Ditto
 * Code agents, and the retired Instruction keeper.
 */
export function isMentionableDittoAgent(
  agent: ChatAgent,
  codeAgentIds: ReadonlySet<string> = EMPTY_CODE_AGENT_IDS
): boolean {
  if (agent.status !== "active") return false
  if (agent.kind !== "main" && agent.kind !== "chat") return false
  if (agent.id === LEGACY_INSTRUCTION_KEEPER_ID) return false
  if (isMCPContainer(agent) || isCodingClient(agent)) return false
  if (
    INFERENCE_ENDPOINT_AGENT_ID_RE.test(agent.id) ||
    isRouterEndpointAgent(agent) ||
    isDittoCodeAgent(agent, codeAgentIds)
  ) {
    return false
  }
  const rawProvider =
    typeof agent.metadata?.provider === "string" ? agent.metadata.provider : ""
  const provider = normalizeChatSidebarProvider(rawProvider)
  if (provider && MESSAGING_APPS.has(provider)) return false
  return true
}

/**
 * Merges real Ditto agents from the primary `/api/v5/chat-agents?ditto_agents_only=true`
 * response and the active Space's sidebar agent directory, deduplicating by ID
 * and filtering every row through `isMentionableDittoAgent`.
 */
export function mergeMentionableDittoAgents(
  primaryRows: readonly ChatAgent[],
  sidebarRows: readonly ChatAgent[],
  activeKgID: string,
  codeAgentIds: ReadonlySet<string> = EMPTY_CODE_AGENT_IDS
): ChatAgent[] {
  const indexById = new Map<string, number>()
  const out: ChatAgent[] = []
  const add = (agent: ChatAgent, requireScopeMatch: boolean) => {
    if (requireScopeMatch && (agent.kgId || "") !== activeKgID) return
    if (!isMentionableDittoAgent(agent, codeAgentIds)) return
    const existingIndex = indexById.get(agent.id)
    if (existingIndex !== undefined) {
      // Carry the sidebar's live metadata (avatar customization, description)
      // onto a row already seen from /api/v5/chat-agents so the mention menu
      // renders the exact same AgentAvatar as the sidebar.
      const existing = out[existingIndex]!
      const mergedMetadata: Record<string, unknown> = {
        ...(existing.metadata ?? {}),
      }
      for (const [key, value] of Object.entries(agent.metadata ?? {})) {
        if (value !== undefined) mergedMetadata[key] = value
      }
      out[existingIndex] = {
        ...existing,
        metadata: mergedMetadata,
      }
      return
    }
    indexById.set(agent.id, out.length)
    out.push(agent)
  }
  for (const agent of primaryRows) add(agent, false)
  for (const agent of sidebarRows) add(agent, true)
  return out
}

/**
 * Detects an active `@` mention query ending at `cursorPos`.
 *
 * Supports spaces inside the search query (for multi-word agent, file, app,
 * and workflow names like `@gmail op` or `@team sync`) while avoiding false
 * triggers on:
 * - mid-word `@` (email addresses like `alice@example.com`)
 * - leading whitespace right after `@` (`meet @ 5pm`)
 * - multi-line spans (`\n`)
 * - an `@` explicitly dismissed with Escape (`dismissedAtPos`)
 * - an `@` that starts an already-inserted composer mention chip when the
 *   caret has moved past that chip.
 */
export function detectComposerMentionTrigger(
  value: string,
  cursorPos: number,
  options: {
    committedMentions?: readonly ComposerContextMention[]
    dismissedAtPos?: number | null
  } = {}
): ComposerMentionTrigger | null {
  const clampedCursor = Math.max(0, Math.min(cursorPos, value.length))
  const textBeforeCursor = value.slice(0, clampedCursor)
  const lastAtIndex = textBeforeCursor.lastIndexOf("@")
  if (lastAtIndex < 0) return null

  const charBefore = lastAtIndex > 0 ? textBeforeCursor[lastAtIndex - 1] : " "
  if (charBefore !== " " && charBefore !== "\n" && charBefore !== "\t") {
    return null
  }

  if (
    options.dismissedAtPos !== undefined &&
    options.dismissedAtPos !== null &&
    lastAtIndex === options.dismissedAtPos
  ) {
    return null
  }

  const query = textBeforeCursor.slice(lastAtIndex + 1)
  if (query.includes("\n")) return null
  if (query.length > 0 && /^\s/.test(query)) return null
  if (RAW_STRUCTURED_MENTION_WITH_SPACE_RE.test(query)) return null
  if (query.length > MAX_MENTION_QUERY_LENGTH) return null

  const committed = options.committedMentions
  if (committed && committed.length > 0) {
    for (const item of committed) {
      const display = item.displayToken
      if (!display || !display.startsWith("@")) continue
      if (!value.startsWith(display, lastAtIndex)) continue
      const tokenEnd = lastAtIndex + display.length
      if (clampedCursor <= tokenEnd) {
        return null
      }
      const nextChar = value[tokenEnd]
      if (nextChar && /[\s.,!?;:)\]}]/.test(nextChar)) {
        return null
      }
    }
  }

  return { startPos: lastAtIndex, query }
}

/**
 * Reconciles a previously Escape-dismissed `@` offset across a single composer
 * edit so typing after that specific `@` stays dismissed, while inserting a new
 * `@` at the same offset (shifting the dismissed `@` right) or replacing the
 * dismissed mention clears or shifts the dismissal instead of suppressing the
 * new trigger.
 */
export function reconcileDismissedMentionAtPos(
  prevValue: string,
  nextValue: string,
  nextCursorPos: number,
  dismissedAtPos: number | null
): number | null {
  if (dismissedAtPos === null) return null
  const clampedCursor = Math.max(0, Math.min(nextCursorPos, nextValue.length))
  const delta = nextValue.length - prevValue.length

  // If text was inserted at or before the dismissed `@` (e.g. placing the caret
  // before the dismissed `@` and typing a new `@foo`), shift the dismissed
  // marker right so the newly inserted `@` at `dismissedAtPos` is NOT treated
  // as the dismissed one.
  if (delta > 0 && clampedCursor - delta <= dismissedAtPos) {
    const shifted = dismissedAtPos + delta
    return nextValue[shifted] === "@" ? shifted : null
  }

  // If text was deleted strictly before the dismissed `@`, shift left.
  if (delta < 0 && clampedCursor <= dismissedAtPos) {
    const shifted = dismissedAtPos + delta
    if (shifted >= 0 && nextValue[shifted] === "@") {
      return shifted
    }
    return null
  }

  if (clampedCursor <= dismissedAtPos) {
    if (
      nextValue[dismissedAtPos] === "@" &&
      prevValue.slice(dismissedAtPos) === nextValue.slice(dismissedAtPos)
    ) {
      return dismissedAtPos
    }
    return null
  }
  if (nextValue[dismissedAtPos] !== "@") {
    return null
  }

  // Prefix before the dismissed `@` changed without a pure shift -> clear.
  if (
    prevValue.slice(0, dismissedAtPos) !== nextValue.slice(0, dismissedAtPos)
  ) {
    return null
  }

  // Replacing the dismissed `@old` wholesale with a different `@foo` in one
  // input event (same `@` index, zero shared query prefix) should reopen.
  const prevTail = prevValue.slice(dismissedAtPos + 1)
  const nextQuery = nextValue.slice(dismissedAtPos + 1, clampedCursor)
  if (
    prevTail.length > 0 &&
    nextQuery.length > 0 &&
    prevTail[0] !== nextQuery[0]
  ) {
    return null
  }

  return dismissedAtPos
}

/**
 * Matches a mention option against a possibly multi-word query (`@gmail op`,
 * `@jira desk`). Contiguous substring matches work directly, and multi-word
 * queries also match when every whitespace-delimited token appears in the
 * item's label, detail, or mention token.
 */
export function mentionMatchesQuery(
  item: Pick<MentionOption, "label" | "detail" | "token">,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  const label = item.label.toLowerCase()
  const detail = item.detail.toLowerCase()
  const token = item.token.slice(1).toLowerCase()
  if (label.includes(q) || detail.includes(q) || token.includes(q)) return true
  const words = q.split(/\s+/).filter(Boolean)
  if (words.length <= 1) return false
  const haystack = `${label} ${detail} ${token}`
  return words.every((word) => haystack.includes(word))
}

/**
 * Lower score ranks first when filtering `@` suggestions:
 * 0 = exact label match, 1 = label prefix, 2 = word-start match in label,
 * 3 = substring in label, 4 = all query words in label, 5 = token/detail only.
 */
export function mentionMatchScore(
  item: Pick<MentionOption, "label" | "detail" | "token">,
  rawQuery: string
): number {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return 0
  const label = item.label.toLowerCase()
  if (label === q) return 0
  if (label.startsWith(q)) return 1
  const labelWords = label.split(/[\s._/-]+/).filter(Boolean)
  if (labelWords.some((word) => word.startsWith(q))) return 2
  if (label.includes(q)) return 3
  const queryWords = q.split(/\s+/).filter(Boolean)
  if (
    queryWords.length > 1 &&
    queryWords.every((word) => label.includes(word))
  ) {
    return 4
  }
  return 5
}

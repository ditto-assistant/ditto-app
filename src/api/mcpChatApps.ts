import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Connected chat apps an MCP credential may read (DITTO-2804). The consent
 * screen, Settings → Agents and the MCP key picker all list the same
 * choices and submit picks the same way; the backend checks every pick
 * against the account the picker showed (backend pkg/mcpchat).
 */

/** One of the person's chat apps, as a picker shows it. */
export const ChatAppChoiceSchema = z.object({
  connection_id: z.string(),
  /** Present only while the app can be picked. Opaque: names no account. */
  account_binding: z.string().optional(),
  platform: z.string(),
  platform_name: z.string().default(""),
  label: z.string().default(""),
  available: z.boolean().default(false),
  /** `disconnected` or `platform_off` when not available. */
  unavailable_reason: z.string().optional(),
})
export type ChatAppChoice = z.infer<typeof ChatAppChoiceSchema>

/** A stored pick, as grant and key listings return it. */
export const ChatAppSelectedSchema = z.object({
  connection_id: z.string(),
  account_binding: z.string(),
  platform: z.string(),
})
export type ChatAppSelected = z.infer<typeof ChatAppSelectedSchema>

/** What a picker submits: the connection and the binding it showed. */
export type ChatAppPick = { connection_id: string; account_binding: string }

/** The scope an OAuth connection needs to read chats at all. */
export const CHATS_READ_SCOPE = "chats:read"

/**
 * The MCP tools a static key must list in its allowlist to read chats. An
 * empty allowlist means every other tool, never these.
 */
export const CHAT_TOOL_NAMES = [
  "list_chat_connections",
  "list_chats",
  "read_chat_messages",
  "search_chat_messages",
] as const

/** Error code for a pick whose app changed since the picker showed it. */
export const CHAT_SELECTION_CHANGED = "mcp_chat_selection_changed"

export const ChatAppChoicesResponseSchema = z.object({
  enabled: z.boolean().default(false),
  connections: z.array(ChatAppChoiceSchema).default([]),
})
export type ChatAppChoicesResponse = z.infer<
  typeof ChatAppChoicesResponseSchema
>

/** The signed-in person's chat apps, with bindings, for a key picker. */
export function getChatAppChoices(): Promise<Result<ChatAppChoicesResponse>> {
  return fetchDittoAPI(
    "/api/v2/mcp/chat-connections",
    ChatAppChoicesResponseSchema
  )
}

/** Picks for exactly the given choices, skipping any that cannot be picked. */
export function picksFor(
  choices: readonly ChatAppChoice[],
  ids: readonly string[]
): ChatAppPick[] {
  return choices
    .filter(
      (c) => c.available && c.account_binding && ids.includes(c.connection_id)
    )
    .map((c) => ({
      connection_id: c.connection_id,
      account_binding: c.account_binding as string,
    }))
}

/**
 * The ids a picker shows as ticked: stored picks that still match an
 * available app with the same binding. A pick whose app was disconnected or
 * reconnected as another account is not shown as ticked, so saving drops it.
 */
export function stillPicked(
  choices: readonly ChatAppChoice[],
  selected: readonly ChatAppSelected[]
): string[] {
  return selected
    .filter((s) =>
      choices.some(
        (c) =>
          c.available &&
          c.connection_id === s.connection_id &&
          c.account_binding === s.account_binding
      )
    )
    .map((s) => s.connection_id)
}

/** Replace a static key's picked chat apps. */
export function putMCPKeyChatApps(
  keyId: number,
  picks: readonly ChatAppPick[]
): Promise<Result<ChatAppSelected[]>> {
  return fetchDittoAPI(
    `/api/v2/mcp/keys/${keyId}/chat-connections`,
    z.array(ChatAppSelectedSchema),
    { method: "PUT", body: { connections: picks } }
  )
}

/** Whether an allowlist names every chat tool. */
export function allowlistHasChatTools(tools: readonly string[]): boolean {
  return CHAT_TOOL_NAMES.every((t) => tools.includes(t))
}

/**
 * A key's allowlist with the chat tools turned on or off, or null when it
 * should stay as it is. An empty allowlist means every tool except the chat
 * ones, so turning chats on for it lists today's catalog plus the chat tools
 * (tools added later are then not included). Turning chats off never empties
 * a list, since empty would mean every tool: the caller clears the key's chat
 * apps instead, which already hides the chat tools.
 */
export function allowlistWithChatTools(
  current: readonly string[],
  catalog: readonly string[],
  on: boolean
): string[] | null {
  const chat = CHAT_TOOL_NAMES as readonly string[]
  if (on) {
    if (current.length > 0 && allowlistHasChatTools(current)) return null
    const base =
      current.length > 0 ? current : catalog.filter((t) => !chat.includes(t))
    if (base.length === 0) return null
    return [...new Set([...base, ...chat])]
  }
  const kept = current.filter((t) => !chat.includes(t))
  return kept.length === current.length || kept.length === 0 ? null : kept
}

import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * User-made sidebar sections (`/api/v5/chat-sections`), Codex's "+ New
 * section". A section is a named, ordered bucket of chat ids, scoped to one
 * user and one graph. A chat is in at most one section; filing it somewhere
 * else moves it. Ids are opaque, so connector conversations file the same way
 * Ditto chats do.
 */
export const ChatSectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  position: z.number().int().default(0),
  threadIds: z.array(z.string()).default([]),
  agentIds: z.array(z.string()).default([]),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})
export type ChatSection = z.infer<typeof ChatSectionSchema>

export const ChatSectionListSchema = z.object({
  sections: z.array(ChatSectionSchema).default([]),
  supportsAgentSections: z.boolean().default(false),
})
export type ChatSectionList = z.infer<typeof ChatSectionListSchema>

export const CHAT_SECTION_NAME_MAX = 60

const base = "/api/v5/chat-sections"
const seg = (value: string) => encodeURIComponent(value)
/** Graph scope query parameter; omitted for the main graph. */
export const CHAT_SECTIONS_GRAPH_PARAM = "graph"

export function chatSectionsPath(path: string, kg?: string): string {
  return kg && kg !== "main"
    ? `${path}?${CHAT_SECTIONS_GRAPH_PARAM}=${encodeURIComponent(kg)}`
    : path
}

export function listChatSections(
  kg?: string
): Promise<Result<ChatSectionList>> {
  return fetchDittoAPI(chatSectionsPath(base, kg), ChatSectionListSchema)
}

export function createChatSection(
  name: string,
  kg?: string,
  agentId?: string
): Promise<Result<ChatSection>> {
  return fetchDittoAPI(chatSectionsPath(base, kg), ChatSectionSchema, {
    method: "POST",
    body: { name, ...(agentId ? { agentId } : {}) },
  })
}

export function fileAgentInSection(
  sectionId: string,
  agentId: string,
  kg?: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    chatSectionsPath(`${base}/${seg(sectionId)}/agents/${seg(agentId)}`, kg),
    z.unknown(),
    {
      method: "PUT",
      body: {},
    }
  )
}

export function removeAgentFromSections(
  agentId: string,
  kg?: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    chatSectionsPath(`/api/v5/chat-section-agents/${seg(agentId)}`, kg),
    z.unknown(),
    {
      method: "DELETE",
    }
  )
}

export function updateChatSection(
  sectionId: string,
  input: { name?: string; position?: number },
  kg?: string
): Promise<Result<ChatSection>> {
  return fetchDittoAPI(
    chatSectionsPath(`${base}/${seg(sectionId)}`, kg),
    ChatSectionSchema,
    { method: "PATCH", body: input }
  )
}

export function deleteChatSection(
  sectionId: string,
  kg?: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    chatSectionsPath(`${base}/${seg(sectionId)}`, kg),
    z.unknown(),
    { method: "DELETE" }
  )
}

export function fileChatInSection(
  sectionId: string,
  threadId: string,
  kg?: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    chatSectionsPath(`${base}/${seg(sectionId)}/threads/${seg(threadId)}`, kg),
    z.unknown(),
    { method: "PUT", body: {} }
  )
}

export function removeChatFromSections(
  threadId: string,
  kg?: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    chatSectionsPath(`/api/v5/chat-section-threads/${seg(threadId)}`, kg),
    z.unknown(),
    { method: "DELETE" }
  )
}

/** Trims and bounds a section name; empty means "not a valid name". */
export function normalizeChatSectionName(name: string): string {
  return Array.from(name.trim()).slice(0, CHAT_SECTION_NAME_MAX).join("")
}

import { retainedQueryData } from "@/lib/queryData"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import {
  type ChatSection,
  type ChatSectionList,
  ChatSectionListSchema,
  chatSectionsPath,
  createChatSection,
  deleteChatSection,
  fileAgentInSection,
  fileChatInSection,
  normalizeChatSectionName,
  removeAgentFromSections,
  removeChatFromSections,
  updateChatSection,
} from "@/api/chatSections"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { notifyError } from "@/lib/errors"
import { msg, useT } from "@/i18n"

const EMPTY: ChatSectionList = { sections: [], supportsAgentSections: false }

export interface ChatSectionsController {
  /** Sections in display order; empty until the account answers. */
  sections: Accessor<ChatSection[]>
  /** False on a backend without the sections API, so nothing offers them. */
  available: Accessor<boolean>
  agentsAvailable: Accessor<boolean>
  /** Which section a chat is filed in, if any. */
  sectionOf: (threadId: string) => ChatSection | undefined
  create: (name: string) => Promise<ChatSection | null>
  rename: (sectionId: string, name: string) => Promise<void>
  remove: (sectionId: string) => Promise<void>
  file: (sectionId: string, threadId: string) => Promise<void>
  unfile: (threadId: string) => Promise<void>
  createForAgent: (name: string, agentId: string) => Promise<ChatSection | null>
  fileAgent: (sectionId: string, agentId: string) => Promise<void>
  unfileAgent: (agentId: string) => Promise<void>
}

/**
 * The account's sidebar sections for the active graph.
 *
 * Seeded with an empty list (`initialDataUpdatedAt: 0`) so no reader can
 * suspend the rail, and read untracked behind `dataUpdatedAt` — the rail sits
 * under the shell's Suspense boundary. Every write is optimistic against the
 * cache and rolled back with a toast if the server refuses it.
 */
export function useChatSections(): ChatSectionsController {
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const t = useT()
  const key = () => ["chat-sections", kgID() ?? "", user()?.uid ?? ""] as const
  const query = useQuery(() => ({
    queryKey: key(),
    enabled: !!user()?.uid && kgID() !== undefined,
    queryFn: ({ queryKey }) =>
      fetchDittoAPIOrThrow(
        chatSectionsPath("/api/v5/chat-sections", queryKey[1] || undefined),
        ChatSectionListSchema
      ),
    initialData: EMPTY,
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
    // An older backend answers 404; asking again will not change that.
    retry: false,
  }))

  const sections = createMemo(() => {
    const list = retainedQueryData(query) ?? EMPTY
    return [...list.sections].sort(
      (left, right) => left.position - right.position
    )
  })
  const available = () => query.isSuccess && query.dataUpdatedAt > 0
  const owner = createMemo(() => {
    const map = new Map<string, ChatSection>()
    for (const section of sections())
      for (const id of section.threadIds) map.set(id, section)
    return map
  })

  const write = (update: (list: ChatSectionList) => ChatSectionList) => {
    const previous = client.getQueryData<ChatSectionList>(key()) ?? EMPTY
    client.setQueryData<ChatSectionList>(key(), update(previous))
    return () => client.setQueryData<ChatSectionList>(key(), previous)
  }
  const settle = () => void client.invalidateQueries({ queryKey: key() })
  const settleScope = (scope: ReturnType<typeof key>) =>
    void client.invalidateQueries({ queryKey: scope })
  const kg = () => kgID() || undefined

  /** Every chat lives in at most one section, mirroring the server. */
  const withoutThread = (list: ChatSectionList, threadId: string) => ({
    ...list,
    sections: list.sections.map((section) => ({
      ...section,
      threadIds: section.threadIds.filter((id) => id !== threadId),
    })),
  })

  const withoutAgent = (list: ChatSectionList, agentId: string) => ({
    ...list,
    sections: list.sections.map((section) => ({
      ...section,
      agentIds: section.agentIds.filter((id) => id !== agentId),
    })),
  })
  const isCurrentScope = (scope: ReturnType<typeof key>) =>
    key()[1] === scope[1] && key()[2] === scope[2]

  return {
    sections,
    available,
    agentsAvailable: () =>
      available() && (retainedQueryData(query)?.supportsAgentSections ?? false),
    sectionOf: (threadId) => owner().get(threadId),
    createForAgent: async (name, agentId) => {
      const normalized = normalizeChatSectionName(name)
      if (!normalized) return null
      const scope = key()
      const result = await createChatSection(
        normalized,
        scope[1] || undefined,
        agentId
      )
      if (result.err) {
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t create the section")),
          where: "Chats › sections",
        })
        settleScope(scope)
        return null
      }
      if (!isCurrentScope(scope)) {
        settleScope(scope)
        return null
      }
      write((list) => {
        const cleared = withoutAgent(list, agentId)
        return {
          ...cleared,
          sections: [
            ...cleared.sections.filter(
              (section) => section.id !== result.ok.id
            ),
            result.ok,
          ],
        }
      })
      settleScope(scope)
      return result.ok
    },
    fileAgent: async (sectionId, agentId) => {
      const scope = key()
      const result = await fileAgentInSection(
        sectionId,
        agentId,
        scope[1] || undefined
      )
      if (result.err) {
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t move the agent")),
          where: "Chats › sections",
        })
      } else if (isCurrentScope(scope)) {
        write((list) => {
          if (!list.sections.some((section) => section.id === sectionId))
            return list
          const cleared = withoutAgent(list, agentId)
          return {
            ...cleared,
            sections: cleared.sections.map((section) =>
              section.id === sectionId
                ? { ...section, agentIds: [...section.agentIds, agentId] }
                : section
            ),
          }
        })
      }
      settleScope(scope)
    },
    unfileAgent: async (agentId) => {
      const scope = key()
      const result = await removeAgentFromSections(
        agentId,
        scope[1] || undefined
      )
      if (result.err) {
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t move the agent")),
          where: "Chats › sections",
        })
      } else if (isCurrentScope(scope)) {
        write((list) => withoutAgent(list, agentId))
      }
      settleScope(scope)
    },
    create: async (name) => {
      const normalized = normalizeChatSectionName(name)
      if (!normalized) return null
      const result = await createChatSection(normalized, kg())
      if (result.err) {
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t create the section")),
          where: "Chats › sections",
        })
        return null
      }
      write((list) => ({ ...list, sections: [...list.sections, result.ok] }))
      settle()
      return result.ok
    },
    rename: async (sectionId, name) => {
      const normalized = normalizeChatSectionName(name)
      if (!normalized) return
      const rollback = write((list) => ({
        ...list,
        sections: list.sections.map((section) =>
          section.id === sectionId ? { ...section, name: normalized } : section
        ),
      }))
      const result = await updateChatSection(
        sectionId,
        { name: normalized },
        kg()
      )
      if (result.err) {
        rollback()
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t rename the section")),
          where: "Chats › sections",
        })
      }
      settle()
    },
    remove: async (sectionId) => {
      const rollback = write((list) => ({
        ...list,
        sections: list.sections.filter((section) => section.id !== sectionId),
      }))
      const result = await deleteChatSection(sectionId, kg())
      if (result.err) {
        rollback()
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t delete the section")),
          where: "Chats › sections",
        })
      }
      settle()
    },
    file: async (sectionId, threadId) => {
      const rollback = write((list) => {
        const cleared = withoutThread(list, threadId)
        return {
          ...cleared,
          sections: cleared.sections.map((section) =>
            section.id === sectionId
              ? { ...section, threadIds: [...section.threadIds, threadId] }
              : section
          ),
        }
      })
      const result = await fileChatInSection(sectionId, threadId, kg())
      if (result.err) {
        rollback()
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t move the chat")),
          where: "Chats › sections",
        })
      }
      settle()
    },
    unfile: async (threadId) => {
      const rollback = write((list) => withoutThread(list, threadId))
      const result = await removeChatFromSections(threadId, kg())
      if (result.err) {
        rollback()
        notifyError(result.err, t, {
          operation: t(msg("Couldn’t move the chat")),
          where: "Chats › sections",
        })
      }
      settle()
    },
  }
}

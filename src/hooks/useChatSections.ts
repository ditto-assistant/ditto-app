import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, untrack } from "solid-js"
import { toast } from "@/lib/toast"
import {
  type ChatSection,
  type ChatSectionList,
  ChatSectionListSchema,
  chatSectionsPath,
  createChatSection,
  deleteChatSection,
  fileChatInSection,
  normalizeChatSectionName,
  removeChatFromSections,
  updateChatSection,
} from "@/api/chatSections"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const EMPTY: ChatSectionList = { sections: [] }

export interface ChatSectionsController {
  /** Sections in display order; empty until the account answers. */
  sections: Accessor<ChatSection[]>
  /** False on a backend without the sections API, so nothing offers them. */
  available: Accessor<boolean>
  /** Which section a chat is filed in, if any. */
  sectionOf: (threadId: string) => ChatSection | undefined
  create: (name: string) => Promise<ChatSection | null>
  rename: (sectionId: string, name: string) => Promise<void>
  remove: (sectionId: string) => Promise<void>
  file: (sectionId: string, threadId: string) => Promise<boolean>
  unfile: (threadId: string) => Promise<boolean>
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
    void query.dataUpdatedAt
    const list = untrack(() => query.data) ?? EMPTY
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

  const write = (
    update: (list: ChatSectionList) => ChatSectionList,
    target = key()
  ) => {
    const previous = client.getQueryData<ChatSectionList>(target) ?? EMPTY
    client.setQueryData<ChatSectionList>(target, update(previous))
    return () => client.setQueryData<ChatSectionList>(target, previous)
  }
  const settle = () => void client.invalidateQueries({ queryKey: key() })
  const kg = () => kgID() || undefined

  /** Every chat lives in at most one section, mirroring the server. */
  const withoutThread = (list: ChatSectionList, threadId: string) => ({
    sections: list.sections.map((section) => ({
      ...section,
      threadIds: section.threadIds.filter((id) => id !== threadId),
    })),
  })

  return {
    sections,
    available,
    sectionOf: (threadId) => owner().get(threadId),
    create: async (name) => {
      const target = key()
      const graph = kg()
      const normalized = normalizeChatSectionName(name)
      if (!normalized) return null
      const result = await createChatSection(normalized, graph)
      if (result.err) {
        toast.error("Couldn’t create the section")
        return null
      }
      write((list) => ({ sections: [...list.sections, result.ok] }), target)
      void client.invalidateQueries({ queryKey: target })
      return result.ok
    },
    rename: async (sectionId, name) => {
      const normalized = normalizeChatSectionName(name)
      if (!normalized) return
      const rollback = write((list) => ({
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
        toast.error("Couldn’t rename the section")
      }
      settle()
    },
    remove: async (sectionId) => {
      const rollback = write((list) => ({
        sections: list.sections.filter((section) => section.id !== sectionId),
      }))
      const result = await deleteChatSection(sectionId, kg())
      if (result.err) {
        rollback()
        toast.error("Couldn’t delete the section")
      }
      settle()
    },
    file: async (sectionId, threadId) => {
      const target = key()
      const graph = kg()
      const rollback = write((list) => {
        const cleared = withoutThread(list, threadId)
        return {
          sections: cleared.sections.map((section) =>
            section.id === sectionId
              ? { ...section, threadIds: [...section.threadIds, threadId] }
              : section
          ),
        }
      }, target)
      const result = await fileChatInSection(sectionId, threadId, graph)
      if (result.err) {
        rollback()
        toast.error("Couldn’t move the chat")
      }
      void client.invalidateQueries({ queryKey: target })
      return !result.err
    },
    unfile: async (threadId) => {
      const target = key()
      const graph = kg()
      const rollback = write((list) => withoutThread(list, threadId), target)
      const result = await removeChatFromSections(threadId, graph)
      if (result.err) {
        rollback()
        toast.error("Couldn’t move the chat")
      }
      void client.invalidateQueries({ queryKey: target })
      return !result.err
    },
  }
}

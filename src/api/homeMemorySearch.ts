import type { User } from "firebase/auth"
import {
  type ExternalMemory,
  SearchWithDetailsResponseSchema,
} from "@/api/memories"
import type { Memory } from "@/api/getMemories"
import { readHomeJSON } from "@/api/homeData"
import type { HomeSource } from "@/lib/homePanels"

export interface HomeMemorySearch {
  query: string
  sources: HomeSource[]
  memories: Memory[]
  externalMemories?: ExternalMemory[]
}

/** Read-only, bounded evidence in the captured principal and active graph. */
export async function searchHomeMemories(input: {
  user: User
  graphId: string
  query: string
  backendURL: string
  signal: AbortSignal
}): Promise<HomeMemorySearch> {
  const params = new URLSearchParams({
    queries: input.query.slice(0, 300),
    stripImages: "true",
    kg: input.graphId || "main",
  })
  const result = SearchWithDetailsResponseSchema.parse(
    await readHomeJSON(
      input.user,
      input.backendURL,
      `/api/v4/users/${encodeURIComponent(input.user.uid)}/memories/search-with-details?${params}`,
      input.signal,
      2_000_000
    )
  )
  const memories = [
    ...new Map(result.memories.map((memory) => [memory.id, memory])).values(),
  ].slice(0, 20)
  const externalMemories = [
    ...new Map(
      result.externalMemories.map((memory) => [memory.id, memory])
    ).values(),
  ].slice(0, 10)
  const selected = memories.slice(0, 20 - externalMemories.length)
  return {
    externalMemories,
    query: input.query,
    memories: selected,
    sources: [
      ...selected.map((memory): HomeSource => {
        const detail = result.details[memory.id]
        const text = [...(memory.input ?? []), ...(memory.output ?? [])]
          .filter((part) => part.type === "text")
          .map((part) => part.content)
          .join("\n")
        return {
          id: `memory:${memory.id}`,
          kind: "memory",
          title: (detail?.title || text || "Memory").slice(0, 160),
          excerpt:
            `${memory.timestamp.toISOString().slice(0, 10)} · ${detail?.description?.slice(0, 400) ?? ""}\n${memory.lexicalSnippet || text}`.slice(
              0,
              1200
            ),
        }
      }),
      ...externalMemories.map(
        (memory): HomeSource => ({
          id: `memory:external:${memory.id}`,
          kind: "memory",
          title: (memory.description || memory.content || "Saved memory").slice(
            0,
            160
          ),
          excerpt:
            `${memory.timestamp.slice(0, 10)} · ${memory.source} · ${memory.content}`.slice(
              0,
              1200
            ),
        })
      ),
    ],
  }
}

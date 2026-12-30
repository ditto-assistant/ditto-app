import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { createEffect, createMemo } from "solid-js"
import {
  fetchSubjectWithMemories,
  type SubjectFilePreview,
} from "@/api/getSubjectWithMemories"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { subjectsUnlocked } from "@/lib/subjectUnlock"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { getErrorStatus } from "@/types/errors"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const HEADLINE_MAX_LEN = 100
// Schema fallback for null titles: skip it and derive a real headline instead.
const TITLE_FALLBACK = "Memory Pair"

export interface SubjectMemoryItem {
  pairId: string
  headline: string
  /** Empty when it would only repeat the headline. */
  description: string
  timestampFormatted: string
}

interface SubjectMemoriesPage {
  memories: SubjectMemoryItem[]
  files: SubjectFilePreview[]
  /** Every memory in the subject. Missing from a backend without paging. */
  total: number | undefined
  nextOffset: number | undefined
}

function truncate(text: string, max = HEADLINE_MAX_LEN): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(0, max) + "…" : trimmed
}

function formatTimestamp(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  return isNaN(d.getTime()) ? "" : d.toLocaleString()
}

// Build the headline from the carved v5 fields (title, else preview, else
// description).
function headlineFor(memory: {
  title: string
  description: string
  preview: string
}): string {
  const title = memory.title.trim()
  if (title && title !== TITLE_FALLBACK) return title
  if (memory.preview.trim()) return truncate(memory.preview)
  if (memory.description.trim()) return truncate(memory.description)
  return "Untitled memory"
}

/**
 * The loaded pages without one memory. Later rows move up by one on the
 * server, so the offset of the next page does too.
 */
export function withoutMemory(
  data: InfiniteData<SubjectMemoriesPage> | undefined,
  memoryId: string
): InfiniteData<SubjectMemoriesPage> | undefined {
  if (
    !data?.pages.some((page) =>
      page.memories.some((memory) => memory.pairId === memoryId)
    )
  )
    return data
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      memories: page.memories.filter((memory) => memory.pairId !== memoryId),
      total: page.total && page.total - 1,
      nextOffset: page.nextOffset && page.nextOffset - 1,
    })),
  }
}

/**
 * A subject's memories, a page at a time, with the files it came from.
 *
 * One v5 read carries both halves of a subject's provenance, so they can't
 * render out of sync. Its ids are firestore_pair_ids, which open without a 404
 * in subscribed and ACL-granted graphs, and the key holds the concrete kg_id
 * that `viewMemory` uses, so the cache is separate for each graph.
 */
export function useSubjectMemories(subjectId: () => string | undefined) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()

  const queryKey = () => [
    "subject-memories",
    user()?.uid ?? "anon",
    activeKgID(),
    subjectId() ?? "",
    subjectsUnlocked(),
    "pages",
  ]
  const infiniteQuery = useInfiniteQuery(() => ({
    queryKey: queryKey(),
    // 423 means the subject is locked: asking again will not change that.
    retry: (count: number, error: unknown) =>
      getErrorStatus(error) !== 423 && count < 3,
    queryFn: async ({
      pageParam,
    }: {
      pageParam: number
    }): Promise<SubjectMemoriesPage> => {
      const res = await fetchSubjectWithMemories(
        subjectId() ?? "",
        activeKgID(),
        pageParam
      )
      return {
        memories: res.memories.map((memory) => {
          const headline = headlineFor(memory)
          const description = memory.description.trim()
          return {
            pairId: memory.pairId,
            headline,
            description: description === headline ? "" : description,
            timestampFormatted: formatTimestamp(memory.timestamp),
          }
        }),
        files: res.files,
        total: res.memoryCount,
        nextOffset: res.nextOffset,
      }
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage: SubjectMemoriesPage) => lastPage.nextOffset,
    enabled: activeKgID() !== undefined && !!user()?.uid && !!subjectId(),
    staleTime: FIVE_MINUTES_MS,
  }))

  // Deleting finishes on the server later, so a refetch now could bring the
  // memory back: take its row out of every loaded subject instead.
  createEffect(
    () => user()?.uid,
    (uid) => {
      if (!uid) return
      return onMemoryUpdated(({ detail }) => {
        const { action, memoryId } = detail
        if (action !== "deleted" || !memoryId) return
        queryClient.setQueriesData<InfiniteData<SubjectMemoriesPage>>(
          { queryKey: ["subject-memories", uid] },
          (data) => withoutMemory(data, memoryId)
        )
      })
    }
  )

  // Reads the cache, so the loaded rows stay up, and the button can say it is
  // loading, while the next page is in flight or after it failed. A `.data`
  // read would hold every update back until that page landed.
  const query = withCachedQueryData<
    InfiniteData<SubjectMemoriesPage>,
    typeof infiniteQuery
  >(infiniteQuery, queryKey)
  const pages = (): SubjectMemoriesPage[] =>
    query.isPending ? [] : (query.data?.pages ?? [])

  const memories = createMemo((): SubjectMemoryItem[] => {
    // A memory saved between two reads shifts the offsets by one, which
    // repeats a row on the next page.
    const seen = new Set<string>()
    return pages().flatMap((page) =>
      page.memories.filter((memory) => {
        if (seen.has(memory.pairId)) return false
        seen.add(memory.pairId)
        return true
      })
    )
  })

  return {
    query,
    memories,
    /** The subject's size while part of it is unloaded, else undefined. */
    unloadedTotal: (): number | undefined => {
      const total = pages().at(-1)?.total
      return query.hasNextPage && total !== undefined
        ? Math.max(total, memories().length)
        : undefined
    },
    files: (): SubjectFilePreview[] => pages()[0]?.files ?? [],
  }
}

export type SubjectMemories = ReturnType<typeof useSubjectMemories>

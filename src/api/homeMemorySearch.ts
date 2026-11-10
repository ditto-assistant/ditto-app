import type { User } from "firebase/auth"
import { z } from "zod"
import {
  type ExternalMemory,
  MemorySchema,
  SearchWithDetailsResponseSchema,
} from "@/api/memories"
import type { ContentV2, Memory } from "@/api/getMemories"
import { readHomeJSON } from "@/api/homeData"
import { homeImageURL } from "@/lib/continueHome"
import type { HomeSource } from "@/lib/homePanels"

/** Older photos use Markdown in prompt/response or canonical text parts.
 * Normalize without changing storage or trusting HTML.
 * Image URLs remain app-owned and never enter the model's source snapshot.
 */
function legacyParts(
  text: string,
  marker: "image" | "DittoImage"
): ContentV2[] {
  const parts: ContentV2[] = []
  const pattern = new RegExp(`!\\[${marker}\\]\\(([^)\\s]+)\\)`, "g")
  let start = 0
  for (const match of text.matchAll(pattern)) {
    const before = text.slice(start, match.index)
    if (before.trim()) parts.push({ type: "text", content: before })
    const url = homeImageURL(match[1])
    if (url) parts.push({ type: "image", content: url })
    start = match.index + match[0].length
  }
  if (text.slice(start).trim())
    parts.push({ type: "text", content: text.slice(start) })
  return parts
}

function normalizePhotoParts(
  parts: ContentV2[] | undefined,
  marker: "image" | "DittoImage"
): ContentV2[] | undefined {
  return parts?.flatMap((part) => {
    if (
      (part.type !== "text" && part.type !== "text/markdown") ||
      !part.content.includes(`![${marker}](`)
    )
      return [part]
    // Retain moderation and attachment metadata when expanding older Markdown.
    return legacyParts(part.content, marker).map((expanded) => ({
      ...part,
      ...expanded,
    }))
  })
}
const homeSearchResponseSchema = SearchWithDetailsResponseSchema.extend({
  memories: z.array(
    z.preprocess(
      (value) => {
        if (!value || typeof value !== "object") return value
        const row = value as Record<string, unknown>
        return {
          ...row,
          input:
            (!row.input ||
              (Array.isArray(row.input) && row.input.length === 0)) &&
            typeof row.prompt === "string"
              ? legacyParts(row.prompt, "image")
              : row.input,
          output:
            (!row.output ||
              (Array.isArray(row.output) && row.output.length === 0)) &&
            typeof row.response === "string"
              ? legacyParts(row.response, "DittoImage")
              : row.output,
        }
      },
      MemorySchema.transform((memory) => ({
        ...memory,
        input: normalizePhotoParts(memory.input, "image"),
        output: normalizePhotoParts(memory.output, "DittoImage"),
      }))
    )
  ),
})

export interface HomeMemorySearch {
  query: string
  additionalQueries?: string[]
  window?: { since: string; until: string }
  rollingWindowMs?: number
  media?: "images"
  images?: { sourceId: string; memoryId: string; url: string }[]
  sources: HomeSource[]
  memories: Memory[]
  externalMemories?: ExternalMemory[]
}

/** Read-only, bounded evidence in the captured principal and active graph. */
export async function searchHomeMemories(input: {
  user: User
  graphId: string
  query: string
  additionalQueries?: string[]
  window?: { since: string; until: string }
  media?: "images"
  backendURL: string
  signal: AbortSignal
}): Promise<HomeMemorySearch> {
  const params = new URLSearchParams({
    queries: input.query.slice(0, 300),
    stripImages: "true",
    kg: input.graphId || "main",
  })
  for (const query of (input.additionalQueries ?? []).slice(0, 3))
    params.append("queries", query.slice(0, 300))
  if (input.media !== "images") params.set("limit", "8")
  if (input.window) {
    params.set("since", input.window.since)
    params.set("until", input.window.until)
  }
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(input.media === "images" ? 20_000 : 40_000),
  ])
  const result = homeSearchResponseSchema.parse(
    await readHomeJSON(
      input.user,
      input.backendURL,
      `/api/v4/users/${encodeURIComponent(input.user.uid)}/memories/search-with-details?${params}`,
      signal,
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
  if (input.media === "images") {
    // Search is an index, not the authoritative attachment record. Hydrate only
    // bounded matching IDs, in parallel, through the existing authorized read.
    const expectedGraph =
      !input.graphId || input.graphId === "main"
        ? `user_memories_${input.user.uid}`
        : input.graphId
    const originals = await Promise.allSettled(
      memories.slice(0, 8).map(async (memory) => {
        if (
          memory.input?.some(
            (part) => part.type === "image" && homeImageURL(part.content)
          )
        )
          return memory
        const raw = z
          .object({
            memory: z
              .object({ id: z.string(), kgID: z.string() })
              .passthrough(),
          })
          .parse(
            await readHomeJSON(
              input.user,
              input.backendURL,
              `/api/v4/users/${encodeURIComponent(input.user.uid)}/memories/${encodeURIComponent(memory.id)}/network?limit=1`,
              signal,
              500_000
            )
          ).memory
        if (raw.id !== memory.id || raw.kgID !== expectedGraph)
          throw new Error("Photo memory scope mismatch")
        return homeSearchResponseSchema.parse({ memories: [raw], details: {} })
          .memories[0]
      })
    )
    signal.throwIfAborted()
    const photoMemories = originals.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : []
    )
    const sources: HomeSource[] = []
    const images: NonNullable<HomeMemorySearch["images"]> = []
    const seen = new Set<string>()
    for (const memory of photoMemories) {
      for (const [index, part] of (memory.input ?? []).entries()) {
        if (part.type !== "image" || !homeImageURL(part.content)) continue
        // Skip unsafe/moderated attachments just as the normal image surface does.
        if (part.safety?.flagged || part.safety?.androidDisplayBlocked) continue
        const url = homeImageURL(part.content)
        if (!url || seen.has(url) || images.length >= 24) continue
        seen.add(url)
        const sourceId = `memory:${memory.id}:image:${index}`
        images.push({ sourceId, memoryId: memory.id, url })
        const detail = result.details[memory.id]
        sources.push({
          id: sourceId,
          kind: "image",
          title: (part.alt || detail?.title || "Saved photo").slice(0, 160),
          excerpt:
            `${memory.timestamp.toISOString().slice(0, 10)} · ${detail?.description ?? "Photo from your memories"}`.slice(
              0,
              1200
            ),
        })
      }
    }
    if (
      !images.length &&
      originals.some((result) => result.status === "rejected")
    )
      throw new Error("Photo originals could not be loaded")
    return {
      query: input.query,
      // The scope the photos were found in, so a saved Home view or pin can
      // ask for the same photos again.
      additionalQueries: input.additionalQueries?.slice(0, 3),
      window: input.window,
      media: "images",
      sources,
      images,
      memories: photoMemories,
    }
  }
  return {
    externalMemories,
    query: input.query,
    additionalQueries: input.additionalQueries?.slice(0, 3),
    window: input.window,
    memories: selected,
    sources: [
      ...selected.map((memory): HomeSource => {
        const detail = result.details[memory.id]
        const text = [...(memory.input ?? []), ...(memory.output ?? [])]
          .filter(
            (part) => part.type === "text" || part.type === "text/markdown"
          )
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

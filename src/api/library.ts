import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * Library items (`/api/v5/library`): external files the agent actually touched
 * in a conversation — today, Google Drive files it opened, read, created or
 * edited through a connected app. The backend never mirrors a whole Drive; an
 * item exists only because a chat named that file, and its activity times come
 * from those chats. Items are scoped to the signed-in user and the graph
 * (`?graph=`, omitted for the main graph).
 */
export const LIBRARY_PROVIDER_GOOGLE_DRIVE = "google_drive"

export const LibraryFileTypeSchema = z.enum([
  "document",
  "spreadsheet",
  "presentation",
  "pdf",
  "image",
  "folder",
  "video",
  "audio",
  "other",
])
export type LibraryFileType = z.infer<typeof LibraryFileTypeSchema>

export const LibraryActivityKindSchema = z.enum(["opened", "created", "edited"])
export type LibraryActivityKind = z.infer<typeof LibraryActivityKindSchema>

export const LibraryItemSchema = z.object({
  id: z.string(),
  provider: z.string(),
  externalId: z.string(),
  name: z.string().default(""),
  mimeType: z.string().default(""),
  // An unknown future type reads as "other" rather than failing the page.
  fileType: LibraryFileTypeSchema.catch("other"),
  webUrl: z.string().default(""),
  lastActivityKind: LibraryActivityKindSchema.catch("opened"),
  firstActivityAt: z.string(),
  lastActivityAt: z.string(),
  lastThreadId: z.string().default(""),
  threadIds: z.array(z.string()).default([]),
  favorite: z.boolean().default(false),
  hidden: z.boolean().default(false),
})
export type LibraryItem = z.infer<typeof LibraryItemSchema>

export const LibrarySourceSchema = z.object({
  provider: z.string(),
  label: z.string().default(""),
  enabled: z.boolean(),
  itemCount: z.number().int().default(0),
})
export type LibrarySource = z.infer<typeof LibrarySourceSchema>

export const LibraryPageSchema = z.object({
  items: z.array(LibraryItemSchema).default([]),
  nextCursor: z.string().default(""),
  sources: z.array(LibrarySourceSchema).default([]),
})
export type LibraryPage = z.infer<typeof LibraryPageSchema>

export const LibrarySourcesSchema = z.object({
  sources: z.array(LibrarySourceSchema).default([]),
})

const base = "/api/v5/library"

/** Graph scope; omitted for the main graph like the other v5 graph routes. */
export function libraryPath(
  path: string,
  kg: string | undefined,
  params: Record<string, string | undefined> = {}
): string {
  const query = new URLSearchParams()
  if (kg && kg !== "main") query.set("graph", kg)
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value)
  }
  const encoded = query.toString()
  return encoded ? `${path}?${encoded}` : path
}

export interface LibraryListParams {
  kg?: string
  cursor?: string
  limit?: number
  includeHidden?: boolean
  favorites?: boolean
  source?: string
  types?: readonly LibraryFileType[]
  q?: string
}

export function libraryItemsPath(params: LibraryListParams): string {
  return libraryPath(`${base}/items`, params.kg, {
    cursor: params.cursor,
    limit: params.limit ? String(params.limit) : undefined,
    includeHidden: params.includeHidden ? "true" : undefined,
    favorites: params.favorites ? "true" : undefined,
    source: params.source,
    type: params.types?.length ? params.types.join(",") : undefined,
    q: params.q?.trim() || undefined,
  })
}

export function listLibraryItems(
  params: LibraryListParams
): Promise<Result<LibraryPage>> {
  return fetchDittoAPI(libraryItemsPath(params), LibraryPageSchema)
}

export function updateLibraryItem(
  itemId: string,
  patch: { favorite?: boolean; hidden?: boolean },
  kg?: string
): Promise<Result<LibraryItem>> {
  return fetchDittoAPI(
    libraryPath(`${base}/items/${encodeURIComponent(itemId)}`, kg),
    LibraryItemSchema,
    { method: "PATCH", body: patch }
  )
}

export function setLibrarySourceEnabled(
  provider: string,
  enabled: boolean
): Promise<Result<LibrarySource>> {
  return fetchDittoAPI(
    `${base}/sources/${encodeURIComponent(provider)}`,
    LibrarySourceSchema,
    { method: "PUT", body: { enabled } }
  )
}

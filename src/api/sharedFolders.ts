import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getShareBaseURL } from "@/lib/apiBase"
import { hasErrorStatus } from "@/types/errors"

export const SharedFolderItemSchema = z.object({
  id: z.string().optional().default(""),
  folderId: z.string().optional().default(""),
  artifactId: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  title: z.string().optional().default(""),
  filename: z.string().optional().default(""),
  contentType: z.string().optional().default(""),
  fileType: z.string().optional().default(""),
  sizeBytes: z.number().optional().default(0),
  previewURL: z.string().optional().default(""),
  downloadURL: z.string().optional().default(""),
  fileURL: z.string().optional().default(""),
  sortOrder: z.number().optional().default(0),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export const SharedFolderSchema = z.object({
  id: z.string(),
  userId: z.string().optional().default(""),
  title: z.string(),
  description: z.string().optional().default(""),
  shareId: z.string().optional().default(""),
  published: z.boolean().optional().default(false),
  publicUrl: z.string().optional().default(""),
  items: z.array(SharedFolderItemSchema).optional().default([]),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export const SharedFolderListResultSchema = z.object({
  items: z.array(SharedFolderSchema),
  page: z.number().optional().default(1),
  pageSize: z.number().optional().default(100),
  total: z.number().optional().default(0),
})

export const SharedFolderShareStateSchema = z.object({
  folderId: z.string().optional().default(""),
  shareId: z.string().optional().default(""),
  published: z.boolean(),
  publicUrl: z.string().optional().default(""),
  title: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type SharedFolderItem = z.infer<typeof SharedFolderItemSchema>
export type SharedFolder = z.infer<typeof SharedFolderSchema>
export type SharedFolderListResult = z.infer<
  typeof SharedFolderListResultSchema
>
export type SharedFolderShareState = z.infer<
  typeof SharedFolderShareStateSchema
>

export type SharedFolderCreateItemInput = {
  artifactId?: string
  agentId?: string
  title?: string
  filename?: string
  contentType?: string
  fileType?: string
  sizeBytes?: number
  sortOrder?: number
}

export type SharedFolderCreateInput = {
  title: string
  description?: string
  items: SharedFolderCreateItemInput[]
}

export type SharedFolderUpdateInput = Partial<
  Pick<SharedFolderCreateInput, "title" | "description" | "items">
>

export type ListSharedFoldersOptions = {
  page?: number
  pageSize?: number
}

const sharedFolderPath = (folderId = "") =>
  folderId
    ? `/api/v5/shared-folders/${encodeURIComponent(folderId)}`
    : "/api/v5/shared-folders"

const sharedFolderSharePath = (folderId: string) =>
  `${sharedFolderPath(folderId)}/share`

export const resolveSharedFolderURL = (
  publicUrl: string,
  shareId = "",
  apiBaseUrl?: string
) => {
  const shareBaseURL = getShareBaseURL(apiBaseUrl, publicUrl)
  if (shareId) return `${shareBaseURL}/f/${encodeURIComponent(shareId)}`
  if (!publicUrl) return ""

  try {
    const url = new URL(publicUrl)
    if (url.pathname.startsWith("/f/")) {
      const shareURL = new URL(
        url.pathname + url.search + url.hash,
        shareBaseURL
      )
      return shareURL.toString()
    }
  } catch {
    return publicUrl
  }

  return publicUrl
}

const normalizeSharedFolder = (folder: SharedFolder): SharedFolder => ({
  ...folder,
  publicUrl: folder.published
    ? resolveSharedFolderURL(folder.publicUrl, folder.shareId)
    : "",
})

const normalizeShareState = (
  state: SharedFolderShareState
): SharedFolderShareState => ({
  ...state,
  publicUrl: state.published
    ? resolveSharedFolderURL(state.publicUrl, state.shareId)
    : "",
})

const unpublishedSharedFolderShare = (
  folderId: string
): SharedFolderShareState => ({
  folderId,
  shareId: "",
  published: false,
  publicUrl: "",
  title: "",
  createdAt: "",
  updatedAt: "",
})

export async function listSharedFolders(
  options: ListSharedFoldersOptions = {}
) {
  const params = new URLSearchParams()
  if (options.page !== undefined) params.set("page", String(options.page))
  if (options.pageSize !== undefined)
    params.set("pageSize", String(options.pageSize))

  const result = await fetchDittoAPIOrThrow(
    `${sharedFolderPath()}${params.size ? `?${params.toString()}` : ""}`,
    SharedFolderListResultSchema
  )

  return {
    ...result,
    items: result.items.map(normalizeSharedFolder),
  }
}

export async function getSharedFolder(folderId: string) {
  const folder = await fetchDittoAPIOrThrow(
    sharedFolderPath(folderId),
    SharedFolderSchema
  )
  return normalizeSharedFolder(folder)
}

export async function createSharedFolder(input: SharedFolderCreateInput) {
  const folder = await fetchDittoAPIOrThrow(
    sharedFolderPath(),
    SharedFolderSchema,
    {
      method: "POST",
      body: input,
    }
  )
  return normalizeSharedFolder(folder)
}

export async function updateSharedFolder(
  folderId: string,
  input: SharedFolderUpdateInput
) {
  const folder = await fetchDittoAPIOrThrow(
    sharedFolderPath(folderId),
    SharedFolderSchema,
    {
      method: "PATCH",
      body: input,
    }
  )
  return normalizeSharedFolder(folder)
}

export function deleteSharedFolder(folderId: string) {
  return fetchDittoAPIOrThrow(sharedFolderPath(folderId), z.void(), {
    method: "DELETE",
  })
}

export async function getSharedFolderShareState(folderId: string) {
  try {
    const state = await fetchDittoAPIOrThrow(
      sharedFolderSharePath(folderId),
      SharedFolderShareStateSchema
    )
    return normalizeShareState(state)
  } catch (error) {
    if (hasErrorStatus(error, 404))
      return unpublishedSharedFolderShare(folderId)
    throw error
  }
}

export async function publishSharedFolder(folderId: string) {
  const state = await fetchDittoAPIOrThrow(
    sharedFolderSharePath(folderId),
    SharedFolderShareStateSchema,
    { method: "PUT" }
  )
  return normalizeShareState(state)
}

export function unpublishSharedFolder(folderId: string) {
  return fetchDittoAPIOrThrow(sharedFolderSharePath(folderId), z.void(), {
    method: "DELETE",
  })
}

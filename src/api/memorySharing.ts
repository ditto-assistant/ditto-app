import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const MemorySharingStatusSchema = z.enum([
  "pending",
  "approved",
  "declined",
  "revoked",
])

export const MemorySharingScopeSchema = z.enum(["thread", "global"])

export const MemorySharingResponseSchema = z.object({
  id: z.string(),
  requesterUid: z.string(),
  targetUid: z.string(),
  friendshipId: z.number(),
  status: MemorySharingStatusSchema,
  scope: MemorySharingScopeSchema,
  threadId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  requesterUsername: z.string(),
  requesterFirstName: z.string(),
  requesterLastName: z.string(),
  targetUsername: z.string(),
  targetFirstName: z.string(),
  targetLastName: z.string(),
})

export const MemorySharingListResponseSchema = z.array(
  MemorySharingResponseSchema
)

export const CreateMemorySharingRequestSchema = z.object({
  friendUid: z.string(),
  scope: MemorySharingScopeSchema,
})

export const UpdateMemorySharingScopeSchema = z.object({
  scope: MemorySharingScopeSchema,
  threadId: z.string().optional(),
})

// --- Types ---

export type MemorySharingStatus = z.infer<typeof MemorySharingStatusSchema>
export type MemorySharingScope = z.infer<typeof MemorySharingScopeSchema>
export type MemorySharingResponse = z.infer<typeof MemorySharingResponseSchema>
export type MemorySharingListResponse = z.infer<
  typeof MemorySharingListResponseSchema
>
export type CreateMemorySharingRequest = z.infer<
  typeof CreateMemorySharingRequestSchema
>
export type UpdateMemorySharingScope = z.infer<
  typeof UpdateMemorySharingScopeSchema
>

// --- API Functions ---

export function listMemorySharing(
  userId: string
): Promise<Result<MemorySharingListResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/memory-sharing`,
    MemorySharingListResponseSchema
  )
}

export function createMemorySharing(
  userId: string,
  request: CreateMemorySharingRequest
): Promise<Result<MemorySharingResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/memory-sharing`,
    MemorySharingResponseSchema,
    {
      method: "POST",
      body: request,
    }
  )
}

export function approveMemorySharing(
  userId: string,
  id: string
): Promise<Result<MemorySharingResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/memory-sharing/${id}/approve`,
    MemorySharingResponseSchema,
    { method: "POST" }
  )
}

export function declineMemorySharing(
  userId: string,
  id: string
): Promise<Result<MemorySharingResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/memory-sharing/${id}/decline`,
    MemorySharingResponseSchema,
    { method: "POST" }
  )
}

export function revokeMemorySharing(
  userId: string,
  id: string
): Promise<Result<MemorySharingResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/memory-sharing/${id}/revoke`,
    MemorySharingResponseSchema,
    { method: "POST" }
  )
}

export function updateMemorySharingScope(
  userId: string,
  id: string,
  request: UpdateMemorySharingScope
): Promise<Result<MemorySharingResponse>> {
  return fetchDittoAPI(
    `/api/v4/users/${userId}/memory-sharing/${id}`,
    MemorySharingResponseSchema,
    {
      method: "PATCH",
      body: request,
    }
  )
}

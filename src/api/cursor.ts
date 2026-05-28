import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const CursorConnectionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  cursorUserId: z.string().optional().default(""),
  cursorEmail: z.string().optional().default(""),
  planTier: z.string().optional().default(""),
  keyHint: z.string().optional().default(""),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type CursorConnection = z.infer<typeof CursorConnectionSchema>

export const CursorStatusSchema = z.object({
  connected: z.boolean(),
  connection: CursorConnectionSchema.nullable().optional(),
})

export type CursorStatus = z.infer<typeof CursorStatusSchema>

export async function getCursorStatus(userId: string): Promise<CursorStatus> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${userId}/cursor/status`,
    CursorStatusSchema
  )
}

export async function connectCursor(
  userId: string,
  apiKey: string
): Promise<CursorStatus> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${userId}/cursor/connect`,
    CursorStatusSchema,
    { method: "POST", body: { apiKey } }
  )
}

export async function disconnectCursor(userId: string): Promise<void> {
  await fetchDittoAPIOrThrow(`/api/v2/users/${userId}/cursor`, z.any(), {
    method: "DELETE",
  })
}

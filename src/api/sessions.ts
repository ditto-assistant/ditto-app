import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { BASE_URL } from "@/firebaseConfig"

export const SessionMetadataSchema = z.object({
  thought_train_id: z.number().optional(),
})

export const SessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  metadata: SessionMetadataSchema.optional().nullable(),
  createdAt: z.string().datetime({ offset: true }).or(z.string()),
  updatedAt: z.string().datetime({ offset: true }).or(z.string()),
})
export type Session = z.infer<typeof SessionSchema>

export const SessionListSchema = z.object({
  items: z.array(SessionSchema),
  nextCursor: z.string().optional().default(""),
})
export type SessionList = z.infer<typeof SessionListSchema>

export type ThoughtTrainSeedItem = {
  type: "subject" | "memory" | "note"
  referenceId: string
  label: string
  content?: string
}

export type CreateSessionParams = {
  title?: string
  thoughtTrainItems?: ThoughtTrainSeedItem[]
}

export type UpdateSessionParams = {
  title?: string
  status?: string
  metadata?: Record<string, unknown>
}

export async function createSession(
  userId: string,
  params: CreateSessionParams
): Promise<Session> {
  const res = await fetchWithDittoHeaders(
    `${BASE_URL}/api/v3/users/${userId}/sessions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: params.title || "",
        thoughtTrainItems: params.thoughtTrainItems || [],
      }),
    }
  )
  if (!res.ok) throw new Error("Failed to create session")
  const data: unknown = await res.json()
  return SessionSchema.parse(data)
}

export async function updateSession(
  userId: string,
  sessionId: string,
  params: UpdateSessionParams
): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${BASE_URL}/api/v3/users/${userId}/sessions/${sessionId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    }
  )
  if (!res.ok) throw new Error("Failed to update session")
}

export async function deleteSession(
  userId: string,
  sessionId: string
): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${BASE_URL}/api/v3/users/${userId}/sessions/${sessionId}`,
    {
      method: "DELETE",
    }
  )
  if (!res.ok) throw new Error("Failed to delete session")
}
